import {readFileSync} from 'node:fs';
import {projectReport} from '../../windows/lib/stats.mjs';

// Expected names/images come from the separately recorded source catalog, not the lookup being tested.
export const equipmentEntries=JSON.parse(readFileSync(new URL('../../evidence/equipment-catalog-provenance.json',import.meta.url))).entries;
export const equipmentGroups=[['mainWeapons','主武器',2],['shadowWeapons','影之武装',2],['medicines','药瓶',2],['accessories','饰品',6]];
const names=new Map(equipmentEntries.map(item=>[item.id.toLowerCase(),item]));
export function expectedEquipment(id){return names.get(id.toLowerCase());}
function scenario(item,group,index,id,variant){
  const equipment=Object.fromEntries(equipmentGroups.map(([key,kind,size])=>[key,equipmentEntries.filter(entry=>entry.kind===kind).slice(0,size).map((entry,i)=>({id:entry.id,level:key==='mainWeapons'||key==='shadowWeapons'?[0,8][i%2]:0}))]));
  equipment[group][index]={id,level:variant==='upper'?null:variant==='lower'?0:8};
  const inventory={
    MainWeapons:equipment.mainWeapons.map(slot=>slot.id),MainWeaponInfos:{},
    ShaqiWeapons:equipment.shadowWeapons.map(slot=>slot.id),ShaChiWeaponInfo:{},
    TopMedicine:equipment.medicines[0].id,BottomMedicine:equipment.medicines[1].id,MedicineInfos:{},
    AccessoryIDs:equipment.accessories.map(slot=>slot.id),AccessoryInfos:{},
  };
  for(const [key,infoKey,levelField]of [['mainWeapons','MainWeaponInfos','WeaponLevel'],['shadowWeapons','ShaChiWeaponInfo','ShaChiWeaponLevel'],['medicines','MedicineInfos','CurrentLevel'],['accessories','AccessoryInfos','CurrentLevel']])
    for(const slot of equipment[key])if(slot.level!==null)inventory[infoKey][slot.id]={[levelField]:slot.level};
  // Reusing the same ID in another slot also shares its real inventory-level entry.
  for(const [key,infoKey,levelField]of [['mainWeapons','MainWeaponInfos','WeaponLevel'],['shadowWeapons','ShaChiWeaponInfo','ShaChiWeaponLevel'],['medicines','MedicineInfos','CurrentLevel'],['accessories','AccessoryInfos','CurrentLevel']])
    for(const slot of equipment[key])slot.level=inventory[infoKey][slot.id]?.[levelField]??null;
  const gameplay={PBZGameSystem:{DifficultModeByte:3,HasGameTime:19225,CycleCount:0,CycleCountSchema:2},Inventory:inventory};
  const slots=[{name:'AutoSave0',payload:Buffer.from(JSON.stringify(gameplay))}];
  const report=projectReport(slots,{buildId:'26266538',capturedAt:'2026-10-31T12:00:00Z'});
  return {label:`${item.id}/${variant}/${group}[${index}]`,group,index,id,expected:equipment,report};
}
export function equipmentScenarios(){
  const cases=[];
  for(const item of equipmentEntries){
    const [group,,size]=equipmentGroups.find(([,kind])=>kind===item.kind);
    for(let index=0;index<size;index++)for(const [variant,id]of [['canonical',item.id],['lower',item.id.toLowerCase()],['upper',item.id.toUpperCase()]])cases.push(scenario(item,group,index,id,variant));
  }
  const medicine=equipmentEntries.find(item=>item.id==='KuYe');
  for(let index=0;index<2;index++)cases.push(scenario(medicine,'medicines',index,'Kuye','real-save'));
  return cases;
}
