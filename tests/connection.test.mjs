import test from 'node:test';
import assert from 'node:assert/strict';
import {createConnection,realReport,reportSignature} from '../dist/connection.js';
import {encodeStorage,decodeStorage,STORAGE_PREFIX} from '../dist/report.js';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
function report(overrides={}) {
  return {schemaVersion:1,gameId:'4115450',source:'local-save',capturedAt:'2026-10-30T12:00:00Z',slot:'AutoSave0',cycle:'第 1 周目',difficulty:'难度代码 3',gameVersion:'Steam build 26266538',totalDeaths:73,playTimeSeconds:19225,
    bosses:[{id:'boss_a',name:null,attempts:37,kills:1,bestTimeMs:127876}],...overrides};
}
function fixture({cloud={},write=async()=>{},remove=async()=>{},profile=async()=>({nickname:'测试昵称',avatar:'https://i0.hdslb.com/test.png',toyOpenId:'NEVER_EXPORT_THIS_ID'}),supported}={}) {
  const writes=[],removes=[],events=[],views=[];let reads=0,profiles=0;
  const sdk={isSupport:async name=>supported?supported.includes(name):true,
    getCloudStorage:async()=>{reads++;return typeof cloud==='function'?cloud():cloud;},
    getUserProfile:()=>{profiles++;return profile();},
    setCloudStorage:async items=>{writes.push(structuredClone(items));await write(items);},
    removeCloudStorage:async keys=>{removes.push([...keys]);await remove(keys);},
    saveImageToAlbum:async()=>{},sharePicture:async()=>{}};
  const controller=createConnection({onChange:value=>views.push(value),onHostMessage:value=>events.push(value)});
  return {controller,sdk,writes,removes,events,views,get reads(){return reads;},get profiles(){return profiles;}};
}

test('real-report boundary rejects demos and identity fields; game-time-only saves do not change combat signature',()=>{
  assert.throws(()=>realReport(report({source:'demo'})),/REAL_REPORT_REQUIRED/);
  assert.throws(()=>realReport({...report(),nickname:'injected'}),/协议外字段/);
  assert.equal(reportSignature(report()),reportSignature(report({capturedAt:'2026-10-30T13:00:00Z',playTimeSeconds:20000})));
  assert.notEqual(reportSignature(report()),reportSignature(report({totalDeaths:74})));
  const input=report(),copy=realReport(input);input.bosses[0].attempts=999;assert.equal(copy.bosses[0].attempts,37);
});

test('v2 achievement and equipment changes affect the synchronization signature and actual writes',async()=>{
  const equipment={mainWeapons:[{id:'IronBlade',level:5}],shadowWeapons:[],medicines:[{id:null,level:null},{id:'Hulu',level:0}],accessories:[]};
  const initial=report({schemaVersion:2,localAchievementCount:8,equipment});
  assert.equal(reportSignature(initial),reportSignature({...initial,capturedAt:'2026-10-30T13:00:00Z',playTimeSeconds:20000}));
  assert.notEqual(reportSignature(initial),reportSignature({...initial,localAchievementCount:9}));
  const upgraded=structuredClone(initial);upgraded.equipment.mainWeapons[0].level=6;
  assert.notEqual(reportSignature(initial),reportSignature(upgraded));
  const changedSlot=structuredClone(initial);changedSlot.equipment.medicines[0]={id:'NingFengDan',level:0};
  assert.notEqual(reportSignature(initial),reportSignature(changedSlot));
  const f=fixture();await f.controller.attachSdk(f.sdk);f.controller.receiveReport(initial);await f.controller.link();
  f.controller.receiveReport(upgraded);await tick();assert.equal(f.writes.length,2);
  assert.equal(decodeStorage(f.writes[1]).equipment.mainWeapons[0].level,6);
  f.controller.receiveReport({...upgraded,localAchievementCount:9});await tick();assert.equal(f.writes.length,3);
  assert.equal(decodeStorage(f.writes[2]).localAchievementCount,9);
});

test('initial cloud read happens once; consent gates writes and platform identity is whitelisted',async()=>{
  const f=fixture();await f.controller.attachSdk(f.sdk);
  assert.equal(f.reads,1);assert.equal(f.controller.getState().profile,null);
  f.controller.receiveReport(report());await tick();assert.equal(f.writes.length,0);
  await f.controller.link();assert.equal(f.writes.length,1);assert.equal(f.controller.getState().syncState,'synced');
  assert.equal(f.controller.getState().profile.nickname,'测试昵称');
  assert.ok(!JSON.stringify(f.controller.getState()).includes('NEVER_EXPORT_THIS_ID'));
  assert.ok(!JSON.stringify(f.events).includes('NEVER_EXPORT_THIS_ID'));
  assert.equal(f.reads,1);
  f.controller.receiveReport(report({capturedAt:'2026-10-30T13:00:00Z',playTimeSeconds:20000}));await tick();
  assert.equal(f.writes.length,1);assert.equal(f.controller.getState().report.playTimeSeconds,20000);
  f.controller.receiveReport(report({totalDeaths:74}));await tick();assert.equal(f.writes.length,2);
  await f.controller.retry();assert.equal(f.writes.length,3);
});

test('an existing identical cloud report is not rewritten solely on account link',async()=>{
  const f=fixture({cloud:encodeStorage(report())});await f.controller.attachSdk(f.sdk);
  assert.equal(f.controller.getState().reportOrigin,'cloud');
  await f.controller.link();assert.equal(f.writes.length,0);
  assert.equal(f.controller.getState().syncedAt,report().capturedAt);
  assert.equal(f.controller.getState().syncState,'synced');
});

test('writes remain serialized and the latest pending combat result is saved after the active write',async()=>{
  let release;const blocked=new Promise(resolve=>{release=resolve;});let calls=0;
  const f=fixture({write:async()=>{if(++calls===1)await blocked;}});
  await f.controller.attachSdk(f.sdk);f.controller.receiveReport(report());
  const link=f.controller.link();await tick();assert.equal(f.writes.length,1);
  f.controller.receiveReport(report({totalDeaths:74}));
  f.controller.receiveReport(report({totalDeaths:75}));await tick();assert.equal(f.writes.length,1);
  release();await link;await tick();assert.equal(f.writes.length,2);
  assert.ok(Object.values(f.writes[1]).some(value=>value.includes('"totalDeaths":75')));
  assert.equal(f.controller.getState().syncState,'synced');
});

test('307044 stops automatic retries across new reports until an explicit user retry',async()=>{
  let fail=true;
  const f=fixture({write:async()=>{if(fail)throw {code:307044,message:'limited'};}});
  await f.controller.attachSdk(f.sdk);f.controller.receiveReport(report());await f.controller.link();
  assert.equal(f.writes.length,1);assert.equal(f.controller.getState().code,307044);
  assert.ok(f.events.some(event=>event.type==='steam-toy-sync'&&event.code==='307044'));
  f.controller.receiveReport(report({totalDeaths:74}));await tick();assert.equal(f.writes.length,1);
  fail=false;await f.controller.retry();assert.equal(f.writes.length,2);assert.equal(f.controller.getState().syncState,'synced');
});

test('account reset clears identity, consent and old reports; stale async responses cannot restore them',async()=>{
  let releaseProfile;const pending=new Promise(resolve=>{releaseProfile=resolve;});
  const f=fixture({profile:()=>pending});await f.controller.attachSdk(f.sdk);f.controller.receiveReport(report());
  const linking=f.controller.link();f.controller.resetAccount();
  releaseProfile({nickname:'previous account',avatar:'https://example.com/avatar.png'});await linking;
  const value=f.controller.getState();assert.equal(value.profile,null);assert.equal(value.report,null);assert.equal(value.consent,false);assert.equal(f.writes.length,0);
  assert.ok(f.events.some(event=>event.type==='steam-toy-profile'&&event.profile===null));
  await f.controller.reconnectAccount();assert.equal(f.reads,2);assert.equal(f.controller.getState().consent,false);
});

test('clearing a Steam progress drops its report but keeps current Bstation consent; later progress syncs',async()=>{
  const f=fixture();await f.controller.attachSdk(f.sdk);f.controller.receiveReport(report());await f.controller.link();
  f.controller.clearReport();assert.equal(f.controller.getState().report,null);assert.equal(f.controller.getState().consent,true);
  f.controller.receiveReport(report({slot:'AutoSave1',totalDeaths:12}));await tick();
  assert.equal(f.writes.length,2);assert.equal(f.controller.getState().report.slot,'AutoSave1');
});

test('preview Toy ID failure and unsupported writes are shown as failures, never as cloud success',async()=>{
  const f=fixture({cloud:async()=>{throw new Error('[ToySDK] toy id not available on host');},supported:['getUserProfile','getCloudStorage']});
  await f.controller.attachSdk(f.sdk);assert.equal(f.controller.getState().code,'TOY_ID_UNAVAILABLE');
  f.controller.receiveReport(report());await f.controller.link();
  assert.equal(f.controller.getState().code,'WRITE_UNSUPPORTED');assert.equal(f.writes.length,0);
  assert.ok(!f.events.some(event=>event.type==='steam-toy-sync'&&event.state==='synced'));
});

test('late initial cloud reads cannot overwrite a desktop report or restore cleared Steam progress',async()=>{
  let release;const pending=new Promise(resolve=>{release=resolve;});
  const f=fixture({cloud:()=>pending});const loading=f.controller.attachSdk(f.sdk);await tick();
  assert.equal(f.controller.getState().cloudState,'reading');
  f.controller.receiveReport(report({totalDeaths:88}));
  release(encodeStorage(report({totalDeaths:1})));await loading;
  assert.equal(f.controller.getState().report.totalDeaths,88);assert.equal(f.controller.getState().reportOrigin,'windows');
  let releaseAgain;const g=fixture({cloud:()=>new Promise(resolve=>{releaseAgain=resolve;})});
  const secondLoading=g.controller.attachSdk(g.sdk);await tick();g.controller.clearReport();
  releaseAgain(encodeStorage(report()));await secondLoading;
  assert.equal(g.controller.getState().report,null);assert.equal(g.controller.getState().cloudState,'loaded');
  assert.equal(g.controller.getState().canProfile,true);
});

test('an old write acknowledgement cannot authorize or overwrite a newly reset account session',async()=>{
  let release;let count=0;
  const f=fixture({write:async()=>{if(++count===1)await new Promise(resolve=>{release=resolve;});}});
  await f.controller.attachSdk(f.sdk);f.controller.receiveReport(report());
  const linking=f.controller.link();await tick();assert.equal(f.writes.length,1);
  f.controller.resetAccount();f.controller.receiveReport(report({totalDeaths:2}));
  release();await linking;await tick();
  const state=f.controller.getState();assert.equal(state.profile,null);assert.equal(state.consent,false);
  assert.equal(state.report.totalDeaths,2);assert.equal(state.syncedAt,null);assert.equal(f.writes.length,1);
  assert.notEqual(state.syncState,'synced');
});

test('desktop disconnect preserves the last report and verified image identity but revokes automatic writes',async()=>{
  const f=fixture();await f.controller.attachSdk(f.sdk);
  f.controller.desktopConnected();f.controller.receiveReport(report());await f.controller.link();
  const previous=f.controller.getState();assert.equal(previous.desktopState,'connected');assert.equal(f.writes.length,1);
  f.controller.desktopDisconnected();
  const value=f.controller.getState();assert.deepEqual(value.report,previous.report);assert.deepEqual(value.profile,previous.profile);
  assert.equal(value.consent,false);assert.equal(value.desktopState,'disconnected');assert.equal(value.code,'DESKTOP_DISCONNECTED');
  f.controller.receiveReport(report({totalDeaths:99}));await tick();assert.equal(f.writes.length,1);
  f.controller.desktopConnected();assert.equal(f.controller.getState().report,null);assert.equal(f.controller.getState().profile,null);
  f.controller.receiveReport(report({totalDeaths:74}));await tick();assert.equal(f.writes.length,2);
  assert.equal(f.controller.getState().consent,true);assert.equal(f.controller.getState().syncState,'synced');
});

test('a late profile authorization cannot restore consent after the helper has disconnected',async()=>{
  let release;const f=fixture({profile:()=>new Promise(resolve=>{release=resolve;})});await f.controller.attachSdk(f.sdk);
  f.controller.desktopConnected();f.controller.receiveReport(report());const linking=f.controller.link();
  f.controller.desktopDisconnected();release({nickname:'late identity',avatar:'https://i0.hdslb.com/test.png'});await linking;
  const value=f.controller.getState();assert.equal(value.consent,false);assert.equal(value.profile,null);
  assert.equal(value.report.totalDeaths,73);assert.equal(value.syncState,'waiting');assert.equal(f.writes.length,0);
});

test('a late cloud response or write acknowledgement cannot replace the disconnected last report or advertise success',async()=>{
  let releaseCloud;const f=fixture({cloud:()=>new Promise(resolve=>{releaseCloud=resolve;})});
  const reading=f.controller.attachSdk(f.sdk);await tick();f.controller.desktopConnected();f.controller.receiveReport(report({totalDeaths:88}));
  f.controller.desktopDisconnected();releaseCloud(encodeStorage(report({totalDeaths:1})));await reading;
  assert.equal(f.controller.getState().report.totalDeaths,88);assert.equal(f.controller.getState().cloudState,'waiting');
  let releaseWrite;const g=fixture({write:()=>new Promise(resolve=>{releaseWrite=resolve;})});await g.controller.attachSdk(g.sdk);
  g.controller.desktopConnected();g.controller.receiveReport(report());const linking=g.controller.link();await tick();
  g.controller.desktopDisconnected();releaseWrite();await linking;await tick();
  assert.equal(g.controller.getState().syncState,'waiting');assert.equal(g.controller.getState().consent,false);assert.equal(g.controller.getState().syncedAt,null);
});

test('clear removes only this tool cloud keys, revokes consent and returns to the first-use state',async()=>{
  const cloud={...encodeStorage(report()),[STORAGE_PREFIX+'old_orphan']:'broken old value',other_tool:'keep',steam_probe_v1ish:'keep too'};
  const f=fixture({cloud,remove:async keys=>{for(const key of keys)delete cloud[key];}});
  await f.controller.attachSdk(f.sdk);await f.controller.link();
  const result=await f.controller.clearCloudReport();
  assert.deepEqual(result,{ok:true,removedKeys:3});
  assert.deepEqual(cloud,{other_tool:'keep',steam_probe_v1ish:'keep too'});
  assert.ok(f.removes[0].every(key=>key.startsWith(STORAGE_PREFIX)));
  const state=f.controller.getState();
  assert.equal(state.report,null);assert.equal(state.profile,null);assert.equal(state.consent,false);
  assert.equal(state.cloudState,'empty');assert.equal(state.syncedAt,null);assert.equal(state.clearing,false);
  assert.ok(f.events.some(event=>event.type==='steam-toy-profile'&&event.profile===null));
});

test('clear of an empty namespace succeeds without calling the SDK remove operation',async()=>{
  const f=fixture({cloud:{unrelated:'keep'}});await f.controller.attachSdk(f.sdk);
  assert.deepEqual(await f.controller.clearCloudReport(),{ok:true,removedKeys:0});
  assert.equal(f.removes.length,0);assert.equal(f.controller.getState().cloudState,'empty');
});

test('clear requires both cloud-read and cloud-remove capabilities before any state mutation',async()=>{
  const f=fixture();const initial=f.controller.getState();
  await assert.rejects(f.controller.clearCloudReport(),/CLOUD_REMOVE_UNSUPPORTED/);
  assert.deepEqual(f.controller.getState(),initial);assert.equal(f.reads,0);
  const g=fixture({supported:['getUserProfile','getCloudStorage','setCloudStorage']});
  await g.controller.attachSdk(g.sdk);const before=g.controller.getState();
  assert.equal(before.canRemove,false);
  await assert.rejects(g.controller.clearCloudReport(),/CLOUD_REMOVE_UNSUPPORTED/);
  assert.deepEqual(g.controller.getState(),before);assert.equal(g.reads,1);assert.equal(g.removes.length,0);
  const h=fixture({supported:['removeCloudStorage']});await h.controller.attachSdk(h.sdk);
  assert.equal(h.controller.getState().canRemove,false);
  await assert.rejects(h.controller.clearCloudReport(),/CLOUD_REMOVE_UNSUPPORTED/);assert.equal(h.reads,0);
});

test('a failed deletion preserves the old report and original SDK error; explicit clear retry is available',async()=>{
  let fail=true;const original={code:307044,message:'limited'};
  const f=fixture({cloud:encodeStorage(report()),remove:async()=>{if(fail)throw original;}});
  await f.controller.attachSdk(f.sdk);await f.controller.link();const previous=f.controller.getState().report;
  await assert.rejects(f.controller.clearCloudReport(),error=>error===original);
  const failed=f.controller.getState();assert.deepEqual(failed.report,previous);
  assert.equal(failed.cloudState,'error');assert.equal(failed.code,307044);assert.equal(failed.clearing,false);assert.equal(failed.consent,false);
  f.controller.receiveReport(report({totalDeaths:99}));await tick();
  assert.deepEqual(f.controller.getState().report,previous);assert.equal(f.writes.length,0);
  fail=false;await f.controller.clearCloudReport();
  assert.equal(f.removes.length,2);assert.equal(f.controller.getState().report,null);assert.equal(f.controller.getState().clearing,false);
});

test('clear waits for an in-flight write before removal and suppresses helper reports until explicit relink',async()=>{
  let releaseWrite,cloud={};const operations=[];
  const f=fixture({cloud:()=>cloud,write:async items=>{operations.push('write-start');await new Promise(resolve=>{releaseWrite=resolve;});cloud={...items};operations.push('write-finished');},remove:async keys=>{operations.push('remove');for(const key of keys)delete cloud[key];}});
  await f.controller.attachSdk(f.sdk);f.controller.receiveReport(report());
  const linking=f.controller.link();await tick();
  const clearing=f.controller.clearCloudReport();f.controller.receiveReport(report({totalDeaths:74}));await tick();
  assert.deepEqual(operations,['write-start']);assert.equal(f.reads,1);assert.equal(f.writes.length,1);
  releaseWrite();await Promise.all([linking,clearing]);
  assert.deepEqual(operations,['write-start','write-finished','remove']);assert.deepEqual(cloud,{});
  f.controller.receiveReport(report({totalDeaths:75}));await tick();
  assert.equal(f.controller.getState().report,null);assert.equal(f.writes.length,1);
  const relinking=f.controller.link();await tick();assert.equal(f.writes.length,2);
  assert.equal(decodeStorage(f.writes[1]).totalDeaths,75);
  releaseWrite();await relinking;assert.equal(f.controller.getState().syncState,'synced');
});

test('old cloud and profile callbacks cannot restore state after a completed clear',async()=>{
  let releaseCloud,releaseProfile,cloudCalls=0;
  const f=fixture({cloud:()=>++cloudCalls===1?new Promise(resolve=>{releaseCloud=resolve;}):encodeStorage(report()),profile:()=>new Promise(resolve=>{releaseProfile=resolve;})});
  const attaching=f.controller.attachSdk(f.sdk);await tick();
  const linking=f.controller.link();await f.controller.clearCloudReport();
  releaseCloud(encodeStorage(report({totalDeaths:1})));releaseProfile({nickname:'old identity',avatar:'https://i0.hdslb.com/test.png'});
  await Promise.all([attaching,linking]);await tick();
  const state=f.controller.getState();assert.equal(state.report,null);assert.equal(state.profile,null);assert.equal(state.consent,false);
  assert.equal(state.cloudState,'empty');assert.equal(state.clearing,false);assert.equal(f.writes.length,0);
});

test('clear locks all account side effects and survives helper reconnects without reopening automatic sync',async()=>{
  let releaseRemove;
  const f=fixture({cloud:encodeStorage(report()),remove:()=>new Promise(resolve=>{releaseRemove=resolve;})});
  await f.controller.attachSdk(f.sdk);await f.controller.link();
  const clearing=f.controller.clearCloudReport();await tick();assert.equal(f.controller.getState().clearing,true);
  const reads=f.reads,events=f.events.length;
  await assert.rejects(f.controller.link(),/CLOUD_CLEAR_IN_PROGRESS/);
  await assert.rejects(f.controller.retry(),/CLOUD_CLEAR_IN_PROGRESS/);
  await assert.rejects(f.controller.reconnectAccount(),/CLOUD_CLEAR_IN_PROGRESS/);
  await assert.rejects(f.controller.clearCloudReport(),/CLOUD_CLEAR_IN_PROGRESS/);
  assert.throws(()=>f.controller.resetAccount(),/CLOUD_CLEAR_IN_PROGRESS/);
  assert.equal(f.reads,reads);assert.equal(f.events.length,events);assert.equal(f.writes.length,0);
  f.controller.desktopDisconnected();f.controller.desktopConnected();f.controller.receiveReport(report({totalDeaths:90}));
  assert.equal(f.controller.getState().clearing,true);assert.equal(f.controller.getState().consent,false);
  releaseRemove();await clearing;assert.equal(f.controller.getState().report,null);
  f.controller.desktopDisconnected();f.controller.desktopConnected();f.controller.receiveReport(report({totalDeaths:91}));await tick();
  assert.equal(f.controller.getState().report,null);assert.equal(f.writes.length,0);
  await f.controller.link();assert.equal(f.writes.length,1);assert.equal(decodeStorage(f.writes[0]).totalDeaths,91);
});

test('clear can remove malformed stored reports but rejects an invalid storage response without deleting anything',async()=>{
  const broken=fixture({cloud:{[STORAGE_PREFIX+'meta']:'not JSON',[STORAGE_PREFIX+'b000']:'also broken'}});
  await broken.controller.attachSdk(broken.sdk);assert.equal(broken.controller.getState().cloudState,'error');
  assert.deepEqual(await broken.controller.clearCloudReport(),{ok:true,removedKeys:2});
  let calls=0;const invalid=fixture({cloud:()=>++calls===1?encodeStorage(report()):[]});
  await invalid.controller.attachSdk(invalid.sdk);const previous=invalid.controller.getState().report;
  await assert.rejects(invalid.controller.clearCloudReport(),/INVALID_CLOUD/);
  assert.deepEqual(invalid.controller.getState().report,previous);assert.equal(invalid.controller.getState().clearing,false);assert.equal(invalid.removes.length,0);
});

test('a helper slot clear during failed cloud deletion cannot relink the old cloud slot as current progress',async()=>{
  let rejectRemove;
  const f=fixture({cloud:encodeStorage(report()),remove:()=>new Promise((resolve,reject)=>{rejectRemove=reject;})});
  await f.controller.attachSdk(f.sdk);
  const clearing=f.controller.clearCloudReport();await tick();f.controller.clearReport();
  rejectRemove(new Error('remove failed'));await assert.rejects(clearing,/remove failed/);
  assert.equal(f.controller.getState().report.slot,'AutoSave0');
  await f.controller.link();assert.equal(f.controller.getState().report,null);assert.equal(f.writes.length,0);
  f.controller.receiveReport(report({slot:'AutoSave1',totalDeaths:2}));await tick();
  assert.equal(f.writes.length,1);assert.equal(decodeStorage(f.writes[0]).slot,'AutoSave1');
});


test('pairing an existing helper automatically links and persists a new boss; a fresh page restores it',async()=>{
  let cloud=encodeStorage(report());
  const f=fixture({cloud:()=>cloud,write:async items=>{cloud={...items};}});
  await f.controller.attachSdk(f.sdk);await tick();
  f.controller.desktopConnected();
  const latest=report({totalDeaths:124,bosses:[...report().bosses,{id:'BP_Monster_JingYe',name:null,attempts:14,kills:1,bestTimeMs:234208}]});
  f.controller.receiveReport(latest);await tick();
  assert.equal(f.controller.getState().syncState,'synced');assert.equal(f.writes.length,1);
  assert.deepEqual(decodeStorage(cloud).bosses,latest.bosses);
  const fresh=fixture({cloud});await fresh.controller.attachSdk(fresh.sdk);await tick();
  assert.deepEqual(fresh.controller.getState().report.bosses,latest.bosses);
  assert.equal(fresh.controller.getState().profile.nickname,'测试昵称');
  assert.equal(fresh.writes.length,0);assert.equal(fresh.profiles,1);
});

test('a helper paired before SDK readiness syncs automatically after the account becomes available',async()=>{
  const f=fixture();f.controller.desktopConnected();f.controller.receiveReport(report());
  assert.equal(f.writes.length,0);assert.equal(f.profiles,0);
  await f.controller.attachSdk(f.sdk);await tick();
  assert.equal(f.profiles,1);assert.equal(f.writes.length,1);assert.equal(f.controller.getState().syncState,'synced');
});

test('profile requests are joined and only the latest helper report is written after authorization',async()=>{
  let release;const f=fixture({profile:()=>new Promise(resolve=>{release=resolve;})});
  await f.controller.attachSdk(f.sdk);f.controller.desktopConnected();f.controller.receiveReport(report());
  const manual=f.controller.link();assert.equal(f.profiles,1);assert.equal(f.controller.getState().linking,true);
  f.controller.receiveReport(report({totalDeaths:124}));assert.equal(f.writes.length,0);
  release({nickname:'本人',avatar:'https://i0.hdslb.com/test.png'});await manual;
  assert.equal(f.profiles,1);assert.equal(f.writes.length,1);assert.equal(decodeStorage(f.writes[0]).totalDeaths,124);
  assert.equal(f.controller.getState().linking,false);assert.equal(f.controller.getState().syncState,'synced');
});

test('automatic profile denial stops requests; explicit user retry is available and no false success is reported',async()=>{
  let rejected=true;
  const f=fixture({profile:async()=>{if(rejected)throw new Error('authorization denied');return {nickname:'本人',avatar:'https://i0.hdslb.com/test.png'};}});
  await f.controller.attachSdk(f.sdk);f.controller.desktopConnected();f.controller.receiveReport(report());await tick();
  assert.equal(f.controller.getState().syncState,'error');assert.equal(f.controller.getState().consent,false);
  assert.equal(f.controller.getState().linking,false);assert.equal(f.writes.length,0);assert.equal(f.profiles,1);
  f.controller.receiveReport(report({totalDeaths:124}));await tick();assert.equal(f.profiles,1);assert.equal(f.writes.length,0);
  rejected=false;await f.controller.link();assert.equal(f.profiles,2);assert.equal(f.writes.length,1);
  assert.equal(f.controller.getState().syncState,'synced');
});

test('visiting an empty Toy never requests profile or uploads data without a helper connection',async()=>{
  const f=fixture();await f.controller.attachSdk(f.sdk);await tick();
  assert.equal(f.profiles,0);assert.equal(f.writes.length,0);assert.equal(f.controller.getState().consent,false);
});

test('victory snapshots survive real controller write and a fresh cloud-only page without using current gear',async()=>{
  const gear=id=>({mainWeapons:[{id,level:7}],shadowWeapons:[],medicines:[null,{id:'Hulu',level:0}],accessories:[]});
  const first=report({schemaVersion:3,localAchievementCount:8,equipment:gear('IronBlade')});
  first.bosses[0].victories=[{kill:1,attempts:37,bestTimeMs:127876,capturedAt:first.capturedAt,equipment:gear('GuiTouBlade')}];
  const f=fixture();await f.controller.attachSdk(f.sdk);f.controller.receiveReport(first);await f.controller.link();
  assert.equal(f.writes.length,1);const saved=f.writes[0];assert.deepEqual(decodeStorage(saved),first);
  const fresh=fixture({cloud:saved});await fresh.controller.attachSdk(fresh.sdk);
  assert.equal(fresh.controller.getState().report.bosses[0].victories[0].equipment.mainWeapons[0].id,'GuiTouBlade');
  assert.equal(fresh.controller.getState().report.equipment.mainWeapons[0].id,'IronBlade');assert.equal(fresh.writes.length,0);
  const next=structuredClone(first);next.bosses[0].kills=2;next.bosses[0].victories.push({...next.bosses[0].victories[0],kill:2,equipment:gear('IronBlade')});
  f.controller.receiveReport(next);await tick();assert.equal(f.writes.length,2);assert.deepEqual(decodeStorage(f.writes[1]).bosses[0].victories,next.bosses[0].victories);
});


function cycleBundle() {
  const gear=id=>({mainWeapons:[{id,level:7}],shadowWeapons:[],medicines:[null,{id:'Hulu',level:0}],accessories:[]});
  const old=report({schemaVersion:3,localAchievementCount:55,equipment:gear('IronBlade')});
  old.bosses[0].victories=[{kill:1,attempts:37,bestTimeMs:127876,capturedAt:old.capturedAt,equipment:gear('GuiTouBlade')}];
  const current=report({schemaVersion:4,slot:'NightmareRun0',cycle:'第 2 周目',difficulty:'难度代码 4',totalDeaths:0,playTimeSeconds:5228,localAchievementCount:55,equipment:gear('YuuBlade'),progressId:'nightmare-a-1_4',history:[{id:'0_3',report:old}]});
  current.bosses=[{id:'boss_a',name:null,attempts:1,kills:1,bestTimeMs:106677,victories:[]}];
  return current;
}

test('cycle browsing is local: current uploads with first-cycle snapshots, reopening defaults to actual current',async()=>{
  let cloud={};const bundle=cycleBundle();
  const f=fixture({cloud:()=>cloud,write:async items=>{cloud=structuredClone(items);}});
  await f.controller.attachSdk(f.sdk);f.controller.receiveReport(bundle);await f.controller.link();
  assert.equal(f.writes.length,1);assert.deepEqual(decodeStorage(cloud),bundle);
  assert.equal(f.controller.getState().report.cycle,'第 2 周目');assert.equal(f.controller.getState().selectedProgressId,null);
  assert.equal(f.controller.getState().currentProgressId,bundle.progressId);assert.equal(f.controller.getState().progresses.length,2);
  f.controller.selectProgress('0_3');await tick();
  let state=f.controller.getState();assert.equal(state.selectedProgressId,'0_3');assert.equal(state.report.cycle,'第 1 周目');
  assert.equal(state.report.bosses[0].victories[0].equipment.mainWeapons[0].id,'GuiTouBlade');assert.equal(f.writes.length,1);
  await f.controller.retry();assert.equal(f.writes.length,2);assert.equal(decodeStorage(f.writes[1]).cycle,'第 2 周目');
  const fresh=fixture({cloud});await fresh.controller.attachSdk(fresh.sdk);await tick();
  assert.equal(fresh.controller.getState().report.cycle,'第 2 周目');assert.equal(fresh.controller.getState().selectedProgressId,null);
  fresh.controller.selectProgress('0_3');assert.equal(fresh.controller.getState().report.bosses[0].attempts,37);assert.equal(fresh.writes.length,0);
  f.controller.selectProgress(null);assert.equal(f.controller.getState().report.cycle,'第 2 周目');assert.equal(f.controller.getState().selectedProgressId,null);
  f.controller.selectProgress(bundle.progressId);assert.equal(f.controller.getState().selectedProgressId,null);
  const before=f.controller.getState();assert.throws(()=>f.controller.selectProgress('missing'),/PROGRESS_NOT_FOUND/);assert.deepEqual(f.controller.getState(),before);
});

test('new current-cycle combat synchronizes the full bundle while the user keeps viewing the first cycle',async()=>{
  const bundle=cycleBundle(),old=structuredClone(bundle.history[0]);
  const f=fixture();await f.controller.attachSdk(f.sdk);f.controller.receiveReport(bundle);await f.controller.link();f.controller.selectProgress('0_3');
  const next=structuredClone(bundle);next.bosses[0].attempts=2;next.capturedAt='2026-10-30T14:00:00Z';
  f.controller.receiveReport(next);await tick();
  assert.equal(f.controller.getState().report.cycle,'第 1 周目');assert.equal(f.controller.getState().selectedProgressId,'0_3');
  assert.equal(f.writes.length,2);const saved=decodeStorage(f.writes[1]);assert.equal(saved.bosses[0].attempts,2);assert.deepEqual(saved.history[0],old);
  f.controller.selectProgress(null);assert.equal(f.controller.getState().report.bosses[0].attempts,2);
  const third=structuredClone(next);third.progressId='nightmare-a-2_4';third.cycle='第 3 周目';third.history.push({id:bundle.progressId,report:f.controller.getState().report});
  f.controller.receiveReport(third);assert.equal(f.controller.getState().report.cycle,'第 3 周目');assert.equal(f.controller.getState().selectedProgressId,null);
});

test('bundle signatures ignore capture/time changes in every cycle but preserve historical snapshots and identity',async()=>{
  const bundle=cycleBundle(),clockOnly=structuredClone(bundle);
  clockOnly.capturedAt='2026-10-30T14:00:00Z';clockOnly.playTimeSeconds++;
  clockOnly.history[0].report.capturedAt='2026-10-30T15:00:00Z';clockOnly.history[0].report.playTimeSeconds++;
  assert.equal(reportSignature(clockOnly),reportSignature(bundle));
  const f=fixture();await f.controller.attachSdk(f.sdk);f.controller.receiveReport(bundle);await f.controller.link();
  f.controller.receiveReport(clockOnly);await tick();assert.equal(f.writes.length,1);
  const changed=structuredClone(clockOnly);changed.history[0].report.bosses[0].victories[0].equipment.mainWeapons[0].level++;
  assert.notEqual(reportSignature(changed),reportSignature(bundle));f.controller.receiveReport(changed);await tick();assert.equal(f.writes.length,2);
  const other=structuredClone(changed);other.history[0].id='another-lineage';assert.notEqual(reportSignature(other),reportSignature(changed));
  f.controller.selectProgress('0_3');f.controller.receiveReport(other);assert.equal(f.controller.getState().selectedProgressId,null);assert.equal(f.controller.getState().report.cycle,'第 2 周目');
});

test('reset and successful cloud clear remove every cycle from the view and stale callbacks cannot recover them',async()=>{
  const bundle=cycleBundle(),cloud=encodeStorage(bundle);const f=fixture({cloud});await f.controller.attachSdk(f.sdk);await f.controller.link();
  f.controller.selectProgress('0_3');f.controller.resetAccount();let state=f.controller.getState();
  assert.equal(state.report,null);assert.deepEqual(state.progresses,[]);assert.equal(state.selectedProgressId,null);assert.equal(state.currentProgressId,null);
  const g=fixture({cloud});await g.controller.attachSdk(g.sdk);g.controller.selectProgress('0_3');await g.controller.clearCloudReport();state=g.controller.getState();
  assert.equal(state.report,null);assert.deepEqual(state.progresses,[]);assert.equal(state.selectedProgressId,null);assert.equal(state.currentProgressId,null);
  g.controller.receiveReport(bundle);assert.equal(g.controller.getState().report,null);assert.deepEqual(g.controller.getState().progresses,[]);
});
