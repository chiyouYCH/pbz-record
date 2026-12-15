/** Browser handoff uses an in-memory MessagePort. No browser cookie, account ID,
 * session bearer token or pairing value is written to Toy-domain storage. */
export function isOwnToyAddress(value) {
  if(typeof value!=='string')return false;
  try {
    const url=new URL(value);
    if(url.protocol!=='https:'||url.port||url.username||url.password||
      !['www.bilibili.com','www.bilibilitoy.com'].includes(url.hostname))return false;
    // Published content is served from this Toy ID's version directory; the
    // official wrapper and author preview use their documented entry paths.
    return url.pathname==='/toy/pbz-record/index.html'||
      /^\/toy\/pbz-record\/49686568242176-v\d+\/index\.html$/.test(url.pathname)||
      /^\/toy\/preview\/author_[A-Za-z0-9_-]+\/index\.html$/.test(url.pathname);
  } catch {return false;}
}

export function isLoopbackOrigin(value) {
  if(typeof value!=='string')return false;
  try {
    const url=new URL(value),port=Number(url.port);
    return url.origin===value&&url.protocol==='http:'&&url.hostname==='127.0.0.1'&&
      Number.isInteger(port)&&port>=1024&&port<=65535;
  } catch {return false;}
}

/**
 * Offer/activate is deliberately two steps: a delayed acknowledgement from an
 * earlier retry must not bind a port which a later offer has already replaced.
 * Window messages carry pairing only. Reports and replies use the activated port.
 */
export function createBrowserChannel({onConnect=()=>{},onReport=()=>{},onClear=()=>{},
  onNativeStatus=()=>{},onSyncNow=()=>{},onDisconnect=()=>{}}={}) {
  const candidates=new Set();
  let active=null;

  function dispose(candidate) {
    candidates.delete(candidate);
    candidate.port.onmessage=null;candidate.port.onmessageerror=null;
    candidate.port.close();
  }
  function disconnect(candidate) {
    const wasActive=active===candidate;
    if(wasActive)active=null;
    dispose(candidate);
    if(wasActive)onDisconnect();
  }
  function activate(candidate) {
    if(active===candidate)return;
    active=candidate;
    for(const other of [...candidates])if(other!==candidate)dispose(other);
    onConnect();
  }
  function receive(candidate,value) {
    if(!candidates.has(candidate)||!value||typeof value!=='object'||Array.isArray(value))return;
    if(value.type==='steam-toy-activate'&&value.nonce===candidate.nonce) {activate(candidate);return;}
    if(value.type==='steam-toy-disconnect') {disconnect(candidate);return;}
    if(candidate!==active)return;
    if(value.type==='steam-toy-report')onReport(value.report);
    else if(value.type==='steam-toy-clear')onClear();
    else if(value.type==='steam-toy-native-status')onNativeStatus(value);
    else if(value.type==='steam-toy-sync-now')onSyncNow();
    else if(value.type==='steam-toy-ping')candidate.port.postMessage({type:'steam-toy-pong'});
  }
  return {
    accept(event) {
      const value=event?.data,port=event?.ports?.[0];
      if(!isLoopbackOrigin(event?.origin)||!event.source||!value||value.type!=='steam-toy-connect'||
        typeof value.nonce!=='string'||!/^[A-Za-z0-9_-]{16,128}$/.test(value.nonce)||event.ports.length!==1||
        !port||typeof port.postMessage!=='function'||typeof port.close!=='function')return false;
      // Only a small number of in-flight offers can exist; active ports are never
      // evicted by retry offers. New reports require an explicit activate message.
      if(candidates.size>=8) {
        const oldest=[...candidates].find(candidate=>candidate!==active);
        if(oldest)dispose(oldest);
      }
      const candidate={port,nonce:value.nonce};candidates.add(candidate);
      port.onmessage=event=>receive(candidate,event.data);
      port.onmessageerror=()=>disconnect(candidate);
      port.start?.();
      port.postMessage({type:'steam-toy-port-ready',nonce:value.nonce});
      return true;
    },
    post(message) {
      if(!active)return false;
      active.port.postMessage(message);return true;
    },
    close() {
      const hadActive=Boolean(active);
      if(active)active.port.postMessage({type:'steam-toy-disconnect'});
      active=null;
      for(const candidate of [...candidates])dispose(candidate);
      if(hadActive)onDisconnect();
    },
  };
}
