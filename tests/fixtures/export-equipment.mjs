import {writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {equipmentScenarios,expectedEquipment,equipmentGroups} from './equipment-scenarios.mjs';
if(!process.argv[2])throw new Error('Provide a local test-output JSON path');
const cases=equipmentScenarios().map(item=>({...item,expectedCards:equipmentGroups.map(([group])=>item.expected[group].map(slot=>({id:slot.id,level:slot.level,name:expectedEquipment(slot.id).name,image:expectedEquipment(slot.id).localFile,windowsImage:expectedEquipment(slot.id).localFile.replace('./assets/','').replace('.webp','.png')})))}));
await mkdir(path.dirname(path.resolve(process.argv[2])),{recursive:true});
await writeFile(process.argv[2],JSON.stringify(cases));
console.log(JSON.stringify({cases:cases.length,cardsPerCase:12}));
