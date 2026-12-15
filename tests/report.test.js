import test from 'node:test';
import assert from 'node:assert/strict';
import {demoReport,validateReport,parseReport,encodeStorage,decodeStorage,storageSize,META_KEY,bytes,formatTime,reportProgresses} from '../dist/report.js';

test('固定传输模型与云存储编码可往返，null 不被当作零',()=>{
  const report=demoReport();report.bosses[0].attempts=null;report.bosses[0].bestTimeMs=null;report.totalDeaths=null;
  assert.deepEqual(decodeStorage(encodeStorage(report)),report);
  assert.equal(decodeStorage(encodeStorage(report)).bosses[0].attempts,null);
});
test('75 项精简 Boss 报告符合当前 Toy KV 限制',()=>{
  const report=demoReport(75),items=encodeStorage(report),size=storageSize(items);
  assert.equal(size.keys,76);assert.ok(size.maxValueBytes<=1024);
  assert.deepEqual(decodeStorage(items),report);
});
test('每值按 UTF-8 字节检查，中文超限会被拒绝而非截断',()=>{
  const report=demoReport();report.bosses[0].name='猫'.repeat(400);
  assert.equal(bytes(report.bosses[0].name),1200);
  assert.throws(()=>encodeStorage(report),/1024 字节/);
});
test('元数据预留一项，不承诺超过128项仍能保存',()=>{
  assert.equal(storageSize(encodeStorage(demoReport(127))).keys,128);
  assert.throws(()=>encodeStorage(demoReport(128)),/127/);
});
test('错误单位、负数和缺失必要字段不能进入公共入口',()=>{
  for(const value of [-1,1.5,Number.MAX_SAFE_INTEGER+1,undefined]){
    const report=demoReport();report.bosses[0].bestTimeMs=value;
    assert.throws(()=>parseReport(JSON.stringify(report)),/bestTimeMs/);
  }
  const report=demoReport();report.capturedAt='2026-10-30T08:00:00';
  assert.throws(()=>validateReport(report),/时区/);
});
test('attempts 与死亡分开，不从击杀次数推导总死亡',()=>{
  const report=demoReport();report.bosses[0].attempts=10;report.bosses[0].kills=3;report.totalDeaths=73;
  const result=decodeStorage(encodeStorage(report));
  assert.equal(result.totalDeaths,73);assert.equal(result.bosses[0].attempts,10);assert.equal(result.bosses[0].kills,3);
});
test('空云存档、残缺报告和重复 Boss ID 均有明确错误',()=>{
  assert.throws(()=>decodeStorage({}),/没有探针报告/);
  const items=encodeStorage(demoReport());delete items.steam_probe_v1_b002;
  assert.throws(()=>decodeStorage(items),/不完整/);
  const report=demoReport();report.bosses[1].id=report.bosses[0].id;
  assert.throws(()=>validateReport(report),/重复/);
  assert.ok(META_KEY.startsWith('steam_probe_v1_'));
});
test('未知版本、其他游戏和任意数据来源不静默兼容',()=>{
  for(const [key,value] of [['schemaVersion',5],['gameId','0'],['source','steam-verified']]){
    const report=demoReport();report[key]=value;assert.throws(()=>validateReport(report));
  }
  const withIdentity=demoReport();withIdentity.nickname='导入文件不能指定B站身份';
  assert.throws(()=>validateReport(withIdentity),/协议外字段/);
});
test('缩短报告后不读旧的多余 Boss key；时间仅按毫秒展示',()=>{
  const old=encodeStorage(demoReport(75)),short=encodeStorage(demoReport(6));
  assert.equal(decodeStorage({...old,...short}).bosses.length,6);
  assert.equal(formatTime(127000),'2:07');assert.equal(formatTime(null),'未知');
});

const equipment=()=>({
  mainWeapons:[{id:'GuiTouBlade',level:5},{id:'IronBlade',level:5}],
  shadowWeapons:[{id:'BrutalAxe',level:4},{id:'ShachiHook',level:null}],
  medicines:[{id:'NingFengDan',level:0},{id:'Hulu',level:0}],
  accessories:[{id:'AC_Loot',level:0},{id:'AC_ActHit',level:0},{id:'AC_Attack',level:0},...Array.from({length:3},()=>({id:null,level:null}))],
});
test('真实已发布 v1 报告和云档原样读取，不伪造 v2 的成就或装备',()=>{
  const old=demoReport();old.schemaVersion=1;delete old.localAchievementCount;delete old.equipment;
  const oldItems=encodeStorage(old);
  assert.deepEqual(parseReport(JSON.stringify(old)),old);
  assert.deepEqual(decodeStorage(oldItems),old);
  assert.equal(Object.hasOwn(decodeStorage(oldItems),'equipment'),false);
  const fresh=demoReport();fresh.localAchievementCount=8;fresh.equipment=equipment();
  assert.deepEqual(decodeStorage({...oldItems,...encodeStorage(fresh)}),fresh);
  assert.deepEqual(decodeStorage({...encodeStorage(fresh),...oldItems}),old);
  assert.throws(()=>validateReport({...old,equipment:null}),/协议外字段/);
});
test('v2 成就和实际装备完整往返，等级 0、未知等级与空槽不混淆',()=>{
  const report=demoReport(127);report.localAchievementCount=8;report.equipment=equipment();
  const items=encodeStorage(parseReport(JSON.stringify(report)));
  assert.deepEqual(decodeStorage(items),report);
  assert.equal(storageSize(items).keys,128);assert.ok(bytes(items[META_KEY])<=1024);
  assert.equal(decodeStorage(items).equipment.medicines[0].level,0);
  assert.equal(decodeStorage(items).equipment.shadowWeapons[1].level,null);
  assert.deepEqual(decodeStorage(items).equipment.accessories[5],{id:null,level:null});
  report.equipment={mainWeapons:null,shadowWeapons:[],medicines:[null,{id:null,level:null}],accessories:null};
  report.localAchievementCount=0;
  assert.deepEqual(decodeStorage(encodeStorage(report)),report);
});
test('v2 必填可空字段、固定装备栏形状和最终 meta 容量均严格检查',()=>{
  for(const key of ['localAchievementCount','equipment']){
    const report=demoReport();delete report[key];assert.throws(()=>parseReport(JSON.stringify(report)),new RegExp(key));
  }
  for(const value of [-1,1.5,'8'])assert.throws(()=>validateReport({...demoReport(),localAchievementCount:value}),/localAchievementCount/);
  for(const change of [
    {mainWeapons:[{id:null,level:0}]},
    {shadowWeapons:[{id:'None',level:null}]},
    {medicines:[]},
    {accessories:Array.from({length:7},()=>({id:null,level:null}))},
    {mainWeapons:[{id:'IronBlade',level:-1}]},
    {mainWeapons:[{id:'IronBlade',level:5,owner:'private'}]},
  ])assert.throws(()=>validateReport({...demoReport(),equipment:{...equipment(),...change}}),/equipment/);
  const huge=demoReport();huge.equipment=equipment();huge.equipment.mainWeapons[0].id='猫'.repeat(300);
  assert.throws(()=>encodeStorage(huge),/1024 字节/);
});


function multiProgressReport() {
  const old={...demoReport(2),source:'local-save',schemaVersion:3,cycle:'第 1 周目',equipment:equipment()};
  old.bosses=old.bosses.map((boss,i)=>({...boss,victories:i?[]:[{kill:1,attempts:boss.attempts,bestTimeMs:boss.bestTimeMs,capturedAt:old.capturedAt,equipment:equipment()}]}));
  const current={...demoReport(1),source:'local-save',schemaVersion:4,slot:'NightmareRun0',cycle:'第 2 周目',difficulty:'难度代码 4',progressId:'nightmare-run-a-1_4',history:[{id:'0_3',report:old}]};
  current.bosses=current.bosses.map(boss=>({...boss,attempts:1,kills:1,victories:[]}));
  return current;
}

test('v4 keeps current and old cycles separate through parsing, UTF-8 cloud chunks and progress selection',()=>{
  const report=multiProgressReport(),before=structuredClone(report),items=encodeStorage(report),restored=decodeStorage(items);
  assert.deepEqual(restored,before);assert.deepEqual(report,before);
  assert.equal(JSON.parse(items[META_KEY]).schemaVersion,4);
  assert.ok(storageSize(items).keys<=128);assert.ok(storageSize(items).maxValueBytes<=1024);
  const entries=reportProgresses(restored);
  assert.deepEqual(entries.map(entry=>entry.id),['nightmare-run-a-1_4','0_3']);
  assert.equal(entries[0].report.schemaVersion,3);assert.equal(entries[0].report.cycle,'第 2 周目');
  assert.equal(entries[0].report.bosses[0].attempts,1);assert.deepEqual(entries[0].report.bosses[0].victories,[]);
  assert.equal(entries[1].report.cycle,'第 1 周目');assert.equal(entries[1].report.bosses[0].attempts,37);
  assert.deepEqual(entries[1].report.bosses[0].victories,before.history[0].report.bosses[0].victories);
  assert.equal(Object.hasOwn(entries[0].report,'progressId'),false);assert.equal(Object.hasOwn(entries[0].report,'history'),false);
  assert.deepEqual(reportProgresses(demoReport()),[{id:'current',report:demoReport()}]);
});

test('v4 rejects duplicate progress identity, nested bundles, mixed sources and unvalidated history fields',()=>{
  for(const change of [
    report=>{report.progressId='';},
    report=>{report.history=[];},
    report=>{report.history[0].id=report.progressId;},
    report=>{report.history.push(structuredClone(report.history[0]));},
    report=>{report.history[0].report=multiProgressReport();},
    report=>{report.history[0].report.source='demo';},
    report=>{report.history[0].report.bosses[0].kills=0;},
    report=>{report.history[0].steamId='private';},
    report=>{delete report.bosses[0].victories;},
  ]){const report=multiProgressReport();change(report);assert.throws(()=>validateReport(report));}
});

test('v4 reuses the bounded namespace, rejects oversized history without truncation and ignores stale chunks',()=>{
  const report=multiProgressReport();
  report.history[0].report.bosses[0].name='玉琮'.repeat(400);
  const items=encodeStorage(report);assert.deepEqual(decodeStorage(items),report);assert.ok(storageSize(items).maxValueBytes<=1024);
  const legacy=demoReport(1);assert.deepEqual(decodeStorage({...items,...encodeStorage(legacy)}),legacy);
  const incomplete={...items};delete incomplete.steam_probe_v1_b001;assert.throws(()=>decodeStorage(incomplete),/不完整/);
  const wrongVersion={...items,[META_KEY]:JSON.stringify({...JSON.parse(items[META_KEY]),schemaVersion:3})};assert.throws(()=>decodeStorage(wrongVersion),/版本不一致/);
  report.history[0].report.bosses[0].name='玉'.repeat(50000);
  assert.throws(()=>encodeStorage(report),/VICTORY_STORAGE_FULL/);assert.equal(report.history[0].report.bosses[0].name.length,50000);
});
