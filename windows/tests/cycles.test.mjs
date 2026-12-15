import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,readdir,realpath} from 'node:fs/promises';
import {createCipheriv,createHash} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import {projectReport,isGameplaySlot} from '../lib/stats.mjs';
import {createSyncSession} from '../lib/sync.mjs';
import {progressScope,progressId} from '../lib/progress-history.mjs';
import {encodeStorage,decodeStorage,validateReport} from '../../dist/report.js';
const lineageA='771422D44E31744C917755B35BC1E2E9',lineageB='11112222333344445555666677778888';
const nativeDragon='BP_Monster_MoTian_LongZhu_01';
const inventory=id=>({MainWeapons:[id],MainWeaponInfos:{[id]:{WeaponLevel:9}},ShaqiWeapons:[],ShaChiWeaponInfo:{},TopMedicine:'KuYe',BottomMedicine:'Hulu',MedicineInfos:{KuYe:{CurrentLevel:0},Hulu:{CurrentLevel:0}},AccessoryIDs:[],AccessoryInfos:{}});
function gameplay({cycle=0,difficulty=3,lineage,attempts=60,kills=51,weapon='GuiTouBlade',time=1000,cycleTime=20,deaths=372,start=372,dragon=false}={}) {
 const bucket=`${cycle}_${difficulty}`;
 return {PBZGameSystem:{CycleCount:cycle,CycleCountSchema:2,DifficultModeByte:difficulty,HasGameTime:time,
   ...(cycle>0?{CurrentCycleGameTime:cycleTime,CycleStartDiedTimes:start}:{}),...(lineage?{NightmareLineageId:lineage}:{}),DateTimeString:'2026.11.15-21.00.00'},
   PBZDeathMeta:{DiedTimes:deaths},Inventory:inventory(weapon),EventPipeline:{FlowTags:[],GlobalTags:[],ComponentInfoJson:{}},
   BossRecord:{ordinary:{Records:{[bucket]:{AttemptCount:attempts,KillCount:kills,BestTimeMs:1000}}},...(dragon?{[nativeDragon]:{Records:{[bucket]:{AttemptCount:55,KillCount:4,BestTimeMs:90000}}}}:{})}};
}
const slot=(name,document)=>({name,payload:Buffer.from(JSON.stringify(document))});
function pack(documents,pointer='AutoSave0',accounts) {
 const slots=[['__Advanced__',{LastContinueSlot:pointer,...(accounts?{BossRecord:accounts}:{})}],...documents];let offset=0;
 const entries=slots.map(([name,document])=>{const payload=Buffer.from(typeof document==='string'?document:JSON.stringify(document)),nameBytes=Buffer.from(name);
  const data=Buffer.concat([Buffer.from([0x50,0x42,0x5a,0x53,1,0,0,0]),payload]),fields=Buffer.alloc(16);fields.writeUInt16LE(nameBytes.length);fields.writeUInt32LE(payload.length,4);fields.writeUInt32LE(offset,8);fields.writeUInt32LE(data.length,12);offset+=data.length;
  return {directory:Buffer.concat([fields.subarray(0,2),nameBytes,fields.subarray(2)]),data};});
 const header=Buffer.alloc(12);header.write('PBZS');header.writeUInt16LE(0x0103,4);header.writeUInt16LE(slots.length,6);header.writeUInt32LE(48+entries.reduce((n,e)=>n+e.directory.length,0),8);
 const nonce=Buffer.alloc(12),cipher=createCipheriv('aes-256-gcm',Buffer.from('15a1fe0f55e0eb298e7c9461548351696a2a0700ed2d17ba1f871457e8f93e2d','hex'),nonce);
 const encrypted=Buffer.concat([cipher.update(Buffer.concat([header,...entries.map(e=>e.directory)])),cipher.final()]);
 return Buffer.concat([header,Buffer.from([0x50,0x42,0x5a,0x53,1,1,0,0]),nonce,cipher.getAuthTag(),encrypted,...entries.map(e=>e.data)]);
}
async function fixture(t) {
 const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-cycles-'));t.after(()=>rm(root,{recursive:true,force:true}));const game=path.join(root,'game'),data=path.join(root,'data');await mkdir(game);await mkdir(data);
 const savePath=path.join(game,'PBZSaveGame.sav'),outputPath=path.join(data,'report.json');await writeFile(savePath,pack([['AutoSave0',gameplay()]]));
 const physical=await realpath(savePath),identity=process.platform==='win32'?physical.toLowerCase():physical,hash=createHash('sha256').update(identity).digest('hex').slice(0,24);
 return {root,data,savePath,outputPath,hash,session:options=>createSyncSession({savePath,outputPath,stableMs:0,...options}),save:async(documents,pointer,accounts)=>{const bytes=pack(documents,pointer,accounts);await writeFile(savePath,bytes);return bytes;}};
}
function snapshot(kill,equipment) {return {kill,attempts:kill,bestTimeMs:1000,capturedAt:'2026-11-15T10:00:00Z',equipment};}
const ordinary=r=>r.bosses.find(b=>b.id==='ordinary');
const account=(attempts,kills)=>({ordinary:{Records:{'4':{AttemptCount:attempts,KillCount:kills}}}});
async function seedFirstCycle(x,kills=51) {
 const equipment=projectReport([slot('AutoSave0',gameplay())]).equipment;
 const victories=Array.from({length:kills},(_,i)=>({id:'ordinary',snapshot:snapshot(i+1,equipment)}));
 const state={version:2,scopes:[{scope:'0_3',highWater:[{id:'ordinary',kills},{id:nativeDragon,kills:4},{id:'steamtoy_longzhu_point_1',kills:1}],victories,unverifiedVictories:[],accounts:null,fights:[]}]};
 await writeFile(path.join(x.data,`victory-equipment-${x.hash}.json`),JSON.stringify(state));
 const observations={version:3,activeScope:'0_3',scopes:[{scope:'0_3',startedAt:'2026-11-15T10:00:00Z',updatedAt:'2026-11-15T10:00:00Z',highWaterAttemptCount:55,lastAttemptCount:55,highWaterKillCount:4,lastKillCount:4,lastBestTimeMs:90000,lastGameTimeSeconds:1000,lastPoint:null,lastCombatPoint:null,points:Array.from({length:5},(_,i)=>({point:i+1,attempts:i===0?36:0,kills:i===0?1:null,bestTimeMs:i===0?100000:null}))}]};
 await writeFile(path.join(x.data,`dragon-records-${x.hash}.json`),JSON.stringify(observations));
 return {victories,observations,equipment};
}

test('NightmareRun uses the native current cycle bucket, time and death offset; ordinary first-cycle totals stay unchanged',()=>{
 const old=gameplay(),nightmare=gameplay({cycle:1,difficulty:4,lineage:lineageA,attempts:1,kills:1,time:241293,cycleTime:5228,deaths:372,start:372});
 nightmare.BossRecord.ordinary.Records['0_3']={AttemptCount:418,KillCount:91};
 const slots=[slot('__Advanced__',{LastContinueSlot:'NightmareRun0',BossRecord:account(999,999)}),slot('AutoSave0',old),slot('NightmareRun0',nightmare)];
 const current=projectReport(slots);assert.equal(current.slot,'NightmareRun0');assert.equal(current.cycle,'第 2 周目');assert.equal(current.playTimeSeconds,5228);assert.equal(current.totalDeaths,0);assert.equal(ordinary(current).attempts,1);assert.equal(ordinary(current).kills,1);
 assert.equal(projectReport(slots,{slotName:'AutoSave0'}).playTimeSeconds,1000);assert.equal(projectReport(slots,{slotName:'AutoSave0'}).totalDeaths,372);
 assert.equal(isGameplaySlot('NightmareRun2'),true);assert.equal(isGameplaySlot('NightmareCycleStart_'+lineageA),false);assert.equal(isGameplaySlot('NightmareRunX'),false);
 delete nightmare.PBZGameSystem.CycleStartDiedTimes;delete nightmare.PBZGameSystem.CurrentCycleGameTime;
 const unknown=projectReport([slot('NightmareRun0',nightmare)]);assert.equal(unknown.totalDeaths,null);assert.equal(unknown.playTimeSeconds,null);
 nightmare.PBZGameSystem.CycleStartDiedTimes=373;assert.throws(()=>projectReport([slot('NightmareRun0',nightmare)]),/CycleStartDiedTimes/);
});

test('automatic Nightmare keeps 51 first-cycle snapshots and region records, records only new second-cycle gear, and survives restart',async t=>{
 const x=await fixture(t),seed=await seedFirstCycle(x),old=gameplay({dragon:true});let s=x.session();
 await x.save([['AutoSave0',old]]);await s.update();
 let next=gameplay({cycle:1,difficulty:4,lineage:lineageA,attempts:1,kills:1,weapon:'IronBlade'});
 const raw=await x.save([['AutoSave0',old],['NightmareRun0',next]],'NightmareRun0',account(1,1));
 let report=(await s.update()).report;assert.equal(report.schemaVersion,4);assert.equal(report.history.length,1);assert.equal(report.cycle,'第 2 周目');assert.equal(report.playTimeSeconds,20);assert.equal(report.totalDeaths,0);assert.deepEqual(ordinary(report).victories,[],'already completed fight is not retrospectively assigned current gear');
 const archived=report.history[0].report;assert.equal(archived.cycle,'第 1 周目');assert.equal(ordinary(archived).kills,51);assert.deepEqual(ordinary(archived).victories,seed.victories.map(v=>v.snapshot));assert.equal(archived.equipment.mainWeapons[0].id,'GuiTouBlade');assert.equal(archived.bosses.find(b=>b.id==='steamtoy_longzhu_point_1').attempts,36);assert.equal(report.bosses.some(b=>b.id.startsWith('steamtoy_longzhu_point_')),false);
 assert.deepEqual(decodeStorage(encodeStorage(report)),report);assert.deepEqual(await readFile(x.savePath),raw);assert.ok(!JSON.stringify(report).includes(lineageA));
 const oldSnapshots=structuredClone(ordinary(archived).victories);
 next=gameplay({cycle:1,difficulty:4,lineage:lineageA,attempts:1,kills:1,weapon:'IronBlade',cycleTime:21});await x.save([['AutoSave0',old],['NightmareRun0',next]],'NightmareRun0',account(2,1));await s.update();
 next=gameplay({cycle:1,difficulty:4,lineage:lineageA,attempts:2,kills:2,weapon:'DualHook',cycleTime:22});await x.save([['AutoSave0',old],['NightmareRun0',next]],'NightmareRun0',account(2,2));report=(await s.update()).report;
 assert.equal(ordinary(report).victories.length,1);assert.equal(ordinary(report).victories[0].kill,2);assert.equal(ordinary(report).victories[0].equipment.mainWeapons[0].id,'IronBlade');assert.equal(report.equipment.mainWeapons[0].id,'DualHook');assert.deepEqual(ordinary(report.history[0].report).victories,oldSnapshots);
 // Legacy fixed-slot controls also retain the other cycle in the cloud bundle.
 const manual=gameplay({attempts:3,kills:2,time:10});
 await x.save([['AutoSave0',old],['ManualSave0',manual],['NightmareRun0',next]],'NightmareRun0',account(2,2));await s.update();
 const cachedBefore=await readFile(path.join(x.data,`progress-reports-${x.hash}.json`));
 const manualView=(await x.session({slotName:'ManualSave0'}).update()).report;
 assert.equal(manualView.cycle,'第 1 周目');assert.equal(ordinary(manualView).kills,2);assert.deepEqual(ordinary(manualView).victories,[]);
 assert.equal(ordinary(manualView.history.find(h=>h.report.cycle==='第 2 周目').report).victories[0].equipment.mainWeapons[0].id,'IronBlade');
 assert.deepEqual(decodeStorage(encodeStorage(manualView)),manualView);const reopenedView=decodeStorage(encodeStorage(manualView));assert.equal(ordinary(reopenedView.history.find(h=>h.report.cycle==='第 1 周目').report).victories.length,51);assert.match(reopenedView.progressId,/^snapshot-/);assert.deepEqual(await readFile(path.join(x.data,`progress-reports-${x.hash}.json`)),cachedBefore);
 s=x.session();report=(await s.update()).report;assert.equal(ordinary(report).victories.length,1);assert.deepEqual(ordinary(report.history[0].report).victories,oldSnapshots);assert.equal((await s.update()).changed,false);
 const persisted=JSON.parse(await readFile(path.join(x.data,`victory-equipment-${x.hash}.json`),'utf8'));assert.deepEqual(persisted.scopes.find(b=>b.scope==='0_3').victories,seed.victories);
 // Losing the old automatic slot cannot erase its retained first-cycle report.
 await x.save([['NightmareRun0',next]],'NightmareRun0',account(2,2));assert.equal((await s.update()).changed,false);report=JSON.parse(await readFile(x.outputPath,'utf8'));assert.equal(ordinary(report.history.find(h=>h.report.cycle==='第 1 周目').report).victories.length,51);
 s=x.session();report=(await s.update()).report;assert.equal(ordinary(report.history.find(h=>h.report.cycle==='第 1 周目').report).kills,51);
});

test('reusing a Nightmare slot for another native lineage or cycle never borrows its snapshots',async t=>{
 const x=await fixture(t),old=gameplay();let s=x.session();
 let a=gameplay({cycle:1,difficulty:4,lineage:lineageA,attempts:0,kills:0,weapon:'IronBlade'});
 await x.save([['AutoSave0',old],['NightmareRun0',a]],'NightmareRun0',account(0,0));await s.update();
 await x.save([['AutoSave0',old],['NightmareRun0',a]],'NightmareRun0',account(1,0));await s.update();
 a=gameplay({cycle:1,difficulty:4,lineage:lineageA,attempts:1,kills:1,weapon:'DualHook',cycleTime:21});await x.save([['AutoSave0',old],['NightmareRun0',a]],'NightmareRun0',account(1,1));const first=(await s.update()).report;assert.equal(ordinary(first).victories.length,1);
 const b=gameplay({cycle:1,difficulty:4,lineage:lineageB,attempts:1,kills:1,weapon:'YuuBlade'});await x.save([['AutoSave0',old],['NightmareRun0',b]],'NightmareRun0',account(1,1));let report=(await s.update()).report;assert.notEqual(report.progressId,first.progressId);assert.deepEqual(ordinary(report).victories,[]);assert.equal(ordinary(report.history.find(h=>h.id===first.progressId).report).victories[0].equipment.mainWeapons[0].id,'IronBlade');
 const third=gameplay({cycle:2,difficulty:4,lineage:lineageB,attempts:1,kills:1,weapon:'YuuBlade',cycleTime:3,deaths:379,start:379});await x.save([['NightmareRun0',third]],'NightmareRun0',account(1,1));report=(await s.update()).report;assert.equal(report.cycle,'第 3 周目');assert.deepEqual(ordinary(report).victories,[]);assert.equal(report.totalDeaths,0);assert.equal(report.playTimeSeconds,3);
 const missing=gameplay({cycle:1,difficulty:4,attempts:1,kills:1});await x.save([['NightmareRun0',missing]],'NightmareRun0');const valid=await readFile(x.outputPath);await assert.rejects(s.update(),/PBZ_NIGHTMARE_LINEAGE/);assert.deepEqual(await readFile(x.outputPath),valid);
});

test('explicit old-slot views stay read-only; invalid unrelated old slots do not block current Nightmare or destroy its archive',async t=>{
 const x=await fixture(t),seed=await seedFirstCycle(x),old=gameplay({dragon:true}),next=gameplay({cycle:1,difficulty:4,lineage:lineageA,attempts:1,kills:1});
 await x.save([['AutoSave0',old],['NightmareRun0',next]],'NightmareRun0',account(1,1));let s=x.session();const initial=(await s.update()).report;
 const statePath=path.join(x.data,`victory-equipment-${x.hash}.json`),progressPath=path.join(x.data,`progress-reports-${x.hash}.json`),observationsPath=path.join(x.data,`dragon-records-${x.hash}.json`);
 const before=await Promise.all([statePath,progressPath,observationsPath].map(p=>readFile(p)));
 const explicit=(await x.session({slotName:'AutoSave0'}).update()).report;assert.equal(explicit.schemaVersion,4);assert.equal(explicit.history.length,2);assert.equal(explicit.history.find(h=>h.report.cycle==='第 2 周目').report.cycle,'第 2 周目');assert.equal(ordinary(explicit.history.find(h=>h.report.cycle==='第 1 周目').report).victories.length,51);assert.match(explicit.progressId,/^snapshot-/);assert.deepEqual(ordinary(explicit).victories,[]);assert.deepEqual(decodeStorage(encodeStorage(explicit)),explicit);
 assert.deepEqual(await Promise.all([statePath,progressPath,observationsPath].map(p=>readFile(p))),before);
 const invalid=gameplay();invalid.BossRecord.ordinary.Records['0_3'].KillCount=-1;
 await x.save([['AutoSave0',invalid],['ManualSave1','not json'],['NightmareRun0',next]],'NightmareRun0',account(1,1));s=x.session();const report=(await s.update()).report;assert.equal(report.cycle,'第 2 周目');assert.deepEqual(report.history,initial.history);assert.equal(ordinary(report.history[0].report).victories.length,seed.victories.length);
 const valid=await readFile(x.outputPath);await writeFile(progressPath,'{"version":1,"entries":"broken"}');await assert.rejects(x.session().update(),/PBZ_PROGRESS_READ_FAILED/);assert.deepEqual(await readFile(x.outputPath),valid);
});

test('a rolled-back report remains current without downgrading the retained complete first cycle',async t=>{
 const x=await fixture(t),old=gameplay({kills:4,attempts:8}),next=gameplay({cycle:1,difficulty:4,lineage:lineageA,attempts:1,kills:1});let s=x.session();
 await x.save([['AutoSave0',old],['NightmareRun0',next]],'NightmareRun0');let report=(await s.update()).report;assert.equal(ordinary(report.history[0].report).kills,4);
 const earlier=gameplay({kills:1,attempts:2,time:100});await x.save([['AutoSave0',earlier],['NightmareRun0',next]],'NightmareRun0');assert.equal((await s.update()).changed,false);report=JSON.parse(await readFile(x.outputPath,'utf8'));assert.equal(ordinary(report.history[0].report).kills,4);
 await x.save([['AutoSave0',earlier],['NightmareRun0',next]],'AutoSave0');report=(await s.update()).report;assert.equal(report.cycle,'第 1 周目');assert.equal(ordinary(report).kills,1,'current must reflect the actual earlier save');
 await x.save([['NightmareRun0',next]],'NightmareRun0');report=(await s.update()).report;assert.equal(ordinary(report.history.find(h=>h.report.cycle==='第 1 周目').report).kills,4,'archived complete cycle survives returning from the earlier current save');
});

test('complete local progress survives cloud capacity failure and is isolated by physical source file',async t=>{
 const x=await fixture(t),scope='0_3',base=projectReport([slot('AutoSave0',gameplay({kills:700,attempts:750}))]);
 base.schemaVersion=3;base.bosses=base.bosses.map(b=>({...b,victories:Array.from({length:700},(_,i)=>snapshot(i+1,base.equipment))}));validateReport(base);
 await writeFile(path.join(x.data,`progress-reports-${x.hash}.json`),JSON.stringify({version:1,entries:[{id:progressId(scope),scope,report:base}]}));
 const next=gameplay({cycle:1,difficulty:4,lineage:lineageA,attempts:1,kills:1});await x.save([['NightmareRun0',next]],'NightmareRun0');const result=await x.session().update();assert.equal(result.cloudSize,null);assert.equal(result.report.history[0].report.bosses[0].victories.length,700);
 assert.equal(JSON.parse(await readFile(path.join(x.data,`progress-reports-${x.hash}.json`),'utf8')).entries.find(e=>e.scope===scope).report.bosses[0].victories.length,700);
 const other=path.join(x.root,'second-source');await mkdir(other);const otherSave=path.join(other,'copy.sav');await writeFile(otherSave,pack([['AutoSave0',gameplay({kills:0,attempts:0})]]));
 const otherReport=(await createSyncSession({savePath:otherSave,outputPath:x.outputPath,stableMs:0}).update()).report;assert.equal(otherReport.history,undefined);assert.equal(otherReport.schemaVersion,2);assert.equal((await readdir(x.data)).filter(n=>n.startsWith('progress-reports-')).length,2);
});
