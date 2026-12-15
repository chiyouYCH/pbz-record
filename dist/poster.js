import {bossName,time,count,duration,difficultyLabel,recordSummary} from './display.js';
import {bossArt} from './boss-art.js';
import {equipmentInfo} from './equipment-catalog.js';

export const BOSSES_PER_POSTER=8;

const FONT='"Microsoft YaHei","PingFang SC",sans-serif';
function box(ctx,x,y,w,h,fill,r=5){ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fillStyle=fill;ctx.fill();}
function surface(ctx,x,y,w,h){
  box(ctx,x,y,w,h,'#12171db3',6);
  ctx.beginPath();ctx.roundRect(x+.5,y+.5,w-1,h-1,6);ctx.strokeStyle='#c4ad8529';ctx.lineWidth=1;ctx.stroke();
}
function label(ctx,value,x,y,size,color='#ece5d7',weight=500){ctx.fillStyle=color;ctx.font=`${weight} ${size}px ${FONT}`;ctx.fillText(String(value),x,y);}
function shorten(ctx,value,width){
  let text=String(value);
  while(ctx.measureText(text).width>width&&text.length>1)text=text.slice(0,-1);
  return text===String(value)?text:text.slice(0,-1)+'…';
}
function ruledTitle(ctx,text,y,note=''){
  ctx.fillStyle='#ad3c32';ctx.fillRect(56,y-24,5,28);label(ctx,text,76,y,28,'#e8dfcd',650);
  if(note){ctx.textAlign='right';label(ctx,note,1024,y-2,17,'#9d9586');ctx.textAlign='left';}
}

/** 静态游戏素材加载失败只留下占位；平台头像继续采用严格身份图片规则。 */
function loadArtwork(src){
  if(!src)return Promise.resolve(null);
  return new Promise(resolve=>{
    const image=new Image();image.crossOrigin='anonymous';
    const timer=setTimeout(()=>finish(null),6000);
    function finish(value){clearTimeout(timer);image.onload=null;image.onerror=null;resolve(value);}
    image.onload=()=>finish(image);image.onerror=()=>finish(null);image.src=src;
  });
}
function contain(ctx,image,x,y,w,h){
  const scale=Math.min(w/image.naturalWidth,h/image.naturalHeight);
  const width=image.naturalWidth*scale,height=image.naturalHeight*scale;
  ctx.drawImage(image,x+(w-width)/2,y+(h-height)/2,width,height);
}
function cover(ctx,image,x,y,w,h){
  const scale=Math.max(w/image.naturalWidth,h/image.naturalHeight);
  const width=image.naturalWidth*scale,height=image.naturalHeight*scale;
  ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
  ctx.drawImage(image,x-(width-w)/2,y-(height-h)/2,width,height);ctx.restore();
}
function bossCard(ctx,boss,image,x,y,difficulty,hasArt){
  const w=475,h=204;
  ctx.save();ctx.beginPath();ctx.roundRect(x,y,w,h,5);ctx.clip();
  const base=ctx.createLinearGradient(x,y,x+w,y+h);base.addColorStop(0,'#11161cc9');base.addColorStop(1,'#2229328c');ctx.fillStyle=base;ctx.fillRect(x,y,w,h);
  if(image)contain(ctx,image,x+135,y+3,335,h-6);
  else label(ctx,hasArt?'图片加载失败':'暂无图片',x+190,y+83,19,'#897f6f');
  const shade=ctx.createLinearGradient(x,y,x+w,y);shade.addColorStop(0,'#0c1115e8');shade.addColorStop(0.58,'#10151a33');shade.addColorStop(1,'#10151a00');ctx.fillStyle=shade;ctx.fillRect(x,y,w,h);
  const lower=ctx.createLinearGradient(x,y+85,x,y+h);lower.addColorStop(0,'#10151a00');lower.addColorStop(1,'#10151ae8');ctx.fillStyle=lower;ctx.fillRect(x,y,w,h);
  ctx.font=`600 17px ${FONT}`;const badge=shorten(ctx,difficulty,206),badgeWidth=ctx.measureText(badge).width+24;
  box(ctx,x+w-badgeWidth-12,y+12,badgeWidth,29,'#11161dd9',3);label(ctx,badge,x+w-badgeWidth,y+33,17,'#d9bd85',600);
  ctx.font=`650 24px ${FONT}`;label(ctx,shorten(ctx,bossName(boss),w-36),x+18,y+132,24,'#f0e8d9',650);
  if(boss.bestTimeMs!==null)label(ctx,`最佳 ${time(boss.bestTimeMs)}`,x+18,y+163,17,'#b3ada1');
  const totals=[['尝试',boss.attempts],['击败',boss.kills]].filter(([,value])=>value!==null).map(([name,value])=>`${name} ${count(value)}`).join(' / ');
  let size=21;ctx.font=`600 ${size}px ${FONT}`;while(ctx.measureText(totals).width>w-36&&size>13){size--;ctx.font=`600 ${size}px ${FONT}`;}
  if(totals){ctx.textAlign='right';label(ctx,totals,x+w-18,y+188,size,'#dcc494',600);ctx.textAlign='left';}ctx.restore();
  ctx.beginPath();ctx.roundRect(x+.5,y+.5,w-1,h-1,5);ctx.strokeStyle='#c4ad8529';ctx.lineWidth=1;ctx.stroke();
}
function equipmentTile(ctx,slot,info,image,x,y){
  const w=151,h=136;surface(ctx,x,y,w,h);
  if(slot?.id&&image)contain(ctx,image,x+22,y+4,w-44,92);
  else if(slot?.id)label(ctx,info?'图片加载失败':'暂无图片',x+31,y+62,15,'#817969');
  else{
    ctx.textAlign='center';label(ctx,slot===null?'未记录':'空槽',x+w/2,y+62,19,'#807b6d');ctx.textAlign='left';
  }
  const text=slot?.id?(info?.name??'未知装备'):'';
  ctx.font=`500 17px ${FONT}`;ctx.textAlign='center';label(ctx,shorten(ctx,text,w-16),x+w/2,y+121,17,'#d8cfbd');ctx.textAlign='left';
  if(slot?.id&&['主武器','影之武装'].includes(info?.kind)){
    if(slot.level!==null){ctx.textAlign='right';label(ctx,`+${slot.level}`,x+w-8,y+23,17,'#d6b77c',650);ctx.textAlign='left';}
  }
}
function equipmentGroup(ctx,title,slots,loaded,x,y,width){
  label(ctx,title,x,y,19,'#c5b897',600);
  if(slots===null){surface(ctx,x,y+15,width,136);label(ctx,'装备栏未记录',x+17,y+91,19,'#847d6d');return;}
  if(slots.length===0){surface(ctx,x,y+15,width,136);label(ctx,'未装备',x+17,y+91,19,'#847d6d');return;}
  slots.forEach((slot,i)=>{
    const info=slot?.id?equipmentInfo(slot.id):null;
    equipmentTile(ctx,slot,info,slot?.id?loaded.get(slot.id):null,x+i*163,y+15);
  });
}

/** 只接受当前报告里明确选中的记录；127为已发布报告的Boss容量。 */
export function selectedPosterBosses(report,selectedBossIds){
  if(!Array.isArray(selectedBossIds))throw new Error('POSTER_SELECTION_INVALID');
  if(!selectedBossIds.length)throw new Error('POSTER_SELECTION_EMPTY');
  if(selectedBossIds.length>127)throw new Error('POSTER_SELECTION_LIMIT');
  if(new Set(selectedBossIds).size!==selectedBossIds.length)throw new Error('POSTER_SELECTION_INVALID');
  return selectedBossIds.map(id=>{
    const boss=report.bosses.find(record=>record.id===id);
    if(!boss)throw new Error('POSTER_SELECTION_INVALID');
    return boss;
  });
}

/** 按图片容量分页，完整保留选择顺序，不截断战斗或阶段记录。 */
export function posterPages(report,selectedBossIds){
  const bosses=selectedPosterBosses(report,selectedBossIds),pages=[];
  for(let i=0;i<bosses.length;i+=BOSSES_PER_POSTER)pages.push(bosses.slice(i,i+BOSSES_PER_POSTER));
  return pages;
}

/** 默认最近一次真实观测；指定序号必须属于选中的 Boss，禁止以当前装备补齐。 */
export function selectedVictory(boss,kill=null){
  const records=boss.victories??[];
  if(kill===null)return records.at(-1)??null;
  const victory=records.find(item=>item.kill===kill);
  if(!victory)throw new Error('POSTER_VICTORY_INVALID');
  return victory;
}

function singleBoss(ctx,boss,image,art,report){
  ctx.textAlign='right';label(ctx,report.cycle??'周目未知',1024,252,19,'#bfa88a');ctx.textAlign='left';
  const glow=ctx.createRadialGradient(540,620,15,540,620,510);glow.addColorStop(0,'#b49b712d');glow.addColorStop(.6,'#6e736a12');glow.addColorStop(1,'#10151a00');
  ctx.fillStyle=glow;ctx.fillRect(56,278,968,738);
  ctx.save();ctx.translate(540,884);ctx.scale(1,.12);
  const floor=ctx.createRadialGradient(0,0,0,0,0,320);floor.addColorStop(0,'#0b0f16aa');floor.addColorStop(.6,'#b49b7119');floor.addColorStop(1,'#10151a00');ctx.fillStyle=floor;ctx.fillRect(-320,-320,640,640);ctx.restore();
  if(image)contain(ctx,image,110,299,860,620);
  else {ctx.textAlign='center';label(ctx,art?'图片加载失败':'暂无图片',540,612,25,'#9c8f7a');ctx.textAlign='left';}
  ctx.font=`600 22px ${FONT}`;const difficulty=difficultyLabel(report.difficulty),badgeWidth=ctx.measureText(difficulty).width+36;
  box(ctx,1000-badgeWidth,302,badgeWidth,42,'#11161dd9',3);label(ctx,difficulty,1018-badgeWidth,331,22,'#dec08a',600);
  let nameSize=44;const name=bossName(boss);ctx.font=`650 ${nameSize}px ${FONT}`;
  while(ctx.measureText(name).width>904&&nameSize>30){nameSize--;ctx.font=`650 ${nameSize}px ${FONT}`;}
  ctx.textAlign='center';label(ctx,shorten(ctx,name,904),540,973,nameSize,'#f0e5d2',650);ctx.textAlign='left';
  ctx.fillStyle='#b66a4b88';ctx.fillRect(516,999,48,2);
  const metrics=[['尝试次数',boss.attempts,count],['击败次数',boss.kills,count],['最佳用时',boss.bestTimeMs,time]].filter(([,value])=>value!==null);
  if(metrics.length)surface(ctx,56,1032,968,120);
  metrics.forEach(([name,rawValue,format],i)=>{
    const left=56+i*(968/metrics.length),value=format(rawValue);
    if(i){ctx.fillStyle='#c4ad8529';ctx.fillRect(left,1050,1,83);}
    let size=37;ctx.font=`650 ${size}px ${FONT}`;while(ctx.measureText(value).width>Math.floor(968/metrics.length)-48&&size>17){size--;ctx.font=`650 ${size}px ${FONT}`;}
    label(ctx,value,left+22,1088,size,i===0?'#e2a18a':'#e8ddc6',650);label(ctx,name,left+22,1127,20,'#aa9e86');
  });
}

/** 本机绘图，不上传图片；全部记录按8项分页，头像、二维码和公共素材只载入一次。 */
export async function makePosters(report,profile,selectedBossIds,qrBase64=null,victoryKill=null){
  const pages=posterPages(report,selectedBossIds),single=selectedBossIds.length===1;
  const allBosses=pages.flat();
  const victory=single?selectedVictory(allBosses[0],victoryKill):null;
  const equipment=single?(victory?.equipment??null):(report.equipment??null);
  const groups=single&&!victory?[]:[equipment?.mainWeapons??null,equipment?.shadowWeapons??null,equipment?.medicines??null,equipment?.accessories??null];
  const ids=[...new Set(groups.flatMap(slots=>(slots??[]).flatMap(slot=>slot?.id?[slot.id]:[])))];
  const artById=new Map(allBosses.map(boss=>[boss.id,bossArt(boss.id)]));
  const artSources=[...new Set([...artById.values()].flatMap(art=>art?.src?[art.src]:[]))];
  const linked=profile!==null&&profile?.isDemo===false;
  const [background,artImages,equipmentImages,avatar,qrCode]=await Promise.all([
    loadArtwork('./assets/backgrounds/temple.webp'),
    Promise.all(artSources.map(src=>loadArtwork(src))),
    Promise.all(ids.map(id=>loadArtwork(equipmentInfo(id)?.image))),
    linked&&profile.avatar?new Promise((resolve,reject)=>{const image=new Image();image.crossOrigin='anonymous';image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('头像加载失败，请重试'));image.src=profile.avatar;}):Promise.resolve(null),
    qrBase64?new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('ENTRY_QR_FAILED'));image.src=qrBase64;}):Promise.resolve(null),
  ]);
  const loadedArt=new Map(artSources.map((src,i)=>[src,artImages[i]]));
  const loadedEquipment=new Map(ids.map((id,i)=>[id,equipmentImages[i]]));
  return pages.map((bosses,pageIndex)=>{
    const arts=bosses.map(boss=>artById.get(boss.id));
    const bossImages=arts.map(art=>loadedArt.get(art?.src));
    return drawPosterPage(report,profile,bosses,single,pageIndex,pages.length,{background,bossImages,arts,loadedEquipment,groups,avatar,qrCode,victory});
  });
}

function drawPosterPage(report,profile,bosses,single,pageIndex,pageCount,{background,bossImages,arts,loadedEquipment,groups,avatar,qrCode,victory}){
  const rows=Math.ceil(bosses.length/2);
  const cardsY=434,cardsBottom=cardsY+rows*218-14,equipmentY=single?1210:cardsBottom+70,equipmentBottom=equipmentY+367,footerY=single&&!victory?1188:equipmentBottom+24;
  const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=footerY+(qrCode?192:48);const ctx=canvas.getContext('2d');
  ctx.fillStyle='#10151a';ctx.fillRect(0,0,canvas.width,canvas.height);
  if(background){ctx.save();ctx.globalAlpha=.35;cover(ctx,background,0,0,canvas.width,canvas.height);ctx.restore();}
  const veil=ctx.createLinearGradient(0,0,0,canvas.height);veil.addColorStop(0,'#0c101599');veil.addColorStop(.35,'#10151ac4');veil.addColorStop(1,'#0c1015db');ctx.fillStyle=veil;ctx.fillRect(0,0,canvas.width,canvas.height);
  const light=ctx.createRadialGradient(700,300,20,540,550,1000);light.addColorStop(0,'#b49b710f');light.addColorStop(1,'#10151a00');ctx.fillStyle=light;ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#a1382e';ctx.fillRect(56,39,7,43);label(ctx,'影之刃零战绩',83,76,43,'#eadfc9',650);
  const demo=report.source==='demo';if(demo)label(ctx,'演示数据',58,104,18,'#e4ad91');
  surface(ctx,56,119,968,100);
  const linked=profile!==null&&profile?.isDemo===false;
  if(linked&&avatar){
    ctx.save();ctx.beginPath();ctx.roundRect(76,133,72,72,8);ctx.clip();ctx.drawImage(avatar,76,133,72,72);ctx.restore();
  }else{box(ctx,76,133,72,72,'#3c43454d',8);}
  ctx.font=`650 32px ${FONT}`;label(ctx,shorten(ctx,linked?profile.nickname:'未关联账号',830),170,181,32,'#f0e8d9',650);
  if(single)singleBoss(ctx,victory?{...bosses[0],attempts:victory.attempts,kills:victory.kill,bestTimeMs:victory.bestTimeMs}:bosses[0],bossImages[0],arts[0],report);
  else {
    const achievement=report.schemaVersion===1?'未同步':report.localAchievementCount===null?'未记录':count(report.localAchievementCount);
    const metrics=[['存档身陨',report.totalDeaths===null?'—':`${count(report.totalDeaths)} 次`],['Boss击败数',`${recordSummary(report.bosses).cleared}`],['本地成就',achievement],['存档时长',duration(report.playTimeSeconds)]];
    surface(ctx,56,243,968,105);
    metrics.forEach(([name,value],i)=>{
      const x=56+i*242;if(i){ctx.fillStyle='#c4ad8529';ctx.fillRect(x,260,1,71);}
      let size=32;ctx.font=`650 ${size}px ${FONT}`;while(ctx.measureText(value).width>206&&size>14){size--;ctx.font=`650 ${size}px ${FONT}`;}
      label(ctx,value,x+18,289,size,i===0?'#e2a18a':'#e8ddc6',650);label(ctx,name,x+18,328,18,'#a99e86');
    });
    ruledTitle(ctx,'Boss 战绩',392,`${report.cycle??'周目未知'} · ${difficultyLabel(report.difficulty)}`);
    bosses.forEach((boss,i)=>bossCard(ctx,boss,bossImages[i],56+(i%2)*493,cardsY+Math.floor(i/2)*218,difficultyLabel(report.difficulty),Boolean(arts[i]?.src)));
    if(pageCount>1){ctx.textAlign='right';label(ctx,`第 ${pageIndex+1}/${pageCount} 张`,1024,cardsBottom+28,17,'#9b8e74');ctx.textAlign='left';}
  }
  if(!single||victory){
    ruledTitle(ctx,single?'击败时装备':'当前装备',equipmentY,single?`第 ${victory.kill} 次击败`:'');
    equipmentGroup(ctx,'主武器',groups[0],loadedEquipment,56,equipmentY+37,314);
    equipmentGroup(ctx,'影之武装',groups[1],loadedEquipment,382,equipmentY+37,314);
    equipmentGroup(ctx,'药瓶',groups[2],loadedEquipment,708,equipmentY+37,314);
    equipmentGroup(ctx,'饰品',groups[3],loadedEquipment,56,equipmentY+215,968);
  }
  const date=new Date(victory?.capturedAt??report.capturedAt),updated=`${victory?'装备记录于':'更新于'} ${date.toLocaleString('zh-CN',{hour12:false})}`;
  if(qrCode){
    ctx.fillStyle='#c4ad8529';ctx.fillRect(56,footerY-6,968,1);
    label(ctx,updated,56,footerY+103,17,'#969080');
    ctx.textAlign='right';label(ctx,'扫码打开工具',844,footerY+103,17,'#a99e86');ctx.textAlign='left';
    // 保留完整白边；关闭插值，避免小尺寸二维码边缘发糊。
    ctx.save();ctx.imageSmoothingEnabled=false;ctx.fillStyle='#fff';
    ctx.fillRect(864,footerY+16,160,160);ctx.drawImage(qrCode,864,footerY+16,160,160);ctx.restore();
  }else{
    ctx.fillStyle='#c4ad8529';ctx.fillRect(56,footerY-6,968,1);
    label(ctx,updated,56,footerY+24,17,'#807d70');
  }
  try {
    const dataUrl=canvas.toDataURL('image/png');
    if(dataUrl.length>5242880)throw new Error('POSTER_TOO_LARGE');
    return {dataUrl,base64Length:dataUrl.length};
  } finally {
    // 多页只保留编码后的PNG；逐页释放位图，避免全部模式累积大画布。
    canvas.width=0;canvas.height=0;
  }
}
