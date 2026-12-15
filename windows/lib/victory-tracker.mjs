import {validateVictory,validateEquipment} from '../../dist/report.js';

/** @typedef {{id:string,kills:number|null}} KillWatermark */
/** @typedef {{id:string,snapshot:import('../../dist/report.js').VictorySnapshot}} SavedVictory */
/** @typedef {{id:string,attempts:number,kills:number}} AccountRecord */
/** @typedef {{id:string,accountAttempts:number,accountKills:number,kill:number,stage:'fighting'|'won',capturedAt:string,equipment:import('../../dist/report.js').EquipmentReport}} FightObservation */
/** @typedef {{scope:string,highWater:KillWatermark[],victories:SavedVictory[],unverifiedVictories:SavedVictory[],accounts:AccountRecord[]|null,fights:FightObservation[]}} VictoryScope */
/** @typedef {{version:2,scopes:VictoryScope[]}} VictoryState */
const isPoint=id=>/^steamtoy_longzhu_point_[1-5]$/.test(id);
const native='BP_Monster_MoTian_LongZhu_01';
const invalid=()=>{throw new Error('PBZ_VICTORY_STATE: invalid local combat equipment');};
const count=value=>Number.isSafeInteger(value)&&value>=0;
function fields(value,keys){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key))||keys.some(key=>!(key in value)))invalid();}

export function validateVictoryState(state){
  fields(state,['version','scopes']);if(![1,2].includes(state.version)||!Array.isArray(state.scopes))invalid();
  const scopes=new Set();
  for(const bucket of state.scopes){
    fields(bucket,state.version===1?['scope','highWater','victories']:['scope','highWater','victories','unverifiedVictories','accounts','fights']);
    if(typeof bucket.scope!=='string'||!bucket.scope||scopes.has(bucket.scope)||!Array.isArray(bucket.highWater)||!Array.isArray(bucket.victories))invalid();scopes.add(bucket.scope);
    const ids=new Set();
    for(const record of bucket.highWater){fields(record,['id','kills']);if(typeof record.id!=='string'||!record.id||ids.has(record.id)||record.kills!==null&&!count(record.kills))invalid();ids.add(record.id);}
    for(const records of state.version===1?[bucket.victories]:[bucket.victories,bucket.unverifiedVictories]){
      if(!Array.isArray(records))invalid();const keys=new Set();
      for(const victory of records){
        fields(victory,['id','snapshot']);if(!ids.has(victory.id))invalid();validateVictory(victory.snapshot);
        const key=JSON.stringify([victory.id,victory.snapshot.kill]);if(keys.has(key)||victory.snapshot.kill>(bucket.highWater.find(item=>item.id===victory.id).kills??0))invalid();keys.add(key);
      }
    }
    if(state.version===2){
      if(bucket.accounts!==null)validateAccounts(bucket.accounts);if(!Array.isArray(bucket.fights))invalid();const active=new Set();
      for(const fight of bucket.fights){
        fields(fight,['id','accountAttempts','accountKills','kill','stage','capturedAt','equipment']);
        const key=JSON.stringify([fight.id,fight.kill]);if(typeof fight.id!=='string'||!fight.id||active.has(key)||isPoint(fight.id)||!count(fight.accountAttempts)||!count(fight.accountKills)||!count(fight.kill)||fight.kill<1||!['fighting','won'].includes(fight.stage))invalid();active.add(key);
        validateVictory({kill:fight.kill,attempts:null,bestTimeMs:null,capturedAt:fight.capturedAt,equipment:fight.equipment});
      }
    }
  }
  return state;
}
function validateAccounts(records){
  if(!Array.isArray(records))invalid();const ids=new Set();
  for(const record of records){fields(record,['id','attempts','kills']);if(typeof record.id!=='string'||!record.id||ids.has(record.id)||!count(record.attempts)||!count(record.kills))invalid();ids.add(record.id);}
}

/** Account counters are an event signal only. They must never replace the
 * current slot's cycle/difficulty statistics. Native mergeRecord defaults absent
 * counts to zero; malformed present fields are errors rather than guessed zeroes.
 * @param {object|null} advanced Decoded __Advanced__ section, read-only.
 * @param {number} difficulty Current native difficulty code.
 * @returns {AccountRecord[]|null} null means the native event source is absent.
 */
export function accountCombatRecords(advanced,difficulty){
  if(advanced?.BossRecord===undefined)return null;
  const root=advanced.BossRecord;if(!root||typeof root!=='object'||Array.isArray(root))invalid();const records=[];
  for(const [id,boss] of Object.entries(root)){
    if(!boss||typeof boss!=='object'||!boss.Records||typeof boss.Records!=='object'||Array.isArray(boss.Records))invalid();
    const value=boss.Records[String(difficulty)];if(value===undefined)continue;
    if(!value||typeof value!=='object'||Array.isArray(value))invalid();
    const attempts=value.AttemptCount===undefined?0:value.AttemptCount,kills=value.KillCount===undefined?0:value.KillCount;
    if(!count(attempts)||!count(kills))invalid();records.push({id,attempts,kills});
  }
  return records;
}

/** Lock equipment on an independently observed native account engage. A later
 * account kill seals that same equipment; the delayed slot save supplies public
 * counters. When no engage equipment was captured, the user explicitly accepts
 * the prior single-kill slot-save equipment as a fallback (it may be post-fight).
 * Previously archived snapshots remain visible by the user's explicit choice.
 * A restart/scope switch is a new baseline; in-flight fights are not inferred.
 * @param {VictoryState|object|null} previousState Published v1 or current v2.
 * @param {import('../../dist/report.js').SaveReport|null} previousReport Continuous same-scope read, or null.
 * @param {import('../../dist/report.js').SaveReport} report Current read, including confirmed dragon details.
 * @param {string} scope Current slot cycle + difficulty.
 * @param {AccountRecord[]|null} accounts Immediate native account event counters.
 */
export function observeVictories(previousState,previousReport,report,scope,accounts){
  if(previousState!==null)validateVictoryState(previousState);if(accounts!==null)validateAccounts(accounts);
  const state=previousState===null?{version:2,scopes:[]}:previousState.version===1?{version:2,scopes:previousState.scopes.map(bucket=>({...structuredClone(bucket),victories:[],unverifiedVictories:structuredClone(bucket.victories),accounts:null,fights:[]}))}:structuredClone(previousState);
  // Released v1/v2 histories already exist. Restore their original snapshots
  // without overwriting a newer record for the same Boss and kill; keep backups.
  for(const saved of state.scopes){
    for(const legacy of saved.unverifiedVictories){
      if(!saved.victories.some(item=>item.id===legacy.id&&item.snapshot.kill===legacy.snapshot.kill))saved.victories.push(structuredClone(legacy));
    }
  }
  let bucket=state.scopes.find(item=>item.scope===scope);
  if(!bucket){bucket={scope,highWater:[],victories:[],unverifiedVictories:[],accounts:null,fights:[]};state.scopes.push(bucket);}
  const baseline=previousReport===null||previousState?.version!==2;
  const rollback=Boolean(previousReport&&previousReport.playTimeSeconds!==null&&report.playTimeSeconds!==null&&report.playTimeSeconds<previousReport.playTimeSeconds);
  if(baseline)for(const item of state.scopes)item.fights=[];
  if(rollback||accounts===null)bucket.fights=[];
  if(accounts!==null)bucket.fights=bucket.fights.filter(fight=>accounts.some(record=>record.id===fight.id));
  if(!baseline&&!rollback&&accounts!==null&&bucket.accounts!==null){
    for(const record of accounts){
      const prior=bucket.accounts.find(item=>item.id===record.id)??{attempts:0,kills:0};
      const da=record.attempts-prior.attempts,dk=record.kills-prior.kills;
      const fighting=bucket.fights.find(fight=>fight.id===record.id&&fight.stage==='fighting');
      if(da===0&&dk===1&&fighting&&fighting.accountAttempts===record.attempts&&fighting.accountKills===prior.kills){
        fighting.stage='won';fighting.capturedAt=report.capturedAt;
      }else if(da!==0||dk!==0){
        bucket.fights=bucket.fights.filter(fight=>fight.id!==record.id||da>=0&&dk>=0&&fight.stage==='won');
        // A combined engage+kill write cannot prove pre-victory equipment.
        if(da===1&&dk===0&&report.equipment!==null){
          validateEquipment(report.equipment);
          const raw=report.bosses.find(boss=>boss.id===record.id);
          const high=bucket.highWater.find(item=>item.id===record.id)?.kills??0;
          const waiting=bucket.fights.filter(fight=>fight.id===record.id).reduce((n,fight)=>Math.max(n,fight.kill),0);
          const kill=Math.max(raw?.kills??0,high,waiting)+1;if(!count(kill))invalid();
          bucket.fights.push({id:record.id,accountAttempts:record.attempts,accountKills:record.kills,kill,stage:'fighting',capturedAt:report.capturedAt,equipment:structuredClone(report.equipment)});
        }
      }
    }
  }
  const newlyRecorded=[];
  for(const fight of bucket.fights.filter(item=>item.stage==='won')){
    const boss=report.bosses.find(item=>item.id===fight.id);
    const high=bucket.highWater.find(item=>item.id===fight.id)?.kills??0;
    if(boss?.kills!==null&&boss?.kills>=fight.kill&&fight.kill>high&&!bucket.victories.some(item=>item.id===fight.id&&item.snapshot.kill===fight.kill)){
      const snapshot={kill:fight.kill,attempts:boss.kills===fight.kill?boss.attempts:null,bestTimeMs:boss.kills===fight.kill?boss.bestTimeMs:null,capturedAt:fight.capturedAt,equipment:structuredClone(fight.equipment)};
      bucket.victories.push({id:fight.id,snapshot});newlyRecorded.push({id:fight.id,snapshot});
    }
  }
  if(!baseline&&!rollback){
    for(const boss of report.bosses.filter(item=>!isPoint(item.id))){
      const prior=previousReport.bosses.find(item=>item.id===boss.id),before=prior?prior.kills:0;
      const high=bucket.highWater.find(item=>item.id===boss.id)?.kills??0;
      if(before===null||boss.kills===null||boss.kills!==before+1||boss.kills<=high||bucket.victories.some(item=>item.id===boss.id&&item.snapshot.kill===boss.kills))continue;
      // The gameplay slot may settle before the account kill flush: an already
      // captured engage still has priority over the equipment in this late save.
      const engaged=bucket.fights.find(fight=>fight.id===boss.id&&fight.kill===boss.kills);
      const equipment=engaged?.equipment??report.equipment;if(equipment===null)continue;
      const snapshot={kill:boss.kills,attempts:boss.attempts,bestTimeMs:boss.bestTimeMs,capturedAt:report.capturedAt,equipment:structuredClone(equipment)};
      bucket.victories.push({id:boss.id,snapshot});newlyRecorded.push({id:boss.id,snapshot});
    }
  }
  bucket.fights=bucket.fights.filter(fight=>!bucket.victories.some(item=>item.id===fight.id&&item.snapshot.kill===fight.kill)&&(fight.stage==='fighting'||!report.bosses.some(boss=>boss.id===fight.id&&boss.kills!==null&&boss.kills>=fight.kill)));

  const nativeWin=newlyRecorded.find(item=>item.id===native);
  if(nativeWin&&!baseline&&!rollback){
    for(const boss of report.bosses.filter(item=>isPoint(item.id))){
      const prior=previousReport.bosses.find(item=>item.id===boss.id),high=bucket.highWater.find(item=>item.id===boss.id)?.kills??0;
      if(boss.kills!==null&&boss.kills===(prior?.kills??0)+1&&boss.kills>high){
        bucket.victories.push({id:boss.id,snapshot:{...structuredClone(nativeWin.snapshot),kill:boss.kills,attempts:boss.attempts,bestTimeMs:boss.bestTimeMs}});
      }
    }
  }
  for(const boss of report.bosses){
    const high=bucket.highWater.find(item=>item.id===boss.id);
    if(!high)bucket.highWater.push({id:boss.id,kills:boss.kills});else if(boss.kills!==null)high.kills=Math.max(high.kills??0,boss.kills);
  }
  bucket.accounts=structuredClone(accounts);
  const bosses=report.bosses.map(boss=>({...boss,victories:bucket.victories.filter(item=>item.id===boss.id&&boss.kills!==null&&item.snapshot.kill<=boss.kills).map(item=>structuredClone(item.snapshot)).sort((a,b)=>a.kill-b.kill)}));
  validateVictoryState(state);
  return {state,bosses};
}
