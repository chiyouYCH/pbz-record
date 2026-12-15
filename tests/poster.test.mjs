import test from 'node:test';
import assert from 'node:assert/strict';
import {BOSSES_PER_POSTER,makePosters,posterPages,selectedPosterBosses} from '../dist/poster.js';

const bosses=Object.freeze([
  {id:'BP_Monster_HookMan',attempts:6,kills:1,bestTimeMs:126996},
  {id:'BP_Monster_HookMan_P2',attempts:37,kills:1,bestTimeMs:127876},
  ...Array.from({length:6},(_,i)=>({id:`other-${i}`,attempts:1,kills:null,bestTimeMs:null})),
  {id:'BP_Monster_HuaQianXIao',attempts:27,kills:null,bestTimeMs:null},
].map(Object.freeze));
const report=Object.freeze({bosses});

test('a single selection can export the ninth record without the first eight',()=>{
  assert.deepEqual(posterPages(report,['BP_Monster_HuaQianXIao']),[[bosses[8]]]);
  assert.equal(report.bosses.length,9);
});
test('chosen phase records remain separate and preserve the requested order',()=>{
  const ids=['BP_Monster_HookMan_P2','BP_Monster_HookMan'];
  assert.deepEqual(selectedPosterBosses(report,ids),[bosses[1],bosses[0]]);
  assert.deepEqual(ids,['BP_Monster_HookMan_P2','BP_Monster_HookMan']);
});
test('the public export rejects empty, excessive, duplicate or stale choices before drawing',async()=>{
  const oversized=Array.from({length:128},(_,i)=>`record-${i}`);
  await assert.rejects(makePosters(report,null,[]),{message:'POSTER_SELECTION_EMPTY'});
  await assert.rejects(makePosters(report,null,oversized),{message:'POSTER_SELECTION_LIMIT'});
  await assert.rejects(makePosters(report,null,['no-longer-in-this-slot']),{message:'POSTER_SELECTION_INVALID'});
  await assert.rejects(makePosters(report,null,[bosses[0].id,bosses[0].id]),{message:'POSTER_SELECTION_INVALID'});
  await assert.rejects(makePosters(report,null),{message:'POSTER_SELECTION_INVALID'});
});
test('all nine selected records are retained across the full and final partial image',()=>{
  const pages=posterPages(report,bosses.map(boss=>boss.id));
  assert.equal(BOSSES_PER_POSTER,8);
  assert.deepEqual(pages.map(page=>page.length),[8,1]);
  assert.deepEqual(pages.flat(),bosses);
  assert.equal(pages[1][0].kills,null);
  assert.equal(pages[1][0].bestTimeMs,null);
  assert.notEqual(pages[0],bosses);
});
test('all 75 native catalog records and the 127-record report limit paginate without loss',()=>{
  for(const size of [75,127]){
    const records=Object.freeze(Array.from({length:size},(_,i)=>Object.freeze({id:`boss-${i}`,attempts:i,kills:null,bestTimeMs:null})));
    const ids=Object.freeze(records.map(boss=>boss.id));
    const pages=posterPages(Object.freeze({bosses:records}),ids);
    assert.equal(pages.length,Math.ceil(size/BOSSES_PER_POSTER));
    assert.deepEqual(pages.flat(),records);
    assert.ok(pages.every(page=>page.length>0&&page.length<=BOSSES_PER_POSTER));
    assert.deepEqual(ids,records.map(boss=>boss.id));
  }
});

// Exercise the actual poster entry with a recording canvas; no network or cloud data.
function recordingCanvas(t){
  const canvases=[];
  const previous={Image:Object.getOwnPropertyDescriptor(globalThis,'Image'),document:Object.getOwnPropertyDescriptor(globalThis,'document')};
  globalThis.Image=class{
    naturalWidth=512;naturalHeight=512;
    set src(value){queueMicrotask(()=>this.onload?.());}
  };
  globalThis.document={createElement(tag){
    assert.equal(tag,'canvas');
    const texts=[],rects=[];
    const ctx=new Proxy({
      fillText(text,x,y){texts.push({text:String(text),x,y});},
      fillRect(x,y,w,h){rects.push({x,y,w,h});},
      measureText(text){return {width:String(text).length*10};},
      createLinearGradient(){return {addColorStop(){}};},
      createRadialGradient(){return {addColorStop(){}};},
    },{get(target,key){return key in target?target[key]:(()=>{});}});
    const canvas={width:0,height:0,getContext:()=>ctx,toDataURL:()=> 'data:image/png;base64,dGVzdA=='};
    canvases.push({texts,rects});return canvas;
  }};
  t.after(()=>{for(const [key,descriptor] of Object.entries(previous)){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});
  return canvases;
}
const drawingReport=bosses=>({schemaVersion:2,source:'local-save',capturedAt:'2026-10-31T12:00:00Z',cycle:'第 1 周目',difficulty:'难度代码 3',equipment:null,totalDeaths:0,playTimeSeconds:0,localAchievementCount:0,bosses});

test('single-boss drawing hides null measurements and divides only the visible metrics',async t=>{
  const canvases=recordingCanvas(t);
  for(const [attempts,kills,bestTimeMs] of [[1,null,null],[0,null,0],[0,0,0],[null,null,null]]){
    const boss={id:'steamtoy_longzhu_point_2',name:null,attempts,kills,bestTimeMs};
    await makePosters(drawingReport([boss]),null,[boss.id]);
    const {texts,rects}=canvases.at(-1);
    const metricLabels=texts.filter(label=>label.y===1127);
    const expected=[['尝试次数',attempts],['击败次数',kills],['最佳用时',bestTimeMs]].filter(([,value])=>value!==null);
    assert.deepEqual(metricLabels.map(label=>label.text),expected.map(([name])=>name));
    assert.deepEqual(metricLabels.map(label=>label.x),expected.map((_,i)=>78+i*(968/expected.length)));
    assert.equal(rects.filter(rect=>rect.y===1050&&rect.w===1).length,Math.max(0,expected.length-1));
    assert.ok(texts.every(label=>!label.text.includes('—')));
    if(attempts===0)assert.ok(texts.some(label=>label.y===1088&&label.text==='0'));
    if(bestTimeMs===0)assert.ok(texts.some(label=>label.y===1088&&label.text==='0:00'));
  }
});

test('single-boss drawing keeps a confirmed point win and time when attempts were not observed',async t=>{
  const canvases=recordingCanvas(t);
  const boss={id:'steamtoy_longzhu_point_3',name:null,attempts:null,kills:1,bestTimeMs:90000};
  await makePosters(drawingReport([boss]),null,[boss.id]);
  const {texts,rects}=canvases[0];
  assert.deepEqual(texts.filter(label=>label.y===1127).map(label=>label.text),['击败次数','最佳用时']);
  assert.deepEqual(texts.filter(label=>label.y===1088).map(label=>label.text),['1','1:30']);
  assert.equal(rects.filter(rect=>rect.y===1050&&rect.w===1).length,1);
  assert.ok(texts.every(label=>!label.text.includes('尝试')&&!label.text.includes('—')));
});

test('single-boss drawing retains every metric of a complete ordinary record',async t=>{
  const canvases=recordingCanvas(t);
  const boss={id:'BP_Monster_HookMan',name:null,attempts:6,kills:1,bestTimeMs:126996};
  await makePosters(drawingReport([boss]),null,[boss.id]);
  const {texts}=canvases[0];
  assert.deepEqual(texts.filter(label=>label.y===1127).map(label=>label.text),['尝试次数','击败次数','最佳用时']);
  assert.deepEqual(texts.filter(label=>label.y===1088).map(label=>label.text),['6','1','2:06']);
});

test('collage drawing preserves full metrics and zeroes while omitting unknown boss values',async t=>{
  const canvases=recordingCanvas(t);
  const records=[{id:'steamtoy_longzhu_point_1',name:null,attempts:1,kills:null,bestTimeMs:null},{id:'BP_Monster_HookMan',name:null,attempts:0,kills:0,bestTimeMs:0}];
  await makePosters(drawingReport(records),null,records.map(boss=>boss.id));
  const {texts}=canvases[0];
  const labels=texts.map(label=>label.text);
  assert.ok(labels.includes('尝试 1'));
  assert.ok(labels.includes('尝试 0 / 击败 0'));
  assert.ok(labels.includes('最佳 0:00'));
  assert.equal(labels.filter(value=>value.startsWith('最佳 ')).length,1);
  assert.ok(labels.every(value=>!value.includes('—')));
});


test('collage keeps native dragon total and selected locations while counting the Boss once',async t=>{
  const canvases=recordingCanvas(t);
  const bosses=[{id:'BP_Monster_MoTian_LongZhu_01',name:null,attempts:100,kills:5,bestTimeMs:90000},
    {id:'steamtoy_longzhu_point_1',name:null,attempts:4,kills:1,bestTimeMs:100000},
    {id:'steamtoy_longzhu_point_2',name:null,attempts:3,kills:1,bestTimeMs:90000}];
  await makePosters(drawingReport(bosses),null,bosses.map(boss=>boss.id));
  const texts=canvases[0].texts;
  const heading=texts.find(label=>label.text==='Boss击败数');
  assert.ok(heading);
  assert.ok(texts.some(label=>label.x===heading.x&&label.y<heading.y&&label.y>heading.y-90&&label.text==='1'));
  assert.ok(texts.some(label=>label.text==='金面具黑衣人 · 总计'));
  assert.ok(texts.some(label=>label.text.includes('尝试 100')&&label.text.includes('击败 5')));
  assert.ok(texts.every(label=>!label.text.includes('需保持助手运行')),'operational tips stay out of sharing images');
});

const victory=(kill,id)=>({kill,attempts:kill*3,bestTimeMs:90000,capturedAt:'2026-11-06T03:00:00Z',equipment:{mainWeapons:[{id,level:7}],shadowWeapons:[],medicines:[null,{id:null,level:null}],accessories:[]}});
test('single poster draws selected past equipment instead of current equipment, defaulting to latest victory',async t=>{
 const canvases=recordingCanvas(t),boss={id:'BP_Monster_HookMan',name:null,attempts:8,kills:2,bestTimeMs:1000,victories:[victory(1,'GuiTouBlade'),victory(2,'IronBlade')]};
 const report=drawingReport([boss]);report.equipment=structuredClone(victory(3,'BrutalAxe').equipment);
 for(const [kill,expected,excluded] of [[null,'残钢刃','红妆鬼斩'],[1,'红妆鬼斩','残钢刃']]){
  await makePosters(report,null,[boss.id],null,kill);const texts=canvases.at(-1).texts.map(item=>item.text);
  assert.ok(texts.includes('击败时装备'));assert.ok(texts.includes(expected));assert.ok(!texts.includes(excluded));assert.ok(!texts.includes('巨凶斧'));assert.ok(texts.includes(`第 ${kill??2} 次击败`));assert.ok(texts.some(text=>text.startsWith('装备记录于')));
 }
 await assert.rejects(makePosters(report,null,[boss.id],null,3),/POSTER_VICTORY_INVALID/);
});
test('single poster with no captured victory never substitutes the latest equipment',async t=>{
 const canvases=recordingCanvas(t),boss={id:'BP_Monster_HookMan',name:null,attempts:8,kills:2,bestTimeMs:1000};
 const report=drawingReport([boss]);report.equipment=structuredClone(victory(3,'BrutalAxe').equipment);await makePosters(report,null,[boss.id]);
 assert.ok(canvases[0].texts.every(item=>!['击败时装备','当前装备','巨凶斧'].includes(item.text)));
});
