import {equipmentInfo} from './equipment-catalog.js';
import {count} from './display.js';

const $=id=>document.getElementById(id);

export function drawEquipment(report) {
  const equipment=report.equipment??null;
  $('equipment-groups').replaceChildren();
  if(!equipment) {
    $('equipment-count').textContent='暂无记录';
    $('equipment-note').hidden=report.schemaVersion!==1;
    $('equipment-note').textContent='用新版电脑助手同步后显示装备与成就。';
    return;
  }
  const groups=[['mainWeapons','主武器'],['shadowWeapons','影之武装'],['medicines','药瓶'],['accessories','饰品']];
  const equipped=groups.reduce((n,[key])=>n+(equipment[key]?.filter(slot=>slot?.id!==null&&slot?.id!==undefined).length??0),0);
  const complete=groups.every(([key])=>equipment[key]!==null&&equipment[key].every(slot=>slot!==null));
  $('equipment-count').textContent=complete?`${equipped} 件装备`:'';
  $('equipment-note').hidden=true;
  drawEquipmentGroups($('equipment-groups'),equipment);
}

export function drawEquipmentGroups(container,equipment){
  container.replaceChildren();
  if(!equipment)return;
  const groups=[['mainWeapons','主武器'],['shadowWeapons','影之武装'],['medicines','药瓶'],['accessories','饰品']];
  for(const [key,name] of groups) {
    const group=document.createElement('div');group.className=`equipment-group ${key}`;
    const heading=document.createElement('h3');heading.textContent=name;group.append(heading);
    const slots=equipment[key];
    if(slots===null||!slots.length) {
      const message=document.createElement('p');message.className='equipment-missing';message.textContent=slots===null?'未记录':'未装备';group.append(message);
    } else {
      const grid=document.createElement('div');grid.className='equipment-grid';
      for(const [index,slot] of slots.entries()) {
        const item=document.createElement('article');item.className='equipment-item';
        const info=slot?.id?equipmentInfo(slot.id):null;
        const visual=document.createElement('div');visual.className='equipment-visual';
        const empty=document.createElement('span');empty.className='equipment-placeholder';empty.textContent=slot?.id?'◇':'＋';empty.setAttribute('aria-hidden','true');visual.append(empty);
        if(info?.image){const image=document.createElement('img');image.alt='';image.loading='lazy';image.src=info.image;image.onload=()=>empty.hidden=true;image.onerror=()=>image.remove();visual.append(image);}
        if(slot?.id&&slot.level!==null&&['mainWeapons','shadowWeapons'].includes(key)){
          const level=document.createElement('span');level.className='equipment-level';level.textContent=`+${count(slot.level)}`;level.title='强化等级';visual.append(level);
        }
        const title=document.createElement('h4');title.textContent=slot===null?'未记录':slot.id===null?'空槽':info?.name??'未知装备';
        if(slot?.id)title.title=info?.name??'未知装备';
        item.append(visual,title);
        if(key==='medicines'){const position=document.createElement('span');position.className='slot-caption';position.textContent=index===0?'上栏':'下栏';visual.append(position);}
        grid.append(item);
      }
      group.append(grid);
    }
    container.append(group);
  }
}
