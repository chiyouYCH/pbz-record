import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { validateReport } from '../../dist/report.js';

const BODY_LIMIT = 8192;
const encoder = new TextEncoder();
const validSyncStates = new Set(['waiting', 'syncing', 'synced', 'error']);

/** @typedef {{nickname:string,avatar:string}} BrowserProfile */
/** @typedef {{type:'browser-status',state:string,message:string,profile:BrowserProfile|null}} BrowserStatus */

function onlyFields(value, names) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => names.includes(key));
}

function profileValue(value) {
  if (value === null) return null;
  if (!onlyFields(value, ['nickname', 'avatar']) || typeof value.nickname !== 'string' ||
      !value.nickname.trim() || value.nickname.length > 200 || typeof value.avatar !== 'string' || value.avatar.length > 2048) {
    throw new Error('INVALID_STATUS');
  }
  const avatar = new URL(value.avatar);
  if (!['http:', 'https:'].includes(avatar.protocol) || avatar.username || avatar.password || avatar.port ||
      !(avatar.hostname === 'hdslb.com' || avatar.hostname.endsWith('.hdslb.com'))) throw new Error('INVALID_STATUS');
  avatar.protocol = 'https:';
  return { nickname: value.nickname, avatar: avatar.href };
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let total = 0, chunks = [], failed = false;
    request.on('data', chunk => {
      if (failed) return;
      total += chunk.length;
      if (total > BODY_LIMIT) { failed = true; chunks = []; reject(new Error('BODY_TOO_LARGE')); return; }
      chunks.push(chunk);
    });
    request.on('end', () => { if (!failed) resolve(Buffer.concat(chunks).toString('utf8')); });
    request.on('error', () => { if (!failed) reject(new Error('REQUEST_CLOSED')); });
    request.on('aborted', () => { if (!failed) reject(new Error('REQUEST_CLOSED')); });
  });
}

/** A private, process-scoped bridge. The bearer never leaves the loopback page.
 * @param {{onStatus?:(value:BrowserStatus)=>void}} [options]
 * @returns {Promise<{open:()=>string,setReport:(report:import('../../dist/report.js').SaveReport)=>void,clearReport:()=>void,close:()=>Promise<void>}>}
 */
export async function createBrowserBridge({ onStatus = () => {} } = {}) {
  const assetNames = ['index.html', 'connect.js', 'style.css'];
  const files = await Promise.all(assetNames.map(name => readFile(new URL('./browser-connect/' + name, import.meta.url))));
  const assets = new Map(assetNames.map((name, i) => ['/connect/' + (name === 'index.html' ? '' : name), files[i]]));
  assets.set('/connect/app-icon.png', await readFile(new URL('./assets/app-icon-96.png', import.meta.url)));
  const streams = new Map();
  let origin, token = null, activeClient = null, report = null, profile = null, closed = false, closePromise;

  function notify(state, message) {
    onStatus({ type: 'browser-status', state, message, profile: profile === null ? null : { ...profile } });
  }
  function json(response, statusCode, body) {
    response.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Connection': 'close' });
    response.end(JSON.stringify(body));
  }
  function authorized(request) {
    if (!token) return false;
    const actual = encoder.encode(request.headers.authorization ?? '');
    const expected = encoder.encode('Bearer ' + token);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
  function send(response, message) { if (!response.destroyed && !response.writableEnded) response.write(JSON.stringify(message) + '\n'); }
  function broadcast(message) { for (const stream of streams.values()) send(stream, message); }

  async function handle(request, response) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (closed || request.headers.host !== new URL(origin).host) { json(response, 403, { error: 'HOST_REJECTED' }); return; }
    if (request.headers.origin !== undefined && request.headers.origin !== origin) { json(response, 403, { error: 'ORIGIN_REJECTED' }); return; }
    if (!request.url?.startsWith('/') || request.url.startsWith('//')) { json(response, 400, { error: 'INVALID_PATH' }); return; }
    const url = new URL(request.url, origin);
    if (url.search || url.hash || url.origin !== origin) { json(response, 400, { error: 'INVALID_PATH' }); return; }
    const asset = assets.get(url.pathname);
    if (asset && request.method === 'GET') {
      response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
      response.setHeader('Cross-Origin-Opener-Policy', 'unsafe-none');
      response.setHeader('Content-Type', url.pathname.endsWith('.png') ? 'image/png' : url.pathname.endsWith('.js') ? 'text/javascript; charset=utf-8' : url.pathname.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/html; charset=utf-8');
      response.end(asset); return;
    }
    if (!['/events', '/status'].includes(url.pathname)) { json(response, 404, { error: 'NOT_FOUND' }); return; }
    if (!authorized(request)) { json(response, 401, { error: 'SESSION_REQUIRED' }); return; }
    const client = request.headers['x-steam-toy-client'];
    if (typeof client !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(client)) {
      json(response, 400, { error: 'CLIENT_REQUIRED' }); return;
    }
    if (url.pathname === '/events' && request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' });
      response.flushHeaders();
      // Keep only the syncing page and the latest waiting page. Extra idle streams
      // otherwise consume the browser's per-origin HTTP connections and block status POSTs.
      for (const [otherClient, other] of streams) {
        if (otherClient !== client && otherClient !== activeClient) {
          streams.delete(otherClient); send(other, { type: 'replaced' }); other.end();
        }
      }
      const previous = streams.get(client);
      streams.set(client, response);
      previous?.end();
      send(response, report ? { type: 'report', report } : { type: 'clear' });
      response.on('close', () => {
        // A replaced response or a passive tab must not clear the current page's identity.
        if (streams.get(client) !== response) return;
        streams.delete(client);
        if (!closed && activeClient === client) {
          activeClient = null; profile = null;
          notify('disconnected', '与浏览器的本机连接已中断，连接页会自动尝试重连。');
        }
      });
      return;
    }
    if (url.pathname !== '/status' || request.method !== 'POST') { json(response, 405, { error: 'METHOD_REJECTED' }); return; }
    if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') { json(response, 415, { error: 'JSON_REQUIRED' }); return; }
    if (Number(request.headers['content-length']) > BODY_LIMIT) { json(response, 413, { error: 'BODY_TOO_LARGE' }); request.resume(); return; }
    const session = token, stream = streams.get(client);
    if (!stream || stream.destroyed || stream.writableEnded) { json(response, 409, { error: 'CLIENT_DISCONNECTED' }); return; }
    let value;
    try { value = JSON.parse(await readBody(request)); }
    catch (error) { json(response, error.message === 'BODY_TOO_LARGE' ? 413 : 400, { error: error.message === 'BODY_TOO_LARGE' ? 'BODY_TOO_LARGE' : 'INVALID_STATUS' }); return; }
    // A closed helper or replaced stream cannot accept a delayed page update.
    if (session !== token || closed) { json(response, 401, { error: 'SESSION_EXPIRED' }); return; }
    if (streams.get(client) !== stream || stream.destroyed || stream.writableEnded) { json(response, 409, { error: 'CLIENT_DISCONNECTED' }); return; }
    try {
      if (value?.type === 'connection' && onlyFields(value, ['type', 'state']) && ['connected', 'disconnected', 'error'].includes(value.state)) {
        if (value.state === 'connected' && activeClient !== client) {
          const previous = streams.get(activeClient);
          activeClient = client; profile = null;
          if (previous) { send(previous, { type: 'replaced' }); previous.end(); }
        }
        if (activeClient !== client) { json(response, 200, { ok: true, active: false }); return; }
        if (value.state !== 'connected') profile = null;
        notify(value.state, value.state === 'connected' ? '默认浏览器已连接，请在 Toy 页面关联本人账号。' : value.state === 'disconnected' ? '浏览器与 Toy 的连接已断开，请重新连接。' : '默认浏览器未能连接 Toy，请查看连接页提示。');
      } else if (value?.type === 'steam-toy-profile' && onlyFields(value, ['type', 'profile']) && Object.hasOwn(value, 'profile')) {
        const checked = profileValue(value.profile);
        if (activeClient !== client) { json(response, 200, { ok: true, active: false }); return; }
        profile = checked;
        notify(profile ? 'profile' : 'waiting', profile ? '已从 Toy 读取本人昵称头像，等待实际云端同步结果。' : '尚未关联本人 B站账号。');
      } else if (value?.type === 'steam-toy-sync' && onlyFields(value, ['type', 'state', 'code']) && validSyncStates.has(value.state) &&
                 (value.code === undefined || (typeof value.code === 'string' && value.code.length <= 80))) {
        if (activeClient !== client) { json(response, 200, { ok: true, active: false }); return; }
        const messages = { waiting: '等待本人授权或最新战绩。', syncing: '正在保存到本人 Toy 云存档…', synced: 'Toy 已返回本人战绩保存成功。', error: value.code === '307044' ? 'Toy 平台限流，请稍后在页面内手动重试。' : 'Toy 尚未返回云端保存成功，请查看页面提示。' };
        notify(value.state, messages[value.state]);
      } else throw new Error('INVALID_STATUS');
    } catch { json(response, 400, { error: 'INVALID_STATUS' }); return; }
    json(response, 200, { ok: true });
  }

  const server = http.createServer((request, response) => {
    void handle(request, response).catch(() => { if (!response.headersSent) json(response, 500, { error: 'BRIDGE_ERROR' }); else response.end(); });
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;

  return {
    open() {
      if (closed) throw new Error('BROWSER_BRIDGE_CLOSED');
      // Opening another helper page does not revoke the page already syncing.
      if (!token) {
        token = randomBytes(32).toString('base64url');
        notify('waiting', '已打开默认浏览器，请在连接页继续关联 B站。');
      }
      return origin + '/connect/#' + token;
    },
    setReport(value) {
      const checked = validateReport(value);
      if (checked.source !== 'local-save') throw new Error('REAL_REPORT_REQUIRED');
      report = structuredClone(checked); broadcast({ type: 'report', report });
    },
    clearReport() { report = null; broadcast({ type: 'clear' }); },
    close() {
      if (closePromise) return closePromise;
      closed = true; token = null; activeClient = null; profile = null;
      for (const stream of streams.values()) stream.end(); streams.clear();
      closePromise = new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
      return closePromise;
    },
  };
}
