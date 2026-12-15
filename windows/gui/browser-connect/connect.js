const token = location.hash.slice(1);
const button = document.getElementById('connect');
const status = document.getElementById('status');
const identity = document.getElementById('identity');
const nickname = document.getElementById('nickname');
const toyUrl = 'https://www.bilibili.com/toy/pbz-record/index.html';
const toyOrigin = 'https://www.bilibilitoy.com';
const popupName = 'SteamToy_' + crypto.randomUUID().replaceAll('-', '');
const client = crypto.randomUUID();
let report = null, popup = null, activePort = null, offerTimer, heartbeatTimer, pendingPorts = [];
let sourceAlive = false, missedPongs = 0, disposed = false, replaced = false, currentAttempt = 0, lastProfile = null;
let statusQueue = Promise.resolve();
const source = new AbortController();

function message(text, error = false) { status.textContent = text; status.classList.toggle('error', error); }
function postStatus(value) {
  if (!sourceAlive || disposed || replaced) return Promise.resolve();
  const attempt = currentAttempt;
  // Keep claim -> profile -> cloud result ordered even when fetch requests are delayed.
  statusQueue = statusQueue.then(async () => {
    if (!sourceAlive || disposed || replaced || attempt !== currentAttempt) return;
    const response = await fetch('/status', { method: 'POST', headers: { 'Authorization': 'Bearer ' + token, 'X-Steam-Toy-Client': client, 'Content-Type': 'application/json' }, body: JSON.stringify(value), cache: 'no-store' });
    if (!response.ok) throw new Error('STATUS_REJECTED');
  }).catch(() => { if (!disposed && !replaced && sourceAlive) message('助手未能接收连接状态，请从助手重新打开连接页。', true); });
  return statusQueue;
}
function sendReport() { if (activePort) activePort.postMessage(report ? { type: 'steam-toy-report', report } : { type: 'steam-toy-clear' }); }
function stopOffers() { clearInterval(offerTimer); offerTimer = undefined; for (const port of pendingPorts) { if (port !== activePort) port.close(); } pendingPorts = []; }
function disconnect(text, reportToApp = true) {
  currentAttempt++; stopOffers(); clearInterval(heartbeatTimer); heartbeatTimer = undefined;
  if (activePort) { try { activePort.postMessage({ type: 'steam-toy-disconnect' }); } catch {} activePort.onmessage = null; activePort.onmessageerror = null; activePort.close(); activePort = null; }
  lastProfile = null;
  identity.hidden = true; nickname.textContent = '';
  if (text) message(text, true);
  if (reportToApp) void postStatus({ type: 'connection', state: 'disconnected' });
  button.disabled = !sourceAlive; button.textContent = '重新打开 B站并连接';
}

function pairedMessage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  if (value.type === 'steam-toy-pong') { missedPongs = 0; return; }
  if (value.type === 'steam-toy-disconnect') { disconnect('战绩页已离开或关闭，自动传送已停止。请重新连接。'); return; }
  if (value.type === 'steam-toy-ready') { sendReport(); return; }
  if (value.type === 'steam-toy-profile') {
    const profile = value.profile;
    if (profile !== null && (!profile || typeof profile.nickname !== 'string' || typeof profile.avatar !== 'string')) return;
    lastProfile = profile === null ? null : { nickname: profile.nickname, avatar: profile.avatar };
    identity.hidden = profile === null; nickname.textContent = profile?.nickname ?? '';
    void postStatus({ type: value.type, profile: lastProfile });
  } else if (value.type === 'steam-toy-sync' && ['waiting', 'syncing', 'synced', 'error'].includes(value.state)) {
    const messages = { waiting: '连接已建立，请在 Toy 页点击“关联并同步”。', syncing: 'Toy 正在保存本人战绩…', synced: 'Toy 已返回保存成功。游戏出现新的关键战绩时会自动更新。', error: 'Toy 尚未返回保存成功，请到战绩页查看提示并重试。' };
    message(messages[value.state], value.state === 'error');
    void postStatus({ type: value.type, state: value.state, ...(value.code === undefined ? {} : { code: String(value.code) }) });
  }
}

button.addEventListener('click', () => {
  if (!sourceAlive) return;
  const wasPaired = activePort !== null;
  disconnect(null, false);
  const attempt = currentAttempt, nonce = crypto.randomUUID();
  if (wasPaired) void postStatus({ type: 'connection', state: 'disconnected' });
  // A browser gesture is required here. Reuse our own named window without disabling
  // popup or opener protections; COOP isolation is reported as a failed connection.
  popup = window.open(toyUrl, popupName);
  if (!popup) { message('浏览器没有打开战绩页，请允许这次由你点击触发的窗口后重试。', true); void postStatus({ type: 'connection', state: 'error' }); return; }
  button.disabled = true; message('正在等待 B站战绩页连接…');
  const deadline = Date.now() + 20000;
  function offer() {
    if (attempt !== currentAttempt || activePort) return;
    if (!sourceAlive || popup.closed || Date.now() > deadline) { disconnect('战绩页未能连接，可能已关闭或被浏览器隔离。请重新点击连接。'); return; }
    try {
      for (let i = 0; i < popup.frames.length; i++) {
        const channel = new MessageChannel(), candidate = channel.port1;
        pendingPorts.push(candidate);
        candidate.onmessage = event => {
          const value = event.data;
          if (attempt !== currentAttempt || activePort || value?.type !== 'steam-toy-port-ready' || value.nonce !== nonce) return;
          activePort = candidate; candidate.onmessage = received => { if (attempt === currentAttempt && activePort === candidate) pairedMessage(received.data); };
          candidate.onmessageerror = () => { if (attempt === currentAttempt && activePort === candidate) disconnect('战绩页连接已中断，请重新连接。'); };
          // Activation prevents a delayed earlier candidate from replacing the chosen port.
          candidate.postMessage({ type: 'steam-toy-activate', nonce });
          stopOffers(); missedPongs = 0; sendReport();
          button.disabled = false; button.textContent = '重新打开 B站并连接';
          message('已连接默认浏览器。请在 Toy 页点击“关联并同步”，确认本人昵称头像。');
          void postStatus({ type: 'connection', state: 'connected' });
          heartbeatTimer = setInterval(() => {
            if (popup.closed) { disconnect('战绩页已关闭，自动传送已停止。请重新连接。'); return; }
            // Background game sessions throttle timers. Probe only while this page
            // is visible; a delayed hidden timer is not evidence of disconnection.
            if (document.hidden) { missedPongs = 0; return; }
            if (++missedPongs > 5) { disconnect('战绩页已失去响应，自动传送已停止。请重新连接。'); return; }
            activePort?.postMessage({ type: 'steam-toy-ping' });
          }, 2000);
        };
        candidate.start();
        popup.frames[i].postMessage({ type: 'steam-toy-connect', nonce }, toyOrigin, [channel.port2]);
      }
    } catch { disconnect('浏览器已隔离战绩窗口，无法建立连接。请关闭该窗口后重试。'); }
  }
  offer(); if (!activePort) offerTimer = setInterval(offer, 500);
});

async function receiveSource() {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) { message('这个连接地址已无效，请从 Windows 助手重新打开。', true); return; }
  let failures = 0;
  while (!disposed && !replaced && failures < 3) {
    let reader, terminal = false;
    try {
      const response = await fetch('/events', { headers: { 'Authorization': 'Bearer ' + token, 'X-Steam-Toy-Client': client }, cache: 'no-store', signal: source.signal });
      if ([400, 401, 403].includes(response.status)) terminal = true;
      if (!response.ok || !response.body) throw new Error('SOURCE_UNAVAILABLE');
      sourceAlive = true; failures = 0; button.disabled = false;
      if (activePort) {
        await postStatus({ type: 'connection', state: 'connected' });
        await postStatus({ type: 'steam-toy-profile', profile: lastProfile });
        message('本机连接已恢复，继续自动传送战绩。');
      } else message('本机助手已就绪，点击上方按钮继续。');
      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffered = '';
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buffered += decoder.decode(value, { stream: true });
        if (buffered.length > 1024 * 1024) { terminal = true; throw new Error('INVALID_SOURCE'); }
        let end;
        while ((end = buffered.indexOf('\n')) >= 0) {
          const line = buffered.slice(0, end); buffered = buffered.slice(end + 1);
          let value;
          try { value = JSON.parse(line); } catch { terminal = true; throw new Error('INVALID_SOURCE'); }
          if (value.type === 'replaced') {
            replaced = true; sourceAlive = false; disconnect(null, false); button.disabled = true;
            message('已改用另一个连接页。你可以关闭本页，当前战绩同步不会受影响。');
            return;
          }
          if (value.type === 'report') report = value.report;
          else if (value.type === 'clear') report = null;
          else continue;
          sendReport();
        }
      }
    } catch { /* Only reconnect this helper stream; keep the authorized Toy port while retrying. */ }
    finally {
      sourceAlive = false;
      if (reader) await reader.cancel().catch(() => {});
    }
    if (disposed || replaced) return;
    if (terminal) break;
    button.disabled = true; message('本机连接中断，正在自动重连…', true);
    failures++;
    await new Promise(resolve => setTimeout(resolve, failures * 1000));
  }
  if (!disposed && !replaced) {
    disconnect('本机助手已关闭或这次连接已过期。请从助手重新打开连接页。', false); button.disabled = true;
  }
}
window.addEventListener('pagehide', () => { disposed = true; disconnect(null, false); source.abort(); });
document.addEventListener('visibilitychange', () => {
  missedPongs = 0;
  if (!document.hidden && activePort) activePort.postMessage({ type: 'steam-toy-ping' });
});
void receiveSource();
