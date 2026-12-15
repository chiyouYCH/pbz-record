/**
 * Windows 解析器向 Toy 交付的当前进度与独立历史统计，不是原始游戏存档格式。
 * @typedef {Object} BossReport
 * @property {string} id 稳定的 Boss 标识。
 * @property {string|null} name 展示名称；未确认时为 null。
 * @property {number|null} attempts 累计尝试次数；未知时为 null，不能解释为死亡数。
 * @property {number|null} kills 累计击杀次数；未知时为 null。
 * @property {number|null} bestTimeMs 最佳耗时，单位毫秒；未知时为 null。
 * @property {VictorySnapshot[]} [victories] 版本 3/4 必填；本助手实际观察到的逐次击败装备快照，按击败序号递增。
 * @typedef {Object} VictorySnapshot
 * @property {number} kill 当前 Boss、周目、难度下的累计第几次击败，正整数。
 * @property {number|null} attempts 当次击败时存档的累计尝试次数，未知为 null。
 * @property {number|null} bestTimeMs 当时存档的该 Boss 累计最佳用时（毫秒），不代表本场单独用时。
 * @property {string} capturedAt 观察到击败增量的存档采集时间，带时区；不是游戏内精确击败时刻。
 * @property {EquipmentReport} equipment 同一次存档读取的装备栏；之后换装不修改快照。
 * @typedef {Object} EquipmentSlot
 * @property {string|null} id 装配的游戏物品 ID；null 明确表示空槽。
 * @property {number|null} level 存档原始强化等级，非负整数；未知或空槽为 null，0 是已记录等级。
 * @typedef {Object} EquipmentReport
 * @property {EquipmentSlot[]|null} mainWeapons 当前主武器栏，最多 2 个，按存档顺序；null 未记录，[] 已记录但没有条目。
 * @property {EquipmentSlot[]|null} shadowWeapons 当前影之武装栏，最多 2 个，按存档顺序；null 未记录，[] 没有条目。
 * @property {(EquipmentSlot|null)[]|null} medicines 固定顺序 [上栏药品, 下栏药品]；null 组/项未记录，id:null 是空槽。
 * @property {EquipmentSlot[]|null} accessories 当前饰品栏，最多 6 个，保留真实空槽与顺序；null 未记录，[] 没有条目。
 * @typedef {Object} SaveReport
 * @property {1|2|3|4} schemaVersion 版本 3 增加逐次击败装备，版本 4 增加独立进度历史；兼容已发布的 1/2/3，不补造历史快照。
 * @property {'4115450'} gameId Steam AppID，本探针仅验证影之刃零。
 * @property {'demo'|'local-save'} source 演示数据或本地存档摘要。
 * @property {string} capturedAt ISO 8601 格式的统计采集时间，包含时区。
 * @property {string} slot 本次展示的存档槽位。
 * @property {string|null} cycle 周目展示值；未知时为 null。
 * @property {string|null} difficulty 难度展示值；未知时为 null。
 * @property {string|null} gameVersion 游戏版本；未知时为 null。
 * @property {number|null} totalDeaths 存档总死亡次数；未知时为 null，不从 attempts 计算。
 * @property {number|null} playTimeSeconds 存档游玩时长，单位秒；未知时为 null。
 * @property {BossReport[]} bosses 本次报告的 Boss 记录。
 * @property {string} [progressId] 版本 4 必填；当前实际进度的稳定标识，不是用户浏览的历史选择。
 * @property {{id:string,report:SaveReport}[]} [history] 版本 4 必填；其它独立进度的单份版本 1/2/3 报告，不能递归嵌套历史。
 * @property {number|null} [localAchievementCount] 版本 2 必填；同一游戏存档容器跨槽的本地解锁成就数，非 Steam 平台认证，未知为 null。
 * @property {EquipmentReport|null} [equipment] 版本 2 必填；当前槽实际装配栏，未记录为 null，不以持有字典代替。
 */

export const STORAGE_PREFIX = 'steam_probe_v1_';
export const META_KEY = STORAGE_PREFIX + 'meta';
const encoder = new TextEncoder();
export const bytes = text => encoder.encode(text).length;

function requiredText(value, path) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${path} 必须为非空字符串`);
}
function nullableText(value, path) {
  if (value !== null) requiredText(value, path);
}
function nullableCount(value, path) {
  if (value !== null && (!Number.isSafeInteger(value) || value < 0)) throw new Error(`${path} 必须为非负安全整数或 null`);
}

function validateEquipmentSlots(slots,path,maxSlots,allowUnknown=false) {
  if(slots===null)return;
  if(!Array.isArray(slots))throw new Error(`${path} 必须为数组或 null`);
  if(slots.length>maxSlots)throw new Error(`${path} 超过已验证的 ${maxSlots} 个装备栏`);
  if(allowUnknown&&slots.length!==2)throw new Error(`${path} 必须保留上、下两个药品栏`);
  for(const [i,slot] of slots.entries()) {
    if(allowUnknown&&slot===null)continue;
    const field=`${path}[${i}]`;
    if(!slot||typeof slot!=='object'||Array.isArray(slot))throw new Error(`${field} 必须为装备槽对象`);
    if(Object.keys(slot).some(key=>!['id','level'].includes(key)))throw new Error(`${field} 包含协议外字段`);
    nullableText(slot.id,`${field}.id`);nullableCount(slot.level,`${field}.level`);
    if(slot.id==='None')throw new Error(`${field}.id 空槽必须用 null`);
    if(slot.id===null&&slot.level!==null)throw new Error(`${field} 空槽不能具有强化等级`);
  }
}

export function validateEquipment(equipment) {
  if(equipment===null)return;
  if(!equipment||typeof equipment!=='object'||Array.isArray(equipment))throw new Error('equipment 必须为对象或 null');
  if(Object.keys(equipment).some(key=>!['mainWeapons','shadowWeapons','medicines','accessories'].includes(key)))throw new Error('equipment 包含协议外字段');
  validateEquipmentSlots(equipment.mainWeapons,'equipment.mainWeapons',2);
  validateEquipmentSlots(equipment.shadowWeapons,'equipment.shadowWeapons',2);
  validateEquipmentSlots(equipment.accessories,'equipment.accessories',6);
  validateEquipmentSlots(equipment.medicines,'equipment.medicines',2,true);
}

/** 公开快照只包含当次观测，不接受路径、账号或原始存档。 */
export function validateVictory(victory) {
  if(!victory||typeof victory!=='object'||Array.isArray(victory)||Object.keys(victory).some(key=>!['kill','attempts','bestTimeMs','capturedAt','equipment'].includes(key)))throw new Error('victory 包含无效字段');
  nullableCount(victory.kill,'victory.kill');
  if(!(victory.kill>0))throw new Error('victory.kill 必须为正整数');
  nullableCount(victory.attempts,'victory.attempts');nullableCount(victory.bestTimeMs,'victory.bestTimeMs');
  if(typeof victory.capturedAt!=='string'||!Number.isFinite(Date.parse(victory.capturedAt))||!/(Z|[+-]\d{2}:\d{2})$/.test(victory.capturedAt))throw new Error('victory.capturedAt 必须带时区');
  if(victory.equipment===null)throw new Error('victory.equipment 必须为装备对象');
  validateEquipment(victory.equipment);
  return victory;
}

/** 校验公开边界的固定模型，拒绝未知数据来源与不明单位。 */
export function validateReport(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) throw new Error('报告必须为对象');
  if (![1,2,3,4].includes(report.schemaVersion)) throw new Error('schemaVersion 必须为 1、2、3 或 4');
  const reportFields = ['schemaVersion','gameId','source','capturedAt','slot','cycle','difficulty','gameVersion','totalDeaths','playTimeSeconds','bosses'];
  if(report.schemaVersion>=2)reportFields.push('localAchievementCount','equipment');
  if(report.schemaVersion===4)reportFields.push('progressId','history');
  if (Object.keys(report).some(key=>!reportFields.includes(key))) throw new Error('报告包含协议外字段，请先由 Windows 解析器导出统计摘要');
  if (report.gameId !== '4115450') throw new Error('本探针只接受影之刃零 AppID 4115450');
  if (!['demo','local-save'].includes(report.source)) throw new Error('source 必须为 demo 或 local-save');
  requiredText(report.capturedAt, 'capturedAt');
  if (!Number.isFinite(Date.parse(report.capturedAt)) || !/(Z|[+-]\d{2}:\d{2})$/.test(report.capturedAt)) throw new Error('capturedAt 必须是带时区的有效时间');
  requiredText(report.slot, 'slot');
  for (const key of ['cycle','difficulty','gameVersion']) nullableText(report[key], key);
  for (const key of ['totalDeaths','playTimeSeconds']) nullableCount(report[key], key);
  if(report.schemaVersion>=2){nullableCount(report.localAchievementCount,'localAchievementCount');validateEquipment(report.equipment);}
  if (!Array.isArray(report.bosses)) throw new Error('bosses 必须为数组');
  // 一个元数据 key + 最多 127 个 Boss key，匹配当前 Toy 存储上限。
  if (report.bosses.length > 127) throw new Error('单份报告最多 127 个 Boss，已为元数据预留一个 key');
  const ids = new Set();
  for (const [i,boss] of report.bosses.entries()) {
    if (!boss || typeof boss !== 'object' || Array.isArray(boss)) throw new Error(`bosses[${i}] 必须为对象`);
    if (Object.keys(boss).some(key=>!['id','name','attempts','kills','bestTimeMs',...(report.schemaVersion>=3?['victories']:[])].includes(key))) throw new Error(`bosses[${i}] 包含协议外字段`);
    requiredText(boss.id, `bosses[${i}].id`);
    if (ids.has(boss.id)) throw new Error(`Boss ID 重复：${boss.id}`);
    ids.add(boss.id);
    nullableText(boss.name, `bosses[${i}].name`);
    for (const key of ['attempts','kills','bestTimeMs']) nullableCount(boss[key], `bosses[${i}].${key}`);
    if(report.schemaVersion>=3){
      if(!Array.isArray(boss.victories))throw new Error('boss.victories 必须为数组');
      let previous=0;
      for(const victory of boss.victories){validateVictory(victory);if(victory.kill<=previous||boss.kills===null||victory.kill>boss.kills)throw new Error('victory 击败序号与 Boss 记录不一致');previous=victory.kill;}
    }
  }
  if(report.schemaVersion===4){
    requiredText(report.progressId,'progressId');
    if(!Array.isArray(report.history)||report.history.length===0)throw new Error('history 必须包含其它独立进度');
    const progresses=new Set([report.progressId]);
    for(const entry of report.history){
      if(!entry||typeof entry!=='object'||Array.isArray(entry)||Object.keys(entry).some(key=>!['id','report'].includes(key)))throw new Error('history 包含无效字段');
      requiredText(entry.id,'history.id');
      if(progresses.has(entry.id))throw new Error('进度 ID 重复');
      progresses.add(entry.id);
      if(![1,2,3].includes(entry.report?.schemaVersion))throw new Error('history 只接受单份版本 1/2/3 报告');
      validateReport(entry.report);
      if(entry.report.gameId!==report.gameId||entry.report.source!==report.source)throw new Error('history 必须属于相同游戏和数据来源');
    }
  }
  return report;
}

/** 当前报告排在首位；浏览选择不会修改实际当前进度或任何历史快照。 */
export function reportProgresses(input) {
  const report=validateReport(input);
  if(report.schemaVersion!==4)return [{id:'current',report}];
  const {progressId,history,...current}=report;
  current.schemaVersion=3;
  return [{id:progressId,report:current},...history];
}

export function parseReport(text) {
  return validateReport(JSON.parse(text));
}

function bossKey(i) { return STORAGE_PREFIX + 'b' + String(i).padStart(3,'0'); }

/** SDK 本身要求动态 key/value；模型本体仍保持 SaveReport 固定结构。 */
export function encodeStorage(input) {
  const report = validateReport(input);
  if(report.schemaVersion>=3){
    // 逐次快照已超过旧版一 Boss 一 key 的容量；按 UTF-8 分片，复用原 key 范围。
    const chunks=[];let chunk='',length=0;
    for(const char of JSON.stringify(report)){
      const size=bytes(char);
      if(length+size>1024){chunks.push(chunk);chunk='';length=0;}
      chunk+=char;length+=size;
    }
    if(chunk)chunks.push(chunk);
    if(chunks.length>127)throw new Error('VICTORY_STORAGE_FULL');
    return {[META_KEY]:JSON.stringify({schemaVersion:report.schemaVersion,chunkCount:chunks.length}),...Object.fromEntries(chunks.map((value,i)=>[bossKey(i),value]))};
  }
  const meta = {
    schemaVersion: report.schemaVersion, gameId: report.gameId, source: report.source,
    capturedAt: report.capturedAt, slot: report.slot, cycle: report.cycle,
    difficulty: report.difficulty, gameVersion: report.gameVersion,
    totalDeaths: report.totalDeaths, playTimeSeconds: report.playTimeSeconds,
    bossCount: report.bosses.length,
  };
  // 版本 2 的固定摘要仍存既有 meta；真实装备约 402 字节，避免新增 key 挤占已发布的 Boss 容量。
  if(report.schemaVersion>=2){meta.localAchievementCount=report.localAchievementCount;meta.equipment=report.equipment;}
  const items = { [META_KEY]: JSON.stringify(meta) };
  report.bosses.forEach((boss,i) => {
    items[bossKey(i)] = JSON.stringify({id:boss.id,name:boss.name,attempts:boss.attempts,kills:boss.kills,bestTimeMs:boss.bestTimeMs});
  });
  for (const [key,value] of Object.entries(items)) {
    if (bytes(value) > 1024) throw new Error(`${key} 的值为 ${bytes(value)} 字节，超过 Toy 单值 1024 字节限制`);
  }
  return items;
}

export function decodeStorage(items) {
  if (typeof items?.[META_KEY] !== 'string') throw new Error('此账号还没有探针报告；未把空存档伪装成成功');
  const meta = JSON.parse(items[META_KEY]);
  if(meta.schemaVersion===3||meta.schemaVersion===4){
    if(!Number.isInteger(meta.chunkCount)||meta.chunkCount<1||meta.chunkCount>127)throw new Error('云端快照分片数无效');
    const chunks=Array.from({length:meta.chunkCount},(_,i)=>{
      const value=items[bossKey(i)];if(typeof value!=='string'||bytes(value)>1024)throw new Error('云端报告不完整：快照分片缺失或无效');return value;
    });
    const report=parseReport(chunks.join(''));
    if(report.schemaVersion!==meta.schemaVersion)throw new Error('云端报告版本不一致');
    return report;
  }
  if (!Number.isInteger(meta.bossCount) || meta.bossCount < 0 || meta.bossCount > 127) throw new Error('云端报告的 bossCount 无效');
  const bosses = Array.from({length:meta.bossCount},(_,i) => {
    if (typeof items[bossKey(i)] !== 'string') throw new Error(`云端报告不完整：缺少 ${bossKey(i)}`);
    return JSON.parse(items[bossKey(i)]);
  });
  const report={schemaVersion:meta.schemaVersion,gameId:meta.gameId,source:meta.source,capturedAt:meta.capturedAt,slot:meta.slot,cycle:meta.cycle,difficulty:meta.difficulty,gameVersion:meta.gameVersion,totalDeaths:meta.totalDeaths,playTimeSeconds:meta.playTimeSeconds,bosses};
  if(meta.schemaVersion===2){report.localAchievementCount=meta.localAchievementCount;report.equipment=meta.equipment;}
  return validateReport(report);
}

export function storageSize(items) {
  const values = Object.values(items);
  return {keys:values.length,maxValueBytes:Math.max(0,...values.map(bytes)),totalValueBytes:values.reduce((sum,value)=>sum+bytes(value),0)};
}

export function formatTime(ms) {
  if (ms === null) return '未知';
  const seconds = Math.floor(ms/1000);
  return `${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
}

export function demoReport(count=6) {
  return {
    schemaVersion:2,gameId:'4115450',source:'demo',capturedAt:'2026-10-30T08:00:00Z',
    slot:'DEMO_SLOT',cycle:'演示周目',difficulty:'演示难度',gameVersion:null,
    totalDeaths:73,playTimeSeconds:19188,localAchievementCount:null,equipment:null,
    bosses:Array.from({length:count},(_,i)=>({id:`demo_boss_${String(i+1).padStart(3,'0')}`,name:`演示 Boss ${i+1}`,attempts:[37,13,13,1,1,1][i%6],kills:1,bestTimeMs:[127000,197000,144000,133000,166000,34000][i%6]})),
  };
}
