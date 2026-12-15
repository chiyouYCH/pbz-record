import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import {createCipheriv} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import {createSyncSession} from '../lib/sync.mjs';
import {encodeStorage,decodeStorage,demoReport,validateReport,storageSize,META_KEY} from '../../dist/report.js';
import {observeVictories,validateVictoryState,accountCombatRecords} from '../lib/victory-tracker.mjs';
function dragonSave(point, attempts, time, {kills, bestTimeMs, settled=false, completedPoints=[], gameSlot='AutoSave0', extraSlots=[], flowTags, inventory, ordinaryKills=1, ordinaryAttempts=3, scopeCycle=0, scopeDifficulty=3, accountRecords} = {}) {
  const document = {
    PBZGameSystem:{CycleCount:scopeCycle,CycleCountSchema:2,DifficultModeByte:scopeDifficulty,HasGameTime:time},
    EventPipeline:{
      FlowTags:flowTags??(point===null?[]:settled?[`lz.龙柱.触摸${point}`,`lz.龙柱.龙柱结算${point}`]:[`lz.龙柱.崩塌${point}`]),
      GlobalTags:[],ComponentInfoJson:{},
    },
    BossRecord:{ordinary:{Records:{[`${scopeCycle}_${scopeDifficulty}`]:{AttemptCount:ordinaryAttempts,KillCount:ordinaryKills,BestTimeMs:1000}}},
      BP_Monster_MoTian_LongZhu_01:{Records:{[`${scopeCycle}_${scopeDifficulty}`]:{AttemptCount:attempts,...(kills===undefined?{}:{KillCount:kills}),...(bestTimeMs===undefined?{}:{BestTimeMs:bestTimeMs})}}}},
  };
  if(inventory!==undefined)document.Inventory=inventory;
  const pointSources={
    1:'PBZ_Xigu_WP-BP_FlowInteractActor_DragonPillar_C_UAID_E89C25A75434048702_1179494639',
    2:'PBZ_Fujizhilin_WP-BP_FlowInteractActor_DragonPillar_C_UAID_E89C25A75434088702_1513232144',
    // These are isolated fixture actors, not assertions about the game's map names.
    3:'PBZ_TestPoint3-BP_FlowInteractActor_DragonPillar_C_UAID_SYNTHETIC_3',
    4:'PBZ_TestPoint4-BP_FlowInteractActor_DragonPillar_C_UAID_SYNTHETIC_4',
    5:'PBZ_TestPoint5-BP_FlowInteractActor_DragonPillar_Snow_C_UAID_SYNTHETIC_5',
  };
  for(const completed of new Set([...completedPoints,...(settled?[point]:[])])){
    document.EventPipeline.GlobalTags.push(`lz.龙柱.崩塌${completed}`,'lz.龙柱.龙柱试炼完成1','lz.龙柱.战斗胜利1','lz.龙柱.战斗结算1');
    document.EventPipeline.ComponentInfoJson[pointSources[completed]]={EventTag:[`lz.龙柱.点位${completed}`,'lz.龙柱.龙柱试炼完成1',`lz.龙柱.龙柱结算${completed}`]};
  }
  const slots=[['__Advanced__',{LastContinueSlot:gameSlot,...(accountRecords===undefined?{}:{BossRecord:accountRecords})}],[gameSlot,document],...extraSlots];
  let offset=0;
  const entries=slots.map(([name,value])=>{
    const payload=Buffer.from(JSON.stringify(value)), nameBytes=Buffer.from(name);
    const data=Buffer.concat([Buffer.from([0x50,0x42,0x5a,0x53,1,0,0,0]),payload]);
    const fields=Buffer.alloc(16);fields.writeUInt16LE(nameBytes.length);fields.writeUInt32LE(payload.length,4);
    fields.writeUInt32LE(offset,8);fields.writeUInt32LE(data.length,12);offset+=data.length;
    return {directory:Buffer.concat([fields.subarray(0,2),nameBytes,fields.subarray(2)]),data};
  });
  const header=Buffer.alloc(12);header.write('PBZS');header.writeUInt16LE(0x0103,4);
  header.writeUInt16LE(slots.length,6);header.writeUInt32LE(48+entries.reduce((n,e)=>n+e.directory.length,0),8);
  const nonce=Buffer.alloc(12);
  const cipher=createCipheriv('aes-256-gcm',Buffer.from('15a1fe0f55e0eb298e7c9461548351696a2a0700ed2d17ba1f871457e8f93e2d','hex'),nonce);
  const encrypted=Buffer.concat([cipher.update(Buffer.concat([header,...entries.map(e=>e.directory)])),cipher.final()]);
  return Buffer.concat([header,Buffer.from([0x50,0x42,0x5a,0x53,1,1,0,0]),nonce,cipher.getAuthTag(),encrypted,...entries.map(e=>e.data)]);
}

const inventory=(id='GuiTouBlade',level=5)=>({MainWeapons:[id,'None'],MainWeaponInfos:{[id]:{WeaponLevel:level}},ShaqiWeapons:['BrutalAxe'],ShaChiWeaponInfo:{BrutalAxe:{ShaChiWeaponLevel:4}},TopMedicine:'KuYe',BottomMedicine:'Hulu',MedicineInfos:{KuYe:{CurrentLevel:0},Hulu:{CurrentLevel:0}},AccessoryIDs:['AC_Attack','None'],AccessoryInfos:{AC_Attack:{CurrentLevel:0}}});
const account=(attempts,kills,id='ordinary',mode=3)=>({[id]:{Records:{[String(mode)]:{AttemptCount:attempts,KillCount:kills}}}});
async function setup(t){
 const root=await mkdtemp(path.join(os.tmpdir(),'combat-gear-'));t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(path.join(root,'game'));
 const file=path.join(root,'game','copy.sav'),out=path.join(root,'data','report.json');
 const session=()=>createSyncSession({savePath:file,outputPath:out,stableMs:0});let time=100;
 const save=async(options={})=>{const bytes=dragonSave(options.point??null,options.dragonAttempts??0,options.time??++time,{...options});await writeFile(file,bytes);return bytes;};
 const stateFile=async()=>path.join(path.dirname(out),(await readdir(path.dirname(out))).find(n=>n.startsWith('victory-equipment-')));
 return {root,file,out,session,save,stateFile};
}
const boss=r=>r.bosses.find(item=>item.id==='ordinary');
const victories=r=>boss(r).victories??[];
async function read(x,s,options){await x.save({inventory:inventory(),ordinaryKills:0,ordinaryAttempts:0,...options});return (await s.update()).report;}

test('regression: engage A, delayed account win/equip B, later slot save must export A equipment',async t=>{
 const x=await setup(t),s=x.session();await read(x,s,{accountRecords:account(1,1),ordinaryKills:1,ordinaryAttempts:3});
 await x.save({accountRecords:account(2,1),ordinaryKills:1,ordinaryAttempts:3,inventory:inventory('GuiTouBlade',5)});await s.update();
 let state=JSON.parse(await readFile(await x.stateFile(),'utf8'));assert.equal(state.scopes[0].fights[0].stage,'fighting');
 await x.save({accountRecords:account(2,2),ordinaryKills:1,ordinaryAttempts:3,inventory:inventory('IronBlade',9)});const waiting=(await s.update()).report;assert.equal(victories(waiting).length,0);
 const bytes=await x.save({accountRecords:account(2,2),ordinaryKills:2,ordinaryAttempts:7,inventory:inventory('IronBlade',9)});const won=(await s.update()).report;
 assert.equal(won.schemaVersion,3);assert.equal(victories(won).length,1);const snapshot=victories(won)[0];assert.equal(snapshot.kill,2);assert.equal(snapshot.attempts,7);assert.equal(snapshot.equipment.mainWeapons[0].id,'GuiTouBlade');assert.equal(snapshot.equipment.mainWeapons[0].level,5);assert.equal(won.equipment.mainWeapons[0].id,'IronBlade');
 assert.deepEqual(snapshot.equipment.mainWeapons[1],{id:null,level:null});assert.equal(snapshot.equipment.medicines[0].level,0);assert.deepEqual(await readFile(x.file),bytes);assert.equal((await s.update()).changed,false);assert.deepEqual(decodeStorage(encodeStorage(won)),won);
 assert.deepEqual(victories((await x.session().update()).report),[snapshot]);
});
test('a second true fight has its own frozen equipment; later equipment-only saves never overwrite either win',async t=>{
 const x=await setup(t),s=x.session();await read(x,s,{accountRecords:{}});
 await read(x,s,{accountRecords:account(1,0)});const first=await read(x,s,{accountRecords:account(1,1),ordinaryKills:1});assert.equal(victories(first)[0].equipment.mainWeapons[0].id,'GuiTouBlade');
 await read(x,s,{accountRecords:account(2,1),ordinaryKills:1,inventory:inventory('IronBlade',7)});
 const second=await read(x,s,{accountRecords:account(2,2),ordinaryKills:2,inventory:inventory('GuiTouBlade',20)});
 assert.deepEqual(victories(second).map(v=>v.equipment.mainWeapons[0].id),['GuiTouBlade','IronBlade']);
 const changed=await read(x,s,{accountRecords:account(2,2),ordinaryKills:2,inventory:inventory('IronBlade',21)});assert.deepEqual(victories(changed),victories(second));
});
test('missing engage and combined event writes use the accepted single-win fallback; multi-kill gaps are not fabricated',async t=>{
 const x=await setup(t),s=x.session();await read(x,s,{accountRecords:{}});
 const first=await read(x,s,{accountRecords:account(1,1),ordinaryKills:1,inventory:inventory('IronBlade',9)});assert.equal(victories(first)[0].equipment.mainWeapons[0].id,'IronBlade');
 await read(x,s,{accountRecords:account(2,1),ordinaryKills:1});
 const second=await read(x,s,{accountRecords:account(3,2),ordinaryKills:2,inventory:inventory('IronBlade',10)});assert.equal(victories(second).length,2);assert.equal(victories(second)[1].equipment.mainWeapons[0].level,10);
 const gap=await read(x,s,{accountRecords:account(5,4),ordinaryKills:4});assert.deepEqual(victories(gap),victories(second));
});

test('a failed attempt is replaced at the next actual engage, not by an arbitrary equipment change',async t=>{
 const x=await setup(t),s=x.session();await read(x,s,{accountRecords:{}});await read(x,s,{accountRecords:account(1,0)});
 await read(x,s,{accountRecords:account(1,0),inventory:inventory('IronBlade',6)});
 await read(x,s,{accountRecords:account(2,0),inventory:inventory('IronBlade',7)});
 const won=await read(x,s,{accountRecords:account(2,1),ordinaryKills:1,inventory:inventory('GuiTouBlade',20)});assert.equal(victories(won)[0].equipment.mainWeapons[0].id,'IronBlade');assert.equal(victories(won)[0].equipment.mainWeapons[0].level,7);
});
test('mid-fight startup and restart fall back on a new observed win while existing history remains frozen',async t=>{
 const x=await setup(t);let s=x.session();const baseline=await read(x,s,{accountRecords:account(1,0)});assert.equal(victories(baseline).length,0);
 const first=await read(x,s,{accountRecords:account(1,1),ordinaryKills:1,inventory:inventory('IronBlade',9)});assert.equal(victories(first)[0].equipment.mainWeapons[0].id,'IronBlade');
 await read(x,s,{accountRecords:account(2,1),ordinaryKills:1});s=x.session();await s.update();
 const second=await read(x,s,{accountRecords:account(2,2),ordinaryKills:2,inventory:inventory('GuiTouBlade',8)});assert.deepEqual(victories(second)[0],victories(first)[0]);assert.equal(victories(second)[1].equipment.mainWeapons[0].level,8);
});

test('rollback and scope changes discard old fight gear without deleting already recorded snapshots',async t=>{
 const x=await setup(t),s=x.session();await read(x,s,{accountRecords:{},time:100});await read(x,s,{accountRecords:account(1,0),time:110});
 await read(x,s,{accountRecords:{},time:50});const original=await read(x,s,{accountRecords:account(1,1),ordinaryKills:1,time:51,inventory:inventory('IronBlade',9)});assert.equal(victories(original)[0].equipment.mainWeapons[0].id,'IronBlade');
 await read(x,s,{accountRecords:account(2,1),ordinaryKills:1,time:60});
 const otherBaseline=await read(x,s,{accountRecords:account(2,1),ordinaryKills:0,scopeCycle:1,time:70});assert.equal(victories(otherBaseline).length,0);
 const otherWin=await read(x,s,{accountRecords:account(2,2),ordinaryKills:1,scopeCycle:1,time:71,inventory:inventory('GuiTouBlade',7)});assert.equal(victories(otherWin)[0].equipment.mainWeapons[0].level,7);
 const oldScope=await read(x,s,{accountRecords:account(2,2),ordinaryKills:2,time:72});assert.deepEqual(victories(oldScope),victories(original));
});

test('published v1 snapshots keep their original values and remain visible after migration and future correct wins',async t=>{
 const x=await setup(t),s=x.session();await read(x,s,{accountRecords:account(1,1),ordinaryKills:1});const state=JSON.parse(await readFile(await x.stateFile(),'utf8'));const equipment={mainWeapons:[{id:'IronBlade',level:9}],shadowWeapons:[],medicines:[null,{id:null,level:null}],accessories:[]};
 const old={version:1,scopes:state.scopes.map(b=>({scope:b.scope,highWater:b.highWater,victories:[{id:'ordinary',snapshot:{kill:1,attempts:3,bestTimeMs:1000,capturedAt:'2026-11-06T03:00:00Z',equipment}}]}))};await writeFile(await x.stateFile(),JSON.stringify(old));
 const restarted=x.session();const baseline=(await restarted.update()).report;assert.deepEqual(victories(baseline),[old.scopes[0].victories[0].snapshot]);assert.equal(boss(baseline).kills,1);
 const migrated=JSON.parse(await readFile(await x.stateFile(),'utf8'));assert.equal(migrated.version,2);assert.deepEqual(migrated.scopes[0].unverifiedVictories,old.scopes[0].victories);
 await read(x,restarted,{accountRecords:account(2,1),ordinaryKills:1});const fixed=await read(x,restarted,{accountRecords:account(2,2),ordinaryKills:2,inventory:inventory('IronBlade')});assert.equal(victories(fixed).at(-1).equipment.mainWeapons[0].id,'GuiTouBlade');assert.deepEqual(victories(fixed)[0],old.scopes[0].victories[0].snapshot);
 assert.deepEqual(victories((await x.session().update()).report),victories(fixed));
});

test('only independently confirmed native and location victories receive dragon equipment; late repair does not',async t=>{
 const x=await setup(t),s=x.session(),id='BP_Monster_MoTian_LongZhu_01';await read(x,s,{accountRecords:{},kills:0});
 await read(x,s,{accountRecords:account(1,0,id),kills:0,point:2,dragonAttempts:1});
 const won=await read(x,s,{accountRecords:account(1,1,id),kills:1,bestTimeMs:1000,point:2,dragonAttempts:1,settled:true,inventory:inventory('IronBlade')});
 const total=won.bosses.find(b=>b.id===id),point=won.bosses.find(b=>b.id==='steamtoy_longzhu_point_2');assert.equal(total.victories.length,1);assert.equal(point.victories.length,1);assert.deepEqual(point.victories[0].equipment,total.victories[0].equipment);assert.equal(point.victories[0].equipment.mainWeapons[0].id,'GuiTouBlade');
});
test('absent account signals use the old fallback, but absent equipment does not create an empty fake snapshot',async t=>{
 const x=await setup(t),s=x.session();await read(x,s,{});const first=await read(x,s,{ordinaryKills:1,inventory:inventory('IronBlade',9)});assert.equal(victories(first).length,1);assert.equal(victories(first)[0].equipment.mainWeapons[0].id,'IronBlade');
 await read(x,s,{ordinaryKills:1,accountRecords:account(2,1)});await x.save({ordinaryKills:1,accountRecords:account(3,1)});await s.update();await x.save({ordinaryKills:2,accountRecords:account(3,2)});const r=(await s.update()).report;assert.deepEqual(victories(r),victories(first));
});

test('malformed native event counters and corrupted local state fail explicitly, preserving the last report',async t=>{
 const x=await setup(t),s=x.session();await read(x,s,{accountRecords:{}});const good=await readFile(x.out);await x.save({accountRecords:account(-1,0)});await assert.rejects(s.update(),/VICTORY_STATE/);assert.deepEqual(await readFile(x.out),good);
 await writeFile(await x.stateFile(),'{}');await assert.rejects(x.session().update(),/VICTORY_READ_FAILED/);assert.deepEqual(await readFile(x.out),good);
 assert.equal(accountCombatRecords(null,3),null);assert.deepEqual(accountCombatRecords({BossRecord:{x:{Records:{'3':{AttemptCount:1}}}}},3),[{id:'x',attempts:1,kills:0}]);
});
test('native account values are signals only and never replace current-cycle public counters',async t=>{
 const x=await setup(t),s=x.session();await read(x,s,{accountRecords:account(90,50),ordinaryKills:1,ordinaryAttempts:3});
 await read(x,s,{accountRecords:account(91,50),ordinaryKills:1,ordinaryAttempts:3});
 const won=await read(x,s,{accountRecords:account(91,51),ordinaryKills:2,ordinaryAttempts:4});assert.equal(boss(won).kills,2);assert.equal(boss(won).attempts,4);assert.equal(victories(won)[0].kill,2);assert.equal(victories(won)[0].attempts,4);
});
test('complete local history remains available when only Toy storage capacity is exceeded',async t=>{
 const x=await setup(t);await x.save({ordinaryKills:500,inventory:inventory(),accountRecords:account(500,500)});await x.session().update();const file=await x.stateFile(),state=JSON.parse(await readFile(file,'utf8')),bucket=state.scopes[0];
 bucket.victories=Array.from({length:500},(_,i)=>({id:'ordinary',snapshot:{kill:i+1,attempts:i+1,bestTimeMs:1000,capturedAt:'2026-11-06T03:00:00Z',equipment:{mainWeapons:[{id:'GuiTouBlade',level:7}],shadowWeapons:[{id:'BrutalAxe',level:6}],medicines:[{id:'KuYe',level:0},{id:'Hulu',level:0}],accessories:Array.from({length:6},()=>({id:'AC_Attack',level:0}))}}}));await writeFile(file,JSON.stringify(state));const result=await x.session().update();assert.equal(result.cloudSize,null);assert.equal(victories(result.report).length,500);assert.equal(victories(JSON.parse(await readFile(x.out,'utf8'))).length,500);
});

test('captured engage equipment wins even when the slot kill is saved before the account kill flush',async t=>{
 const x=await setup(t),s=x.session();await read(x,s,{accountRecords:{}});await read(x,s,{accountRecords:account(1,0),inventory:inventory('GuiTouBlade',5)});
 const won=await read(x,s,{accountRecords:account(1,0),ordinaryKills:1,inventory:inventory('IronBlade',9)});assert.equal(victories(won)[0].equipment.mainWeapons[0].id,'GuiTouBlade');
 const flushed=await read(x,s,{accountRecords:account(1,1),ordinaryKills:1,inventory:inventory('IronBlade',10)});assert.deepEqual(victories(flushed),victories(won));
});
test('archived v2 history is restored exactly once and never overrides an existing snapshot of the same victory',async t=>{
 const x=await setup(t),s=x.session();await read(x,s,{accountRecords:account(1,1),ordinaryKills:1});const file=await x.stateFile(),state=JSON.parse(await readFile(file,'utf8'));
 const snapshot={kill:1,attempts:3,bestTimeMs:1000,capturedAt:'2026-11-06T03:00:00Z',equipment:{mainWeapons:[{id:'IronBlade',level:9}],shadowWeapons:[],medicines:[null,{id:null,level:null}],accessories:[]}};
 state.scopes[0].unverifiedVictories=[{id:'ordinary',snapshot}];await writeFile(file,JSON.stringify(state));const restored=(await x.session().update()).report;assert.deepEqual(victories(restored),[snapshot]);
 assert.deepEqual(victories((await x.session().update()).report),[snapshot]);
 const next=JSON.parse(await readFile(file,'utf8'));next.scopes[0].victories[0].snapshot.equipment.mainWeapons[0]={id:'GuiTouBlade',level:7};await writeFile(file,JSON.stringify(next));
 const preferred=(await x.session().update()).report;assert.equal(victories(preferred).length,1);assert.equal(victories(preferred)[0].equipment.mainWeapons[0].id,'GuiTouBlade');
});
