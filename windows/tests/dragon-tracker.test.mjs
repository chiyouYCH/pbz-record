import test from 'node:test';
import assert from 'node:assert/strict';
import {observeDragonPillars} from '../lib/dragon-tracker.mjs';
const ID = 'BP_Monster_MoTian_LongZhu_01';
const instant = seconds => new Date(Date.UTC(2026, 9, 31, 12, 0, seconds)).toISOString();
function game({attempts = 6, point = 1, time = 40000, cycle = 0, difficulty = 3, tags, globalTags = [], records} = {}) {
  return {PBZGameSystem: {CycleCount: cycle, DifficultModeByte: difficulty, CurrentCycleGameTime: time},
    BossRecord: records ?? {[ID]: {Records: {[`${cycle}_${difficulty}`]: attempts === undefined ? {} : {AttemptCount: attempts}}}},
    EventPipeline: {FlowTags: tags ?? (point === null ? [] : [`lz.龙柱.崩塌${point}`]), GlobalTags: globalTags}};
}
function run(previous, gameplay, {seconds = 0, scope = '0_3', baselineOnly = false} = {}) {
  return observeDragonPillars(previous, gameplay, {scope, capturedAt: instant(seconds), baselineOnly});
}
const point = (number, attempts) => ({id: `steamtoy_longzhu_point_${number}`, name: null, attempts, kills: null, bestTimeMs: null});

test('starts from the current source counter and emits no invented historical rows', () => {
  const first = run(null, game({attempts: 100, point: 2}));
  assert.deepEqual(first.bosses, []);
  assert.equal(first.state.scopes[0].highWaterAttemptCount, 100);
  assert.deepEqual(run(first.state, game({attempts: 101, point: 2}), {seconds: 2}).bosses, [point(2, 1)]);
});

test('records new attempts at separately observed points, with no source mutation or double count', () => {
  const first = run(null, game());
  const frozen = JSON.stringify(first.state);
  const document = game({attempts: 7, time: 40002});
  const original = JSON.stringify(document);
  const one = run(first.state, document, {seconds: 2});
  assert.equal(JSON.stringify(first.state), frozen); assert.equal(JSON.stringify(document), original);
  assert.deepEqual(one.bosses, [point(1, 1)]);
  const repeat = run(one.state, document, {seconds: 3});
  assert.deepEqual(repeat.bosses, one.bosses);
  const moved = run(repeat.state, game({attempts: 7, point: 2, time: 40100}), {seconds: 4});
  const second = run(moved.state, game({attempts: 8, point: 2, time: 40105}), {seconds: 6});
  assert.deepEqual(second.bosses, [point(1, 1), point(2, 1)]);
});

test('cached location, tutorial success and persistent tags never manufacture kills or combat time', () => {
  const first = run(null, game());
  const gameplay = game({attempts: 7, globalTags: ['lz.龙柱.龙柱试炼完成1', 'lz.龙柱.崩塌1', 'lz.龙柱.战斗胜利1']});
  gameplay.Narrative = {NarrativeSavedQuests: [{QuestClass: 'Tutorial_Longzhu1', QuestCompletion: 'EQuestCompletion::QC_Succeded'}]};
  gameplay.BossRecord[ID].Records['0_3'].BestTimeMs = 10000;
  assert.deepEqual(run(first.state, gameplay, {seconds: 2}).bosses, [point(1, 1)]);
});

test('ambiguous or missing point and coalesced attempts are not guessed', () => {
  for (const update of [game({attempts: 7, point: null}), game({attempts: 7, tags: ['lz.龙柱.崩塌1', 'lz.龙柱.崩塌2']}), game({attempts: 9})]) {
    const first = run(null, game());
    const result = run(first.state, update, {seconds: 2});
    assert.deepEqual(result.bosses, []);
    assert.equal(result.state.scopes[0].highWaterAttemptCount, update.BossRecord[ID].Records['0_3'].AttemptCount);
  }
});

test('first attempt at a new point can change cached point and increment together', () => {
  let value = run(null, game({attempts: 6, point: 1}));
  value = run(value.state, game({attempts: 7, point: 2, time: 40002}), {seconds: 2});
  assert.deepEqual(value.bosses, [point(2, 1)]);
  value = run(value.state, game({attempts: 8, point: 1, time: 40004}), {seconds: 4});
  assert.deepEqual(value.bosses, [point(1, 1), point(2, 1)]);
  value = run(value.state, game({attempts: 9, point: 3, time: 40006}), {seconds: 6});
  assert.deepEqual(value.bosses, [point(1, 1), point(2, 1), point(3, 1)]);
});

test('new session baseline preserves observed totals but excludes offline attempts, including one extra attempt', () => {
  const first = run(null, game());
  const one = run(first.state, game({attempts: 7}), {seconds: 2});
  const restarted = run(JSON.parse(JSON.stringify(one.state)), game({attempts: 8}), {seconds: 100, baselineOnly: true});
  assert.deepEqual(restarted.bosses, [point(1, 1)]);
  assert.deepEqual(run(restarted.state, game({attempts: 9}), {seconds: 102}).bosses, [point(1, 2)]);
});

test('rollback and rising back to old counters cannot count the same range twice', () => {
  let value = run(null, game());
  value = run(value.state, game({attempts: 7, time: 40002}), {seconds: 2});
  value = run(value.state, game({attempts: 3, time: 30000}), {seconds: 3});
  assert.deepEqual(value.bosses, [point(1, 1)]);
  for (let attempts = 4; attempts <= 7; attempts++) value = run(value.state, game({attempts, time: 30000 + attempts}), {seconds: attempts});
  assert.deepEqual(value.bosses, [point(1, 1)]);
  value = run(value.state, game({attempts: 8, time: 30008}), {seconds: 8});
  assert.deepEqual(value.bosses, [point(1, 2)]);
});

test('time rollback alone suppresses that sample, then a later new increment is observed', () => {
  const first = run(null, game());
  const rollback = run(first.state, game({attempts: 7, time: 1}), {seconds: 1});
  assert.deepEqual(rollback.bosses, []);
  const stablePoint = run(rollback.state, game({attempts: 7, time: 2}), {seconds: 2});
  assert.deepEqual(run(stablePoint.state, game({attempts: 8, time: 3}), {seconds: 3}).bosses, [point(1, 1)]);
});

test('source counter absence establishes a zero baseline for the first real attempt, unknown fields do not', () => {
  const beforeFirstFight = run(null, game({records: {}}));
  assert.deepEqual(run(beforeFirstFight.state, game({attempts: 1}), {seconds: 2}).bosses, [point(1, 1)]);
  const document = game(); delete document.BossRecord[ID].Records['0_3'].AttemptCount;
  const unknown = run(null, document);
  assert.deepEqual(run(unknown.state, game({attempts: 7}), {seconds: 2}).bosses, []);
});

test('cycle and difficulty buckets retain independent observed totals and baselines', () => {
  let value = run(null, game());
  value = run(value.state, game({attempts: 7}), {seconds: 2});
  value = run(value.state, game({attempts: 2, difficulty: 2}), {scope: '0_2', seconds: 3});
  assert.deepEqual(value.bosses, []);
  value = run(value.state, game({attempts: 3, difficulty: 2}), {scope: '0_2', seconds: 4});
  assert.deepEqual(value.bosses, [point(1, 1)]);
  value = run(value.state, game({attempts: 8}), {seconds: 5});
  assert.deepEqual(value.bosses, [point(1, 1)]);
  assert.equal(value.state.scopes.length, 2);
});

test('native alias objects are not added a second time to the canonical counter', () => {
  const before = game();
  before.BossRecord.BP_Monster_MoTian_LongZhu_02 = {Records: {'0_3': {AttemptCount: 999}}};
  const first = run(null, before);
  const after = structuredClone(before); after.BossRecord[ID].Records['0_3'].AttemptCount = 7;
  assert.deepEqual(run(first.state, after, {seconds: 2}).bosses, [point(1, 1)]);
});

test('duplicate equal point tags are unambiguous; unrelated global point tags never select a point', () => {
  const first = run(null, game({tags: ['lz.龙柱.崩塌2', 'lz.龙柱.崩塌2']}));
  assert.deepEqual(run(first.state, game({attempts: 7, point: 2}), {seconds: 2}).bosses, [point(2, 1)]);
  const noPoint = run(null, game({point: null}));
  assert.deepEqual(run(noPoint.state, game({attempts: 7, point: null, globalTags: ['lz.龙柱.点位2', 'lz.龙柱.崩塌2']}), {seconds: 2}).bosses, []);
});

test('corrupt persisted state and invalid targeted save values fail visibly', () => {
  const valid = run(null, game()).state;
  const badStates = [{version: 2, activeScope: '0_3', scopes: []}, {...valid, extra: 1}, {version: 1, activeScope: '0_3', scopes: [valid.scopes[0], valid.scopes[0]]}];
  const wrongCounter = structuredClone(valid); wrongCounter.scopes[0].highWaterAttemptCount = 1; badStates.push(wrongCounter);
  const wrongPoint = structuredClone(valid); wrongPoint.scopes[0].points[0].point = 2; badStates.push(wrongPoint);
  for (const bad of badStates) assert.throws(() => run(bad, game()), /PBZ_PILLAR_STATE/);
  for (const attempts of [-1, 1.5, '7', null]) {
    const value = game({attempts});
    if (attempts === null) value.BossRecord[ID].Records['0_3'].AttemptCount = null;
    assert.throws(() => run(valid, value), /PBZ_PILLAR_STATE/);
  }
  assert.throws(() => run(valid, game({tags: [123]})), /PBZ_PILLAR_STATE/);
  assert.throws(() => observeDragonPillars(valid, game(), {scope: '', capturedAt: instant(0)}), /scope/);
  assert.throws(() => observeDragonPillars(valid, game(), {scope: '0_3', capturedAt: '2026-10-31'}), /capturedAt/);
});


function withKills(document, kills, bestTimeMs) {
  const system=document.PBZGameSystem, record=document.BossRecord[ID].Records[`${system.CycleCount}_${system.DifficultModeByte}`];
  if(kills!==undefined)record.KillCount=kills;
  if(bestTimeMs!==undefined)record.BestTimeMs=bestTimeMs;
  return document;
}
function completed(document, ...points) {
  document.EventPipeline.ComponentInfoJson=Object.fromEntries(points.map(number=>[
    `Map_${number}-BP_FlowInteractActor_DragonPillar_C_${number}`,
    {EventTag:[`lz.龙柱.点位${number}`,'lz.龙柱.龙柱试炼完成1',`lz.龙柱.崩塌结束${number}`,`lz.龙柱.龙柱结算${number}`]},
  ]));
  return document;
}
function releasedV1({attempts=37,creek=36,forest=1}={}) {
  return {version:1,activeScope:'0_3',scopes:[{scope:'0_3',startedAt:instant(0),updatedAt:instant(1),
    highWaterAttemptCount:attempts,lastAttemptCount:attempts,lastGameTimeSeconds:40000,lastPoint:null,
    points:[{point:1,attempts:creek},{point:2,attempts:forest},{point:3,attempts:0},{point:4,attempts:0},{point:5,attempts:0}]}]};
}

test('released v1 manual 36+1 totals migrate without loss and recover the sole native creek victory',()=>{
  const before=releasedV1(),original=JSON.stringify(before);
  const document=completed(withKills(game({attempts:37,tags:['lz.龙柱.触摸1','lz.龙柱.龙柱结算1'],time:40002}),1,334032),1);
  const result=run(before,document,{seconds:2,baselineOnly:true});
  assert.equal(JSON.stringify(before),original);
  assert.equal(result.state.version,3);
  assert.deepEqual(result.bosses,[{...point(1,36),kills:1,bestTimeMs:334032},point(2,1)]);
  assert.equal(result.state.scopes[0].highWaterKillCount,1);
  const restart=run(JSON.parse(JSON.stringify(result.state)),document,{seconds:4,baselineOnly:true});
  assert.deepEqual(restart.bosses,result.bosses);
});

test('a fresh baseline cannot create a historical attempt row or divide multiple native victories',()=>{
  const one=completed(withKills(game({attempts:37,point:null}),1,334032),1);
  assert.deepEqual(run(null,one,{baselineOnly:true}).bosses,[]);
  const two=completed(withKills(game({attempts:37,point:null}),2,334032),1);
  assert.deepEqual(run(releasedV1(),two,{baselineOnly:true}).bosses,[point(1,36),point(2,1)]);
  const ambiguous=completed(withKills(game({attempts:37,point:null}),1,334032),1,2);
  assert.deepEqual(run(releasedV1(),ambiguous,{baselineOnly:true}).bosses,[point(1,36),point(2,1)]);
});

test('native first victory can follow an observed attempt after combat cache has been consumed',()=>{
  let value=run(null,game({attempts:6}));
  value=run(value.state,game({attempts:7,time:40002}),{seconds:2});
  const end=withKills(game({attempts:7,point:null,time:40020}),1,50000);
  value=run(value.state,end,{seconds:20});
  assert.deepEqual(value.bosses,[{...point(1,1),kills:1,bestTimeMs:50000}]);
  assert.equal(value.state.scopes[0].lastPoint,null);
  assert.deepEqual(run(value.state,end,{seconds:22}).bosses,value.bosses);
});

test('old persistent creek completion cannot steal a forest victory, nor its unchanged global best',()=>{
  const initial=completed(withKills(game({attempts:37,tags:['lz.龙柱.龙柱结算1']}),1,334032),1);
  let value=run(releasedV1(),initial,{baselineOnly:true});
  value=run(value.state,completed(withKills(game({attempts:38,point:2,time:40010}),1,334032),1),{seconds:10});
  value=run(value.state,completed(withKills(game({attempts:38,point:2,time:40020}),2,334032),1),{seconds:20});
  assert.deepEqual(value.bosses,[{...point(1,36),kills:1,bestTimeMs:334032},{...point(2,2),kills:1}]);
});

test('only the winner receives a newly improved global time; later unreadable own bests preserve the old record',()=>{
  let value=run(releasedV1(),completed(withKills(game({attempts:37,tags:['lz.龙柱.龙柱结算1']}),1,300000),1),{baselineOnly:true});
  value=run(value.state,withKills(game({attempts:38,point:2,time:40010}),1,300000),{seconds:10});
  value=run(value.state,withKills(game({attempts:38,point:2,time:40020}),2,100000),{seconds:20});
  assert.equal(value.bosses[0].bestTimeMs,300000);assert.equal(value.bosses[1].bestTimeMs,100000);
  value=run(value.state,withKills(game({attempts:39,point:1,time:40030}),2,100000),{seconds:30});
  value=run(value.state,withKills(game({attempts:39,point:1,time:40040}),3,100000),{seconds:40});
  assert.equal(value.bosses[0].kills,2);assert.equal(value.bosses[0].bestTimeMs,300000);
  assert.equal(value.bosses[1].bestTimeMs,100000);
  const restarted=run(JSON.parse(JSON.stringify(value.state)),withKills(game({attempts:39,point:1,time:40040}),3,100000),{seconds:45,baselineOnly:true});
  assert.deepEqual(restarted.bosses,value.bosses);
});

test('same-location global best remains exact after a slower repeat win',()=>{
  let value=run(releasedV1(),completed(withKills(game({attempts:37,tags:['lz.龙柱.龙柱结算1']}),1,300000),1),{baselineOnly:true});
  value=run(value.state,withKills(game({attempts:38,point:1,time:40010}),1,300000),{seconds:10});
  value=run(value.state,withKills(game({attempts:38,point:1,time:40020}),2,300000),{seconds:20});
  assert.deepEqual(value.bosses[0],{...point(1,37),kills:2,bestTimeMs:300000});
});

test('offline, coalesced and rollback kill increments are not assigned or counted twice',()=>{
  let value=run(releasedV1(),completed(withKills(game({attempts:37,tags:['lz.龙柱.龙柱结算1']}),1,300000),1),{baselineOnly:true});
  const restarted=run(value.state,withKills(game({attempts:38,point:2,time:40100}),2,300000),{seconds:100,baselineOnly:true});
  assert.deepEqual(restarted.bosses,value.bosses);
  value=run(restarted.state,withKills(game({attempts:39,point:2,time:40110}),4,300000),{seconds:110});
  assert.deepEqual(value.bosses,[{...point(1,36),kills:1,bestTimeMs:300000},point(2,2)]);
  value=run(value.state,withKills(game({attempts:10,point:1,time:20000}),1,300000),{seconds:120});
  value=run(value.state,withKills(game({attempts:39,point:1,time:40120}),4,300000),{seconds:130});
  assert.equal(value.bosses[0].kills,1);assert.equal(value.bosses[1].kills,null);
});

test('an explicit unconfirmed settlement never falls back to a remembered different fight',()=>{
  let value=run(null,game({attempts:6}));
  value=run(value.state,game({attempts:7,time:40002}),{seconds:2});
  value=run(value.state,withKills(game({attempts:7,tags:['lz.龙柱.龙柱结算2'],time:40020}),1,50000),{seconds:20});
  assert.deepEqual(value.bosses,[point(1,1)]);
});

test('plain progress labels cannot bootstrap a native victory without matching source completion',()=>{
  const document=withKills(game({attempts:37,tags:['lz.龙柱.龙柱结算1'],globalTags:['lz.龙柱.龙柱试炼完成1','lz.龙柱.战斗胜利1']}),1,334032);
  document.Narrative={NarrativeSavedQuests:[{QuestCompletion:'EQuestCompletion::QC_Succeded'}]};
  assert.deepEqual(run(releasedV1(),document,{baselineOnly:true}).bosses,[point(1,36),point(2,1)]);
});


test('an unattributed victory consumes pending fight context before the next kill',()=>{
  let value=run(releasedV1(),game({attempts:37,point:1}),{baselineOnly:true});
  value=run(value.state,withKills(game({attempts:37,tags:['lz.龙柱.崩塌1','lz.龙柱.崩塌2'],time:40020}),1,50000),{seconds:20});
  assert.equal(value.state.scopes[0].lastPoint,null);
  value=run(value.state,withKills(game({attempts:37,point:null,time:40030}),2,50000),{seconds:30});
  assert.deepEqual(value.bosses,[point(1,36),point(2,1)]);
});


test('v1 restoration requires the active scope and matching current settlement, not an old source tag',()=>{
  const conflict=completed(withKills(game({attempts:37,tags:['lz.龙柱.龙柱结算2']}),1,334032),1);
  assert.deepEqual(run(releasedV1(),conflict,{baselineOnly:true}).bosses,[point(1,36),point(2,1)]);
  const noSettlement=completed(withKills(game({attempts:37,point:null}),1,334032),1);
  assert.deepEqual(run(releasedV1(),noSettlement,{baselineOnly:true}).bosses,[point(1,36),point(2,1)]);
  const otherActive=releasedV1();otherActive.activeScope='0_2';otherActive.scopes.push({...structuredClone(otherActive.scopes[0]),scope:'0_2'});
  const victory=completed(withKills(game({attempts:37,tags:['lz.龙柱.龙柱结算1']}),1,334032),1);
  assert.deepEqual(run(otherActive,victory,{baselineOnly:true}).bosses,[point(1,36),point(2,1)]);
});

test('v2 restarts do not restore an offline victory from a persistent completion',()=>{
  const baseline=run(releasedV1(),game({attempts:37,point:1}),{baselineOnly:true});
  const offline=completed(withKills(game({attempts:37,tags:['lz.龙柱.龙柱结算1']}),1,334032),1);
  assert.deepEqual(run(baseline.state,offline,{seconds:10,baselineOnly:true}).bosses,[point(1,36),point(2,1)]);
});


function settled(document, number, ...previousPoints) {
  document.EventPipeline.FlowTags=[`lz.龙柱.触摸${number}`,`lz.龙柱.龙柱结算${number}`];
  return completed(document, ...new Set([...previousPoints, number]));
}

test('all five locations count an atomic first victory without any saved combat snapshot',()=>{
  for(let number=1;number<=5;number++) {
    const first=run(null,withKills(game({attempts:0,point:null}),0));
    const final=settled(withKills(game({attempts:1,point:null,time:40010}),1,250000),number);
    const result=run(first.state,final,{seconds:10});
    assert.deepEqual(result.bosses,[{...point(number,1),kills:1,bestTimeMs:250000}]);
    assert.equal(result.state.version,3);
    assert.deepEqual(run(result.state,final,{seconds:12}).bosses,result.bosses);
  }
});

test('a native victory survives a mid-fight baseline and unknown attempts stay unknown after more fights',()=>{
  for(let number=1;number<=5;number++) {
    let value=run(null,game({attempts:10,point:number}));
    const victory=settled(withKills(game({attempts:10,point:null,time:40020}),1,123000),number);
    value=run(value.state,victory,{seconds:20});
    assert.deepEqual(value.bosses,[{...point(number,null),kills:1,bestTimeMs:123000}]);
    value=run(value.state,withKills(game({attempts:11,point:number,time:40030}),1,123000),{seconds:30});
    assert.equal(value.bosses[0].attempts,null);
    value=run(value.state,settled(withKills(game({attempts:11,point:null,time:40040}),2,123000),number),{seconds:40});
    assert.deepEqual(value.bosses,[{...point(number,null),kills:2,bestTimeMs:123000}]);
    const restart=run(JSON.parse(JSON.stringify(value.state)),victory,{seconds:45,baselineOnly:true});
    assert.equal(restart.bosses[0].attempts,null);
  }
});

test('one confirmed win after coalesced attempts is retained without guessing the attempt total',()=>{
  const first=run(null,withKills(game({attempts:0,point:null}),0));
  const last=settled(withKills(game({attempts:3,point:null,time:40010}),1,123000),2);
  assert.deepEqual(run(first.state,last,{seconds:10}).bosses,[{...point(2,null),kills:1,bestTimeMs:123000}]);
});

test('an existing point total also becomes unknown if its winning attempt happened while the helper was closed',()=>{
  const initial=settled(withKills(game({attempts:37,point:null}),1,334032),1);
  let value=run(releasedV1(),initial,{baselineOnly:true});
  value=run(value.state,withKills(game({attempts:38,point:2,time:40010}),1,334032),{seconds:10,baselineOnly:true});
  value=run(value.state,settled(withKills(game({attempts:38,point:null,time:40020}),2,300000),2,1),{seconds:20});
  assert.deepEqual(value.bosses,[{...point(1,36),kills:1,bestTimeMs:334032},{...point(2,null),kills:1,bestTimeMs:300000}]);
});

test('released v2 totals and known victory migrate to v3 without re-importing any counters',()=>{
  const source=settled(withKills(game({attempts:37,point:null}),1,334032),1);
  const observed=run(releasedV1(),source,{baselineOnly:true});
  const version2={...structuredClone(observed.state),version:2};
  for(const bucket of version2.scopes)delete bucket.lastCombatPoint;
  const migrated=run(version2,source,{seconds:2,baselineOnly:true});
  assert.equal(migrated.state.version,3);
  assert.deepEqual(migrated.bosses,[{...point(1,36),kills:1,bestTimeMs:334032},point(2,1)]);
  assert.deepEqual(run(migrated.state,source,{seconds:3}).bosses,migrated.bosses);
});


test('restarting an already observed unchanged v3 fight preserves its exact attempt count',()=>{
  let value=run(null,game({attempts:6}));
  const fight=game({attempts:7,point:1,time:40002});
  value=run(value.state,fight,{seconds:2});
  assert.equal(value.state.scopes[0].lastPoint,1);
  value=run(JSON.parse(JSON.stringify(value.state)),fight,{seconds:3,baselineOnly:true});
  assert.equal(value.state.scopes[0].lastPoint,1);
  value=run(value.state,settled(withKills(game({attempts:7,point:null,time:40020}),1,50000),1),{seconds:20});
  assert.deepEqual(value.bosses,[{...point(1,1),kills:1,bestTimeMs:50000}]);
});

test('restart never preserves an old pending fight across offline increments, point changes or v2 migration',()=>{
  let value=run(null,game({attempts:6}));
  value=run(value.state,game({attempts:7,point:1,time:40002}),{seconds:2});
  const version2={...structuredClone(value.state),version:2};
  for(const bucket of version2.scopes)delete bucket.lastCombatPoint;
  for(const [saved,fight]of [
    [value.state,game({attempts:8,point:1,time:40010})],
    [value.state,game({attempts:7,point:2,time:40010})],
    [version2,game({attempts:7,point:1,time:40010})],
  ])assert.equal(run(saved,fight,{seconds:10,baselineOnly:true}).state.scopes[0].lastPoint,null);
});


test('a coalesced victory and different-point attempt cannot assign the victory to either point',()=>{
  for(let oldPoint=1;oldPoint<=5;oldPoint++)for(let nextPoint=1;nextPoint<=5;nextPoint++) {
    if(oldPoint===nextPoint)continue;
    for(const settlement of [false,true]) {
      let value=run(null,withKills(game({attempts:0,point:null}),0));
      value=run(value.state,withKills(game({attempts:1,point:oldPoint,time:40002}),0),{seconds:2});
      let combined=withKills(game({attempts:2,point:nextPoint,time:40010}),1,90000);
      if(settlement)combined=settled(combined,nextPoint);
      value=run(value.state,combined,{seconds:10});
      const expected=[point(oldPoint,1),point(nextPoint,1)].sort((a,b)=>a.id.localeCompare(b.id));
      assert.deepEqual(value.bosses,expected);
      assert.equal(value.state.scopes[0].lastPoint,null);
      assert.deepEqual(run(value.state,combined,{seconds:12}).bosses,expected);
      const noContext=withKills(game({attempts:2,point:null,time:40020}),2,80000);
      assert.deepEqual(run(value.state,noContext,{seconds:20}).bosses,expected);
    }
  }
});

test('a coalesced victory and another attempt at the same point retain a definite location',()=>{
  let value=run(null,withKills(game({attempts:0,point:null}),0));
  value=run(value.state,withKills(game({attempts:1,point:2,time:40002}),0),{seconds:2});
  value=run(value.state,withKills(game({attempts:2,point:2,time:40010}),1,90000),{seconds:10});
  assert.deepEqual(value.bosses,[{...point(2,2),kills:1,bestTimeMs:90000}]);
});


test('a startup baseline cannot assign a coalesced victory to a new combat point',()=>{
  for(const nextPoint of [1,2,5]) {
    const first=run(null,withKills(game({attempts:10,point:1}),0));
    assert.equal(first.state.scopes[0].lastPoint,null);
    const last=withKills(game({attempts:11,point:nextPoint,time:40010}),1,90000);
    const value=run(first.state,last,{seconds:10});
    assert.deepEqual(value.bosses,[point(nextPoint,1)]);
    assert.equal(value.state.scopes[0].lastPoint,null);
  }
});

test('multiple new attempts cannot locate a combat-only victory even with the same old pending point',()=>{
  let value=run(null,withKills(game({attempts:0,point:null}),0));
  value=run(value.state,withKills(game({attempts:1,point:1,time:40002}),0),{seconds:2});
  value=run(value.state,withKills(game({attempts:4,point:1,time:40010}),1,90000),{seconds:10});
  assert.deepEqual(value.bosses,[point(1,1)]);
  assert.equal(value.state.scopes[0].lastPoint,null);
});

test('a pre-engagement combat tag at another point cannot receive a previous fight victory',()=>{
  for(const knownPending of [false,true]) {
    let value=run(null,withKills(game({attempts:10,point:1}),0));
    if(knownPending)value=run(value.state,withKills(game({attempts:11,point:1,time:40002}),0),{seconds:2});
    const attempts=knownPending?11:10;
    const last=withKills(game({attempts,point:2,time:40010}),1,90000);
    value=run(value.state,last,{seconds:10});
    assert.deepEqual(value.bosses,knownPending?[point(1,1)]:[]);
    assert.equal(value.state.scopes[0].lastPoint,null);
  }
});

test('an unchanged mid-fight baseline point can receive a combat-only victory with unknown attempts',()=>{
  let value=run(null,withKills(game({attempts:10,point:2}),0));
  assert.equal(value.state.scopes[0].lastCombatPoint,2);
  value=run(value.state,withKills(game({attempts:10,point:2,time:40010}),1,90000),{seconds:10});
  assert.deepEqual(value.bosses,[{...point(2,null),kills:1,bestTimeMs:90000}]);
});


test('an unattributed new global best preserves every previously confirmed point record across restart',()=>{
  let value=run(null,withKills(game({attempts:0,point:null}),0));
  value=run(value.state,settled(withKills(game({attempts:1,point:null,time:40010}),1,300000),1),{seconds:10});
  value=run(value.state,settled(withKills(game({attempts:2,point:null,time:40020}),2,100000),2,1),{seconds:20});
  const recorded=structuredClone(value.bosses);
  const unclear=withKills(game({attempts:3,tags:['lz.龙柱.崩塌1','lz.龙柱.崩塌2'],time:40030}),3,50000);
  value=run(value.state,unclear,{seconds:30});
  assert.deepEqual(value.bosses,recorded);
  value=run(JSON.parse(JSON.stringify(value.state)),unclear,{seconds:35,baselineOnly:true});
  assert.deepEqual(value.bosses,recorded);
});

test('a confirmed faster result updates only its own point and a rollback cannot regress its saved best',()=>{
  let value=run(null,withKills(game({attempts:0,point:null}),0));
  value=run(value.state,settled(withKills(game({attempts:1,point:null,time:40010}),1,90000),1),{seconds:10});
  value=run(value.state,withKills(game({attempts:0,point:null,time:100}),0),{seconds:20});
  assert.equal(value.bosses[0].bestTimeMs,90000);
  value=run(value.state,settled(withKills(game({attempts:1,point:null,time:40010}),1,200000),1),{seconds:30});
  value=run(value.state,settled(withKills(game({attempts:2,point:null,time:40020}),2,150000),1),{seconds:40});
  assert.equal(value.bosses[0].kills,2);
  assert.equal(value.bosses[0].bestTimeMs,90000);
  value=run(value.state,settled(withKills(game({attempts:3,point:null,time:40030}),3,80000),1),{seconds:50});
  assert.equal(value.bosses[0].bestTimeMs,80000);
  value=run(value.state,settled(withKills(game({attempts:4,point:null,time:40040}),4,80000),2,1),{seconds:55});
  assert.equal(value.bosses[0].bestTimeMs,80000);
  assert.equal(value.bosses[1].bestTimeMs,null);
});


function missedForestState(){
  let value=run(releasedV1(),settled(withKills(game({attempts:37,point:null}),1,334032),1),{baselineOnly:true});
  const bucket=value.state.scopes[0];
  Object.assign(bucket,{highWaterAttemptCount:51,lastAttemptCount:51,highWaterKillCount:2,lastKillCount:2,lastBestTimeMs:245459,lastGameTimeSeconds:60106,lastPoint:null,lastCombatPoint:null});
  bucket.points[1].attempts=12;
  return value.state;
}

test('released v3 missed forest first victory is recovered from uniquely matching native totals and completed source',()=>{
  const state=missedForestState(),before=JSON.stringify(state);
  const current=settled(withKills(game({attempts:51,point:null,time:60106}),2,245459),2,1);
  let value=run(state,current,{seconds:50,baselineOnly:true});
  assert.equal(JSON.stringify(state),before);
  assert.deepEqual(value.bosses,[{...point(1,36),kills:1,bestTimeMs:334032},{...point(2,12),kills:1,bestTimeMs:245459}]);
  value=run(value.state,current,{seconds:51});
  assert.deepEqual(run(JSON.parse(JSON.stringify(value.state)),current,{seconds:52,baselineOnly:true}).bosses,value.bosses);
});

test('late first-location completion is reconciled at all five points after its native counter was already consumed',()=>{
  for(let target=1;target<=5;target++){
    const anchor=target===1?2:1;
    let value=run(null,withKills(game({attempts:0,point:null}),0));
    value=run(value.state,settled(withKills(game({attempts:1,point:null,time:40010}),1,300000),anchor),{seconds:10});
    value=run(value.state,withKills(game({attempts:2,point:target,time:40020}),1,300000),{seconds:20});
    // Native kill reaches disk before the matching actor's completion tags.
    const partial=completed(withKills(game({attempts:2,tags:[`lz.龙柱.龙柱结算${target}`],time:40030}),2,200000),anchor);
    value=run(value.state,partial,{seconds:30});
    assert.equal(value.bosses.find(b=>b.id===point(target,1).id).kills,null);
    const final=settled(withKills(game({attempts:2,point:null,time:40031}),2,200000),target,anchor);
    value=run(value.state,final,{seconds:31});
    assert.deepEqual(value.bosses.find(b=>b.id===point(target,1).id),{...point(target,1),kills:1,bestTimeMs:200000});
    assert.deepEqual(run(value.state,final,{seconds:32}).bosses,value.bosses);
  }
});

test('first-victory recovery never divides multiple missing wins, uses global tags alone, or trusts conflicting context',()=>{
  for(const variant of ['extraKill','extraCompleted','wrongSettlement','combatConflict','noSource','otherDifficulty','otherCycle']){
    const state=missedForestState();
    let current=settled(withKills(game({attempts:51,point:null,time:60106}),2,245459),2,1);
    if(variant==='otherDifficulty')current.BossRecord[ID].Records['0_2']={AttemptCount:1,KillCount:1,BestTimeMs:245459};
    if(variant==='otherCycle')current.BossRecord[ID].Records['1_3']={AttemptCount:1,KillCount:1,BestTimeMs:245459};
    if(variant==='extraKill')current.BossRecord[ID].Records['0_3'].KillCount=3;
    if(variant==='extraCompleted')current=settled(current,2,1,3);
    if(variant==='wrongSettlement')current.EventPipeline.FlowTags=['lz.龙柱.龙柱结算1'];
    if(variant==='combatConflict')current.EventPipeline.FlowTags.push('lz.龙柱.崩塌3');
    if(variant==='noSource')delete current.EventPipeline.ComponentInfoJson['Map_2-BP_FlowInteractActor_DragonPillar_C_2'];
    const value=run(state,current,{seconds:50,baselineOnly:true});
    assert.equal(value.state.scopes[0].points[1].kills,null,variant);
  }
});

test('recovering a definite first win does not copy another point global time or guess missing timing',()=>{
  for(const best of [334032,400000]){
    const state=missedForestState();state.scopes[0].lastBestTimeMs=best;
    const current=settled(withKills(game({attempts:51,point:null,time:60106}),2,best),2,1);
    const value=run(state,current,{seconds:50,baselineOnly:true});
    assert.equal(value.bosses[1].kills,1);assert.equal(value.bosses[1].bestTimeMs,null);
  }
  const state=missedForestState();state.scopes[0].points[0].bestTimeMs=null;
  const current=settled(withKills(game({attempts:51,point:null,time:60106}),2,245459),2,1);
  const value=run(state,current,{seconds:50,baselineOnly:true});
  assert.equal(value.bosses[1].kills,1);assert.equal(value.bosses[1].bestTimeMs,null);
});


test('late third-region victory survives reset old actor tags and a missed attempt snapshot',()=>{
  const state=missedForestState(),bucket=state.scopes[0];
  Object.assign(bucket,{highWaterAttemptCount:52,lastAttemptCount:52,highWaterKillCount:3,lastKillCount:3,lastBestTimeMs:181086,lastGameTimeSeconds:158464});
  bucket.points[1]={point:2,attempts:12,kills:1,bestTimeMs:245459};
  const current=settled(withKills(game({attempts:52,point:null,time:158598}),3,181086),4,2);
  current.EventPipeline.ComponentInfoJson['Map_1-BP_FlowInteractActor_DragonPillar_C_1']={EventTag:['lz.龙柱.难度开关']};
  current.EventPipeline.ComponentInfoJson['Map_4-BP_FlowInteractActor_DragonPillar_C_4'].EventTag=['lz.龙柱.点位4','lz.龙柱.龙柱试炼开启3','lz.龙柱.崩塌结束4','lz.龙柱.龙柱试炼完成3','lz.龙柱.龙柱结算4'];
  const before=JSON.stringify({state,current}),value=run(state,current,{seconds:50,baselineOnly:true});
  assert.equal(JSON.stringify({state,current}),before);
  assert.deepEqual(value.bosses,[{...point(1,36),kills:1,bestTimeMs:334032},{...point(2,12),kills:1,bestTimeMs:245459},{...point(4,null),kills:1,bestTimeMs:181086}]);
  assert.deepEqual(run(JSON.parse(JSON.stringify(value.state)),current,{seconds:51,baselineOnly:true}).bosses,value.bosses);
});

test('a uniquely proven regional win needs neither a retained anchor actor nor invented attempts',()=>{
  const state=missedForestState();state.scopes[0].points[1].attempts=0;
  const current=settled(withKills(game({attempts:51,point:null,time:60106}),2,245459),2);
  assert.deepEqual(run(state,current,{seconds:50,baselineOnly:true}).bosses,[{...point(1,36),kills:1,bestTimeMs:334032},{...point(2,null),kills:1,bestTimeMs:245459}]);
});
