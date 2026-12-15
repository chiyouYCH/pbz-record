import { createHash } from 'node:crypto';
import { validateReport } from '../../dist/report.js';
import { slotJson } from './pbzs.mjs';
import { isGameplaySlot, projectReport } from './stats.mjs';
import { savedDragonPillars } from './dragon-tracker.mjs';

/** Existing ordinary histories keep their published scope. Nightmare lines have
 * a native identity independent of the reusable slot index. It stays local.
 * @returns {string|null} null when native cycle/difficulty is not recorded.
 */
export function progressScope(slotName, gameplay) {
  const system = gameplay.PBZGameSystem;
  if (system?.CycleCount === undefined || system?.DifficultModeByte === undefined) return null;
  const cycle = `${system.CycleCount}_${system.DifficultModeByte}`;
  if (!/^NightmareRun\d+$/.test(slotName)) return cycle;
  if (typeof system.NightmareLineageId !== 'string' || !/^[a-f0-9]{32}$/i.test(system.NightmareLineageId)) {
    throw new Error('PBZ_NIGHTMARE_LINEAGE: missing verified native NightmareLineageId');
  }
  return `nightmare:${system.NightmareLineageId.toUpperCase()}:${cycle}`;
}

/** Public progress IDs reveal neither a source path nor a native lineage ID. */
export function progressId(scope) {
  return 'progress-' + createHash('sha256').update(scope).digest('hex').slice(0, 24);
}

export function validateProgressState(state) {
  const fail = () => { throw new Error('PBZ_PROGRESS_READ_FAILED: invalid local progress history'); };
  if (!state || typeof state !== 'object' || Array.isArray(state) ||
    Object.keys(state).some(key => !['version','entries'].includes(key)) || state.version !== 1 || !Array.isArray(state.entries)) fail();
  const ids = new Set();
  for (const entry of state.entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
      Object.keys(entry).length !== 3 || Object.keys(entry).some(key => !['id','scope','report'].includes(key)) ||
      typeof entry.scope !== 'string' || !entry.scope || entry.id !== progressId(entry.scope) || ids.has(entry.id)) fail();
    ids.add(entry.id);
    try {
      validateReport(entry.report);
      if (![1,2,3].includes(entry.report.schemaVersion) || entry.report.source !== 'local-save') fail();
    } catch { fail(); }
  }
  return state;
}

/** Reading a different cycle never runs an observer or changes its high-water
 * marks. Existing gear is attached only to the same scope/Boss/kill counter.
 */
export function withSavedDetails(input, scope, observations, victories) {
  const report = structuredClone(input);
  const native = report.bosses.find(boss => boss.id === 'BP_Monster_MoTian_LongZhu_01');
  const points = native ? savedDragonPillars(observations, scope, native) : [];
  report.bosses.push(...points);
  const bucket = victories?.scopes.find(item => item.scope === scope);
  const bosses = report.bosses.map(boss => ({...boss,
    victories: (bucket?.victories ?? []).filter(item => item.id === boss.id && boss.kills !== null && item.snapshot.kill <= boss.kills)
      .map(item => structuredClone(item.snapshot)).sort((a,b) => a.kill - b.kill),
  }));
  if (bosses.some(boss => boss.victories.length)) { report.schemaVersion = 3; report.bosses = bosses; }
  return validateReport(report);
}

/** One report per actual progress, preferring its current/latest automatic save.
 * A manual snapshot can introduce a missing progress but cannot replace an
 * already retained automatic report in the local archive.
 */
export function availableProgresses(decoded, current, options, observations, victories) {
  const chosen = new Map();
  for (const slot of decoded.filter(item => isGameplaySlot(item.name))) {
    let gameplay, scope, projected;
    try {
      gameplay = slotJson(slot);
      const system = gameplay.PBZGameSystem;
      // Old or unreadable historical slots cannot replace their retained report
      // or block the valid continuing-game slot. Selecting one explicitly still
      // goes through projectReport and reports its original validation error.
      if (slot.name !== current.slot && (system?.CycleCountSchema !== 2 ||
        !Number.isSafeInteger(system.CycleCount) || system.CycleCount < 0 ||
        !Number.isSafeInteger(system.DifficultModeByte) || system.DifficultModeByte < 0)) continue;
      scope = progressScope(slot.name, gameplay);
      if (scope === null) continue;
      projected = slot.name === current.slot ? current : projectReport(decoded, {...options, slotName:slot.name});
    } catch (error) {
      if (slot.name === current.slot) throw error;
      continue;
    }
    const id = progressId(scope);
    const rank = slot.name === current.slot ? 3 : /^(AutoSave|NightmareRun)\d+$/.test(slot.name) ? 2 : 1;
    const stamp = typeof gameplay.PBZGameSystem?.DateTimeString === 'string' ? gameplay.PBZGameSystem.DateTimeString : '';
    const time = gameplay.PBZGameSystem?.HasGameTime ?? -1;
    const prior = chosen.get(id);
    if (prior && (rank < prior.rank || rank === prior.rank && (stamp < prior.stamp || stamp === prior.stamp && time <= prior.time))) continue;
    const report = slot.name === current.slot ? current : withSavedDetails(projected, scope, observations, victories);
    chosen.set(id, {id,scope,report,rank,stamp,time});
  }
  return [...chosen.values()];
}

// A resumed older save must be shown as-is in the current root, but it cannot
// erase the more complete archived cycle that the user asked us to retain.
function losesRecordedProgress(prior, next) {
  for (const field of ['totalDeaths','playTimeSeconds']) if (prior[field] !== null && (next[field] === null || next[field] < prior[field])) return true;
  for (const saved of prior.bosses) {
    const boss = next.bosses.find(item => item.id === saved.id);
    if (!boss) return true;
    for (const field of ['attempts','kills']) if (saved[field] !== null && (boss[field] === null || boss[field] < saved[field])) return true;
    if (saved.bestTimeMs !== null && (boss.bestTimeMs === null || boss.bestTimeMs > saved.bestTimeMs)) return true;
    for (const snapshot of saved.victories ?? []) if (!(boss.victories ?? []).some(item => JSON.stringify(item) === JSON.stringify(snapshot))) return true;
  }
  return false;
}

export function retainProgresses(previous, available) {
  validateProgressState(previous);
  const state = structuredClone(previous);
  for (const item of available) {
    const index = state.entries.findIndex(entry => entry.id === item.id);
    if (index >= 0 && (item.rank === 1 || losesRecordedProgress(state.entries[index].report, item.report))) continue;
    const report = structuredClone(item.report);
    const prior = state.entries[index]?.report;
    if (prior && JSON.stringify({...report,capturedAt:null}) === JSON.stringify({...prior,capturedAt:null})) report.capturedAt = prior.capturedAt;
    const entry = {id:item.id,scope:item.scope,report};
    if (index < 0) state.entries.push(entry); else state.entries[index] = entry;
  }
  return validateProgressState(state);
}

export function bundleProgresses(current, scope, state, {fixedSnapshot = false} = {}) {
  // A selected physical snapshot has no observation history of its own. Keep it
  // distinct from the retained complete cycle, even when both share a scope.
  const id = fixedSnapshot ? 'snapshot-' + createHash('sha256').update(scope + '\0' + current.slot).digest('hex').slice(0,24) : progressId(scope), history = state.entries.filter(entry => entry.id !== id).map(entry => ({id:entry.id,report:structuredClone(entry.report)}));
  if (!history.length) return current;
  return validateReport({...current,schemaVersion:4,
    bosses:current.bosses.map(boss => ({...boss,victories:boss.victories??[]})), progressId:id, history});
}
