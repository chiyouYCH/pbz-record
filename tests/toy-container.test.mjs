import test from 'node:test';
import assert from 'node:assert/strict';
import {attachToyContainer} from '../dist/toy-container.js';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}
function state({height=844,top=47,right=12,bottom=34,left=9,orientation='portrait',immersive=true}={}){
  return {deviceType:'phone',viewport:{width:orientation==='portrait'?390:844,height},orientation,immersive,safeArea:{top,right,bottom,left},changedFields:[]};
}
function fixture(t,{supported=async()=>true,read=async()=>state()}={}){
  const originals=new Map(['document','window','devicePixelRatio'].map(name=>[name,Object.getOwnPropertyDescriptor(globalThis,name)]));
  const values=new Map(),pagehideListeners=new Set();
  const root={dataset:{},style:{
    setProperty(name,value){values.set(name,value);},
    removeProperty(name){const old=values.get(name)||'';values.delete(name);return old;},
    getPropertyValue(name){return values.get(name)||'';}
  }};
  const target=new EventTarget();
  const windowStub={devicePixelRatio:3,innerHeight:844,
    addEventListener(name,listener,options){if(name==='pagehide')pagehideListeners.add(listener);target.addEventListener(name,listener,options);},
    removeEventListener(name,listener,options){if(name==='pagehide')pagehideListeners.delete(listener);target.removeEventListener(name,listener,options);},
    dispatchEvent:event=>target.dispatchEvent(event)
  };
  Object.defineProperty(globalThis,'document',{value:{documentElement:root},writable:true,configurable:true});
  Object.defineProperty(globalThis,'window',{value:windowStub,writable:true,configurable:true});
  Object.defineProperty(globalThis,'devicePixelRatio',{value:3,writable:true,configurable:true});
  let listener=null,subscriptions=0,unsubscribes=0,reads=0,cloudCalls=0,dispose=null;
  const capabilities=[];
  const forbidden=()=>{cloudCalls++;throw new Error('Layout must not access player data');};
  const sdk={
    isSupport(name){capabilities.push(name);return supported(name);},
    onContainerChange(callback){subscriptions++;listener=callback;return ()=>{unsubscribes++;};},
    getContainerState(){reads++;return read();},
    getUserProfile:forbidden,getCloudStorage:forbidden,setCloudStorage:forbidden,removeCloudStorage:forbidden
  };
  t.after(()=>{
    try{dispose?.();assert.equal(cloudCalls,0,'layout must not read player profiles or cloud data');}
    finally{for(const [name,descriptor]of originals){if(descriptor)Object.defineProperty(globalThis,name,descriptor);else delete globalThis[name];}}
  });
  return {root,values,pagehideListeners,capabilities,
    start(){dispose=attachToyContainer(sdk);assert.equal(typeof dispose,'function');return dispose;},
    emit(value){assert.ok(listener,'container listener must be installed');listener(value);},
    hide(persisted=false){const event=new Event('pagehide');Object.defineProperty(event,'persisted',{value:persisted});windowStub.dispatchEvent(event);},
    get subscriptions(){return subscriptions;},get unsubscribes(){return unsubscribes;},get reads(){return reads;}
  };
}
function insets(f){return ['top','right','bottom','left'].map(edge=>f.root.style.getPropertyValue('--toy-safe-'+edge));}

test('ordinary browser leaves layout untouched and never subscribes to App-only state',async t=>{
  const f=fixture(t,{supported:async()=>false});f.start();await tick();
  assert.equal(f.subscriptions,0);assert.equal(f.reads,0);
  assert.equal(f.values.size,0);assert.equal(f.root.dataset.toyContainer,undefined);
});

test('initial App state and later rotation use raw CSS pixels, including a return to zero insets',async t=>{
  const f=fixture(t);f.start();await tick();
  assert.equal(f.subscriptions,1);assert.equal(f.reads,1);
  assert.deepEqual(new Set(f.capabilities),new Set(['onContainerChange','getContainerState']));
  assert.deepEqual(insets(f),['47px','12px','34px','9px']);
  assert.equal(f.values.get('--toy-viewport-height'),'844px');
  assert.equal(f.root.dataset.toyContainer,'immersive');
  f.emit(state({height:390,top:0,right:48,bottom:21,left:44,orientation:'landscape'}));
  assert.deepEqual(insets(f),['0px','48px','21px','44px']);
  assert.equal(f.values.get('--toy-viewport-height'),'390px');
  f.emit(state({height:780,top:0,right:0,bottom:0,left:0,immersive:false}));
  assert.deepEqual(insets(f),['0px','0px','0px','0px']);
  assert.equal(f.values.get('--toy-viewport-height'),'780px');
  assert.equal(f.root.dataset.toyContainer,'embedded');
  f.emit(state());
  assert.equal(f.root.dataset.toyContainer,'immersive');
});

test('a late initial read cannot replace a newer native container update',async t=>{
  const initial=deferred(),f=fixture(t,{read:()=>initial.promise});f.start();await tick();
  assert.equal(f.reads,1);
  f.emit(state({height:390,top:0,right:48,bottom:21,left:44,orientation:'landscape'}));
  initial.resolve(state());await tick();
  assert.deepEqual(insets(f),['0px','48px','21px','44px']);
  assert.equal(f.values.get('--toy-viewport-height'),'390px');
});

test('explicit disposal removes the subscription once and prevents late callbacks from changing layout',async t=>{
  const f=fixture(t),dispose=f.start();await tick();
  const before=[...f.values];dispose();dispose();
  assert.equal(f.unsubscribes,1);assert.equal(f.pagehideListeners.size,0);
  f.emit(state({height:500,top:99}));
  assert.deepEqual([...f.values],before,'destroying the view retains its last layout without accepting further updates');
});

test('a cached page keeps its listener; ordinary pagehide cancels a pending read and prevents revival',async t=>{
  const initial=deferred(),f=fixture(t,{read:()=>initial.promise});f.start();await tick();
  f.hide(true);assert.equal(f.unsubscribes,0);
  f.emit(state({height:780,top:24}));
  const before=[...f.values];f.hide();
  assert.equal(f.unsubscribes,1);assert.equal(f.pagehideListeners.size,0);
  initial.resolve(state({height:600,top:70}));await tick();
  f.emit(state({height:500,top:90}));
  assert.deepEqual([...f.values],before);
});

test('disposal before capability checks finish never starts a late subscription or read',async t=>{
  const capability=deferred(),f=fixture(t,{supported:()=>capability.promise});
  const dispose=f.start();dispose();capability.resolve(true);await tick();
  assert.equal(f.subscriptions,0);assert.equal(f.reads,0);
  assert.equal(f.values.size,0);assert.equal(f.pagehideListeners.size,0);
});

test('an initial query failure stays optional and a later native update can still supply layout',async t=>{
  const f=fixture(t,{read:async()=>{throw new Error('App state temporarily unavailable');}});f.start();await tick();
  assert.equal(f.values.size,0);assert.equal(f.subscriptions,1);
  f.emit(state({height:720,top:32,right:0,bottom:20,left:0}));
  assert.deepEqual(insets(f),['32px','0px','20px','0px']);
  assert.equal(f.values.get('--toy-viewport-height'),'720px');
});
