import {encodeStorage} from '/dist/report.js';
import {BOSS_CATALOG,bossArt} from '/dist/boss-art.js';
const $=id=>document.getElementById(id),checks=[];
function check(value,label){if(!value)throw new Error(label);checks.push(label);}
async function until(predicate,label){const deadline=Date.now()+30000;while(!predicate()){if(Date.now()>deadline)throw new Error('Timed out: '+label);await new Promise(resolve=>setTimeout(resolve,20));}}
const report={schemaVersion:2,gameId:'4115450',source:'local-save',capturedAt:'2026-10-31T12:00:00Z',slot:'AutoSave0',cycle:'第 1 周目',difficulty:'难度代码 3',gameVersion:'Steam build 26266538',totalDeaths:73,playTimeSeconds:19225,localAchievementCount:9,equipment:null,bosses:[{id:'steamtoy_longzhu_point_1',name:null,attempts:1,kills:null,bestTimeMs:null},{id:'steamtoy_longzhu_point_2',name:null,attempts:2,kills:null,bestTimeMs:null},{id:BOSS_CATALOG[2].id,name:null,attempts:0,kills:0,bestTimeMs:0},{id:'steamtoy_longzhu_point_3',name:null,attempts:null,kills:1,bestTimeMs:90000},...BOSS_CATALOG.slice(4,9).map((boss,i)=>({id:boss.id,name:null,attempts:i+5,kills:1,bestTimeMs:60000+(i+4)*1234}))]};
report.bosses.push({id:'BP_Monster_MoTian_LongZhu_01',name:null,attempts:120,kills:8,bestTimeMs:45000});
const gear=(id,level)=>({mainWeapons:[{id,level},{id:null,level:null}],shadowWeapons:[{id:'BrutalAxe',level:6},{id:'ShachiHook',level:5}],medicines:[{id:'KuYe',level:0},{id:'Hulu',level:0}],accessories:[{id:'AC_Attack',level:0},{id:'AC_Loot',level:0},{id:'AC_ActHit',level:0},{id:null,level:null},{id:null,level:null},{id:null,level:null}]});
report.schemaVersion=3;report.equipment=gear('IronBlade',9);report.bosses.forEach(b=>b.victories=[]);
const snapshotBoss=report.bosses[4];snapshotBoss.kills=2;snapshotBoss.victories=[{kill:1,attempts:4,bestTimeMs:null,capturedAt:'2026-11-01T03:00:00Z',equipment:gear('GuiTouBlade',3)},{kill:2,attempts:5,bestTimeMs:null,capturedAt:'2026-11-06T03:00:00Z',equipment:gear('IronBlade',7)}];
report.slot='NightmareRun0';report.cycle='第 2 周目';report.difficulty='难度代码 4';
const historicalReport={...structuredClone(report),slot:'AutoSave0',cycle:'第 1 周目',difficulty:'难度代码 3',equipment:gear('GuiTouBlade',20),bosses:[{...structuredClone(snapshotBoss),attempts:12,kills:1,victories:[{kill:1,attempts:12,bestTimeMs:null,capturedAt:'2026-11-01T03:00:00Z',equipment:gear('GuiTouBlade',4)}]}]};
const bundle={...report,schemaVersion:4,progressId:'cycle-second',history:[{id:'cycle-first',report:historicalReport}]};
function selectProgress(id){$('progress-select').value=id;$('progress-select').dispatchEvent(new Event('change'));}
const containerMode=new URLSearchParams(location.search).get('container');
const containerEnabled=containerMode!==null;
const immersive=containerMode==='immersive';
const containerInsets=!immersive?{top:0,right:0,bottom:0,left:0}:innerWidth>innerHeight?{top:0,right:44,bottom:21,left:44}:{top:32,right:24,bottom:34,left:24};
let containerListener=null;
const containerState=()=>({deviceType:innerWidth>=760?'tablet':'phone',viewport:{width:innerWidth,height:innerHeight},orientation:innerWidth>innerHeight?'landscape':'portrait',immersive,safeArea:{...containerInsets},changedFields:[]});
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVVYAAAAASUVORK5CYII=';
let releaseQr,qrCalls=0,reads=0,writes=0,profiles=0;const saves=[],shares=[];
const delayedQr=new Promise(resolve=>releaseQr=()=>resolve({base64:png}));
window.toy={isSupport:async()=>true,getCloudStorage:async()=>{reads++;return encodeStorage(bundle);},getUserProfile:async()=>{profiles++;return {nickname:'模拟玩家',avatar:new URL(bossArt(report.bosses[0].id).src,document.baseURI).href};},setCloudStorage:async()=>{writes++;},removeCloudStorage:async()=>{},getQrCode:()=>{qrCalls++;return delayedQr;},saveImageToAlbum:async value=>saves.push(value),sharePicture:async value=>shares.push(value)};
if(containerEnabled)Object.assign(window.toy,{getContainerState:async()=>containerState(),onContainerChange:listener=>{containerListener=listener;listener(containerState());return()=>{containerListener=null;};}});
function safeBounds(node,label){
 if(!containerEnabled)return;
 const rect=node.getBoundingClientRect(),top=containerInsets.top+Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--toy-top-rail'));
 check(rect.top>=top-1&&rect.bottom<=innerHeight-containerInsets.bottom+1&&rect.left>=containerInsets.left-1&&rect.right<=innerWidth-containerInsets.right+1,label+' stays inside App content area');
}
let anchorCalls=0;const oldAnchor=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(){anchorCalls++;throw new Error('Poster workflow must not use scrollIntoView');};
function checkVisibleActions(id){safeBounds($(id),id);const r=$(id).getBoundingClientRect();check(r.top>=0&&r.bottom<=innerHeight+1&&r.left>=0&&r.right<=innerWidth+1,id+' stays in viewport');}
async function generate(){ $('confirm-poster').click();await until(()=>$('poster-section').hidden===false,'poster preview');await $('poster').decode();check($('poster').naturalWidth===1080,'real canvas PNG generated');checkVisibleActions('back-from-poster');checkVisibleActions('save-poster');if(!$('poster-pagination').hidden)checkVisibleActions('poster-next');const imageBox=$('poster').getBoundingClientRect(),bodyBox=$('poster-scroll').getBoundingClientRect();check(imageBox.top>=bodyBox.top-1&&imageBox.bottom<=bodyBox.bottom+1,'full image stays above fixed actions');check($('home-page').hidden,'home hidden in preview');}
try{
 await import('/dist/app.js');await until(()=>$('make-poster').disabled===false&&$('nickname').textContent==='模拟玩家','initial report and profile');
 check(reads===1&&profiles===1,'one SDK read and profile request');
 check(!document.querySelector('.author-entry'),'custom author row stays removed');
 if(containerEnabled){
  await until(()=>document.documentElement.dataset.toyContainer===containerMode,'native container layout');
  const root=document.documentElement,style=getComputedStyle(root);
  for(const edge of ['top','right','bottom','left'])check(Number.parseFloat(style.getPropertyValue('--toy-safe-'+edge))===containerInsets[edge],'SDK '+edge+' remains in CSS pixels');
  const expectedRail=immersive?56:0;
  const masthead=document.querySelector('.masthead');
  check(Number.parseFloat(style.getPropertyValue('--toy-top-rail'))===expectedRail,'toolbar clearance follows immersion');
  check(Math.abs(masthead.getBoundingClientRect().top-containerInsets.top-expectedRail)<1,'header starts at the usable top edge');
  if(!immersive){
   const normal=containerState();
   containerListener({...normal,immersive:true});
   check(Math.abs(masthead.getBoundingClientRect().top-56)<1,'entering immersion creates toolbar clearance');
   containerListener(normal);
   check(Math.abs(masthead.getBoundingClientRect().top)<1,'leaving immersion restores the compact header');
  }
  for(const id of ['top','boss-records','equipment-records','share-records','sync-guide'])check(Number.parseFloat(getComputedStyle($(id)).scrollMarginTop)>=containerInsets.top+Number.parseFloat(style.getPropertyValue('--toy-top-rail')),id+' anchor clears App top area');
  $('clear-cloud').click();safeBounds($('clear-cloud-dialog'),'clear dialog');$('cancel-clear-cloud').click();
  const shorter=containerState();shorter.viewport.height=innerHeight-100;containerListener(shorter);
  $('clear-cloud').click();
  const dialog=$('clear-cloud-dialog').getBoundingClientRect();
  check(dialog.top>=containerInsets.top+Number.parseFloat(style.getPropertyValue('--toy-top-rail'))-1&&dialog.bottom<=shorter.viewport.height-containerInsets.bottom+1,'dialog respects SDK height when browser height differs');
  $('cancel-clear-cloud').click();containerListener(containerState());
 }
 check(document.documentElement.scrollWidth<=innerWidth+1,'home has no horizontal overflow');

 check(!$('progress-picker').hidden&&$('progress-select').options.length===2,'two isolated progresses are offered');
 check($('progress-select').value===''&&$('progress').textContent.includes('第 2 周目'),'current second cycle shown by default');
 check($('progress-select').options[0].textContent.includes('当前'),'current progress labeled');
 selectProgress('cycle-first');
 check($('boss-kills').textContent==='1'&&$('boss-grid').querySelectorAll('.boss-card').length===1,'history counts do not include current-cycle records');
 check($('equipment-groups').textContent.includes('红妆鬼斩')&&$('equipment-groups').textContent.includes('+20')&&!$('equipment-groups').textContent.includes('残钢刃'),'history equipment is from its own saved progress');
 check($('equipment-title').textContent==='该周目装备','history equipment heading identifies historical progress');
 $('boss-grid').querySelector('.boss-victory').click();
 check($('victory-dialog').open&&$('victory-record').options.length===1&&$('victory-equipment').textContent.includes('+4'),'history victory viewer uses its frozen equipment');
 selectProgress('');
 check(!$('victory-dialog').open,'changing progress closes the previous equipment dialog');
 check($('boss-grid').querySelectorAll('.boss-card').length===report.bosses.length&&$('equipment-groups').textContent.includes('+9'),'return to current restores its own statistics and gear');
 check(writes===0,'browsing cycles does not upload historical selections');

 const cardFor=id=>[...$('boss-grid').querySelectorAll('.boss-card')].find(card=>card.querySelector('h3')?.title===id);
 for(const [i,name] of ['金面具黑衣人 · 溪谷龙柱','金面具黑衣人 · 森林龙柱'].entries()){
  const boss=report.bosses[i];let card=cardFor(boss.id),image;
  check(card?.querySelector('h3')?.textContent===name,`point ${i+1} has its own location name`);
  const beforeArtScroll=scrollY;
  await until(()=>{
   card=cardFor(boss.id);if(!card)return false;
   window.scrollTo(0,Math.max(0,card.getBoundingClientRect().top+scrollY-80));
   image=card.querySelector('.boss-scene img');return image?.complete&&image.naturalWidth>0;
  },`point ${i+1} artwork`);
  window.scrollTo(0,beforeArtScroll);
  check(image.src===new URL(bossArt(boss.id).src,document.baseURI).href,`point ${i+1} uses the verified artwork`);
  check(card.querySelector('.boss-counts').textContent===`尝试${boss.attempts}`&&!card.querySelector('.boss-best')&&!card.textContent.includes('—'),`point ${i+1} hides unknown kill and time values`);
  const choice=[...$('poster-boss-options').querySelectorAll('label')].find(label=>label.querySelector('input')?.value===boss.id);
  check(choice.querySelector('small').textContent===`尝试 ${boss.attempts}`,`point ${i+1} picker hides unknown kills`);
 }
 const totalCard=cardFor('BP_Monster_MoTian_LongZhu_01');
 check(totalCard.textContent.includes('金面具黑衣人 · 总计')&&totalCard.textContent.includes('120'),'native total has a distinct labeled card');
 check($('boss-kills').textContent==='6','native total counts once and regional detail does not inflate summary');
 const zeroCard=cardFor(report.bosses[2].id);
 check([...zeroCard.querySelectorAll('.boss-counts strong')].map(node=>node.textContent).join(',')==='0,0'&&zeroCard.querySelector('.boss-best strong').textContent==='0:00','zero attempt, kill and time measurements remain visible');
 const partialBoss=report.bosses[3],partialCard=cardFor(partialBoss.id);
 check(partialCard.querySelector('.boss-counts').textContent==='击败1'&&partialCard.querySelectorAll('.boss-counts strong').length===1,'point 3 keeps confirmed kill and hides unknown attempts');
 check(partialCard.querySelector('.boss-best strong').textContent==='1:30'&&!partialCard.textContent.includes('—'),'point 3 keeps confirmed time without an unknown placeholder');
 const partialChoice=[...$('poster-boss-options').querySelectorAll('label')].find(label=>label.querySelector('input')?.value===partialBoss.id);
 check(partialChoice.querySelector('small').textContent==='击败 1','point 3 picker keeps confirmed kill without inventing attempts');
 const fullCard=cardFor(report.bosses[4].id);
 check(fullCard.querySelectorAll('.boss-counts strong').length===2&&Boolean(fullCard.querySelector('.boss-best')),'complete record keeps both counts and best-time row');

 window.scrollTo(0,document.documentElement.scrollHeight);const homeScroll=scrollY;
 $('make-poster').click();check(location.hash==='#poster','secondary route opens');check(!$('poster-page').hidden&&$('home-page').hidden,'secondary view replaces home');check($('poster-mode-all').checked,'all records selected by default');checkVisibleActions('confirm-poster');checkVisibleActions('back-from-poster');
 $('confirm-poster').click();await until(()=>$('confirm-poster').disabled,'generation pending');$('back-from-poster').click();await until(()=>$('poster-page').hidden,'cancel pending generation');releaseQr();await new Promise(resolve=>setTimeout(resolve,100));
 check($('poster').getAttribute('src')===null,'late generation does not reopen preview');check(Math.abs(scrollY-homeScroll)<=2,'return restores prior home position');
 $('open-poster-from-nav').click();await generate();check($('poster-page-count').textContent==='1 / 2','all nine records create two pages');const first=$('poster').src;$('poster-next').click();await $('poster').decode();check($('poster-page-count').textContent==='2 / 2'&&$('poster').src!==first,'next image is a distinct second page');check($('poster-next').disabled,'last-page next disabled');$('save-poster').click();await until(()=>saves.length===1,'save mock');check(saves[0].base64Data===$('poster').src,'save sends the current image');$('share-poster').click();await until(()=>shares.length===1,'share mock');check(shares[0].base64Data===$('poster').src,'share sends the current image');
 $('edit-poster').click();check(!$('poster-settings').hidden&&$('poster-section').hidden,'edit returns to settings');$('poster-mode-custom').click();check($('confirm-poster').disabled,'empty custom selection cannot generate');
 const inputs=[...$('poster-boss-options').querySelectorAll('input')];inputs[8].click();check($('poster-selection-count').textContent==='已选 1 项','single boss selected');await generate();check($('poster-pagination').hidden,'single boss has no pagination');check($('poster-save-hint').hidden,'single image has no multiple-image hint');
 $('edit-poster').click();inputs[0].click();check($('poster-selection-count').textContent==='已选 2 项','multiple bosses selected');await generate();check($('poster-page-count').textContent==='1 / 1','two selected bosses create one collage');
 history.back();await until(()=>$('poster-page').hidden,'browser back');history.forward();await until(()=>!$('poster-page').hidden,'browser forward');check(!$('poster-settings').hidden,'forward returns to settings without stale preview');window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));await until(()=>$('poster-page').hidden,'escape back');
 $('make-poster').click();check($('poster-mode-all').checked,'fresh entry resets to all');$('poster-mode-custom').click();[...$('poster-boss-options').querySelectorAll('input')][8].click();await generate();
 check(anchorCalls===0,'no anchor scrolling in poster workflow');check(reads===1&&profiles===1&&writes===0,'navigation keeps SDK session and does not upload reports');check(qrCalls===1,'QR request reused across generations');
 history.back();await until(()=>$('poster-page').hidden,'back for victory viewer');
 const victoryCard=cardFor(snapshotBoss.id);victoryCard.querySelector('.boss-victory').click();
 check($('victory-dialog').open,'Boss equipment dialog opens');
 safeBounds($('victory-dialog'),'victory equipment dialog');
 check($('victory-record').value==='2','dialog defaults to latest victory');
 check(!$('victory-equipment').textContent.includes('未知装备')&&$('victory-equipment').textContent.includes('苦叶露'),'all recorded equipment resolves names');
 check($('victory-equipment').textContent.includes('残钢刃')&&$('victory-equipment').textContent.includes('+7'),'latest victory level differs from current +9');
 check($('victory-dialog').scrollWidth<=$('victory-dialog').clientWidth+1,'victory dialog has no horizontal overflow');
 $('victory-record').value='1';$('victory-record').dispatchEvent(new Event('change'));
 check($('victory-equipment').textContent.includes('红妆鬼斩')&&!$('victory-equipment').textContent.includes('残钢刃'),'earlier victory shows its own equipment');
 $('share-victory').click();check(!$('victory-dialog').open&&!$('poster-page').hidden,'share from victory opens secondary page');
 check($('poster-victory-record').value==='1'&&$('poster-selection-count').textContent==='已选 1 项','sharing carries selected Boss and victory');
 await generate();
 await fetch('/poster-evidence',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'victory-'+innerWidth,base64:$('poster').src})});
 check($('poster').naturalHeight>1600,'single poster includes equipment section');
 $('edit-poster').click();$('poster-victory-record').value='2';$('poster-victory-record').dispatchEvent(new Event('change'));await generate();
 check($('poster-victory-record').value==='2','poster permits switching to another recorded victory');
 $('edit-poster').click();$('clear-poster-selection').click();
 [...$('poster-boss-options').querySelectorAll('input')].find(input=>input.value===report.bosses[0].id).click();
 check($('poster-victory-record').hidden||$('poster-victory-record').closest('label').hidden,'no history does not invent an equipment choice');
 check($('poster-victory-note').textContent.includes('尚无击败装备记录'),'missing history explained before export');
 await generate();check($('poster').naturalHeight<1600,'no-history poster does not substitute current equipment');
 check(reads===1&&profiles===1&&writes===0,'victory navigation and export do not add cloud writes');
 const currentPoster=$('poster').src;
 $('back-from-poster').click();await until(()=>$('poster-page').hidden,'back for historical poster');
 selectProgress('cycle-first');
 $('boss-grid').querySelector('.boss-victory').click();$('share-victory').click();await generate();
 check($('poster-victory-record').options.length===1&&$('poster-victory-record').value==='1','history poster has only its own victory snapshots');
 check($('poster').src!==currentPoster,'history poster renders a distinct selected-cycle image');
 await fetch('/poster-evidence',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'cycle-'+innerWidth,base64:$('poster').src})});
 $('back-from-poster').click();await until(()=>$('poster-page').hidden,'back from historical poster');
 selectProgress('');
 check($('poster').getAttribute('src')===null&&$('progress').textContent.includes('第 2 周目'),'changing progress discards a historical preview');
 check(reads===1&&profiles===1&&writes===0,'cycle views and historical poster keep one read and no cloud writes');
 const result={passed:true,container:containerMode||'web',width:innerWidth,height:innerHeight,checks,qrCalls,cloudReads:reads,cloudWrites:writes,savedImages:saves.length,sharedImages:shares.length,realCloudUsed:false};
 parent.postMessage({type:'poster-page-checks',result},location.origin);
}catch(error){parent.postMessage({type:'poster-page-checks',result:{passed:false,width:innerWidth,height:innerHeight,checks,error:error.stack}},location.origin);}
finally{Element.prototype.scrollIntoView=oldAnchor;}
