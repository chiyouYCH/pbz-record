import { readFile, stat, mkdir, writeFile, rename, rm, realpath } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { decodePbzs, slotJson } from './pbzs.mjs';
import { observeDragonPillars } from './dragon-tracker.mjs';
import { observeVictories, validateVictoryState, accountCombatRecords } from './victory-tracker.mjs';
import { projectReport } from './stats.mjs';
import { encodeStorage, storageSize } from '../../dist/report.js';
import { progressScope, validateProgressState, availableProgresses, retainProgresses, bundleProgresses } from './progress-history.mjs';

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

/** Read two equal snapshots, so an in-progress game save cannot replace a valid report.
 * This function opens the source only for reading. Errors are retried by the watch loop.
 * @param {string} file
 * @param {number} [stableMs] quiet interval in milliseconds
 */
export async function readStableSave(file, stableMs = 200) {
  const firstStat = await stat(file);
  if (!firstStat.isFile() || firstStat.size > MAX_FILE_BYTES) throw new Error('PBZ_INVALID_FILE: expected a save under 64 MiB');
  const first = await readFile(file);
  await delay(stableMs);
  const secondStat = await stat(file);
  if (secondStat.size !== firstStat.size || secondStat.mtimeMs !== firstStat.mtimeMs) throw new Error('PBZ_SAVE_BUSY: game is writing the save; waiting');
  const second = await readFile(file);
  if (!first.equals(second)) throw new Error('PBZ_SAVE_BUSY: game is writing the save; waiting');
  return second;
}

/** Only our output is written. The save directory and its descendants are forbidden. */
export function assertOutputOutsideSave(savePath, outputPath) {
  const sourceDirectory = path.dirname(path.resolve(savePath)).toLowerCase();
  const output = path.resolve(outputPath).toLowerCase();
  if (output === sourceDirectory || output.startsWith(sourceDirectory + path.sep)) {
    throw new Error('PBZ_UNSAFE_OUTPUT: report must be outside the game save directory');
  }
}

async function assertPhysicalOutputOutsideSave(savePath, outputPath) {
  const source = await realpath(path.dirname(savePath));
  let existing = path.resolve(outputPath);
  const missing = [];
  for (;;) {
    try {
      const physical = path.join(await realpath(existing), ...missing);
      assertOutputOutsideSave(path.join(source, path.basename(savePath)), physical);
      return;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      missing.unshift(path.basename(existing));
      const parent = path.dirname(existing);
      if (parent === existing) throw error;
      existing = parent;
    }
  }
}

async function atomicJson(savePath, outputPath, document) {
  await assertPhysicalOutputOutsideSave(savePath, outputPath);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await assertPhysicalOutputOutsideSave(savePath, outputPath);
  const temp = `${outputPath}.${randomUUID()}.tmp`;
  let created = false;
  try {
    await writeFile(temp, JSON.stringify(document, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    created = true;
    await rename(temp, outputPath);
  } finally { if (created) await rm(temp, { force: true }); }
}

/** One local sync session. No network, Steam credentials or Bilibili identity are used here.
 * @param {{savePath:string,outputPath:string,buildId?:string|null,slotName?:string,stableMs?:number}} options
 */
export function createSyncSession({ savePath, outputPath, buildId = null, slotName, stableMs = 200 }) {
  assertOutputOutsideSave(savePath, outputPath);
  let lastFileHash, lastStats, observationState, observationPath, observationLoaded = false, baselineOnly = true, victoryState, victoryPath, victoryLoaded = false, previousReport = null, previousScope = null;
  let progressState, progressPath, progressLoaded = false;
  async function loadObservations() {
    if (observationLoaded) return;
    // Physical source identity stays local; no Steam ID/path enters the public report.
    const physical = await realpath(savePath);
    const identity = process.platform === 'win32' ? physical.toLowerCase() : physical;
    observationPath = path.join(path.dirname(outputPath), `dragon-records-${digest(Buffer.from(identity)).slice(0,24)}.json`);
    await assertPhysicalOutputOutsideSave(savePath, observationPath);
    try { observationState = JSON.parse(await readFile(observationPath, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw new Error('PBZ_OBSERVATION_READ_FAILED: cannot read local dragon records', { cause:error });
      observationState = null;
    }
    observationLoaded = true;
  }
  async function loadVictories(){
    if(victoryLoaded)return;
    const physical=await realpath(savePath),identity=process.platform==='win32'?physical.toLowerCase():physical;
    victoryPath=path.join(path.dirname(outputPath),`victory-equipment-${digest(Buffer.from(identity)).slice(0,24)}.json`);
    await assertPhysicalOutputOutsideSave(savePath,victoryPath);
    try{victoryState=validateVictoryState(JSON.parse(await readFile(victoryPath,'utf8')));}
    catch(error){if(error.code!=='ENOENT')throw new Error('PBZ_VICTORY_READ_FAILED: cannot read local victory equipment',{cause:error});victoryState=null;}
    victoryLoaded=true;
  }
  async function loadProgresses() {
    if (progressLoaded) return;
    const physical = await realpath(savePath), identity = process.platform === 'win32' ? physical.toLowerCase() : physical;
    progressPath = path.join(path.dirname(outputPath), `progress-reports-${digest(Buffer.from(identity)).slice(0,24)}.json`);
    await assertPhysicalOutputOutsideSave(savePath, progressPath);
    try { progressState = validateProgressState(JSON.parse(await readFile(progressPath, 'utf8'))); }
    catch (error) {
      if (error.code !== 'ENOENT') throw new Error('PBZ_PROGRESS_READ_FAILED: cannot read local progress history', {cause:error});
      progressState = {version:1,entries:[]};
    }
    progressLoaded = true;
  }
  return {
    async update(onDecoded) {
      await assertPhysicalOutputOutsideSave(savePath, outputPath);
      const raw = await readStableSave(savePath, stableMs);
      const fileHash = digest(raw);
      if (fileHash === lastFileHash) return { changed: false };
      const decoded = await decodePbzs(raw);
      // The desktop needs fresh slot choices even when the chosen slot is removed
      // or cannot be projected. Share this authenticated decode instead of rereading.
      onDecoded?.(decoded);
      let report = projectReport(decoded, { buildId, slotName });
      const gameplay = slotJson(decoded.find(slot => slot.name === report.slot));
      let nextObservation = null;
      const system = gameplay.PBZGameSystem;
      // A fixed/hand-picked slot is a historical snapshot, not a stable progress
      // identity. Native saves provide no verified lineage for ordinary difficulty.
      // Keep its own combined dragon record; only follow the automatic save chain.
      const followCurrentProgress = slotName === undefined && /^(AutoSave|NightmareRun)\d+$/.test(report.slot);
      const scope = progressScope(report.slot, gameplay);
      if (scope !== null) await loadProgresses();
      if (followCurrentProgress && scope !== null) {
        await loadObservations();
        nextObservation = observeDragonPillars(observationState, gameplay, {
          scope, capturedAt:report.capturedAt, baselineOnly,
        });
        // Keep the native all-location total alongside separately observed points.
        // Display summaries exclude those detail rows when the native total exists.
        report.bosses.push(...nextObservation.bosses);
      } else {
        // Resuming automatic progress after viewing a manual continue snapshot
        // must not assign activity that happened while that snapshot was selected.
        baselineOnly = true;
      }
      let nextVictory=null, nextProgress=null;
      if(followCurrentProgress&&scope!==null){
        await loadVictories();
        const advancedSlot=decoded.find(slot=>slot.name==='__Advanced__');
        const accounts=accountCombatRecords(advancedSlot?slotJson(advancedSlot):null,system.DifficultModeByte);
        nextVictory=observeVictories(victoryState,previousScope===scope?previousReport:null,report,scope,accounts);
        if(nextVictory.bosses.some(boss=>boss.victories.length)){report.schemaVersion=3;report.bosses=nextVictory.bosses;}
      }else{previousReport=null;previousScope=null;}
      const currentReport = report;
      if (followCurrentProgress && scope !== null) {
        const available = availableProgresses(decoded, report, {buildId,capturedAt:report.capturedAt}, nextObservation?.state ?? observationState, nextVictory?.state ?? victoryState);
        nextProgress = retainProgresses(progressState, available);
        // The per-source archive survives slot rotation or a later cycle even if
        // the complete cloud report has reached Toy's published capacity.
        report = bundleProgresses(report, scope, nextProgress);
      } else if (scope !== null) {
        // A fixed snapshot stays read-only and does not borrow the active
        // observer's gear/locations. Carry all retained progresses through the
        // same transport so selecting it cannot erase them from Toy cloud.
        report = bundleProgresses(report, scope, progressState, {fixedSnapshot:true});
      }
      // Validate Toy limits before replacing the previous public report.
      let cloudSize;
      try{cloudSize=storageSize(encodeStorage(report));}
      catch(error){if(error.message!=='VICTORY_STORAGE_FULL')throw error;cloudSize=null;}
      if (nextVictory) {
        if (JSON.stringify(nextVictory.state) !== JSON.stringify(victoryState)) await atomicJson(savePath, victoryPath, nextVictory.state);
        victoryState = nextVictory.state;
        // Track only the current single report, never the bundle/history viewed in UI.
        previousReport = structuredClone(currentReport);
        previousScope = scope;
      }
      if (nextProgress) {
        if (JSON.stringify(nextProgress) !== JSON.stringify(progressState)) await atomicJson(savePath, progressPath, nextProgress);
        progressState = nextProgress;
      }
      if (nextObservation) {
        if (JSON.stringify(nextObservation.state) !== JSON.stringify(observationState)) {
          await atomicJson(savePath, observationPath, nextObservation.state);
        }
        observationState = nextObservation.state;
        baselineOnly = false;
      }
      const comparison = JSON.stringify({ ...report, capturedAt: null });
      if (comparison === lastStats) { lastFileHash = fileHash; return { changed: false }; }
      await atomicJson(savePath, outputPath, report);
      lastFileHash = fileHash; lastStats = comparison;
      return { changed: true, report, cloudSize, fileHash };
    },
  };
}
