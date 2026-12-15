import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

// Execute the shipped connection-page controller against test-owned DOM/transport
// objects. No user browser, account, cookie, Toy SDK or cloud request is involved.
const code = await readFile(new URL('../gui/browser-connect/connect.js', import.meta.url), 'utf8');
const profile = { nickname: '测试少侠', avatar: 'https://i0.hdslb.com/test.png' };
async function until(predicate) {
  const deadline = Date.now() + 1000;
  while (!predicate()) { if (Date.now() > deadline) throw new Error('Controller deadline exceeded'); await new Promise(resolve => setTimeout(resolve, 5)); }
}
function page({ delayClaim = false, eventStatus = 200 } = {}) {
  const elements = Object.fromEntries(['connect','status','identity','nickname'].map(id => [id, { disabled: true, textContent: '', hidden: true, handlers: {}, classList: { toggle() {} }, addEventListener(type, handler) { this.handlers[type] = handler; } }]));
  const events = [], posts = [], ports = [], timeouts = new Map(), intervals = new Map(), windowEvents = {};
  let timerId = 0, releaseClaim, gateUsed = false;
  const popup = { closed: false, frames: [{ postMessage(value, origin, transferred) { const port = transferred[0].peer; queueMicrotask(() => port.onmessage?.({ data: { type: 'steam-toy-port-ready', nonce: value.nonce } })); } }] };
  class Port {
    onmessage = null; onmessageerror = null; closed = false; sent = [];
    postMessage(value) {
      this.sent.push(value);
      if (value.type === 'steam-toy-activate') queueMicrotask(() => {
        this.onmessage?.({ data: { type: 'steam-toy-profile', profile } });
        this.onmessage?.({ data: { type: 'steam-toy-sync', state: 'synced' } });
      });
    }
    start() {}
    close() { this.closed = true; }
  }
  const context = vm.createContext({
    location: { hash: '#' + 'A'.repeat(43) }, crypto: { randomUUID },
    document: { hidden: false, getElementById: id => elements[id], addEventListener() {} },
    window: { open: () => popup, addEventListener: (type, handler) => { windowEvents[type] = handler; } },
    MessageChannel: class { constructor() { this.port1 = new Port(); this.port2 = { peer: this.port1 }; ports.push(this.port1); } },
    AbortController, TextDecoder, Date,
    setTimeout: (callback, delay) => { const id = ++timerId; timeouts.set(id, { callback, delay }); return id; },
    setInterval: callback => { const id = ++timerId; intervals.set(id, callback); return id; },
    clearInterval: id => intervals.delete(id),
    fetch: async (url, options) => {
      if (url === '/events') {
        if (eventStatus !== 200) return { ok: false, status: eventStatus };
        let controller;
        const body = new ReadableStream({ start(value) { controller = value; } });
        let alive = true;
        const stream = { options, send(value) { if (alive) controller.enqueue(new TextEncoder().encode(JSON.stringify(value) + '\n')); }, end() { if (alive) { alive = false; controller.close(); } } };
        options.signal.addEventListener('abort', () => { if (alive) { alive = false; try { controller.error(new Error('ABORTED')); } catch {} } }, { once: true });
        events.push(stream); stream.send({ type: 'clear' });
        return { ok: true, status: 200, body };
      }
      assert.equal(url, '/status');
      const value = JSON.parse(options.body); posts.push({ value, headers: options.headers });
      if (delayClaim && !gateUsed && value.type === 'connection' && value.state === 'connected') { gateUsed = true; await new Promise(resolve => { releaseClaim = resolve; }); }
      return { ok: true, status: 200 };
    },
  });
  vm.runInContext(code, context, { filename: 'browser-connect/connect.js' });
  return {
    elements, events, posts, ports, timeouts, intervals,
    claim() { releaseClaim?.(); },
    async connect() { await until(() => elements.connect.disabled === false); elements.connect.handlers.click(); await until(() => ports.length > 0 && ports[0].sent.some(value => value.type === 'steam-toy-activate')); },
    retry() { const first = timeouts.entries().next().value; assert.ok(first, 'Expected a bounded reconnection delay'); timeouts.delete(first[0]); first[1].callback(); },
    close() { releaseClaim?.(); windowEvents.pagehide?.(); },
  };
}

test('page serializes claim, identity and actual Toy sync status and uses a unique page ID', async () => {
  const run = page({ delayClaim: true });
  try {
    await run.connect(); await until(() => run.posts.length === 1);
    assert.deepEqual(run.posts.map(item => item.value.type), ['connection']);
    run.claim(); await until(() => run.posts.length === 3);
    assert.deepEqual(run.posts.map(item => item.value.type), ['connection', 'steam-toy-profile', 'steam-toy-sync']);
    assert.equal(run.posts[2].value.state, 'synced');
    const client = run.events[0].options.headers['X-Steam-Toy-Client'];
    assert.match(client, /^[a-f0-9-]{36}$/); assert.ok(run.posts.every(item => item.headers['X-Steam-Toy-Client'] === client));
  } finally { run.close(); }
});

test('a temporary local-stream loss reconnects the same page without revoking Toy consent or inventing cloud success', async () => {
  const run = page();
  try {
    await run.connect(); await until(() => run.posts.length === 3);
    const oldPort = run.ports[0]; run.events[0].end(); await until(() => run.timeouts.size > 0);
    assert.equal(oldPort.closed, false); assert.ok(!oldPort.sent.some(value => value.type === 'steam-toy-disconnect'));
    const before = run.posts.length; run.retry(); await until(() => run.events.length === 2 && run.posts.length >= before + 2);
    assert.equal(run.events[1].options.headers['X-Steam-Toy-Client'], run.events[0].options.headers['X-Steam-Toy-Client']);
    assert.deepEqual(run.posts.slice(before).map(item => item.value.type), ['connection', 'steam-toy-profile']);
    assert.equal(oldPort.closed, false); assert.equal(run.elements.nickname.textContent, profile.nickname);
    assert.ok(!run.posts.slice(before).some(item => item.value.state === 'synced'));
  } finally { run.close(); }
});

test('a page replaced by a newly paired page stops once and cannot retry or report a stale disconnect', async () => {
  const run = page();
  try {
    await run.connect(); await until(() => run.posts.length === 3);
    const before = run.posts.length;
    run.events[0].send({ type: 'replaced' }); await until(() => run.elements.connect.disabled && run.ports[0].closed);
    assert.match(run.elements.status.textContent, /另一个连接页/);
    assert.equal(run.events.length, 1); assert.equal(run.timeouts.size, 0); assert.equal(run.posts.length, before);
    run.close(); await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(run.posts.length, before);
  } finally { run.close(); }
});

test('an expired helper address stops instead of repeatedly trying to connect', async () => {
  const run = page({ eventStatus: 401 });
  try {
    await until(() => /连接已过期/.test(run.elements.status.textContent));
    assert.equal(run.elements.connect.disabled, true); assert.equal(run.timeouts.size, 0); assert.equal(run.posts.length, 0);
  } finally { run.close(); }
});

test('re-pairing this same page retires its previous account before claiming a new pairing', async () => {
  const run = page();
  try {
    await run.connect(); await until(() => run.posts.length === 3);
    const previous = run.ports[0], before = run.posts.length;
    run.elements.connect.handlers.click();
    await until(() => run.posts.length >= before + 4);
    assert.equal(previous.closed, true);
    assert.deepEqual(run.posts.slice(before).map(item => item.value.type === 'connection' ? item.value.state : item.value.type), ['disconnected','connected','steam-toy-profile','steam-toy-sync']);
  } finally { run.close(); }
});
