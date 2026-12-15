// App safeArea and viewport values are already CSS pixels, including zero insets.
export function attachToyContainer(sdk) {
  const root=document.documentElement;
  let disposed=false,off=null,receivedState=false;
  function apply(state) {
    if(disposed||!state?.safeArea||!state.viewport)return false;
    const edges=['top','right','bottom','left'];
    if(!edges.every(edge=>Number.isFinite(state.safeArea[edge])&&state.safeArea[edge]>=0)||!Number.isFinite(state.viewport.height)||state.viewport.height<=0)return false;
    for(const edge of edges)root.style.setProperty('--toy-safe-'+edge,state.safeArea[edge]+'px');
    root.style.setProperty('--toy-viewport-height',state.viewport.height+'px');
    root.dataset.toyContainer=state.immersive===true?'immersive':'embedded';
    return true;
  }
  function dispose() {
    if(disposed)return;
    disposed=true;
    if(off){off();off=null;}
    window.removeEventListener('pagehide',onPageHide);
  }
  function onPageHide(event) {
    // A cached page is still alive and must keep receiving layout updates on return.
    if(!event.persisted)dispose();
  }
  window.addEventListener('pagehide',onPageHide);
  async function initialize() {
    if(typeof sdk?.isSupport!=='function'||typeof sdk.onContainerChange!=='function'||typeof sdk.getContainerState!=='function')return;
    try {
      const supported=await Promise.all(['onContainerChange','getContainerState'].map(name=>sdk.isSupport(name)));
      if(disposed||!supported.every(Boolean))return;
      off=sdk.onContainerChange(state=>{if(apply(state))receivedState=true;});
      if(disposed){if(off)off();off=null;return;}
      const initial=await sdk.getContainerState();
      // Native pushes can arrive before this initial read resolves; keep the newer push.
      if(!receivedState)apply(initial);
    } catch {
      // Optional App layout capability must not block browser use or record synchronization.
    }
  }
  void initialize();
  return dispose;
}
