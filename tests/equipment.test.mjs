import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {equipmentInfo} from '../dist/equipment-catalog.js';
import {parseReport,encodeStorage,decodeStorage,storageSize} from '../dist/report.js';
import {createConnection} from '../dist/connection.js';
import {equipmentEntries,equipmentGroups,equipmentScenarios,expectedEquipment} from './fixtures/equipment-scenarios.mjs';

const cases=equipmentScenarios();
test('132 independently sourced items have unambiguous FName lookups, names and images for all letter cases',()=>{
  assert.equal(equipmentEntries.length,132);
  const unique=new Map();
  for(const entry of equipmentEntries){
    assert.match(entry.id,/^[A-Za-z0-9_]+$/);
    assert.ok(!unique.has(entry.id.toLowerCase()));unique.set(entry.id.toLowerCase(),entry);
    for(const id of [entry.id,entry.id.toLowerCase(),entry.id.toUpperCase()]){
      assert.deepEqual(equipmentInfo(id),{name:entry.name,image:entry.localFile,kind:entry.kind},id);
      assert.ok(existsSync(new URL('../dist/'+equipmentInfo(id).image,import.meta.url)),id);
    }
  }
  assert.equal(equipmentInfo('Kuye').name,'苦叶露');
  for(const id of ['KuYe_new','Ku Ye','__proto__','constructor','not-in-game',null,42])assert.equal(equipmentInfo(id),null,String(id));
  const source=readFileSync(new URL('../dist/equipment-catalog.js',import.meta.url),'utf8');
  const catalog=JSON.parse(source.split('const equipment=')[1].split(';\nexport function')[0]);
  const normalized=new Map();
  for(const [id,item]of Object.entries(catalog)){
    if(normalized.has(id.toLowerCase()))assert.deepEqual(item,normalized.get(id.toLowerCase()),`Conflicting case variant ${id}`);
    normalized.set(id.toLowerCase(),item);
  }
});

test('every item in every allowed slot survives save projection, JSON transfer and actual cloud controller save/reload',async()=>{
  assert.equal(cases.length,1586);
  for(const item of cases){
    const report=parseReport(JSON.stringify(item.report));
    assert.deepEqual(report.equipment,item.expected,item.label);
    assert.equal(report.equipment[item.group][item.index].id,item.id,item.label);
    let cloud={};let writes=0;
    const sdk={isSupport:async name=>['getUserProfile','getCloudStorage','setCloudStorage'].includes(name),getUserProfile:async()=>({nickname:'模拟测试',avatar:'https://example.invalid/avatar.png'}),getCloudStorage:async()=>structuredClone(cloud),setCloudStorage:async items=>{cloud=structuredClone(items);writes++;}};
    const first=createConnection();await first.attachSdk(sdk);first.receiveReport(report);await first.link();
    assert.equal(first.getState().syncState,'synced',item.label);assert.equal(writes,1,item.label);
    const fresh=createConnection();await fresh.attachSdk(sdk);await fresh.link();
    assert.deepEqual(fresh.getState().report.equipment,item.expected,item.label);
    assert.deepEqual(decodeStorage(encodeStorage(report)).equipment,item.expected,item.label);
    assert.ok(storageSize(cloud).maxValueBytes<=1024,item.label);
    for(const [group]of equipmentGroups)for(const slot of fresh.getState().report.equipment[group]){
      const expected=expectedEquipment(slot.id),actual=equipmentInfo(slot.id);
      assert.equal(actual?.name,expected.name,item.label);assert.equal(actual?.image,expected.localFile,item.label);
    }
  }
});
