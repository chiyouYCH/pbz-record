import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, readFile, writeFile, rename, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import { createCipheriv } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { encodeStorage, decodeStorage } from '../../dist/report.js';
import path from 'node:path';
import { createSyncSession, assertOutputOutsideSave, readStableSave } from '../lib/sync.mjs';

test('output may not overwrite the original save or any file under its directory', () => {
  const root = path.join(os.tmpdir(), 'save-source');
  assert.throws(() => assertOutputOutsideSave(path.join(root, 'PBZSaveGame.sav'), path.join(root, 'PBZSaveGame.sav')), /UNSAFE_OUTPUT/);
  assert.throws(() => assertOutputOutsideSave(path.join(root, 'PBZSaveGame.sav'), path.join(root, 'sub', 'report.json')), /UNSAFE_OUTPUT/);
  assert.doesNotThrow(() => assertOutputOutsideSave(path.join(root, 'PBZSaveGame.sav'), path.join(os.tmpdir(), 'own-output', 'report.json')));
});

test('a file being written does not count as a stable snapshot', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'steam-toy-stability-'));
  try {
    const file = path.join(root, 'copy.sav');
    await writeFile(file, 'first');
    const pendingRead = readStableSave(file, 100);
    await new Promise(resolve => setTimeout(resolve, 30));
    await writeFile(file, 'different snapshot');
    await assert.rejects(pendingRead, /PBZ_SAVE_BUSY/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('junction/symlink output aliases cannot write into the original save directory', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'steam-toy-alias-'));
  try {
    const source = path.join(root, 'game-save'); await mkdir(source);
    const savePath = path.join(source, 'PBZSaveGame.sav'); await writeFile(savePath, 'original');
    const alias = path.join(root, 'alias'); await symlink(source, alias, 'junction');
    const session = createSyncSession({ savePath, outputPath: path.join(alias, 'report.json'), stableMs: 0 });
    await assert.rejects(session.update(), /PBZ_UNSAFE_OUTPUT/);
    assert.equal(await readFile(savePath, 'utf8'), 'original');
    await assert.rejects(readFile(path.join(source, 'report.json')), { code: 'ENOENT' });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('real save copies update automatically, deduplicate, and retain last good report on failures', {
  skip: !process.env.PBZ_SAMPLE_DIR && 'Set PBZ_SAMPLE_DIR to private main/early/empty.sav samples',
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'steam-toy-sync-'));
  try {
    const source = path.join(root, 'game-copy');
    await mkdir(source);
    const file = path.join(source, 'PBZSaveGame.sav');
    const outputPath = path.join(root, 'our-data', 'report.json');
    const fixture = name => path.join(process.env.PBZ_SAMPLE_DIR, name + '.sav');
    await copyFile(fixture('early'), file);
    const session = createSyncSession({ savePath: file, outputPath, buildId: '26266538', stableMs: 5 });
    const first = await session.update();
    assert.equal(first.changed, true);
    assert.equal((await session.update()).changed, false);
    // Exercise the game's typical temp-file + rename replacement without touching a real save.
    await copyFile(fixture('main'), file + '.new');
    await rename(file + '.new', file);
    const next = await session.update();
    assert.equal(next.changed, true);
    assert.equal(next.report.totalDeaths, 73);
    assert.equal(next.report.bosses.filter(b => b.kills > 0).length, 7);
    const good = await readFile(outputPath);
    await writeFile(file, 'PBZS partial save');
    await assert.rejects(session.update());
    assert.deepEqual(await readFile(outputPath), good);
    await copyFile(fixture('empty'), file);
    await assert.rejects(session.update());
    assert.deepEqual(await readFile(outputPath), good);
    await copyFile(fixture('main'), file);
    assert.equal((await session.update()).changed, false);
    assert.deepEqual(await readFile(outputPath), good);
  } finally { await rm(root, { recursive: true, force: true }); }
});


// Synthetic container lives only under the test temp directory. Production has no save writer.
function dragonSave(point, attempts, time, {kills, bestTimeMs, settled=false, completedPoints=[], gameSlot='AutoSave0', extraSlots=[], flowTags} = {}) {
  const document = {
    PBZGameSystem:{CycleCount:0,CycleCountSchema:2,DifficultModeByte:3,HasGameTime:time},
    EventPipeline:{
      FlowTags:flowTags??(point===null?[]:settled?[`lz.龙柱.触摸${point}`,`lz.龙柱.龙柱结算${point}`]:[`lz.龙柱.崩塌${point}`]),
      GlobalTags:[],ComponentInfoJson:{},
    },
    BossRecord:{ordinary:{Records:{'0_3':{AttemptCount:3,KillCount:1,BestTimeMs:1000}}},
      BP_Monster_MoTian_LongZhu_01:{Records:{'0_3':{AttemptCount:attempts,...(kills===undefined?{}:{KillCount:kills}),...(bestTimeMs===undefined?{}:{BestTimeMs:bestTimeMs})}}}},
  };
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
  const slots=[['__Advanced__',{LastContinueSlot:gameSlot}],[gameSlot,document],...extraSlots];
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

test('public sync observes new point attempts, persists across restart and sends the same records through Toy storage', async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-dragon-sync-'));
  try{
    const source=path.join(root,'game'),outputPath=path.join(root,'data','report.json');await mkdir(source);
    const savePath=path.join(source,'PBZSaveGame.sav');
    const session=createSyncSession({savePath,outputPath,buildId:'26266538',stableMs:0});
    async function update(point,attempts,time){await writeFile(savePath,dragonSave(point,attempts,time));return session.update();}
    assert.deepEqual((await update(1,30,100)).report.bosses.map(b=>b.id),['ordinary','BP_Monster_MoTian_LongZhu_01']);
    let report=(await update(1,31,110)).report;
    assert.deepEqual(report.bosses.at(-1),{id:'steamtoy_longzhu_point_1',name:null,attempts:1,kills:null,bestTimeMs:null});
    await update(2,31,120); // pre-fight point context does not add a report row
    report=(await update(2,32,130)).report;
    assert.deepEqual(report.bosses.slice(2).map(b=>[b.id,b.attempts]),[['steamtoy_longzhu_point_1',1],['steamtoy_longzhu_point_2',1]]);
    assert.deepEqual(decodeStorage(encodeStorage(report)),report);
    assert.equal((await session.update()).changed,false);
    const stateFiles=(await readdir(path.dirname(outputPath))).filter(n=>n.startsWith('dragon-records-'));
    assert.equal(stateFiles.length,1);
    const stateText=await readFile(path.join(path.dirname(outputPath),stateFiles[0]),'utf8');
    assert.ok(!stateText.includes(savePath));
    // New process/session must not assign an offline increment to its current point.
    await writeFile(savePath,dragonSave(2,33,140));
    const restarted=createSyncSession({savePath,outputPath,buildId:'26266538',stableMs:0});
    report=(await restarted.update()).report;
    assert.equal(report.bosses.at(-1).attempts,1);
    await writeFile(savePath,dragonSave(2,34,150));
    report=(await restarted.update()).report;
    assert.equal(report.bosses.at(-1).attempts,2);
    // A different save source cannot inherit observations through a shared output file.
    const otherDir=path.join(root,'other-game');await mkdir(otherDir);
    const otherPath=path.join(otherDir,'PBZSaveGame.sav');await writeFile(otherPath,dragonSave(1,34,150));
    const other=createSyncSession({savePath:otherPath,outputPath,buildId:'26266538',stableMs:0});
    assert.deepEqual((await other.update()).report.bosses.map(b=>b.id),['ordinary','BP_Monster_MoTian_LongZhu_01']);
    assert.equal((await readdir(path.dirname(outputPath))).filter(n=>n.startsWith('dragon-records-')).length,2);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('corrupt local observations and partial game saves preserve the last valid report',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-dragon-corrupt-'));
  try{
    const source=path.join(root,'game');await mkdir(source);
    const savePath=path.join(source,'PBZSaveGame.sav'),outputPath=path.join(root,'data','report.json');
    await writeFile(savePath,dragonSave(1,10,100));
    const session=createSyncSession({savePath,outputPath,buildId:'26266538',stableMs:0});await session.update();
    await writeFile(savePath,dragonSave(1,11,110));await session.update();
    const good=await readFile(outputPath);
    await writeFile(savePath,'PBZS half-written');await assert.rejects(session.update());
    assert.deepEqual(await readFile(outputPath),good);
    const filename=(await readdir(path.dirname(outputPath))).find(n=>n.startsWith('dragon-records-'));
    await writeFile(path.join(path.dirname(outputPath),filename),'bad JSON');
    await writeFile(savePath,dragonSave(1,12,120));
    const restarted=createSyncSession({savePath,outputPath,buildId:'26266538',stableMs:0});
    await assert.rejects(restarted.update(),/PBZ_OBSERVATION_READ_FAILED/);
    assert.deepEqual(await readFile(outputPath),good);
    assert.equal(await readFile(path.join(path.dirname(outputPath),filename),'utf8'),'bad JSON');
  }finally{await rm(root,{recursive:true,force:true});}
});


test('public sync records the first fight at a new point when context and count arrive together', async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-dragon-first-point-'));
  try{
    const source=path.join(root,'game');await mkdir(source);
    const savePath=path.join(source,'PBZSaveGame.sav'),outputPath=path.join(root,'data','report.json');
    await writeFile(savePath,dragonSave(1,20,100));
    const session=createSyncSession({savePath,outputPath,buildId:'26266538',stableMs:0});
    await session.update();
    // The native point flow changes context before the engaged counter is saved;
    // no separate pre-fight save at point 2 is required.
    await writeFile(savePath,dragonSave(2,21,110));
    const report=(await session.update()).report;
    assert.deepEqual(report.bosses.slice(2),[{id:'steamtoy_longzhu_point_2',name:null,attempts:1,kills:null,bestTimeMs:null}]);
    assert.deepEqual(JSON.parse(await readFile(outputPath,'utf8')),report);
    assert.equal((await session.update()).changed,false);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('public sync retries a report write failure after persisting observations without duplicating the attempt', async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-dragon-report-retry-'));
  try{
    const source=path.join(root,'game');await mkdir(source);
    const savePath=path.join(source,'PBZSaveGame.sav'),outputPath=path.join(root,'data','report.json');
    await writeFile(savePath,dragonSave(1,20,100));
    const session=createSyncSession({savePath,outputPath,buildId:'26266538',stableMs:0});
    await session.update();
    const stateFile=(await readdir(path.dirname(outputPath))).find(name=>name.startsWith('dragon-records-'));
    const statePath=path.join(path.dirname(outputPath),stateFile);
    await rm(outputPath);await mkdir(outputPath);
    await writeFile(savePath,dragonSave(1,21,110));
    await assert.rejects(session.update(),error=>['EISDIR','ENOTEMPTY','EPERM','EACCES'].includes(error.code));
    const persisted=JSON.parse(await readFile(statePath,'utf8'));
    assert.equal(persisted.scopes[0].points[0].attempts,1);
    await rm(outputPath,{recursive:true});
    const report=(await session.update()).report;
    assert.equal(report.bosses.at(-1).attempts,1);
    assert.deepEqual(JSON.parse(await readFile(outputPath,'utf8')),report);
    assert.equal((await session.update()).changed,false);
    await writeFile(savePath,dragonSave(1,22,120));
    assert.equal((await session.update()).report.bosses.at(-1).attempts,2);
  }finally{await rm(root,{recursive:true,force:true});}
});


test('public sync migrates calibrated version-1 attempts and retains the first native creek victory through cloud storage and restarts',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-dragon-v1-victory-'));
  try{
    const source=path.join(root,'game');await mkdir(source);
    const savePath=path.join(source,'PBZSaveGame.sav'),outputPath=path.join(root,'data','report.json');
    const options={savePath,outputPath,buildId:'26266538',stableMs:0};
    await writeFile(savePath,dragonSave(1,37,44751));
    await createSyncSession(options).update();
    const filename=(await readdir(path.dirname(outputPath))).find(n=>n.startsWith('dragon-records-'));
    const statePath=path.join(path.dirname(outputPath),filename);
    // This is the deployed v1 shape, including the user's explicitly corrected 36+1 split.
    const legacy={version:1,activeScope:'0_3',scopes:[{
      scope:'0_3',startedAt:'2026-10-31T12:55:40.087Z',updatedAt:'2026-10-31T13:39:19.236Z',
      highWaterAttemptCount:37,lastAttemptCount:37,lastGameTimeSeconds:44751,lastPoint:null,
      points:[{point:1,attempts:36},{point:2,attempts:1},{point:3,attempts:0},{point:4,attempts:0},{point:5,attempts:0}],
    }]};
    await writeFile(statePath,JSON.stringify(legacy));
    await writeFile(savePath,dragonSave(1,37,44800,{kills:1,bestTimeMs:334032,settled:true}));
    const session=createSyncSession(options);
    const report=(await session.update()).report;
    const dragons=report.bosses.filter(b=>b.id.startsWith('steamtoy_longzhu_point_'));
    assert.deepEqual(dragons,[
      {id:'steamtoy_longzhu_point_1',name:null,attempts:36,kills:1,bestTimeMs:334032},
      {id:'steamtoy_longzhu_point_2',name:null,attempts:1,kills:null,bestTimeMs:null},
    ]);
    assert.deepEqual(report.bosses[0],{id:'ordinary',name:null,attempts:3,kills:1,bestTimeMs:1000});
    assert.deepEqual(decodeStorage(encodeStorage(report)),report);
    assert.equal((await session.update()).changed,false);
    const persisted=JSON.parse(await readFile(statePath,'utf8'));
    assert.equal(persisted.version,3);
    assert.deepEqual(persisted.scopes[0].points.map(p=>p.attempts),[36,1,0,0,0]);
    const restarted=createSyncSession(options);
    assert.deepEqual((await restarted.update()).report.bosses,report.bosses);
    assert.equal((await restarted.update()).changed,false);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('public sync attributes a new forest victory without copying the unchanged creek global best',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-dragon-forest-victory-'));
  try{
    const source=path.join(root,'game');await mkdir(source);
    const savePath=path.join(source,'PBZSaveGame.sav'),outputPath=path.join(root,'data','report.json');
    const options={savePath,outputPath,buildId:'26266538',stableMs:0};
    const session=createSyncSession(options);
    await writeFile(savePath,dragonSave(1,30,100));await session.update();
    await writeFile(savePath,dragonSave(1,31,110));await session.update();
    await writeFile(savePath,dragonSave(1,31,120,{kills:1,bestTimeMs:334032,settled:true}));
    let report=(await session.update()).report;
    assert.deepEqual(report.bosses.at(-1),{id:'steamtoy_longzhu_point_1',name:null,attempts:1,kills:1,bestTimeMs:334032});
    // The old creek completion remains in the save while a new point-2 combat runs.
    await writeFile(savePath,dragonSave(2,32,130,{kills:1,bestTimeMs:334032,completedPoints:[1]}));
    await session.update();
    await writeFile(savePath,dragonSave(2,32,140,{kills:2,bestTimeMs:334032,completedPoints:[1]}));
    report=(await session.update()).report;
    const dragons=report.bosses.filter(b=>b.id.startsWith('steamtoy_longzhu_point_'));
    assert.deepEqual(dragons,[
      {id:'steamtoy_longzhu_point_1',name:null,attempts:1,kills:1,bestTimeMs:334032},
      {id:'steamtoy_longzhu_point_2',name:null,attempts:1,kills:1,bestTimeMs:null},
    ]);
    assert.deepEqual(decodeStorage(encodeStorage(report)),report);
    assert.equal((await session.update()).changed,false);
    assert.deepEqual((await createSyncSession(options).update()).report.bosses,report.bosses);
  }finally{await rm(root,{recursive:true,force:true});}
});


test('all five points preserve attributable victories through public sync, restarts and Toy storage without inventing independent times',async t=>{
  for(const point of [1,2,3,4,5])await t.test(`point ${point}: first win, improved win, slow repeat and retained recorded bests`,async()=>{
    const root=await mkdtemp(path.join(os.tmpdir(),`steamtoy-dragon-point-${point}-`));
    try{
      const source=path.join(root,'game');await mkdir(source);
      const savePath=path.join(source,'PBZSaveGame.sav'),outputPath=path.join(root,'data','report.json');
      const options={savePath,outputPath,buildId:'26266538',stableMs:0};
      const anchor=point===1?2:1;
      const ordinary={id:'ordinary',name:null,attempts:3,kills:1,bestTimeMs:1000};
      const id=p=>`steamtoy_longzhu_point_${p}`;
      let session=createSyncSession(options),lastReport;
      async function save(location,attempts,time,stats={}){
        const bytes=dragonSave(location,attempts,time,stats);
        await writeFile(savePath,bytes);
        await session.update();
        assert.deepEqual(await readFile(savePath),bytes,'the public reader cannot modify the synthetic source');
        lastReport=JSON.parse(await readFile(outputPath,'utf8'));
        assert.deepEqual(lastReport.bosses[0],ordinary,'ordinary native records stay intact');
        assert.deepEqual(decodeStorage(encodeStorage(lastReport)),lastReport,'all measurements survive the public Toy contract');
        assert.equal((await session.update()).changed,false,'repeated identical source cannot add a victory');
        return lastReport;
      }
      async function restart(){
        const expected=lastReport.bosses;
        const filename=(await readdir(path.dirname(outputPath))).find(n=>n.startsWith('dragon-records-'));
        const persisted=JSON.parse(await readFile(path.join(path.dirname(outputPath),filename),'utf8'));
        const persistedRows=persisted.scopes.find(s=>s.scope===persisted.activeScope).points
          .filter(p=>p.attempts>0||p.kills>0)
          .map(p=>({id:id(p.point),name:null,attempts:p.attempts,kills:p.kills,bestTimeMs:p.bestTimeMs}));
        assert.deepEqual(persistedRows,expected.slice(2),'local state retains every recorded location best');
        session=createSyncSession(options);
        const restartedReport=(await session.update()).report;
        assert.deepEqual(restartedReport.bosses,expected,'new process/session preserves the persisted counters and location bests');
        assert.deepEqual(decodeStorage(encodeStorage(restartedReport)),restartedReport,'restarted location bests survive Toy storage');
        assert.equal((await session.update()).changed,false);
      }
      const row=p=>lastReport.bosses.find(b=>b.id===id(p));
      await save(anchor,30,100);
      await save(anchor,31,110);
      await save(anchor,31,120,{kills:1,bestTimeMs:300000,settled:true});
      assert.deepEqual(row(anchor),{id:id(anchor),name:null,attempts:1,kills:1,bestTimeMs:300000});
      await restart();

      // A 500000 ms first win at the target point is slower than the prior global
      // best. Its duration is intentionally absent from the native snapshot:
      // the reader must retain the victory but cannot manufacture a point time.
      await save(point,32,130,{kills:1,bestTimeMs:300000,completedPoints:[anchor]});
      await save(point,32,140,{kills:2,bestTimeMs:300000,settled:point%2===0,completedPoints:[anchor]});
      assert.deepEqual(row(point),{id:id(point),name:null,attempts:1,kills:1,bestTimeMs:null});
      assert.deepEqual(row(anchor),{id:id(anchor),name:null,attempts:1,kills:1,bestTimeMs:300000});
      // A later settlement snapshot for the same kill is not another victory.
      await save(point,32,145,{kills:2,bestTimeMs:300000,settled:true,completedPoints:[anchor]});
      assert.equal(row(point).kills,1);
      await restart();

      await save(point,33,150,{kills:2,bestTimeMs:300000,completedPoints:[anchor,point]});
      await save(point,33,160,{kills:3,bestTimeMs:200000,settled:true,completedPoints:[anchor,point]});
      assert.deepEqual(row(point),{id:id(point),name:null,attempts:2,kills:2,bestTimeMs:200000});
      assert.equal(row(anchor).bestTimeMs,300000,'the new global time belongs only to its actual winner');
      await restart();

      await save(point,34,170,{kills:3,bestTimeMs:200000,completedPoints:[anchor,point]});
      await save(point,34,180,{kills:4,bestTimeMs:200000,settled:true,completedPoints:[anchor,point]});
      assert.deepEqual(row(point),{id:id(point),name:null,attempts:3,kills:3,bestTimeMs:200000});
      await restart();

      // A slower global run cannot reveal a newer point-specific duration.
      // Preserve the previously observed 300000 ms rather than copying the
      // other location's 200000 ms or discarding the stored measurement.
      await save(anchor,35,190,{kills:4,bestTimeMs:200000,completedPoints:[anchor,point]});
      await save(anchor,35,200,{kills:5,bestTimeMs:200000,settled:true,completedPoints:[anchor,point]});
      assert.deepEqual(row(anchor),{id:id(anchor),name:null,attempts:2,kills:2,bestTimeMs:300000});
      assert.deepEqual(row(point),{id:id(point),name:null,attempts:3,kills:3,bestTimeMs:200000});
      assert.equal(lastReport.bosses.length,4);
      assert.equal(lastReport.bosses.slice(2).reduce((n,b)=>n+b.kills,0),5);
      await restart();

      // A new native global best without a winner location cannot replace or
      // erase either known location best, even after persistence and restart.
      await save(null,36,210,{kills:6,bestTimeMs:100000,completedPoints:[anchor,point]});
      assert.equal(row(anchor).bestTimeMs,300000);
      assert.equal(row(point).bestTimeMs,200000);
      assert.equal(lastReport.bosses.slice(2).reduce((n,b)=>n+b.kills,0),5,'the unlocated victory remains unassigned');
      await restart();

      // Seeing that same global value in a later identified victory does not
      // establish ownership of the earlier 100000 ms run.
      await save(point,37,220,{kills:6,bestTimeMs:100000,completedPoints:[anchor,point]});
      await save(point,37,230,{kills:7,bestTimeMs:100000,settled:true,completedPoints:[anchor,point]});
      assert.deepEqual(row(point),{id:id(point),name:null,attempts:4,kills:4,bestTimeMs:200000});
      assert.equal(row(anchor).bestTimeMs,300000);
      await restart();

      // Only a newly improved global time with a confirmed winning location
      // updates that location; every other recorded best remains available.
      await save(point,38,240,{kills:7,bestTimeMs:100000,completedPoints:[anchor,point]});
      await save(point,38,250,{kills:8,bestTimeMs:80000,settled:true,completedPoints:[anchor,point]});
      assert.deepEqual(row(point),{id:id(point),name:null,attempts:5,kills:5,bestTimeMs:80000});
      assert.deepEqual(row(anchor),{id:id(anchor),name:null,attempts:2,kills:2,bestTimeMs:300000});
      await restart();
    }finally{await rm(root,{recursive:true,force:true});}
  });
});


test('all five points retain a first victory saved atomically without a separate pre-fight point snapshot',async t=>{
  for(const point of [1,2,3,4,5])await t.test(`atomic first victory at point ${point}`,async()=>{
    const root=await mkdtemp(path.join(os.tmpdir(),`steamtoy-dragon-atomic-point-${point}-`));
    try{
      const source=path.join(root,'game');await mkdir(source);
      const savePath=path.join(source,'PBZSaveGame.sav'),outputPath=path.join(root,'data','report.json');
      const options={savePath,outputPath,buildId:'26266538',stableMs:0};
      const session=createSyncSession(options);
      await writeFile(savePath,dragonSave(null,30,100));await session.update();
      // The game may persist engaged and defeated counters together only after
      // settlement has consumed the combat cache. No intermediate point save exists.
      const raw=dragonSave(point,31,110,{kills:1,bestTimeMs:point*10000+1234,settled:true});
      await writeFile(savePath,raw);
      const report=(await session.update()).report;
      assert.deepEqual(report.bosses,[
        {id:'ordinary',name:null,attempts:3,kills:1,bestTimeMs:1000},
        {id:'BP_Monster_MoTian_LongZhu_01',name:null,attempts:31,kills:1,bestTimeMs:point*10000+1234},
        {id:`steamtoy_longzhu_point_${point}`,name:null,attempts:1,kills:1,bestTimeMs:point*10000+1234},
      ]);
      assert.deepEqual(await readFile(savePath),raw);
      assert.deepEqual(decodeStorage(encodeStorage(report)),report);
      assert.equal((await session.update()).changed,false);
      const restarted=createSyncSession(options);
      assert.deepEqual((await restarted.update()).report.bosses,report.bosses);
      assert.equal((await restarted.update()).changed,false);
      const filename=(await readdir(path.dirname(outputPath))).find(n=>n.startsWith('dragon-records-'));
      assert.equal(JSON.parse(await readFile(path.join(path.dirname(outputPath),filename),'utf8')).version,3);
    }finally{await rm(root,{recursive:true,force:true});}
  });
});

test('opening the helper mid-fight records later victories at all five points without inventing complete attempt totals',async t=>{
  for(const point of [1,2,3,4,5])await t.test(`mid-fight start at point ${point}`,async()=>{
    const root=await mkdtemp(path.join(os.tmpdir(),`steamtoy-dragon-midfight-point-${point}-`));
    try{
      const source=path.join(root,'game');await mkdir(source);
      const savePath=path.join(source,'PBZSaveGame.sav'),outputPath=path.join(root,'data','report.json');
      const options={savePath,outputPath,buildId:'26266538',stableMs:0};
      let session=createSyncSession(options),lastReport;
      async function save(attempts,time,stats){
        const raw=dragonSave(point,attempts,time,stats);await writeFile(savePath,raw);
        await session.update();lastReport=JSON.parse(await readFile(outputPath,'utf8'));
        assert.deepEqual(await readFile(savePath),raw);
        assert.deepEqual(decodeStorage(encodeStorage(lastReport)),lastReport);
        assert.equal((await session.update()).changed,false);
        return lastReport.bosses.find(b=>b.id===`steamtoy_longzhu_point_${point}`);
      }
      async function restart(){
        const expected=lastReport.bosses;
        session=createSyncSession(options);
        assert.deepEqual((await session.update()).report.bosses,expected);
        assert.equal((await session.update()).changed,false);
      }
      await save(30,100,{}); // the current attempt started before this new helper session
      assert.equal(lastReport.bosses.length,2);
      assert.deepEqual(await save(30,110,{kills:1,bestTimeMs:10000,settled:true}),
        {id:`steamtoy_longzhu_point_${point}`,name:null,attempts:null,kills:1,bestTimeMs:10000});
      await restart();

      // These two new failed attempts are observable, but cannot retroactively
      // make the missing complete total exact. Unknown must not become 1 or 2.
      assert.equal((await save(31,120,{kills:1,bestTimeMs:10000})).attempts,null);
      await restart();
      assert.equal((await save(32,130,{kills:1,bestTimeMs:10000})).attempts,null);
      await restart();
      assert.deepEqual(await save(32,140,{kills:2,bestTimeMs:5000,settled:true}),
        {id:`steamtoy_longzhu_point_${point}`,name:null,attempts:null,kills:2,bestTimeMs:5000});
      await restart();
      assert.equal((await save(33,150,{kills:2,bestTimeMs:5000})).attempts,null);
      assert.deepEqual(lastReport.bosses[0],{id:'ordinary',name:null,attempts:3,kills:1,bestTimeMs:1000});
      await restart();
      const filename=(await readdir(path.dirname(outputPath))).find(n=>n.startsWith('dragon-records-'));
      const state=JSON.parse(await readFile(path.join(path.dirname(outputPath),filename),'utf8'));
      assert.equal(state.version,3);assert.equal(state.scopes[0].points[point-1].attempts,null);
    }finally{await rm(root,{recursive:true,force:true});}
  });
});


test('a missed old-point settlement cannot attach its victory and time to a newly started point in public sync',async t=>{
  for(const [before,after]of [[1,2],[2,3],[3,4],[4,5]])await t.test(`missed settlement across point ${before} to ${after}`,async()=>{
    const root=await mkdtemp(path.join(os.tmpdir(),`steamtoy-dragon-gap-${before}-${after}-`));
    try{
      const source=path.join(root,'game');await mkdir(source);
      const savePath=path.join(source,'PBZSaveGame.sav'),outputPath=path.join(root,'data','report.json');
      const options={savePath,outputPath,buildId:'26266538',stableMs:0};
      const session=createSyncSession(options);
      await writeFile(savePath,dragonSave(null,0,100,{kills:0}));await session.update();
      await writeFile(savePath,dragonSave(before,1,110,{kills:0}));await session.update();
      // The former point was won, but its settlement save was not observed.
      // The next observed file is already the new point's engaged attempt:
      // counter+1 and kill+1 together do not prove the new point won instantly.
      const raw=dragonSave(after,2,120,{kills:1,bestTimeMs:90000});
      await writeFile(savePath,raw);
      const report=(await session.update()).report;
      assert.deepEqual(report.bosses,[
        {id:'ordinary',name:null,attempts:3,kills:1,bestTimeMs:1000},
        {id:'BP_Monster_MoTian_LongZhu_01',name:null,attempts:2,kills:1,bestTimeMs:90000},
        {id:`steamtoy_longzhu_point_${before}`,name:null,attempts:1,kills:null,bestTimeMs:null},
        {id:`steamtoy_longzhu_point_${after}`,name:null,attempts:1,kills:null,bestTimeMs:null},
      ]);
      assert.deepEqual(await readFile(savePath),raw);
      assert.deepEqual(decodeStorage(encodeStorage(report)),report);
      assert.equal((await session.update()).changed,false);
      const restarted=createSyncSession(options);
      assert.deepEqual((await restarted.update()).report.bosses,report.bosses);
      assert.equal((await restarted.update()).changed,false);
    }finally{await rm(root,{recursive:true,force:true});}
  });
});


test('a mid-fight baseline with no remembered attempt cannot assign a combined old win and new combat to the new point',async t=>{
  for(const [before,after]of [[1,2],[2,3],[3,4],[4,5]])await t.test(`no remembered attempt across point ${before} to ${after}`,async()=>{
    const root=await mkdtemp(path.join(os.tmpdir(),`steamtoy-dragon-baseline-gap-${before}-${after}-`));
    try{
      const source=path.join(root,'game');await mkdir(source);
      const savePath=path.join(source,'PBZSaveGame.sav'),outputPath=path.join(root,'data','report.json');
      const options={savePath,outputPath,buildId:'26266538',stableMs:0};
      const session=createSyncSession(options);
      // The older combat was already underway when this helper started. This
      // first baseline must not count that attempt or assume a known pending win.
      await writeFile(savePath,dragonSave(before,10,100,{kills:0}));await session.update();
      const raw=dragonSave(after,11,110,{kills:1,bestTimeMs:90000});
      await writeFile(savePath,raw);
      const report=(await session.update()).report;
      assert.deepEqual(report.bosses,[
        {id:'ordinary',name:null,attempts:3,kills:1,bestTimeMs:1000},
        {id:'BP_Monster_MoTian_LongZhu_01',name:null,attempts:11,kills:1,bestTimeMs:90000},
        {id:`steamtoy_longzhu_point_${after}`,name:null,attempts:1,kills:null,bestTimeMs:null},
      ]);
      assert.deepEqual(await readFile(savePath),raw);
      assert.deepEqual(decodeStorage(encodeStorage(report)),report);
      assert.equal((await session.update()).changed,false);
      const restarted=createSyncSession(options);
      assert.deepEqual((await restarted.update()).report.bosses,report.bosses);
      assert.equal((await restarted.update()).changed,false);
    }finally{await rm(root,{recursive:true,force:true});}
  });
});


test('fixed save views use their own native dragon record without borrowing or changing active observations', async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-dragon-fixed-view-'));
  try{
    const source=path.join(root,'game');await mkdir(source);
    const savePath=path.join(source,'PBZSaveGame.sav'),outputPath=path.join(root,'data','report.json');
    const fixed={PBZGameSystem:{CycleCount:0,CycleCountSchema:2,DifficultModeByte:3,HasGameTime:10},
      EventPipeline:{FlowTags:['lz.龙柱.崩塌2']},BossRecord:{BP_Monster_MoTian_LongZhu_01:{Records:{'0_3':{AttemptCount:1}}}}};
    const extraSlots=[['ManualSave0',fixed],['AutoSave2',fixed]];
    await writeFile(savePath,dragonSave(1,30,100,{extraSlots}));
    const options={savePath,outputPath,stableMs:0},active=createSyncSession(options);await active.update();
    await writeFile(savePath,dragonSave(1,31,110,{extraSlots}));
    assert.equal((await active.update()).report.bosses.at(-1).attempts,1);
    const stateFile=path.join(root,'data',(await readdir(path.join(root,'data'))).find(n=>n.startsWith('dragon-records-')));
    const stateBefore=await readFile(stateFile);
    for(const slotName of ['ManualSave0','AutoSave2']){
      const report=(await createSyncSession({...options,slotName}).update()).report;
      assert.equal(report.slot,slotName);
      assert.deepEqual(report.bosses,[{id:'BP_Monster_MoTian_LongZhu_01',name:null,attempts:1,kills:null,bestTimeMs:null,victories:[]}]);
      assert.match(report.progressId,/^snapshot-/);assert.equal(report.history.length,1);
      assert.deepEqual(await readFile(stateFile),stateBefore);
      assert.deepEqual(decodeStorage(encodeStorage(report)),report);
    }
    // A manual continue pointer is also a saved snapshot, not an autosave lineage.
    await writeFile(savePath,dragonSave(2,2,20,{gameSlot:'ManualSave0'}));
    let report=(await active.update()).report;
    assert.equal(report.bosses.at(-1).id,'BP_Monster_MoTian_LongZhu_01');
    assert.equal(report.bosses.at(-1).attempts,2);
    assert.deepEqual(await readFile(stateFile),stateBefore);
    // Returning to the current automatic progress must not attribute intervening activity.
    await writeFile(savePath,dragonSave(1,32,120));report=(await active.update()).report;
    assert.equal(report.bosses.at(-1).attempts,1);
    await writeFile(savePath,dragonSave(1,33,130));report=(await active.update()).report;
    assert.equal(report.bosses.at(-1).attempts,2);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('automatic save rotation retains one active dragon observation chain',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-dragon-rotation-'));
  try{
    const source=path.join(root,'game');await mkdir(source);
    const savePath=path.join(source,'PBZSaveGame.sav'),outputPath=path.join(root,'data','report.json');
    const session=createSyncSession({savePath,outputPath,stableMs:0});
    await writeFile(savePath,dragonSave(1,30,100));await session.update();
    await writeFile(savePath,dragonSave(1,31,110,{gameSlot:'AutoSave1'}));
    assert.equal((await session.update()).report.bosses.at(-1).attempts,1);
    await writeFile(savePath,dragonSave(1,32,120,{gameSlot:'AutoSave2'}));
    assert.equal((await session.update()).report.bosses.at(-1).attempts,2);
    assert.equal((await readdir(path.dirname(outputPath))).filter(n=>n.startsWith('dragon-records-')).length,1);
  }finally{await rm(root,{recursive:true,force:true});}
});


test('public sync repairs a consumed forest first victory when actor completion arrives later, including restart and Toy storage',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-forest-late-source-'));
  try{
    const source=path.join(root,'game');await mkdir(source);
    const savePath=path.join(source,'PBZSaveGame.sav'),outputPath=path.join(root,'data','report.json');
    const options={savePath,outputPath,stableMs:0};let session=createSyncSession(options);
    async function save(location,attempts,time,details){await writeFile(savePath,dragonSave(location,attempts,time,details));return session.update();}
    await save(1,30,100,{kills:0});
    await save(1,31,110,{kills:0});
    await save(1,31,120,{kills:1,bestTimeMs:334032,settled:true});
    await save(2,32,130,{kills:1,bestTimeMs:334032,completedPoints:[1]});
    // Native counter and cached settlement reach disk before source actor completion.
    await writeFile(savePath,dragonSave(2,32,140,{kills:2,bestTimeMs:245459,completedPoints:[1],flowTags:['lz.龙柱.触摸2','lz.龙柱.龙柱结算2']}));
    let report=(await session.update()).report;
    assert.equal(report.bosses.at(-1).kills,null);
    await writeFile(savePath,dragonSave(2,32,141,{kills:2,bestTimeMs:245459,settled:true,completedPoints:[1]}));
    report=(await session.update()).report;
    assert.deepEqual(report.bosses.at(-1),{id:'steamtoy_longzhu_point_2',name:null,attempts:1,kills:1,bestTimeMs:245459});
    assert.deepEqual(decodeStorage(encodeStorage(report)),report);
    session=createSyncSession(options);
    assert.deepEqual((await session.update()).report.bosses,report.bosses);
    assert.equal((await session.update()).changed,false);
  }finally{await rm(root,{recursive:true,force:true});}
});


test('new installs retain the complete native dragon history beside newly observed locations',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-dragon-total-'));
  try{
    const source=path.join(root,'game');await mkdir(source);
    const savePath=path.join(source,'PBZSaveGame.sav'),outputPath=path.join(root,'data','report.json');
    const options={savePath,outputPath,stableMs:0},session=createSyncSession(options);
    const totalId='BP_Monster_MoTian_LongZhu_01',pointId='steamtoy_longzhu_point_2';
    const first=dragonSave(2,100,100,{kills:8,bestTimeMs:120000});
    await writeFile(savePath,first);
    let report=(await session.update()).report;
    assert.deepEqual(report.bosses.find(b=>b.id===totalId),{id:totalId,name:null,attempts:100,kills:8,bestTimeMs:120000});
    assert.equal(report.bosses.filter(b=>b.id.startsWith('steamtoy_longzhu_point_')).length,0,'historical locations are not invented');
    await writeFile(savePath,dragonSave(2,101,110,{kills:8,bestTimeMs:120000}));
    report=(await session.update()).report;
    assert.equal(report.bosses.find(b=>b.id===totalId).attempts,101);
    assert.deepEqual(report.bosses.find(b=>b.id===pointId),{id:pointId,name:null,attempts:1,kills:null,bestTimeMs:null});
    const victory=dragonSave(2,101,120,{kills:9,bestTimeMs:90000,settled:true});
    await writeFile(savePath,victory);report=(await session.update()).report;
    assert.deepEqual(report.bosses.find(b=>b.id===totalId),{id:totalId,name:null,attempts:101,kills:9,bestTimeMs:90000});
    assert.deepEqual(report.bosses.find(b=>b.id===pointId),{id:pointId,name:null,attempts:1,kills:1,bestTimeMs:90000});
    assert.deepEqual(decodeStorage(encodeStorage(report)),report);
    assert.deepEqual((await createSyncSession(options).update()).report.bosses,report.bosses);
    assert.deepEqual(await readFile(savePath),victory,'game save remains read only');
  }finally{await rm(root,{recursive:true,force:true});}
});


test('public sync recovers a late new-region completion after its attempt and kill were consumed, without rewriting native history',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'steamtoy-dragon-third-region-'));
  try{
    const source=path.join(root,'game'),outputPath=path.join(root,'data','report.json');await mkdir(source);
    const savePath=path.join(source,'PBZSaveGame.sav');
    let session=createSyncSession({savePath,outputPath,stableMs:0});
    async function save(location,attempts,time,details){await writeFile(savePath,dragonSave(location,attempts,time,details));return session.update();}
    await save(null,49,100,{kills:0});
    await save(1,50,110,{kills:1,bestTimeMs:334032,settled:true});
    await save(2,51,120,{kills:2,bestTimeMs:245459,settled:true,completedPoints:[1]});
    // Counters persist first; no point context and no winning-attempt observation.
    await save(null,52,130,{kills:3,bestTimeMs:181086,completedPoints:[2],flowTags:[]});
    const raw=dragonSave(4,52,131,{kills:3,bestTimeMs:181086,settled:true,completedPoints:[2]});
    await writeFile(savePath,raw);
    const report=(await session.update()).report;
    const regional=report.bosses.filter(b=>b.id.startsWith('steamtoy_longzhu_point_'));
    assert.deepEqual(regional,[{id:'steamtoy_longzhu_point_1',name:null,attempts:1,kills:1,bestTimeMs:334032},{id:'steamtoy_longzhu_point_2',name:null,attempts:1,kills:1,bestTimeMs:245459},{id:'steamtoy_longzhu_point_4',name:null,attempts:null,kills:1,bestTimeMs:181086}]);
    assert.equal(report.bosses.find(b=>b.id==='BP_Monster_MoTian_LongZhu_01').kills,3);
    assert.deepEqual(decodeStorage(encodeStorage(report)),report);
    assert.deepEqual(await readFile(savePath),raw);
    session=createSyncSession({savePath,outputPath,stableMs:0});
    assert.deepEqual((await session.update()).report.bosses,report.bosses);
    assert.equal((await session.update()).changed,false);
    assert.deepEqual(await readFile(savePath),raw);
  }finally{await rm(root,{recursive:true,force:true});}
});
