// Cloud library: no server credentials or AI API keys are used here.
import { firebaseConfig } from './firebase-video-config.js?v=20261213-fb1';
const $=id=>document.getElementById(id), bridge=window.videoLibraryBridge;
const legacy='videoLessonsV1', shelf=uid=>'videoLessonsCloudV1:'+uid, allowed=uid=>'videoCloudAuthorizedV1:'+uid;
const state=msg=>$('cloudState').textContent=msg;
const getLocal=key=>{try{return localStorage.getItem(key)}catch{return null}};
const setLocal=(key,val)=>{try{localStorage.setItem(key,val)}catch{}};
const removeLocal=key=>{try{localStorage.removeItem(key)}catch{}};
const idOK=id=>/^[\w-]{11}$/.test(id);
let auth, store, fs, fa, session=null, unsub=null, retry=null, generation=0;
const equal=(a,b)=>!!a&&!!b&&a.title===b.title&&a.addedAt===b.addedAt;
function clean(d={}){return bridge.metadata(d)}
function combine(local,remote){const a=clean(local), b=clean(remote);const dates=[a.addedAt,b.addedAt].filter(Boolean).sort();return {title:b.title||a.title,addedAt:dates[0]||null}}
function pending(s){return Object.entries(bridge.get()).filter(([id,d])=>idOK(id)&&!equal(s.remote[id],combine(d,s.remote[id])));}
function report(s){if(session!==s||!s.authorized)return;const n=pending(s).length;state(!navigator.onLine||!s.server?'離線快取 · '+(n?n+' 部待同步':'已保留影片清單'):n?'同步中 · '+n+' 部待上傳':'雲端已同步 · '+Object.keys(bridge.get()).length+' 部影片')}
function reset(){generation++;clearTimeout(retry);retry=null;if(unsub){unsub();unsub=null}session=null;bridge.activate(legacy)}
function schedule(s,delay=0){if(session!==s||!s.authorized||!s.server||!navigator.onLine||s.busy)return;clearTimeout(retry);retry=setTimeout(()=>flush(s),delay)}
async function flush(s){
  if(session!==s||!s.authorized||!s.server||!navigator.onLine||s.busy)return;
  s.busy=true;
  let failed=false;
  try{
    for(const [id,record] of pending(s)){
      if(session!==s||!navigator.onLine)break;
      const local=clean(record);
      const ref=fs.doc(store,'users',s.uid,'videos',id);
      // The transaction prevents two devices from overwriting the earliest known
      // addition date or a previously resolved title during concurrent imports.
      const actual=await fs.runTransaction(store,async tx=>{
        const snap=await tx.get(ref);
        const prior=snap.exists()?clean(snap.data()):null;
        const next=combine(local,prior||{});
        if(!equal(prior,next))tx.set(ref,next);
        return next;
      });
      if(session!==s)return;
      s.remote[id]=actual;bridge.merge({[id]:actual});
    }
  }catch(e){
    failed=true;
    if(session===s){
      if(e.code==='permission-denied'){deny(s);return}
      state('同步暫時失敗 · 影片仍保存在本機，稍後自動重試');
    }
  }finally{
    s.busy=false;
    if(session===s&&s.authorized){if(!failed)report(s);if(pending(s).length)schedule(s,failed?15000:500)}
  }
}
function deny(s){
  if(session!==s)return;
  removeLocal(allowed(s.uid));reset();
  $('googleLogin').hidden=true;$('signOut').hidden=false;
  state('此帳號沒有影片庫讀寫權限，請登出並使用本人帳號。');
}
function activate(s){
  if(s.authorized)return;
  s.authorized=true;
  bridge.activate(shelf(s.uid),s.remote);
}
function subscribe(user){
  reset();
  $('googleLogin').hidden=!!user;$('signOut').hidden=!user;
  if(!user){state('本機模式 · 登入後可跨裝置同步');return}
  const s={uid:user.uid,remote:Object.create(null),authorized:false,server:false,busy:false};
  session=s;
  state('確認雲端影片庫權限…');
  // Only a previously server-authorized account may see its offline shelf.
  if(getLocal(allowed(s.uid))==='yes'){activate(s);report(s)}
  unsub=fs.onSnapshot(fs.collection(store,'users',s.uid,'videos'),{includeMetadataChanges:true},snap=>{
    if(session!==s)return;
    s.server=!snap.metadata.fromCache;
    // A local cache snapshot is not evidence of access permission for a new login.
    if(!s.authorized&&!s.server)return;
    const remote=Object.create(null);
    for(const rec of snap.docs)if(idOK(rec.id))remote[rec.id]=clean(rec.data());
    if(s.server){s.remote=remote;setLocal(allowed(s.uid),'yes')}
    activate(s);bridge.merge(remote);report(s);schedule(s);
  },e=>{if(session!==s)return;if(e.code==='permission-denied')deny(s);else state('無法連線雲端 · 本機影片仍保留，請重新整理再試')});
}
window.videoCloud={changed(){const s=session;if(!s?.authorized)return;report(s);schedule(s)}};
window.addEventListener('online',()=>{const s=session;if(s){report(s);schedule(s)}});
window.addEventListener('offline',()=>{const s=session;if(s){s.server=false;report(s)}});
async function init(){
  if(!firebaseConfig?.projectId){state('雲端尚未啟用 · 原有影片保存在本機');$('cloudNotice').textContent='Firebase 免費專案設定完成後才會開啟 Google 同步。';return}
  try{
    const root='https://www.gstatic.com/firebasejs/13.4.0/';
    const [app,authSdk,firestoreSdk]=await Promise.all([import(root+'firebase-app.js'),import(root+'firebase-auth.js'),import(root+'firebase-firestore.js')]);
    fa=authSdk;fs=firestoreSdk;
    const instance=app.initializeApp(firebaseConfig);
    auth=fa.getAuth(instance);
    // Per-account device storage is used for cached metadata and pending
    // additions, while Firestore provides live server snapshots.
    store=fs.getFirestore(instance);
    $('googleLogin').disabled=false;
    $('googleLogin').onclick=async()=>{
      $('googleLogin').disabled=true;
      try{const provider=new fa.GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});await fa.signInWithPopup(auth,provider)}
      catch(e){state(e.code==='auth/popup-blocked'?'瀏覽器封鎖登入視窗，請允許彈出視窗後重試。':e.code==='auth/unauthorized-domain'?'登入網域尚未授權，請檢查 Firebase 設定。':'登入未完成，請重試。')}
      finally{$('googleLogin').disabled=false}
    };
    $('signOut').onclick=async()=>{if(session?.busy){state('請等待影片同步完成後再登出。');return}try{await fa.signOut(auth)}catch{state('登出失敗，請再試一次。')}};
    fa.onAuthStateChanged(auth,subscribe,e=>state('登入狀態讀取失敗 · 本機模式'));
  }catch(e){state('雲端暫時無法載入 · 本機影片仍可使用')}
}
init();
