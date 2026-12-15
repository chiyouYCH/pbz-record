import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { createBrowserBridge } from '../gui/browser-bridge.mjs';
import { demoReport } from '../../dist/report.js';

const report = () => ({ ...demoReport(1), source: 'local-save' });
function session(url) { const parsed = new URL(url); return { origin: parsed.origin, token: parsed.hash.slice(1) }; }
const clients = new Map();
function clientFor(token) { if (!clients.has(token)) clients.set(token, randomUUID()); return clients.get(token); }
async function stream(url, token, client = clientFor(token)) {
  const response = await fetch(url + '/events', { headers: { Authorization: 'Bearer ' + token, 'X-Steam-Toy-Client': client } });
  assert.equal(response.status, 200);
  const reader = response.body.getReader(), decoder = new TextDecoder(); let buffered = '';
  return { reader, client, async next() {
    for (;;) {
      const end = buffered.indexOf('\n');
      if (end >= 0) { const line = buffered.slice(0, end); buffered = buffered.slice(end + 1); return JSON.parse(line); }
      const { value, done } = await reader.read(); if (done) return null;
      buffered += decoder.decode(value, { stream: true });
    }
  } };
}
async function post(origin, token, value, headers = {}) {
  return fetch(origin + '/status', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'X-Steam-Toy-Client': clientFor(token), ...headers }, body: typeof value === 'string' ? value : JSON.stringify(value) });
}
async function raw(origin, options, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(origin, options, res => { const chunks = []; res.on('data', part => chunks.push(part)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') })); });
    req.on('error', reject); req.end(body);
  });
}

test('only loopback serves fixed public assets; API requires the current bearer', { timeout: 5000 }, async () => {
  const events = [], bridge = await createBrowserBridge({ onStatus: value => events.push(value) });
  try {
    const { origin, token } = session(bridge.open());
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(new URL(origin).hostname, '127.0.0.1');
    const page = await fetch(origin + '/connect/');
    assert.equal(page.status, 200); const html = await page.text();
    assert.ok(html.includes('使用已登录的 B站账号继续'));
    assert.ok(!html.includes(token));
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.equal(page.headers.get('access-control-allow-origin'), null);
    const icon = await fetch(origin + '/connect/app-icon.png');
    assert.equal(icon.status, 200);
    assert.equal(icon.headers.get('content-type'), 'image/png');
    assert.deepEqual(new Uint8Array(await icon.arrayBuffer()).slice(0, 8), new Uint8Array([137,80,78,71,13,10,26,10]));
    assert.equal((await fetch(origin + '/events')).status, 401);
    assert.equal((await fetch(origin + '/events', { headers: { Authorization: 'Bearer incorrect' } })).status, 401);
    assert.equal((await fetch(origin + '/events', { headers: { Authorization: 'Bearer ' + token } })).status, 400);
    assert.equal((await fetch(origin + '/events', { headers: { Authorization: 'Bearer ' + token, 'X-Steam-Toy-Client': 'bad-client' } })).status, 400);
    assert.equal((await post(origin, token, { type: 'connection', state: 'connected' })).status, 409);
    assert.equal((await fetch(origin + '/events?token=' + token)).status, 400);
    assert.equal((await fetch(origin + '/private-file.sav')).status, 404);
    assert.equal((await fetch(origin + '/connect.js')).status, 404);
    assert.ok(events.every(value => value.profile === null && !JSON.stringify(value).includes(token)));
  } finally { await bridge.close(); }
});

test('Host and Origin are exact and never enable cross-origin local requests', { timeout: 5000 }, async () => {
  const bridge = await createBrowserBridge();
  try {
    const { origin, token } = session(bridge.open());
    for (const host of ['localhost:' + new URL(origin).port, 'attacker.invalid', '127.0.0.1:1']) {
      const response = await raw(origin, { path: '/events', headers: { Host: host, Authorization: 'Bearer ' + token } });
      assert.equal(response.status, 403);
    }
    for (const other of ['https://www.bilibilitoy.com', 'http://attacker.invalid', 'null', 'http://localhost:' + new URL(origin).port]) {
      const response = await post(origin, token, { type: 'connection', state: 'connected' }, { Origin: other });
      assert.equal(response.status, 403); assert.equal(response.headers.get('access-control-allow-origin'), null);
    }
    const connection = await stream(origin, token); await connection.next();
    assert.equal((await post(origin, token, { type: 'connection', state: 'connected' }, { Origin: origin })).status, 200);
    assert.equal((await fetch(origin + '/status', { method: 'OPTIONS', headers: { Authorization: 'Bearer ' + token, 'X-Steam-Toy-Client': clientFor(token) } })).status, 405);
  } finally { await bridge.close(); }
});

test('initial and changed reports stream fixed summaries, and clear removes stale progress', { timeout: 5000 }, async () => {
  const bridge = await createBrowserBridge();
  try {
    const { origin, token } = session(bridge.open());
    const connection = await stream(origin, token);
    assert.deepEqual(await connection.next(), { type: 'clear' });
    await post(origin, token, { type: 'connection', state: 'connected' });
    const first = report(); bridge.setReport(first);
    assert.deepEqual(await connection.next(), { type: 'report', report: first });
    first.totalDeaths = 999; // caller mutation must not change the bridge's report snapshot
    const second = await stream(origin, token, randomUUID());
    assert.equal((await second.next()).report.totalDeaths, 73);
    bridge.clearReport(); assert.deepEqual(await connection.next(), { type: 'clear' });
    assert.deepEqual(await second.next(), { type: 'clear' });
    assert.throws(() => bridge.setReport(demoReport()), /REAL_REPORT_REQUIRED/);
    assert.throws(() => bridge.setReport({ ...report(), privateSteamAccount: 'not allowed' }));
  } finally { await bridge.close(); }
});

test('profile DTO and sync state forwarding omit IDs and always include profile or null', { timeout: 5000 }, async () => {
  const events = [], bridge = await createBrowserBridge({ onStatus: value => events.push(value) });
  try {
    const { origin, token } = session(bridge.open());
    const connection = await stream(origin, token); await connection.next();
    assert.equal((await post(origin, token, { type: 'connection', state: 'connected' })).status, 200);
    assert.equal(events.at(-1).profile, null);
    const profile = { nickname: '测试昵称', avatar: 'http://i0.hdslb.com/bfs/face/test.png' };
    assert.equal((await post(origin, token, { type: 'steam-toy-profile', profile })).status, 200);
    assert.deepEqual(events.at(-1).profile, { nickname: profile.nickname, avatar: profile.avatar.replace('http:', 'https:') });
    assert.equal((await post(origin, token, { type: 'steam-toy-sync', state: 'error', code: '307044' })).status, 200);
    assert.equal(events.at(-1).state, 'error'); assert.match(events.at(-1).message, /限流/);
    assert.ok(events.at(-1).profile);
    assert.equal((await post(origin, token, { type: 'steam-toy-profile', profile: null })).status, 200);
    assert.equal(events.at(-1).profile, null);
    assert.equal((await post(origin, token, { type: 'steam-toy-sync', state: 'waiting' })).status, 200);
    assert.equal(events.at(-1).profile, null);
  } finally { await bridge.close(); }
});

test('invalid or oversized JSON, protocol fields and unsafe avatar addresses are rejected', { timeout: 5000 }, async () => {
  const events = [], bridge = await createBrowserBridge({ onStatus: value => events.push(value) });
  try {
    const { origin, token } = session(bridge.open());
    const connection = await stream(origin, token); await connection.next();
    const before = events.length;
    const invalid = [
      '{bad', null, [], { type: 'connection', state: 'synced' },
      { type: 'steam-toy-sync', state: 'error', code: 307044 },
      { type: 'steam-toy-sync', state: 'unknown' },
      { type: 'steam-toy-profile', profile: { nickname: 'x', avatar: 'file:///private/save.sav' } },
      { type: 'steam-toy-profile', profile: { nickname: 'x', avatar: 'https://i0.hdslb.com.attacker.invalid/x.png' } },
      { type: 'steam-toy-profile', profile: { nickname: 'x', avatar: 'https://user@i0.hdslb.com/x.png' } },
      { type: 'steam-toy-profile', profile: { nickname: 'x', avatar: 'https://i0.hdslb.com/x.png', toyOpenId: 'private' } },
      { type: 'steam-toy-profile', profile: { nickname: '', avatar: 'https://i0.hdslb.com/x.png' } },
      { type: 'connection', state: 'connected', message: 'untrusted text' },
    ];
    for (const value of invalid) assert.equal((await post(origin, token, value)).status, 400);
    assert.equal((await post(origin, token, 'x'.repeat(9000))).status, 413);
    assert.equal((await raw(origin, { path: '/status', method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked', 'X-Steam-Toy-Client': clientFor(token) } }, 'x'.repeat(9000))).status, 413);
    assert.equal((await post(origin, token, {}, { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal(events.length, before);
  } finally { await bridge.close(); }
});

test('opening again retains the active page, profile and actual cloud result', { timeout: 5000 }, async () => {
  const events = [], bridge = await createBrowserBridge({ onStatus: value => events.push(value) });
  try {
    const first = session(bridge.open()), connection = await stream(first.origin, first.token); await connection.next();
    await post(first.origin, first.token, { type: 'connection', state: 'connected' });
    await post(first.origin, first.token, { type: 'steam-toy-profile', profile: { nickname: 'active', avatar: 'https://i0.hdslb.com/x.png' } });
    await post(first.origin, first.token, { type: 'steam-toy-sync', state: 'synced' });
    const count = events.length, next = session(bridge.open());
    assert.equal(next.token, first.token); assert.equal(next.origin, first.origin);
    assert.equal(events.length, count); assert.equal(events.at(-1).profile.nickname, 'active'); assert.equal(events.at(-1).state, 'synced');
    bridge.setReport(report()); assert.equal((await connection.next()).type, 'report');
  } finally { await bridge.close(); }
});

test('close terminates the private server and active stream without an orphan listener', { timeout: 5000 }, async () => {
  const bridge = await createBrowserBridge(), { origin, token } = session(bridge.open());
  const connection = await stream(origin, token); await connection.next();
  await bridge.close(); await bridge.close();
  const ended = await connection.reader.read().then(value => value.done).catch(() => true);
  assert.equal(ended, true);
  await assert.rejects(fetch(origin + '/connect/'));
  assert.throws(() => bridge.open(), /BROWSER_BRIDGE_CLOSED/);
});

test('a slow old-page request cannot change the page that took over while its body was arriving', { timeout: 5000 }, async () => {
  const events = [], bridge = await createBrowserBridge({ onStatus: value => events.push(value) });
  try {
    const { origin, token } = session(bridge.open());
    const old = await stream(origin, token); await old.next();
    await post(origin, token, { type: 'connection', state: 'connected' });
    const body = JSON.stringify({ type: 'steam-toy-profile', profile: { nickname: 'old request', avatar: 'https://i0.hdslb.com/x.png' } });
    let request;
    await new Promise((resolve, reject) => {
      request = http.request(origin + '/status', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'X-Steam-Toy-Client': old.client, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Expect: '100-continue' } });
      request.once('continue', resolve); request.once('error', reject); request.flushHeaders();
    });
    const response = new Promise((resolve, reject) => {
      request.once('response', res => { res.resume(); res.once('end', () => resolve(res.statusCode)); }); request.once('error', reject);
    });
    const newer = await stream(origin, token, randomUUID()); await newer.next();
    await post(origin, token, { type: 'connection', state: 'connected' }, { 'X-Steam-Toy-Client': newer.client });
    await post(origin, token, { type: 'steam-toy-profile', profile: { nickname: 'new page', avatar: 'https://i0.hdslb.com/x.png' } }, { 'X-Steam-Toy-Client': newer.client });
    request.end(body);
    assert.equal(await response, 409); assert.equal(events.at(-1).profile.nickname, 'new page');
  } finally { await bridge.close(); }
});

const until = async predicate => {
  const end = Date.now() + 1000;
  while (!predicate()) { if (Date.now() > end) throw new Error('Status deadline exceeded'); await new Promise(resolve => setTimeout(resolve, 5)); }
};
async function linked(bridge, events) {
  const s = session(bridge.open()), connection = await stream(s.origin, s.token); await connection.next();
  await post(s.origin, s.token, { type: 'connection', state: 'connected' });
  await post(s.origin, s.token, { type: 'steam-toy-profile', profile: { nickname: 'current page', avatar: 'https://i0.hdslb.com/x.png' } });
  await post(s.origin, s.token, { type: 'steam-toy-sync', state: 'synced' });
  return { ...s, connection };
}

test('closing or failing a passive tab cannot overwrite the syncing account', { timeout: 5000 }, async () => {
  const events = [], bridge = await createBrowserBridge({ onStatus: value => events.push(value) });
  try {
    const s = await linked(bridge, events), passive = await stream(s.origin, s.token, randomUUID()); await passive.next();
    const count = events.length;
    for (const state of ['disconnected', 'error']) {
      const response = await post(s.origin, s.token, { type: 'connection', state }, { 'X-Steam-Toy-Client': passive.client });
      assert.equal(response.status, 200); assert.equal((await response.json()).active, false);
    }
    await post(s.origin, s.token, { type: 'steam-toy-profile', profile: null }, { 'X-Steam-Toy-Client': passive.client });
    await passive.reader.cancel(); await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(events.length, count); assert.equal(events.at(-1).profile.nickname, 'current page'); assert.equal(events.at(-1).state, 'synced');
  } finally { await bridge.close(); }
});

test('an explicit new pairing takes over once; old-page replies and closure cannot revoke it', { timeout: 5000 }, async () => {
  const events = [], bridge = await createBrowserBridge({ onStatus: value => events.push(value) });
  try {
    const s = await linked(bridge, events), newer = await stream(s.origin, s.token, randomUUID()); await newer.next();
    const headers = { 'X-Steam-Toy-Client': newer.client };
    await post(s.origin, s.token, { type: 'connection', state: 'connected' }, headers);
    assert.equal(events.at(-1).profile, null);
    await post(s.origin, s.token, { type: 'steam-toy-profile', profile: { nickname: 'new account', avatar: 'https://i0.hdslb.com/new.png' } }, headers);
    await post(s.origin, s.token, { type: 'steam-toy-sync', state: 'synced' }, headers);
    assert.deepEqual(await s.connection.next(), { type: 'replaced' }); assert.equal(await s.connection.next(), null);
    assert.equal((await post(s.origin, s.token, { type: 'connection', state: 'disconnected' })).status, 409);
    assert.equal(events.at(-1).profile.nickname, 'new account'); assert.equal(events.at(-1).state, 'synced');
  } finally { await bridge.close(); }
});

test('loss of the active page is reported even when an unrelated waiting tab remains open', { timeout: 5000 }, async () => {
  const events = [], bridge = await createBrowserBridge({ onStatus: value => events.push(value) });
  try {
    const s = await linked(bridge, events), passive = await stream(s.origin, s.token, randomUUID()); await passive.next();
    await s.connection.reader.cancel(); await until(() => events.at(-1).state === 'disconnected');
    assert.equal(events.at(-1).profile, null); assert.match(events.at(-1).message, /中断/);
    const restored = await stream(s.origin, s.token); await restored.next();
    await post(s.origin, s.token, { type: 'connection', state: 'connected' });
    await post(s.origin, s.token, { type: 'steam-toy-profile', profile: { nickname: 'restored', avatar: 'https://i0.hdslb.com/x.png' } });
    assert.equal(events.at(-1).profile.nickname, 'restored');
  } finally { await bridge.close(); }
});

test('many waiting tabs do not exhaust streams or evict the currently syncing page', { timeout: 5000 }, async () => {
  const events = [], bridge = await createBrowserBridge({ onStatus: value => events.push(value) });
  try {
    const s = await linked(bridge, events); let previous;
    for (let i = 0; i < 8; i++) {
      const current = await stream(s.origin, s.token, randomUUID()); await current.next();
      if (previous) { assert.deepEqual(await previous.next(), { type: 'replaced' }); assert.equal(await previous.next(), null); }
      previous = current;
    }
    bridge.setReport(report()); assert.equal((await s.connection.next()).type, 'report');
    assert.equal(events.at(-1).profile.nickname, 'current page'); assert.equal(events.at(-1).state, 'synced');
  } finally { await bridge.close(); }
});

test('replacing a response for the same page cannot clear its still-active identity', { timeout: 5000 }, async () => {
  const events = [], bridge = await createBrowserBridge({ onStatus: value => events.push(value) });
  try {
    const s = await linked(bridge, events), before = events.length;
    const replacement = await stream(s.origin, s.token); await replacement.next();
    assert.equal(await s.connection.next(), null); await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(events.length, before); assert.equal(events.at(-1).profile.nickname, 'current page');
  } finally { await bridge.close(); }
});

test('local authenticated stream preserves nested victory snapshots independently of mutable current gear', {timeout:5000},async()=>{
  const bridge=await createBrowserBridge();
  try{
    const {origin,token}=session(bridge.open()),connection=await stream(origin,token);await connection.next();
    const first=report();first.schemaVersion=3;first.localAchievementCount=0;
    first.equipment={mainWeapons:[{id:'IronBlade',level:8}],shadowWeapons:[],medicines:[null,{id:null,level:null}],accessories:[]};
    first.bosses[0].victories=[{kill:1,attempts:first.bosses[0].attempts,bestTimeMs:first.bosses[0].bestTimeMs,capturedAt:first.capturedAt,equipment:{...first.equipment,mainWeapons:[{id:'GuiTouBlade',level:3}]}}];
    bridge.setReport(first);const event=await connection.next();assert.deepEqual(event.report,first);
    first.equipment.mainWeapons[0].level=99;first.bosses[0].victories[0].equipment.mainWeapons[0].level=99;
    const reopened=await stream(origin,token,randomUUID()),stored=(await reopened.next()).report;
    assert.equal(stored.equipment.mainWeapons[0].level,8);assert.equal(stored.bosses[0].victories[0].equipment.mainWeapons[0].level,3);
  }finally{await bridge.close();}
});
