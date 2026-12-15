import readline from 'node:readline';
import path from 'node:path';
import os from 'node:os';
import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import { discoverSaves, discoverGameDirectory } from '../lib/discovery.mjs';
import { slotJson } from '../lib/pbzs.mjs';
import { isGameplaySlot } from '../lib/stats.mjs';
import { createSyncSession, assertOutputOutsideSave } from '../lib/sync.mjs';
import { createBrowserBridge } from './browser-bridge.mjs';
import { difficultyLabel } from '../../dist/display.js';

/** @typedef {{type:'refresh'|'pause'|'resume'|'select-account'|'select-slot'|'open-browser'|'shutdown'|'set-game-directory'|'use-auto-directory',id?:string,gameDirectory?:string|null}} GuiCommand */
/** @typedef {{id:string,label:string}} GuiChoice */

const outputRoot = process.env.STEAM_TOY_DATA_DIR ?? (process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, 'SteamToyWorkbench', 'data')
  : path.join(os.homedir(), '.steam-toy-workbench'));
const outputPath = path.join(outputRoot, 'report.json');
const settingsPath = path.join(outputRoot, 'game-directory.json');
const pending = [];
let revision = 0, stopping = false, wake;

function emit(message) {
  if (!stopping && !process.stdout.destroyed) process.stdout.write(JSON.stringify(message) + '\n');
}

function signal() { if (wake) wake(); }
function stop() { stopping = true; signal(); }

function safeError(error) {
  const code = /^PBZ_[A-Z_]+(?=:)/.exec(error?.message ?? '')?.[0] ??
    (error instanceof SyntaxError ? 'PBZ_INVALID_JSON' :
      ['ENOENT', 'EACCES', 'EPERM'].includes(error?.code) ? error.code : 'PBZ_READ_FAILED');
  const messages = {
    PBZ_SAVE_BUSY: '游戏正在保存，稍后会自动重试。上次有效战绩已保留。',
    PBZ_AUTH_FAILED: '存档校验未通过。请先完成游戏保存；若持续失败，当前平台或版本的存档格式可能尚未支持。',
    PBZ_INVALID_CONTAINER: '当前存档格式尚未支持，未更新战绩。请确认选择的是 PBZSaveGame.sav 所在文件夹。',
    PBZ_UNSUPPORTED_COMPRESSION: '当前平台或版本的存档压缩格式尚未支持，未更新战绩。',
    PBZ_NO_GAMEPLAY_SLOT: '尚无可继续的游戏进度。请先进入游戏并产生存档。',
    PBZ_INVALID_CONTINUE_SLOT: '继续游戏的存档指针无效，请在上方选择一个存档槽位。',
    PBZ_AMBIGUOUS_SLOT: '发现多个存档槽位，请在上方选择要查看的进度。',
    PBZ_INVALID_SLOT: '所选槽位已不可用，请选择自动或其他存档槽位。',
    PBZ_UNSUPPORTED_CYCLE_SCHEMA: '当前游戏存档版本尚未支持，未更新战绩。',
    PBZ_UNSAFE_OUTPUT: '报告保存位置不可位于游戏存档目录。',
    PBZ_OBSERVATION_READ_FAILED: '本地龙柱记录暂时无法读取，已保留上次战绩。请检查文件访问权限后重试。',
    PBZ_VICTORY_READ_FAILED: '本地击败装备记录暂时无法读取，已保留原文件和上次战绩。',
    PBZ_VICTORY_STATE: '本地击败装备记录格式异常，已保留原文件和上次战绩。',
    PBZ_PILLAR_STATE: '本地龙柱记录格式异常，已保留原文件和上次战绩。',
    PBZ_GAME_DIRECTORY_INVALID: '请选择《影之刃零》游戏目录，或包含 PBZSaveGame.sav 的存档文件夹。',
    PBZ_DISCOVERY_FAILED: '自动查找未完成，可以手动选择游戏目录继续。',
    PBZ_NIGHTMARE_LINEAGE: '当前新周目存档缺少有效线路标识，已保留上次战绩。',
    PBZ_PROGRESS_READ_FAILED: '周目历史暂时无法读取，已保留原文件和上次战绩。',
    PBZ_SETTINGS_READ_FAILED: '记住的游戏目录无法读取。请重新选择目录，或恢复自动查找。',
    PBZ_SETTINGS_WRITE_FAILED: '目录设置未能保存，请检查磁盘空间和权限后重试。',
    ENOENT: '暂时未找到存档文件。游戏保存后会自动重试。',
    EACCES: '暂时无法读取存档或保存报告，请检查文件访问权限。',
    EPERM: '文件访问被系统拒绝，请检查文件是否被占用。',
  };
  return { code, message: messages[code] ?? '暂时无法读取这份存档，已保留上次有效战绩。可稍后重试或点击刷新。' };
}

let lastStatus;
function status(state, message, code) {
  const messageObject = { type: 'status', state, message, ...(code ? { code } : {}) };
  const key = JSON.stringify(messageObject);
  if (key !== lastStatus) { emit(messageObject); lastStatus = key; }
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', line => {
  try {
    if (line.length > 2048) throw new Error('invalid command');
    const command = JSON.parse(line);
    const types = ['refresh', 'pause', 'resume', 'select-account', 'select-slot', 'open-browser', 'shutdown', 'set-game-directory', 'use-auto-directory'];
    if (!command || Array.isArray(command) || !types.includes(command.type) ||
        Object.keys(command).some(key => !['type', 'id', 'gameDirectory'].includes(key)) ||
        (command.id !== undefined && typeof command.id !== 'string') ||
        (command.type.startsWith('select-') && typeof command.id !== 'string') ||
        (command.type === 'set-game-directory' ? typeof command.gameDirectory !== 'string' || !command.gameDirectory.trim()
          : command.gameDirectory !== undefined && command.gameDirectory !== null)) {
      throw new Error('invalid command');
    }
    if (command.type === 'shutdown') { stop(); input.close(); return; }
    pending.push(command); revision++; signal();
  } catch {
    status('error', '操作未被识别，请重试。', 'PBZ_INVALID_COMMAND');
  }
});
input.on('close', stop);
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
process.stdout.on('error', stop);

async function sleepUntilNextCheck() {
  await new Promise(resolve => {
    const timer = setTimeout(done, 1000);
    function done() { clearTimeout(timer); wake = undefined; resolve(); }
    wake = done;
    if (stopping || pending.length) done();
  });
}

function testDiscoveryOptions() {
  if (!process.env.STEAM_TOY_TEST_ROOTS) return undefined;
  const roots = JSON.parse(process.env.STEAM_TOY_TEST_ROOTS);
  if (!Array.isArray(roots) || !roots.every(value => typeof value === 'string' && path.isAbsolute(value))) {
    throw new Error('PBZ_INVALID_TEST_CONFIG: roots must be absolute paths');
  }
  return { steamRoots: roots };
}

async function readSavedDirectory() {
  try {
    const value = JSON.parse(await readFile(settingsPath, 'utf8'));
    if (!value || Array.isArray(value) || Object.keys(value).length !== 1 ||
        typeof value.gameDirectory !== 'string' || !path.isAbsolute(value.gameDirectory)) throw new Error('INVALID_SETTINGS');
    return value.gameDirectory;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('PBZ_SETTINGS_READ_FAILED: cannot read game directory setting');
  }
}

async function rememberDirectory(gameDirectory) {
  try {
    if (gameDirectory === null) { await rm(settingsPath, { force: true }); return; }
    await mkdir(outputRoot, { recursive: true });
    const temp = settingsPath + '.tmp';
    try {
      await writeFile(temp, JSON.stringify({ gameDirectory }) + '\n', { mode: 0o600 });
      await rename(temp, settingsPath);
    } finally { await rm(temp, { force: true }); }
  } catch { throw new Error('PBZ_SETTINGS_WRITE_FAILED: cannot save game directory setting'); }
}

/** Labels contain only slot-local counters; no source path, platform token or account ID is sent. */
function slotChoices(decoded) {
  const choices = [{ id: '', label: '自动（继续游戏）' }];
  for (const slot of decoded.filter(item => isGameplaySlot(item.name))) {
    let system;
    try { system = slotJson(slot)?.PBZGameSystem; }
    catch { system = null; } // The selected slot still reports its original read error.
    const number = Number(slot.name.match(/\d+$/)[0]) + 1;
    const kind = slot.name.startsWith('NightmareRun') ? '六十六天存档' : slot.name.startsWith('AutoSave') ? '自动存档' : '手动存档';
    const cycle = system?.CycleCountSchema === 2 && Number.isSafeInteger(system.CycleCount) && system.CycleCount >= 0
      ? `第 ${system.CycleCount + 1} 周目` : '周目未知';
    const difficulty = difficultyLabel(Number.isSafeInteger(system?.DifficultModeByte) && system.DifficultModeByte >= 0
      ? `难度代码 ${system.DifficultModeByte}` : null);
    choices.push({ id: slot.name, label: `${kind} ${number} · ${cycle} · ${difficulty}` });
  }
  return choices;
}

async function run() {
  const discoveryOptions = testDiscoveryOptions();
  let manualDirectory = null, settingsError = false;
  try { manualDirectory = await readSavedDirectory(); }
  catch { settingsError = true; }
  // Folder paths stay on this local desktop channel, never in a SaveReport or browser stream.
  emit({ type: 'game-directory-state', gameDirectory: manualDirectory });
  let candidates = [], selectedAccount = null, selectedSlot = '';
  let session, lastReport, slots = [], paused = false;
  let browserBridge;
  let rediscover = true, forceReport = true, lastDiscovery = 0;

  function resetReport() {
    session = undefined; lastReport = undefined; slots = [];
    emit({ type: 'clear' });
    browserBridge?.clearReport();
    emit({ type: 'slots', slots, selectedSlot });
  }
  function sendAccounts() {
    const counts = { Steam: 0, Epic: 0, WeGame: 0, Local: 0 };
    emit({ type: 'accounts', accounts: candidates.map((candidate, index) => ({
      id: String(index), label: `${candidate.platform === 'Local' ? '本地' : candidate.platform} 存档 ${++counts[candidate.platform]}`,
    })), selectedAccount });
  }
  function sendReport(report) {
    emit({ type: 'report', report, savedAt: report.capturedAt, slots, selectedSlot });
    browserBridge?.setReport(report);
  }

  status('scanning', '正在寻找游戏存档…');
  try {
  while (!stopping) {
    let manualRefresh = false;
    for (const command of pending.splice(0)) {
      if (command.type === 'open-browser') {
        try {
          browserBridge ??= await createBrowserBridge({ onStatus: emit });
          const url = browserBridge.open();
          if (lastReport) browserBridge.setReport(lastReport);
          emit({ type: 'browser-link', url });
        } catch {
          emit({ type: 'browser-status', state: 'error', message: '本机连接页未能启动，请关闭助手后重试。', profile: null });
        }
      }
      else if (command.type === 'pause') { paused = true; session = undefined; }
      else if (command.type === 'resume') { paused = false; session = undefined; forceReport = true; }
      else if (command.type === 'refresh') { rediscover = true; forceReport = true; manualRefresh = true; }
      else if (command.type === 'set-game-directory' || command.type === 'use-auto-directory') {
        try {
          // Validate the whole new source before replacing the working source or its setting.
          const found = command.type === 'set-game-directory' ? await discoverGameDirectory(command.gameDirectory)
            : await discoverSaves(discoveryOptions);
          for (const candidate of found.candidates) assertOutputOutsideSave(candidate.path, settingsPath);
          const nextDirectory = command.type === 'set-game-directory' ? found.gameDirectory : null;
          await rememberDirectory(nextDirectory);
          manualDirectory = nextDirectory; settingsError = false; paused = false;
          candidates = found.candidates; selectedAccount = candidates.length === 1 ? '0' : null; selectedSlot = '';
          resetReport(); sendAccounts(); rediscover = false; forceReport = true; lastDiscovery = Date.now();
          emit({ type: 'game-directory-result', state: 'ready', gameDirectory: manualDirectory });
        } catch (error) {
          const safe = safeError(error);
          forceReport = true;
          emit({ type: 'game-directory-result', state: 'error', message: safe.message, code: safe.code, gameDirectory: manualDirectory });
        }
      }
      else if (command.type === 'select-account') {
        if (!/^\d+$/.test(command.id) || !candidates[Number(command.id)]) {
          status('error', '所选存档账号已不可用，请点击刷新。', 'PBZ_INVALID_ACCOUNT');
          continue;
        }
        selectedAccount = command.id; selectedSlot = ''; resetReport(); sendAccounts(); forceReport = true;
      } else if (command.type === 'select-slot') {
        if (!slots.some(item => item.id === command.id)) {
          status('error', '所选存档槽位已不可用，请点击刷新。', 'PBZ_INVALID_SLOT');
          continue;
        }
        selectedSlot = command.id;
        // Keep the available choices, but discard the previous slot's report and session.
        session = undefined; lastReport = undefined; emit({ type: 'clear' }); forceReport = true;
        browserBridge?.clearReport();
      }
    }
    if (stopping) break;
    if (settingsError) {
      const safe = safeError(new Error('PBZ_SETTINGS_READ_FAILED: cannot read game directory setting'));
      status('error', safe.message, safe.code); await sleepUntilNextCheck(); continue;
    }
    if (paused && !manualRefresh) {
      status('paused', '已暂停自动读取，当前显示上次有效战绩。');
      await sleepUntilNextCheck(); continue;
    }

    const currentRevision = revision;
    try {
      if (rediscover || (!candidates.length && Date.now() - lastDiscovery >= 5000)) {
        const oldPath = selectedAccount !== null ? candidates[Number(selectedAccount)]?.path : null;
        let found;
        try { found = manualDirectory === null ? await discoverSaves(discoveryOptions) : await discoverGameDirectory(manualDirectory); }
        catch (error) {
          if (manualDirectory === null) throw new Error('PBZ_DISCOVERY_FAILED: automatic game discovery failed');
          throw error;
        }
        if (stopping || revision !== currentRevision) continue;
        candidates = found.candidates;
        const previousIndex = oldPath ? candidates.findIndex(candidate => candidate.path === oldPath) : -1;
        const nextAccount = previousIndex >= 0 ? String(previousIndex) : candidates.length === 1 ? '0' : null;
        if (nextAccount !== selectedAccount || (oldPath && !candidates.some(candidate => candidate.path === oldPath))) {
          selectedAccount = nextAccount; selectedSlot = ''; resetReport();
        } else selectedAccount = nextAccount;
        sendAccounts(); rediscover = false; lastDiscovery = Date.now();
      }
      if (!candidates.length) {
        status('no-save', manualDirectory === null
          ? '尚未找到存档。请先在游戏中保存；仍未识别时，可手动选择游戏目录。'
          : '游戏目录已确认，暂未发现存档。进入游戏保存一次后会自动读取。');
      } else if (selectedAccount === null) {
        status('select-account', '发现多份游戏存档，请在上方选择要查看的一个。');
      } else {
        const candidate = candidates[Number(selectedAccount)];
        if (!session) {
          session = createSyncSession({ savePath: candidate.path, outputPath, buildId: candidate.buildId,
            slotName: selectedSlot || undefined });
        }
        const result = await session.update(decoded => {
          if (stopping || revision !== currentRevision) return;
          const choices = slotChoices(decoded);
          if (JSON.stringify(choices) !== JSON.stringify(slots)) {
            slots = choices;
            emit({ type: 'slots', slots, selectedSlot });
          }
        });
        if (result.changed) lastReport = result.report;
        if (stopping || revision !== currentRevision) continue;
        if (result.changed) {
          sendReport(lastReport);
        } else if (forceReport && lastReport) sendReport(lastReport);
        forceReport = false;
        status(paused ? 'paused' : 'ready', paused
          ? '已手动刷新，自动读取仍处于暂停状态。'
          : '已读取本机存档 · 游戏保存后会自动更新');
      }
    } catch (error) {
      if (stopping || revision !== currentRevision) continue;
      const safe = safeError(error);
      status('error', safe.message, safe.code);
      // Discovery failures are retried; no stale candidates are selected silently.
      if (rediscover) lastDiscovery = Date.now();
    }
    await sleepUntilNextCheck();
  }
  } finally {
    await browserBridge?.close();
    input.close();
  }
}

try { await run(); }
catch (error) { const safe = safeError(error); status('error', safe.message, safe.code); }
