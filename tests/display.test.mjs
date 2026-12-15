import test from 'node:test';
import assert from 'node:assert/strict';
import {bossName,difficultyLabel,recordSummary} from '../dist/display.js';
import {bossArt,bossInfo,BOSS_CATALOG} from '../dist/boss-art.js';
import {equipmentInfo} from '../dist/equipment-catalog.js';
import {existsSync} from 'node:fs';
import {demoReport,encodeStorage,decodeStorage} from '../dist/report.js';
import {posterPages} from '../dist/poster.js';

test('phase records remain separate; attempts never imply deaths or kills',()=>{
  const bosses=[{id:'BP_Monster_HookMan',attempts:37,kills:1},{id:'BP_Monster_HookMan_P2',attempts:2,kills:1},{id:'unmapped',attempts:3,kills:null}];
  const summary=recordSummary(bosses);
  assert.equal(summary.cleared,2);assert.equal(summary.pending,1);assert.equal(summary.mostAttempted,bosses[0]);
  assert.notEqual(bossName(bosses[0]),bossName(bosses[1]));
});
test('unknown and zero measurements retain their meaning',()=>{
  assert.deepEqual(recordSummary([]),{cleared:0,pending:0,mostAttempted:null});
  assert.equal(recordSummary([{attempts:null,kills:null}]).mostAttempted,null);
  assert.equal(recordSummary([{attempts:0,kills:0}]).mostAttempted.attempts,0);
  assert.equal(difficultyLabel(null),'难度未知');assert.equal(difficultyLabel('难度代码 3'),'逆天者');
});
test('unknown boss has no invented artwork',()=>{
  assert.equal(bossArt('BP_Monster_UnreleasedUnknown'),null);
  assert.equal(bossArt('unmapped'),null);
  assert.match(bossArt('BP_Monster_HookMan').src,/^\.\/assets\/bosses\//);
});

test('official difficulty labels preserve unconfirmed internal modes',()=>{
  assert.deepEqual([1,2,3,4].map(code=>difficultyLabel(`难度代码 ${code}`)),['入阵者','破局者','逆天者','六十六天']);
  assert.equal(difficultyLabel('难度代码 0'),'难度未识别');
  assert.equal(difficultyLabel('难度代码 5'),'难度未识别');
});

// Render-ID coverage describes verified mappings; it is not a total of unique required fights.
test('all 82 verified Boss record IDs retain independent names, storage and poster entries',()=>{
  const ids=[...BOSS_CATALOG.map(boss=>boss.id),
    'BP_Monster_MoTian_LongZhu_02','BP_Monster_MoTian_LongZhu_03','BP_Monster_MoTian_LongZhu_04',
    'BP_Monster_EMei_Sword_JianZhen','BP_Monster_HookMan','BP_Monster_YuCong','BP_Monster_IronMaskMan_Boss'];
  assert.equal(new Set(ids).size,82);
  for(const id of ids){
    assert.equal(bossInfo(id)?.id,id);
    assert.equal(bossInfo(id)?.nativeBoss,true);
    assert.ok(bossName({id,name:null}).trim());
    assert.ok(existsSync(new URL('../dist/'+bossArt(id).src,import.meta.url)));
  }
  const bosses=ids.map((id,i)=>({id,name:null,attempts:i+1,kills:1,bestTimeMs:(i+1)*1000}));
  const report={...demoReport(0),source:'local-save',bosses};
  const restored=decodeStorage(encodeStorage(report));
  assert.deepEqual(restored.bosses,bosses);
  assert.equal(recordSummary(restored.bosses).cleared,82);
  const pages=posterPages(restored,ids);
  assert.deepEqual(pages.map(page=>page.length),[...Array(10).fill(8),2]);
  assert.deepEqual(pages.flat(),bosses);
  const pursuit=['BP_Monster_HookMan_HorseCartCombat','BP_Monster_HookMan','BP_Monster_HookMan_P2'];
  assert.equal(new Set(pursuit.map(id=>bossName({id,name:null}))).size,3);
  assert.deepEqual(posterPages(restored,pursuit).flat().map(boss=>boss.id),pursuit);
  assert.equal(bossInfo('BP_Monster_DaTouWaWa_WuWuWu_Special').nativeBoss,false);
  assert.ok(!ids.includes('BP_Monster_DaTouWaWa_WuWuWu_Special'));
});


test('the live save medicine ID Kuye resolves to the verified KuYe artwork and name',()=>{
  const medicine=equipmentInfo('Kuye');
  assert.equal(medicine.name,'苦叶露');assert.equal(medicine.kind,'药瓶');
  assert.equal(medicine.image,'./assets/equipment/medicine-30020.webp');
  assert.deepEqual(medicine,equipmentInfo('KuYe'));
  assert.ok(existsSync(new URL('../dist/'+medicine.image,import.meta.url)));
  assert.equal(equipmentInfo('unverified_medicine'),null);
});


test('observed dragon-pillar points share verified art and remain separate through cloud storage and posters',()=>{
  const ids=Array.from({length:5},(_,i)=>`steamtoy_longzhu_point_${i+1}`);
  const nativeCount=BOSS_CATALOG.length;
  assert.equal(nativeCount,75);
  assert.ok(ids.every(id=>!BOSS_CATALOG.some(entry=>entry.id===id)));
  const names=ids.map(id=>bossName({id,name:null}));
  assert.equal(new Set(names).size,5);
  assert.match(names[0],/溪谷龙柱/);assert.match(names[1],/森林龙柱/);
  assert.equal(bossInfo(ids[0]).chapter,'悲泣溪谷');
  assert.equal(bossInfo(ids[1]).chapter,'血色森林');
  for(const id of ids){
    assert.equal(bossInfo(id).sourceStatus,'local-observation');
    assert.deepEqual(bossArt(id),bossArt('BP_Monster_MoTian_LongZhu_01'));
    assert.ok(existsSync(new URL('../dist/'+bossArt(id).src,import.meta.url)));
  }
  assert.ok(ids.slice(2).every(id=>bossInfo(id).chapter===null));
  const bosses=ids.map((id,i)=>({id,name:null,attempts:i+1,kills:null,bestTimeMs:null}));
  const restored=decodeStorage(encodeStorage({...demoReport(0),source:'local-save',bosses}));
  assert.deepEqual(restored.bosses,bosses);
  assert.equal(recordSummary(restored.bosses).cleared,0);
  assert.deepEqual(posterPages(restored,[ids[1]]),[[bosses[1]]]);
  assert.deepEqual(posterPages(restored,[ids[0],ids[2],ids[4]]),[[bosses[0],bosses[2],bosses[4]]]);
  assert.equal(BOSS_CATALOG.length,nativeCount);
});

test('native dragon-pillar aliases describe trial types without assigning chapter numbers',()=>{
  for(const n of [2,3,4]){
    const item=bossInfo(`BP_Monster_MoTian_LongZhu_0${n}`);
    assert.equal(item.chapter,null);
    assert.equal(item.encounter,`龙柱试炼 ${n}`);
    assert.match(item.name,new RegExp(`龙柱试炼 ${n}$`));
  }
});


test('native dragon total has a distinct total label and location details never inflate the summary',()=>{
  const total={id:'BP_Monster_MoTian_LongZhu_01',name:null,attempts:120,kills:8,bestTimeMs:90000};
  const creek={id:'steamtoy_longzhu_point_1',name:null,attempts:10,kills:2,bestTimeMs:100000};
  const forest={id:'steamtoy_longzhu_point_2',name:null,attempts:5,kills:1,bestTimeMs:90000};
  const ordinary={id:'BP_Monster_HookMan',name:null,attempts:3,kills:1,bestTimeMs:80000};
  const pending={id:'unknown',attempts:1,kills:0};
  assert.equal(bossName(total),'金面具黑衣人 · 总计');
  assert.equal(bossInfo(total.id).chapter,null,'the all-region total is not labeled as creek');
  assert.deepEqual(recordSummary([ordinary,total,creek,forest,pending]),{cleared:2,pending:1,mostAttempted:total});
  const noKills={...total,kills:null};
  assert.equal(recordSummary([noKills,creek]).cleared,0,'location details never override a missing total measurement');
  assert.equal(recordSummary([creek,forest]).cleared,2,'released location-only reports keep their previous behavior');
  const restored=decodeStorage(encodeStorage({...demoReport(0),source:'local-save',bosses:[total,creek,forest]}));
  assert.deepEqual(restored.bosses,[total,creek,forest]);
  assert.equal(recordSummary(restored.bosses).cleared,1);
  assert.deepEqual(posterPages(restored,[total.id,forest.id]).flat(),[total,forest]);
});


test('YuCong body and its forms keep their own statistics while sharing only verified portraits',()=>{
  const values=[['BP_Monster_YuCong_P1',4,1,238935],['BP_Monster_YuCong',5,1,401563],['BP_Monster_YuCong_WuLi',3,3,36513],['BP_Monster_YuCong_Bing',3,1,87842],['BP_Monster_YuCong_HunDun',3,1,147205],['BP_Monster_IronMaskMan_Boss',2,1,60000]];
  const bosses=values.map(([id,attempts,kills,bestTimeMs])=>({id,name:null,attempts,kills,bestTimeMs}));
  assert.equal(new Set(bosses.map(b=>bossName(b))).size,bosses.length);
  assert.match(bossName(bosses[1]),/玉琮.*本体战/);
  assert.equal(bossName(bosses.at(-1)),'铁面 · 首领战');
  assert.deepEqual(bossArt(bosses[1].id),bossArt(bosses[0].id));
  assert.equal(bossArt(bosses.at(-1).id).src,'./assets/bosses/T_BP_Monster_IronMaskMan.webp');
  const report={...demoReport(0),source:'local-save',bosses};
  assert.deepEqual(decodeStorage(encodeStorage(report)).bosses,bosses);
  assert.equal(recordSummary(bosses).cleared,6);
  assert.deepEqual(posterPages(report,[bosses[1].id]),[[bosses[1]]]);
  assert.deepEqual(posterPages(report,[bosses[0].id,bosses[1].id]).flat(),bosses.slice(0,2));
});
