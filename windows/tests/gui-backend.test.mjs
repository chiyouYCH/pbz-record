import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, copyFile, readFile, rename, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createCipheriv, createHash, randomUUID } from 'node:crypto';

const backend = fileURLToPath(new URL('../gui/backend.mjs', import.meta.url));
const fixtureDirectory = process.env.PBZ_SAMPLE_DIR;
const privateSamples = !fixtureDirectory && 'Set PBZ_SAMPLE_DIR to private main/early/empty.sav files';

async function steamFixture(root, accounts = []) {
  const steam = path.join(root, 'Steam');
  await mkdir(path.join(steam, 'steamapps'), { recursive: true });
  await writeFile(path.join(steam, 'steamapps', 'appmanifest_4115450.acf'), '"AppState" { "appid" "4115450" "installdir" "PBZ" "buildid" "26266538" }');
  const saves = [];
  for (const [index, sample] of accounts.entries()) {
    const folder = path.join(steam, 'steamapps', 'common', 'PBZ', 'ProjectPBZ', 'Saved', 'SaveGames', 'Steam', `7656119000000000${index + 1}`);
    await mkdir(folder, { recursive: true });
    const save = path.join(folder, 'PBZSaveGame.sav');
    await copyFile(path.join(fixtureDirectory, sample + '.sav'), save);
    saves.push(save);
  }
  return { steam, saves };
}

// Test-only PBZS construction follows the public format fixtures in pbzs.test.mjs.
function syntheticSave(secondSlotSchema = 2, firstDeaths = 12, {slotNames=['AutoSave0','AutoSave1'], dragonAttempts, time=120, difficulty=3, documents, pointer='AutoSave0'} = {}) {
  const gameplay = (deaths, schema) => ({
    PBZGameSystem: { CycleCount: 0, CycleCountSchema: schema, DifficultModeByte: difficulty, HasGameTime: time },
    PBZDeathMeta: { DiedTimes: deaths },
    BossRecord: dragonAttempts===undefined?{}:{BP_Monster_MoTian_LongZhu_01:{Records:{'0_3':{AttemptCount:dragonAttempts}}}},
    EventPipeline:{FlowTags:['lz.龙柱.崩塌1']},
  });
  const slots = [
    ['__Advanced__', { LastContinueSlot: pointer }],
    ...slotNames.map((name,i)=>[name,documents?.[i]??gameplay(i===0?firstDeaths:34,i===0?2:secondSlotSchema)]),
  ];
  let offset = 0;
  const entries = slots.map(([name, document]) => {
    const payload = Buffer.from(typeof document==='string'?document:JSON.stringify(document)), nameBytes = Buffer.from(name);
    const data = Buffer.concat([Buffer.from([0x50, 0x42, 0x5a, 0x53, 1, 0, 0, 0]), payload]);
    const fields = Buffer.alloc(16); fields.writeUInt16LE(nameBytes.length);
    fields[2] = 0; fields[3] = 0; fields.writeUInt32LE(payload.length, 4);
    fields.writeUInt32LE(offset, 8); fields.writeUInt32LE(data.length, 12); offset += data.length;
    return { directory: Buffer.concat([fields.subarray(0, 2), nameBytes, fields.subarray(2)]), data };
  });
  const header = Buffer.alloc(12); header.write('PBZS'); header.writeUInt16LE(0x0103, 4);
  header.writeUInt16LE(slots.length, 6); header.writeUInt32LE(48 + entries.reduce((n, e) => n + e.directory.length, 0), 8);
  const nonce = Buffer.alloc(12);
  // This is upstream's fixed build-format key, not an account credential.
  const cipher = createCipheriv('aes-256-gcm', Buffer.from('15a1fe0f55e0eb298e7c9461548351696a2a0700ed2d17ba1f871457e8f93e2d', 'hex'), nonce);
  const encrypted = Buffer.concat([cipher.update(Buffer.concat([header, ...entries.map(e => e.directory)])), cipher.final()]);
  return Buffer.concat([header, Buffer.from([0x50, 0x42, 0x5a, 0x53, 1, 1, 0, 0]), nonce, cipher.getAuthTag(), encrypted, ...entries.map(e => e.data)]);
}

async function syntheticSteamFixture(root, secondSlotSchema = 2) {
  const { steam } = await steamFixture(root);
  const folder = path.join(steam, 'steamapps', 'common', 'PBZ', 'ProjectPBZ', 'Saved', 'SaveGames', 'Steam', '76561190000000001');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'PBZSaveGame.sav'), syntheticSave(secondSlotSchema));
  return steam;
}

async function reportStream(link) {
  const url = new URL(link.url);
  const response = await fetch(url.origin + '/events', { headers: { Authorization: 'Bearer ' + url.hash.slice(1), 'X-Steam-Toy-Client': randomUUID() }, signal: AbortSignal.timeout(6000) });
  assert.equal(response.status, 200);
  return response.body.getReader();
}

async function streamMessages(reader) {
  const result = await reader.read();
  assert.equal(result.done, false);
  return new TextDecoder().decode(result.value).trim().split('\n').map(line => JSON.parse(line));
}

function startBackend(steam, root) {
  const child = spawn(process.execPath, [backend], {
    env: { ...process.env, STEAM_TOY_TEST_ROOTS: JSON.stringify([steam]), STEAM_TOY_DATA_DIR: path.join(root, 'our-data') },
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  const messages = [];
  let stdout = '', stderr = '', buffered = '', closed = false;
  const exit = new Promise(resolve => child.once('close', (code, signal) => { closed = true; resolve({ code, signal }); }));
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', text => {
    stdout += text; buffered += text;
    let newline;
    while ((newline = buffered.indexOf('\n')) >= 0) {
      const line = buffered.slice(0, newline); buffered = buffered.slice(newline + 1);
      if (line) messages.push(JSON.parse(line));
    }
  });
  child.stderr.on('data', text => { stderr += text; });
  async function waitFor(predicate, start = 0) {
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      const result = messages.slice(start).find(predicate);
      if (result) return result;
      if (closed) assert.fail('GUI backend exited before the expected message');
      await delay(20);
    }
    assert.fail('GUI backend did not emit the expected message before its deadline');
  }
  return {
    child, messages, waitFor, exit,
    send(command) { child.stdin.write(JSON.stringify(command) + '\n'); },
    output() { return { stdout, stderr }; },
    async close() {
      if (!closed) child.stdin.end();
      const result = await Promise.race([exit, delay(3000).then(() => null)]);
      if (!result) { child.kill('SIGKILL'); await exit; assert.fail('GUI backend did not stop after parent stdin closed'); }
      return result;
    },
  };
}

for (const platform of ['Epic', 'WeGame']) {
  test(`${platform} layout: select, label, authenticate, live-update and remember the source without exposing its ID`, async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'steamtoy-platform-')); let run;
    try {
      const { steam } = await steamFixture(root);
      const game = path.join(root, 'game');
      const folder = path.join(game, 'ProjectPBZ', 'Saved', 'SaveGames', platform, 'private-store-account');
      await mkdir(folder, { recursive: true });
      const file = path.join(folder, 'PBZSaveGame.sav');
      await writeFile(file, syntheticSave());
      run = startBackend(steam, root); await run.waitFor(m => m.state === 'no-save');
      run.child.stdin.write(JSON.stringify({ type: 'set-game-directory', gameDirectory: game }) + '\n');
      const accounts = await run.waitFor(m => m.type === 'accounts' && m.accounts.length === 1);
      assert.equal(accounts.accounts[0].label, platform + ' 存档 1');
      assert.equal(JSON.stringify(accounts).includes('private-store-account'), false);
      const report = await run.waitFor(m => m.type === 'report');
      assert.equal(report.report.totalDeaths, 12);
      assert.equal(report.report.gameVersion, null);
      assert.equal(JSON.stringify(report.report).includes('private-store-account'), false);
      const index = run.messages.length;
      await writeFile(file, syntheticSave(2, 29));
      await run.waitFor(m => m.type === 'report' && m.report.totalDeaths === 29, index);
      await run.close(); run = startBackend(steam, root);
      await run.waitFor(m => m.type === 'report' && m.report.totalDeaths === 29);
      // Unsupported platform formats must not replace the last valid local report.
      const before = await readFile(path.join(root, 'our-data', 'report.json'), 'utf8');
      await writeFile(file, 'unsupported platform container');
      await run.waitFor(m => m.code === 'PBZ_INVALID_CONTAINER');
      assert.equal(await readFile(path.join(root, 'our-data', 'report.json'), 'utf8'), before);
    } finally { await run?.close(); await rm(root, { recursive: true, force: true }); }
  });
}

test('an explicitly selected save folder is remembered and watches an unrecognised store layout', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'steamtoy-save-folder-')); let run;
  try {
    const { steam } = await steamFixture(root);
    const folder = path.join(root, 'opaque save location'); await mkdir(folder);
    await writeFile(path.join(folder, 'PBZSaveGame.sav'), syntheticSave());
    run = startBackend(steam, root); await run.waitFor(m => m.state === 'no-save');
    run.child.stdin.write(JSON.stringify({ type: 'set-game-directory', gameDirectory: folder }) + '\n');
    const accounts = await run.waitFor(m => m.type === 'accounts' && m.accounts.length === 1);
    assert.equal(accounts.accounts[0].label, '本地 存档 1');
    await run.waitFor(m => m.type === 'report');
    await run.close(); run = startBackend(steam, root);
    await run.waitFor(m => m.type === 'report');
  } finally { await run?.close(); await rm(root, { recursive: true, force: true }); }
});

test('GUI backend reports a missing save without exposing a path and stops on parent EOF', { timeout: 10000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'steam-toy-gui-empty-'));
  let run;
  try {
    const { steam } = await steamFixture(root);
    run = startBackend(steam, root);
    await run.waitFor(message => message.type === 'status' && message.state === 'no-save');
    run.child.stdin.write('{"type":"not-supported","private":"do-not-echo-this"}\n');
    await run.waitFor(message => message.code === 'PBZ_INVALID_COMMAND');
    const result = await run.close();
    assert.equal(result.code, 0);
    assert.equal(run.output().stderr, '');
    assert.ok(!run.output().stdout.includes(root));
    assert.ok(!run.output().stdout.includes('do-not-echo-this'));
  } finally { if (run) await run.close(); await rm(root, { recursive: true, force: true }); }
});

test('switching to an unreadable slot clears both active and newly connected browser reports', { timeout: 15000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'steam-toy-slot-error-'));
  let run, reader, reconnected;
  try {
    const steam = await syntheticSteamFixture(root, 1);
    run = startBackend(steam, root);
    await run.waitFor(message => message.type === 'report' && message.report.slot === 'AutoSave0');
    run.send({ type: 'open-browser' });
    const link = await run.waitFor(message => message.type === 'browser-link');
    reader = await reportStream(link);
    assert.equal((await streamMessages(reader))[0].report.totalDeaths, 12);
    const switching = run.messages.length;
    run.send({ type: 'select-slot', id: 'AutoSave1' });
    await run.waitFor(message => message.type === 'status' && message.code === 'PBZ_UNSUPPORTED_CYCLE_SCHEMA', switching);
    assert.deepEqual(await streamMessages(reader), [{ type: 'clear' }]);
    reconnected = await reportStream(link);
    assert.deepEqual(await streamMessages(reconnected), [{ type: 'clear' }]);
    assert.ok(!run.messages.slice(switching).some(message => message.type === 'report'));
    assert.equal(run.output().stderr, '');
  } finally {
    if (reader) await reader.cancel().catch(() => {});
    if (reconnected) await reconnected.cancel().catch(() => {});
    if (run) await run.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('switching slots while paused clears the browser until the new slot is read on resume', { timeout: 15000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'steam-toy-slot-paused-'));
  let run, reader;
  try {
    const steam = await syntheticSteamFixture(root);
    run = startBackend(steam, root);
    await run.waitFor(message => message.type === 'report');
    run.send({ type: 'open-browser' });
    const link = await run.waitFor(message => message.type === 'browser-link');
    reader = await reportStream(link);
    assert.equal((await streamMessages(reader))[0].report.slot, 'AutoSave0');
    run.send({ type: 'pause' });
    await run.waitFor(message => message.type === 'status' && message.state === 'paused');
    const switching = run.messages.length;
    run.send({ type: 'select-slot', id: 'AutoSave1' });
    await run.waitFor(message => message.type === 'clear', switching);
    assert.deepEqual(await streamMessages(reader), [{ type: 'clear' }]);
    assert.ok(!run.messages.slice(switching).some(message => message.type === 'report'));
    run.send({ type: 'resume' });
    const resumed = await run.waitFor(message => message.type === 'report' && message.report.slot === 'AutoSave1', switching);
    assert.equal(resumed.selectedSlot, 'AutoSave1');
    assert.ok(resumed.slots.some(slot => slot.id === 'AutoSave0') && resumed.slots.some(slot => slot.id === 'AutoSave1'));
    const messages = await streamMessages(reader);
    assert.equal(messages[0].type, 'report'); assert.equal(messages[0].report.slot, 'AutoSave1');
    assert.equal(messages[0].report.totalDeaths, 34);
    assert.equal(run.output().stderr, '');
  } finally {
    if (reader) await reader.cancel().catch(() => {});
    if (run) await run.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('GUI backend automatically reads, pauses, resumes, refreshes and switches slots without an import', {
  timeout: 25000, skip: privateSamples,
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'steam-toy-gui-live-'));
  let run;
  try {
    const { steam, saves } = await steamFixture(root, ['early']);
    const rawOriginalHash = createHash('sha256').update(await readFile(path.join(fixtureDirectory, 'main.sav'))).digest('hex');
    run = startBackend(steam, root);
    const initial = await run.waitFor(message => message.type === 'report');
    assert.equal(initial.report.slot, 'AutoSave0');
    assert.equal(initial.selectedSlot, '');
    assert.equal(initial.report.source, 'local-save');
    assert.ok(initial.slots.some(item => item.id === 'AutoSave0'));
    assert.ok(initial.slots.some(item => item.id === ''));
    assert.ok(initial.slots.some(item => item.id === 'AutoSave0' && item.label.includes('逆天者')));
    assert.ok(initial.slots.every(item => !item.label.includes('难度代码')));
    run.send({ type: 'pause' });
    await run.waitFor(message => message.type === 'status' && message.state === 'paused');
    const pausedReport = await readFile(path.join(root, 'our-data', 'report.json'));
    const pausedIndex = run.messages.length;
    await copyFile(path.join(fixtureDirectory, 'main.sav'), saves[0] + '.new');
    await rename(saves[0] + '.new', saves[0]);
    await delay(1400);
    assert.ok(!run.messages.slice(pausedIndex).some(message => message.type === 'report'));
    assert.deepEqual(await readFile(path.join(root, 'our-data', 'report.json')), pausedReport);
    run.send({ type: 'resume' });
    const resumed = await run.waitFor(message => message.type === 'report' && message.report.totalDeaths === 73, pausedIndex);
    assert.equal(resumed.report.bosses.filter(boss => boss.kills > 0).length, 7);
    const refreshIndex = run.messages.length;
    run.send({ type: 'refresh' });
    await run.waitFor(message => message.type === 'report' && message.report.totalDeaths === 73, refreshIndex);
    const slotIndex = run.messages.length;
    run.send({ type: 'select-slot', id: 'AutoSave2' });
    const older = await run.waitFor(message => message.type === 'report' && message.report.slot === 'AutoSave2', slotIndex);
    assert.equal(older.selectedSlot, 'AutoSave2');
    const transition = run.messages.slice(slotIndex);
    assert.ok(transition.findIndex(message => message.type === 'clear') < transition.findIndex(message => message.type === 'report'));
    assert.equal(createHash('sha256').update(await readFile(path.join(fixtureDirectory, 'main.sav'))).digest('hex'), rawOriginalHash);
    assert.equal(run.output().stderr, '');
    assert.ok(!run.output().stdout.includes(root));
    assert.ok(!run.output().stdout.includes('76561190000000001'));
    const result = await run.close(); assert.equal(result.code, 0);
  } finally { if (run) await run.close(); await rm(root, { recursive: true, force: true }); }
});

test('GUI backend requires an account choice and clears the previous account before displaying another', {
  timeout: 20000, skip: privateSamples,
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'steam-toy-gui-accounts-'));
  let run;
  try {
    const { steam } = await steamFixture(root, ['main', 'early']);
    run = startBackend(steam, root);
    const accounts = await run.waitFor(message => message.type === 'accounts' && message.accounts.length === 2);
    assert.equal(accounts.selectedAccount, null);
    await run.waitFor(message => message.type === 'status' && message.state === 'select-account');
    assert.ok(!run.messages.some(message => message.type === 'report'));
    run.send({ type: 'select-account', id: '1' });
    const first = await run.waitFor(message => message.type === 'report');
    assert.notEqual(first.report.totalDeaths, 73);
    const switchingIndex = run.messages.length;
    run.send({ type: 'select-account', id: '0' });
    await run.waitFor(message => message.type === 'report' && message.report.totalDeaths === 73, switchingIndex);
    const transition = run.messages.slice(switchingIndex);
    assert.ok(transition.findIndex(message => message.type === 'clear') < transition.findIndex(message => message.type === 'report'));
    assert.ok(!run.output().stdout.includes(root));
    assert.ok(!run.output().stdout.includes('7656119000000000'));
    assert.equal(run.output().stderr, '');
    const result = await run.close(); assert.equal(result.code, 0);
  } finally { if (run) await run.close(); await rm(root, { recursive: true, force: true }); }
});

test('default-browser command starts a local authenticated report stream and closes it on parent EOF', {
  timeout: 15000, skip: privateSamples,
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'steam-toy-browser-live-'));
  let run, reader;
  try {
    const { steam, saves } = await steamFixture(root, ['main']);
    run = startBackend(steam, root);
    await run.waitFor(message => message.type === 'report');
    run.send({ type: 'open-browser' });
    const link = await run.waitFor(message => message.type === 'browser-link');
    const url = new URL(link.url);
    assert.equal(url.hostname, '127.0.0.1');
    assert.equal(url.pathname, '/connect/');
    assert.match(url.hash, /^#[A-Za-z0-9_-]{43}$/);
    const response = await fetch(url.origin + '/events', { headers: { Authorization: 'Bearer ' + url.hash.slice(1), 'X-Steam-Toy-Client': randomUUID() } });
    assert.equal(response.status, 200);
    reader = response.body.getReader();
    const first = await reader.read();
    const message = JSON.parse(new TextDecoder().decode(first.value).trim().split('\n')[0]);
    assert.equal(message.type, 'report');
    assert.equal(message.report.source, 'local-save');
    assert.equal(message.report.totalDeaths, 73);
    assert.equal(message.report.bosses.filter(boss => boss.kills > 0).length, 7);
    const nextIndex = run.messages.length;
    await copyFile(path.join(fixtureDirectory, 'early.sav'), saves[0] + '.new');
    await rename(saves[0] + '.new', saves[0]);
    const update = await run.waitFor(value => value.type === 'report' && value.report.totalDeaths !== 73, nextIndex);
    const next = await reader.read();
    const streamedUpdate = JSON.parse(new TextDecoder().decode(next.value).trim().split('\n')[0]);
    assert.equal(streamedUpdate.type, 'report');
    assert.equal(streamedUpdate.report.totalDeaths, update.report.totalDeaths);
    assert.equal(streamedUpdate.report.playTimeSeconds, update.report.playTimeSeconds);
    const result = await run.close();
    assert.equal(result.code, 0);
    const end = await reader.read();
    assert.equal(end.done, true);
    assert.equal(run.output().stderr, '');
  } finally {
    if (reader) await reader.cancel().catch(() => {});
    if (run) await run.close();
    await rm(root, { recursive: true, force: true });
  }
});


test('manual folder selection is validated, watched, remembered and can return to automatic lookup', { timeout: 20000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'steam-toy-manual-'));
  let run, reader;
  try {
    const { steam } = await steamFixture(root);
    const manualSteam = await syntheticSteamFixture(path.join(root, '手动目录'));
    const gameDirectory = path.join(manualSteam, 'steamapps', 'common', 'PBZ');
    const save = path.join(gameDirectory, 'ProjectPBZ', 'Saved', 'SaveGames', 'Steam', '76561190000000001', 'PBZSaveGame.sav');
    run = startBackend(steam, root);
    await run.waitFor(message => message.state === 'no-save');
    run.send({ type: 'set-game-directory', gameDirectory: ' "' + gameDirectory + '" ' });
    const applied = await run.waitFor(message => message.type === 'game-directory-result');
    assert.equal(applied.state, 'ready'); assert.equal(applied.gameDirectory, gameDirectory);
    await run.waitFor(message => message.type === 'report' && message.report.totalDeaths === 12);
    const settingFile = path.join(root, 'our-data', 'game-directory.json');
    assert.deepEqual(JSON.parse(await readFile(settingFile, 'utf8')), { gameDirectory });
    const next = run.messages.length;
    await writeFile(save + '.new', syntheticSave(2, 55)); await rename(save + '.new', save);
    await run.waitFor(message => message.type === 'report' && message.report.totalDeaths === 55, next);
    run.send({ type: 'open-browser' });
    const link = await run.waitFor(message => message.type === 'browser-link');
    reader = await reportStream(link);
    const streamed = await streamMessages(reader);
    assert.equal(streamed[0].report.totalDeaths, 55);
    assert.ok(!JSON.stringify(streamed).includes('gameDirectory') && !JSON.stringify(streamed).includes(root) && !JSON.stringify(streamed).includes('76561190000000001'));
    await run.close(); run = startBackend(steam, root);
    await run.waitFor(message => message.type === 'report' && message.report.totalDeaths === 55);
    const before = run.messages.length, goodReport = await readFile(path.join(root, 'our-data', 'report.json'));
    run.send({ type: 'set-game-directory', gameDirectory: root });
    const rejected = await run.waitFor(message => message.type === 'game-directory-result' && message.state === 'error', before);
    assert.equal(rejected.code, 'PBZ_GAME_DIRECTORY_INVALID');
    assert.deepEqual(JSON.parse(await readFile(settingFile, 'utf8')), { gameDirectory });
    assert.deepEqual(await readFile(path.join(root, 'our-data', 'report.json')), goodReport);
    const resumed = run.messages.length;
    await writeFile(save + '.new', syntheticSave(2, 56)); await rename(save + '.new', save);
    await run.waitFor(message => message.type === 'report' && message.report.totalDeaths === 56, resumed);
    const automatic = run.messages.length;
    run.send({ type: 'use-auto-directory', gameDirectory: null });
    await run.waitFor(message => message.type === 'game-directory-result' && message.state === 'ready' && message.gameDirectory === null, automatic);
    await run.waitFor(message => message.state === 'no-save', automatic);
    await assert.rejects(readFile(settingFile), { code: 'ENOENT' });
    assert.ok(run.messages.slice(automatic).some(message => message.type === 'clear'));
  } finally { if (reader) await reader.cancel().catch(() => {}); if (run) await run.close(); await rm(root, { recursive: true, force: true }); }
});

test('manual game location waits for the first save and then starts reading automatically', { timeout: 12000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'steam-toy-manual-first-')); let run;
  try {
    const { steam } = await steamFixture(root), gameDirectory = path.join(root, 'new game');
    await mkdir(path.join(gameDirectory, 'ProjectPBZ'), { recursive: true });
    run = startBackend(steam, root); await run.waitFor(message => message.state === 'no-save');
    const start = run.messages.length; run.send({ type: 'set-game-directory', gameDirectory });
    await run.waitFor(message => message.type === 'game-directory-result' && message.state === 'ready', start);
    await run.waitFor(message => message.state === 'no-save' && message.message.includes('目录已确认'), start);
    assert.ok(!run.messages.some(message => message.type === 'report'));
    const folder = path.join(gameDirectory, 'ProjectPBZ', 'Saved', 'SaveGames', 'Steam', '76561190000000001');
    await mkdir(folder, { recursive: true }); await writeFile(path.join(folder, 'PBZSaveGame.sav'), syntheticSave());
    await run.waitFor(message => message.type === 'report' && message.report.totalDeaths === 12, start);
  } finally { if (run) await run.close(); await rm(root, { recursive: true, force: true }); }
});

test('corrupt local directory settings expose a recoverable error instead of silently changing the source', { timeout: 10000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'steam-toy-directory-settings-')); let run;
  try {
    const steam = await syntheticSteamFixture(root);
    await mkdir(path.join(root, 'our-data')); await writeFile(path.join(root, 'our-data', 'game-directory.json'), '{broken');
    run = startBackend(steam, root);
    await run.waitFor(message => message.code === 'PBZ_SETTINGS_READ_FAILED');
    assert.ok(!run.messages.some(message => message.type === 'report'));
    run.send({ type: 'use-auto-directory' });
    await run.waitFor(message => message.type === 'report' && message.report.totalDeaths === 12);
    await assert.rejects(readFile(path.join(root, 'our-data', 'game-directory.json')), { code: 'ENOENT' });
  } finally { if (run) await run.close(); await rm(root, { recursive: true, force: true }); }
});


test('manual refresh keeps live dragon attempts instead of treating them as an offline baseline', {timeout:15000},async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-refresh-dragon-'));let run;
  try{
    const steam=await syntheticSteamFixture(root),file=path.join(steam,'steamapps','common','PBZ','ProjectPBZ','Saved','SaveGames','Steam','76561190000000001','PBZSaveGame.sav');
    await writeFile(file,syntheticSave(2,12,{dragonAttempts:30,time:100}));
    run=startBackend(steam,root);await run.waitFor(m=>m.type==='report');
    await run.waitFor(m=>m.type==='status'&&m.state==='ready');
    let marker=run.messages.length;
    await writeFile(file+'.new',syntheticSave(2,12,{dragonAttempts:31,time:110}));await rename(file+'.new',file);
    run.send({type:'refresh'});
    let message=await run.waitFor(m=>m.type==='report'&&m.report.playTimeSeconds===110,marker);
    assert.equal(message.report.bosses.find(b=>b.id==='steamtoy_longzhu_point_1')?.attempts,1);
    marker=run.messages.length;
    await writeFile(file+'.new',syntheticSave(2,12,{dragonAttempts:32,time:120}));await rename(file+'.new',file);
    message=await run.waitFor(m=>m.type==='report'&&m.report.playTimeSeconds===120,marker);
    assert.equal(message.report.bosses.find(b=>b.id==='steamtoy_longzhu_point_1')?.attempts,2);
  }finally{if(run)await run.close();await rm(root,{recursive:true,force:true});}
});

test('slot choices follow added removed and relabelled saves even when the selected report is unchanged or invalid', {timeout:20000},async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-live-slots-'));let run;
  try{
    const steam=await syntheticSteamFixture(root),file=path.join(steam,'steamapps','common','PBZ','ProjectPBZ','Saved','SaveGames','Steam','76561190000000001','PBZSaveGame.sav');
    await writeFile(file,syntheticSave(2,12,{slotNames:['AutoSave0']}));
    run=startBackend(steam,root);await run.waitFor(m=>m.type==='report');
    async function replace(options){const marker=run.messages.length;await writeFile(file+'.new',syntheticSave(2,12,options));await rename(file+'.new',file);return marker;}
    let marker=await replace({slotNames:['AutoSave0','AutoSave1']});
    await run.waitFor(m=>m.type==='slots'&&m.slots.some(s=>s.id==='AutoSave1'),marker);
    marker=await replace({slotNames:['AutoSave0','AutoSave2'],difficulty:2});
    await run.waitFor(m=>m.type==='slots'&&m.slots.some(s=>s.id==='AutoSave2'&&s.label.includes('破局者'))&&!m.slots.some(s=>s.id==='AutoSave1'),marker);
    run.send({type:'select-slot',id:'AutoSave2'});
    await run.waitFor(m=>m.type==='report'&&m.report.slot==='AutoSave2',marker);
    marker=await replace({slotNames:['AutoSave0']});
    await run.waitFor(m=>m.type==='slots'&&!m.slots.some(s=>s.id==='AutoSave2'),marker);
    await run.waitFor(m=>m.code==='PBZ_INVALID_SLOT',marker);
    marker=run.messages.length;run.send({type:'select-slot',id:''});
    await run.waitFor(m=>m.type==='report'&&m.report.slot==='AutoSave0',marker);
    assert.equal(run.output().stderr,'');
  }finally{if(run)await run.close();await rm(root,{recursive:true,force:true});}
});


test('Nightmare continue selection exposes separate cycles, correct menu labels, and retains the other cycle through fixed-slot browsing and restart', async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-nightmare-backend-'));let run;
  try {
    const steam=await syntheticSteamFixture(root);
    const save=path.join(steam,'steamapps','common','PBZ','ProjectPBZ','Saved','SaveGames','Steam','76561190000000001','PBZSaveGame.sav');
    const old={PBZGameSystem:{CycleCount:0,CycleCountSchema:2,DifficultModeByte:3,HasGameTime:1000},PBZDeathMeta:{DiedTimes:12},
      Inventory:{MainWeapons:['GuiTouBlade'],MainWeaponInfos:{GuiTouBlade:{WeaponLevel:5}}},BossRecord:{ordinary:{Records:{'0_3':{AttemptCount:9,KillCount:2,BestTimeMs:4000}}}}};
    const next={PBZGameSystem:{CycleCount:1,CycleCountSchema:2,DifficultModeByte:4,HasGameTime:1007,CurrentCycleGameTime:7,CycleStartDiedTimes:12,NightmareLineageId:'771422D44E31744C917755B35BC1E2E9'},PBZDeathMeta:{DiedTimes:12},
      Inventory:{MainWeapons:['IronBlade'],MainWeaponInfos:{IronBlade:{WeaponLevel:9}}},BossRecord:{ordinary:{Records:{'0_3':{AttemptCount:9,KillCount:2,BestTimeMs:4000},'1_4':{AttemptCount:1,KillCount:1,BestTimeMs:2000}}}}};
    const bytes=syntheticSave(2,12,{slotNames:['AutoSave0','NightmareRun0','ManualSave1'],documents:[old,next,'not json'],pointer:'NightmareRun0'});await writeFile(save,bytes);
    run=startBackend(steam,root);
    const first=await run.waitFor(m=>m.type==='report');assert.equal(first.report.slot,'NightmareRun0');assert.equal(first.report.schemaVersion,4);assert.equal(first.report.cycle,'第 2 周目');assert.equal(first.report.totalDeaths,0);assert.equal(first.report.playTimeSeconds,7);assert.equal(first.report.bosses[0].kills,1);assert.equal(first.report.history[0].report.bosses[0].kills,2);
    assert.match(first.slots.find(s=>s.id==='ManualSave1').label,/周目未知/);
    const choice=first.slots.find(s=>s.id==='NightmareRun0');assert.match(choice.label,/六十六天存档 1.*第 2 周目.*六十六天/);assert.doesNotMatch(choice.label,/手动/);
    let before=run.messages.length;run.send({type:'select-slot',id:'AutoSave0'});
    const fixed=await run.waitFor(m=>m.type==='report'&&m.report.slot==='AutoSave0',before);assert.equal(fixed.report.schemaVersion,4);assert.equal(fixed.report.cycle,'第 1 周目');assert.equal(fixed.report.bosses[0].kills,2);assert.equal(fixed.report.history.find(h=>h.report.cycle==='第 2 周目').report.bosses[0].kills,1);assert.match(fixed.report.progressId,/^snapshot-/);
    before=run.messages.length;run.send({type:'select-slot',id:''});const current=await run.waitFor(m=>m.type==='report'&&m.report.slot==='NightmareRun0',before);assert.equal(current.report.bosses[0].kills,1);assert.equal(current.report.history[0].report.bosses[0].kills,2);
    assert.deepEqual(await readFile(save),bytes);await run.close();run=startBackend(steam,root);const reopened=await run.waitFor(m=>m.type==='report');assert.equal(reopened.report.cycle,'第 2 周目');assert.equal(reopened.report.history[0].report.cycle,'第 1 周目');
  } finally {if(run)await run.close();await rm(root,{recursive:true,force:true});}
});
