import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { projectReport } from '../lib/stats.mjs';
import { decodePbzs } from '../lib/pbzs.mjs';

const capturedAt = '2026-10-30T12:00:00Z';
const options = { capturedAt, buildId: '26266538' };
const slot = (name, document) => ({ name, payload: Buffer.from(JSON.stringify(document)) });
function gameplay({ cycle = 0, difficulty = 3, records = {}, time = 120, deaths = 4 } = {}) {
  return {
    PBZGameSystem: { CycleCount: cycle, CycleCountSchema: 2, DifficultModeByte: difficulty, HasGameTime: time, DateTimeString: '2026.10.30-01.02.03' },
    PBZDeathMeta: { DiedTimes: deaths },
    BossRecord: records,
  };
}
function input(document = gameplay()) {
  return [slot('__Advanced__', { LastContinueSlot: 'AutoSave0' }), slot('AutoSave0', document)];
}

test('projects current slot, explicit units and account-free report', () => {
  const document = gameplay({ records: { boss_a: { Records: { '0_3': { AttemptCount: 9, KillCount: 1, BestTimeMs: 127876 } } } } });
  document.PBZGameSystem.HasGameTime = 19225.9;
  document.PBZDeathMeta.DiedTimes = 73;
  document.privateAccount = 'must not leave the parser';
  const report = projectReport(input(document), options);
  assert.deepEqual(report, {
    schemaVersion: 2, gameId: '4115450', source: 'local-save', capturedAt,
    slot: 'AutoSave0', cycle: '第 1 周目', difficulty: '难度代码 3',
    gameVersion: 'Steam build 26266538', totalDeaths: 73, playTimeSeconds: 19225, localAchievementCount:null, equipment:null,
    bosses: [{ id: 'boss_a', name: null, attempts: 9, kills: 1, bestTimeMs: 127876 }],
  });
});

test('LastContinueSlot wins over slot order, later timestamps, and Advanced records', () => {
  const later = gameplay({ deaths: 99, time: 99999 });
  later.PBZGameSystem.DateTimeString = '2026.12.31-23.59.59';
  const slots = [
    slot('AutoSave9', later),
    slot('__Advanced__', { LastContinueSlot: 'ManualSave2', BossRecord: { future: { Records: { '3': { AttemptCount: 100, KillCount: 1, BestTimeMs: 1, Cycle: 0 } } } } }),
    slot('ManualSave2', gameplay({ records: { current: { Records: { '0_3': { AttemptCount: 2 } } } }, deaths: 3 })),
  ];
  const report = projectReport(slots, options);
  assert.equal(report.slot, 'ManualSave2');
  assert.equal(report.totalDeaths, 3);
  assert.deepEqual(report.bosses, [{ id: 'current', name: null, attempts: 2, kills: null, bestTimeMs: null }]);
  assert.equal(projectReport(slots, { ...options, slotName: 'AutoSave9' }).totalDeaths, 99);
});

test('uses only current cycle/difficulty bucket and skips absent current keys', () => {
  const report = projectReport(input(gameplay({ cycle: 2, difficulty: 1, records: {
    current: { Records: { '2_1': { AttemptCount: 3, KillCount: 1 }, '0_3': { AttemptCount: 40, KillCount: 2, BestTimeMs: 500 } } },
    other: { Records: { '2_3': { AttemptCount: 9 } } },
    missing: {},
  } })), options);
  assert.equal(report.cycle, '第 3 周目');
  assert.equal(report.difficulty, '难度代码 1');
  assert.deepEqual(report.bosses, [{ id: 'current', name: null, attempts: 3, kills: 1, bestTimeMs: null }]);
});

test('missing measurements remain unknown and do not fabricate records', () => {
  assert.deepEqual(projectReport([slot('AutoSave0', {})], { capturedAt }), {
    schemaVersion: 2, gameId: '4115450', source: 'local-save', capturedAt,
    slot: 'AutoSave0', cycle: null, difficulty: null, gameVersion: null,
    totalDeaths: null, playTimeSeconds: null, localAchievementCount:null, equipment:null, bosses: [],
  });
  const report = projectReport(input(gameplay({ records: { unknown: { Records: { '0_3': {} } } } })), options);
  assert.deepEqual(report.bosses, [{ id: 'unknown', name: null, attempts: null, kills: null, bestTimeMs: null }]);
});

test('zero best time without a recorded kill is unknown; actual source zero is preserved with a kill', () => {
  const report = projectReport(input(gameplay({ records: {
    noKill: { Records: { '0_3': { AttemptCount: 0, KillCount: 0, BestTimeMs: 0 } } },
    unknownKill: { Records: { '0_3': { BestTimeMs: 0 } } },
    killed: { Records: { '0_3': { KillCount: 1, BestTimeMs: 0 } } },
  } })), options);
  assert.deepEqual(report.bosses.map(boss => boss.bestTimeMs), [null, null, 0]);
  assert.equal(report.bosses[0].attempts, 0);
});

test('missing pointer selects only a sole gameplay slot; ambiguous or bad pointers require a choice', () => {
  assert.equal(projectReport([slot('__Advanced__', {}), slot('ManualSave4', gameplay())], options).slot, 'ManualSave4');
  const slots = [slot('AutoSave0', gameplay()), slot('AutoSave1', gameplay())];
  assert.throws(() => projectReport(slots, options), /PBZ_AMBIGUOUS_SLOT/);
  assert.throws(() => projectReport([slot('__Advanced__', { LastContinueSlot: 'AutoSave9' }), ...slots], options), /PBZ_INVALID_CONTINUE_SLOT/);
  assert.throws(() => projectReport([slot('__Advanced__', { LastContinueSlot: null }), ...slots], options), /PBZ_INVALID_CONTINUE_SLOT/);
  assert.equal(projectReport(slots, { ...options, slotName: 'AutoSave1' }).slot, 'AutoSave1');
  assert.throws(() => projectReport(slots, { ...options, slotName: '__Advanced__' }), /PBZ_INVALID_SLOT/);
  assert.throws(() => projectReport([slot('__Advanced__', {})], options), /PBZ_NO_GAMEPLAY_SLOT/);
});

test('rejects invalid counts, time values, structure and unverified cycle schemas', () => {
  for (const field of ['AttemptCount', 'KillCount', 'BestTimeMs']) {
    for (const value of [-1, 1.5, '1', null, Number.MAX_SAFE_INTEGER + 1]) {
      const document = gameplay({ records: { invalid: { Records: { '0_3': { [field]: value } } } } });
      assert.throws(() => projectReport(input(document), options), new RegExp(field));
    }
  }
  for (const value of [-1, '120', null, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => projectReport(input(gameplay({ time: value })), options), /HasGameTime/);
  }
  for (const field of ['CycleCount', 'DifficultModeByte']) {
    const document = gameplay(); document.PBZGameSystem[field] = -1;
    assert.throws(() => projectReport(input(document), options), new RegExp(field));
  }
  const unsupported = gameplay(); unsupported.PBZGameSystem.CycleCountSchema = 1;
  assert.throws(() => projectReport(input(unsupported), options), /PBZ_UNSUPPORTED_CYCLE_SCHEMA/);
  assert.throws(() => projectReport(input(gameplay({ deaths: -1 })), options), /DiedTimes/);
  assert.throws(() => projectReport(input({ PBZGameSystem: [] }), options), /必须为对象/);
  assert.throws(() => projectReport(input({ BossRecord: [] }), options), /必须为对象/);
  assert.throws(() => projectReport(input(gameplay({ records: { invalid: { Records: { '0_3': [] } } } })), options), /必须为对象/);
  assert.throws(() => projectReport(input(), { ...options, capturedAt: '2026.10.30-01.02.03' }), /capturedAt/);
  assert.throws(() => projectReport(input(), { ...options, buildId: 'not-a-build' }), /buildId/);
});

test('optional private real-save projection', { skip: !process.env.PBZ_SAMPLE_DIR }, async () => {
  const slots = await decodePbzs(await readFile(path.join(process.env.PBZ_SAMPLE_DIR, 'main.sav')));
  const report = projectReport(slots, options);
  assert.equal(report.source, 'local-save');
  const advanced = slots.find(item => item.name === '__Advanced__');
  if (advanced) {
    const pointer = JSON.parse(advanced.payload.toString('utf8')).LastContinueSlot;
    if (pointer !== undefined) assert.equal(report.slot, pointer);
  }
  const selected = JSON.parse(slots.find(item => item.name === report.slot).payload.toString('utf8'));
  assert.equal(report.totalDeaths, selected.PBZDeathMeta?.DiedTimes ?? null);
  assert.equal(report.playTimeSeconds, selected.PBZGameSystem?.HasGameTime === undefined ? null : Math.floor(selected.PBZGameSystem.HasGameTime));
  assert.ok(report.bosses.every(boss => boss.name === null));
  assert.ok(!JSON.stringify(report).includes('EntitlementRecordScope'));
  assert.equal(report.schemaVersion,2);assert.equal(report.localAchievementCount,8);
  assert.deepEqual(report.equipment,{
    mainWeapons:[{id:'GuiTouBlade',level:5},{id:'IronBlade',level:5}],
    shadowWeapons:[{id:'BrutalAxe',level:4},{id:'ShachiHook',level:null}],
    medicines:[{id:'NingFengDan',level:0},{id:'Hulu',level:0}],
    accessories:[{id:'AC_Loot',level:0},{id:'AC_ActHit',level:0},{id:'AC_Attack',level:0},...Array.from({length:3},()=>({id:null,level:null}))],
  });
});

test('actual equipment arrays win over ownership dictionaries; empty, unknown and zero remain distinct',()=>{
  const document=gameplay();document.Inventory={
    MainWeapons:['IronBlade'],MainWeaponInfos:{IronBlade:{WeaponLevel:5},ownedButNotEquipped:{WeaponLevel:9}},
    ShaqiWeapons:[],ShaChiWeaponInfo:{ownedButNotEquipped:{ShaChiWeaponLevel:7}},
    TopMedicine:'None',MedicineInfos:{ownedButNotEquipped:{CurrentLevel:2}},
    AccessoryIDs:['AC_Loot','None'],AccessoryInfos:{AC_Loot:{CurrentLevel:0},notEquipped:{CurrentLevel:3}},
  };
  const slots=[...input(document),slot('__Achievements__',{UnlockedIds:['ACH_ONE','ACH_TWO'],privateAccount:'not-public'})];
  const report=projectReport(slots,options);
  assert.equal(report.localAchievementCount,2);
  assert.deepEqual(report.equipment,{
    mainWeapons:[{id:'IronBlade',level:5}],shadowWeapons:[],
    medicines:[{id:null,level:null},null],
    accessories:[{id:'AC_Loot',level:0},{id:null,level:null}],
  });
  assert.ok(!JSON.stringify(report).includes('ACH_ONE'));assert.ok(!JSON.stringify(report).includes('notEquipped'));
  document.Inventory={MainWeapons:['Tang']};
  assert.deepEqual(projectReport(input(document),options).equipment,{mainWeapons:[{id:'Tang',level:null}],shadowWeapons:null,medicines:null,accessories:null});
  assert.equal(projectReport([...input(document),slot('__Achievements__',{UnlockedIds:[]})],options).localAchievementCount,0);
});

test('global local achievements stay cross-slot while equipment follows the selected slot',()=>{
  const current=gameplay(),older=gameplay();current.Inventory={MainWeapons:['IronBlade']};older.Inventory={MainWeapons:['Tang']};
  const slots=[slot('__Advanced__',{LastContinueSlot:'AutoSave0'}),slot('AutoSave0',current),slot('ManualSave1',older),slot('__Achievements__',{UnlockedIds:['GLOBAL_1','GLOBAL_2']})];
  const a=projectReport(slots,options),b=projectReport(slots,{...options,slotName:'ManualSave1'});
  assert.equal(a.localAchievementCount,2);assert.equal(b.localAchievementCount,2);
  assert.equal(a.equipment.mainWeapons[0].id,'IronBlade');assert.equal(b.equipment.mainWeapons[0].id,'Tang');
});

test('invalid achievement IDs, equipment structure and levels are rejected at the parser boundary',()=>{
  for(const ids of [null,['duplicate','duplicate'],['ok',3]])assert.throws(()=>projectReport([...input(),slot('__Achievements__',{UnlockedIds:ids})],options),/UnlockedIds/);
  for(const inventory of [
    {MainWeapons:'IronBlade'},
    {MainWeapons:[null]},
    {MainWeapons:['IronBlade'],MainWeaponInfos:{IronBlade:{WeaponLevel:-1}}},
    {ShaqiWeapons:['BrutalAxe'],ShaChiWeaponInfo:{BrutalAxe:{ShaChiWeaponLevel:1.2}}},
    {AccessoryIDs:Array.from({length:7},()=> 'None')},
  ]){
    const document=gameplay();document.Inventory=inventory;assert.throws(()=>projectReport(input(document),options),/Inventory|equipment/);
  }
});


test('native dragon-pillar aliases recorded in one codex row are not split by class suffix or successful tutorial progress',()=>{
  const id='BP_Monster_MoTian_LongZhu_01';
  const document=gameplay({records:{[id]:{ClassPath:'/PBZCombatAsset/ActorData/Mobs/067_MoTian/BP_Monster_MoTian_LongZhu_02.BP_Monster_MoTian_LongZhu_02_C',Records:{'0_3':{AttemptCount:2}}}}});
  document.Narrative={NarrativeSavedQuests:[{QuestClass:'/Game/PBZstory/PBZQuest/Tutorial/Tutorial_Longzhu1.Tutorial_Longzhu1_C',QuestCompletion:'EQuestCompletion::QC_Succeded'}]};
  const report=projectReport(input(document),options);
  assert.deepEqual(report.bosses,[{id,name:null,attempts:2,kills:null,bestTimeMs:null}]);
});
