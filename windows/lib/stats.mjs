import { slotJson } from './pbzs.mjs';
import { validateReport } from '../../dist/report.js';

/** @typedef {{DifficultModeByte?:number, HasGameTime?:number, CycleCount?:number,
 * CycleCountSchema?:number, NightmareLineageId?:string, CurrentCycleGameTime?:number, CycleStartDiedTimes?:number}} PbzGameSystem */
/** @typedef {{AttemptCount?:number, KillCount?:number, BestTimeMs?:number}} PbzBossRecord */
/** @typedef {{ClassPath?:string, Records?:Record<string, PbzBossRecord>}} PbzBoss */
/** @typedef {{WeaponLevel?:number, ShaChiWeaponLevel?:number, CurrentLevel?:number}} PbzEquipmentInfo */
/** @typedef {{MainWeapons?:string[], ShaqiWeapons?:string[], AccessoryIDs?:string[],
 * TopMedicine?:string, BottomMedicine?:string, MainWeaponInfos?:Record<string,PbzEquipmentInfo>,
 * ShaChiWeaponInfo?:Record<string,PbzEquipmentInfo>, AccessoryInfos?:Record<string,PbzEquipmentInfo>,
 * MedicineInfos?:Record<string,PbzEquipmentInfo>}} PbzInventory */
/** @typedef {{PBZGameSystem?:PbzGameSystem, PBZDeathMeta?:{DiedTimes?:number},
 * BossRecord?:Record<string, PbzBoss>, Inventory?:PbzInventory}} PbzGameplay */
/** @typedef {{buildId?:string|null, capturedAt?:string, slotName?:string}} ProjectionOptions */

function object(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${path} 必须为对象`);
  }
  return value;
}

function optionalObject(value, path) {
  return value === undefined ? null : object(value, path);
}

function count(value, path) {
  if (value === undefined) return null;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${path} 必须为非负安全整数`);
  }
  return value;
}

function playTimeSeconds(value, field = 'HasGameTime') {
  if (value === undefined) return null;
  // Real build 26266538 samples establish HasGameTime's seconds unit (19225 ≈ 5.34 h).
  // Fractional seconds are truncated only at the public integer-seconds boundary.
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
    throw new Error(`PBZGameSystem.${field} 必须为非负有限秒数`);
  }
  return Math.floor(value);
}

export function isGameplaySlot(name) { return typeof name === 'string' && /^(?:AutoSave|ManualSave|NightmareRun)\d+$/.test(name); }

function selectSlot(slots, slotName) {
  const gameplay = slots.filter(slot => isGameplaySlot(slot.name));
  if (gameplay.length === 0) throw new Error('PBZ_NO_GAMEPLAY_SLOT: 尚无可继续游戏的存档');
  if (slotName !== undefined) {
    if (typeof slotName !== 'string' || !gameplay.some(slot => slot.name === slotName)) {
      throw new Error('PBZ_INVALID_SLOT: 指定槽位不存在');
    }
    return gameplay.find(slot => slot.name === slotName);
  }
  const advancedSlot = slots.find(slot => slot.name === '__Advanced__');
  const advanced = advancedSlot ? object(slotJson(advancedSlot), '__Advanced__') : null;
  const pointer = advanced?.LastContinueSlot;
  if (pointer !== undefined) {
    if (typeof pointer !== 'string' || !gameplay.some(slot => slot.name === pointer)) {
      throw new Error('PBZ_INVALID_CONTINUE_SLOT: LastContinueSlot 未指向有效游戏槽，请明确选择槽位');
    }
    return gameplay.find(slot => slot.name === pointer);
  }
  if (gameplay.length === 1) return gameplay[0];
  throw new Error('PBZ_AMBIGUOUS_SLOT: 缺少 LastContinueSlot，请明确选择槽位');
}

function equipmentSlot(id,infos,levelField,path) {
  if(id===undefined)return null;
  if(typeof id!=='string'||!id.trim())throw new Error(`${path} 必须为物品 ID 字符串`);
  if(id==='None')return {id:null,level:null};
  const info=optionalObject(infos?.[id],`${path} 的装备信息`);
  return {id,level:count(info?.[levelField],`${path}.${levelField}`)};
}

function equipmentList(inventory,listKey,infoKey,levelField) {
  const ids=inventory[listKey];
  if(ids===undefined)return null;
  if(!Array.isArray(ids))throw new Error(`Inventory.${listKey} 必须为数组`);
  const infos=optionalObject(inventory[infoKey],`Inventory.${infoKey}`);
  return ids.map((id,i)=>equipmentSlot(id,infos,levelField,`Inventory.${listKey}[${i}]`));
}

/** 只读取当前装配栏，保留实际长度与 None 空槽；未记录的强化等级不是 0。 */
function currentEquipment(gameplay) {
  const inventory=optionalObject(gameplay.Inventory,'Inventory');
  if(inventory===null)return null;
  let medicines=null;
  if(inventory.TopMedicine!==undefined||inventory.BottomMedicine!==undefined) {
    const infos=optionalObject(inventory.MedicineInfos,'Inventory.MedicineInfos');
    medicines=['TopMedicine','BottomMedicine'].map(key=>equipmentSlot(inventory[key],infos,'CurrentLevel',`Inventory.${key}`));
  }
  return {
    mainWeapons:equipmentList(inventory,'MainWeapons','MainWeaponInfos','WeaponLevel'),
    shadowWeapons:equipmentList(inventory,'ShaqiWeapons','ShaChiWeaponInfo','ShaChiWeaponLevel'),
    medicines,
    accessories:equipmentList(inventory,'AccessoryIDs','AccessoryInfos','CurrentLevel'),
  };
}

/** __Achievements__ 属于存档容器全局；只输出解锁数量，不输出 ID 或平台认证声明。 */
function localAchievementCount(slots) {
  const special=slots.find(slot=>slot.name==='__Achievements__');
  if(!special)return null;
  const achievements=object(slotJson(special),'__Achievements__');
  const ids=achievements.UnlockedIds;
  if(ids===undefined)return null;
  if(!Array.isArray(ids)||ids.some(id=>typeof id!=='string'||!id.trim()))throw new Error('__Achievements__.UnlockedIds 必须为成就 ID 数组');
  if(new Set(ids).size!==ids.length)throw new Error('__Achievements__.UnlockedIds 包含重复成就');
  return ids.length;
}

/** Project one current gameplay slot into the public, account-free fixed report.
 * Missing measurements remain null. Attempts are not deaths. Advanced/global Boss
 * records are never merged into the selected slot, including when it is an old save.
 * @param {import('./pbzs.mjs').PbzSlot[]} slots Authenticated, decoded PBZS slots.
 * @param {ProjectionOptions} [options] Build ID from the Steam manifest; capturedAt
 * is the collection timestamp with timezone, not the save's timezone-free date text.
 * @returns {import('../../dist/report.js').SaveReport}
 */
export function projectReport(slots, { buildId = null, capturedAt = new Date().toISOString(), slotName } = {}) {
  if (buildId !== null && (typeof buildId !== 'string' || !/^\d+$/.test(buildId))) {
    throw new Error('buildId 必须为 Steam 构建数字字符串或 null');
  }
  const selected = selectSlot(slots, slotName);
  const gameplay = object(slotJson(selected), selected.name);
  const system = optionalObject(gameplay.PBZGameSystem, 'PBZGameSystem');
  const deaths = optionalObject(gameplay.PBZDeathMeta, 'PBZDeathMeta');
  const cycle = count(system?.CycleCount, 'PBZGameSystem.CycleCount');
  const difficulty = count(system?.DifficultModeByte, 'PBZGameSystem.DifficultModeByte');
  if (cycle !== null && system.CycleCountSchema !== 2) {
    throw new Error('PBZ_UNSUPPORTED_CYCLE_SCHEMA: 仅已验证 CycleCountSchema 2');
  }
  // New-game-plus saves inherit lifetime totals. Its native offset/time define
  // the selected cycle; missing offsets are unknown rather than first-cycle data.
  const separateCycle = /^NightmareRun\d+$/.test(selected.name) || cycle > 0;
  let totalDeaths = count(deaths?.DiedTimes, 'PBZDeathMeta.DiedTimes');
  if (separateCycle) {
    const start = count(system?.CycleStartDiedTimes, 'PBZGameSystem.CycleStartDiedTimes');
    if (totalDeaths !== null && start !== null && start > totalDeaths) throw new Error('PBZGameSystem.CycleStartDiedTimes 不得大于 PBZDeathMeta.DiedTimes');
    totalDeaths = totalDeaths === null || start === null ? null : totalDeaths - start;
  }
  const selectedTime = separateCycle ? playTimeSeconds(system?.CurrentCycleGameTime, 'CurrentCycleGameTime') : playTimeSeconds(system?.HasGameTime);
  const bucket = cycle !== null && difficulty !== null ? `${cycle}_${difficulty}` : null;
  const bosses = [];
  const records = optionalObject(gameplay.BossRecord, 'BossRecord');
  for (const [id, value] of Object.entries(records ?? {})) {
    const boss = object(value, `BossRecord.${id}`);
    const buckets = optionalObject(boss.Records, `BossRecord.${id}.Records`);
    if (bucket === null || buckets?.[bucket] === undefined) continue;
    const record = object(buckets[bucket], `BossRecord.${id}.Records.${bucket}`);
    const attempts = count(record.AttemptCount, `${id}.AttemptCount`);
    const kills = count(record.KillCount, `${id}.KillCount`);
    const rawBestTimeMs = count(record.BestTimeMs, `${id}.BestTimeMs`);
    // Preserve unknown time: a source 0 without a recorded kill is not a 0 ms victory.
    const bestTimeMs = rawBestTimeMs === 0 && !(kills > 0) ? null : rawBestTimeMs;
    bosses.push({ id, name: null, attempts, kills, bestTimeMs });
  }
  return validateReport({
    schemaVersion: 2, gameId: '4115450', source: 'local-save', capturedAt,
    slot: selected.name,
    cycle: cycle === null ? null : `第 ${cycle + 1} 周目`,
    difficulty: difficulty === null ? null : `难度代码 ${difficulty}`,
    gameVersion: buildId === null ? null : `Steam build ${buildId}`,
    totalDeaths,
    playTimeSeconds: selectedTime,
    localAchievementCount:localAchievementCount(slots),
    equipment:currentEquipment(gameplay),
    bosses,
  });
}
