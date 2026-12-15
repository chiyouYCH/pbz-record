import {attachToyContainer} from './toy-container.js';
import {createConnection} from './connection.js';
import {bossName,duration,count,time,difficultyLabel,recordSummary} from './display.js';
import {bossArt} from './boss-art.js';
import {drawEquipment,drawEquipmentGroups} from './equipment-view.js';
import {makePosters,BOSSES_PER_POSTER,selectedVictory} from './poster.js';
import {createBrowserChannel,isOwnToyAddress} from './browser-channel.js';

const $=id=>document.getElementById(id);
const metricNumber=new Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1});
const ownToy=isOwnToyAddress(location.href);
let sdk=null,state=null,poster=null,lastReport=null,lastProfile=null;
let browserChannel=null,recordFilter='all',recordOrder='default';
let posterVictoryKill=null,victoryBossId=null;
let posterBossIds=new Set(),posterScope=null,posterBusy=false,posterMode='all';
let posterPages=[],posterPage=0,posterRequest=0,entryQrCodeRequest=null;
let guideHasReport=null,lastProgressChoices=null;
let posterViewOpen=false,posterHomeScroll=0,posterHomeHash='',posterReturnTarget=null;

function postNative(message) {
  if(ownToy)browserChannel?.post(message);
}
function actionMessage(text,error=false) {const target=$(posterViewOpen?'poster-page-message':'action-message');target.textContent=text;target.hidden=false;target.classList.toggle('error',error);}
function clearPoster() {
  const wasBusy=posterBusy;posterRequest++;posterBusy=false;poster=null;posterPages=[];posterPage=0;
  $('poster-section').hidden=true;$('poster').removeAttribute('src');
  $('poster-settings').hidden=false;$('poster-generate').hidden=false;$('poster-actions').hidden=true;$('edit-poster').hidden=true;
  $('poster-page').classList.remove('is-preview');$('poster-page-title').textContent='生成战绩图';$('poster-page-message').hidden=true;$('poster-page').setAttribute('aria-busy','false');
  if(wasBusy)updatePosterSelection();
}
// 工具入口不包含个人战绩；同一页面共用一次官方二维码请求。
async function getEntryQrCode() {
  if(!sdk||typeof sdk.getQrCode!=='function'||typeof sdk.isSupport!=='function')return null;
  if(!entryQrCodeRequest)entryQrCodeRequest=(async()=>{
    if(!await sdk.isSupport('getQrCode'))return null;
    const result=await sdk.getQrCode({path:'index.html',size:256});
    if(typeof result?.base64!=='string'||!result.base64.startsWith('data:image/png;base64,'))throw new Error('ENTRY_QR_FAILED');
    return result.base64;
  })().catch(error=>{entryQrCodeRequest=null;throw new Error('ENTRY_QR_FAILED',{cause:error});});
  return entryQrCodeRequest;
}
function selectedPosterIds() {return state?.report?.bosses.filter(boss=>posterMode==='all'||posterBossIds.has(boss.id)).map(boss=>boss.id).reverse()??[];}
function victoryLabel(victory){return `第 ${victory.kill} 次击败 · ${dateTime(victory.capturedAt)}`;}
function updateVictoryChoices(){
  const ids=selectedPosterIds(),boss=ids.length===1?state.report.bosses.find(item=>item.id===ids[0]):null;
  $('poster-victory-settings').hidden=!boss;
  const select=$('poster-victory-record');select.replaceChildren();
  if(!boss)return;
  const records=[...(boss.victories??[])].reverse();
  select.closest('label').hidden=!records.length;
  $('poster-victory-note').textContent=records.length?'使用所选击败记录的装备。':'尚无击败装备记录；挑战时保持新版电脑助手运行即可记录。';
  if(!records.length){posterVictoryKill=null;return;}
  if(!records.some(item=>item.kill===posterVictoryKill))posterVictoryKill=records[0].kill;
  for(const victory of records){const option=document.createElement('option');option.value=victory.kill;option.textContent=victoryLabel(victory);select.append(option);}
  select.value=String(posterVictoryKill);select.disabled=posterBusy;
}
function updatePosterSelection() {
  const total=state?.report?.bosses.length??0,selected=selectedPosterIds().length,pages=Math.ceil(selected/BOSSES_PER_POSTER);
  $('poster-all-note').textContent=`共 ${total} 项记录`;
  $('poster-selection-count').textContent=posterMode==='all'?`全部 ${selected} 项`:`已选 ${selected} 项`;
  $('poster-selection-hint').textContent=selected===0?'请选择 Boss':selected===1?'单 Boss 大图':pages>1?`分为 ${pages} 张，逐张保存或分享`:`${selected} 项合辑`;
  $('custom-boss-picker').hidden=posterMode!=='custom';
  $('make-poster').disabled=posterBusy||total===0;$('open-poster-from-nav').disabled=posterBusy||total===0;
  $('confirm-poster').disabled=posterBusy||selected===0;
  $('confirm-poster').textContent=posterBusy?'正在生成…':pages>1?`生成 ${pages} 张图片`:'生成图片';
  $('clear-poster-selection').disabled=posterBusy||posterBossIds.size===0;
  $('poster-mode-all').checked=posterMode==='all';$('poster-mode-custom').checked=posterMode==='custom';
  for(const radio of document.querySelectorAll('[name=poster-mode]'))radio.disabled=posterBusy;
  updateVictoryChoices();
  for(const input of $('poster-boss-options').querySelectorAll('input')) {
    input.disabled=posterBusy;input.checked=posterBossIds.has(input.value);
    input.closest('label').classList.toggle('selected',input.checked);
  }
}
function drawPosterChoices(report) {
  const scope=JSON.stringify([report.slot,report.cycle,report.difficulty]);
  if(scope!==posterScope) {posterVictoryKill=null;posterBossIds.clear();posterMode='all';posterScope=scope;}
  else {const available=new Set(report.bosses.map(boss=>boss.id));posterBossIds=new Set([...posterBossIds].filter(id=>available.has(id)));}
  $('poster-boss-options').replaceChildren();
  for(const boss of [...report.bosses].reverse()) {
    const choice=document.createElement('label');choice.className='poster-boss-choice';
    const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.value=boss.id;
    checkbox.setAttribute('aria-label',bossName(boss));
    const art=bossArt(boss.id);
    const visual=document.createElement('span');visual.className='poster-choice-art';visual.setAttribute('aria-hidden','true');
    if(art){const image=document.createElement('img');image.alt='';image.loading='lazy';image.src=art.src;image.onerror=()=>image.remove();visual.append(image);}
    const detail=document.createElement('span');detail.className='poster-choice-detail';
    const name=document.createElement('strong');name.textContent=bossName(boss);
    detail.append(name);
    const summary=[['尝试',boss.attempts],['击败',boss.kills]].filter(([,value])=>value!==null).map(([label,value])=>`${label} ${count(value)}`);
    if(summary.length){const stats=document.createElement('small');stats.textContent=summary.join(' · ');detail.append(stats);}
    checkbox.onchange=()=>{
      if(checkbox.checked)posterBossIds.add(boss.id);else posterBossIds.delete(boss.id);
      posterVictoryKill=null;clearPoster();updatePosterSelection();
    };
    choice.append(checkbox,visual,detail);$('poster-boss-options').append(choice);
  }
  updatePosterSelection();
}
function showPosterPage(index) {
  posterPage=index;poster=posterPages[index];$('poster').src=poster.dataUrl;$('poster').alt=`战绩图片，第 ${index+1} 张，共 ${posterPages.length} 张`;
  $('poster-pagination').hidden=posterPages.length<2;
  $('poster-page-count').textContent=`${index+1} / ${posterPages.length}`;
  $('poster-prev').disabled=index===0;$('poster-next').disabled=index===posterPages.length-1;
  $('save-poster').textContent=posterPages.length>1?'保存这一张':'保存图片';
  $('share-poster').textContent=posterPages.length>1?'分享这一张':'分享图片';
  $('poster-save-hint').hidden=posterPages.length<2;
  $('poster-save-hint').textContent=posterPages.length>1?'翻页后可保存或分享每张图片':'';
}
function dateTime(value) {
  if(!value)return '尚未同步';
  const date=new Date(value);return Number.isFinite(date.valueOf())?date.toLocaleString('zh-CN',{hour12:false}):'时间未知';
}
function drawIdentity(profile) {
  $('avatar').replaceChildren();
  if(profile) {
    const image=document.createElement('img');image.alt='头像';image.src=profile.avatar;
    image.onerror=()=>{$('avatar').textContent='头像';};$('avatar').append(image);
    $('nickname').textContent=profile.nickname;
  } else {
    $('avatar').textContent='未关联';$('nickname').textContent='我的战绩';
  }
}
function drawBosses(report) {
  const records=report.bosses.filter(boss=>recordFilter==='all'||(recordFilter==='cleared'?(boss.kills!==null&&boss.kills>0):!(boss.kills!==null&&boss.kills>0))).reverse();
  if(recordOrder==='attempts')records.sort((a,b)=>(b.attempts??-1)-(a.attempts??-1));
  $('boss-grid').replaceChildren();
  $('visible-records').textContent=records.length===report.bosses.length?`${records.length} 项`:`${records.length} / ${report.bosses.length} 项`;
  for(const boss of records) {
    const card=document.createElement('article');card.className='boss-card';
    const art=bossArt(boss.id);
    const scene=document.createElement('div');scene.className='boss-scene';
    const placeholder=document.createElement('div');placeholder.className='boss-placeholder';placeholder.setAttribute('aria-hidden','true');
    const glyph=document.createElement('span');glyph.textContent='?';
    const missing=document.createElement('small');missing.textContent='暂无图片';placeholder.append(glyph,missing);scene.append(placeholder);
    if(art) {
      const image=document.createElement('img');image.src=art.src;image.alt='';image.loading='lazy';image.decoding='async';
      image.style.objectPosition=art.position??'center';image.onload=()=>placeholder.hidden=true;image.onerror=()=>{missing.textContent='图片加载失败';image.remove();};scene.append(image);
    }
    const difficulty=document.createElement('span');difficulty.className='boss-difficulty';difficulty.textContent=difficultyLabel(report.difficulty);scene.append(difficulty);
    const attempts=document.createElement('div');attempts.className='boss-counts';
    for(const [caption,value] of [['尝试',boss.attempts],['击败',boss.kills]]) {
      if(value===null)continue;
      const item=document.createElement('span'),label=document.createElement('span'),number=document.createElement('strong');label.textContent=caption;number.textContent=count(value);item.append(label,number);attempts.append(item);
    }
    if(attempts.childElementCount)scene.append(attempts);card.append(scene);
    const content=document.createElement('div');content.className='boss-content';
    const title=document.createElement('h3');title.textContent=bossName(boss);title.title=boss.id;
    content.append(title);
    if(boss.bestTimeMs!==null){const best=document.createElement('p');best.className='boss-best';const caption=document.createElement('span'),value=document.createElement('strong');caption.textContent='最佳用时';value.textContent=time(boss.bestTimeMs);best.append(caption,value);content.append(best);}
    if(boss.victories?.length){
      const button=document.createElement('button');button.type='button';button.className='secondary boss-victory';button.textContent=`击败装备 · ${boss.victories.length} 次记录`;button.onclick=()=>openVictory(boss.id);content.append(button);
    }
    card.append(content);$('boss-grid').append(card);
  }
  if(!records.length) {
    const message=document.createElement('p');message.className='no-records';message.textContent=report.bosses.length?'没有符合条件的记录':'暂无 Boss 挑战记录';$('boss-grid').append(message);
  }
}

function drawVictory(){
  const boss=state.report?.bosses.find(item=>item.id===victoryBossId);
  if(!boss)return;
  const victory=selectedVictory(boss,Number($('victory-record').value));
  drawEquipmentGroups($('victory-equipment'),victory.equipment);
}
function openVictory(id){
  const boss=state.report?.bosses.find(item=>item.id===id);if(!boss?.victories?.length)return;
  victoryBossId=id;$('victory-title').textContent=bossName(boss)+' · 击败装备';
  const select=$('victory-record');select.replaceChildren();
  for(const victory of [...boss.victories].reverse()){const option=document.createElement('option');option.value=victory.kill;option.textContent=victoryLabel(victory);select.append(option);}
  drawVictory();$('victory-dialog').showModal();
}
$('close-victory').onclick=()=>$('victory-dialog').close();
$('victory-record').onchange=drawVictory;
$('poster-victory-record').onchange=()=>{posterVictoryKill=Number($('poster-victory-record').value);clearPoster();updatePosterSelection();};
$('share-victory').onclick=()=>{
  const id=victoryBossId,kill=Number($('victory-record').value);$('victory-dialog').close();
  openPosterSettings();posterMode='custom';posterBossIds=new Set([id]);posterVictoryKill=kill;updatePosterSelection();
};

function drawReport(report) {
  $('report-section').hidden=!report;$('progress').hidden=!report;
  if(!report){posterBossIds.clear();posterScope=null;posterMode='all';updatePosterSelection();return;}
  const summary=recordSummary(report.bosses);
  $('total-deaths').textContent=report.totalDeaths===null?'—':metricNumber.format(report.totalDeaths);
  $('total-deaths').title=count(report.totalDeaths);
  $('boss-kills').textContent=count(summary.cleared);
  document.querySelector('[data-filter=cleared]').textContent=`已击败 ${summary.cleared}`;
  document.querySelector('[data-filter=pending]').textContent=`无击败记录 ${summary.pending}`;
  $('play-time').textContent=report.playTimeSeconds===null?'—':`${Math.floor(report.playTimeSeconds/3600)}时${String(Math.floor(report.playTimeSeconds%3600/60)).padStart(2,'0')}分`;
  $('play-time').title=duration(report.playTimeSeconds);
  $('achievement-count').textContent=report.localAchievementCount==null?'—':metricNumber.format(report.localAchievementCount);
  $('achievement-count').title=count(report.localAchievementCount??null);
  $('progress').textContent=`${report.cycle??'周目未知'} · ${difficultyLabel(report.difficulty)}`;
  $('challenge-highlight').hidden=!summary.mostAttempted;
  if(summary.mostAttempted){$('challenge-name').textContent=bossName(summary.mostAttempted);$('challenge-attempts').textContent=count(summary.mostAttempted.attempts);}
  drawBosses(report);
  drawEquipment(report);
  drawPosterChoices(report);
  $('report-updated').textContent=`更新于 ${dateTime(report.capturedAt)}`;
}

function drawProgressChoices(value) {
  const entries=value.progresses??[],picker=$('progress-picker'),select=$('progress-select');
  picker.hidden=entries.length<2;
  const labels=entries.map(entry=>`${entry.report.cycle??'周目未知'} · ${difficultyLabel(entry.report.difficulty)}`);
  const options=entries.map((entry,index)=>{
    let label=labels[index];
    if(labels.filter(text=>text===label).length>1) {
      const match=/^(AutoSave|ManualSave|NightmareRun)(\d+)$/.exec(entry.report.slot);
      label+=match?` · ${match[1]==='NightmareRun'?'六十六天存档':match[1]==='ManualSave'?'手动存档':'自动存档'} ${Number(match[2])+1}`:' · 存档';
    }
    const current=entry.id===value.currentProgressId;
    return {value:current?'':entry.id,label:label+(current?' · 当前':'')};
  });
  const signature=JSON.stringify(options);
  if(signature!==lastProgressChoices) {
    select.replaceChildren();
    for(const entry of options){const option=document.createElement('option');option.value=entry.value;option.textContent=entry.label;select.append(option);}
    lastProgressChoices=signature;
  }
  select.value=value.selectedProgressId??'';
  $('equipment-title').textContent=value.selectedProgressId?'该周目装备':'当前装备';
}

function render(value) {
  const progressChanged=state&&(state.selectedProgressId??state.currentProgressId)!==(value.selectedProgressId??value.currentProgressId);
  if(progressChanged){posterScope=null;posterVictoryKill=null;posterBossIds.clear();posterMode='all';lastReport=null;}
  if($('victory-dialog').open&&(progressChanged||JSON.stringify([state?.report?.slot,state?.report?.cycle,state?.report?.difficulty])!==JSON.stringify([value.report?.slot,value.report?.cycle,value.report?.difficulty])||!value.report?.bosses.some(boss=>boss.id===victoryBossId)))$('victory-dialog').close();
  state=value;
  const reportText=JSON.stringify(value.report),profileText=JSON.stringify(value.profile);
  if(reportText!==lastReport) {drawReport(value.report);clearPoster();lastReport=reportText;}
  drawProgressChoices(value);
  if(profileText!==lastProfile) {drawIdentity(value.profile);clearPoster();lastProfile=profileText;}
  $('connection-message').textContent=value.message;
  $('status-dot').className=`status-dot ${value.syncState}`;
  const statuses={waiting:value.report?'已读取':'等待同步',syncing:'同步中',synced:'已同步',error:'同步失败'};
  $('session-pill').textContent=value.clearing?'清除中':value.linking?'关联中':value.desktopState==='disconnected'?'助手已断开':statuses[value.syncState]??'正在连接';
  const reading=value.cloudState==='reading'||(!value.sdkReady&&value.syncState!=='error');
  const guide=$('sync-guide'),hasReport=Boolean(value.report);
  guide.hidden=reading&&!hasReport;
  // Only a change between empty and populated records resets the user's help toggle.
  if(!guide.hidden&&guideHasReport!==hasReport) {
    if(hasReport&&guide.contains(document.activeElement))$('sync-guide-title').focus();
    guide.open=!hasReport;guideHasReport=hasReport;
  }
  $('sync-guide-title').textContent=hasReport?'使用帮助':'首次同步';
  $('sync-guide-next').textContent=value.syncState==='error'?value.message:value.linking?'正在关联当前B站账号…':value.consent?'账号已关联，等待电脑助手读取战绩。':value.desktopState==='connected'?'助手已连接，将自动同步到当前B站账号。':value.desktopState==='disconnected'?'重新启动助手，再从助手打开默认浏览器继续。':'已启动助手？请从助手打开默认浏览器，连接后会自动同步。';
  $('sync-guide-next').hidden=value.consent&&hasReport;
  $('link-account').disabled=!value.sdkReady||!value.canProfile||value.consent||value.linking||value.cloudState==='reading'||value.clearing;
  $('link-account').textContent=value.linking?'正在关联…':value.syncState==='error'?'重新关联并同步':'关联并同步';
  $('link-account').hidden=value.consent||(!guide.hidden&&guide.open);
  $('guide-link-account').disabled=$('link-account').disabled;
  $('guide-link-account').hidden=value.consent;
  $('guide-link-account').textContent=$('link-account').textContent;
  $('reset-account').hidden=!value.profile||!value.consent;
  $('sync-now').hidden=!value.consent;
  $('connection-strip').hidden=!value.report||(!['error','syncing'].includes(value.syncState)&&value.desktopState!=='disconnected');
  $('reset-account').disabled=!value.sdkReady||value.linking||value.cloudState==='reading'||value.clearing;
  $('sync-now').disabled=!value.consent||!value.profile||!value.report||!value.canWrite||value.syncState==='syncing'||value.clearing;
  $('sync-now').textContent=value.syncState==='error'&&value.profile?'重试同步':'同步战绩';
  $('share-poster').hidden=!value.canShare;
  $('clear-cloud').disabled=!value.sdkReady||!value.canRemove||value.cloudState==='reading'||value.clearing;
  $('clear-cloud').textContent=value.clearing?'正在清除…':'清除已同步战绩';
  $('confirm-clear-cloud').disabled=!value.canRemove||value.clearing;
  $('confirm-clear-cloud').textContent=value.clearing?'正在清除…':'确认清除';
  $('cancel-clear-cloud').disabled=value.clearing;
  applyPosterRoute();
}

const connection=createConnection({onChange:render,onHostMessage:postNative});
render(connection.getState());
$('progress-select').onchange=event=>{connection.selectProgress(event.target.value||null);};

function receiveReport(report) {
  if(!ownToy)return {ok:false,code:'HOST_UNAVAILABLE'};
  try{return connection.receiveReport(report);}catch(error){connection.reportFailure(error);return {ok:false,code:'REPORT_REJECTED'};}
}
if(ownToy) {
  browserChannel=createBrowserChannel({
    onConnect:()=>connection.desktopConnected(),onReport:receiveReport,
    onClear:()=>connection.clearReport(),
    onSyncNow:()=>{if(!state.clearing)void connection.retry();},onDisconnect:()=>connection.desktopDisconnected(),
  });
  window.addEventListener('message',event=>browserChannel.accept(event));
  window.addEventListener('pagehide',()=>browserChannel.close(),{once:true});
}

async function loadSdk() {
  if(!ownToy) {connection.sdkUnavailable();return;}
  try {
    if(!window.toy)await new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js';script.onload=resolve;script.onerror=reject;document.head.append(script);
    });
    if(!window.toy)throw new Error('SDK_UNAVAILABLE');
    sdk=window.toy;attachToyContainer(sdk);await connection.attachSdk(sdk);
  } catch(error) {connection.reportFailure(error);}
}
void loadSdk();

$('link-account').onclick=()=>{$('action-message').hidden=true;void connection.link().catch(error=>connection.reportFailure(error));};
$('guide-link-account').onclick=$('link-account').onclick;
$('tutorial-video').onclick=event=>{
  if(typeof sdk?.navigate!=='function')return;
  event.preventDefault();
  // Call within the click gesture so the official SDK can open the video in the B站 client.
  void sdk.navigate({type:'video',id:'BV1qTxC6mEug'}).catch(()=>actionMessage('视频暂时无法打开，请稍后重试。',true));
};
$('sync-guide').addEventListener('toggle',()=>{if(state)render(state);});
$('reset-account').onclick=()=>{clearPoster();void connection.reconnectAccount().catch(error=>connection.reportFailure(error));};
$('sync-now').onclick=()=>{void connection.retry();};
$('clear-cloud').onclick=()=>{$('clear-cloud-error').hidden=true;$('clear-cloud-dialog').showModal();};
$('cancel-clear-cloud').onclick=()=>{$('clear-cloud-dialog').close();};
$('clear-cloud-dialog').addEventListener('cancel',event=>{if(state.clearing)event.preventDefault();});
$('confirm-clear-cloud').onclick=async()=>{
  if(!state.canRemove||state.clearing)return;
  $('clear-cloud-error').hidden=true;
  try {
    await connection.clearCloudReport();
    $('clear-cloud-dialog').close();
    actionMessage('云端战绩已清除，可重新进行首次同步。');
    $('sync-guide-title').focus();
    $('sync-guide').scrollIntoView({behavior:'smooth',block:'start'});
  } catch(error) {
    $('clear-cloud-error').textContent=error?.code===307044?'操作频繁，请稍后重试。':'清除失败，请重试。';
    $('clear-cloud-error').hidden=false;
  }
};
$('clear-poster-selection').onclick=()=>{posterBossIds.clear();clearPoster();updatePosterSelection();};
function applyPosterRoute() {
  const open=location.hash==='#poster'&&Boolean(state?.report?.bosses.length);
  if(open===posterViewOpen)return;
  if(open) {
    posterHomeScroll=window.scrollY;
    $('home-page').hidden=true;$('poster-page').hidden=false;document.body.classList.add('poster-open');
    posterViewOpen=true;$('poster-scroll').scrollTop=0;$('back-from-poster').focus({preventScroll:true});
  } else {
    clearPoster();posterViewOpen=false;$('poster-page').hidden=true;$('home-page').hidden=false;document.body.classList.remove('poster-open');
    if(location.hash==='#poster')history.replaceState(null,'',posterHomeHash||'#top');
    window.scrollTo(0,posterHomeScroll);
    const target=posterReturnTarget&&!posterReturnTarget.disabled?posterReturnTarget:document.querySelector('.brand');
    target?.focus({preventScroll:true});
  }
}
function openPosterSettings(event) {
  if(!state.report?.bosses.length)return;
  posterMode='all';posterVictoryKill=null;posterBossIds.clear();clearPoster();drawPosterChoices(state.report);$('action-message').hidden=true;
  posterHomeHash=location.hash;posterReturnTarget=event?.currentTarget??$('make-poster');
  if(location.hash!=='#poster')history.pushState({steamToyPoster:true},'','#poster');
  applyPosterRoute();
}
function closePosterPage() {
  if(history.state?.steamToyPoster)history.back();
  else {history.replaceState(null,'',posterHomeHash||'#top');applyPosterRoute();}
}
window.addEventListener('popstate',applyPosterRoute);
window.addEventListener('hashchange',applyPosterRoute);
window.addEventListener('keydown',event=>{if(event.key==='Escape'&&posterViewOpen){event.preventDefault();closePosterPage();}});
$('make-poster').onclick=openPosterSettings;
$('open-poster-from-nav').onclick=openPosterSettings;
$('back-from-poster').onclick=closePosterPage;
$('edit-poster').onclick=()=>{clearPoster();updatePosterSelection();$('poster-scroll').scrollTop=0;$('poster-mode-all').focus({preventScroll:true});};
for(const radio of document.querySelectorAll('[name=poster-mode]'))radio.onchange=()=>{
  posterMode=radio.value;clearPoster();$('poster-page-message').hidden=true;updatePosterSelection();
};
$('confirm-poster').onclick=async()=>{
  if(!state.report)return;
  const selectedIds=selectedPosterIds();if(!selectedIds.length)return;
  const report=structuredClone(state.report),profile=state.profile?structuredClone(state.profile):null,victoryKill=posterVictoryKill;
  const request=++posterRequest;posterBusy=true;$('poster-page-message').hidden=true;$('poster-page').setAttribute('aria-busy','true');updatePosterSelection();
  try {
    const qrBase64=await getEntryQrCode();
    if(request!==posterRequest||!posterViewOpen)return;
    const results=await makePosters(report,profile,selectedIds,qrBase64,victoryKill);
    // Leaving the page or changing account/slot must discard an older export.
    if(request!==posterRequest||!posterViewOpen||JSON.stringify(state.report)!==JSON.stringify(report)||JSON.stringify(state.profile)!==JSON.stringify(profile)||JSON.stringify(selectedPosterIds())!==JSON.stringify(selectedIds)||posterVictoryKill!==victoryKill)return;
    posterPages=results;showPosterPage(0);$('poster-section').hidden=false;$('poster-settings').hidden=true;$('poster-generate').hidden=true;$('poster-actions').hidden=false;$('edit-poster').hidden=false;
    $('poster-page').classList.add('is-preview');$('poster-page-title').textContent='战绩图预览';$('poster-page-message').hidden=true;$('poster-scroll').scrollTop=0;
    if(!qrBase64)actionMessage('当前环境不支持入口二维码，已生成战绩图。');
    $('save-poster').focus({preventScroll:true});
  } catch(error) {
    if(request===posterRequest){$('poster-page-message').hidden=false;$('poster-page-message').textContent=error.message==='POSTER_TOO_LARGE'?'图片过大，请减少选择后重试。':error.message==='ENTRY_QR_FAILED'?'入口二维码生成失败，请重试。':'生成失败，请检查网络后重试。';}
  } finally {if(request===posterRequest){posterBusy=false;$('poster-page').setAttribute('aria-busy','false');updatePosterSelection();}}
};
$('poster-prev').onclick=()=>{if(posterPage>0)showPosterPage(posterPage-1);};
$('poster-next').onclick=()=>{if(posterPage<posterPages.length-1)showPosterPage(posterPage+1);};
$('save-poster').onclick=async()=>{
  if(!poster)return;
  try {
    if(state.canAlbum&&sdk) {
      await sdk.saveImageToAlbum({base64Data:poster.dataUrl,hintMsg:'保存战绩图片'});
      actionMessage('请在相册查看图片。');
    } else {
      const a=document.createElement('a');a.href=poster.dataUrl;a.download=posterPages.length>1?`影之刃零战绩-${posterPage+1}.png`:'影之刃零战绩.png';a.click();actionMessage('已开始下载。');
    }
  } catch {actionMessage('保存失败，请重试。',true);}
};
$('share-poster').onclick=async()=>{
  if(!poster||!state.canShare||!sdk)return;
  try {await sdk.sharePicture({base64Data:poster.dataUrl});$('poster-page-message').hidden=true;}
  catch {actionMessage('分享未打开，可先保存图片。',true);}
};

for(const button of document.querySelectorAll('[data-filter]'))button.onclick=()=>{
  recordFilter=button.dataset.filter;
  for(const item of document.querySelectorAll('[data-filter]'))item.setAttribute('aria-pressed',String(item===button));
  if(state.report)drawBosses(state.report);
};
$('record-order').onchange=event=>{recordOrder=event.target.value;if(state.report)drawBosses(state.report);};
