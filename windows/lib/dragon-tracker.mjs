/**
 * Read-only dragon-pillar observations. Native BossRecord supplies the counters
 * and global best; flow context supplies location, never a fabricated victory.
 *
 * @typedef {{point:number, attempts:number|null, kills:number|null, bestTimeMs:number|null}} PillarPoint
 * @typedef {{scope:string, startedAt:string, updatedAt:string,
 * highWaterAttemptCount:number|null, lastAttemptCount:number|null,
 * highWaterKillCount:number|null, lastKillCount:number|null, lastBestTimeMs:number|null,
 * lastGameTimeSeconds:number|null, lastPoint:number|null, lastCombatPoint:number|null, points:PillarPoint[]}} PillarScope
 * @typedef {{version:3, activeScope:string, scopes:PillarScope[]}} PillarState
 */
const RECORD_ID = 'BP_Monster_MoTian_LongZhu_01';
const POINT_TAG = /^lz\.龙柱\.崩塌([1-5])$/;
const SETTLEMENT_TAG = /^lz\.龙柱\.龙柱结算([1-5])$/;
const LOCATION_TAG = /^lz\.龙柱\.点位([1-5])$/;
const COMPLETE_TAG = /^lz\.龙柱\.龙柱试炼完成[1-5]$/;

function object(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`PBZ_PILLAR_STATE: ${name} must be an object`);
  return value;
}
function fields(value, allowed, name) {
  object(value, name);
  if (Object.keys(value).some(key => !allowed.includes(key)) || allowed.some(key => !(key in value))) throw new Error(`PBZ_PILLAR_STATE: invalid ${name} fields`);
}
function count(value, name) {
  if (value !== null && (!Number.isSafeInteger(value) || value < 0)) throw new Error(`PBZ_PILLAR_STATE: invalid ${name}`);
}
function time(value, name) {
  if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) throw new Error(`PBZ_PILLAR_STATE: invalid ${name}`);
}
function stamp(value, name) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || !/(Z|[+-]\d{2}:\d{2})$/.test(value)) throw new Error(`PBZ_PILLAR_STATE: invalid ${name}`);
}
function validateState(state) {
  fields(state, ['version', 'activeScope', 'scopes'], 'state');
  if (![1, 2, 3].includes(state.version) || typeof state.activeScope !== 'string' || !state.activeScope.trim() || !Array.isArray(state.scopes)) throw new Error('PBZ_PILLAR_STATE: unsupported local observation state');
  const seen = new Set();
  for (const bucket of state.scopes) {
    const allowed = ['scope', 'startedAt', 'updatedAt', 'highWaterAttemptCount', 'lastAttemptCount', 'lastGameTimeSeconds', 'lastPoint', 'points'];
    if (state.version >= 2) allowed.push('highWaterKillCount', 'lastKillCount', 'lastBestTimeMs');
    if (state.version === 3) allowed.push('lastCombatPoint');
    fields(bucket, allowed, 'scope');
    if (typeof bucket.scope !== 'string' || !bucket.scope.trim() || seen.has(bucket.scope)) throw new Error('PBZ_PILLAR_STATE: invalid or duplicate scope');
    seen.add(bucket.scope); stamp(bucket.startedAt, 'startedAt'); stamp(bucket.updatedAt, 'updatedAt');
    count(bucket.highWaterAttemptCount, 'highWaterAttemptCount'); count(bucket.lastAttemptCount, 'lastAttemptCount'); time(bucket.lastGameTimeSeconds, 'lastGameTimeSeconds');
    if (bucket.lastAttemptCount !== null && (bucket.highWaterAttemptCount === null || bucket.highWaterAttemptCount < bucket.lastAttemptCount)) throw new Error('PBZ_PILLAR_STATE: counter exceeds high-water mark');
    if (state.version >= 2) {
      count(bucket.highWaterKillCount, 'highWaterKillCount'); count(bucket.lastKillCount, 'lastKillCount'); count(bucket.lastBestTimeMs, 'lastBestTimeMs');
      if (bucket.lastKillCount !== null && (bucket.highWaterKillCount === null || bucket.highWaterKillCount < bucket.lastKillCount)) throw new Error('PBZ_PILLAR_STATE: kill counter exceeds high-water mark');
    }
    if (bucket.lastPoint !== null && (!Number.isInteger(bucket.lastPoint) || bucket.lastPoint < 1 || bucket.lastPoint > 5)) throw new Error('PBZ_PILLAR_STATE: invalid lastPoint');
    if (state.version === 3 && bucket.lastCombatPoint !== null && (!Number.isInteger(bucket.lastCombatPoint) || bucket.lastCombatPoint < 1 || bucket.lastCombatPoint > 5)) throw new Error('PBZ_PILLAR_STATE: invalid lastCombatPoint');
    if (!Array.isArray(bucket.points) || bucket.points.length !== 5) throw new Error('PBZ_PILLAR_STATE: invalid points');
    for (const [i, point] of bucket.points.entries()) {
      fields(point, state.version === 1 ? ['point', 'attempts'] : ['point', 'attempts', 'kills', 'bestTimeMs'], 'point');
      if (point.point !== i + 1) throw new Error('PBZ_PILLAR_STATE: invalid point order');
      count(point.attempts, 'point attempts');
      if (state.version < 3 && point.attempts === null) throw new Error('PBZ_PILLAR_STATE: missing observed attempts');
      if (state.version >= 2) {
        count(point.kills, 'point kills'); count(point.bestTimeMs, 'point bestTimeMs');
        if (point.bestTimeMs !== null && !(point.kills > 0)) throw new Error('PBZ_PILLAR_STATE: time without a recorded victory');
      }
    }
  }
  if (!seen.has(state.activeScope)) throw new Error('PBZ_PILLAR_STATE: active scope is missing');
}
function uniquePoint(tags, expression) {
  const points = new Set(tags.map(tag => expression.exec(tag)?.[1]).filter(Boolean).map(Number));
  return {point: points.size === 1 ? [...points][0] : null, ambiguous: points.size > 1};
}
function snapshot(gameplay) {
  object(gameplay, 'gameplay');
  const system = gameplay.PBZGameSystem === undefined ? {} : object(gameplay.PBZGameSystem, 'PBZGameSystem');
  const cycle = system.CycleCount, difficulty = system.DifficultModeByte;
  for (const [name, value] of [['CycleCount', cycle], ['DifficultModeByte', difficulty]]) {
    if (value === null) throw new Error(`PBZ_PILLAR_STATE: invalid ${name}`);
    if (value !== undefined) count(value, name);
  }
  const records = gameplay.BossRecord === undefined ? {} : object(gameplay.BossRecord, 'BossRecord');
  const boss = records[RECORD_ID] === undefined ? null : object(records[RECORD_ID], 'dragon-pillar record');
  const buckets = boss?.Records === undefined ? {} : object(boss.Records, 'dragon-pillar records');
  const key = cycle !== undefined && difficulty !== undefined ? `${cycle}_${difficulty}` : null;
  const record = key !== null && buckets[key] !== undefined ? object(buckets[key], 'dragon-pillar bucket') : null;
  let attempts = key !== null && record === null ? 0 : null;
  if (record) {
    if (record.AttemptCount === null) throw new Error('PBZ_PILLAR_STATE: invalid AttemptCount');
    attempts = record.AttemptCount ?? null;
  }
  const kills = record?.KillCount ?? null, bestTimeMs = record?.BestTimeMs ?? null;
  count(attempts, 'AttemptCount'); count(kills, 'KillCount'); count(bestTimeMs, 'BestTimeMs');
  const gameTime = system.CurrentCycleGameTime ?? system.HasGameTime ?? null; time(gameTime, 'game time');
  const event = gameplay.EventPipeline === undefined ? {} : object(gameplay.EventPipeline, 'EventPipeline');
  const tags = event.FlowTags === undefined ? [] : event.FlowTags;
  if (!Array.isArray(tags) || tags.some(tag => typeof tag !== 'string')) throw new Error('PBZ_PILLAR_STATE: invalid cached flow tags');
  const fight = uniquePoint(tags, POINT_TAG), settlement = uniquePoint(tags, SETTLEMENT_TAG);
  const completedPoints = new Set();
  const components = event.ComponentInfoJson === undefined ? {} : object(event.ComponentInfoJson, 'ComponentInfoJson');
  for (const [id, value] of Object.entries(components)) {
    if (!id.includes('BP_FlowInteractActor_DragonPillar')) continue;
    object(value, 'dragon-pillar component');
    const componentTags = value.EventTag ?? [];
    if (!Array.isArray(componentTags) || componentTags.some(tag => typeof tag !== 'string')) throw new Error('PBZ_PILLAR_STATE: invalid pillar component tags');
    const location = uniquePoint(componentTags, LOCATION_TAG).point;
    if (location !== null && componentTags.some(tag => COMPLETE_TAG.test(tag)) &&
      (componentTags.includes(`lz.龙柱.崩塌结束${location}`) || componentTags.includes(`lz.龙柱.龙柱结算${location}`))) completedPoints.add(location);
  }
  return {attempts, kills, bestTimeMs: kills > 0 ? bestTimeMs : null, gameTime, point: fight.point,
    singleScope: key !== null && Object.keys(buckets).every(name => name === key),
    settlementPoint: settlement.point, ambiguousContext: fight.ambiguous || settlement.ambiguous || (fight.point !== null && settlement.point !== null && fight.point !== settlement.point), completedPoints};
}
function cloneState(previousState, scope) {
  return {version: 3, activeScope: scope, scopes: (previousState?.scopes ?? []).map(bucket => ({
    scope: bucket.scope, startedAt: bucket.startedAt, updatedAt: bucket.updatedAt,
    highWaterAttemptCount: bucket.highWaterAttemptCount, lastAttemptCount: bucket.lastAttemptCount,
    highWaterKillCount: previousState.version === 1 ? null : bucket.highWaterKillCount,
    lastKillCount: previousState.version === 1 ? null : bucket.lastKillCount,
    lastBestTimeMs: previousState.version === 1 ? null : bucket.lastBestTimeMs,
    lastGameTimeSeconds: bucket.lastGameTimeSeconds, lastPoint: bucket.lastPoint,
    lastCombatPoint: previousState.version === 3 ? bucket.lastCombatPoint : null,
    points: bucket.points.map(point => ({point: point.point, attempts: point.attempts,
      kills: previousState.version === 1 ? null : point.kills, bestTimeMs: previousState.version === 1 ? null : point.bestTimeMs})),
  }))};
}
function reportPoints(bucket) {
  return bucket.points.filter(point => point.attempts > 0 || point.kills > 0).map(point => ({
    id: `steamtoy_longzhu_point_${point.point}`, name: null,
    attempts: point.attempts, kills: point.kills, bestTimeMs: point.bestTimeMs,
  }));
}
/** Restore an already observed region for an exact native historical total.
 * A stale manual/automatic slot must not borrow later regional progress.
 */
export function savedDragonPillars(state, scope, native) {
  if (state === null || state === undefined) return [];
  validateState(state);
  const bucket = state.scopes.find(item => item.scope === scope);
  if (!bucket || state.version !== 3 || bucket.lastAttemptCount !== native.attempts || bucket.lastKillCount !== native.kills) return [];
  return reportPoints(bucket);
}

function restoreSingleVictory(bucket, current) {
  // A native total of exactly one plus an unambiguous source completion can
  // recover that sole victory after the released v1 upgrade. No totals >1 split.
  if (current.kills !== 1 || current.ambiguousContext || current.completedPoints.size !== 1 || bucket.points.some(point => point.kills !== null)) return false;
  const location = [...current.completedPoints][0];
  if (current.settlementPoint !== location) return false;
  const target = bucket.points[location - 1];
  if (target.attempts === 0) return false;
  target.kills = 1; target.bestTimeMs = current.bestTimeMs;
  return true;
}


function recoverConfirmedFirstVictory(bucket, current) {
  // Native counters and actor completion can be persisted in different snapshots.
  // Recover only a unique first win: previously recorded wins account for all
  // but one native kill, and exactly one other source-completed point is settled.
  // Completion tags are not difficulty-scoped. Mixed native buckets cannot prove
  // which mode earned an old completion, so those histories are never reconstructed.
  if (!current.singleScope || current.ambiguousContext || current.settlementPoint === null || current.kills !== bucket.lastKillCount) return false;
  const known = bucket.points.filter(point => point.kills > 0);
  const missing = [...current.completedPoints].filter(number => !(bucket.points[number - 1].kills > 0));
  const knownKills = known.reduce((sum, point) => sum + point.kills, 0);
  if (!known.length || !Number.isSafeInteger(knownKills) || current.kills !== knownKills + 1 || missing.length !== 1 ||
      missing[0] !== current.settlementPoint) return false;
  const target = bucket.points[missing[0] - 1];
  // Previously recorded wins remain evidence when revisiting a pillar replaces
  // its actor tags with a difficulty switch. A unique remaining source-completed
  // point accounts for the sole missing native win, even if its attempt flush
  // was missed; that attempt count stays unknown rather than zero.
  if (target.attempts === 0) target.attempts = null;
  target.kills = 1;
  // The lone missing win owns a strictly lower global minimum only when every
  // already-accounted point has a known slower best. Otherwise its time stays unknown.
  if (current.bestTimeMs !== null && known.every(point => point.bestTimeMs !== null && point.bestTimeMs > current.bestTimeMs)) target.bestTimeMs = current.bestTimeMs;
  return true;
}

/**
 * Observe one current-slot snapshot without mutating save/state. Published v1/v2
 * states are explicitly migrated because users already have observed/manual totals.
 * New sessions pass baselineOnly=true: offline increments are not assigned.
 * @param {PillarState|object|null} previousState Persisted v1/v2/v3 state or null initially.
 * @param {object} gameplay Decoded current-slot gameplay, read-only.
 * @param {{scope:string,capturedAt:string,baselineOnly?:boolean}} options
 * @returns {{state:PillarState,bosses:import('../../dist/report.js').BossReport[]}}
 */
export function observeDragonPillars(previousState, gameplay, {scope, capturedAt, baselineOnly = false}) {
  if (typeof scope !== 'string' || !scope.trim()) throw new Error('PBZ_PILLAR_STATE: scope is required');
  stamp(capturedAt, 'capturedAt');
  if (typeof baselineOnly !== 'boolean') throw new Error('PBZ_PILLAR_STATE: invalid baselineOnly');
  if (previousState !== null) validateState(previousState);
  const current = snapshot(gameplay), state = cloneState(previousState, scope);
  let bucket = state.scopes.find(item => item.scope === scope), isNew = !bucket;
  if (!bucket) {
    bucket = {scope, startedAt: capturedAt, updatedAt: capturedAt,
      highWaterAttemptCount: current.attempts, lastAttemptCount: current.attempts,
      highWaterKillCount: current.kills, lastKillCount: current.kills, lastBestTimeMs: current.bestTimeMs,
      lastGameTimeSeconds: current.gameTime, lastPoint: null, lastCombatPoint: null,
      points: Array.from({length: 5}, (_, i) => ({point: i + 1, attempts: 0, kills: null, bestTimeMs: null}))};
    state.scopes.push(bucket);
  }
  const rollback = (current.attempts !== null && bucket.lastAttemptCount !== null && current.attempts < bucket.lastAttemptCount)
    || (current.kills !== null && bucket.lastKillCount !== null && current.kills < bucket.lastKillCount)
    || (current.gameTime !== null && bucket.lastGameTimeSeconds !== null && current.gameTime < bucket.lastGameTimeSeconds);
  const baseline = isNew || baselineOnly || previousState?.version !== 3 || previousState?.activeScope !== scope;
  // A v3 pending fight was persisted only after observing its actual attempt.
  // Restarting without any source-counter/location change must not erase that
  // evidence. Older states and offline increments do not meet this condition.
  const keepKnownPending = baseline && !rollback && previousState?.version === 3
    && previousState.activeScope === scope && current.attempts !== null
    && current.attempts === bucket.lastAttemptCount && current.kills === bucket.lastKillCount
    && current.point !== null && current.point === bucket.lastPoint;
  const nextSingleAttempt = current.attempts !== null && bucket.lastAttemptCount !== null
    && current.attempts === bucket.lastAttemptCount + 1
    && bucket.highWaterAttemptCount !== null && current.attempts === bucket.highWaterAttemptCount + 1;
  const nextSingleKill = current.kills !== null && ((bucket.lastKillCount !== null && current.kills === bucket.lastKillCount + 1 && bucket.highWaterKillCount !== null && current.kills === bucket.highWaterKillCount + 1)
    || (bucket.lastKillCount === null && bucket.highWaterKillCount === null && current.kills === 1));
  const anyNewKill = current.kills !== null && (bucket.lastKillCount === null ? current.kills > 0 : current.kills > bucket.lastKillCount);
  // Slot sections may first reach disk after settlement: a separate combat
  // snapshot is not guaranteed. Require the same confirmed point as for a win.
  const settlementLocation = current.settlementPoint !== null && current.completedPoints.has(current.settlementPoint)
    ? current.settlementPoint : null;
  const attemptLocation = !current.ambiguousContext ? current.point ?? settlementLocation : null;
  const recordedAttempt = !baseline && !rollback && nextSingleAttempt && attemptLocation !== null;
  if (recordedAttempt) {
    const point = bucket.points[attemptLocation - 1];
    // Once an attempt total is incomplete, later observations cannot restore its
    // exact value. A confirmed victory can still be recorded independently.
    if (point.attempts !== null) {
      if (!Number.isSafeInteger(point.attempts + 1)) throw new Error('PBZ_PILLAR_STATE: observed attempt count overflow');
      point.attempts++;
    }
  }
  const counterChanged = anyNewAttempt(current, bucket);
  let recordedKill = false;
  if (!baseline && !rollback && nextSingleKill && !current.ambiguousContext) {
    // An old persistent completion must not steal a new fight at another point.
    // Cached combat context precedes remembered context; explicit settlement is
    // accepted only when its source component also confirms completion.
    let location = current.point;
    if (location === null) location = settlementLocation;
    if (location === null && current.settlementPoint === null && !counterChanged) location = bucket.lastPoint;
    const samePending = location !== null && bucket.lastPoint === location;
    const differentPending = bucket.lastPoint !== null && !samePending;
    // Combat tags are cached before the next fight actually starts. A changed
    // point can therefore accompany the previous winner, even without attempt+1.
    // With a new attempt, only a single same-point pending fight is unambiguous.
    const reliableLocation = location !== null && (settlementLocation === location
      ? !counterChanged || !differentPending
      : !differentPending && (counterChanged
        ? nextSingleAttempt && samePending
        : samePending || bucket.lastCombatPoint === location));
    const point = reliableLocation ? bucket.points[location - 1] : null;
    if (point) {
      // Starting the helper mid-fight, or missing a batch of attempt updates,
      // does not erase a native victory with a confirmed location. It does mean
      // this location's full attempt count is unknown rather than zero/partial.
      const sawWinningAttempt = recordedAttempt && attemptLocation === location
        || !counterChanged && samePending;
      if (!sawWinningAttempt) point.attempts = null;
      if (!Number.isSafeInteger((point.kills ?? 0) + 1)) throw new Error('PBZ_PILLAR_STATE: observed kill count overflow');
      point.kills = (point.kills ?? 0) + 1;
      const newGlobalBest = current.bestTimeMs !== null && (current.kills === 1 || (bucket.lastBestTimeMs !== null && current.bestTimeMs < bucket.lastBestTimeMs));
      // Keep the fastest confirmed observation for this point. The native
      // global record cannot reveal a slower point's newly improved own best.
      if (newGlobalBest) point.bestTimeMs = Math.min(point.bestTimeMs ?? current.bestTimeMs, current.bestTimeMs);
      recordedKill = true;
    }
  }
  const restored = !rollback && previousState?.activeScope === scope &&
    ((previousState.version === 1 && restoreSingleVictory(bucket, current)) || recoverConfirmedFirstVictory(bucket, current));
  if (baseline || rollback) bucket.lastPoint = keepKnownPending ? current.point : null;
  else if (counterChanged) bucket.lastPoint = recordedAttempt ? attemptLocation : null;
  // A settled victory consumes the remembered fight, so later unrelated updates
  // cannot attribute a new counter to a stale location.
  if (anyNewKill || recordedKill || restored) bucket.lastPoint = null;
  bucket.lastCombatPoint = current.ambiguousContext ? null : current.point;
  if (current.attempts !== null) bucket.highWaterAttemptCount = Math.max(bucket.highWaterAttemptCount ?? 0, current.attempts);
  if (current.kills !== null) bucket.highWaterKillCount = Math.max(bucket.highWaterKillCount ?? 0, current.kills);
  bucket.lastAttemptCount = current.attempts; bucket.lastKillCount = current.kills; bucket.lastBestTimeMs = current.bestTimeMs;
  bucket.lastGameTimeSeconds = current.gameTime; bucket.updatedAt = capturedAt;
  return {state, bosses: reportPoints(bucket)};
}
function anyNewAttempt(current, bucket) {
  return current.attempts !== null && (bucket.lastAttemptCount === null || current.attempts !== bucket.lastAttemptCount);
}
