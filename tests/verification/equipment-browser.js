import {drawEquipment} from '/dist/equipment-view.js';
const heading=document.getElementById('test-heading');
function check(condition,message){if(!condition)throw new Error(message);}
if(new URL(location.href).searchParams.has('frame')){
  window.runEquipmentSimulation=async cases=>{
    let cards=0;const distinct=new Set();
    for(const [i,item]of cases.entries()){
      drawEquipment(item.report);
      const groups=[...document.querySelectorAll('.equipment-group')];check(groups.length===4,item.label+': group count');
      for(let g=0;g<4;g++){
        const elements=[...groups[g].querySelectorAll('.equipment-item')];check(elements.length===item.expectedCards[g].length,item.label+': slot count');
        for(let s=0;s<elements.length;s++){
          const element=elements[s],expected=item.expectedCards[g][s],image=element.querySelector('img');
          check(element.querySelector('h4').textContent===expected.name,item.label+': name');
          check(image?.getAttribute('src')===expected.image,item.label+': image URL');
          image.loading='eager';await image.decode();check(image.naturalWidth>0&&image.naturalHeight>0,item.label+': decoded image');
          const level=element.querySelector('.equipment-level');check(level?.textContent===(g<2&&expected.level!==null?'+'+expected.level:undefined),item.label+': level');
          if(g===2)check(element.querySelector('.slot-caption').textContent===(s===0?'上栏':'下栏'),item.label+': medicine slot');
          const visual=element.querySelector('.equipment-visual').getBoundingClientRect(),bounds=image.getBoundingClientRect();
          check(bounds.width>0&&bounds.height>0&&bounds.left>=visual.left-1&&bounds.right<=visual.right+1,item.label+': image bounds');
          distinct.add(expected.image);cards++;
        }
      }
      check(document.getElementById('equipment-count').textContent==='12 件装备',item.label+': total');
      if(i%40===0){heading.textContent=innerWidth+'像素：'+i+'/'+cases.length;await new Promise(resolve=>setTimeout(resolve,0));}
    }
    drawEquipment(cases.find(item=>item.id==='Kuye').report);
    heading.textContent=innerWidth+'像素：'+cases.length+'组通过，'+distinct.size+'张装备图';
    return {width:innerWidth,cases:cases.length,cards,distinctImages:distinct.size,passed:true};
  };
}else{
  document.getElementById('fixture').hidden=true;
  const cases=await(await fetch('/cases.json')).json(),frames=document.getElementById('frames');
  heading.textContent='正在模拟132件装备，覆盖手机、平板、电脑三个视口…';
  const results=await Promise.all([390,768,1280].map(async width=>{
    const iframe=document.createElement('iframe');iframe.width=width;iframe.height=880;iframe.style.cssText='display:block;border:1px solid #83715a;margin:16px;';
    iframe.src='/tests/verification/equipment-browser.html?frame=1';const loaded=new Promise(resolve=>iframe.onload=resolve);frames.append(iframe);await loaded;
    try{return await iframe.contentWindow.runEquipmentSimulation(cases);}catch(error){return {width,passed:false,error:error.stack};}
  }));
  const result={passed:results.every(item=>item.passed),casesPerViewport:cases.length,results,realCloudUsed:false,gameSaveTouched:false};
  heading.textContent=(result.passed?'全部通过':'发现问题')+' · '+JSON.stringify(result);
  await fetch('/result',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(result)});
}
