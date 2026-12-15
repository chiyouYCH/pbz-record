import {bossInfo} from './boss-art.js';

export function bossName(boss) {return boss.name??bossInfo(boss.id)?.name??'未知 Boss';}
export function duration(seconds) {return seconds===null?'—':`${Math.floor(seconds/3600)}小时${String(Math.floor(seconds%3600/60)).padStart(2,'0')}分`;}
export function count(value) {return value===null?'—':value.toLocaleString('zh-CN');}
export function time(ms) {return ms===null?'—':`${Math.floor(ms/60000)}:${String(Math.floor(ms/1000)%60).padStart(2,'0')}`;}

// 已核实 build 26266538 的 EDifficultMode 枚举及游戏内难度顺序；0/5 为内部/边界值，不编造中文名。
const difficulties={1:'入阵者',2:'破局者',3:'逆天者',4:'六十六天'};
export function difficultyLabel(value) {
  if(value===null)return '难度未知';
  const code=/^难度代码 (\d+)$/.exec(value);
  return code?(difficulties[code[1]]??'难度未识别'):value;
}
export function recordSummary(bosses) {
  // A native dragon total and its location details describe the same Boss.
  // Released reports without a total retain their existing summary behavior.
  const records=bosses.some(boss=>boss.id==='BP_Monster_MoTian_LongZhu_01')
    ?bosses.filter(boss=>!/^steamtoy_longzhu_point_[1-5]$/.test(boss.id)):bosses;
  const cleared=records.filter(boss=>boss.kills!==null&&boss.kills>0).length;
  const mostAttempted=records.reduce((current,boss)=>boss.attempts!==null&&(!current||boss.attempts>current.attempts)?boss:current,null);
  return {cleared,pending:records.length-cleared,mostAttempted};
}
