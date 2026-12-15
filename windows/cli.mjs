import { stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { discoverSaves } from './lib/discovery.mjs';
import { decodePbzs } from './lib/pbzs.mjs';
import { createSyncSession, readStableSave } from './lib/sync.mjs';

const args = process.argv.slice(2);
const command = args.shift() ?? 'export';
const options = {};
for (let i = 0; i < args.length; i += 2) {
  if (!['--save', '--out', '--slot'].includes(args[i]) || !args[i + 1] || args[i + 1].startsWith('--')) {
    throw new Error('Usage: node windows/cli.mjs scan|inspect|export|watch [--save path] [--out path] [--slot AutoSave0]');
  }
  if (options[args[i]] !== undefined) throw new Error(`Duplicate option: ${args[i]}`);
  options[args[i]] = args[i + 1];
}

function print(value) { process.stdout.write(JSON.stringify(value) + '\n'); }

function safeError(error) {
  const code = /^PBZ_[A-Z_]+(?=:)/.exec(error.message)?.[0] ??
    (error instanceof SyntaxError ? 'PBZ_INVALID_JSON' :
      ['ENOENT', 'EACCES', 'EPERM'].includes(error.code) ? error.code : 'PBZ_SYNC_FAILED');
  const messages = {
    PBZ_SAVE_NOT_FOUND: '未找到存档，请先进入游戏保存一次，或在图形界面选择游戏目录。',
    PBZ_MULTIPLE_ACCOUNTS: '找到多个账号，需要选择要关联的存档。',
    PBZ_SAVE_BUSY: '游戏正在保存，稍后自动重试。',
    PBZ_NO_GAMEPLAY_SLOT: '存档尚无可继续游戏的进度。',
    PBZ_AUTH_FAILED: '存档认证失败，未更新战绩。',
    PBZ_UNSAFE_OUTPUT: '报告输出位置不可位于游戏存档目录。',
    ENOENT: '存档或依赖文件不存在。', EACCES: '无法读取文件或写入报告，请检查权限。',
    EPERM: '文件访问被系统拒绝。',
  };
  return { code, message: messages[code] ?? '同步未完成，请检查支持的存档格式和程序配置。' };
}

async function selectSave() {
  if (options['--save']) {
    const file = path.resolve(options['--save']);
    if (!(await stat(file)).isFile()) throw new Error('PBZ_NOT_A_FILE');
    return { path: file, buildId: null };
  }
  const found = await discoverSaves();
  if (!found.candidates.length) throw new Error('PBZ_SAVE_NOT_FOUND: install and launch the game, then create a save');
  if (found.candidates.length > 1) throw new Error(`PBZ_MULTIPLE_ACCOUNTS: ${found.candidates.length} saves found; explicit account selection is required`);
  return found.candidates[0];
}

async function main() {
  if (command === 'scan') {
    // File paths can contain Steam account identifiers; scan output is local diagnostic data.
    const found = await discoverSaves(); print(found); return;
  }
  if (!['inspect', 'export', 'watch'].includes(command)) throw new Error(`Unknown command: ${command}`);
  const candidate = await selectSave();
  if (command === 'inspect') {
    const slots = await decodePbzs(await readStableSave(candidate.path));
    print({ buildId: candidate.buildId, slots: slots.map(({ name, compression, uncompressedSize }) => ({ name, compression, uncompressedSize })) });
    return;
  }
  const dataRoot = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'SteamToyWorkbench', 'data') : path.join(os.homedir(), '.steam-toy-workbench');
  const outputPath = path.resolve(options['--out'] ?? path.join(dataRoot, 'report.json'));
  const session = createSyncSession({ savePath: candidate.path, outputPath, buildId: candidate.buildId, slotName: options['--slot'] });
  async function update() {
    const result = await session.update();
    if (result.changed) print({ event: 'report-updated', slot: result.report.slot,
      totalDeaths: result.report.totalDeaths, bossRecords: result.report.bosses.length,
      defeatedRecords: result.report.bosses.filter(boss => boss.kills !== null && boss.kills > 0).length,
      cloudSize: result.cloudSize, outputFile: path.basename(outputPath) });
  }
  if (command === 'export') { await update(); return; }
  print({ event: 'watch-started', outputFile: path.basename(outputPath) });
  let stopped = false, lastError;
  process.once('SIGINT', () => { stopped = true; });
  process.once('SIGTERM', () => { stopped = true; });
  while (!stopped) {
    try { await update(); lastError = undefined; }
    catch (error) {
      // Bad/partial saves remain visible as errors; they never replace the last good report.
      const safe = safeError(error);
      if (lastError !== safe.code) process.stderr.write(JSON.stringify({ event: 'sync-error', ...safe }) + '\n');
      lastError = safe.code;
    }
    if (!stopped) await delay(1000);
  }
}

try { await main(); }
catch (error) { process.stderr.write(JSON.stringify({ event: 'error', ...safeError(error) }) + '\n'); process.exitCode = 1; }
