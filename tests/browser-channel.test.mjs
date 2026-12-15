import test from 'node:test';
import assert from 'node:assert/strict';
import {MessageChannel} from 'node:worker_threads';
import {createBrowserChannel,isLoopbackOrigin,isOwnToyAddress} from '../dist/browser-channel.js';

const nonce='pairing-nonce-1234567890';
const until=async predicate=>{
  const deadline=Date.now()+1000;
  while(!predicate()) {if(Date.now()>deadline)throw new Error('message deadline exceeded');await new Promise(resolve=>setTimeout(resolve,5));}
};
function offer(channel,{origin='http://127.0.0.1:49152',source={},value=nonce}={}) {
  const {port1,port2}=new MessageChannel(),messages=[];
  port2.on('message',message=>messages.push(message));
  const accepted=channel.accept({origin,source,data:{type:'steam-toy-connect',nonce:value},ports:[port1]});
  return {port1,port:port2,messages,accepted,close(){port1.close();port2.close();}};
}

test('recognizes this published Toy version directory, wrapper and platform preview only',()=>{
  for(const host of ['www.bilibili.com','www.bilibilitoy.com']) {
    for(const entry of ['/toy/pbz-record/index.html','/toy/pbz-record/49686568242176-v36441/index.html',
      '/toy/pbz-record/49686568242176-v1/index.html','/toy/preview/author_test-123_A/index.html']) {
      assert.equal(isOwnToyAddress(`https://${host}${entry}`),true);
      assert.equal(isOwnToyAddress(`https://${host}:443${entry}?render_mode=2#top`),true);
    }
  }
  for(const address of ['http://www.bilibilitoy.com/toy/pbz-record/49686568242176-v36441/index.html',
    'https://www.bilibilitoy.com:444/toy/pbz-record/index.html',
    'https://www.bilibilitoy.com.attacker.invalid/toy/pbz-record/index.html',
    'https://attacker@www.bilibilitoy.com/toy/pbz-record/index.html',
    'https://www.bilibilitoy.com/toy/other/49686568242176-v36441/index.html',
    'https://www.bilibilitoy.com/toy/pbz-record/11111111111111-v36441/index.html',
    'https://www.bilibilitoy.com/toy/pbz-record/49686568242176-vword/index.html',
    'https://www.bilibilitoy.com/toy/pbz-record/49686568242176-v36441/other.html',
    'https://www.bilibilitoy.com/toy/pbz-record/49686568242176-v36441/index.html/extra',
    'https://www.bilibilitoy.com/toy/preview/other_test/index.html','/toy/pbz-record/index.html','not a URL']) {
    assert.equal(isOwnToyAddress(address),false,address);
  }
});

test('only a canonical HTTP loopback origin with an unprivileged port can offer a channel',()=>{
  assert.equal(isLoopbackOrigin('http://127.0.0.1:1024'),true);
  assert.equal(isLoopbackOrigin('http://127.0.0.1:65535'),true);
  for(const origin of ['null','https://127.0.0.1:49152','http://localhost:49152',
    'http://127.0.0.2:49152','http://127.0.0.1:80','http://127.0.0.1:49152/',
    'http://127.0.0.1:49152/other','http://127.0.0.1.attacker.invalid:49152',
    'http://user@127.0.0.1:49152','http://2130706433:49152','not a URL'])assert.equal(isLoopbackOrigin(origin),false,origin);
  const channel=createBrowserChannel(),offers=[];
  try {
    for(const options of [{origin:'https://attacker.invalid'},{source:null},{value:'short'}]) {
      const candidate=offer(channel,options);offers.push(candidate);assert.equal(candidate.accepted,false);
    }
  } finally {channel.close();for(const candidate of offers)candidate.close();}
});

test('pairing acknowledges first, but reports and heartbeat require activation on that exact port',async()=>{
  let connected=0;const reports=[],channel=createBrowserChannel({onConnect:()=>connected++,onReport:value=>reports.push(value)});
  const candidate=offer(channel);
  try {
    assert.equal(candidate.accepted,true);await until(()=>candidate.messages.length===1);
    assert.deepEqual(candidate.messages[0],{type:'steam-toy-port-ready',nonce});
    candidate.port.postMessage({type:'steam-toy-report',report:{private:'before activation'}});
    candidate.port.postMessage({type:'steam-toy-activate',nonce:'wrong-pairing-nonce'});
    candidate.port.postMessage({type:'steam-toy-ping'});
    await new Promise(resolve=>setTimeout(resolve,20));assert.equal(connected,0);assert.equal(reports.length,0);assert.equal(candidate.messages.length,1);
    candidate.port.postMessage({type:'steam-toy-activate',nonce});
    candidate.port.postMessage({type:'steam-toy-report',report:{totalDeaths:73}});
    candidate.port.postMessage({type:'steam-toy-ping'});
    await until(()=>connected===1&&reports.length===1&&candidate.messages.length===2);
    assert.deepEqual(reports,[{totalDeaths:73}]);assert.equal(candidate.messages[1].type,'steam-toy-pong');
    assert.equal(channel.post({type:'steam-toy-profile',profile:null}),true);
    await until(()=>candidate.messages.length===3);assert.equal(candidate.messages[2].type,'steam-toy-profile');
  } finally {channel.close();candidate.close();}
});

test('retry offers do not invalidate an acknowledged candidate; a later activated session revokes the old channel',async()=>{
  let connected=0;const reports=[],channel=createBrowserChannel({onConnect:()=>connected++,onReport:value=>reports.push(value)});
  const first=offer(channel),second=offer(channel),third=offer(channel,{value:'new-session-123456789'});
  try {
    await until(()=>first.messages.length&&second.messages.length&&third.messages.length);
    first.port.postMessage({type:'steam-toy-activate',nonce});
    first.port.postMessage({type:'steam-toy-report',report:{slot:'first'}});
    await until(()=>reports.length===1);assert.equal(connected,1);
    // An unselected candidate cannot deliver a report or replace current consent.
    second.port.postMessage({type:'steam-toy-report',report:{slot:'unselected'}});
    await new Promise(resolve=>setTimeout(resolve,15));assert.equal(reports.length,1);
    const replacement=offer(channel,{value:'replacement-session-123456'});
    try {
      await until(()=>replacement.messages.length===1);assert.equal(connected,1);
      replacement.port.postMessage({type:'steam-toy-activate',nonce:'replacement-session-123456'});
      replacement.port.postMessage({type:'steam-toy-report',report:{slot:'replacement'}});
      await until(()=>reports.length===2);assert.equal(connected,2);
      first.port.postMessage({type:'steam-toy-report',report:{slot:'stale'}});
      await new Promise(resolve=>setTimeout(resolve,15));assert.deepEqual(reports.map(value=>value.slot),['first','replacement']);
    } finally {replacement.close();}
  } finally {channel.close();first.close();second.close();third.close();}
});

test('pending retries stay bounded without evicting the activated channel',async()=>{
  let connected=0;const reports=[],channel=createBrowserChannel({onConnect:()=>connected++,onReport:value=>reports.push(value)});
  const active=offer(channel),pending=[];
  try {
    await until(()=>active.messages.length===1);active.port.postMessage({type:'steam-toy-activate',nonce});await until(()=>connected===1);
    for(let i=0;i<20;i++)pending.push(offer(channel,{value:`another-pending-session-${i}`}));
    active.port.postMessage({type:'steam-toy-report',report:{still:'active'}});
    await until(()=>reports.length===1);assert.equal(connected,1);
    assert.deepEqual(reports,[{still:'active'}]);
  } finally {channel.close();active.close();for(const candidate of pending)candidate.close();}
});

test('disconnect stops that port and page close notifies the paired helper',async()=>{
  let disconnected=0;const reports=[],channel=createBrowserChannel({onDisconnect:()=>disconnected++,onReport:value=>reports.push(value)});
  const candidate=offer(channel);
  try {
    await until(()=>candidate.messages.length===1);candidate.port.postMessage({type:'steam-toy-activate',nonce});
    candidate.port.postMessage({type:'steam-toy-disconnect'});
    await until(()=>disconnected===1);assert.equal(channel.post({type:'steam-toy-ready'}),false);
    candidate.port.postMessage({type:'steam-toy-report',report:{stale:true}});await new Promise(resolve=>setTimeout(resolve,15));assert.equal(reports.length,0);
    const next=offer(channel);
    try {
      await until(()=>next.messages.length===1);next.port.postMessage({type:'steam-toy-activate',nonce});
      await new Promise(resolve=>setTimeout(resolve,15));channel.close();
      await until(()=>next.messages.some(message=>message.type==='steam-toy-disconnect'));assert.equal(disconnected,2);
    } finally {next.close();}
  } finally {channel.close();candidate.close();}
});
