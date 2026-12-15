import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {bossInfo} from '../../dist/boss-art.js';

// 从网页端同一份静态图鉴生成 Windows 展示目录；图片转换由构建脚本完成。
const root=fileURLToPath(new URL('../../',import.meta.url));
const output=path.resolve(process.argv[2]??path.join(root,'.local/gui-build/ui-assets'));
const bossSource=await readFile(path.join(root,'dist/boss-art.js'),'utf8');
const ids=[...new Set([...bossSource.matchAll(/"id":\s*"([^"]+)"/g)].map(match=>match[1]))];
const equipmentSource=await readFile(path.join(root,'dist/equipment-catalog.js'),'utf8');
const equipment=JSON.parse(equipmentSource.slice(equipmentSource.indexOf('const equipment=')+16,equipmentSource.indexOf(';\nexport function')));
const images=new Map();
function imagePath(source,width){
  if(!source)return null;
  const relative=source.replace(/^\.\/assets\//,'').replace(/\.webp$/,'.png');
  if(!images.has(relative))images.set(relative,{source:path.join(root,'dist',source),target:relative,width});
  return relative;
}
const catalog={
  bosses:ids.map(id=>{const item=bossInfo(id);if(!item?.name)throw new Error(`Missing Boss catalog: ${id}`);return {id,name:item.name,image:imagePath(item.src,128)};}),
  equipment:Object.entries(equipment).map(([id,item])=>({id,name:item.name,image:imagePath(item.image,96),kind:item.kind}))
};
await mkdir(output,{recursive:true});
await writeFile(path.join(output,'catalog.json'),JSON.stringify(catalog));
await writeFile(path.join(output,'image-inputs.json'),JSON.stringify([...images.values()]));
console.log(JSON.stringify({bosses:catalog.bosses.length,equipment:catalog.equipment.length,images:images.size}));
