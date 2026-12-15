import {validateReport,encodeStorage,decodeStorage,META_KEY,STORAGE_PREFIX,reportProgresses} from './report.js';

/** @typedef {{nickname:string,avatar:string,isDemo:false}} ToyProfile */
/** @typedef {{type:'steam-toy-ready'}|{type:'steam-toy-profile',profile:{nickname:string,avatar:string}|null}|{type:'steam-toy-sync',state:string,code?:string|number}} HostMessage */

export function realReport(value) {
  const checked=validateReport(value);
  if(checked.source!=='local-save')throw new Error('REAL_REPORT_REQUIRED');
  return structuredClone(checked);
}

export function reportSignature(report) {
  // Game time may change every save. Automatic cloud writes follow combat results,
  // deaths or actual current progress; browsing history never writes. An explicit
  // sync also persists the latest time.
  const stable={...report,capturedAt:null,playTimeSeconds:null};
  if(report.schemaVersion===4)stable.history=report.history.map(entry=>({...entry,report:{...entry.report,capturedAt:null,playTimeSeconds:null}}));
  return JSON.stringify(stable);
}

export function safeFailure(error) {
  if(error?.message==='VICTORY_STORAGE_FULL')return {code:'VICTORY_STORAGE_FULL',message:'击败装备记录已超出云端容量，电脑上的快照仍保留。'};
  if(error?.code===307044)return {code:307044,message:'操作频繁，请稍后重试。'};
  if(/toy id not available/i.test(error?.message??''))return {code:'TOY_ID_UNAVAILABLE',message:'预览暂不支持同步，请打开正式战绩页。'};
  if(error?.message==='REAL_REPORT_REQUIRED')return {code:'REAL_REPORT_REQUIRED',message:'无法读取这份游戏记录。'};
  if(error?.message==='PROFILE_INVALID')return {code:'PROFILE_INVALID',message:'未读取到账号信息，请重新关联。'};
  return {code:'TOY_REQUEST_FAILED',message:'暂时无法同步，请确认已登录后重试。'};
}

/** Current-page identity and sync state only. No account ID or consent is persisted locally.
 * SDK reads occur on initial connection or an explicit account reset; writes are serialized
 * and deduplicated. An error stops automatic retries until the user explicitly retries.
 */
export function createConnection({onChange=()=>{},onHostMessage=()=>{}}={}) {
  let sdk=null,epoch=0,inFlight=null,accountLink=null,autoBlocked=false,lastWritten=null;
  let latestWindows=null,latestCloud=null,preferWindows=false;
  let suppressWindowsUntilLink=false;
  const state={report:null,reportOrigin:null,progresses:[],currentProgressId:null,selectedProgressId:null,profile:null,consent:false,
    sdkReady:false,canProfile:false,canWrite:false,canAlbum:false,canShare:false,canRemove:false,clearing:false,linking:false,
    cloudState:'waiting',syncState:'waiting',syncedAt:null,desktopState:'absent',message:'正在连接…',code:null};
  const snapshot=()=>structuredClone(state);
  const emit=()=>onChange(snapshot());
  function syncState(value,message,code=null) {
    state.syncState=value;state.message=message;state.code=code;emit();
    onHostMessage({type:'steam-toy-sync',state:value,...(code===null?{}:{code:String(code)})});
  }
  const sourceReport=()=>preferWindows?latestWindows:latestCloud;
  function selectReport() {
    const source=sourceReport();
    state.progresses=source?reportProgresses(source):[];
    state.currentProgressId=state.progresses[0]?.id??null;
    if(!state.progresses.some(entry=>entry.id===state.selectedProgressId))state.selectedProgressId=null;
    state.report=(state.progresses.find(entry=>entry.id===state.selectedProgressId)??state.progresses[0])?.report??null;
    state.reportOrigin=state.report?(preferWindows?'windows':'cloud'):null;
  }
  async function readCloud(session=epoch) {
    state.cloudState='reading';emit();
    try {
      const items=await sdk.getCloudStorage();
      if(session!==epoch)return;
      if(!items||typeof items!=='object'||Array.isArray(items))throw new Error('INVALID_CLOUD');
      latestCloud=typeof items[META_KEY]==='undefined'?null:realReport(decodeStorage(items));
      if(!state.consent)lastWritten=latestCloud?reportSignature(latestCloud):null;
      state.syncedAt=latestCloud?.capturedAt??null;
      state.cloudState=latestCloud?'loaded':'empty';
      selectReport();
      if(!state.consent)syncState('waiting',latestCloud?'已读取战绩。':'暂无战绩，请先连接电脑助手。');
      else emit();
      autoLink();
    } catch(error) {
      if(session!==epoch)return;
      state.cloudState='error';
      const failure=safeFailure(error);syncState('error',failure.message,failure.code);
    }
  }
  async function flush(force=false) {
    if(inFlight||autoBlocked||state.clearing||suppressWindowsUntilLink||!state.consent||!state.profile||!sourceReport()||!state.canWrite)return;
    const report=realReport(sourceReport()),signature=reportSignature(report),session=epoch;
    if(signature===lastWritten&&!force) {
      if(state.syncState!=='synced')syncState('synced','战绩已同步。');
      return;
    }
    syncState('syncing','正在同步战绩…');
    inFlight=Promise.resolve().then(()=>sdk.setCloudStorage(encodeStorage(report)));
    try {
      await inFlight;
      if(session!==epoch)return;
      lastWritten=signature;
      state.syncedAt=report.capturedAt;
      if(sourceReport()&&reportSignature(sourceReport())===signature)syncState('synced','战绩已同步。');
    } catch(error) {
      if(session!==epoch)return;
      autoBlocked=true;
      const failure=safeFailure(error);syncState('error',failure.message,failure.code);
    } finally {
      inFlight=null;
      if(!autoBlocked&&state.consent&&sourceReport()&&reportSignature(sourceReport())!==lastWritten)void flush();
    }
  }
  function autoLink() {
    // Explicit helper pairing or an existing personal cloud report starts the
    // official profile authorization; visiting an empty tool never uploads data.
    if(!state.sdkReady||!state.canProfile||state.consent||state.linking||state.clearing||
      autoBlocked||suppressWindowsUntilLink||state.cloudState==='reading'||
      (state.desktopState!=='connected'&&state.reportOrigin!=='cloud'))return;
    const session=epoch;
    void linkCurrentAccount().catch(error=>{
      if(session!==epoch)return;
      autoBlocked=true;
      const failure=safeFailure(error);syncState('error',failure.message,failure.code);
    });
  }
  async function linkCurrentAccount() {
    if(state.clearing)throw new Error('CLOUD_CLEAR_IN_PROGRESS');
    if(!sdk||!state.canProfile)throw new Error('PROFILE_UNSUPPORTED');
    if(accountLink?.session===epoch)return accountLink.promise;
    if(state.consent)return;
    const session=epoch,current={session,promise:null};
    accountLink=current;state.linking=true;emit();
    current.promise=(async()=>{
      try {
        const request=sdk.getUserProfile();
        const value=await request;
        if(session!==epoch)return;
        if(typeof value?.nickname!=='string'||!value.nickname.trim()||typeof value?.avatar!=='string'||!value.avatar.trim())throw new Error('PROFILE_INVALID');
        state.profile={nickname:value.nickname,avatar:value.avatar,isDemo:false};
        state.consent=true;autoBlocked=false;
        if(suppressWindowsUntilLink){suppressWindowsUntilLink=false;selectReport();}
        onHostMessage({type:'steam-toy-profile',profile:{nickname:state.profile.nickname,avatar:state.profile.avatar}});
        if(!state.canWrite) {syncState('error','账号已关联，预览暂不支持同步。','WRITE_UNSUPPORTED');return;}
        if(!state.report) {syncState('waiting','账号已关联，等待助手读取战绩。');return;}
        emit();await flush();
      } finally {
        if(accountLink===current)accountLink=null;
        if(session===epoch){state.linking=false;emit();}
      }
    })();
    return current.promise;
  }
  function resetAccount(message='已取消关联，请重新关联账号。') {
    if(state.clearing)throw new Error('CLOUD_CLEAR_IN_PROGRESS');
    epoch++;autoBlocked=suppressWindowsUntilLink;lastWritten=null;latestCloud=null;latestWindows=null;preferWindows=false;
    state.profile=null;state.consent=false;state.linking=false;state.selectedProgressId=null;selectReport();state.code=null;state.syncedAt=null;
    onHostMessage({type:'steam-toy-profile',profile:null});
    state.cloudState='waiting';syncState('waiting',message);
  }
  return {
    getState:snapshot,
    selectProgress(id) {
      if(state.clearing)throw new Error('CLOUD_CLEAR_IN_PROGRESS');
      if(id!==null&&!state.progresses.some(entry=>entry.id===id))throw new Error('PROGRESS_NOT_FOUND');
      state.selectedProgressId=id===state.currentProgressId?null:id;
      selectReport();emit();
    },
    async attachSdk(value) {
      sdk=value;
      const names=['getUserProfile','setCloudStorage','getCloudStorage','saveImageToAlbum','sharePicture','removeCloudStorage'];
      const support=await Promise.all(names.map(async name=>{
        if(typeof sdk?.[name]!=='function')return false;
        try{return typeof sdk.isSupport==='function'?Boolean(await sdk.isSupport(name)):false;}catch{return false;}
      }));
      state.sdkReady=true;[state.canProfile,state.canWrite]=support;
      state.canAlbum=support[3];state.canShare=support[4];state.canRemove=support[2]&&support[5];emit();
      if(support[2]&&state.desktopState!=='disconnected')await readCloud();
      else if(!support[2])syncState('error','当前页面无法同步，请打开正式战绩页。','CLOUD_UNSUPPORTED');
      autoLink();
    },
    sdkUnavailable() {syncState('error','请打开正式战绩页后重试。','HOST_UNAVAILABLE');},
    receiveReport(value) {
      latestWindows=realReport(value);preferWindows=true;
      // A cleared page stays at the first-use guide until an explicit new authorization.
      // Keep fresh helper data in memory so that authorization can synchronize it immediately.
      if(suppressWindowsUntilLink)return {ok:true,bossRecords:latestWindows.bosses.length};
      selectReport();emit();
      if(state.consent&&state.canWrite)void flush();
      return {ok:true,bossRecords:latestWindows.bosses.length};
    },
    clearReport() {
      if(suppressWindowsUntilLink){latestWindows=null;preferWindows=true;return;}
      // Steam progress changes do not revoke an in-flight platform authorization.
      // Keep cloud-read lifecycle intact, but never flash an old cloud report here.
      preferWindows=true;latestWindows=null;state.selectedProgressId=null;selectReport();
      if(autoBlocked)emit();else syncState('waiting','正在读取所选存档…');
    },
    desktopConnected() {
      state.desktopState='connected';
      if(state.clearing){emit();return;}
      resetAccount('助手已连接，请关联账号。');
      preferWindows=true;
      autoLink();
    },
    desktopDisconnected() {
      if(state.clearing){state.desktopState='disconnected';emit();return;}
      // A late read/profile/write callback from the old desktop session cannot
      // restore consent or advertise cloud success after this channel is gone.
      epoch++;autoBlocked=true;state.consent=false;state.linking=false;state.desktopState='disconnected';
      if(state.cloudState==='reading')state.cloudState='waiting';
      syncState('waiting','助手已断开，当前显示最后一次战绩。','DESKTOP_DISCONNECTED');
    },
    link:linkCurrentAccount,
    async retry() {
      if(state.clearing)throw new Error('CLOUD_CLEAR_IN_PROGRESS');
      if(!state.consent||!state.profile) {syncState('waiting','请先关联账号。');return;}
      autoBlocked=false;await flush(true);
    },
    async reconnectAccount() {
      resetAccount();
      if(sdk&&state.sdkReady)await readCloud(epoch);
      onHostMessage({type:'steam-toy-ready'});
    },
    /** Remove only this tool's current-user cloud keys; the game files are never accessed. */
    async clearCloudReport() {
      if(state.clearing)throw new Error('CLOUD_CLEAR_IN_PROGRESS');
      if(!sdk||!state.canRemove)throw new Error('CLOUD_REMOVE_UNSUPPORTED');
      const pendingWrite=inFlight;epoch++;
      state.clearing=true;suppressWindowsUntilLink=true;autoBlocked=true;
      state.consent=false;state.profile=null;state.linking=false;
      onHostMessage({type:'steam-toy-profile',profile:null});
      syncState('syncing','正在清除已同步战绩…');
      try {
        // An already-started write must finish before removal, or it could restore deleted keys.
        if(pendingWrite)await pendingWrite.catch(()=>{});
        const items=await sdk.getCloudStorage();
        if(!items||typeof items!=='object'||Array.isArray(items))throw new Error('INVALID_CLOUD');
        const keys=Object.keys(items).filter(key=>key.startsWith(STORAGE_PREFIX));
        if(keys.length)await sdk.removeCloudStorage(keys);
        latestCloud=null;lastWritten=null;state.report=null;state.reportOrigin=null;state.progresses=[];state.currentProgressId=null;state.selectedProgressId=null;state.syncedAt=null;
        state.cloudState='empty';syncState('waiting','已清除已同步战绩，请重新关联。');
        return {ok:true,removedKeys:keys.length};
      } catch(error) {
        state.cloudState='error';
        syncState('error',error?.code===307044?'操作频繁，请稍后重试。':'清除失败，请重试。',error?.code??'CLOUD_REMOVE_FAILED');
        throw error;
      } finally {state.clearing=false;emit();}
    },
    resetAccount,
    reportFailure(error) {const failure=safeFailure(error);syncState('error',failure.message,failure.code);},
  };
}
