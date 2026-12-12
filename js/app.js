// Mis Finanzas: lógica e interfaz de la app (antes iba dentro de index.html).
// Firebase llega a través de js/firebase.js (SDK oficial en la web; simulador con ?mock en localhost).
import { initializeApp, getAuth, GoogleAuthProvider, signInWithPopup, signInWithCredential, onAuthStateChanged, signOut,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection, getDoc, getDocFromServer, getDocFromCache,
  getDocsFromServer, getDocsFromCache, setDoc, deleteDoc, runTransaction, onSnapshot, usingMock } from "./firebase.js";
import { firebaseConfig } from "../firebase-config.js";
import { VAPID_PUBLIC_KEY } from "../push-config.js";
import { NO_ACCOUNT, assetMarketConfig, currentAccountValue, isCurrentAccount, isDebt, isInvestmentAsset, isValidIsin, legacyCurrentAccount, movementAccountId, movementAccounts, movementNet, netOnDate, savingsAccounts } from "./core/accounts.js";
import { addDaysISO, addMonthsISO, dateToMs, daysInMonthUTC, freqLabel, inTimeText, monthStartISO, nextDate, todayISO } from "./core/dates.js";
import { esNumberFormat, escapeHtml, euro, fmtRate, formatDate, intFmt, months } from "./core/format.js";
import { goalAssets, goalStatus } from "./core/goals.js";
import { SAVINGS_TAX, accrueInterest, assetInterestRate, netRate, parseRate, supportsInterest, supportsMaturity } from "./core/interest.js";
import { parseBankSheet, rc, reconcileMatch, reconcileThreshold } from "./core/reconcile.js";
import { monthlyEquivalent, recurringEnded, recurringRemaining, upcomingEvents } from "./core/recurring.js";
import { defaultState, getCat, normalizeState, uuid } from "./core/state.js";
import { bindState } from "./core/store.js";
import { assembleState, cleanForFirestore, mergeSyncValue, sameSyncValue, splitState, stateSignature, syncConflictError, syncContent } from "./core/sync.js";
import { assetMatchScore, bestAssetForText, normText } from "./core/text.js";
import { xirr } from "./core/xirr.js";

const firebaseApp=initializeApp(firebaseConfig);
const auth=getAuth(firebaseApp);
const db=initializeFirestore(firebaseApp,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})});

(() => {
const LEGACY_STORAGE_KEY="controlFinanzas_v1"; // clave de la versión anterior (solo lectura, para migrar)
const colors={Ingreso:"#16803b",Gasto:"#c73737","Inversión":"#2563eb"}; // se refresca desde los tokens CSS en renderCharts (modo claro/oscuro)
function tok(name){return getComputedStyle(document.documentElement).getPropertyValue(name).trim()}
const el=id=>document.getElementById(id);
const DASHBOARD_BALANCES_KEY="finanzas.dashboardBalancesHidden";
let dashboardBalancesHidden=false;
try{dashboardBalancesHidden=localStorage.getItem(DASHBOARD_BALANCES_KEY)==="1"}catch{}
let state=defaultState();
bindState(()=>state); // la lógica de js/core/ lee el estado a través de appState()
let priceUpdateInProgress=false;
const PRICE_FEED_URL="./prices.json"; // mismo repositorio que la web (GitHub Pages)

// ---------- Diálogos: SweetAlert2 con los colores del tema; si la librería no carga (sin conexión), diálogos nativos ----------
function swalBase(){
 if(!window.Swal)return null;
 return Swal.mixin({background:tok("--panel"),color:tok("--text"),confirmButtonColor:tok("--action-blue"),cancelButtonColor:tok("--muted"),reverseButtons:true,heightAuto:false,scrollbarPadding:false});
}
async function uiAlert(msg,opts={}){const S=swalBase();if(!S){alert(msg);return}await S.fire({title:opts.title||"",text:msg,icon:opts.icon||"info",confirmButtonText:opts.confirmText||"Entendido"})}
function uiError(msg,title="Revisa los datos"){return uiAlert(msg,{icon:"error",title})}
async function uiConfirm(msg,opts={}){
 const S=swalBase();if(!S)return confirm((opts.title?opts.title+" ":"")+msg);
 const r=await S.fire({title:opts.title||"¿Seguro?",text:msg,icon:opts.icon||(opts.danger?"warning":"question"),showCancelButton:true,confirmButtonText:opts.confirmText||"Sí, continuar",cancelButtonText:opts.cancelText||"Cancelar",confirmButtonColor:opts.danger?tok("--danger"):tok("--action-blue"),focusCancel:!!opts.danger});
 return r.isConfirmed;
}
async function uiPrompt(msg,def,opts={}){
 const S=swalBase();if(!S)return prompt(msg,def);
 const r=await S.fire({title:opts.title||"",text:msg,input:"text",inputValue:def==null?"":String(def),inputAttributes:{inputmode:opts.inputmode||"decimal",autocomplete:"off"},showCancelButton:true,confirmButtonText:opts.confirmText||"Guardar",cancelButtonText:"Cancelar"});
 return r.isConfirmed?r.value:null;
}
async function uiSelect(msg,options,def,opts={}){
 const S=swalBase();if(!S){const v=prompt(`${msg} (${options.join(", ")})`,def);return options.includes(v)?v:null}
 const r=await S.fire({title:opts.title||"",text:msg,input:"select",inputOptions:Object.fromEntries(options.map(o=>[o,o])),inputValue:def,showCancelButton:true,confirmButtonText:opts.confirmText||"Guardar",cancelButtonText:"Cancelar"});
 return r.isConfirmed?r.value:null;
}
// ---------- Persistencia en Firestore ----------
// Documento principal users/{uid}: categorías, recurrentes, activos, traspasos, presupuestos y meta (pequeño).
// Movimientos: un documento por año en users/{uid}/years/{yyyy} ({movements:[…]}), para no acercarse al límite de 1 MiB
// por documento. Al abrir se cargan todos y se juntan en memoria: la app trabaja siempre con la lista completa.
// Al guardar se combinan únicamente los cambios locales con el servidor en una transacción.
// Un conflicto sobre el mismo dato detiene el guardado y conserva una copia local recuperable.
// Las cuentas con el formato antiguo (movimientos dentro del principal) se migran la primera vez que se guardan.
let currentUser=null,userDocRef=null,yearsColRef=null,unsubscribeMain=null,unsubscribeYears=null,remoteSaveTimer=null,appReady=false;
let lastMainSnap=null,lastYearsSnap=null; // últimas instantáneas recibidas, para reconstruir el estado al cambiar cualquiera
let written={main:null,years:new Map()}; // JSON de lo último escrito o leído por documento: solo se reescribe lo que cambia
const pendingRemoteSaves=new Set();
let remoteSaveFailed=false,saveNotificationsEnabled=false,syncConflict=false,waitingForConnection=false;
let recoveryWarningShown=false;
const syncInfo={checkedAt:null,awaiting:true,checking:false,readError:"",listenerFailed:false,generation:0};
let syncRefreshPromise=null,refreshAfterSave=false,startupUpdatesPending=false,startupUpdatesRunning=false,startupUpdatesToken=null;
function syncStatus(){
 const pending=!!remoteSaveTimer||pendingRemoteSaves.size>0;
 if(syncConflict)return{state:"conflict",title:"Conflicto de sincronización",icon:"warning",description:"Hay cambios incompatibles entre dispositivos. No se han sobrescrito en la nube. Exporta tus datos desde Ajustes antes de recargar y revisar el conflicto."};
 if(remoteSaveFailed)return{state:"error",title:"No se han guardado los cambios",icon:"warning",description:"Tus cambios siguen en este dispositivo y no están confirmados en Firebase. Puedes reintentar el envío o exportarlos desde Ajustes."};
 if(pending&&(navigator.onLine===false||waitingForConnection))return{state:"pending",title:"Cambios pendientes de subir",icon:"upload",description:"Se conservan en este dispositivo. Todavía no estarán disponibles en los demás. Se reintentará el envío al recuperar la conexión."};
 if(navigator.onLine===false)return{state:"offline",title:"Sin conexión",icon:"offline",description:"Estás viendo los datos de este dispositivo. No se ha podido comprobar si hay cambios nuevos en Firebase."};
 if(pending)return{state:"uploading",title:"Subiendo cambios a Firebase…",icon:"cloud",description:"Espera a que Firebase confirme el guardado. Los cambios aún no están confirmados en la nube."};
 if(syncInfo.readError)return{state:"error",title:"No se ha podido actualizar",icon:"warning",description:"No se ha podido confirmar que tengas todos los datos actuales. Se conserva la información que ya ves; puedes volver a comprobar la conexión con Firebase."};
 if(startupUpdatesRunning||startupUpdatesPending&&syncInfo.checkedAt)return{state:"checking",title:"Completando actualización…",icon:"cloud",description:"Comprobando recurrentes y cotizaciones antes de confirmar el estado final con Firebase."};
 if(syncInfo.checking)return{state:"checking",title:"Actualizando datos…",icon:"cloud",description:"Comprobando los datos de Firebase y recibiendo los cambios de otros dispositivos."};
 if(syncInfo.awaiting||!syncInfo.checkedAt)return{state:"receiving",title:"Pendiente de recibir datos",icon:"download",description:"Todavía no se ha confirmado la información actual del servidor. Puedes estar viendo una copia de este dispositivo."};
 return{state:"ready",title:"Datos actualizados",icon:"ready",description:"Los datos se han confirmado con Firebase. No hay cambios locales pendientes de subir."};
}
function renderSyncStatus(){
 const status=syncStatus();
 const checked=syncInfo.checkedAt?new Date(syncInfo.checkedAt):null;
 const time=checked?(checked.toDateString()===new Date().toDateString()?"Hoy, "+new Intl.DateTimeFormat("es-ES",{timeStyle:"medium"}).format(checked):new Intl.DateTimeFormat("es-ES",{dateStyle:"medium",timeStyle:"medium"}).format(checked)):null;
 document.querySelectorAll(".sync-control").forEach(control=>{
   control.dataset.state=status.state;
   const summary=control.querySelector("summary");summary.setAttribute("aria-label","Sincronización: "+status.title+". Ver detalle");
   control.querySelectorAll("[data-sync-icon]").forEach(icon=>icon.setAttribute("href","#i-sync-"+status.icon));
   control.querySelector(".sync-title").textContent=status.title;
   control.querySelector(".sync-description").textContent=status.description;
   const timestamp=control.querySelector(".sync-time");
   timestamp.textContent=time||"Aún sin confirmar en esta sesión";
   if(checked)timestamp.dateTime=checked.toISOString();else timestamp.removeAttribute("datetime");
   const check=control.querySelector(".sync-check");
   check.disabled=status.state==="checking"||status.state==="uploading"||syncConflict||navigator.onLine===false||pendingRemoteSaves.size>0;
   check.querySelector("span").textContent=remoteSaveFailed?"Reintentar guardado":status.state==="uploading"?"Guardando cambios…":status.state==="checking"?"Comprobando…":"Comprobar ahora";
 });
 const warning=el("syncWarning"),show=["error","conflict","pending"].includes(status.state)&&!!currentUser;
 warning.hidden=!show;
 const text=show?status.title+". "+(status.state==="pending"?"Todavía no están confirmados en Firebase.":"Abre el estado de sincronización para ver el detalle."):"";
 if(el("syncWarningText").textContent!==text)el("syncWarningText").textContent=text;
 const announcement=currentUser?status.title:"";
 if(el("syncAnnouncement").textContent!==announcement)el("syncAnnouncement").textContent=announcement;
}
function markFirebaseReceived(){
 syncInfo.checkedAt=Date.now();syncInfo.awaiting=false;syncInfo.readError="";renderSyncStatus();
}
function initSyncControls(){
 document.querySelectorAll(".page > .page-head").forEach(head=>{
   const control=document.createElement("details");control.className="sync-control";control.name="firebase-sync";
   control.innerHTML=`<summary aria-label="Sincronización: pendiente de comprobar. Ver detalle"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><use data-sync-icon href="#i-sync-download"/><g class="sync-motion"><path d="M9 15a3 3 0 0 1 5-2l1 1m0-2v2h-2M15 17a3 3 0 0 1-5 2l-1-1m0 2v-2h2"/></g></svg></summary>
     <article class="sync-panel" aria-label="Estado de sincronización">
       <header class="sync-panel-head"><h2>Sincronización</h2><button type="button" class="sync-close" aria-label="Cerrar estado de sincronización"><svg class="ico sm" aria-hidden="true"><use href="#i-x"/></svg></button></header>
       <div class="sync-state"><div class="sync-hero"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><use data-sync-icon href="#i-sync-download"/><g class="sync-motion"><path d="M9 15a3 3 0 0 1 5-2l1 1m0-2v2h-2M15 17a3 3 0 0 1-5 2l-1-1m0 2v-2h2"/></g></svg></div><p class="sync-title"></p><p class="sync-description"></p></div>
       <dl class="sync-confirmation"><dt><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>Última confirmación</dt><dd><time class="sync-time"></time></dd></dl>
       <footer class="sync-actions"><button type="button" class="sync-check"><svg class="ico sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M6.1 7a7 7 0 0 1 11.6-1L20 9M4 15l2.3 3A7 7 0 0 0 17.9 17"/></svg><span>Comprobar ahora</span></button></footer>
     </article>`;
   const top=head.querySelector(".dashboard-heading-top");
   if(!top)head.classList.add("sync-page-head");
   const actions=document.createElement("div");actions.className="page-head-actions";
   if(top)actions.append(el("dashboardPrivacyToggle"));
   actions.append(control);(top||head).append(actions);
   control.querySelector(".sync-close").addEventListener("click",()=>{control.open=false;control.querySelector("summary").focus()});
   control.querySelector(".sync-check").addEventListener("click",()=>refreshFirebaseState({retry:true}));
   control.addEventListener("toggle",()=>{if(control.open)document.querySelectorAll(".sync-control").forEach(other=>{if(other!==control)other.open=false})});
 });
 el("syncWarningAction").addEventListener("click",()=>{
   const control=document.querySelector(".page.active .sync-control");if(!control)return;
   control.open=true;control.querySelector("summary").focus();
 });
 document.addEventListener("click",event=>{document.querySelectorAll(".sync-control[open]").forEach(control=>{if(!control.contains(event.target)&&!event.target.closest("#syncWarningAction"))control.open=false})});
 document.addEventListener("keydown",event=>{if(event.key!=="Escape")return;document.querySelectorAll(".sync-control[open]").forEach(control=>{control.open=false;control.querySelector("summary").focus();event.stopPropagation()})});
 renderSyncStatus();
}
function updateSaveNotification(successText="Guardado en Firebase"){
 renderSyncStatus();
 if(!saveNotificationsEnabled)return;
 if(remoteSaveFailed)toast("Error al guardar",true);
 else if(remoteSaveTimer||pendingRemoteSaves.size)toast(waitingForConnection||navigator.onLine===false?"Pendiente de conexión":"Guardando…",true);
 else{toast(successText);saveNotificationsEnabled=false}
}
function trackRemoteSave(operation,onSuccess){
 const ref=userDocRef,token={};
 pendingRemoteSaves.add(token);
 updateSaveNotification();
 Promise.resolve(operation).then(result=>{
   if(userDocRef!==ref||!pendingRemoteSaves.delete(token))return;
   onSuccess?.(result);
   syncInfo.awaiting=true;
   if(remoteSaveTimer)flushRemoteSave();
   if(!remoteSaveTimer&&!pendingRemoteSaves.size&&!syncConflict)refreshFirebaseState();
   updateSaveNotification();
 },err=>{
   if(userDocRef!==ref||!pendingRemoteSaves.delete(token))return;
   waitingForConnection=["unavailable","deadline-exceeded"].includes(err.code)||navigator.onLine===false;
   remoteSaveFailed=!waitingForConnection;
   syncConflict=err.code==="sync-conflict";
   if(waitingForConnection){
     clearTimeout(remoteSaveTimer);remoteSaveTimer=setTimeout(flushRemoteSave,10000);
     toast("Pendiente de conexión",true);renderSyncStatus();
   }else{
     clearTimeout(remoteSaveTimer);remoteSaveTimer=null;
     updateSaveNotification();
     console.error("Error guardando en Firestore",err.code||"unknown");
     uiAlert(syncConflict
       ?"Hay cambios de otro dispositivo sobre los mismos datos. No se ha sobrescrito nada en la nube. Tus cambios locales siguen aquí: expórtalos en Ajustes antes de recargar y revisar los datos de la nube."
       :"No se han podido guardar los cambios en tu cuenta ("+(err.code||err.message)+"). Exporta tus datos desde Ajustes antes de cerrar.",
       {icon:"error",title:syncConflict?"Conflicto de sincronización":"Error al guardar"});
   }
 });
}
// Copia por cuenta en IndexedDB, igual que la caché de Firestore. Nunca se envía a terceros.
// Conserva el borrador pendiente y las tres últimas versiones confirmadas en este dispositivo.
let recoveryDBPromise;
function recoveryDB(){
 return recoveryDBPromise||=new Promise((resolve,reject)=>{
   const request=indexedDB.open("finanzas-recovery",1);
   request.onupgradeneeded=()=>request.result.createObjectStore("accounts");
   request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
 });
}
async function recoveryEntry(uid,change){
 const db=await recoveryDB();
 return new Promise((resolve,reject)=>{
   const tx=db.transaction("accounts",change?"readwrite":"readonly"),store=tx.objectStore("accounts"),req=store.get(uid);
   let value;
   req.onsuccess=()=>{value=req.result||{pending:null,confirmed:[]};if(change){change(value);store.put(value,uid)}};
   tx.oncomplete=()=>resolve(value);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
 });
}
function recoveryWarning(){
 if(recoveryWarningShown)return;recoveryWarningShown=true;
 uiAlert("El navegador no ha permitido crear la copia local de recuperación. Exporta tus datos desde Ajustes antes de cerrar si hay cambios pendientes.",{icon:"warning",title:"Copia local no disponible"});
}
let legacyWrites=false; // true si las reglas de Firestore aún no permiten los documentos de año: se guarda todo en el principal, como antes
// Histórico del patrimonio: un punto por día (se sobrescribe el del mismo día), máximo 730 puntos, para el gráfico de evolución.
function recordNetWorthPoint(){
 if(!state.assets.length)return;
 refreshDerivedAssets();
 const t=portfolioTotals(),date=todayISO(),point={date,value:Math.round(t.nw*100)/100,invested:Math.round(t.invested*100)/100,funds:Math.round(t.invValue*100)/100};
 state.meta=state.meta||{};const h=Array.isArray(state.meta.netWorthHistory)?state.meta.netWorthHistory:[];
 const i=h.findIndex(x=>x.date===date);if(i>=0)h[i]=point;else h.push(point);
 h.sort((a,b)=>a.date.localeCompare(b.date));state.meta.netWorthHistory=h.slice(-730);
}
function saveState({notify=false}={}){
 if(!userDocRef)return;
 if(notify)saveNotificationsEnabled=true;
 syncInfo.generation++;syncInfo.awaiting=true;
 recordNetWorthPoint();
 const uid=currentUser.uid,draft={id:uuid(),state:cleanForFirestore(state),base:{main:written.main,years:[...written.years]},legacyWrites,at:new Date().toISOString()};
 // Iniciar la copia al pulsar Guardar, no después de la respuesta de la red.
 recoveryEntry(uid,entry=>{entry.pending=draft}).catch(recoveryWarning);
 if(syncConflict){remoteSaveFailed=true;updateSaveNotification();return}
 clearTimeout(remoteSaveTimer);
 remoteSaveFailed=false;
 remoteSaveTimer=setTimeout(flushRemoteSave,300);
 updateSaveNotification();
}
function flushRemoteSave(){
 if(!remoteSaveTimer||!userDocRef||pendingRemoteSaves.size||syncConflict)return;
 clearTimeout(remoteSaveTimer);remoteSaveTimer=null;
 const ref=userDocRef,colRef=yearsColRef,uid=currentUser.uid,legacy=legacyWrites;
 const local=cleanForFirestore(state),base={main:written.main,years:new Map(written.years)};
 const split=splitState(local),baseMain=base.main?JSON.parse(base.main):undefined;
 const mainLocal=legacy?local:split.main;
 const mainChanged=!sameSyncValue(syncContent(baseMain),mainLocal);
 const changedYears=legacy?[]:[...new Set([...base.years.keys(),...split.years.keys()])].filter(y=>!sameSyncValue(syncContent(base.years.has(y)?JSON.parse(base.years.get(y)):undefined),split.years.get(y)));
 if(!mainChanged&&!changedYears.length){
   recoveryEntry(uid,entry=>{if(entry.pending&&sameSyncValue(entry.pending.state,local))entry.pending=null}).catch(recoveryWarning);
   updateSaveNotification("Sin cambios pendientes");
   refreshAfterSave=false;refreshFirebaseState();
   return;
 }
 waitingForConnection=false;
 const draft={id:uuid(),state:local,base:{main:base.main,years:[...base.years]},legacyWrites:legacy,at:new Date().toISOString()};
 const operation=(async()=>{
   try{await recoveryEntry(uid,entry=>{entry.pending=draft})}catch{recoveryWarning()}
   const result=await runTransaction(db,async tx=>{
     const mainSnap=await tx.get(ref);
     const remoteMain=mainSnap.exists()?mainSnap.data():undefined;
     const yearIds=legacy?[]:[...new Set([...base.years.keys(),...changedYears,...Object.keys(remoteMain?._sync?.years||{}),...yearDocsMap(lastYearsSnap).keys()])];
     const snaps=await Promise.all(yearIds.map(y=>tx.get(doc(colRef,y))));
     const serverYears=new Map(yearIds.map((y,i)=>[y,snaps[i].exists()?snaps[i].data():null]));
     // Cuenta nueva: nunca sustituir una cuenta existente que no llegó a cargarse.
     let main=mergeSyncValue(syncContent(baseMain),mainLocal,syncContent(remoteMain));
     if(!main)throw syncConflictError();
     const years=new Map(serverYears),revision=uuid(),versions={...(remoteMain?._sync?.years||{})};
     for(const [y,value] of serverYears){if(value?._syncRevision)versions[y]=value._syncRevision;else delete versions[y]}
     for(const y of changedYears){
       const remote=serverYears.get(y);
       const value=mergeSyncValue(syncContent(base.years.has(y)?JSON.parse(base.years.get(y)):{movements:[]}),split.years.get(y)||{movements:[]},syncContent(remote)||{movements:[]});
       if(value.movements.length){const data={...value,_syncRevision:revision};years.set(y,data);versions[y]=revision}
       else{years.set(y,null);delete versions[y]}
     }
     if(!legacy){
       // Dos cambios simultáneos de fecha no pueden dejar el mismo movimiento en dos años.
       const ids=new Set();
       for(const data of years.values())for(const movement of data?.movements||[]){
         if(movement.id&&ids.has(movement.id))throw syncConflictError();
         if(movement.id)ids.add(movement.id);
       }
       main={...main,_sync:{revision,years:versions}};
     }
     tx.set(ref,main);
     for(const y of changedYears){const value=years.get(y);if(value)tx.set(doc(colRef,y),value);else tx.delete(doc(colRef,y))}
     return{main,years};
   });
   try{await recoveryEntry(uid,entry=>{
     const confirmed=legacy?normalizeState(result.main):assembleState(result.main,new Map([...result.years].filter(([,data])=>data))).state;
     entry.confirmed=[{at:new Date().toISOString(),state:confirmed},...(entry.confirmed||[])].slice(0,3);
     if(entry.pending?.id===draft.id)entry.pending=null;
   })}catch{recoveryWarning()}
   return result;
 })();
 trackRemoteSave(operation,result=>{
   written.main=JSON.stringify(result.main);
   for(const [y,value] of result.years){if(value)written.years.set(y,JSON.stringify(value));else written.years.delete(y)}
   // Rebasar también la vista local para que el siguiente guardado no deshaga lo combinado.
   const merged=legacy?normalizeState(result.main):assembleState(result.main,new Map([...written.years].map(([y,json])=>[y,JSON.parse(json)]))).state;
   try{state=normalizeState(mergeSyncValue(local,cleanForFirestore(state),merged));updateYearOptions();renderAll()}
   catch{syncConflict=true;remoteSaveFailed=true;uiAlert("Se ha guardado la primera edición, pero hay otra edición local incompatible con cambios de otro dispositivo. Exporta tus datos antes de recargar.",{icon:"error",title:"Revisar cambios pendientes"})}
 });
}
function readLegacyLocalState(){
 try{
   const raw=localStorage.getItem(LEGACY_STORAGE_KEY);if(!raw)return null;
   const s=normalizeState(JSON.parse(raw));
   return(s.movements.length||s.assets.length||s.recurring.length)?s:null;
 }catch{return null}
}
// Lee el documento principal y los de año: primero del servidor; sin conexión, de la caché local.
// Si las reglas de Firestore todavía no permiten leer los años (reglas antiguas), se sigue con el formato antiguo (yearsDenied).
// Estos límites solo dejan de esperar lecturas; no cancelan ni abandonan guardados.
function withReadTimeout(operation,ms=8000,code="deadline-exceeded"){
 return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Object.assign(new Error(code==="local-storage-timeout"?"El almacenamiento local tarda en responder. Pulsa Reintentar.":"La conexión tarda demasiado. Revisa Internet y pulsa Reintentar."),{code})),ms);
   Promise.resolve(operation).then(value=>{clearTimeout(timer);resolve(value)},err=>{clearTimeout(timer);reject(err)});
 });
}
async function loadServerState(ref,colRef){
 // El principal y la lista de años son independientes: no encadenar dos viajes de red.
 const [mainResult,yearsResult]=await Promise.allSettled([getDocFromServer(ref),getDocsFromServer(colRef)]);
 if(mainResult.status==="rejected")throw mainResult.reason;
 const snap=mainResult.value;
 if(yearsResult.status==="rejected"){
   const err=yearsResult.reason;
   if(err.code==="permission-denied"&&!(snap.data()?.schema>=2||snap.data()?._sync))return{snap,years:null,yearsDenied:true,serverChecked:true};
   throw err;
 }
 const years=yearsResult.value;
 return runTransaction(db,async tx=>{
   const main=await tx.get(ref),ids=new Set(Object.keys(main.data()?._sync?.years||{}));
   years.forEach(d=>ids.add(d.id));
   const docs=await Promise.all([...ids].map(id=>tx.get(doc(colRef,id))));
   return{snap:main,years:{metadata:{fromCache:false,hasPendingWrites:false},forEach:fn=>docs.filter(d=>d.exists()).forEach(fn)},yearsDenied:false,serverChecked:true};
 });
}
async function loadCachedState(ref,colRef){
 try{
   const [snap,years]=await withReadTimeout(Promise.all([getDocFromCache(ref),getDocsFromCache(colRef)]),2000,"local-storage-timeout");
   if(!snap.exists()||snap.metadata.hasPendingWrites||years.metadata.hasPendingWrites)return null;
   const main=snap.data(),docs=yearDocsMap(years),versions=main._sync?.years;
   // No abrir una copia partida entre una revisión del principal y otra de los años.
   if(main.schema>=2&&!versions)return null;
   if(versions&&(Object.entries(versions).some(([y,v])=>docs.get(y)?._syncRevision!==v)||[...docs].some(([y,d])=>d._syncRevision&&!Object.hasOwn(versions,y))))return null;
   return{snap,years,yearsDenied:false,serverChecked:false,deferredServer:true};
 }catch{return null}
}
async function loadInitialState(ref,colRef){
 const cached=await loadCachedState(ref,colRef);
 if(cached)return cached;
 try{return await withReadTimeout(loadServerState(ref,colRef))}catch(err){
   if(err.code==="permission-denied")throw err;
   // La caché puede haberse completado mientras se esperaba la respuesta del servidor.
   const fallback=await loadCachedState(ref,colRef);
   if(fallback)return{...fallback,deferredServer:false};
   return{snap:null,years:null,yearsDenied:false,serverChecked:false,deferredServer:false,error:err};
 }
}
function finishStartupUpdates(){
 if(!startupUpdatesPending||!appReady||!syncInfo.checkedAt||syncInfo.awaiting||syncInfo.checking||remoteSaveTimer||pendingRemoteSaves.size||remoteSaveFailed)return;
 // Mantener una sola fase de actividad, incluido el tiempo que tarda la consulta de cotizaciones.
 const ref=userDocRef,token={};startupUpdatesToken=token;
 startupUpdatesRunning=true;startupUpdatesPending=false;renderSyncStatus();
 (async()=>{
   try{ensureInitialPortfolioUpdateReference();generateRecurring(false);await updateMarketPrices(false)}
   catch(err){if(userDocRef===ref&&startupUpdatesToken===token)syncInfo.readError=err.code||"startup-update-error"}
   finally{
     if(userDocRef===ref&&startupUpdatesToken===token){startupUpdatesRunning=false;startupUpdatesToken=null;renderSyncStatus()}
   }
 })();
}
// Al volver a la app no se sustituye ningún borrador local: primero se termina de guardar.
function refreshFirebaseState({retry=false}={}){
 if(!userDocRef||!appReady)return Promise.resolve();
 if(navigator.onLine===false||syncConflict){renderSyncStatus();return Promise.resolve()}
 if(remoteSaveFailed){if(retry){refreshAfterSave=true;saveState({notify:true});flushRemoteSave()}renderSyncStatus();return Promise.resolve()}
 if(remoteSaveTimer||pendingRemoteSaves.size){refreshAfterSave=true;syncInfo.awaiting=true;flushRemoteSave();renderSyncStatus();return Promise.resolve()}
 if(syncRefreshPromise)return syncRefreshPromise;
 refreshAfterSave=false;
 const ref=userDocRef,colRef=yearsColRef,generation=syncInfo.generation;
 syncInfo.checking=true;syncInfo.awaiting=true;syncInfo.readError="";renderSyncStatus();
 const task=(async()=>{
   try{
     const fresh=await withReadTimeout(loadServerState(ref,colRef));
     if(userDocRef!==ref)return;
     if(syncInfo.generation!==generation||remoteSaveTimer||pendingRemoteSaves.size||remoteSaveFailed){refreshAfterSave=true;return}
     if(!fresh.snap?.exists()||fresh.yearsDenied&&!legacyWrites)throw new Error("incomplete-server-state");
     const main=fresh.snap.data(),years=yearDocsMap(fresh.years),incoming=legacyWrites?{state:normalizeState(main),needsMigration:false}:assembleState(main,years);
     rememberWritten(main,years);lastMainSnap=fresh.snap;lastYearsSnap=fresh.years;
     if(stateSignature(state)!==stateSignature(incoming.state)){state=incoming.state;updateYearOptions();renderAll()}
     if(syncInfo.listenerFailed){syncInfo.listenerFailed=false;subscribeRemoteState()}
     markFirebaseReceived();finishStartupUpdates();
     if(incoming.needsMigration&&!legacyWrites)saveState();
   }catch(err){if(userDocRef===ref){syncInfo.readError=err.code||err.message||"unknown";syncInfo.awaiting=true}}
   finally{
     if(syncRefreshPromise===task)syncRefreshPromise=null;
     if(userDocRef===ref){
       syncInfo.checking=false;finishStartupUpdates();renderSyncStatus();
       if(refreshAfterSave&&!remoteSaveTimer&&!pendingRemoteSaves.size&&!remoteSaveFailed&&!syncInfo.readError){refreshAfterSave=false;refreshFirebaseState()}
     }
   }
 })();
 syncRefreshPromise=task;return task;
}
function subscribeRemoteState(){
 if(unsubscribeMain)unsubscribeMain();if(unsubscribeYears)unsubscribeYears();unsubscribeYears=null;
 const ref=userDocRef;
 const failed=err=>{if(userDocRef!==ref)return;syncInfo.listenerFailed=true;syncInfo.readError=err.code||"listener-error";syncInfo.awaiting=true;renderSyncStatus()};
 const observe=()=>{
   if(userDocRef!==ref)return;
   syncInfo.awaiting=true;
   if(lastMainSnap&&!lastMainSnap.metadata.fromCache&&!lastMainSnap.exists()){syncInfo.readError="missing-server-document";renderSyncStatus();return}
   if(legacyWrites)applyLegacySnapshot(lastMainSnap);else applyRemoteSnapshots();
   renderSyncStatus();
 };
 unsubscribeMain=onSnapshot(ref,{includeMetadataChanges:true},snap=>{if(userDocRef===ref){lastMainSnap=snap;observe()}},failed);
 if(!legacyWrites)unsubscribeYears=onSnapshot(yearsColRef,{includeMetadataChanges:true},snap=>{if(userDocRef===ref){lastYearsSnap=snap;observe()}},failed);
}
function yearDocsMap(yearsSnap){const m=new Map();if(yearsSnap)yearsSnap.forEach(d=>m.set(d.id,d.data()));return m}
// Recuerda el contenido leído de cada documento para que el primer guardado solo escriba lo que cambie de verdad.
function rememberWritten(mainData,yearDocs){
 written={main:mainData?JSON.stringify(cleanForFirestore(mainData)):null,years:new Map()};
 for(const [y,d] of yearDocs)written.years.set(y,JSON.stringify(cleanForFirestore(d)));
}
// Cambio llegado de otro dispositivo (o eco tardío): se reconstruye el estado con las últimas instantáneas de todo.
function applyRemoteSnapshots(){
 if(!lastMainSnap||!lastYearsSnap||!lastMainSnap.exists())return;
 if(lastMainSnap.metadata.fromCache||lastYearsSnap.metadata.fromCache||lastMainSnap.metadata.hasPendingWrites||lastYearsSnap.metadata.hasPendingWrites||remoteSaveTimer||pendingRemoteSaves.size||remoteSaveFailed)return;
 const mainData=lastMainSnap.data(),yearDocs=yearDocsMap(lastYearsSnap);
 const versions=mainData._sync?.years;
 if(versions&&(Object.entries(versions).some(([y,v])=>yearDocs.get(y)?._syncRevision!==v)||[...yearDocs].some(([y,d])=>d._syncRevision&&!Object.hasOwn(versions,y))))return;
 const {state:incoming,needsMigration}=assembleState(mainData,yearDocs);
 rememberWritten(mainData,yearDocs);
 if(stateSignature(incoming)!==stateSignature(state)){state=incoming;updateYearOptions();renderAll()}
 if(!syncInfo.checking&&!syncInfo.listenerFailed){markFirebaseReceived();finishStartupUpdates()}
 if(needsMigration)saveState(); // otra versión de la web ha escrito movimientos en el principal: se pasan a los años
}
// Formato antiguo (reglas sin publicar): el documento principal lleva todo, como en la versión anterior.
function applyLegacySnapshot(snap){
 if(!snap||!snap.exists()||snap.metadata.fromCache||snap.metadata.hasPendingWrites||remoteSaveTimer||pendingRemoteSaves.size||remoteSaveFailed)return;
 const incoming=normalizeState(snap.data());
 rememberWritten(snap.data(),new Map());
 if(stateSignature(incoming)!==stateSignature(state)){state=incoming;updateYearOptions();renderAll()}
 if(!syncInfo.checking&&!syncInfo.listenerFailed){markFirebaseReceived();finishStartupUpdates()}
}
async function startApp(user){
 appReady=false;
 clearTimeout(remoteSaveTimer);remoteSaveTimer=null;
 pendingRemoteSaves.clear();remoteSaveFailed=false;saveNotificationsEnabled=false;syncConflict=false;waitingForConnection=false;
 if(unsubscribeMain){unsubscribeMain();unsubscribeMain=null} // por si se reintenta tras un error
 if(unsubscribeYears){unsubscribeYears();unsubscribeYears=null}
 currentUser=user;userDocRef=doc(db,"users",user.uid);yearsColRef=collection(userDocRef,"years");
 lastMainSnap=null;lastYearsSnap=null;written={main:null,years:new Map()};legacyWrites=false;
 startupUpdatesPending=true;startupUpdatesRunning=false;startupUpdatesToken=null;
 Object.assign(syncInfo,{checkedAt:null,awaiting:true,checking:true,readError:"",listenerFailed:false,generation:0});syncRefreshPromise=null;refreshAfterSave=false;renderSyncStatus();
 el("userEmail").textContent=user.email||"";el("settingsEmail").textContent=user.email||"";el("moreEmail").textContent=user.email||"";
 el("moreAvatar").textContent=(user.email||"?").trim().charAt(0).toUpperCase();
 setAuthStatus("Cargando tus datos…",false,true);
 const initialRef=userDocRef;
 const recoveryTask=withReadTimeout(recoveryEntry(user.uid),4000,"local-storage-timeout").catch(err=>{if(err.code==="local-storage-timeout")throw err;recoveryWarning();return null});
 const [initial,recoveryEntryData]=await Promise.all([loadInitialState(userDocRef,yearsColRef),recoveryTask]);
 if(userDocRef!==initialRef)return;
 syncInfo.checking=false;syncInfo.awaiting=!initial.serverChecked;
 if(initial.serverChecked)syncInfo.checkedAt=Date.now();
 else if(navigator.onLine!==false&&!initial.deferredServer)syncInfo.readError="initial-server-unavailable";
 renderSyncStatus();
 const recovery=recoveryEntryData?.pending||null;
 if(!initial.serverChecked&&!initial.snap?.exists()&&!recovery)throw initial.error||new Error("No se han podido cargar tus datos. Conecta a Internet y vuelve a intentarlo.");
 let needsMigration=false;
 if(initial.snap&&initial.snap.exists()){
   const mainData=initial.snap.data(),yearDocs=yearDocsMap(initial.years);
   const r=assembleState(mainData,yearDocs);
   state=r.state;needsMigration=r.needsMigration;
   rememberWritten(mainData,yearDocs);
 }else{
   const legacy=readLegacyLocalState();
   if(initial.serverChecked&&legacy&&await uiConfirm("Hay datos de la versión anterior guardados en este navegador. ¿Quieres subirlos a tu cuenta?",{title:"Datos antiguos",confirmText:"Sí, subirlos"}))state=legacy;
   else state=defaultState();
   if(initial.serverChecked&&!recovery)saveState(); // cuenta nueva: crea el documento
 }
 legacyWrites=!!initial.yearsDenied;
 if(legacyWrites)console.warn("Las reglas de Firestore no permiten los documentos de año: se guarda en el formato antiguo. Publica firestore.rules en la consola de Firebase.");
 else if(needsMigration&&initial.serverChecked&&!recovery){
   // Formato antiguo: se pasan los movimientos a años y se quitan del principal en la misma transacción.
   saveState();
   console.info(`Movimientos migrados a documentos por año: ${state.movements.length}`);
 }
 if(recovery){
   clearTimeout(remoteSaveTimer);remoteSaveTimer=null;
   const restore=await uiConfirm("Este dispositivo conserva cambios cuyo guardado no se confirmó. ¿Quieres recuperarlos? Se comprobarán con la nube antes de guardarlos.",{title:"Cambios pendientes",confirmText:"Recuperar",cancelText:"Usar datos de la nube"});
   if(restore){state=normalizeState(recovery.state);written={main:recovery.base.main,years:new Map(recovery.base.years)};legacyWrites=!!recovery.legacyWrites;saveState({notify:true})}
   else if(!initial.serverChecked&&!initial.snap?.exists())throw new Error("No hay una copia de la nube disponible. Recupera los cambios pendientes o vuelve a intentarlo con conexión.");
   else try{await recoveryEntry(user.uid,entry=>{
     entry.confirmed=[{at:recovery.at,state:recovery.state,pending:true},...(entry.confirmed||[])].slice(0,3);
     if(entry.pending?.id===recovery.id)entry.pending=null;
   })}catch{recoveryWarning()}
   // La edición descartada de la vista queda disponible entre las copias exportables.
 }
 subscribeRemoteState();
 setAuthStatus("");
 showAuthScreen(false);
 updateYearOptions();renderAll();
 // Enlaces directos: ?page=… (avisos push) y ?action=add (acceso directo «Añadir movimiento» del icono instalado).
 const deepParams=new URLSearchParams(location.search),deepPage=deepParams.get("page"),deepAction=deepParams.get("action");
 if(deepPage&&document.getElementById("page-"+deepPage))showPage(deepPage,"instant");
 else showPage(deepAction==="add"?"movements":"dashboard","instant");
 if(deepPage||deepAction)history.replaceState(null,"",location.pathname);
 if(deepAction==="add")openQuickSheet(null);
 appReady=true;
 if(initial.serverChecked)finishStartupUpdates();
 else refreshFirebaseState();
 renderSyncStatus();
 refreshPushUI();
}
function stopApp(){
 appReady=false;
 syncInfo.checkedAt=null;syncInfo.awaiting=true;syncInfo.checking=false;syncInfo.readError="";syncRefreshPromise=null;refreshAfterSave=false;startupUpdatesPending=false;startupUpdatesRunning=false;startupUpdatesToken=null;
 document.querySelectorAll(".sync-control").forEach(control=>{control.open=false});
 if(remoteSaveTimer)flushRemoteSave();
 pendingRemoteSaves.clear();remoteSaveFailed=false;saveNotificationsEnabled=false;syncConflict=false;waitingForConnection=false;
 clearTimeout(toastTimer);el("toast").hidden=true;
 if(unsubscribeMain){unsubscribeMain();unsubscribeMain=null}
 if(unsubscribeYears){unsubscribeYears();unsubscribeYears=null}
 userDocRef=null;yearsColRef=null;currentUser=null;lastMainSnap=null;lastYearsSnap=null;written={main:null,years:new Map()};legacyWrites=false;state=defaultState();
 showAuthScreen(true);
}

// ---------- Autenticación con Google + lista de permitidos ----------
// La sesión de Firebase persiste en IndexedDB: al abrir la app se muestra "Comprobando sesión…" (sin botón) hasta que
// onAuthStateChanged la restaura. Solo se cierra sesión cuando el acceso está denegado de verdad, nunca por un fallo de red.
let authBusy=true,pendingUser=null; // true: el HTML inicial ya muestra "Comprobando sesión…"
const allowKey=uid=>"allow:"+uid;
function showAuthScreen(show){el("authScreen").hidden=!show;document.querySelector(".app").hidden=show;document.querySelector(".mobile-nav").hidden=show;el("fabAdd").hidden=show;if(show)closeQuickSheet();else syncBackTrap()}
function setAuthStatus(msg,isError=false,busy=false){
 const n=el("authStatus");authBusy=busy;
 n.closest(".auth-card").classList.toggle("is-busy",busy);
 n.innerHTML=busy?`<span class="spinner" aria-hidden="true"></span><span>${escapeHtml(msg)}</span>${pendingUser?'<span class="auth-note">Preparando tu Dashboard</span>':""}`:escapeHtml(msg||"");
 n.classList.toggle("error",!!isError);
}
// Devuelve "yes" (está en la lista), "no" (no está o Firestore lo deniega) o "unknown" (sin conexión u otro error temporal).
async function checkAllowed(email){
 try{const snap=await withReadTimeout(getDoc(doc(db,"allowlist",String(email||"").toLowerCase())),4000);return snap.exists()?"yes":"no"}
 catch(err){return err.code==="permission-denied"?"no":"unknown"}
}
// Botón oficial de Google (Google Identity Services): entrega el token de identidad directamente a la web, sin pasar por
// el dominio intermedio de Firebase (authDomain), que algunos navegadores aíslan (Safari, navegadores dentro de apps…) y
// provoca "missing initial state". Necesita googleClientId en firebase-config.js y el dominio en los orígenes autorizados
// del cliente OAuth (Google Cloud → Credenciales). Sin eso, o si la librería no carga, se usa la ventana emergente de siempre.
const GIS_CLIENT_ID=String(firebaseConfig.googleClientId||"").trim();
let gisRendered=false;
function gisAvailable(){return !!(GIS_CLIENT_ID&&window.google&&google.accounts&&google.accounts.id)}
function renderGisButton(){
 if(gisRendered||!gisAvailable())return;
 try{
   google.accounts.id.initialize({client_id:GIS_CLIENT_ID,callback:onGisCredential,ux_mode:"popup",auto_select:false,itp_support:true,use_fedcm_for_prompt:true});
   const box=el("gisButton");box.hidden=false;
   google.accounts.id.renderButton(box,{type:"standard",theme:"outline",size:"large",text:"signin_with",shape:"pill",logo_alignment:"left",locale:"es",width:Math.min(320,Math.max(200,box.clientWidth||320))});
   gisRendered=true;
 }catch(err){console.warn("No se pudo mostrar el botón de Google; se usa la ventana emergente",err);gisRendered=false}
}
async function onGisCredential(resp){
 setAuthStatus("Entrando…",false,true);
 try{await signInWithCredential(auth,GoogleAuthProvider.credential(resp&&resp.credential))}
 catch(err){console.error(err);setAuthStatus("No se pudo iniciar sesión: "+(err.code||err.message),true)}
}
// Muestra el botón oficial si está disponible; si no, el de la ventana emergente. El enlace de reserva siempre acompaña al oficial.
function showLoginButtons(show){
 el("authAccessNote").hidden=!show;
 if(!show){el("gisButton").hidden=true;el("loginGoogle").hidden=true;el("loginFallback").hidden=true;return}
 renderGisButton();
 const useGis=gisRendered;
 el("gisButton").hidden=!useGis;el("loginGoogle").hidden=useGis;el("loginFallback").hidden=!useGis;
}
// La librería carga en segundo plano: si llega después de mostrar la pantalla de acceso, se cambia al botón oficial.
window.onGoogleLibraryLoad=()=>{if(!pendingUser&&!el("authScreen").hidden&&!el("loginGoogle").hidden)showLoginButtons(true)};
async function login(){
 setAuthStatus("Abriendo la ventana de Google…",false,true);
 const provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:"select_account"});
 try{await signInWithPopup(auth,provider)}
 catch(err){
   const code=err.code||"";
   if(code==="auth/popup-blocked"||code==="auth/operation-not-supported-in-this-environment"){
     setAuthStatus("El navegador ha bloqueado la ventana de Google. Permite las ventanas emergentes para esta web y vuelve a pulsar «Entrar con Google».",true);
   }else if(code==="auth/popup-closed-by-user"||code==="auth/cancelled-popup-request"){
     setAuthStatus("");
   }else if(code==="auth/unauthorized-domain"){
     setAuthStatus("Este dominio no está autorizado en Firebase. Añádelo en Authentication → Settings → Dominios autorizados.",true);
   }else{
     setAuthStatus("No se pudo iniciar sesión: "+(code||err.message),true);
   }
 }
}
async function logout(){if(!(await uiConfirm("Tendrás que volver a entrar con Google la próxima vez.",{title:"¿Cerrar sesión?",confirmText:"Cerrar sesión"})))return;stopApp();await signOut(auth)}
async function enterApp(user){
 showLoginButtons(false);el("authRetry").hidden=true;
 setAuthStatus("Comprobando acceso…",false,true);
 const verdict=await checkAllowed(user.email);
 if(verdict==="no"){
   try{localStorage.removeItem(allowKey(user.uid))}catch{}
   setAuthStatus(`La cuenta ${user.email} no está autorizada. Pide que la añadan a la lista de permitidos.`,true);
   await signOut(auth);return;
 }
 let cached=false;try{cached=localStorage.getItem(allowKey(user.uid))==="1"}catch{}
 if(verdict==="unknown"&&!cached){
   setAuthStatus("No se pudo comprobar el acceso. Revisa la conexión y vuelve a intentarlo.",true);
   el("authRetry").hidden=false;return;
 }
 if(verdict==="yes"){try{localStorage.setItem(allowKey(user.uid),"1")}catch{}}
 try{await startApp(user)}
 catch(err){
   console.error(err);
   if(err.code==="permission-denied"){
     setAuthStatus("Firestore ha denegado el acceso. Revisa las reglas (firestore.rules) y la lista de permitidos.",true);
     await signOut(auth);return;
   }
   setAuthStatus("Error cargando los datos: "+(["deadline-exceeded","local-storage-timeout"].includes(err.code)?err.message:(err.code||err.message)),true);
   el("authRetry").hidden=false;
 }
}
onAuthStateChanged(auth,user=>{
 pendingUser=user;
 if(!user){
   showLoginButtons(true);el("authRetry").hidden=true;
   if(authBusy)setAuthStatus(""); // deja visibles los mensajes de error; quita solo el "Comprobando…"
   stopApp();return;
 }
 enterApp(user);
});
function nowISO(){return new Date().toISOString()}
function markDataUpdate(kind){
 state.meta=state.meta||{};
 const now=nowISO();state.meta.lastDataUpdateAt=now;
 if(kind==="movement")state.meta.lastMovementUpdateAt=now;
 if(kind==="portfolio")state.meta.lastPortfolioUpdateAt=now;
 if(kind==="movement+portfolio"){state.meta.lastMovementUpdateAt=now;state.meta.lastPortfolioUpdateAt=now}
}
function ensureInitialPortfolioUpdateReference(){
 state.meta=state.meta||{};
 if(state.assets.length&&!state.meta.lastPortfolioUpdateAt){
   const now=nowISO();
   state.meta.lastPortfolioUpdateAt=now;
   if(!state.meta.lastDataUpdateAt)state.meta.lastDataUpdateAt=now;
   saveState();
 }
}
function formatDateTime(value){
 if(!value)return"—";
 if(/^\d{4}-\d{2}-\d{2}$/.test(value))return formatDate(value);
 const d=new Date(value);if(!Number.isFinite(d.getTime()))return String(value);
 return new Intl.DateTimeFormat("es-ES",{timeZone:"Europe/Madrid",day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"}).format(d);
}
function latestMovementReference(){
 return state.meta?.lastMovementUpdateAt||null;
}
function latestPortfolioReference(){
 return state.meta?.lastPortfolioUpdateAt||null;
}
// Etiquetas del eje de importes de los gráficos: con los decimales que hagan falta para que dos marcas seguidas nunca se
// lean igual (con un paso de 50 € en torno a 6.300 € salía "6.3k" en todas). Por debajo de 10.000 €, el importe entero.
function axisMoney(v,i,ticks){
 const step=ticks?.length>1?Math.abs(ticks[1].value-ticks[0].value):0,maxAbs=Math.max(...(ticks||[{value:v}]).map(t=>Math.abs(t.value)));
 const unit=maxAbs>=1e6?1e6:maxAbs>=1e4?1e3:1,x=step/unit;let dec=0;
 while(step&&dec<3&&Math.abs(Math.round(x*10**dec)-x*10**dec)>1e-6)dec++;if(Math.abs(v)<1e-9)return "0";
 return esNumberFormat({minimumFractionDigits:dec,maximumFractionDigits:dec}).format(v/unit)+(unit===1e6?"M":unit===1e3?"K":" €");
}
// ---------- Iconos de categoría ----------
// Cada categoría puede guardar su icono en c.icon; si no lo tiene, se deduce del nombre (y, en último caso, del tipo).
const CAT_ICONS=[["c-briefcase","Nómina"],["c-coins","Dinero"],["c-percent","Intereses"],["c-bizum","Bizum"],["c-smartphone","Móvil"],["c-send","Envío"],["c-users","Compartido"],["c-wallet","Cartera"],["i-house","Vivienda"],["c-sofa","Hogar"],["c-zap","Luz"],["c-droplet","Agua"],["c-flame","Gas"],["c-wifi","Internet"],["c-phone","Teléfono"],["c-cart","Supermercado"],["c-utensils","Restaurantes"],["c-coffee","Café"],["c-ticket","Ocio"],["c-tv","Suscripciones"],["c-music","Música"],["c-cloud","Nube"],["c-sparkles","IA"],["c-openai","ChatGPT"],["c-spotify","Spotify"],["c-card","Pago a plazos"],["c-klarna","Klarna"],["c-package","Compras online"],["c-shirt","Ropa"],["c-scissors","Cuidado personal"],["c-heart","Salud"],["c-pill","Farmacia"],["c-stethoscope","Médico"],["c-leaf","Bienestar"],["c-dumbbell","Deporte"],["c-ball","Fútbol"],["c-book","Formación"],["c-gift","Regalos"],["c-dice","Loterías"],["c-plane","Viajes"],["c-bus","Transporte"],["c-car","Coche"],["c-fuel","Gasolina"],["c-parking","Garaje"],["c-shield","Seguros"],["c-landmark","Impuestos"],["c-paw","Mascotas"],["c-baby","Hijos"],["c-chart","Fondos"],["c-invest","Indexados"],["i-trend","Tendencia"],["c-globe","Mundo"],["c-receipt","Bonos"],["c-piggy","Ahorro"],["c-bitcoin","Bitcoin"],["c-gem","Oro"],
 ["b-amazon","Amazon"],["b-netflix","Netflix"],["b-hbomax","HBO Max"],["b-disney","Disney+"],["b-youtube","YouTube"],["b-twitch","Twitch"],["b-steam","Steam"],["b-playstation","PlayStation"],["b-xbox","Xbox"],["b-applemusic","Apple Music"],["b-tidal","Tidal"],["b-deezer","Deezer"],["b-icloud","iCloud"],["b-googleone","Google One"],["b-dropbox","Dropbox"],["b-onedrive","OneDrive"],["b-claude","Claude"],["b-headspace","Headspace"],["b-medito","Medito"],["b-paypal","PayPal"],["b-revolut","Revolut"],["b-traderepublic","Trade Republic"],["b-myinvestor","MyInvestor"],["b-sabadell","Sabadell"],["b-santander","Santander"],["b-bbva","BBVA"],["b-renault","Renault"],["b-bitcoin","Bitcoin (logo)"],["b-uber","Uber"],["b-glovo","Glovo"],["b-justeat","Just Eat"],["b-vinted","Vinted"],["b-zara","Zara"],["b-decathlon","Decathlon"],["b-ikea","IKEA"],["b-lidl","Lidl"],["b-carrefour","Carrefour"],["b-movistar","Movistar"],["b-vodafone","Vodafone"],["b-orange","Orange"],["b-shell","Shell"],["b-ryanair","Ryanair"],["b-iberia","Iberia"],["b-renfe","Renfe"],["b-airbnb","Airbnb"]];
const CAT_ICON_RULES=[
 // Marcas con logo propio: van primero para ganar a las reglas genéricas (p. ej. «Revolut» antes que «ahorro»).
 [/amazon/,"b-amazon"],[/netflix/,"b-netflix"],[/\bhbo|\bmax\b/,"b-hbomax"],[/disney/,"b-disney"],[/youtube/,"b-youtube"],[/twitch/,"b-twitch"],
 [/\bsteam\b/,"b-steam"],[/playstation|\bps ?plus\b/,"b-playstation"],[/xbox/,"b-xbox"],[/apple music/,"b-applemusic"],[/\btidal\b/,"b-tidal"],[/deezer/,"b-deezer"],
 [/icloud/,"b-icloud"],[/google one/,"b-googleone"],[/dropbox/,"b-dropbox"],[/onedrive/,"b-onedrive"],[/claude|anthropic/,"b-claude"],[/headspace/,"b-headspace"],
 [/medito/,"b-medito"],[/paypal/,"b-paypal"],[/revolut/,"b-revolut"],[/trade ?republic/,"b-traderepublic"],[/my ?investor/,"b-myinvestor"],[/sabadell/,"b-sabadell"],
 [/santander/,"b-santander"],[/\bbbva\b/,"b-bbva"],[/renault/,"b-renault"],[/bitcoin|\bbtc\b/,"b-bitcoin"],[/\buber\b/,"b-uber"],[/glovo/,"b-glovo"],
 [/just ?eat/,"b-justeat"],[/vinted/,"b-vinted"],[/\bzara\b/,"b-zara"],[/decathlon/,"b-decathlon"],[/ikea/,"b-ikea"],[/\blidl\b/,"b-lidl"],
 [/carrefour/,"b-carrefour"],[/movistar/,"b-movistar"],[/vodafone/,"b-vodafone"],[/\borange\b/,"b-orange"],[/\bshell\b/,"b-shell"],[/ryanair/,"b-ryanair"],
 [/iberia/,"b-iberia"],[/renfe/,"b-renfe"],[/airbnb/,"b-airbnb"],
 [/nomina|salario|sueldo|paga extra/,"c-briefcase"],[/interes|dividend|cupon/,"c-percent"],[/bizum/,"c-bizum"],[/compartid/,"c-users"],
 [/gasolin|combustib|carburant|diesel/,"c-fuel"],[/garaje|parking|aparcamiento/,"c-parking"],[/coche|vehiculo|taller|itv/,"c-car"],[/transporte|metro|autobus|\bbus\b|\btren\b|taxi|cabify|\buber\b/,"c-bus"],
 [/agua/,"c-droplet"],[/\bgas\b|butano/,"c-flame"],[/farmacia/,"c-pill"],[/futbol|futbito|futsal/,"c-ball"],
 [/icloud|nube|dropbox|google one|onedrive/,"c-cloud"],[/chatgpt|openai/,"c-openai"],[/claude|\bia\b/,"c-sparkles"],[/klarna/,"c-klarna"],[/aplazame|plazos/,"c-card"],
 [/medic|doctor|consulta/,"c-stethoscope"],[/meditac|headspace|\bcalm\b|bienestar/,"c-leaf"],[/spotify/,"c-spotify"],[/musica|apple music|tidal|deezer/,"c-music"],
 [/super|mercadona|aliment|compra semanal/,"c-cart"],[/restaurant|\bbar(es)?\b|comida fuera|cena/,"c-utensils"],[/cafe/,"c-coffee"],
 [/ocio|cine|concierto|entreten|fiesta/,"c-ticket"],[/suscrip|netflix|streaming|hbo|disney/,"c-tv"],[/online|amazon|aliexpress/,"c-package"],
 [/seguro/,"c-shield"],[/telefon|movil/,"c-phone"],[/internet|fibra/,"c-wifi"],[/\bluz\b|electric|suministro/,"c-zap"],
 [/regalo/,"c-gift"],[/formacion|curso|educa|libro|colegio/,"c-book"],[/salud|dentista|optica/,"c-heart"],[/pelu|cuidado personal|belleza|estetica/,"c-scissors"],
 [/ropa|calzado|zapat/,"c-shirt"],[/impuesto|tasa|hacienda|\bibi\b|multa/,"c-landmark"],[/hogar|mueble|decoracion|bricolaje/,"c-sofa"],[/vivienda|alquiler|hipoteca|comunidad/,"i-house"],
 [/loter|apuesta|quiniela/,"c-dice"],[/viaje|vacacion|hotel|vuelo/,"c-plane"],[/deporte|gimnasio|\bgym\b|padel/,"c-dumbbell"],[/mascota|perro|gato|veterin/,"c-paw"],[/hijo|bebe|guarderia/,"c-baby"],
 [/bitcoin|cripto|\bbtc\b|ethereum/,"c-bitcoin"],[/\boro\b|\bplata\b/,"c-gem"],[/\bbonos?\b|renta fija/,"c-receipt"],[/world|global|msci|emerg|s&p|nasdaq|indice|index/,"c-invest"],
 [/fondo|\betf\b|accion|bolsa|myinvestor|indexa/,"c-chart"],[/ahorro|deposito|cuenta|banco|bank|republic|revolut|sabadell|santander|pibank|\bbbva\b|\bing\b/,"c-piggy"]
];
const CAT_ICON_DEFAULT={Ingreso:"c-coins",Gasto:"c-wallet","Inversión":"c-invest"};
function guessCategoryIcon(c){const n=normText(c?.name);const r=CAT_ICON_RULES.find(([re])=>re.test(n));return r?r[1]:(CAT_ICON_DEFAULT[c?.type]||"c-wallet")}
// Iconos externos (Iconify): al elegirlos se guarda el dibujo en la categoría (c.icon="set:nombre", c.iconSvg) para que se vean sin conexión.
const ICONIFY_API="https://api.iconify.design",ICONIFY_SETS="simple-icons,arcticons,lucide,tabler,mdi",EXT_ICON_RE=/^[a-z0-9-]+:[a-z0-9-]+$/;
function validIconSvg(v){return !!v&&typeof v.body==="string"&&v.body.length<8000&&!/<script|<foreign|\son\w+\s*=|href|url\(/i.test(v.body)}
// El grosor de trazo se escala al tamaño de la rejilla (arcticons dibuja en 48×48 y hereda el trazo).
function extIconInner(v){return `<g fill="currentColor" stroke="none" stroke-width="${Math.round(175*(+v.w||24)/24)/100}">${v.body}</g>`}
function ensureIconSymbol(name,v){
 const id="x-"+name.replace(":","-");if(document.getElementById(id))return id;
 const doc=new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg"><symbol id="${id}" viewBox="0 0 ${+v.w||24} ${+v.h||24}">${extIconInner(v)}</symbol></svg>`,"image/svg+xml");
 const sym=doc.querySelector("symbol");if(!sym||doc.querySelector("parsererror"))return null;
 el("iconSprite").append(document.importNode(sym,true));return id;
}
// Icono elegido a mano (de la app o de Iconify) para una categoría o un activo; null si no tiene o no es válido.
function chosenIcon(o){
 if(EXT_ICON_RE.test(o?.icon||"")&&validIconSvg(o.iconSvg))return ensureIconSymbol(o.icon,o.iconSvg);
 return o?.icon&&CAT_ICONS.some(([id])=>id===o.icon)?o.icon:null;
}
function categoryIcon(c){return chosenIcon(c)||guessCategoryIcon(c)}
function catIconSvg(c,cls="ico sm"){return `<svg class="${cls}" aria-hidden="true"><use href="#${c?categoryIcon(c):"c-wallet"}"/></svg>`}
function catLabel(c){return `<span class="cat-cell">${catIconSvg(c)}${escapeHtml(c?.name||"Sin categoría")}</span>`}
// Icono de un activo: el elegido a mano; si no, el de la categoría de sus aportaciones (la más usada en los movimientos
// enlazados a él); si no tiene, el de la categoría de inversión que mejor encaja con su nombre; luego el que deduce su
// propio nombre y, en último caso, el de su tipo.
const ASSET_TYPE_ICONS={Cuenta:"c-piggy","Cuenta corriente":"c-wallet","Depósito":"c-landmark",SIALP:"c-shield",Fondo:"c-invest",Cripto:"c-bitcoin",Oro:"c-gem",Efectivo:"c-coins",Otro:"c-wallet",Deuda:"c-card"};
function assetIconId(a){
 const own=chosenIcon(a);if(own)return own;
 const uses=new Map();if(a?.id)state.movements.forEach(m=>{if(m.assetId===a.id&&m.type==="Inversión")uses.set(m.categoryId,(uses.get(m.categoryId)||0)+1)});
 const linked=[...uses].sort((x,y)=>y[1]-x[1]).map(([id])=>getCat(id)).find(Boolean);if(linked)return categoryIcon(linked);
 let best=null,score=0;
 state.categories.forEach(c=>{if(c.type!=="Inversión")return;const sc=assetMatchScore(a,normText(c.name));if(sc>score){best=c;score=sc}});
 if(best)return categoryIcon(best);
 const n=normText(a?.name),r=CAT_ICON_RULES.find(([re])=>re.test(n));
 return r?r[1]:ASSET_TYPE_ICONS[a?.type]||"c-wallet";
}
function assetIconSvg(a,cls="ico sm"){return `<svg class="${cls}" aria-hidden="true"><use href="#${assetIconId(a)}"/></svg>`}
function applyIconChoice(c,choice){
 delete c.icon;delete c.iconSvg;
 if(choice&&choice!=="auto"){c.icon=choice.icon;if(choice.iconSvg)c.iconSvg=choice.iconSvg}
}
// Selector con buscador: filtra los iconos de la app (por nombre y por las palabras de las reglas automáticas) y busca más en Iconify.
// Devuelve {icon,iconSvg?}, "auto" o null si se cancela.
// El scroll va en el propio contenedor de SweetAlert (icon-pick-html): en móvil bloquea el arrastre dentro de scrolls anidados.
async function pickIcon(title,cur,canAuto){
 const S=swalBase();if(!S)return null;
 const html=`<input id="icoQ" type="search" placeholder="Buscar: pizza, gym, amazon, trade republic…" autocomplete="off" aria-label="Buscar icono" style="width:100%">
  <div class="icon-scroll"><div class="icon-sec">Iconos de la app</div><div class="icon-grid" id="icoLocal"></div>
  <div class="icon-sec" id="icoMoreHead" hidden>Más iconos</div><div class="icon-grid" id="icoMore"></div><p class="icon-note" id="icoNote">Escribe para buscar entre miles de iconos (mejor en inglés: dog, music, baby…).</p></div>`;
 let picked=null,found={},timer=null,seq=0;
 const opt=(attr,val,label,inner,active)=>`<button type="button" class="icon-opt${active?" active":""}" ${attr}="${escapeHtml(val)}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${inner}</button>`;
 // En táctil no se enfoca el buscador al abrir: sacaría el teclado y, con iOS, un zoom que se queda al cerrar (scroll lateral).
 // returnFocus:false: el botón que abrió el selector se vuelve a pintar al guardar y devolverle el foco movía la página.
 const r=await S.fire({title,html,customClass:{htmlContainer:"icon-pick-html"},focusCancel:isTouch(),returnFocus:false,showConfirmButton:false,showCancelButton:true,cancelButtonText:"Cancelar",showDenyButton:canAuto,denyButtonText:"Automático",denyButtonColor:tok("--muted"),
  didOpen:p=>{
   const q=p.querySelector("#icoQ"),local=p.querySelector("#icoLocal"),more=p.querySelector("#icoMore"),head=p.querySelector("#icoMoreHead"),note=p.querySelector("#icoNote");
   const renderLocal=t=>{
    const list=CAT_ICONS.filter(([ic,label])=>!t||normText(label).includes(t)||CAT_ICON_RULES.some(([re,id])=>id===ic&&re.test(t)));
    local.innerHTML=list.length?list.map(([ic,label])=>opt("data-ic",ic,label,`<svg class="ico" aria-hidden="true"><use href="#${ic}"/></svg>`,ic===cur)).join(""):`<p class="icon-note" style="grid-column:1/-1;margin:0">Ninguno coincide.</p>`;
   };
   const searchMore=async t=>{
    const my=++seq;more.innerHTML="";head.hidden=true;
    if(t.length<2){note.textContent="Escribe para buscar entre miles de iconos (mejor en inglés: dog, music, baby…).";return}
    note.textContent="Buscando…";
    try{
     const res=await fetch(`${ICONIFY_API}/search?query=${encodeURIComponent(t)}&limit=48&prefixes=${ICONIFY_SETS}`).then(x=>x.json());
     const bySet={};(res.icons||[]).filter(n=>EXT_ICON_RE.test(n)).forEach(n=>{const [s,i]=n.split(":");(bySet[s]=bySet[s]||[]).push(i)});
     const packs=await Promise.all(Object.entries(bySet).map(([s,ids])=>fetch(`${ICONIFY_API}/${s}.json?icons=${ids.join(",")}`).then(x=>x.json()).then(d=>[s,d])));
     if(my!==seq)return;
     found={};
     for(const [s,d] of packs)for(const [i,ic] of Object.entries(d.icons||{})){const v={body:ic.body,w:ic.width||d.width||24,h:ic.height||d.height||24};if(validIconSvg(v))found[`${s}:${i}`]=v}
     const names=(res.icons||[]).filter(n=>found[n]);
     head.hidden=!names.length;
     more.innerHTML=names.map(n=>opt("data-ext",n,n.split(":")[1].replace(/-/g," "),`<svg class="ico" viewBox="0 0 ${+found[n].w} ${+found[n].h}" aria-hidden="true">${extIconInner(found[n])}</svg>`,"x-"+n.replace(":","-")===cur)).join("");
     note.textContent=names.length?"Logos de marcas (Simple Icons, Arcticons) e iconos de Lucide, Tabler y Material Design.":"No hay más iconos para esa búsqueda. Prueba en inglés.";
    }catch{if(my===seq)note.textContent="No se pudo buscar: revisa la conexión."}
   };
   renderLocal("");
   q.oninput=()=>{const t=normText(q.value.trim());renderLocal(t);clearTimeout(timer);timer=setTimeout(()=>searchMore(t),350)};
   p.querySelector(".icon-scroll").onclick=e=>{
    const b=e.target.closest("[data-ic],[data-ext]");if(!b)return;
    picked=b.dataset.ic?{icon:b.dataset.ic}:{icon:b.dataset.ext,iconSvg:found[b.dataset.ext]};Swal.close();
   };
  },willClose:()=>{clearTimeout(timer);seq++}});
 return r.isDenied?"auto":picked;
}
async function chooseCategoryIcon(id){
 const c=getCat(id);if(!c)return;
 const choice=await pickIcon(`Icono de «${escapeHtml(c.name)}»`,categoryIcon(c),!!c.icon);if(!choice)return;
 applyIconChoice(c,choice);saveState();renderAll();
}
async function chooseAssetIcon(id){
 const a=state.assets.find(x=>x.id===id);if(!a)return;
 const choice=await pickIcon(`Icono de «${escapeHtml(a.name)}»`,assetIconId(a),!!a.icon);if(!choice)return;
 applyIconChoice(a,choice);markDataUpdate("portfolio");saveState();renderAll();
}
// Icono elegido para la categoría que se está creando (null = automático según el nombre).
let newCatIcon=null;
function renderNewCatIcon(){el("cIconBtn").innerHTML=catIconSvg({name:el("cName").value,type:el("cType").value,...(newCatIcon||{})},"ico")}
async function chooseNewCatIcon(){
 const draft={name:el("cName").value,type:el("cType").value,...(newCatIcon||{})};
 const choice=await pickIcon("Icono de la nueva categoría",categoryIcon(draft),!!newCatIcon);if(!choice)return;
 newCatIcon=choice==="auto"?null:choice;renderNewCatIcon();
}
// Icono elegido para el activo que se está creando (null = automático: categoría, nombre o tipo).
let newAssetIcon=null;
function renderNewAssetIcon(){el("aIconBtn").innerHTML=assetIconSvg({name:el("aName").value,type:el("aType").value,...(newAssetIcon||{})},"ico")}
async function chooseNewAssetIcon(){
 const draft={name:el("aName").value,type:el("aType").value,...(newAssetIcon||{})};
 const choice=await pickIcon("Icono del nuevo activo",assetIconId(draft),!!newAssetIcon);if(!choice)return;
 newAssetIcon=choice==="auto"?null:choice;renderNewAssetIcon();
}
function portfolioTotals(){
 const all=state.assets.filter(a=>!isDebt(a)),inv=all.filter(isInvestmentAsset);
 const sum=(xs,k)=>xs.reduce((s,x)=>s+Number(x[k]||0),0);
 const gross=sum(all,"value"),debts=sum(state.assets.filter(isDebt),"value"),invValue=sum(inv,"value"),invested=sum(inv,"invested");
 return{nw:gross-debts,gross,debts,invValue,invested,gain:invValue-invested,liquidity:gross-invValue};
}
function assetDisplayUnits(v,digits=6){return Number(v||0).toLocaleString("es-ES",{maximumFractionDigits:digits})}
// Unidad en que se compra cada activo con cotización: participaciones en los fondos, BTC en Bitcoin y títulos en el resto (oro, ETF…).
function assetUnitLabel(a,long=false){if(assetMarketConfig(a)?.feedKey==="BTC")return "BTC";return String(a?.type||"")==="Fondo"?(long?"participaciones":"part."):"títulos"}
// Último precio conocido de un activo con cotización: el sincronizado desde prices.json o, si aún no hay,
// el último valor de su histórico. Sirve para estimar las participaciones de una aportación (importe ÷ precio).
function latestAssetPrice(a){
 const p=Number(a?.unitPrice);if(p>0)return p;
 const h=priceHistories[a?.id]||{},dates=Object.keys(h).sort(),last=dates[dates.length-1],v=last?Number(h[last]):0;
 return v>0?v:null;
}
// Unidades compradas en un movimiento de inversión, p. ej. "0,4512 part.", "3 títulos" o "≈ 0,002784 BTC" si aún son estimadas.
// Si el movimiento no guardó participaciones (apuntes antiguos o aportaciones sin activo enlazado) se muestran las aproximadas:
// importe ÷ última cotización de prices.json. estimated=true indica que llevan "≈".
function movementUnitsInfo(m){
 if(m?.type!=="Inversión")return null;
 let a=null,units=0,estimated=false;
 if(m.assetId){a=state.assets.find(x=>x.id===m.assetId)||null;units=Number(m.units)||0;estimated=!!m.unitsEstimated}
 else{a=movementAsset(m);estimated=true} // sin activo enlazado: se deduce por la categoría o el concepto
 if(!a||!assetMarketConfig(a))return null;
 if(!(units>0)){const est=estimateUnits(Number(m.amount),a);if(est==null)return null;units=est;estimated=true}
 return{text:`${estimated?"≈ ":""}${assetDisplayUnits(units,assetUnitLabel(a)==="BTC"?8:6)} ${assetUnitLabel(a)}`,estimated};
}
function movementAsset(m){
 if(m?.assetId){const linked=state.assets.find(a=>a.id===m.assetId);if(linked)return linked}
 if(m?.type!=="Inversión")return null;
 return bestAssetForText((getCat(m.categoryId)?.name||"")+" "+String(m.description||""));
}
function assetInvestmentMovements(asset){
 return state.movements.filter(m=>m.type==="Inversión"&&movementAsset(m)?.id===asset.id&&Number(m.amount)>0&&Number.isFinite(dateToMs(m.date))).sort((a,b)=>a.date.localeCompare(b.date));
}
function assetAnnualizedReturn(asset){
 const movs=assetInvestmentMovements(asset);if(!movs.length||Number(asset.value)<=0)return null;
 // En cuentas y otros activos sin participaciones, el XIRR solo es fiable si las aportaciones registradas cuadran con el
 // capital aportado; si parte del saldo viene de antes del histórico (sin apuntes), la fórmula daría una rentabilidad falsa.
 if(!(Number(asset.units)>0)){
   const contributed=movs.reduce((s,m)=>s+Number(m.amount||0),0);
   if(Math.abs(contributed-Number(asset.invested||0))>1)return null;
 }
 const asOf=asset.updatedAt&&Number.isFinite(dateToMs(asset.updatedAt))?asset.updatedAt:todayISO();
 const flows=movs.map(m=>({date:m.date,amount:-Math.abs(Number(m.amount))}));
 flows.push({date:asOf,amount:Number(asset.value)});
 return xirr(flows);
}
// Rentabilidad total acumulada (como la muestra MyInvestor): (valor − aportado) ÷ aportado. No se anualiza.
function assetTotalReturn(asset){const inv=Number(asset?.invested||0);return inv>0?(Number(asset.value||0)-inv)/inv:null}
// Días desde la primera aportación hasta la última cotización; el anualizado solo tiene sentido pasado un año.
function assetHoldingDays(asset){const first=assetInvestmentMovements(asset)[0]?.date;if(!first)return 0;const end=asset.updatedAt&&Number.isFinite(dateToMs(asset.updatedAt))?asset.updatedAt:todayISO();return (dateToMs(end)-dateToMs(first))/86400000}
function portfolioDistributionData(){
 const rows=state.assets.filter(a=>!isDebt(a)).map(a=>({id:a.id,name:a.name||"Activo",value:Math.max(0,Number(a.value||0))})).filter(a=>a.value>0).sort((a,b)=>b.value-a.value);
 const total=rows.reduce((s,a)=>s+a.value,0);if(!total)return[];
 const tenths=rows.map(a=>Math.round(a.value/total*1000));const diff=1000-tenths.reduce((s,x)=>s+x,0);if(tenths.length)tenths[0]+=diff;
 return rows.map((a,i)=>({...a,pct:tenths[i]/10,total}));
}
function investmentAssetForCategory(categoryId,compatible){
 const match=bestAssetForText(getCat(categoryId)?.name||"",compatible);
 if(match)return match;
 const linkedIds=new Set(state.movements.filter(m=>m.type==="Inversión"&&m.categoryId===categoryId&&m.assetId).map(m=>m.assetId));
 const linked=compatible.filter(a=>linkedIds.has(a.id));
 return linked.length===1?linked[0]:null;
}
function investmentCategoryUsesUnits(type,categoryId,compatible=state.assets.filter(isInvestmentAsset)){
 if(type!=="Inversión"||!categoryId)return false;
 if(investmentAssetForCategory(categoryId,compatible))return true;
 // Las categorías de fondos, ETF, cripto y oro pueden requerir un activo aunque no haya una coincidencia clara.
 return /fondo|etf|indexad|bitcoin|btc|\boro\b|gold|accion|msci|world|emerging|bond|bono/.test(normText(getCat(categoryId)?.name));
}
function renderInvestmentAssetSelect(id,categoryId,compatible,reset){
 const select=el(id),previous=select.value;
 const placeholder=compatible.length?"Selecciona un activo":"Añade primero un activo con cotización en Patrimonio";
 select.innerHTML=`<option value="">${placeholder}</option>`+compatible.map(a=>`<option value="${a.id}">${escapeHtml(a.name)}</option>`).join("");
 select.value=!reset&&compatible.some(a=>a.id===previous)?previous:(investmentAssetForCategory(categoryId,compatible)?.id||"");
}
// Pista bajo la casilla de participaciones: la estimación con la última cotización, o el aviso de que no hay cotización.
function updateUnitsHint(amountEl,assetEl,unitsEl,hintEl){
 const h=el(hintEl);if(!h)return;
 const a=state.assets.find(x=>x.id===el(assetEl).value),amount=parseAmount(el(amountEl).value),typed=parseAmount(el(unitsEl).value);
 if(typed>0){h.textContent="Se guardan las participaciones indicadas.";return}
 const est=estimateUnits(amount,a);
 h.textContent=!a?"":est==null?(Number(a.unitPrice)>0?"Escribe el importe para ver la estimación.":"El activo aún no tiene cotización: indica las participaciones.")
  :`Vacío = se estiman ≈ ${assetDisplayUnits(est)} part. (${euro.format(amount)} ÷ ${euro.format(a.unitPrice)}); se ajustan solas al llegar la cotización del día.`;
}
function applyInvestmentMovementToAsset(m,sign){
 if(m?.type!=="Inversión"||!m.assetId)return;const a=state.assets.find(x=>x.id===m.assetId);if(!a)return;
 a.invested=Math.max(0,Number(a.invested||0)+sign*Number(m.amount||0));
 if(!assetMarketConfig(a)){a.value=Number(a.value||0)+sign*Number(m.amount||0);return} // cuenta de ahorro: el dinero entra tal cual
 a.units=Math.max(0,Number(a.units||0)+sign*Number(m.units||0));
 if(Number(a.unitPrice)>0&&Number.isFinite(Number(a.units)))a.value=Number(a.units)*Number(a.unitPrice);
}
// Cuenta por defecto al dar de alta un movimiento: la marcada en Patrimonio («Usar por defecto») o, si no hay, la cuenta corriente original.
function defaultAccount(){const id=state.meta?.defaultAccountId;return (id&&movementAccounts().find(a=>a.id===id))||legacyCurrentAccount()}
function movementAccount(m){const id=movementAccountId(m);return id?state.assets.find(a=>a.id===id)||null:null}
function accountLabel(m){if(m.accountId===NO_ACCOUNT)return "Fuera del patrimonio";const a=movementAccount(m);return a?a.name:(m.accountId?"(cuenta borrada)":"")}
// Saldo de una cuenta que no es corriente (ahorro, efectivo, otro): se mueve al guardar, editar o borrar el movimiento.
// Ingreso: suma al saldo sin tocar lo aportado (intereses). Gasto o Inversión: resta del saldo y de lo aportado.
// La cuenta corriente no se toca aquí porque su saldo se calcula a partir de los movimientos (ver más abajo).
function applyMovementToAccount(m,sign){
 const id=movementAccountId(m);if(!id)return;const a=state.assets.find(x=>x.id===id);
 if(!a||isCurrentAccount(a)||isDebt(a)||assetMarketConfig(a)||a.id===m.assetId)return;
 const delta=sign*movementNet(m);
 a.value=Number(a.value||0)+delta; /* puede quedar en negativo */
 if(m.type!=="Ingreso")a.invested=Math.max(0,Number(a.invested||0)+delta);
 a.updatedAt=todayISO();
}
function applyMovementEffects(m,sign){applyInvestmentMovementToAsset(m,sign);applyMovementToAccount(m,sign)}
function accountAffectsPortfolio(accountId){const a=accountId&&accountId!==NO_ACCOUNT?state.assets.find(x=>x.id===accountId):null;return !!a&&!isCurrentAccount(a)}
function accountOptionsHtml(){return `<option value="${NO_ACCOUNT}">Ninguna (fuera del patrimonio)</option>`+movementAccounts().map(a=>`<option value="${a.id}">${escapeHtml(a.name)} (${euro.format(a.value||0)})</option>`).join("")}
// Rellena un selector de cuenta. selected: id a marcar; undefined = conservar la selección actual (o la cuenta por defecto si no hay).
function renderAccountSelect(selId,wrapId,selected){
 const sel=el(selId),wrap=el(wrapId),accs=movementAccounts();
 wrap.hidden=!accs.length;if(!accs.length){sel.innerHTML="";return}
 const want=selected!==undefined?selected:sel.value;sel.innerHTML=accountOptionsHtml();
 const fallback=defaultAccount()?.id||NO_ACCOUNT;
 sel.value=want&&[...sel.options].some(o=>o.value===want)?want:fallback;
}
function resetAccountSelect(selId){const sel=el(selId);if(sel.options.length)sel.value=defaultAccount()?.id||NO_ACCOUNT}
function updateQuickAccountHint(){
 const h=el("qsAccountHint"),sel=el("qsAccount");if(el("qsAccountWrap").hidden)return
 const a=state.assets.find(x=>x.id===sel.value),type=quickMovementType();
 h.textContent=!a?"El movimiento no toca ningún saldo del patrimonio.":isCurrentAccount(a)?`${a.name}: el saldo calculado se mueve solo con este movimiento.`:type==="Ingreso"?`${a.name}: el importe se suma al saldo (no cuenta como aportado).`:`${a.name}: el importe se resta del saldo y de lo aportado.`;
}
function setAccountReference(a,balance,date){a.refBalance=Number(balance)||0;a.refDate=date||todayISO();a.refDayNet=netOnDate(a.refDate,a.id);a.updatedAt=a.refDate;a.priceSource="Saldo real";refreshDerivedAssets()}
// Al editar un movimiento, la cuenta corriente solo debe moverse por la diferencia (importe nuevo - importe anterior).
// Como su saldo se deriva de los movimientos desde refDate, cambiar la fecha a un lado u otro de la referencia (o del día
// de refDayNet) lo contaría entero otra vez o lo descontaría; se compensa ajustando refBalance.
function currentAccountOfMovement(m){const id=movementAccountId(m),a=id?state.assets.find(x=>x.id===id):null;return a&&isCurrentAccount(a)?a:null}
function currentAccountSnapshot(movs){const snap=new Map();movs.forEach(m=>{const a=currentAccountOfMovement(m);if(a&&!snap.has(a.id))snap.set(a.id,currentAccountValue(a))});return snap}
function keepCurrentAccountsByDifference(snap,prev,next){
 const oldId=currentAccountOfMovement(prev)?.id,newId=currentAccountOfMovement(next)?.id;
 snap.forEach((before,id)=>{
   const a=state.assets.find(x=>x.id===id);if(!a)return;
   const expected=before-(id===oldId?movementNet(prev):0)+(id===newId?movementNet(next):0);
   const fix=Math.round((expected-currentAccountValue(a))*100)/100;
   if(fix)a.refBalance=Math.round((Number(a.refBalance||0)+fix)*100)/100;
   a.value=currentAccountValue(a);a.invested=a.value;
 });
}
function refreshDerivedAssets(){state.assets.forEach(a=>{if(isCurrentAccount(a)){if(a.refDate==null)setAccountReference(a,a.value,a.createdAt||todayISO());a.value=currentAccountValue(a);a.invested=a.value}})}
// Compra recurrente de un fondo con ISIN: no sabemos las participaciones exactas hasta que MyInvestor ejecuta la orden, así que
// se estiman con la última cotización (importe / precio) y se marcan como estimadas. Cuando prices.json trae el valor
// liquidativo del día de la compra (o del primer día con cotización posterior, si fue festivo), se recalculan con ese precio
// y se dan por definitivas. Siempre se pueden corregir a mano, o ajustar el total con «Ajustar participaciones».
function linkFundEstimate(m){
 if(m.type!=="Inversión")return null;
 const a=bestAssetForText((getCat(m.categoryId)?.name||"")+" "+String(m.description||""),state.assets.filter(x=>assetMarketConfig(x)));
 if(!a||!(Number(a.unitPrice)>0))return null;
 m.assetId=a.id;m.units=Math.round(Number(m.amount)/Number(a.unitPrice)*1e6)/1e6;m.unitsEstimated=true;
 return a;
}
// Histórico de cotizaciones del último prices.json ({fecha: precio} por id de activo). Solo en memoria: no se guarda en Firestore.
let priceHistories={};
// Precio con el que se ejecutó una compra: el de su fecha o el primero posterior. undefined = el histórico no llega a esa
// fecha (se usa la última cotización, como antes de haber histórico); null = aún no hay cotización de ese día.
function navForPurchase(history,date){
 const dates=Object.keys(history||{}).sort();if(!dates.length||dates[0]>date)return undefined;
 const d=dates.find(x=>x>=date);return d?{date:d,price:Number(history[d])}:null;
}
function finalizeEstimatedUnits(){
 let changed=0;
 state.movements.forEach(m=>{
   if(!m.unitsEstimated||!m.assetId)return;const a=state.assets.find(x=>x.id===m.assetId);if(!a||!(Number(a.unitPrice)>0))return;
   const nav=navForPurchase(priceHistories[a.id],m.date),price=nav?.price>0?nav.price:Number(a.unitPrice);
   const units=Math.round(Number(m.amount)/price*1e6)/1e6;
   if(units!==m.units){applyInvestmentMovementToAsset(m,-1);m.units=units;applyInvestmentMovementToAsset(m,1);changed++}
   if(nav?nav.price>0:nav===undefined&&a.updatedAt&&a.updatedAt>=m.date){delete m.unitsEstimated;changed++}
 });
 return changed;
}
// Un movimiento de Inversión cuya categoría coincide con una cuenta de ahorro (RenaultBank, Trade Republic…) queda enlazado a ella.
function linkSavingsAccount(m){
 if(m.type!=="Inversión"||m.units>0)return null;
 const a=bestAssetForText((getCat(m.categoryId)?.name||"")+" "+String(m.description||""),savingsAccounts());
 if(a)m.assetId=a.id;else delete m.assetId;
 return a;
}
// ---------- Traspasos entre cuentas (no son ingreso, gasto ni inversión) ----------
function transferableAssets(){return state.assets.filter(a=>!assetMarketConfig(a))}
function applyTransferToAsset(a,delta){
 if(isCurrentAccount(a)){a.refBalance=Number(a.refBalance||0)+delta;a.value=currentAccountValue(a);a.invested=a.value}
 else if(isDebt(a)){a.value=Math.max(0,Number(a.value||0)-delta)} // traspasar dinero a una deuda la reduce; desde una deuda, la aumenta
 else{a.value=Number(a.value||0)+delta;a.invested=Math.max(0,Number(a.invested||0)+delta)}
 a.updatedAt=todayISO();
}
function renderTransferForm(){
 const opts=transferableAssets().map(a=>`<option value="${a.id}">${escapeHtml(a.name)} (${euro.format(a.value||0)})</option>`).join("");
 ["tFrom","tTo"].forEach(id=>{const sel=el(id),cur=sel.value;sel.innerHTML=opts||`<option value="">Añade primero cuentas en Patrimonio</option>`;if(cur&&[...sel.options].some(o=>o.value===cur))sel.value=cur});
 if(el("tTo").options.length>1&&el("tTo").value===el("tFrom").value)el("tTo").selectedIndex=1;
 if(!el("tDate").value)el("tDate").value=todayISO();
 const rows=[...(state.transfers||[])].sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt.localeCompare(a.createdAt)).slice(0,8);
 const name=id=>state.assets.find(a=>a.id===id)?.name||"(cuenta borrada)";
 el("transferList").innerHTML=rows.length?`<h3>Últimos traspasos</h3>`+rows.map(t=>`<div class="chip" style="width:100%;justify-content:space-between;margin-bottom:6px"><span>${formatDate(t.date)} · ${escapeHtml(name(t.fromId))} → ${escapeHtml(name(t.toId))}</span><b>${euro.format(t.amount)}</b></div>`).join(""):"";
}
async function doTransfer(){
 const fromId=el("tFrom").value,toId=el("tTo").value,amount=Number(el("tAmount").value),date=el("tDate").value||todayISO();
 const from=state.assets.find(a=>a.id===fromId),to=state.assets.find(a=>a.id===toId);
 if(!from||!to)return uiError("Elige la cuenta de origen y la de destino.");
 if(from.id===to.id)return uiError("Origen y destino no pueden ser la misma cuenta.");
 if(!Number.isFinite(amount)||amount<=0)return uiError("Indica un importe válido.");
 if(!(await uiConfirm(`${euro.format(amount)} de ${from.name} a ${to.name}. No cuenta como ingreso, gasto ni inversión.`,{title:"¿Registrar traspaso?",confirmText:"Traspasar"})))return;
 applyTransferToAsset(from,-amount);applyTransferToAsset(to,amount);
 state.transfers=state.transfers||[];state.transfers.push({id:uuid(),date,fromId,toId,amount,createdAt:nowISO()});
 if(state.transfers.length>200)state.transfers=state.transfers.slice(-200);
 el("tAmount").value="";markDataUpdate("portfolio");saveState({notify:true});renderAll();toast("Traspaso registrado");
}
async function updateMarketPrices(showAlert=false){
 if(priceUpdateInProgress)return;
 const targets=state.assets.filter(a=>assetMarketConfig(a));
 const status=el("priceStatus");
 if(!targets.length){
   if(status)status.textContent="Cotizaciones: no hay activos con cotización (fondos con ISIN o Bitcoin).";
   return;
 }
 priceUpdateInProgress=true;
 const activeRef=userDocRef,controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
 if(status)status.textContent="Cotizaciones: sincronizando con GitHub…";
 try{
   const response=await fetch(`${PRICE_FEED_URL}?t=${Date.now()}`,{cache:"no-store",signal:controller.signal});
   if(!response.ok)throw new Error(`HTTP ${response.status}`);
   const feed=await response.json();
   if(userDocRef!==activeRef)return;
   if(!feed||!feed.assets)throw new Error("Formato de prices.json no válido");
   let changed=0;const missing=[];
   for(const a of targets){
     const cfg=assetMarketConfig(a),row=cfg?feed.assets[cfg.feedKey]:null;
     const price=Number(row?.price);
     if(!row||!Number.isFinite(price)||price<=0){missing.push(a);continue}
     a.unitPrice=price;
     if(Number(a.units)>0)a.value=Number(a.units)*price;
     a.updatedAt=row.priceDate||todayISO();
     a.priceSource=row.source||"GitHub";
     if(row.history)priceHistories[a.id]=row.history;
     changed++;
   }
   finalizeEstimatedUnits();
   state.meta=state.meta||{};
   const syncAt=nowISO(),feedAt=feed.updatedAt||syncAt;
   state.meta.lastPricesSyncAt=syncAt;
   state.meta.lastPriceFeedUpdateAt=feedAt;
   state.meta.lastPortfolioUpdateAt=syncAt;
   state.meta.lastDataUpdateAt=syncAt;
   saveState();renderAll();
   if(status){
     const priceDates=targets.map(a=>a.updatedAt).filter(Boolean).sort();
     const newest=priceDates.length?priceDates[priceDates.length-1]:null;
     const pend=missing.length?` · sin cotización todavía: ${missing.map(a=>a.name).join(", ")} (se añadirá${missing.length===1?"":"n"} en la próxima actualización automática)`:"";
     status.textContent=`Cotizaciones: sincronizadas ${formatDateTime(syncAt)} · fichero GitHub ${formatDateTime(feedAt)}${newest?` · cotización más reciente ${formatDate(newest)}`:""}${pend}.`;
   }
   if(showAlert)uiAlert(`Cotizaciones sincronizadas desde GitHub. ${changed} activo${changed===1?"":"s"} actualizado${changed===1?"":"s"}.${missing.length?` Pendiente${missing.length===1?"":"s"} de añadir a las cotizaciones: ${missing.map(a=>a.name).join(", ")}.`:""}`);
   return{changed,missing};
 }catch(err){
   if(status){
     const last=state.meta?.lastPricesSyncAt;
     status.textContent=`Cotizaciones: no se pudo conectar con GitHub${last?` · última sincronización correcta ${formatDateTime(last)}`:""}.`;
   }
   if(showAlert)uiAlert("No se han podido sincronizar las cotizaciones desde GitHub. Se mantienen los últimos precios guardados.",{icon:"warning",title:"Sin conexión con GitHub"});
 }finally{
   clearTimeout(timeout);priceUpdateInProgress=false;
 }
}

// Recurrentes mensuales o anuales creados antes del arreglo: guarda su día del mes (el de su primer movimiento generado o,
// si no tiene, el de su próxima fecha) y, si la próxima fecha se había adelantado por el error, la devuelve a ese día.
// El retroceso es como mucho de unos días, así que se avanza hasta la siguiente fecha con el día correcto.
function repairRecurringDay(r){
 if(!r?.nextDate||r.frequency==="weekly"||r.day)return false;
 const first=state.movements.filter(m=>m.recurringId===r.id&&m.recurrenceDate).map(m=>m.recurrenceDate).sort()[0];
 const day=Number((first||r.nextDate).slice(8,10));if(!(day>=1&&day<=31))return false;
 r.day=day;
 const [y,m,d]=r.nextDate.split("-").map(Number),dim=daysInMonthUTC(y,m-1),want=Math.min(day,dim);
 if(d!==want){
   const fixed=d<want&&want-d<=7?`${r.nextDate.slice(0,8)}${String(want).padStart(2,"0")}`:d>want&&(dim-d)+want<=7?addMonthsISO(r.nextDate,1,day):null;
   if(fixed)r.nextDate=fixed;
 }
 return true;
}

function setupPeriodSelectors(){
 const now=new Date();
 el("monthFilter").innerHTML=months.map((m,i)=>`<option value="${i+1}">${m}</option>`).join("");
 el("monthFilter").value=String(now.getMonth()+1);
 updateYearOptions();
 el("yearFilter").value=String(now.getFullYear());
}
function updateYearOptions(){
 const years=new Set([new Date().getFullYear()]);
 state.movements.forEach(m=>years.add(Number(m.date.slice(0,4))));
 const sorted=[...years].sort((a,b)=>b-a),cur=el("yearFilter")?.value;
 el("yearFilter").innerHTML=sorted.map(y=>`<option value="${y}">${y}</option>`).join("");
 if(sorted.includes(Number(cur)))el("yearFilter").value=cur;
}
function updatePeriodControls(){
 const mode=el("periodMode").value;
 el("monthFilter").disabled=mode!=="month";el("yearFilter").disabled=mode==="all";
}
function selectedPeriod(){
 return{mode:el("periodMode").value,year:Number(el("yearFilter").value),month:Number(el("monthFilter").value)}
}
function periodMovements(){
 const p=selectedPeriod();
 return state.movements.filter(m=>{
   const d=new Date(m.date+"T00:00:00");
   if(p.mode==="all")return true;
   if(d.getFullYear()!==p.year)return false;
   if(p.mode==="year")return true;
   return d.getMonth()+1===p.month;
 });
}
function calcSummary(movs){
 const s={Ingreso:0,Gasto:0,"Inversión":0};
 movs.forEach(m=>s[m.type]=(s[m.type]||0)+(Number(m.amount)||0));
 return{income:s.Ingreso||0,expense:s.Gasto||0,investment:s["Inversión"]||0,balance:(s.Ingreso||0)-(s.Gasto||0)-(s["Inversión"]||0)}
}
function monthMovements(y,m){return state.movements.filter(x=>Number(x.date.slice(0,4))===y&&Number(x.date.slice(5,7))===m)}
function prevMonth(y,m){return m===1?{y:y-1,m:12}:{y,m:m-1}}
function pctChange(cur,prev){
 if(prev===0)return cur===0?"Sin cambios":"Sin dato previo";
 const p=(cur-prev)/Math.abs(prev)*100;
 return `${p>=0?"+":""}${p.toFixed(1)}% vs mes anterior`;
}
function layoutDashboardCards(){
 const range=document.createRange(),mobile=isMobile();
 document.querySelectorAll("#page-dashboard .summary-grid").forEach(grid=>{
   const labels=[...grid.querySelectorAll(".card:not(#dashboardNetWorthCard) .metric-label")];
   labels.forEach(label=>label.style.minHeight="");
   if(!mobile)return;
   for(let i=0;i+1<labels.length;i+=2){
     const left=labels[i],right=labels[i+1];
     const height=Math.max(left.offsetHeight,right.offsetHeight);
     left.style.minHeight=right.style.minHeight=`${height}px`;
   }
 });
 document.querySelectorAll("#page-dashboard .summary-grid .metric-value").forEach(amount=>{
   amount.style.fontSize="";
   const available=amount.clientWidth;
   if(!available)return;
   range.selectNodeContents(amount);
   // Las cifras tabulares pueden cambiar de ancho por escalones al reducir el tamaño.
   for(let attempt=0;attempt<2;attempt++){
     const width=range.getBoundingClientRect().width;
     if(width<=available)break;
     const size=parseFloat(getComputedStyle(amount).fontSize);
     amount.style.fontSize=`${Math.floor(size*(available-1)/width*10)/10}px`;
   }
 });
}
function renderDashboardNetWorth({nw,debts,gross}){
 const value=el("netWorth"),account=el("currentAccountNote");
 value.textContent=euro.format(nw);
 value.classList.toggle("negative",nw<0);
 const count=state.assets.length;
 el("assetCount").textContent=debts>0
   ?`${euro.format(gross)} en activos − ${euro.format(debts)} de deudas`
   :`${count} activo${count===1?"":"s"}`;
 const cc=defaultAccount();
 account.hidden=!cc;
 account.textContent=cc?`${cc.name}: ${euro.format(cc.value||0)}`:"";
}
function applyDashboardPrivacy(){
 const hidden=dashboardBalancesHidden,toggle=el("dashboardPrivacyToggle");
 const values=[
   ...document.querySelectorAll("#page-dashboard .summary-grid .metric-value"),
   ...["cmpIncome","cmpExpense","cmpInvestment","savingsRate","portfolioReturnPct","assetCount","currentAccountNote","portfolioUpdateDashboard","cushionCash","cushionSpend"].map(el)
 ];
 for(const value of values){
   const masked=hidden&&/\d/.test(value.textContent);
   value.classList.toggle("is-masked",masked);
   if(masked)value.textContent="••••";
 }
 const label=hidden?"Mostrar valores de las tarjetas de Inicio":"Ocultar valores de las tarjetas de Inicio";
 toggle.setAttribute("aria-label",label);
 toggle.title=label;
 toggle.querySelector("use").setAttribute("href",hidden?"#i-eye-off":"#i-eye");
}
function renderSummary(){
 const s=calcSummary(periodMovements());
 el("sumIncome").textContent=euro.format(s.income);el("sumExpense").textContent=euro.format(s.expense);
 el("sumInvestment").textContent=euro.format(s.investment);el("sumBalance").textContent=euro.format(s.balance);
 el("sumBalance").classList.toggle("negative",s.balance<0);el("sumBalance").classList.toggle("positive",s.balance>=0);
 // Tasa de ahorro: lo que no se gasta de lo que entra. Las inversiones cuentan como ahorro, no como gasto.
 const rate=s.income?(s.income-s.expense)/s.income*100:null;
 el("savingsRate").textContent=rate===null?"Tasa de ahorro: sin ingresos":`${rate.toFixed(1).replace(".",",")} % de ahorro`;

 const p=selectedPeriod();
 if(p.mode==="month"){
   const pm=prevMonth(p.year,p.month),prev=calcSummary(monthMovements(pm.y,pm.m));
   el("cmpIncome").textContent=pctChange(s.income,prev.income);
   el("cmpExpense").textContent=pctChange(s.expense,prev.expense);
   el("cmpInvestment").textContent=pctChange(s.investment,prev.investment);
 }else{
   ["cmpIncome","cmpExpense","cmpInvestment"].forEach(id=>el(id).textContent="Compara en la vista mensual");
 }
 const totals=portfolioTotals();
 const {invested,gain:portfolioGain}=totals,portfolioPct=invested?portfolioGain/invested*100:0;
 el("portfolioReturn").textContent=`${portfolioGain>=0?"+":""}${euro.format(portfolioGain)}`;
 el("portfolioReturn").classList.toggle("negative",portfolioGain<0);el("portfolioReturn").classList.toggle("positive",portfolioGain>=0);
 el("portfolioReturnPct").textContent=invested?`${portfolioPct>=0?"+":""}${portfolioPct.toFixed(1).replace(".",",")} % sobre lo aportado`:"Sin capital aportado";
 renderDashboardNetWorth(totals);
 const portfolioRef=latestPortfolioReference();
 el("portfolioUpdateDashboard").textContent=portfolioRef?`Actualizado ${formatDateTime(portfolioRef)}`:(state.assets.length?"Pendiente de registrar actualización":"Sin patrimonio");
 const all=calcSummary(state.movements);el("cumulativeSavings").textContent=euro.format(all.income-all.expense);
 renderCushion();
 applyDashboardPrivacy();
 layoutDashboardCards();
}
// Colchón de liquidez: cuántos meses de gasto medio cubre el dinero disponible (cuentas y efectivo, sin fondos ni deudas).
// El gasto medio sale de los últimos 12 meses completos, o de los que haya desde el primer movimiento.
function renderCushion(){
 const cash=state.assets.filter(a=>["Cuenta","Cuenta corriente","Efectivo"].includes(String(a.type||""))).reduce((t,a)=>t+Number(a.value||0),0);
 const first=state.movements.reduce((min,m)=>!min||m.date<min?m.date:min,"").slice(0,7);
 const now=new Date();let y=now.getFullYear(),m=now.getMonth()+1,spent=0,months=0;
 for(let i=0;i<12;i++){({y,m}=prevMonth(y,m));const key=`${y}-${String(m).padStart(2,"0")}`;if(!first||key<first)break;spent+=calcSummary(monthMovements(y,m)).expense;months++}
 const avg=months?spent/months:0;
 el("cushionCash").textContent=`${euro.format(cash)} disponibles`;
 el("cushionSpend").textContent=avg?`Gasto medio: ${euro.format(avg)}/mes (${months} mes${months===1?"":"es"})`:"Sin meses completos de gasto";
 el("cushionMonths").textContent=avg?`${(cash/avg).toFixed(1).replace(".",",")} meses`:"—";
}

// Tamaño de los documentos de Firestore (límite 1 MiB cada uno): el principal y el año con más movimientos.
function renderDataSize(){
 const node=el("dataSize");if(!node)return;
 const {main,years}=splitState(state),limit=1024*1024,size=o=>new Blob([JSON.stringify(o)]).size;
 const mainBytes=size(main);let bigYear=null,bigBytes=0;for(const [y,d] of years){const b=size(d);if(b>bigBytes){bigBytes=b;bigYear=y}}
 const worst=Math.max(mainBytes,bigBytes),pct=worst/limit*100,level=pct>=90?"peligro":pct>=70?"aviso":"ok";
 const n=state.movements.length,h=(state.meta?.netWorthHistory||[]).length,kb=b=>intFmt.format(Math.round(b/1024));
 node.style.color=level==="ok"?"":level==="aviso"?"var(--warning)":"var(--danger)";
 node.innerHTML=`<b>Tamaño de tus datos:</b> documento principal ${kb(mainBytes)} KB${bigYear?` · año ${bigYear} ${kb(bigBytes)} KB (el mayor)`:""} · límite 1.024 KB por documento (el mayor va al ${pct.toFixed(1).replace(".",",")} %) · ${intFmt.format(n)} movimientos, ${state.assets.length} activos, ${intFmt.format(h)} punto${h===1?"":"s"} de patrimonio. `+
  (level==="ok"?`Cada año va en su propio documento: a unos 45 movimientos al mes, un año ocupa en torno a 100 KB.`:level==="aviso"?`Un documento pasa del 70 %: revisa si hay movimientos duplicados o descripciones muy largas en ese año.`:`Un documento pasa del 90 %: el guardado fallará al llegar al límite. Reduce ese año o pide ayuda para partirlo por meses.`);
}
function renderFreshness(){
 const mov=latestMovementReference(),port=latestPortfolioReference(),prices=state.meta?.lastPricesSyncAt;
 const node=el("dataFreshness");
 if(node){
   const updates=[["Movimientos",mov],["Patrimonio",port],["Cotizaciones",prices]];
   const separator='<span class="freshness-separator"> · </span>';
   node.innerHTML="<b>Últimas actualizaciones</b>"+separator+
     updates.map(([label,date])=>`<span class="freshness-item"><span>${label}<span class="freshness-colon">: </span></span><span class="freshness-date">${formatDateTime(date)}</span></span>`).join(separator);
 }
}
function updateRecurringCategories(){
 const type=el("rType").value,cats=state.categories.filter(c=>c.type===type).sort((a,b)=>a.name.localeCompare(b.name,"es")),cur=el("rCategory").value;
 el("rCategory").innerHTML=cats.length?cats.map(c=>`<option value="${c.id}">${escapeHtml(c.name)}</option>`).join(""):`<option value="">Sin categorías</option>`;
 if(cur&&cats.some(c=>c.id===cur))el("rCategory").value=cur;
}
function renderSearchCategories(){
 el("searchCategory").innerHTML=`<option value="">Todas</option>`+state.categories.slice().sort((a,b)=>a.name.localeCompare(b.name,"es")).map(c=>`<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
}
function renderCategoryList(){
 const query=normText(el("categorySearch").value.trim()),type=el("categoryFilterType").value;
 const sorted=state.categories.filter(c=>(!type||c.type===type)&&normText(c.name).includes(query))
   .sort((a,b)=>a.type.localeCompare(b.type)||a.name.localeCompare(b.name,"es"));
 el("categoryList").innerHTML=sorted.length?sorted.map(c=>`<span class="chip"><button type="button" class="chip-ico" data-iconcat="${c.id}" aria-label="Cambiar icono de ${escapeHtml(c.name)}" title="Cambiar icono">${catIconSvg(c)}</button><span class="category-name">${escapeHtml(c.name)}</span><span class="pill ${c.type}">${c.type}</span><button type="button" data-rencat="${c.id}" aria-label="Renombrar ${escapeHtml(c.name)}" title="Renombrar"><svg class="ico" aria-hidden="true"><use href="#i-pencil"/></svg></button><button type="button" data-delcat="${c.id}" aria-label="Eliminar ${escapeHtml(c.name)}" title="Eliminar"><svg class="ico" aria-hidden="true"><use href="#i-x"/></svg></button></span>`).join(""):`<span class="muted">${state.categories.length?"No hay categorías que coincidan con los filtros.":"No hay categorías."}</span>`;
 el("categoryList").querySelectorAll("[data-delcat]").forEach(b=>b.onclick=()=>deleteCategory(b.dataset.delcat));
 el("categoryList").querySelectorAll("[data-rencat]").forEach(b=>b.onclick=()=>renameCategory(b.dataset.rencat));
 el("categoryList").querySelectorAll("[data-iconcat]").forEach(b=>b.onclick=()=>chooseCategoryIcon(b.dataset.iconcat));
}
// Renombrar conserva el id, así que movimientos, recurrentes y presupuestos siguen apuntando a la misma categoría.
async function renameCategory(id){
 const c=getCat(id);if(!c)return;
 const nv=await uiPrompt(`Nuevo nombre para «${c.name}» (${c.type}). Los movimientos, recurrentes y presupuestos se mantienen.`,c.name,{title:"Renombrar categoría",inputmode:"text",confirmText:"Renombrar"});
 if(nv===null)return;const name=String(nv).trim();
 if(!name)return uiError("Escribe un nombre.");
 if(name===c.name)return;
 if(state.categories.some(x=>x.id!==id&&x.type===c.type&&x.name.toLowerCase()===name.toLowerCase()))return uiError("Ya hay una categoría de ese tipo con ese nombre.");
 const old=c.name;c.name=name;markDataUpdate("movement");saveState();renderAll();toast(`«${old}» ahora se llama «${name}»`);
}
function addCategory(){
 const name=el("cName").value.trim(),type=el("cType").value;if(!name)return uiError("Escribe un nombre.");
 if(state.categories.some(c=>c.type===type&&c.name.toLowerCase()===name.toLowerCase()))return uiError("Esa categoría ya existe.");
 const c={id:uuid(),type,name};applyIconChoice(c,newCatIcon);state.categories.push(c);el("cName").value="";newCatIcon=null;renderNewCatIcon();saveState();renderAll();
}
async function deleteCategory(id){
 if(state.movements.some(m=>m.categoryId===id)||state.recurring.some(r=>r.categoryId===id))return uiError("No puedes borrar esta categoría porque se está usando en movimientos o recurrentes.");
 if(!(await uiConfirm("Solo se pueden borrar categorías sin movimientos ni recurrentes.",{title:"¿Eliminar esta categoría?",danger:true,confirmText:"Eliminar"})))return;state.categories=state.categories.filter(c=>c.id!==id);if(state.budgets)delete state.budgets[id];saveState();renderAll();
}
// Guardado único de movimientos (formulario de escritorio y hoja rápida). Devuelve un mensaje de error o null.
// Participaciones a partir del importe y la última cotización del activo (6 decimales). null si el activo no tiene cotización.
function estimateUnits(amount,asset){
 const price=latestAssetPrice(asset);
 return price>0&&Number.isFinite(amount)&&amount>0?Math.round(amount/price*1e6)/1e6:null;
}
function persistMovement(d,id){
 const {date,type,categoryId,description,amount,usesUnits,assetId,accountId}=d;let units=d.units,estimated=false;
 if(!date||!categoryId||!description||!Number.isFinite(amount)||amount<=0)return "Completa importe, categoría, concepto y fecha con valores válidos.";
 if(usesUnits){
   if(!assetId)return "Para esta inversión selecciona el activo del patrimonio.";
   if(!(Number.isFinite(units)&&units>0)){
     // Casilla vacía: se estiman con la última cotización y quedan marcadas como estimadas (se ajustan al llegar la cotización del día).
     units=estimateUnits(amount,state.assets.find(x=>x.id===assetId));
     if(units==null)return "Indica las participaciones o títulos comprados: el activo todavía no tiene cotización para estimarlas.";
     estimated=true;
   }
 }
 if(id){
   const i=state.movements.findIndex(m=>m.id===id);
   if(i>=0){
     const prev=state.movements[i];applyMovementEffects(prev,-1);
     if(prev.unitsEstimated&&prev.assetId===assetId&&prev.amount===amount&&prev.date===date&&Number(prev.units)===units)estimated=true;
     const next={...prev,date,type,categoryId,description,amount};
     if(accountId)next.accountId=accountId;
     if(usesUnits){next.assetId=assetId;next.units=units;if(estimated)next.unitsEstimated=true;else delete next.unitsEstimated}else{const wasLinked=!!prev.assetId;delete next.assetId;delete next.units;if(wasLinked)linkSavingsAccount(next)}
     const curBefore=currentAccountSnapshot([prev,next]);
     state.movements[i]=next;applyMovementEffects(next,1);
     keepCurrentAccountsByDifference(curBefore,prev,next);
   }else return "Este movimiento ya no está disponible.";
 }else{
   const m={id:uuid(),date,type,categoryId,description,amount,createdAt:nowISO()};
   if(accountId)m.accountId=accountId;
   if(usesUnits){m.assetId=assetId;m.units=units;if(estimated)m.unitsEstimated=true}else linkSavingsAccount(m);
   state.movements.push(m);applyMovementEffects(m,1);
 }
 markDataUpdate(type==="Inversión"||accountAffectsPortfolio(accountId)?"movement+portfolio":"movement");
 saveState({notify:true});updateYearOptions();renderAll();if(usesUnits)updateMarketPrices(false);
 return null;
}
function editMovement(id){
 const movement=state.movements.find(m=>m.id===id);
 if(movement)openQuickSheet(movement);
}
function deleteMovementById(id){const m=state.movements.find(x=>x.id===id);if(m)applyMovementEffects(m,-1);state.movements=state.movements.filter(x=>x.id!==id);markDataUpdate(m?.type==="Inversión"||accountAffectsPortfolio(m?.accountId)?"movement+portfolio":"movement");saveState();renderAll()}
async function deleteMovement(id){if(!(await uiConfirm("Esta acción no se puede deshacer.",{title:"¿Eliminar este movimiento?",danger:true,confirmText:"Eliminar"})))return;deleteMovementById(id);toast("Movimiento eliminado")}
// Orden: fecha descendente y, dentro del mismo día, hora de creación descendente.
// Los movimientos antiguos sin createdAt cuentan como anteriores y se desempatan por su posición (orden de alta).
function movementComparator(){
 const idx=new Map(state.movements.map((m,i)=>[m.id,i]));
 return(a,b)=>b.date.localeCompare(a.date)||String(b.createdAt||"").localeCompare(String(a.createdAt||""))||(idx.get(b.id)??0)-(idx.get(a.id)??0);
}
function movementSearchResults(){
 const q=el("searchText").value.trim().toLowerCase(),type=el("searchType").value,cat=el("searchCategory").value,from=el("searchFrom").value,to=el("searchTo").value;
 return state.movements.filter(m=>{
   const c=getCat(m.categoryId)?.name||"";
   return(!q||(m.description+" "+c).toLowerCase().includes(q))&&(!type||m.type===type)&&(!cat||m.categoryId===cat)&&(!from||m.date>=from)&&(!to||m.date<=to);
 }).sort(movementComparator());
}
// ---------- Cambio de tipo y categoría en bloque (sobre el resultado del filtro) ----------
function updateBulkCategories(){
 const type=el("bulkType").value,cats=state.categories.filter(c=>c.type===type).sort((a,b)=>a.name.localeCompare(b.name,"es"));
 el("bulkCategory").innerHTML=cats.length?cats.map(c=>`<option value="${c.id}">${escapeHtml(c.name)}</option>`).join(""):`<option value="">Crea antes una categoría de este tipo en Categorías</option>`;
}
function toggleBulkPanel(show){el("bulkPanel").hidden=!show;if(show)updateBulkCategories()}
async function bulkRecategorize(){
 const movs=movementSearchResults(),type=el("bulkType").value,categoryId=el("bulkCategory").value,cat=getCat(categoryId);
 if(!movs.length)return uiError("No hay movimientos visibles. Usa el buscador y los filtros para elegirlos.");
 if(!cat)return uiError("Elige la nueva categoría.");
 if(!(await uiConfirm(`${intFmt.format(movs.length)} movimiento${movs.length===1?"":"s"} pasarán a ${type} › ${cat.name}. Las cuentas con movimientos asignados se recalculan con el nuevo tipo.`,{title:"¿Cambiar categoría?",confirmText:"Aplicar"})))return;
 const ids=new Set(movs.map(m=>m.id));
 state.movements.forEach(m=>{if(!ids.has(m.id))return;if(m.assetId&&m.units>0)applyInvestmentMovementToAsset(m,-1);applyMovementToAccount(m,-1);delete m.assetId;delete m.units;m.type=type;m.categoryId=categoryId;applyMovementToAccount(m,1)});
 markDataUpdate("movement+portfolio");saveState();toggleBulkPanel(false);renderAll();
 toast(`${intFmt.format(movs.length)} movimientos pasados a ${type} › ${cat.name}`);
}
// Botón de acción solo con icono (editar, borrar, pausar…); el texto va en aria-label y en el tooltip.
function iconBtn(cls,attrs,icon,label){return `<button type="button" class="${cls} small icon-btn" ${attrs} aria-label="${label}" title="${label}"><svg class="ico" aria-hidden="true"><use href="#${icon}"/></svg></button>`}
// Etiqueta de cuenta en los listados: en recurrentes solo cuando no es la cuenta por defecto (el caso normal no se etiqueta).
function movementAccountTag(m){if(!m.accountId)return "";const def=defaultAccount()?.id||"";return m.accountId===def?"":accountLabel(m)}
// En Movimientos la cuenta sale siempre, también en apuntes antiguos sin cuenta guardada (pertenecen a la cuenta corriente original).
function movementAccountLabel(m){return accountLabel(m)}
function renderMovements(){
 const movs=movementSearchResults(),count=intFmt.format(movs.length);
 const countLabel=movs.length===1?"movimiento visible":"movimientos visibles";
 el("visibleCount").textContent=count;
 el("visibleCountLabel").textContent=countLabel;
 el("movementTable").innerHTML=movs.length?movs.map(m=>{const u=movementUnitsInfo(m);return `<tr><td>${formatDate(m.date)}</td><td><span class="pill ${m.type}">${m.type}</span></td><td><span class="cat-cell">${catIconSvg(getCat(m.categoryId))}${escapeHtml(getCat(m.categoryId)?.name||"Sin categoría")}</span></td><td>${escapeHtml(m.description)}</td><td class="muted mv-account">${escapeHtml(movementAccountLabel(m)||"—")}</td><td class="amount">${euro.format(m.amount)}${u?` <span class="badge"${u.estimated?` title="Aproximadas: importe ÷ última cotización de prices.json"`:""}>${u.text}</span>`:""}</td><td class="actions">${iconBtn("secondary",`data-edit="${m.id}"`,"i-pencil","Editar")}${iconBtn("danger",`data-del="${m.id}"`,"i-trash","Borrar")}</td></tr>`}).join(""):`<tr><td colspan="7" class="empty">No hay movimientos.</td></tr>`;
 el("movementTable").querySelectorAll("[data-edit]").forEach(b=>b.onclick=()=>editMovement(b.dataset.edit));
 el("movementTable").querySelectorAll("[data-del]").forEach(b=>b.onclick=()=>deleteMovement(b.dataset.del));
 // Lista táctil para móvil (agrupada por día; tocar abre la hoja de edición). El círculo lleva el icono de la categoría con el color del tipo; signo + texto: el tipo nunca se indica solo por color.
 const list=el("movementList"),LIMIT=300,shown=movs.slice(0,LIMIT);let html="",lastDate="";
 const historyCount=`<div class="movement-history-count"><b>${count}</b> ${countLabel}</div>`;
 const TYPE_UI={Gasto:{cls:"negative",k:"g",sign:"−"},Ingreso:{cls:"positive",k:"i",sign:"+"},"Inversión":{cls:"inv",k:"v",sign:""}};
 shown.forEach(m=>{
   if(m.date!==lastDate){
     if(html)html+="</div>";
     lastDate=m.date;
     html+=`<div class="mday">${formatDate(m.date)}</div><div class="movement-day-items">`;
   }
   const t=TYPE_UI[m.type]||TYPE_UI.Gasto,u=movementUnitsInfo(m),account=movementAccountLabel(m);
   const separator='<span class="movement-meta-separator"> · </span>';
   const details=`<small class="movement-meta"><span class="movement-type">${escapeHtml(m.type)}</span>${separator}${escapeHtml(getCat(m.categoryId)?.name||"Sin categoría")}${account?`${separator}<span class="movement-account">${escapeHtml(account)}</span>`:""}</small>`;
   html+=`<button type="button" class="mitem" data-id="${m.id}"><span class="mico ${t.k}">${catIconSvg(getCat(m.categoryId))}</span><span class="mtext"><b>${escapeHtml(m.description)}</b>${details}</span><span class="mamt"><span class="amt ${t.cls}">${t.sign}${euro.format(m.amount)}</span>${u?`<small class="munits"${u.estimated?' title="Aproximadas: importe ÷ última cotización de prices.json"':""}>${u.text}</small>`:""}</span></button>`;
 });
 if(html)html+="</div>";
 if(!html)html=`<div class="empty-state"><svg class="ico" aria-hidden="true"><use href="#i-list"/></svg><p>${state.movements.length?"Ningún movimiento coincide con los filtros.":"Todavía no hay movimientos."}</p><button type="button" class="primary" data-empty-add>Añadir movimiento</button></div>`;
 if(movs.length>LIMIT)html+=`<div class="empty">Mostrando ${intFmt.format(LIMIT)} de ${intFmt.format(movs.length)}. Usa los filtros para acotar.</div>`;
 list.innerHTML=historyCount+html;
 list.querySelectorAll("[data-id]").forEach(b=>b.onclick=()=>editMovement(b.dataset.id));
 const emptyAdd=list.querySelector("[data-empty-add]");if(emptyAdd)emptyAdd.onclick=()=>openQuickSheet(null);
 const nFilters=["searchText","searchType","searchCategory","searchFrom","searchTo"].filter(id=>el(id).value).length;
 el("toggleFilters").textContent=nFilters?`Filtros (${nFilters})`:"Filtros";
}

// El mismo formulario sirve para crear y editar: con editingRecurringId se actualiza el recurrente en vez de añadir uno nuevo.
// Editar solo cambia lo que se genere a partir de ahora; los movimientos ya creados no se tocan.
let editingRecurringId=null;
function addRecurring(){
 const type=el("rType").value,categoryId=el("rCategory").value,description=el("rDescription").value.trim(),amount=Number(el("rAmount").value),frequency=el("rFrequency").value,startDate=el("rStartDate").value;
 if(!categoryId||!description||!startDate||!Number.isFinite(amount)||amount<=0)return uiError("Completa todos los campos.");
 const accountId=el("rAccountWrap").hidden?"":el("rAccount").value,endDate=el("rEndDate").value;
 if(endDate&&endDate<startDate)return uiError("El último pago no puede ser anterior a la próxima fecha.");
 const editing=editingRecurringId&&state.recurring.find(x=>x.id===editingRecurringId);
 if(editing){Object.assign(editing,{type,categoryId,description,amount,frequency,nextDate:startDate,day:Number(startDate.slice(8,10))});if(accountId)editing.accountId=accountId;else delete editing.accountId;if(endDate)editing.endDate=endDate;else delete editing.endDate;toast("Recurrente actualizado")}
 else{const r={id:uuid(),type,categoryId,description,amount,frequency,nextDate:startDate,day:Number(startDate.slice(8,10)),active:true};if(accountId)r.accountId=accountId;if(endDate)r.endDate=endDate;state.recurring.push(r)}
 cancelRecurringEdit();saveState();renderAll();
}
function editRecurring(id){
 const r=state.recurring.find(x=>x.id===id);if(!r)return;
 editingRecurringId=id;
 el("rType").value=r.type;updateRecurringCategories();el("rCategory").value=r.categoryId;el("rDescription").value=r.description;el("rAmount").value=r.amount;el("rFrequency").value=r.frequency;el("rStartDate").value=r.nextDate||"";el("rEndDate").value=r.endDate||"";
 renderAccountSelect("rAccount","rAccountWrap",r.accountId||"");
 el("rStartDateLabel").textContent="Próxima fecha";el("addRecurring").textContent="Guardar cambios";el("cancelRecurringEdit").hidden=false;
 el("page-recurring").scrollIntoView({behavior:"smooth",block:"start"});el("rDescription").focus({preventScroll:true});
}
function cancelRecurringEdit(){
 editingRecurringId=null;resetAccountSelect("rAccount");
 el("rDescription").value="";el("rAmount").value="";el("rEndDate").value="";
 el("rStartDateLabel").textContent="Primera fecha";el("addRecurring").textContent="Añadir recurrente";el("cancelRecurringEdit").hidden=true;
}
function generateRecurring(showAlert=false){
 const today=todayISO();let created=0,repaired=0;
 state.recurring.forEach(r=>{if(repairRecurringDay(r))repaired++});
 if(accrueInterest())repaired++;
 state.recurring.filter(r=>r.active!==false).forEach(r=>{
   let guard=0;
   while(r.nextDate&&r.nextDate<=today&&!recurringEnded(r)&&guard<500){
     const exists=state.movements.some(m=>m.recurringId===r.id&&m.recurrenceDate===r.nextDate);
     if(!exists){const m={id:uuid(),date:r.nextDate,type:r.type,categoryId:r.categoryId,description:r.description,amount:Number(r.amount),recurringId:r.id,recurrenceDate:r.nextDate,createdAt:nowISO()};if(r.accountId)m.accountId=r.accountId;linkSavingsAccount(m)||linkFundEstimate(m);applyMovementEffects(m,1);state.movements.push(m);created++}
     r.nextDate=nextDate(r.nextDate,r.frequency,r.day);guard++;
   }
 });
 if(created){markDataUpdate("movement+portfolio");saveState();updateYearOptions();renderAll()}
 else if(repaired){saveState();renderAll()}
 if(showAlert)uiAlert(created?`Se han generado ${created} movimiento${created===1?"":"s"} pendiente${created===1?"":"s"}.`:"No había movimientos pendientes.");
}
// En el móvil la app instalada puede quedar días en segundo plano sin recargarse, así que los recurrentes del día no se
// generaban hasta refrescar. Al volver a primer plano (o al día siguiente, si queda abierta) se comprueban solos.
function checkPendingRecurring(){
 if(!appReady||!currentUser||startupUpdatesPending||startupUpdatesRunning||document.visibilityState!=="visible")return;
 generateRecurring(false);
}

// ---------- Avisos push (Web Push estándar + VAPID) ----------
// Cada dispositivo guarda su suscripción en users/{uid}/push/{dispositivo}. La tarea diaria de GitHub lee esos
// documentos, decide qué avisos tocan y los envía. Aquí solo se activa/desactiva y se guardan las preferencias.
const PUSH_DEVICE_KEY="finanzasPushDevice";
function pushSupported(){return "serviceWorker" in navigator&&"PushManager" in window&&"Notification" in window&&!!VAPID_PUBLIC_KEY}
function pushDeviceId(){
 let id=null;try{id=localStorage.getItem(PUSH_DEVICE_KEY)}catch{}
 if(!id){id=uuid();try{localStorage.setItem(PUSH_DEVICE_KEY,id)}catch{}}
 return id;
}
function pushDocRef(){return doc(db,"users",currentUser.uid,"push",pushDeviceId())}
function urlBase64ToUint8Array(base64String){
 const padding="=".repeat((4-base64String.length%4)%4);
 const base64=(base64String+padding).replace(/-/g,"+").replace(/_/g,"/");
 const raw=atob(base64);
 const output=new Uint8Array(raw.length);
 for(let i=0;i<raw.length;i++)output[i]=raw.charCodeAt(i);
 return output;
}
function isIOSDevice(){return /iphone|ipad|ipod/i.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1)}
function isStandaloneApp(){return window.matchMedia?.("(display-mode: standalone)")?.matches||navigator.standalone===true}
function pushPrefsFromUI(){return{expenses:el("pushExpenses").checked,investments:el("pushInvestments").checked,maturities:el("pushMaturities").checked,monthlyCheck:el("pushMonthlyCheck").checked}}
function renderPushUI({subscribed=false,permission="default",busy=false,error="",prefs={}}={}){
 const supported=pushSupported();
 const status=el("pushStatus");
 el("pushEnable").hidden=busy||subscribed||!supported||permission==="denied";
 el("pushDisable").hidden=busy||!subscribed;
 el("pushTest").hidden=busy||!subscribed;
 el("pushPrefs").hidden=!subscribed;
 el("pushExpenses").checked=prefs.expenses!==false;el("pushInvestments").checked=prefs.investments!==false;el("pushMaturities").checked=prefs.maturities!==false;el("pushMonthlyCheck").checked=prefs.monthlyCheck!==false;
 if(busy)status.textContent="Activando avisos…";
 else if(error)status.textContent=error;
 else if(!supported){
   if(!VAPID_PUBLIC_KEY)status.textContent="Faltan las claves VAPID en push-config.js: los avisos aún no están configurados.";
   else if(isIOSDevice()&&!isStandaloneApp())status.textContent="En iPhone/iPad, añade esta web a la pantalla de inicio (iOS 16.4 o superior) para poder activar los avisos.";
   else status.textContent="Este navegador no admite notificaciones push.";
 }else if(permission==="denied")status.textContent="Los avisos están bloqueados para esta web. Actívalos en los ajustes del navegador o del sistema.";
 else if(subscribed)status.textContent="Avisos activos en este dispositivo. Gastos: el día antes del vencimiento. Inversiones: el mismo día de la aportación.";
 else status.textContent="Avisos desactivados en este dispositivo.";
}
async function savePushSubscription(subscription,prefs){
 const json=subscription.toJSON();
 await setDoc(pushDocRef(),{
   endpoint:json.endpoint,
   keys:json.keys,
   prefs,
   userAgent:navigator.userAgent.slice(0,200),
   updatedAt:nowISO()
 },{merge:true});
}
async function refreshPushUI(){
 const permission=("Notification" in window)?Notification.permission:"default";
 if(!pushSupported()||permission!=="granted"){renderPushUI({permission});return}
 try{
   const registration=await navigator.serviceWorker.ready;
   const subscription=await registration.pushManager.getSubscription();
   if(!subscription){renderPushUI({permission});return}
   let prefs={expenses:true,investments:true};
   if(currentUser){
     const snap=await getDoc(pushDocRef());
     if(snap.exists())prefs={...prefs,...(snap.data().prefs||{})};
     // Si el navegador ya tenía la suscripción pero el documento se perdió (otra versión, reglas nuevas…), se vuelve a guardar.
     if(!snap.exists())await savePushSubscription(subscription,prefs);
   }
   renderPushUI({subscribed:true,permission,prefs});
 }catch(err){
   console.warn("No se pudo comprobar la suscripción push",err);
   renderPushUI({permission,error:"No se pudieron comprobar los avisos guardados en tu cuenta. Revisa la conexión y vuelve a intentarlo."});
 }
}
async function enablePush(){
 const permission=("Notification" in window)?Notification.permission:"default";
 if(!pushSupported()){renderPushUI({permission});return}
 renderPushUI({permission,busy:true,prefs:pushPrefsFromUI()});
 try{
   const granted=Notification.permission==="granted"?"granted":await Notification.requestPermission();
   if(granted!=="granted"){
     renderPushUI({permission:granted,prefs:pushPrefsFromUI()});
     if(granted==="denied")uiError("Has bloqueado los avisos para esta web. Actívalos en los ajustes del navegador o del sistema y vuelve a intentarlo.","Avisos");
     return;
   }
   const registration=await navigator.serviceWorker.ready;
   let subscription=await registration.pushManager.getSubscription();
   if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:urlBase64ToUint8Array(VAPID_PUBLIC_KEY)});
   const prefs=pushPrefsFromUI();
   await savePushSubscription(subscription,prefs);
   renderPushUI({subscribed:true,permission:granted,prefs});
   toast("Avisos activados en este dispositivo");
 }catch(err){
   console.error("No se pudieron activar los avisos",err);
   renderPushUI({permission,prefs:pushPrefsFromUI(),error:"No se pudieron activar los avisos: "+(err.code||err.message)});
 }
}
async function disablePush(){
 if(!(await uiConfirm("Este dispositivo dejará de recibir los avisos. Podrás volver a activarlos cuando quieras.",{title:"¿Desactivar los avisos?",confirmText:"Desactivar"})))return;
 renderPushUI({busy:true,prefs:pushPrefsFromUI()});
 let error="";
 try{
   const registration=await navigator.serviceWorker.ready;
   const subscription=await registration.pushManager.getSubscription();
   if(subscription)await subscription.unsubscribe();
   if(currentUser)await deleteDoc(pushDocRef());
 }catch(err){
   console.error("No se pudieron desactivar los avisos",err);
   error="Se desactivaron en el navegador, pero no se pudieron borrar de tu cuenta. Se limpiarán solos en el próximo envío.";
 }
 await refreshPushUI();
 if(error)el("pushStatus").textContent=error;
 else toast("Avisos desactivados en este dispositivo");
}
async function updatePushPrefs(){
 if(!currentUser)return;
 try{
   const registration=await navigator.serviceWorker.ready;
   const subscription=await registration.pushManager.getSubscription();
   if(!subscription)return;
   await savePushSubscription(subscription,pushPrefsFromUI());
   el("pushStatus").textContent="Preferencia de avisos guardada.";
 }catch(err){
   console.error("No se pudo guardar la preferencia de avisos",err);
   uiError("No se pudo guardar la preferencia de avisos: "+(err.code||err.message),"Avisos");
 }
}
async function sendTestPush(){
 try{
   const registration=await navigator.serviceWorker.ready;
   const base=location.href;
   await registration.showNotification("Mis Finanzas",{
     body:"Así se verán los avisos: un pago que vence mañana o una aportación para revisar participaciones.",
     icon:new URL("icon-192.png",base).href,
     badge:new URL("badge-96.png",base).href,
     tag:"finanzas-prueba",
     data:{url:"./?page=settings"}
   });
   toast("Aviso de prueba enviado");
 }catch(err){
   console.error("No se pudo mostrar el aviso de prueba",err);
   uiError("No se pudo mostrar el aviso de prueba: "+(err.code||err.message),"Avisos");
 }
}
function recurringNextCell(r){
 if(recurringEnded(r))return `<span class="muted">Terminado</span><br><small class="muted">último ${formatDate(r.endDate)}</small>`;
 if(!r.endDate)return formatDate(r.nextDate);
 const n=recurringRemaining(r);
 return `${formatDate(r.nextDate)}<br><small class="muted">${n===1?"último pago":`quedan ${n} · hasta ${formatDate(r.endDate)}`}</small>`;
}
function renderRecurring(){
 const rows=[...state.recurring].sort((a,b)=>(a.nextDate||"").localeCompare(b.nextDate||""));
 el("recurringTable").innerHTML=rows.length?rows.map(r=>`<tr><td>${escapeHtml(r.description)}${movementAccountTag(r)?`<br><small class="muted">${escapeHtml(movementAccountTag(r))}</small>`:""}</td><td><span class="pill ${r.type}">${r.type}</span></td><td>${catLabel(getCat(r.categoryId))}</td><td>${euro.format(r.amount)}</td><td>${freqLabel(r.frequency)}</td><td>${recurringNextCell(r)}</td><td class="actions">${iconBtn("secondary",`data-editrec="${r.id}"`,"i-pencil","Editar")}${r.active===false?iconBtn("secondary",`data-toggle="${r.id}"`,"i-play","Activar"):iconBtn("secondary",`data-toggle="${r.id}"`,"i-pause","Pausar")}${iconBtn("danger",`data-delrec="${r.id}"`,"i-trash","Borrar")}</td></tr>`).join(""):`<tr><td colspan="7" class="empty">No hay recurrentes.</td></tr>`;
 el("recurringTable").querySelectorAll("[data-editrec]").forEach(b=>b.onclick=()=>editRecurring(b.dataset.editrec));
 el("recurringTable").querySelectorAll("[data-toggle]").forEach(b=>b.onclick=async()=>{const r=state.recurring.find(x=>x.id===b.dataset.toggle);if(!r)return;const paused=r.active===false;
   if(!(await uiConfirm(paused?`Volverá a generar movimientos desde el ${formatDate(r.nextDate)}; si esa fecha ya pasó, se crearán los pendientes al generar.`:"No generará movimientos hasta que lo actives de nuevo.",{title:`¿${paused?"Activar":"Pausar"} «${escapeHtml(r.description)}»?`,confirmText:paused?"Activar":"Pausar"})))return;
   r.active=paused;saveState();renderAll()});
 el("recurringTable").querySelectorAll("[data-delrec]").forEach(b=>b.onclick=async()=>{if(await uiConfirm("Dejará de generarse; los movimientos ya creados se conservan.",{title:"¿Eliminar este recurrente?",danger:true,confirmText:"Eliminar"})){state.recurring=state.recurring.filter(x=>x.id!==b.dataset.delrec);if(editingRecurringId===b.dataset.delrec)cancelRecurringEdit();saveState();renderAll()}});
}

function addAsset(){
 const name=el("aName").value.trim(),type=el("aType").value,value=Number(el("aValue").value||0),invested=el("aInvested").value===""?0:Number(el("aInvested").value),units=el("aUnits").value===""?0:Number(el("aUnits").value),isin=el("aIsin").value.trim().toUpperCase(),interestRate=parseRate(el("aRate").value),maturityDate=el("aMaturity").value;
 if(interestRate===null)return uiError("El interés anual debe ser un porcentaje entre 0 y 100 (p. ej. 2,5).");
 if(!name||!Number.isFinite(value)||(value<0&&(units>0||isin||!/^(Cuenta|Efectivo|Otro)/i.test(type)))||!Number.isFinite(invested)||invested<0||!Number.isFinite(units)||units<0)return uiError("Completa los datos correctamente.");
 if(isin&&!isValidIsin(isin))return uiError(`El ISIN «${isin}» no es válido: revisa que tenga 12 caracteres (p. ej. LU0996182563).`);
 const asset={id:uuid(),name,type,value,invested,units,isin,createdAt:todayISO()};applyIconChoice(asset,newAssetIcon);
 if(interestRate>0&&supportsInterest(asset))asset.interestRate=interestRate;
 if(maturityDate&&supportsMaturity(asset))asset.maturityDate=maturityDate;
 if(isCurrentAccount(asset))setAccountReference(asset,value,todayISO());
 state.assets.push(asset);["aName","aValue","aInvested","aUnits","aIsin","aRate","aMaturity"].forEach(id=>el(id).value="");newAssetIcon=null;renderNewAssetIcon();markDataUpdate("portfolio");saveState();renderAll();
 updateMarketPrices(false).then(res=>{
   // ISIN que aún no está en prices.json: la tarea automática de cotizaciones lo descubre en Firestore y lo añade.
   if(isin&&res?.missing?.includes(asset))uiAlert(`El ISIN ${isin} todavía no está en las cotizaciones. Se añadirá solo en la próxima actualización automática (dos veces al día) y desde entonces su precio se actualizará como el de los demás fondos.`,{icon:"info",title:"Cotización pendiente"});
 });
}
async function editAsset(id){
 const asset=state.assets.find(a=>a.id===id);if(!asset)return;
 const initialName=asset.name,isAccount=isCurrentAccount(asset),hasUnits=Number(asset.units)>0,invest=isInvestmentAsset(asset),withRate=supportsInterest(asset);
 const initialRate=assetInterestRate(asset)?String(assetInterestRate(asset)).replace(".",","):"";
 const withAuto=withRate&&!isAccount,initialAuto=!!asset.interestAuto,withMaturity=supportsMaturity(asset),initialMaturity=asset.maturityDate||"";
 const label=isAccount?"Saldo real de hoy":hasUnits?"Precio por participación o título":"Valor actual";
 const initialAmount=isAccount?currentAccountValue(asset).toFixed(2):String((hasUnits?asset.unitPrice:asset.value)??"");
 const fmt=(v,d)=>String(Math.round(Number(v||0)*10**d)/10**d).replace(".",",");
 const num=t=>{const x=String(t).trim();const n=Number(x.replace(",","."));return x!==""&&Number.isFinite(n)&&n>=0?n:null};
 const unitName=assetUnitLabel(asset,true),UnitName=unitName[0].toUpperCase()+unitName.slice(1);
 // Fondos y cripto: además del nombre y el precio se cuadran las participaciones y lo aportado con los del bróker.
 const readValues=(nameInput,amountInput,unitsInput,investedInput,rateInput,autoInput,maturityInput)=>{
   const name=nameInput.trim(),text=amountInput.trim();
   if(!name)return "Escribe un nombre para el activo.";
   const out={name};
   if(withRate&&rateInput!==undefined&&String(rateInput).trim()!==initialRate){
     const r=parseRate(rateInput);if(r===null)return "El interés anual debe ser un porcentaje entre 0 y 100 (p. ej. 2,5).";
     out.rate=r;
   }
   if(withAuto&&autoInput!==undefined&&!!autoInput!==initialAuto)out.auto=!!autoInput;
   if(withMaturity&&maturityInput!==undefined&&maturityInput!==initialMaturity)out.maturity=maturityInput;
   if(text!==initialAmount){
     const amount=Number(text.replace(",","."));
     if(!text||!Number.isFinite(amount)||(!isAccount&&hasUnits&&amount<0))return "Indica un importe válido.";
     out.amount=amount;
   }
   if(invest){
     const u=num(unitsInput),i=num(investedInput);
     if(u===null||i===null)return "Indica participaciones y aportado válidos.";
     if(Math.abs(u-Number(asset.units||0))>1e-9)out.units=u;
     if(Math.abs(i-Number(asset.invested||0))>0.004)out.invested=i;
   }
   return out;
 };
 const S=swalBase();
 let values;
 if(S){
   const result=await S.fire({title:"Editar activo",showCancelButton:true,confirmButtonText:"Guardar",cancelButtonText:"Cancelar",
     html:`<div class="asset-edit-fields">
       <div><label for="editAssetName">Nombre</label><input id="editAssetName" value="${escapeHtml(initialName)}"></div>
       <div><label for="editAssetAmount">${label}</label><input id="editAssetAmount" inputmode="decimal" value="${escapeHtml(initialAmount)}"></div>
       ${invest?`<div><label for="editAssetUnits">${UnitName}</label><input id="editAssetUnits" inputmode="decimal" value="${fmt(asset.units,8)}"></div>
       <div><label for="editAssetInvested">Aportado (€)</label><input id="editAssetInvested" inputmode="decimal" value="${fmt(asset.invested,2)}"></div>`:""}
       ${withRate?`<div><label for="editAssetRate">Interés anual (%)</label><input id="editAssetRate" inputmode="decimal" placeholder="Sin interés" value="${escapeHtml(initialRate)}"></div>`:""}
       ${withMaturity?`<div><label for="editAssetMaturity">Vence el</label><input id="editAssetMaturity" type="date" value="${escapeHtml(initialMaturity)}"></div>`:""}
       ${withAuto?`<label class="asset-edit-check"><input type="checkbox" id="editAssetAuto"${initialAuto?" checked":""}> Sumar los intereses al saldo cada mes (estimados, ya con el ${SAVINGS_TAX} % de IRPF descontado)</label>`:""}
     </div>`,
     preConfirm:()=>{
       const result=readValues(el("editAssetName").value,el("editAssetAmount").value,el("editAssetUnits")?.value,el("editAssetInvested")?.value,el("editAssetRate")?.value,el("editAssetAuto")?.checked,el("editAssetMaturity")?.value);
       if(typeof result==="string"){Swal.showValidationMessage(result);return false}
       return result;
     }});
   if(!result.isConfirmed)return;
   values=result.value;
 }else{
   const name=prompt("Nombre del activo",initialName);if(name===null)return;
   const amount=prompt(label,initialAmount);if(amount===null)return;
   values=readValues(name,amount,fmt(asset.units,8),fmt(asset.invested,2));
   if(typeof values==="string")return uiError(values);
 }
 const current=state.assets.find(a=>a.id===id);if(!current)return;
 const {name,amount,units,invested,rate,auto,maturity}=values,nameChanged=name!==initialName&&name!==current.name;
 if(!nameChanged&&amount===undefined&&units===undefined&&invested===undefined&&rate===undefined&&auto===undefined&&maturity===undefined)return;
 if(maturity!==undefined){if(maturity)current.maturityDate=maturity;else delete current.maturityDate}
 if(rate!==undefined){if(rate>0)current.interestRate=rate;else delete current.interestRate}
 if(auto!==undefined){
   if(auto){current.interestAuto=true;current.interestAccruedTo=monthStartISO(todayISO())}
   else{delete current.interestAuto;delete current.interestAccruedTo;delete current.interestEstimated}
 }
 if((amount!==undefined||units!==undefined)&&(isCurrentAccount(current)!==isAccount||(!isAccount&&(Number(current.units)>0)!==hasUnits))){
   return uiError("El activo ha cambiado. Vuelve a abrir la edición.");
 }
 if(nameChanged){
   current.previousNames=[...new Set([...(current.previousNames||[]),current.name])];
   current.name=name;
 }
 if(units!==undefined){
   // Las compras con participaciones aún estimadas se dan por buenas para que no vuelvan a mover el total.
   state.movements.filter(m=>m.assetId===id&&m.unitsEstimated).forEach(m=>{delete m.unitsEstimated});
   current.units=units;
   if(Number(current.unitPrice)>0)current.value=units*Number(current.unitPrice);
 }
 if(invested!==undefined)current.invested=invested;
 let balanceCheck=null;
 if(amount!==undefined){
   if(isAccount){const before=currentAccountValue(current);setAccountReference(current,amount,todayISO());balanceCheck=[current,before,amount]}
   else{
     if(hasUnits)current.unitPrice=amount;
     current.value=hasUnits?Number(current.units)*amount:amount;
     current.updatedAt=todayISO();current.priceSource="Manual";
     // El saldo real manda: se reinician los intereses estimados y el próximo se suma el día 1 que viene.
     delete current.interestEstimated;if(current.interestAuto)current.interestAccruedTo=monthStartISO(todayISO());
   }
 }
 markDataUpdate("portfolio");saveState({notify:true});renderAll();
 if(balanceCheck)reportBalanceDifference(...balanceCheck);else toast("Activo actualizado");
}
function renderAssetGroups(grid){
 const transfer=el("transferDetails");
 const transferFocus=transfer.contains(document.activeElement)?document.activeElement:null;
 if(grid.contains(transfer))grid.after(transfer);
 const groups={"Cuentas y liquidez":[],"Inversiones":[],"Deudas":[]};
 for(const asset of state.assets){
   const group=isDebt(asset)?"Deudas":isInvestmentAsset(asset)||["Fondo","Cripto","Oro"].includes(asset.type)?"Inversiones":"Cuentas y liquidez";
   groups[group].push(asset);
 }
 grid.innerHTML=Object.entries(groups).filter(([,assets])=>assets.length).map(([name,assets])=>`
   <section class="panel asset-group${name==="Cuentas y liquidez"?" asset-liquidity":""}"><h3>${name}</h3>
   ${assets.map(a=>`<button type="button" class="asset-row" data-asset-detail="${escapeHtml(a.id)}">
     <span class="asset-row-icon">${assetIconSvg(a)}</span>
     <span><b>${escapeHtml(a.name)}</b><small>${escapeHtml(a.type)}${assetInterestRate(a)?` · ${fmtRate(assetInterestRate(a))}`:""}${a.maturityDate&&supportsMaturity(a)?` · vence ${formatDate(a.maturityDate)}`:""}</small></span>
     <strong class="${isDebt(a)?"negative":""}">${isDebt(a)?"−":""}${euro.format(a.value)}</strong>
     <svg class="ico sm" aria-hidden="true"><use href="#i-caret-right"/></svg>
   </button>`).join("")}</section>`).join("")||'<div class="empty">No has añadido activos.</div>';
 grid.querySelector(".asset-liquidity")?.append(transfer);
 transferFocus?.focus({preventScroll:true});
 grid.querySelectorAll("[data-asset-detail]").forEach(button=>{
   button.onclick=()=>showAssetDetail(button.dataset.assetDetail);
 });
}
function showAssetDetail(id){
 const asset=state.assets.find(a=>a.id===id);
 if(!asset)return;
 const detail=el("assetDetail"),key=escapeHtml(id),name=escapeHtml(asset.name);
 const debt=isDebt(asset),account=isCurrentAccount(asset),units=Number(asset.units||0),price=Number(asset.unitPrice||0);
 const gain=Number(asset.value)-Number(asset.invested||0),irr=assetAnnualizedReturn(asset),tot=assetTotalReturn(asset),unit=assetUnitLabel(asset,true);
 const metric=(label,value,cls="")=>`<div><small>${label}</small><strong class="${cls}">${value}</strong></div>`;
 const changeClass=value=>value<0?"negative":"positive";
 const source=debt?["Pendiente de pagar. Resta del patrimonio neto. Puedes registrar un pago con un traspaso hacia esta deuda."]:account
   ?[`Saldo calculado desde la referencia de ${euro.format(asset.refBalance||0)} del ${formatDate(asset.refDate)}, más los movimientos posteriores.`]
   :[
     price>0?`Cotización: ${euro.format(price)} por unidad`:"",
     [asset.priceSource?`Fuente: ${escapeHtml(asset.priceSource)}`:"",asset.updatedAt?formatDate(asset.updatedAt):""].filter(Boolean).join(" · ")
   ].filter(Boolean);
 if(!account&&!debt&&irr===null&&!units&&assetInvestmentMovements(asset).length){
   source.push("Las aportaciones registradas no cuadran con el capital aportado.");
 }
 const eligible=movementAccounts().includes(asset),isDefault=eligible&&asset.id===defaultAccount()?.id;
 detail.dataset.assetId=id;
 detail.innerHTML=`<div class="sheet-handle" aria-hidden="true"></div>
   <header class="asset-detail-head">
     <button type="button" class="asset-row-icon icon-btn" data-iconasset="${key}" aria-label="Cambiar icono">${assetIconSvg(asset)}</button>
     <div><h2 id="assetDetailName">${name}</h2><button type="button" class="badge" data-typeasset="${key}" title="Cambiar tipo">${escapeHtml(asset.type)}</button></div>
     <button type="button" class="icon-btn" data-close-asset aria-label="Cerrar" autofocus><svg class="ico sm" aria-hidden="true"><use href="#i-x"/></svg></button>
   </header>
   <div class="metric-label">${debt?"Pendiente de pagar":account?"Saldo actual":"Valor actual"}</div>
   <div class="asset-detail-total ${debt?"negative":""}">${debt?"−":""}${euro.format(asset.value)}</div>
   ${account||debt?"":`<div class="asset-detail-metrics">
     ${metric("Aportado",euro.format(asset.invested||0))}
     ${metric("Diferencia",euro.format(gain),changeClass(gain))}
     ${units>0||isInvestmentAsset(asset)?metric(unit[0].toUpperCase()+unit.slice(1),assetDisplayUnits(units,unit==="BTC"?8:6)):""}
     ${metric("Rentabilidad",tot===null?"—":`${tot>=0?"+":""}${(tot*100).toFixed(2).replace(".",",")} %`,tot===null?"":changeClass(tot))}
     ${irr!==null&&assetHoldingDays(asset)>=365?metric("Anualizada",`${(irr*100).toFixed(2).replace(".",",")} %`,changeClass(irr)):""}
   </div>`}
   ${source.length?`<p class="asset-detail-source">${source.join("<br>")}</p>`:""}
   ${assetInterestRate(asset)?(()=>{const r=assetInterestRate(asset),v=Math.max(0,Number(asset.value||0));
     return `<p class="asset-detail-source">Interés: ${fmtRate(r)} anual · ≈ ${euro.format(v*netRate(r)/1200)} netos al mes (${euro.format(v*r/1200)} brutos, menos el ${SAVINGS_TAX} % de IRPF) con el saldo actual.<br>${
       asset.interestAuto?`Se suman solos al saldo cada día 1 (estimados)${Number(asset.interestEstimated)>0?` · +${euro.format(asset.interestEstimated)} desde la última actualización manual`:""}.`
       :isCurrentAccount(asset)?"":"No se suman solos: actívalo en «Editar activo» si la cuenta los abona cada mes."}</p>`})():""}
   ${asset.maturityDate&&supportsMaturity(asset)?`<p class="asset-detail-source">${asset.maturityDate<todayISO()?"Venció":"Vence"} el ${formatDate(asset.maturityDate)} (${inTimeText(asset.maturityDate)}). Te aviso por push 7 días antes y ese mismo día.</p>`:""}
   ${isDefault?'<p class="asset-detail-source">Cuenta por defecto de los nuevos movimientos</p>':""}
   <div class="asset-detail-actions">
     <button type="button" class="primary" data-editasset="${key}">Editar activo</button>
     ${eligible&&!isDefault?`<button type="button" class="secondary" data-defacc="${key}">Usar por defecto</button>`:""}
     ${account?`<button type="button" class="secondary" data-reconcile="${key}">Cuadrar con extracto</button>`:""}
     <button type="button" class="danger" data-delasset="${key}">Eliminar activo</button>
   </div>`;
 detail.querySelector("[data-close-asset]").onclick=()=>detail.close();
 detail.querySelector("[data-reconcile]")?.addEventListener("click",()=>{detail.close();showPage("reconcile");el("rcAccount").value=id;renderReconcile()});
 bindAssetActions(detail,async action=>{
   detail.close();
   await action();
   if(currentPage==="assets")showAssetDetail(id);
 });
 if(!detail.open)detail.showModal();
}
function renderAssets(){
 const {nw:total,invested,gain,liquidity,invValue,debts}=portfolioTotals(),portfolioRef=latestPortfolioReference();
 el("assetSplit").textContent=state.assets.length?`${euro.format(liquidity)} en cuentas y otros · ${euro.format(invValue)} en fondos${debts>0?` − ${euro.format(debts)} de deudas`:""}`:"—";
 el("assetTotal").classList.toggle("negative",total<0);
 el("assetTotal").textContent=euro.format(total);el("assetInvested").textContent=euro.format(invested);el("assetGain").textContent=euro.format(gain);el("assetGain").classList.toggle("negative",gain<0);el("assetGain").classList.toggle("positive",gain>=0);
 el("assetLastUpdate").textContent=portfolioRef?`Actualizado ${formatDateTime(portfolioRef)}`:(state.assets.length?"Pendiente de registrar actualización":"Sin patrimonio");
 el("assetCountSummary").textContent=`${intFmt.format(state.assets.length)} ${state.assets.length===1?"activo":"activos"}`;
 const grid=el("assetGrid"),detail=el("assetDetail");
 renderAssetGroups(grid);
 if(detail.open){
   if(state.assets.some(a=>a.id===detail.dataset.assetId))showAssetDetail(detail.dataset.assetId);
   else detail.close();
 }
}
function bindAssetActions(root,run){
 root.querySelectorAll("[data-defacc]").forEach(b=>b.onclick=()=>{const a=state.assets.find(x=>x.id===b.dataset.defacc);if(!a)return;state.meta.defaultAccountId=a.id;saveState();renderAll();resetAccountSelect("rAccount");toast(`${a.name} es ahora la cuenta por defecto`)});
 root.querySelectorAll("[data-delasset]").forEach(b=>b.onclick=()=>run(async()=>{if(await uiConfirm("Desaparecerá del patrimonio; los movimientos no se tocan.",{title:"¿Eliminar este activo?",danger:true,confirmText:"Eliminar"})){state.assets=state.assets.filter(x=>x.id!==b.dataset.delasset);markDataUpdate("portfolio");saveState();renderAll()}}));
 root.querySelectorAll("[data-iconasset]").forEach(b=>b.onclick=()=>run(()=>chooseAssetIcon(b.dataset.iconasset)));
 // Cambiar el tipo de un activo. La cuenta corriente queda fuera porque su saldo se calcula a partir de los movimientos.
 root.querySelectorAll("[data-typeasset]").forEach(b=>b.onclick=()=>run(async()=>{const a=state.assets.find(x=>x.id===b.dataset.typeasset);if(!a)return;
   if(isCurrentAccount(a))return uiAlert("El tipo de la cuenta corriente no se puede cambiar: su saldo se calcula con los movimientos.");
   const types=[...el("aType").options].map(o=>o.value).filter(t=>t!=="Cuenta corriente");
   const t=await uiSelect(`Tipo de ${a.name}:`,types,a.type,{title:"Cambiar tipo"});if(!t||t===a.type)return;
   a.type=t;markDataUpdate("portfolio");saveState();renderAll()}));
 root.querySelectorAll("[data-editasset]").forEach(b=>b.onclick=()=>run(()=>editAsset(b.dataset.editasset)));
}

// ---------- Periodo seleccionado: etiqueta y rango de fechas ----------
function monthAbbr(y,m){return `${months[m-1].slice(0,3).toLowerCase()} ${y}`}
function firstMovementMonth(){
 if(!state.movements.length)return null;
 const d=state.movements.reduce((min,m)=>m.date<min?m.date:min,state.movements[0].date);
 return{y:Number(d.slice(0,4)),m:Number(d.slice(5,7))};
}
function lastDayISO(y,m){return `${y}-${String(m).padStart(2,"0")}-${String(new Date(y,m,0).getDate()).padStart(2,"0")}`}
function periodLabel(){
 const p=selectedPeriod();
 if(p.mode==="month")return `${months[p.month-1]} ${p.year}`;
 if(p.mode==="year")return `Año ${p.year}`;
 const f=firstMovementMonth(),now=new Date();
 return f?`Todo el histórico (${monthAbbr(f.y,f.m)} – ${monthAbbr(now.getFullYear(),now.getMonth()+1)})`:"Todo el histórico";
}
function periodRange(){
 const p=selectedPeriod();
 if(p.mode==="month")return{from:`${p.year}-${String(p.month).padStart(2,"0")}-01`,to:lastDayISO(p.year,p.month)};
 if(p.mode==="year")return{from:`${p.year}-01-01`,to:`${p.year}-12-31`};
 return{from:"",to:""};
}
function monthRange(y,m){return{from:`${y}-${String(m).padStart(2,"0")}-01`,to:lastDayISO(y,m)}}

// ---------- Ir a Movimientos con un filtro ya aplicado (desde gráficos y tabla) ----------
function goToMovements(filter){
 el("searchText").value="";el("searchType").value=filter.type||"";el("searchCategory").value=filter.categoryId||"";
 el("searchFrom").value=filter.from||"";el("searchTo").value=filter.to||"";
 const parts=[filter.type?{Gasto:"Gastos",Ingreso:"Ingresos","Inversión":"Inversiones"}[filter.type]:"Todos los tipos",filter.categoryId?(getCat(filter.categoryId)?.name||""):"todas las categorías",filter.label||""].filter(Boolean);
 el("filterNoticeText").textContent="Filtro aplicado desde el Dashboard: "+parts.join(" · ");
 el("filterNotice").hidden=false;
 showPage("movements");renderMovements();
 setTimeout(()=>el("movementTable").scrollIntoView({behavior:"smooth",block:"start"}),80);
}
function clearMovementFilters(){
 ["searchText","searchType","searchCategory","searchFrom","searchTo"].forEach(id=>el(id).value="");
 el("filterNotice").hidden=true;renderMovements();
}

// ---------- Tabla resumen por categoría ----------
// ---------- Presupuestos mensuales por categoría de gasto (sección propia) ----------
const bp={y:new Date().getFullYear(),m:new Date().getMonth()+1}; // mes que se muestra en la sección Presupuesto
function roundBudget(v){return v<100?Math.ceil(v/5)*5:Math.ceil(v/10)*10}
// Estadísticas de los últimos 12 meses completos por categoría de gasto y propuesta de presupuesto.
function budgetStats(){
 const now=new Date();let y=now.getFullYear(),m=now.getMonth();if(m===0){m=12;y--} // último mes completo
 const keys=[];for(let i=11;i>=0;i--){let yy=y,mm=m-i;while(mm<=0){mm+=12;yy--}keys.push(`${yy}-${String(mm).padStart(2,"0")}`)}
 const f=firstMovementMonth(),firstKey=f?`${f.y}-${String(f.m).padStart(2,"0")}`:keys[0];
 const avail=keys.filter(k=>k>=firstKey),byCat=new Map();
 state.movements.forEach(mv=>{if(mv.type!=="Gasto")return;const k=mv.date.slice(0,7);if(!avail.includes(k))return;if(!byCat.has(mv.categoryId))byCat.set(mv.categoryId,new Map());const mm=byCat.get(mv.categoryId);mm.set(k,(mm.get(k)||0)+Number(mv.amount||0))});
 const fixed=new Map();state.recurring.filter(r=>r.type==="Gasto"&&r.active!==false).forEach(r=>fixed.set(r.categoryId,(fixed.get(r.categoryId)||0)+monthlyEquivalent(r)));
 const out=new Map();
 state.categories.filter(c=>c.type==="Gasto").forEach(c=>{
   const mm=byCat.get(c.id)||new Map(),vals=avail.map(k=>mm.get(k)||0),n=avail.length||1;
   const total=vals.reduce((a,b)=>a+b,0),mean=total/n,sorted=[...vals].sort((a,b)=>a-b),median=sorted.length?(sorted.length%2?sorted[(sorted.length-1)/2]:(sorted[sorted.length/2-1]+sorted[sorted.length/2])/2):0;
   const months=vals.filter(v=>v>0).length,max=Math.max(0,...vals);
   let kind,proposal=null;
   if(fixed.has(c.id)){kind="Fijo (recurrente)";proposal=Math.ceil(fixed.get(c.id))}
   else if(months>=6){kind="Habitual";proposal=roundBudget(Math.max(mean,median))}
   else if(months>=2){kind="Irregular";proposal=roundBudget(mean)}
   else kind="Sin datos suficientes";
   if(proposal!==null&&proposal<10&&!fixed.has(c.id))proposal=null;
   out.set(c.id,{mean,median,max,months,kind,proposal});
 });
 return{stats:out,months:avail.length,from:avail[0],to:avail[avail.length-1]};
}
function fillBudgetsFromProposal(){
 const {stats}=budgetStats();let n=0;state.budgets=state.budgets||{};
 stats.forEach((st,id)=>{if(st.proposal!==null){state.budgets[id]=st.proposal;n++}});
 return n;
}
function monthLabelKey(k){return `${months[Number(k.slice(5,7))-1].slice(0,3)} ${k.slice(2,4)}`}
function renderBudgetTable(){
 const {stats,months:n,from,to}=budgetStats();
 const cats=state.categories.filter(c=>c.type==="Gasto").sort((a,b)=>(stats.get(b.id)?.mean||0)-(stats.get(a.id)?.mean||0)||a.name.localeCompare(b.name,"es"));
 el("subBudgets").textContent=n?`Últimos ${n} meses completos (${monthLabelKey(from)} – ${monthLabelKey(to)})`:"Todavía no hay meses completos de histórico";
 el("budgetTable").innerHTML=cats.length?cats.map(c=>{const st=stats.get(c.id),b=state.budgets?.[c.id];return`<tr><td>${catLabel(c)}</td><td class="muted">${st.kind}</td><td class="amount muted" data-label="Media 12 m">${euro.format(st.mean)}</td><td class="amount muted" data-label="Máx. 12 m">${euro.format(st.max)}</td><td class="amount" data-label="Propuesta">${st.proposal===null?"—":euro.format(st.proposal)}</td><td class="amount" style="width:150px" data-label="Presupuesto (€/mes)"><input type="number" min="0" step="5" inputmode="decimal" aria-label="Presupuesto mensual de ${escapeHtml(c.name)}" data-budget="${c.id}" value="${b!=null?b:""}" placeholder="—" style="text-align:right"></td></tr>`}).join(""):`<tr><td colspan="6" class="empty">No hay categorías de gasto.</td></tr>`;
 el("budgetTable").querySelectorAll("[data-budget]").forEach(inp=>inp.onchange=()=>{const v=Number(String(inp.value).replace(",","."));state.budgets=state.budgets||{};if(inp.value===""||!Number.isFinite(v)||v<=0)delete state.budgets[inp.dataset.budget];else state.budgets[inp.dataset.budget]=Math.round(v*100)/100;saveState();renderBudgets();toast("Presupuesto guardado")});
}
function renderBudgets(){
 const budgets=state.budgets||{},ids=Object.keys(budgets).filter(id=>getCat(id)&&budgets[id]>0);
 const label=`${months[bp.m-1]} ${bp.y}`,r=monthRange(bp.y,bp.m);el("bpLabel").textContent=label;
 const today=todayISO(),isCurrent=today.slice(0,7)===r.from.slice(0,7),isPast=r.to<today,daysInMonth=new Date(bp.y,bp.m,0).getDate(),dayOfMonth=isCurrent?Number(today.slice(8,10)):daysInMonth;
 const movs=monthMovements(bp.y,bp.m).filter(m=>m.type==="Gasto"),spent=new Map();movs.forEach(m=>spent.set(m.categoryId,(spent.get(m.categoryId)||0)+Number(m.amount||0)));
 const list=el("budgetRank"),hint=el("budgetHint"),sub=el("subBudget");
 if(!ids.length){
   el("bpCards").hidden=true;sub.textContent="Sin presupuestos todavía";
   list.innerHTML=`<div class="empty-state"><svg class="ico" aria-hidden="true"><use href="#i-gauge"/></svg><p>Define cuánto quieres gastar al mes en cada categoría. Puedes partir de una propuesta calculada con tu histórico y ajustarla después en «Ajustar presupuestos».</p><button type="button" class="primary" id="budgetCreateAvg">Crear presupuestos con la propuesta</button></div>`;
   const b=el("budgetCreateAvg");if(b)b.onclick=()=>{const n=fillBudgetsFromProposal();if(!n)return uiAlert("No hay histórico de gastos suficiente para proponer presupuestos. Escríbelos a mano en «Ajustar presupuestos».");saveState();renderAll();el("budgetsPanel").open=true;toast(`${n} presupuestos creados`)};
   hint.textContent="";return;
 }
 el("bpCards").hidden=false;
 const rows=ids.map(id=>{const budget=budgets[id],sp=spent.get(id)||0;return{id,name:getCat(id).name,budget,spent:sp,pct:budget?sp/budget*100:0}}).sort((a,b)=>b.pct-a.pct);
 const totalB=rows.reduce((a,x)=>a+x.budget,0),totalS=rows.reduce((a,x)=>a+x.spent,0),other=movs.filter(m=>!budgets[m.categoryId]).reduce((a,m)=>a+Number(m.amount||0),0),allSpent=totalS+other,left=totalB-totalS;
 el("bpBudget").textContent=euro.format(totalB);el("bpBudgetSub").textContent=`${rows.length} categoría${rows.length===1?"":"s"} con presupuesto`;
 el("bpSpent").textContent=euro.format(totalS);el("bpSpentSub").textContent=other>0?`+ ${euro.format(other)} en categorías sin presupuesto`:"Solo categorías con presupuesto";
 el("bpLeftLabel").textContent=left>=0?"Disponible":"Excedido";el("bpLeft").textContent=euro.format(Math.abs(left));el("bpLeft").className="metric-value "+(left>=0?"positive":"negative");
 el("bpLeftSub").textContent=`${pct1(totalB?totalS/totalB*100:0)} % del presupuesto${isPast?" · mes cerrado":""}`;
 if(isCurrent){const daysLeft=daysInMonth-dayOfMonth,perDay=allSpent/dayOfMonth;el("bpPace").textContent=`${euro.format(perDay)}/día`;el("bpPaceSub").textContent=daysLeft>0?(left>0?`Puedes gastar ${euro.format(left/daysLeft)}/día los ${daysLeft} días que quedan`:`Sin margen para los ${daysLeft} días que quedan`):"Último día del mes"}
 else{el("bpPace").textContent=`${euro.format(allSpent/daysInMonth)}/día`;el("bpPaceSub").textContent=isPast?"Media diaria del mes":"Mes futuro"}
 sub.textContent=`${label} · ${euro.format(totalS)} de ${euro.format(totalB)}`;
 const rankRows=rows.map(x=>{const over=x.spent>x.budget,warn=!over&&x.pct>=80,rest=x.budget-x.spent;
  return{key:x.id,icon:catIconSvg(getCat(x.id)),ico:over?"g":"i",name:x.name,x,sub:`${euro.format(x.spent)} de ${euro.format(x.budget)} · ${pct1(x.pct)} %`,bar:[x.pct,over?"var(--expense)":warn?"var(--warning)":"var(--income)"],barText:pct1(x.pct)+" %",amt:over?`+${euro.format(-rest)}`:euro.format(rest),amtCls:over?"negative":warn?"warn":"positive"}});
 renderRank("budgetRank",{rows:rankRows,empty:"",
  cols:[colName("Categoría"),colBar("Consumido"),{h:"Gastado",num:true,cell:r=>euro.format(r.x.spent)},{h:"Presupuesto",num:true,cls:()=>"muted",cell:r=>euro.format(r.x.budget)},colAmt("Queda")],
  total:{label:left>=0?"Queda en total":"Excedido en total",amt:left>=0?euro.format(left):`+${euro.format(-left)}`,amtCls:left>=0?"positive":"negative",cells:["Total","",euro.format(totalS),euro.format(totalB),left>=0?euro.format(left):`+${euro.format(-left)}`]},
  onClick:id=>goToMovements({type:"Gasto",categoryId:id,from:r.from,to:r.to,label})});
 const noBudget=[...spent.entries()].filter(([id])=>!budgets[id]).sort((a,b)=>b[1]-a[1]).map(([id,v])=>`${getCat(id)?.name||"Sin categoría"} ${euro.format(v)}`);
 hint.textContent=noBudget.length?`Sin presupuesto este mes: ${noBudget.join(" · ")}. Pulsa una fila para ver sus movimientos.`:"Pulsa una fila para ver sus movimientos. Si te pasas, «Queda» sale en rojo con un +.";
}
function shiftBudgetMonth(dir){let m=bp.m+dir,y=bp.y;if(m<1){m=12;y--}if(m>12){m=1;y++}bp.y=y;bp.m=m;renderBudgets()}
// ---------- Rankings con el estilo de «Resumen por categoría»: tabla en PC y lista con icono en móvil ----------
// rows: {key,icon,ico (clase del círculo: g/i/v),name,sub (texto pequeño en móvil),amt,amtCls,bar:[ancho %,color],barText}
// cols (tabla de PC): {h,cell:r=>html,num,cls:r=>clase}; colBar() es la columna con la barra y su porcentaje.
const barHtml=(w,color)=>`<span class="cs-bar"><i style="width:${Math.max(1,Math.min(100,w)).toFixed(1)}%;background:${color}"></i></span>`;
const colName=h=>({h,cell:r=>`<span class="cat-cell">${r.icon}${escapeHtml(r.name)}</span>`});
const colBar=h=>({h,barCol:true,cell:r=>`<span class="cs-pct">${barHtml(...r.bar)}<span>${r.barText}</span></span>`});
const colAmt=h=>({h,num:true,cls:r=>r.amtCls||"",cell:r=>r.amt});
function renderRank(id,{rows,cols,total,empty,onClick}){
 const box=el(id);
 if(!rows.length){box.innerHTML=empty;return}
 const td=(c,html,cls="")=>`<td class="${c.barCol?"cs-pct-cell ":""}${c.num?"amount ":""}${cls}">${html}</td>`;
 const tag=onClick?'button type="button" class="mitem"':'div class="mitem static"',end=onClick?"button":"div";
 box.innerHTML=`<div class="mlist mobile-only">${total?`<div class="cs-head"><span>${total.label}</span><b>${total.amt}</b></div>`:""}${rows.map(r=>
   `<${tag} data-key="${r.key}"><span class="mico ${r.ico}">${r.icon}</span><span class="mtext"><b>${escapeHtml(r.name)}</b><small>${r.sub}</small>${barHtml(...r.bar)}</span><span class="amt ${r.amtCls||""}">${r.amt}</span></${end}>`).join("")}</div>`
  +`<div class="table-wrap desktop-only"><table class="cs-table"><thead><tr>${cols.map(c=>`<th${c.num?' class="amount"':c.barCol?' class="cs-center"':""}>${c.h}</th>`).join("")}</tr></thead><tbody>`
  +rows.map(r=>`<tr${onClick?` class="clickable" data-key="${r.key}" title="Ver movimientos"`:""}>${cols.map(c=>td(c,c.cell(r),c.cls?.(r))).join("")}</tr>`).join("")
  +(total?`<tr class="cs-total">${cols.map((c,i)=>td(c,total.cells[i]??"",i===cols.length-1?total.amtCls||"":"")).join("")}</tr>`:"")+`</tbody></table></div>`;
 if(onClick)box.querySelectorAll("[data-key]").forEach(n=>n.onclick=()=>onClick(n.dataset.key));
}
const emptyRank=text=>`<div class="empty-state"><svg class="ico" aria-hidden="true"><use href="#i-pie"/></svg><p>${text}</p></div>`;
const pctTxt=v=>v.toFixed(1).replace(".",",")+" %";

// Resumen por tipo (pestañas Gastos / Ingresos / Inversiones).
let sumType="Gasto";
const SUM_TYPE_UI={Gasto:{k:"g",cls:"negative",sign:"−",color:"var(--expense)",plural:"gastos"},Ingreso:{k:"i",cls:"positive",sign:"+",color:"var(--income)",plural:"ingresos"},"Inversión":{k:"v",cls:"inv",sign:"",color:"var(--investment)",plural:"inversiones"}};
function renderCategorySummary(){
 const movs=periodMovements(),totals=new Map(),counts=new Map(),typeTotals={Ingreso:0,Gasto:0,"Inversión":0};
 movs.forEach(m=>{totals.set(m.categoryId,(totals.get(m.categoryId)||0)+Number(m.amount));counts.set(m.categoryId,(counts.get(m.categoryId)||0)+1);typeTotals[m.type]+=Number(m.amount)});
 const t=SUM_TYPE_UI[sumType];
 const list=[...totals.entries()].map(([id,total])=>{const c=getCat(id);return{id,c,type:c?.type||"Gasto",total,count:counts.get(id)||0}}).filter(r=>r.type===sumType).sort((a,b)=>b.total-a.total);
 const n=list.reduce((s,r)=>s+r.count,0);
 el("subSummary").textContent=`${periodLabel()} · ${list.length} categoría${list.length===1?"":"s"} · ${intFmt.format(n)} movimiento${n===1?"":"s"}`;
 el("sumTypeToggle").querySelectorAll("button").forEach(b=>b.classList.toggle("active",b.dataset.sumtype===sumType));
 const rows=list.map(r=>{const pct=typeTotals[sumType]?r.total/typeTotals[sumType]*100:0;return{key:r.id,icon:catIconSvg(r.c),ico:t.k,name:r.c?.name||"Sin categoría",count:r.count,sub:`${pctTxt(pct)} · ${intFmt.format(r.count)} mov.`,bar:[pct,t.color],barText:pctTxt(pct),amt:`${t.sign}${euro.format(r.total)}`,amtCls:t.cls}});
 const totalAmt=`${t.sign}${euro.format(typeTotals[sumType])}`;
 renderRank("summaryRank",{rows,empty:emptyRank(`Sin ${t.plural} en este periodo.`),
  cols:[colName("Categoría"),colBar("% del total"),{h:"Movimientos",cls:()=>"muted",cell:r=>intFmt.format(r.count)},colAmt("Importe")],
  total:{label:`Total ${t.plural}`,amt:totalAmt,amtCls:t.cls,cells:[`Total ${t.plural}`,"",intFmt.format(n),totalAmt]},
  onClick:id=>{const r=periodRange();goToMovements({type:sumType,categoryId:id,from:r.from,to:r.to,label:periodLabel()})}});
}

// Distribución del patrimonio (sin deudas) y rentabilidad anualizada por activo.
function renderPatrimonyRank(){
 const assets=portfolioDistributionData(),ref=latestPortfolioReference(),total=assets[0]?.total||0;
 el("subPatrimony").textContent=assets.length?`Valor actual · actualizado ${formatDateTime(ref)}`:"Añade activos en Patrimonio para ver su distribución";
 const rows=assets.map(a=>{const asset=state.assets.find(x=>x.id===a.id);return{key:a.id,icon:assetIconSvg(asset),ico:"v",name:a.name,kind:asset?.type||"",sub:`${pct1(a.pct)} %${asset?.type?" · "+escapeHtml(asset.type):""}`,bar:[a.pct,"var(--investment)"],barText:pct1(a.pct)+" %",amt:euro.format(a.value)}});
 renderRank("patrimonyRank",{rows,empty:emptyRank("Sin activos con valor."),
  cols:[colName("Activo"),colBar("% del total"),{h:"Tipo",cls:()=>"muted",cell:r=>escapeHtml(r.kind)},colAmt("Valor")],
  total:{label:"Total patrimonio",amt:euro.format(total),cells:["Total patrimonio","","",euro.format(total)]}});
}
function renderReturnRank(){
 const data=state.assets.map(a=>({asset:a,name:a.name||"Activo",rate:isInvestmentAsset(a)?assetTotalReturn(a):null,invested:Number(a.invested||0),value:Number(a.value||0),since:assetInvestmentMovements(a)[0]?.date})).filter(x=>x.rate!==null&&Number.isFinite(x.rate)).sort((a,b)=>b.rate-a.rate);
 el("subReturn").textContent=data.length?"Ganancia sobre lo aportado en cada activo (rentabilidad total, sin anualizar)":"Necesito activos con cotización y capital aportado";
 const max=Math.max(...data.map(d=>Math.abs(d.rate)),1e-9),rateTxt=r=>`${r>=0?"+":""}${(r*100).toFixed(2).replace(".",",")} %`;
 const rows=data.map(d=>({key:d.asset.id,icon:assetIconSvg(d.asset),ico:d.rate>=0?"i":"g",name:d.name,d,sub:`${euro.format(d.invested)} → ${euro.format(d.value)}`,bar:[Math.abs(d.rate)/max*100,d.rate>=0?"var(--income)":"var(--expense)"],barText:rateTxt(d.rate),amt:rateTxt(d.rate),amtCls:d.rate>=0?"positive":"negative"}));
 renderRank("returnRank",{rows,empty:emptyRank("Sin datos de rentabilidad."),
  cols:[colName("Activo"),colBar("Rentabilidad"),{h:"Aportado",num:true,cls:()=>"muted",cell:r=>euro.format(r.d.invested)},{h:"Valor",num:true,cell:r=>euro.format(r.d.value)},{h:"Desde",num:true,cls:()=>"muted",cell:r=>r.d.since?formatDate(r.d.since):"—"}]});
}

// ---------- Gráficos (Chart.js) ----------
const charts={};
const FONT="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif";
function mountChart(id,config){
 const canvas=el(id);
 const {x,y}=config.options.scales;
 x.border={display:false};
 y.border={display:false};
 y.grid={color:tok("--border"),drawTicks:false};
 y.ticks={...y.ticks,maxTicksLimit:5,padding:8};
 if(charts[id])charts[id].destroy();
 charts[id]=new Chart(canvas,config);
 return charts[id];
}
function withAlpha(hex,a){return hex+Math.round(a*255).toString(16).padStart(2,"0")}
function pointerCursor(e,els){if(e?.native?.target)e.native.target.style.cursor=els.length?"pointer":"default"}
function pct1(v){return v.toFixed(1).replace(".",",")}
function drawMonthlyChart(){
 const p=selectedPeriod();let labels,rows,ranges,sub;
 if(p.mode==="all"){
   const f=firstMovementMonth(),now=new Date(),y0=f?f.y:now.getFullYear(),y1=Math.max(now.getFullYear(),...state.movements.map(m=>Number(m.date.slice(0,4))));
   labels=[];rows=[];ranges=[];
   for(let y=y0;y<=y1;y++){labels.push(String(y));rows.push(calcSummary(state.movements.filter(m=>Number(m.date.slice(0,4))===y)));ranges.push({from:`${y}-01-01`,to:`${y}-12-31`,label:`Año ${y}`})}
   sub=`Totales por año, ${y0} – ${y1}`;
 }else{
   let idx=months.map((_,i)=>i);
   const compact=isMobile()&&!monthlyShowAll;
   if(compact){const now=new Date(),endM=p.mode==="month"?p.month:(p.year===now.getFullYear()?now.getMonth()+1:12),startM=Math.max(1,endM-5);idx=[];for(let i=startM-1;i<endM;i++)idx.push(i)}
   labels=idx.map(i=>months[i].slice(0,3));rows=idx.map(i=>calcSummary(monthMovements(p.year,i+1)));ranges=idx.map(i=>({...monthRange(p.year,i+1),label:`${months[i]} ${p.year}`}));
   sub=compact?`${months[idx[0]]} – ${months[idx[idx.length-1]]} de ${p.year}${p.mode==="month"?", "+months[p.month-1].toLowerCase()+" resaltado":""}`:p.mode==="month"?`Los 12 meses de ${p.year}, con ${months[p.month-1].toLowerCase()} resaltado`:`Los 12 meses de ${p.year}`;
 }
 el("subMonthly").textContent=sub;
 el("monthlyToggle").hidden=p.mode==="all";el("monthlyToggle").textContent=monthlyShowAll?"Ver 6 meses":"Ver 12 meses";
 const sel=p.mode==="month"?labels.findIndex((_,i)=>ranges[i].from===monthRange(p.year,p.month).from):-1;
 // Resaltado: por defecto el mes elegido en el periodo; al pulsar una barra, solo esa barra (hasta cerrar su aviso o pulsar fuera).
 const shade=(color,i,dsi,hit)=>(hit?i===hit.index&&dsi===hit.datasetIndex:sel<0||i===sel)?color:withAlpha(color,0.35);
 const ds=(label,key,color,type)=>({label,data:rows.map(r=>r[key]),backgroundColor:rows.map((_,i)=>shade(color,i,DS_COLORS.indexOf(color),null)),borderRadius:6,_type:type,_color:color});
 const highlight=(chart,hit)=>{chart.data.datasets.forEach((d,dsi)=>{d.backgroundColor=rows.map((_,i)=>shade(d._color,i,dsi,hit))});chart.update("none")};
 const DS_COLORS=[colors.Ingreso,colors.Gasto,colors["Inversión"]];
 mountChart("monthlyChart",{type:"bar",data:{labels,datasets:[ds("Ingresos","income",colors.Ingreso,"Ingreso"),ds("Gastos","expense",colors.Gasto,"Gasto"),ds("Inversiones","investment",colors["Inversión"],"Inversión")]},
  options:{responsive:true,maintainAspectRatio:false,animation:{duration:250},interaction:{mode:"nearest",axis:"x",intersect:false}, // se acierta aunque la barra sea baja
   // La leyenda y el tooltip toman por defecto el color de la primera barra de cada serie, que puede estar atenuada o resaltada: se usa el color pleno.
   plugins:{legend:{labels:{usePointStyle:true,boxWidth:8,font:{family:FONT},generateLabels:chart=>Chart.defaults.plugins.legend.labels.generateLabels(chart).map(l=>{const c=chart.data.datasets[l.datasetIndex]._color;return{...l,fillStyle:c,strokeStyle:c}})}},
    tooltip:{callbacks:{label:c=>` ${c.dataset.label}: ${euro.format(c.parsed.y)}`,labelColor:c=>({borderColor:c.dataset._color,backgroundColor:c.dataset._color})}}},
   scales:{x:{grid:{display:false},ticks:{maxRotation:0,autoSkip:false}},y:{beginAtZero:true,ticks:{callback:axisMoney}}},
   onClick:(e,els,chart)=>{
    if(!els.length){highlight(chart,null);el("monthlyChart").closest(".panel").querySelector(".chart-pop")?.remove();return}
    const {datasetIndex,index}=els[0],r=ranges[index],ds=chart.data.datasets[datasetIndex];
    if(isTouch())highlight(chart,{datasetIndex,index});
    chartTap("monthlyChart",`${r.label} · ${ds.label}: ${euro.format(ds.data[index])}`,()=>goToMovements({type:ds._type,from:r.from,to:r.to,label:r.label}),()=>highlight(chart,null))},
   onHover:pointerCursor}});
}
function cumulativeSeries(){
 const f=firstMovementMonth();if(!f)return[];
 const now=new Date(),endY=now.getFullYear(),endM=now.getMonth()+1,out=[];let cum=0,y=f.y,m=f.m;
 while(y<endY||(y===endY&&m<=endM)){const s=calcSummary(monthMovements(y,m));cum+=s.income-s.expense;out.push({y,m,net:s.income-s.expense,cum});m++;if(m>12){m=1;y++}}
 return out;
}
function drawSavingsChart(){
 const p=selectedPeriod(),all=cumulativeSeries();
 const series=p.mode==="all"?all:all.filter(x=>x.y===p.year);
 el("subSavings").textContent=!all.length?"Sin movimientos todavía":p.mode==="all"?`Acumulado desde ${monthAbbr(all[0].y,all[0].m)} hasta hoy`:`Acumulado desde ${monthAbbr(all[0].y,all[0].m)}, mostrando ${p.year}`;
 const labels=series.map(x=>p.mode==="all"?`${months[x.m-1].slice(0,3)} ${String(x.y).slice(2)}`:months[x.m-1].slice(0,3));
 const sel=p.mode==="month"?series.findIndex(x=>x.m===p.month):-1;
 // Punto resaltado: el mes del periodo; al pulsar uno, ese (hasta cerrar su aviso o pulsar fuera de la línea).
 const radius=hit=>series.map((_,i)=>i===(hit??sel)?6:series.length>40?0:3),pointColor=hit=>series.map((_,i)=>i===(hit??sel)?colors["Inversión"]:tok("--chart-neutral"));
 const highlight=(chart,hit)=>{const d=chart.data.datasets[0];d.pointRadius=radius(hit);d.pointBackgroundColor=pointColor(hit);chart.update("none")};
 mountChart("savingsChart",{type:"line",data:{labels,datasets:[{label:"Ahorro acumulado",data:series.map(x=>x.cum),borderColor:tok("--chart-neutral"),backgroundColor:withAlpha(tok("--chart-neutral"),0.08),fill:true,tension:0.25,pointRadius:radius(null),pointHoverRadius:6,pointBackgroundColor:pointColor(null)}]},
  options:{responsive:true,maintainAspectRatio:false,animation:{duration:250},interaction:{mode:"index",intersect:false},
   plugins:{legend:{display:false},tooltip:{callbacks:{title:items=>{const x=series[items[0].dataIndex];return `${months[x.m-1]} ${x.y}`},label:c=>{const x=series[c.dataIndex];return[` Acumulado: ${euro.format(x.cum)}`,` Este mes: ${x.net>=0?"+":""}${euro.format(x.net)}`]}}}},
   scales:{x:{grid:{display:false}},y:{ticks:{callback:axisMoney}}},
   onClick:(e,els,chart)=>{
    if(!els.length){highlight(chart,null);el("savingsChart").closest(".panel").querySelector(".chart-pop")?.remove();return}
    const i=els[0].index,x=series[i],r=monthRange(x.y,x.m),lbl=`${months[x.m-1]} ${x.y}`;
    if(isTouch())highlight(chart,i);
    chartTap("savingsChart",`${lbl} · acumulado ${euro.format(x.cum)} (${x.net>=0?"+":""}${euro.format(x.net)} este mes)`,()=>goToMovements({from:r.from,to:r.to,label:lbl}),()=>highlight(chart,null))},
   onHover:pointerCursor}});
}
function drawNetWorthChart(){
 if(typeof Chart==="undefined")return;
 const all=state.meta?.netWorthHistory||[],series=all;
 showChartCanvas("netWorthChart");const box=chartBoxFor("netWorthChart");let note=box.parentElement.querySelector(".empty-state");
 if(series.length<2){
   if(charts.netWorthChart){charts.netWorthChart.destroy();delete charts.netWorthChart}
   box.style.display="none";
   if(!note){note=document.createElement("div");note.className="empty-state";box.after(note)}
   const n=all.length,msg=n===0?"Se irá dibujando a medida que se sincronicen cotizaciones y registres movimientos.":"Hoy se ha guardado el primer punto. A partir de mañana, con dos días o más, aparecerá la línea.";
   note.innerHTML=`<svg class="ico" aria-hidden="true"><use href="#i-trend"/></svg><p>${msg}</p>`;
   el("subNetWorth").textContent=n===0?"Todavía sin histórico":n===1?`1 punto guardado (${formatDate(all[0].date)})`:`${intFmt.format(n)} puntos guardados desde ${formatDate(all[0].date)}`;return;
 }
 if(note)note.remove();box.style.display="";
 const first=series[0],last=series[series.length-1],delta=last.value-first.value;
 const investmentColor=tok("--investment");
 el("subNetWorth").textContent=`${formatDate(first.date)} – ${formatDate(last.date)} · ${delta>=0?"+":""}${euro.format(delta)} desde el primer punto`;
 const labels=series.map(x=>series.length>180?`${months[Number(x.date.slice(5,7))-1].slice(0,3)} ${x.date.slice(2,4)}`:`${x.date.slice(8,10)}/${x.date.slice(5,7)}`);
 Chart.defaults.color=tok("--muted");
 mountChart("netWorthChart",{type:"line",data:{labels,datasets:[
   {label:"Patrimonio total",data:series.map(x=>x.value),borderColor:tok("--chart-neutral"),backgroundColor:withAlpha(tok("--chart-neutral"),0.08),fill:true,tension:0.25,pointRadius:series.length>60?0:2,pointHoverRadius:6},
   {label:"Fondos (valor)",data:series.map(x=>x.funds),borderColor:investmentColor,backgroundColor:"transparent",tension:0.25,pointRadius:series.length>60?0:2,pointHoverRadius:6},
   {label:"Fondos (aportado)",data:series.map(x=>x.invested),borderColor:investmentColor,borderDash:[5,4],backgroundColor:"transparent",tension:0.25,pointRadius:0}]},
  options:{responsive:true,maintainAspectRatio:false,animation:{duration:250},interaction:{mode:"index",intersect:false},
   plugins:{legend:{labels:{usePointStyle:true,boxWidth:8,font:{family:FONT}}},tooltip:{callbacks:{title:items=>formatDate(series[items[0].dataIndex].date),label:c=>` ${c.dataset.label}: ${euro.format(c.parsed.y)}`}}},
   scales:{x:{grid:{display:false},ticks:{maxRotation:0,autoSkip:true,maxTicksLimit:8}},y:{ticks:{callback:axisMoney}}}}});
}
function renderCharts(){
 if(typeof Chart==="undefined"){document.querySelectorAll(".chart-sub").forEach(n=>n.textContent="No se ha podido cargar la librería de gráficos (sin conexión).");return}
 // Colores de los gráficos según el tema activo (claro u oscuro)
 colors.Ingreso=tok("--income");colors.Gasto=tok("--expense");colors["Inversión"]=tok("--investment");
 Chart.defaults.color=tok("--muted");Chart.defaults.borderColor=tok("--border");Chart.defaults.font.family=FONT;
 drawMonthlyChart();drawSavingsChart();
}

// ---------- Móvil: utilidades, hoja rápida de alta, selector compacto, listas de barras ----------
function isMobile(){return window.matchMedia("(max-width:1200px), (max-width:1366px) and (any-hover:none)").matches}
function isTouch(){return window.matchMedia("(hover: none)").matches}
let toastTimer=null;
function toast(msg,persistent=false){
 const t=el("toast");
 if(saveNotificationsEnabled&&remoteSaveFailed){msg="Error al guardar";persistent=true}
 else if(saveNotificationsEnabled&&(remoteSaveTimer||pendingRemoteSaves.size)){
   msg=waitingForConnection||navigator.onLine===false?"Pendiente de conexión":"Guardando…";
   persistent=true;
 }
 t.hidden=false;
 if(t.textContent!==msg)t.textContent=msg;
 clearTimeout(toastTimer);
 if(!persistent)toastTimer=setTimeout(()=>{t.hidden=true},2200);
}
function parseAmount(s){let t=String(s||"").trim().replace(/[\s€]/g,"");if(t.includes(".")&&t.includes(","))t=t.replace(/\./g,"").replace(",",".");else if(t.includes(","))t=t.replace(",",".");return t?Number(t):NaN}

const qs={editId:null,initialValues:""};
function quickMovementType(){return el("qsType").querySelector("input:checked").value}
function categoryUsage(type){const c=new Map();state.movements.forEach(m=>{if(m.type===type)c.set(m.categoryId,(c.get(m.categoryId)||0)+1)});return c}
function qsCategories(){const type=quickMovementType(),usage=categoryUsage(type);return state.categories.filter(c=>c.type===type).sort((a,b)=>(usage.get(b.id)||0)-(usage.get(a.id)||0)||a.name.localeCompare(b.name,"es"))}
function setQsCategoryOptionsOpen(open){
 el("qsCategoryToggle").setAttribute("aria-expanded",String(open));
 el("qsCategoryOptions").hidden=!open;
 if(open){
   el("qsCategorySearch").value="";
   filterQsCategoryOptions();
   el("qsCategoryResults").scrollTop=0;
 }
}
function filterQsCategoryOptions(){
 const query=normText(el("qsCategorySearch").value.trim());
 let visible=0;
 for(const option of el("qsCategoryResults").querySelectorAll("button")){
   option.hidden=!option.dataset.search.includes(query);
   if(!option.hidden)visible++;
 }
 el("qsCategoryEmpty").hidden=visible>0;
}
function selectQsCategory(category){
 el("qsCategory").value=category?.id||"";
 el("qsCategoryValue").innerHTML=category
   ?`${catIconSvg(category)}<span>${escapeHtml(category.name)}</span>`
   :"<span>Crea una categoría de este tipo</span>";
}
function renderQsCategories(selectedId){
 const categories=qsCategories(),selected=categories.find(c=>c.id===selectedId)||categories[0];
 const options=el("qsCategoryResults");
 setQsCategoryOptionsOpen(false);
 el("qsCategorySearch").value="";
 selectQsCategory(selected);
 el("qsCategoryToggle").disabled=!selected;
 options.replaceChildren();
 for(const category of categories){
   const option=document.createElement("button");
   option.type="button";
   option.className="movement-category-option";
   option.dataset.search=normText(category.name);
   option.setAttribute("aria-pressed",String(category===selected));
   option.innerHTML=`${catIconSvg(category)}<span>${escapeHtml(category.name)}</span>`;
   option.onclick=()=>{
     if(el("qsCategory").value!==category.id)renderQsCategories(category.id);
     else setQsCategoryOptionsOpen(false);
     el("qsCategoryToggle").focus({preventScroll:true});
   };
   options.append(option);
 }
 filterQsCategoryOptions();
 updateQsInvest(true);
}
function updateQsInvest(reset){
 const categoryId=el("qsCategory").value,compatible=state.assets.filter(isInvestmentAsset);
 const show=investmentCategoryUsesUnits(quickMovementType(),categoryId,compatible);
 el("qsInvest").hidden=!show;
 if(!show)return;
 renderInvestmentAssetSelect("qsAsset",categoryId,compatible,reset);
 updateUnitsHint("qsAmount","qsAsset","qsUnits","qsUnitsHint");
}
function updateDescSuggestions(){
 const seen=new Set(),out=[];
 [...state.movements].sort((a,b)=>b.date.localeCompare(a.date)).forEach(m=>{const d=(m.description||"").trim();if(d&&!seen.has(d.toLowerCase())){seen.add(d.toLowerCase());out.push(d)}});
 el("qsDescList").innerHTML=out.slice(0,40).map(d=>`<option value="${escapeHtml(d)}">`).join("");
}
function syncQuickDateButtons(){
 const date=el("qsDate").value,today=todayISO();
 el("quickSheet").querySelectorAll("[data-day]").forEach(b=>{
   b.setAttribute("aria-pressed",String(date===addDaysISO(today,Number(b.dataset.day))));
 });
}
function quickMovementFormValues(){
 return JSON.stringify({
   amount:el("qsAmount").value,
   type:quickMovementType(),
   description:el("qsDesc").value,
   category:el("qsCategory").value,
   date:el("qsDate").value,
   account:el("qsAccountWrap").hidden?"":el("qsAccount").value,
   asset:el("qsInvest").hidden?"":el("qsAsset").value,
   units:el("qsInvest").hidden?"":el("qsUnits").value
 });
}
function fillQuickMovementForm(movement){
 qs.editId=movement?.id||null;
 el("qsTitle").textContent=movement?"Editar movimiento":"Nuevo movimiento";
 el("qsDelete").hidden=!movement;el("qsSaveMore").hidden=!!movement;el("qsSave").textContent=movement?"Guardar cambios":"Guardar movimiento";
 el("qsAmount").value=movement?String(movement.amount).replace(".",","):"";
 el("qsDesc").value=movement?movement.description:"";
 el("qsDate").value=movement?movement.date:todayISO();
 syncQuickDateButtons();
 el("qsUnits").value=movement?.units?String(movement.units).replace(".",","):"";
 const types=[...el("qsType").querySelectorAll("input")];
 const selectedType=types.find(input=>input.value===movement?.type)||types[0];
 selectedType.checked=true;
 el("qsAsset").replaceChildren();
 renderQsCategories(movement?.categoryId);
 if(movement?.assetId&&[...el("qsAsset").options].some(option=>option.value===movement.assetId)){el("qsAsset").value=movement.assetId;updateUnitsHint("qsAmount","qsAsset","qsUnits","qsUnitsHint")}
 renderAccountSelect("qsAccount","qsAccountWrap",movement?(movementAccountId(movement)||NO_ACCOUNT):(defaultAccount()?.id||NO_ACCOUNT));
 updateQuickAccountHint();
 updateDescSuggestions();
 qs.initialValues=quickMovementFormValues();
}
function openQuickSheet(movement){
 sheetSession++;
 fillQuickMovementForm(movement);
 const sheet=el("quickSheet"),backdrop=el("sheetBackdrop");
 clearTimeout(sheetCloseTimer);sheet.style.transform="";sheet.classList.remove("dragging");
 sheetOpener=document.activeElement;
 backdrop.hidden=false;sheet.hidden=false;document.body.style.overflow="hidden";
 sheet.querySelector(".movement-editor-fields").scrollTop=0;
 resizeMovementEditor();
 void sheet.offsetHeight; // fuerza el reflow para que la transición de entrada se ejecute desde display:none
 backdrop.classList.add("open");sheet.classList.add("open");
 el("qsAmount").focus({preventScroll:true});
 syncBackTrap();
}
let sheetCloseTimer=null,sheetOpener=null,editorScrollFrame=0,sheetSession=0,discardConfirmationPending=false;
function keepMovementFieldVisible(){
 if(!isMobile()||!sheetIsOpen())return;
 cancelAnimationFrame(editorScrollFrame);
 editorScrollFrame=requestAnimationFrame(()=>{
   const field=document.activeElement,fields=el("quickSheet").querySelector(".movement-editor-fields");
   if(!sheetIsOpen()||!field?.matches("input:not([type=hidden]),select")||!fields.contains(field))return;
   const bounds=fields.getBoundingClientRect(),input=field.getBoundingClientRect(),gap=8;
   if(input.bottom>bounds.bottom-gap)fields.scrollTop+=input.bottom-bounds.bottom+gap;
   else if(input.top<bounds.top+gap)fields.scrollTop+=input.top-bounds.top-gap;
 });
}
function resizeMovementEditor(){
 const viewport=window.visualViewport,sheet=el("quickSheet");
 if(!viewport||!isMobile()||sheet.hidden)return;
 const bottom=Math.max(0,window.innerHeight-viewport.height-viewport.offsetTop);
 sheet.style.setProperty("--movement-keyboard-offset",`${bottom}px`);
 sheet.style.setProperty("--movement-visible-height",`${Math.max(0,viewport.height-8)}px`);
 keepMovementFieldVisible();
}
async function requestCloseQuickSheet(){
 if(!sheetIsOpen()||discardConfirmationPending)return;
 if(quickMovementFormValues()===qs.initialValues){closeQuickSheet();return}
 const session=sheetSession,dialog=el("movementDiscardDialog");
 discardConfirmationPending=true;
 const discard=await new Promise(resolve=>{
   dialog.returnValue="";
   dialog.addEventListener("close",()=>{
     const confirmed=dialog.returnValue==="discard";
     dialog.returnValue="";
     resolve(confirmed);
   },{once:true});
   dialog.showModal();
 });
 discardConfirmationPending=false;
 if(session!==sheetSession)return;
 if(discard)closeQuickSheet();
 else syncBackTrap();
}
function closeQuickSheet(){
 const sheet=el("quickSheet"),backdrop=el("sheetBackdrop");
 sheetSession++;
 if(el("movementDiscardDialog").open)el("movementDiscardDialog").close("cancel");
 qs.editId=null;document.body.style.overflow="";
 if(sheet.hidden)return;
 sheet.classList.remove("open","dragging");backdrop.classList.remove("open");sheet.style.transform="";
 if(sheet.contains(document.activeElement))document.activeElement.blur();
 sheetOpener?.focus({preventScroll:true});
 sheetOpener=null;
 clearTimeout(sheetCloseTimer);
 sheetCloseTimer=setTimeout(()=>{sheet.hidden=true;backdrop.hidden=true},160); // espera la animación de salida (más corta que la de entrada)
 syncBackTrap();
}
// Deslizar hacia abajo desde el asa o la cabecera cierra la hoja (el botón × sigue disponible; el gesto no es el único camino).
function enableSheetSwipe(){
 const sheet=el("quickSheet");let startY=null,dy=0;
 const start=e=>{if(!isMobile())return;startY=e.touches[0].clientY;dy=0;sheet.classList.add("dragging")};
 const move=e=>{if(startY===null)return;dy=Math.max(0,e.touches[0].clientY-startY);sheet.style.transform=`translate(-50%,${dy}px)`};
 const end=()=>{if(startY===null)return;startY=null;sheet.classList.remove("dragging");sheet.style.transform="";if(dy>60)requestCloseQuickSheet()};
 [el("sheetHandle"),el("sheetHead")].forEach(n=>{n.addEventListener("touchstart",start,{passive:true});n.addEventListener("touchmove",move,{passive:true});n.addEventListener("touchend",end);n.addEventListener("touchcancel",end)});
}
function quickSave(keepOpen){
 const amount=parseAmount(el("qsAmount").value),description=el("qsDesc").value.trim(),date=el("qsDate").value,type=quickMovementType(),categoryId=el("qsCategory").value;
 const usesUnits=investmentCategoryUsesUnits(type,categoryId),assetId=usesUnits?el("qsAsset").value:"",units=usesUnits?parseAmount(el("qsUnits").value):0,accountId=el("qsAccountWrap").hidden?"":el("qsAccount").value;
 const wasEdit=!!qs.editId;
 const err=persistMovement({date,type,categoryId,description,amount,usesUnits,assetId,units,accountId},qs.editId);
 if(err)return uiError(err);
 toast(wasEdit?"Cambios guardados":`${type} guardado: ${euro.format(amount)}`);
 if(!keepOpen)closeQuickSheet();
 fillQuickMovementForm(null);
 if(keepOpen){
   el("quickSheet").querySelector(".movement-editor-fields").scrollTop=0;
   el("qsAmount").focus({preventScroll:true});
   keepMovementFieldVisible();
 }
}
async function quickDelete(){
 const id=qs.editId;
 if(!id||!(await uiConfirm("Esta acción no se puede deshacer.",{title:"¿Eliminar este movimiento?",danger:true,confirmText:"Eliminar"})))return;
 deleteMovementById(id);
 if(qs.editId===id)closeQuickSheet();
 toast("Movimiento eliminado");
}

function syncDashboardPeriod(){
 const p=selectedPeriod();
 el("dashboardPeriodLabel").textContent=p.mode==="month"?`${months[p.month-1]} ${p.year}`:p.mode==="year"?String(p.year):"Todo el histórico";
 el("periodPrev").disabled=el("periodNext").disabled=p.mode==="all";
}
function ensureYearOption(y){const sel=el("yearFilter");if(![...sel.options].some(o=>Number(o.value)===y)){const o=document.createElement("option");o.value=y;o.textContent=y;sel.appendChild(o);[...sel.options].sort((a,b)=>Number(b.value)-Number(a.value)).forEach(o=>sel.appendChild(o))}}
function shiftPeriod(dir){
 const p=selectedPeriod();if(p.mode==="all")return;
 if(p.mode==="month"){let m=p.month+dir,y=p.year;if(m<1){m=12;y--}if(m>12){m=1;y++}ensureYearOption(y);el("yearFilter").value=y;el("monthFilter").value=m}
 else{ensureYearOption(p.year+dir);el("yearFilter").value=p.year+dir}
 updatePeriodControls();renderAll();
}

// Popover táctil de los gráficos.
function chartBoxFor(id){return el(id).closest(".chart-box")}
function showChartCanvas(id){chartBoxFor(id).style.display=""}
function chartTap(id,text,action,onClose){
 if(!isTouch()){action();return}
 const panel=el(id).closest(".panel");let pop=panel.querySelector(".chart-pop");
 if(!pop){pop=document.createElement("div");pop.className="chart-pop";chartBoxFor(id).after(pop)}
 pop.innerHTML=`<span>${escapeHtml(text)}</span><span><button type="button" class="secondary small" data-go>Ver movimientos</button> <button type="button" class="secondary small" data-x aria-label="Cerrar">×</button></span>`;
 pop.querySelector("[data-go]").onclick=()=>{pop.remove();action()};pop.querySelector("[data-x]").onclick=()=>{pop.remove();onClose?.()};
}
let monthlyShowAll=false;

function showPage(name,scrollBehavior="smooth"){
 currentPage=name;
 document.querySelectorAll(".sync-control").forEach(control=>{control.open=false});
 document.querySelectorAll(".page").forEach(p=>p.classList.toggle("active",p.id==="page-"+name));
 const navName=SUBPAGES.includes(name)?"more":name;
 document.querySelectorAll("[data-page]").forEach(b=>{
   const inNav=!!b.closest(".mobile-nav"),active=b.dataset.page===name||(inNav&&b.dataset.page===navName);
   b.classList.toggle("active",active);
   if(b.closest("nav")){if(active)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current")}
 });
 window.scrollTo({top:0,behavior:scrollBehavior});
 if(name==="dashboard"){layoutDashboardCards();setTimeout(renderCharts,20)}
 if(name==="assets")setTimeout(drawNetWorthChart,20);
 if(name==="settings")refreshPushUI();
 if(name==="reconcile"){renderReconcileAccounts();renderReconcile()}
 syncBackTrap();
}
// ---------- Botón "atrás" (Android y navegador) ----------
// Las secciones no son páginas distintas: sin esto, "atrás" sacaba de la app (y Firefox Android dejaba la pantalla en negro).
// Mientras haya algo a lo que volver (otra sección, la hoja de alta o un diálogo) se mantiene una entrada de historial
// extra {finanzasBack:1}; al pulsar "atrás" el navegador la consume y la app decide a dónde vuelve. En Inicio y sin nada
// abierto no hay entrada extra, así que "atrás" sale de la app como siempre.
let currentPage="dashboard",ignoreNextPop=false;
const SUBPAGES=["categories","recurring","settings","budget","goals","reconcile"];
function sheetIsOpen(){return el("quickSheet").classList.contains("open")}
function needsBackTrap(){return !document.querySelector(".app").hidden&&(currentPage!=="dashboard"||sheetIsOpen())}
function syncBackTrap(){
 const trapped=history.state?.finanzasBack===1;
 if(needsBackTrap()&&!trapped)history.pushState({finanzasBack:1},"");
 else if(!needsBackTrap()&&trapped){ignoreNextPop=true;history.back()} // p. ej. al pulsar "Inicio": quita la entrada sobrante
}
window.addEventListener("popstate",()=>{
 if(ignoreNextPop){ignoreNextPop=false;return}
 if(el("movementDiscardDialog").open){el("movementDiscardDialog").close("cancel");syncBackTrap()}
 else if(window.Swal?.isVisible()){Swal.close();syncBackTrap()}
 else if(document.querySelector(".chart-pop")){document.querySelectorAll(".chart-pop").forEach(p=>p.remove());syncBackTrap()}
 else if(sheetIsOpen())requestCloseQuickSheet();
 else if(currentPage!=="dashboard")showPage(SUBPAGES.includes(currentPage)&&isMobile()?"more":"dashboard");
});
// Si el navegador restaura la página desde su caché al volver (bfcache), los lienzos de los gráficos pueden quedar vacíos.
window.addEventListener("pageshow",e=>{if(!e.persisted)return;if(el("page-dashboard").classList.contains("active"))renderCharts();if(el("page-assets").classList.contains("active"))drawNetWorthChart();refreshFirebaseState();checkPendingRecurring()});
function exportData(){
 const blob=new Blob([JSON.stringify(state,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=`mis-finanzas-${todayISO()}.json`;a.click();URL.revokeObjectURL(url);
}
async function exportRecovery(){
 try{
   const entry=await recoveryEntry(currentUser.uid);
   const blob=new Blob([JSON.stringify(entry,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");
   a.href=url;a.download=`mis-finanzas-recuperacion-${todayISO()}.json`;a.click();URL.revokeObjectURL(url);
 }catch{uiError("No se han podido leer las copias locales.")}
}
function importData(file){
 if(!file)return;const r=new FileReader();r.onload=()=>{try{const data=JSON.parse(r.result);if(!Array.isArray(data?.assets)||!Array.isArray(data?.movements)||!Array.isArray(data?.categories))throw new Error("Formato no válido");state=normalizeState(data);markDataUpdate("movement+portfolio");saveState();updateYearOptions();generateRecurring(false);renderAll();updateMarketPrices(false);uiAlert("Datos importados correctamente.",{icon:"success",title:"Importación"})}catch{uiError("Archivo no válido.","Importación")}};r.readAsText(file);
}
async function clearAll(){if(!(await uiConfirm("Se borrarán movimientos, categorías, recurrentes y patrimonio de tu cuenta. Exporta antes una copia.",{title:"¿Borrar todos los datos?",danger:true,confirmText:"Borrar todo"})))return;state=defaultState();saveState();setupPeriodSelectors();renderAll()}
function renderMaturities(){
 const panel=el("maturityPanel");if(!panel)return;
 const items=upcomingEvents();
 panel.hidden=!items.length;if(!items.length){panel.innerHTML="";return}
 panel.innerHTML=`<h2>Próximos vencimientos</h2><div class="event-list">${items.map(x=>`<button type="button" class="event-row" ${x.assetId?`data-asset-detail="${escapeHtml(x.assetId)}"`:`data-page-link="recurring"`}>
   <span class="event-date"><b>${formatDate(x.date)}</b><small>${inTimeText(x.date)}</small></span>
   <span><b>${escapeHtml(x.title)}</b><small>${escapeHtml(x.sub)}</small></span>
   <svg class="ico sm" aria-hidden="true"><use href="#i-caret-right"/></svg></button>`).join("")}</div>`;
 panel.querySelectorAll("[data-asset-detail]").forEach(b=>b.onclick=()=>showAssetDetail(b.dataset.assetDetail));
 panel.querySelectorAll("[data-page-link]").forEach(b=>b.onclick=()=>showPage(b.dataset.pageLink));
}

// ---------- Objetivos de ahorro (hucha formada por activos) ----------
// goal: {id,name,target?,targetDate?,expectedReturn?,assetIds:[],createdAt}. Lo ahorrado es la suma del valor de sus activos;
// la aportación mensual, la de los recurrentes de Inversión que van a esos activos (hasta su último pago, si lo tienen).
let editingGoalId=null;
function renderGoals(){
 const list=el("goalList");if(!list)return;
 const goals=state.goals||[];
 list.innerHTML=goals.length?goals.map(g=>{
   const st=goalStatus(g),as=goalAssets(g),key=escapeHtml(g.id);
   const color=st.done?"var(--income)":"var(--investment, #3b82f6)";
   return `<div class="panel goal-card section-gap">
     <div class="goal-head"><h2>${escapeHtml(g.name)}</h2><div class="actions">${iconBtn("secondary",`data-editgoal="${key}"`,"i-pencil","Editar")}${iconBtn("danger",`data-delgoal="${key}"`,"i-trash","Borrar")}</div></div>
     <div class="goal-amount"><strong>${euro.format(st.current)}</strong>${st.target?`<span class="muted"> de ${euro.format(st.target)}</span>`:""}</div>
     ${st.target?`<div class="goal-bar">${barHtml(st.pct,color)}<span>${st.pct.toFixed(0)} %</span></div>`:""}
     <div class="goal-stats">
       <div><small>Aportas al mes</small><b>${euro.format(st.monthly)}</b></div>
       <div><small>Rentabilidad supuesta</small><b>${fmtRate(Math.round(st.ret*100)/100)}</b></div>
       ${st.target&&!st.done?`<div><small>Te faltan</small><b>${euro.format(Math.max(0,st.target-st.current))}</b></div>`:""}
     </div>
     <p class="asset-detail-source">${st.lines.join("<br>")}</p>
     ${st.changes.length?`<p class="asset-detail-source">Cambios previstos en las aportaciones: ${st.changes.join("; ")}.</p>`:""}
     <p class="goal-assets-line">${as.length?as.map(a=>`<span class="chip">${escapeHtml(a.name)} · ${euro.format(a.value||0)}</span>`).join(""):'<span class="muted">Sin activos: edita el objetivo y elige los que forman la hucha.</span>'}</p>
   </div>`}).join(""):`<div class="panel empty">Aún no tienes objetivos. Crea uno abajo: por ejemplo «Entrada del piso» con Trade Republic y tu fondo de renta fija.</div>`;
 list.querySelectorAll("[data-editgoal]").forEach(b=>b.onclick=()=>editGoal(b.dataset.editgoal));
 list.querySelectorAll("[data-delgoal]").forEach(b=>b.onclick=async()=>{
   const g=(state.goals||[]).find(x=>x.id===b.dataset.delgoal);if(!g)return;
   if(!(await uiConfirm("Los activos y movimientos no se tocan.",{title:`¿Borrar el objetivo «${escapeHtml(g.name)}»?`,danger:true,confirmText:"Borrar"})))return;
   state.goals=state.goals.filter(x=>x.id!==g.id);if(editingGoalId===g.id)cancelGoalEdit();saveState();renderAll();
 });
 renderGoalAssetChoices();
}
function renderGoalAssetChoices(selected){
 const box=el("gAssets");if(!box)return;
 const keep=selected||new Set([...box.querySelectorAll("input:checked")].map(i=>i.value));
 box.innerHTML=state.assets.filter(a=>!isDebt(a)).map(a=>`<label class="pref-row"><input type="checkbox" value="${escapeHtml(a.id)}"${keep.has(a.id)?" checked":""}><span>${escapeHtml(a.name)}<small>${escapeHtml(a.type)} · ${euro.format(a.value||0)}</small></span></label>`).join("")||'<span class="muted">Primero añade activos en Patrimonio.</span>';
}
function editGoal(id){
 const g=(state.goals||[]).find(x=>x.id===id);if(!g)return;
 editingGoalId=id;
 el("gName").value=g.name;el("gTarget").value=g.target?String(g.target).replace(".",","):"";el("gDate").value=g.targetDate||"";
 el("gReturn").value=g.expectedReturn===undefined||g.expectedReturn===null||g.expectedReturn===""?"":String(g.expectedReturn).replace(".",",");
 renderGoalAssetChoices(new Set(g.assetIds||[]));
 el("goalFormTitle").textContent="Editar objetivo";el("saveGoal").textContent="Guardar cambios";el("cancelGoal").hidden=false;
 el("goalFormDetails").open=true;el("goalFormDetails").scrollIntoView({behavior:"smooth",block:"start"});
}
function cancelGoalEdit(){
 editingGoalId=null;["gName","gTarget","gDate","gReturn"].forEach(i=>el(i).value="");renderGoalAssetChoices(new Set());
 el("goalFormTitle").textContent="Nuevo objetivo";el("saveGoal").textContent="Crear objetivo";el("cancelGoal").hidden=true;
}
function saveGoal(){
 const name=el("gName").value.trim(),targetTxt=el("gTarget").value.trim(),targetDate=el("gDate").value,retTxt=el("gReturn").value.trim();
 const target=targetTxt===""?0:Number(targetTxt.replace(/\./g,"").replace(",","."));
 const ret=retTxt===""?null:parseRate(retTxt);
 const assetIds=[...el("gAssets").querySelectorAll("input:checked")].map(i=>i.value);
 if(!name)return uiError("Ponle un nombre al objetivo.");
 if(!Number.isFinite(target)||target<0)return uiError("El importe objetivo no es válido.");
 if(retTxt!==""&&ret===null)return uiError("La rentabilidad debe ser un porcentaje entre 0 y 100 (p. ej. 5).");
 if(!assetIds.length)return uiError("Elige al menos un activo que forme la hucha.");
 state.goals=state.goals||[];
 const data={name,assetIds};if(target)data.target=target;if(targetDate)data.targetDate=targetDate;if(ret!==null)data.expectedReturn=ret;
 const editing=editingGoalId&&state.goals.find(x=>x.id===editingGoalId);
 if(editing){for(const k of ["target","targetDate","expectedReturn"])delete editing[k];Object.assign(editing,data);toast("Objetivo actualizado")}
 else{state.goals.push({id:uuid(),...data,createdAt:todayISO()});toast("Objetivo creado")}
 cancelGoalEdit();el("goalFormDetails").open=false;saveState();renderAll();
}

// Al poner a mano el saldo real de una cuenta corriente: compara con lo calculado y avisa solo si la diferencia es importante.
function reportBalanceDifference(asset,before,real){
 const diff=Math.round((real-before)*100)/100,limit=reconcileThreshold();
 if(Math.abs(diff)<0.005)return toast("Saldo actualizado: cuadra con lo apuntado");
 if(Math.abs(diff)<limit)return toast(`Saldo actualizado · diferencia de ${euro.format(diff)} (menos de ${euro.format(limit)})`);
 uiAlert(`El banco dice ${euro.format(real)} y la app calculaba ${euro.format(before)}: ${diff>0?"tienes":"te faltan"} ${euro.format(Math.abs(diff))} ${diff>0?"más":""} de lo apuntado. Puede que falte algún movimiento grande. Si quieres verlo, en «Cuadrar con el banco» puedes subir el extracto y la app te dirá cuáles.`,{icon:"warning",title:"Diferencia con lo apuntado"});
}
let xlsxLoading=null;
function loadXlsx(){
 if(window.XLSX)return Promise.resolve(window.XLSX);
 return xlsxLoading||=new Promise((ok,ko)=>{const s=document.createElement("script");s.src="vendor/xlsx.full.min.js";s.onload=()=>ok(window.XLSX);s.onerror=()=>{xlsxLoading=null;ko(new Error("No se ha podido cargar el lector de Excel (¿sin conexión?)."))};document.head.append(s)});
}
async function readBankFile(file){
 if(!file)return;
 el("rcResult").innerHTML='<div class="inline-note">Leyendo el extracto…</div>';
 try{
   const XLSX=await loadXlsx(),wb=XLSX.read(await file.arrayBuffer(),{type:"array"});
   const rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true,defval:""});
   rc.rows=parseBankSheet(rows);rc.file=file.name;
   // Saldo del extracto: el de la fila más reciente (los bancos ordenan de más nuevo a más antiguo; si no, el último).
   const withBal=rc.rows.filter(x=>x.balance!==null);
   const newest=withBal.length?(withBal[0].date>=withBal.at(-1).date?withBal[0]:withBal.at(-1)):null;
   rc.balance=newest?.balance??null;rc.balanceDate=rc.rows.reduce((m,x)=>x.date>m?x.date:m,rc.rows[0].date);
   renderReconcile();
 }catch(err){rc.rows=null;el("rcResult").innerHTML=`<div class="inline-note">${escapeHtml(err.message||String(err))}</div>`}
 finally{el("rcFile").value=""}
}
function renderReconcileAccounts(){
 const sel=el("rcAccount");if(!sel)return;const want=sel.value;
 const accs=movementAccounts().filter(a=>isCurrentAccount(a)).concat(movementAccounts().filter(a=>!isCurrentAccount(a)));
 sel.innerHTML=accs.map(a=>`<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)}</option>`).join("");
 if(want&&accs.some(a=>a.id===want))sel.value=want;else if(defaultAccount())sel.value=defaultAccount().id;
}
function renderReconcile(){
 const box=el("rcResult");if(!box||!rc.rows)return;
 const acc=state.assets.find(a=>a.id===el("rcAccount").value);if(!acc){box.innerHTML="";return}
 const min=Math.max(0,Number(String(el("rcMin").value).replace(",","."))||0),skipHucha=el("rcSkipHucha").checked;
 const rows=rc.rows.filter(x=>!(skipHucha&&/hucha|redondeo/i.test(x.concept)));
 const {bankOnly,appOnly,matched,similar}=reconcileMatch(acc,rows);
 const big=bankOnly.filter(x=>Math.abs(x.amount)>=min),bigApp=appOnly.filter(m=>Math.abs(m.amount)>=min);
 const small=bankOnly.length-big.length,first=rc.rows.reduce((m,x)=>x.date<m?x.date:m,rc.rows[0].date);
 let balanceHtml="";
 if(rc.balance!==null&&isCurrentAccount(acc)){
   const legacy=legacyCurrentAccount()?.id||"";
   const after=state.movements.filter(m=>m.date>rc.balanceDate&&movementAccountId(m,legacy)===acc.id).reduce((s,m)=>s+movementNet(m),0);
   const appAt=currentAccountValue(acc)-after,diff=Math.round((rc.balance-appAt)*100)/100;
   balanceHtml=`<div class="goal-stats section-gap">
     <div><small>Saldo del banco (${formatDate(rc.balanceDate)})</small><b>${euro.format(rc.balance)}</b></div>
     <div><small>Saldo en la app ese día</small><b>${euro.format(appAt)}</b></div>
     <div><small>Diferencia</small><b class="${Math.abs(diff)>=reconcileThreshold()?"negative":"positive"}">${euro.format(diff)}</b></div>
   </div>
   <div class="footer-tools section-gap"><button class="secondary rc-use" id="rcUseBalance">Usar ${euro.format(rc.balance)} como saldo real</button></div>`;
 }
 // Listas de filas (no tablas) para que en el móvil el concepto largo no desborde: concepto y fecha a la izquierda, importe a la derecha.
 const amountCls=v=>v<0?"negative":"positive";
 const bankRow=(x,i)=>`<li class="rc-row"><span class="rc-text"><b>${escapeHtml(x.concept)}</b><small>${formatDate(x.date)}</small></span><strong class="${amountCls(x.amount)}">${euro.format(x.amount)}</strong><button type="button" class="secondary small" data-rcadd="${i}">Añadir</button></li>`;
 const similarRow=x=>`<li class="rc-row rc-similar"><span class="rc-text"><b>${escapeHtml(x.bank.concept)}</b><small>${formatDate(x.bank.date)} · en la app: ${x.app.map(m=>`${escapeHtml(m.description||"")} ${euro.format(movementNet(m))}`).join(" + ")}</small></span><strong class="${amountCls(x.bank.amount)}">${euro.format(x.bank.amount)}</strong></li>`;
 const appRow=m=>`<li class="rc-row rc-similar"><span class="rc-text"><b>${escapeHtml(m.description||getCat(m.categoryId)?.name||"")}</b><small>${formatDate(m.date)} · ${escapeHtml(getCat(m.categoryId)?.name||"Sin categoría")}</small></span><strong class="${amountCls(movementNet(m))}">${euro.format(movementNet(m))}</strong></li>`;
 box.innerHTML=`<div class="panel section-gap">
   <h2>${escapeHtml(acc.name)} · ${escapeHtml(rc.file)}</h2>
   <p class="muted">${intFmt.format(rc.rows.length)} movimientos del banco del ${formatDate(first)} al ${formatDate(rc.balanceDate)} · ${intFmt.format(matched)} cuadran con la app${similar.length?` · ${intFmt.format(similar.length)} parecidos`:""}${small?` · ${intFmt.format(small)} pequeños (menos de ${euro.format(min)}) sin apuntar, que se ignoran`:""}.</p>
   ${balanceHtml}
 </div>
 <div class="panel section-gap">
   <h2>En el banco y no en la app${big.length?` (${big.length})`:""}</h2>
   ${big.length?`<ul class="rc-list">${big.map(x=>bankRow(x,rc.rows.indexOf(x))).join("")}</ul>`:`<p class="muted">Nada importante sin apuntar. ¡Cuadra!</p>`}
 </div>
 ${similar.length?`<details class="panel section-gap"><summary>Apuntados con otro importe o en varias partes (${similar.length})</summary>
   <p class="muted section-gap">Seguramente son el mismo movimiento: no hace falta añadirlos. Si quieres el importe exacto, corrígelo en Movimientos.</p>
   <ul class="rc-list">${similar.map(similarRow).join("")}</ul>
 </details>`:""}
 ${bigApp.length?`<details class="panel section-gap"><summary>En la app y no en el banco (${bigApp.length})</summary>
   <p class="muted section-gap">Suelen ser gastos pagados por otro sitio (tarjeta restaurante, efectivo…) o que el banco aún no ha cargado. No hace falta tocarlos.</p>
   <ul class="rc-list">${bigApp.map(appRow).join("")}</ul>
 </details>`:""}`;
 box.querySelectorAll("[data-rcadd]").forEach(b=>b.onclick=()=>addBankRow(rc.rows[Number(b.dataset.rcadd)],acc));
 el("rcUseBalance")?.addEventListener("click",async()=>{
   if(!(await uiConfirm(`La cuenta tomará ${euro.format(rc.balance)} a fecha ${formatDate(rc.balanceDate)} como saldo real, más los movimientos posteriores.`,{title:"¿Usar el saldo del extracto?",confirmText:"Usar saldo"})))return;
   setAccountReference(acc,rc.balance,rc.balanceDate);markDataUpdate("portfolio");saveState({notify:true});renderAll();toast("Saldo de referencia actualizado");
 });
}
function addBankRow(x,acc){
 if(!x)return;
 openQuickSheet();
 const type=x.amount>0?"Ingreso":"Gasto";
 const input=[...el("qsType").querySelectorAll("input")].find(i=>i.value===type);if(input){input.checked=true;input.dispatchEvent(new Event("change",{bubbles:true}))}
 el("qsAmount").value=String(Math.abs(x.amount)).replace(".",",");el("qsDesc").value=x.concept.slice(0,80);el("qsDate").value=x.date;syncQuickDateButtons();
 if([...el("qsAccount").options].some(o=>o.value===acc.id)){el("qsAccount").value=acc.id;updateQuickAccountHint()}
}

function renderAll(){
 refreshDerivedAssets();renderTransferForm();
 renderCategoryList();updateRecurringCategories();renderSearchCategories();renderAccountSelect("rAccount","rAccountWrap");
 renderSummary();renderMovements();renderRecurring();renderAssets();renderCategorySummary();renderPatrimonyRank();renderReturnRank();renderBudgets();renderBudgetTable();renderFreshness();renderDataSize();syncDashboardPeriod();
 renderMaturities();renderGoals();renderReconcileAccounts();if(currentPage==="reconcile")renderReconcile();el("reconcileThreshold").value=String(reconcileThreshold()).replace(".",",");
 if(el("page-dashboard").classList.contains("active"))renderCharts();
 if(el("page-assets").classList.contains("active"))drawNetWorthChart();
}

document.querySelectorAll("[data-page]").forEach(b=>b.onclick=()=>{
 const page=b.dataset.page;
 const mobileTab=b.closest(".mobile-nav");
 if(b.closest("nav")&&currentPage===page){
   const behavior=window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth";
   requestAnimationFrame(()=>document.scrollingElement.scrollTo({top:0,behavior}));
   return;
 }
 showPage(page,mobileTab?"instant":"smooth");
});
el("rStartDate").value=todayISO();setupPeriodSelectors();updatePeriodControls();
el("rType").onchange=updateRecurringCategories;
el("categorySearch").addEventListener("input",renderCategoryList);
el("categoryFilterType").addEventListener("change",renderCategoryList);
el("clearCategoryFilters").onclick=()=>{
 el("categorySearch").value="";
 el("categoryFilterType").value="";
 renderCategoryList();
};
el("addCategory").onclick=addCategory;el("cIconBtn").onclick=chooseNewCatIcon;el("aIconBtn").onclick=chooseNewAssetIcon;el("aName").addEventListener("input",renderNewAssetIcon);renderNewAssetIcon();el("cName").addEventListener("input",renderNewCatIcon);el("cType").addEventListener("change",renderNewCatIcon);renderNewCatIcon();
el("bpPrev").onclick=()=>shiftBudgetMonth(-1);el("bpNext").onclick=()=>shiftBudgetMonth(1);el("bpToday").onclick=()=>{const n=new Date();bp.y=n.getFullYear();bp.m=n.getMonth()+1;renderBudgets()};
el("budgetFillAvg").onclick=async()=>{if(!(await uiConfirm("Se sustituirán los presupuestos actuales por la propuesta calculada con tu histórico. Las categorías sin propuesta se quedan como están.",{title:"¿Rellenar con la propuesta?",confirmText:"Rellenar"})))return;const n=fillBudgetsFromProposal();saveState();renderAll();toast(`${n} presupuestos rellenados`)};
el("budgetClearAll").onclick=async()=>{if(!(await uiConfirm("Se quitarán todos los presupuestos. Los movimientos no cambian.",{title:"¿Quitar presupuestos?",danger:true,confirmText:"Quitar"})))return;state.budgets={};saveState();renderAll();toast("Presupuestos eliminados")};
el("addRecurring").onclick=addRecurring;el("cancelRecurringEdit").onclick=cancelRecurringEdit;el("doTransfer").onclick=doTransfer;el("generateRecurring").onclick=()=>generateRecurring(true);el("addAsset").onclick=addAsset;el("refreshPrices").onclick=()=>updateMarketPrices(true);
const dashboardPeriod=el("dashboardPeriod");
document.addEventListener("click",event=>{
 if(dashboardPeriod.open&&!dashboardPeriod.contains(event.target))dashboardPeriod.open=false;
});
dashboardPeriod.addEventListener("keydown",event=>{
 if(event.key!=="Escape"||!dashboardPeriod.open)return;
 dashboardPeriod.open=false;
 dashboardPeriod.querySelector("summary").focus();
});
el("periodMode").onchange=()=>{updatePeriodControls();renderAll()};el("monthFilter").onchange=renderAll;el("yearFilter").onchange=renderAll;
el("goCurrent").onclick=()=>{const n=new Date();el("periodMode").value="month";el("monthFilter").value=n.getMonth()+1;updateYearOptions();el("yearFilter").value=n.getFullYear();updatePeriodControls();renderAll()};
["searchText","searchType","searchCategory","searchFrom","searchTo"].forEach(id=>el(id).addEventListener(id==="searchText"?"input":"change",()=>{el("filterNotice").hidden=true;renderMovements()}));
el("exportData").onclick=exportData;el("exportRecovery").onclick=exportRecovery;el("importData").onchange=e=>importData(e.target.files[0]);el("clearAll").onclick=clearAll;
el("pushEnable").onclick=enablePush;el("pushDisable").onclick=disablePush;el("pushTest").onclick=sendTestPush;el("pushExpenses").onchange=updatePushPrefs;el("pushInvestments").onchange=updatePushPrefs;el("pushMaturities").onchange=updatePushPrefs;el("pushMonthlyCheck").onchange=updatePushPrefs;
el("saveGoal").onclick=saveGoal;el("cancelGoal").onclick=()=>{cancelGoalEdit();el("goalFormDetails").open=false};
el("rcFile").onchange=e=>readBankFile(e.target.files[0]);el("rcAccount").onchange=renderReconcile;el("rcMin").oninput=renderReconcile;el("rcSkipHucha").onchange=renderReconcile;
el("reconcileThreshold").onchange=()=>{const v=Number(String(el("reconcileThreshold").value).replace(",","."));if(!Number.isFinite(v)||v<0){el("reconcileThreshold").value=reconcileThreshold();return uiError("Pon un importe en euros (0 o más).")}state.meta.reconcileThreshold=v;saveState();toast("Umbral guardado")};
el("sumTypeToggle").querySelectorAll("[data-sumtype]").forEach(b=>b.onclick=()=>{sumType=b.dataset.sumtype;renderCategorySummary()});
el("clearFilters").onclick=clearMovementFilters;
el("bulkToggle").onclick=()=>toggleBulkPanel(el("bulkPanel").hidden);el("bulkCancel").onclick=()=>toggleBulkPanel(false);el("bulkType").onchange=updateBulkCategories;el("bulkApply").onclick=bulkRecategorize;
// Hoja rápida de alta, barra inferior con "+", filtro de periodo y filtros plegables
[el("navAdd"),el("fabAdd")].forEach(b=>b.onclick=()=>openQuickSheet(null));
el("qsClose").onclick=requestCloseQuickSheet;el("sheetBackdrop").onclick=requestCloseQuickSheet;
el("qsSave").onclick=()=>quickSave(false);el("qsSaveMore").onclick=()=>quickSave(true);el("qsDelete").onclick=quickDelete;
el("qsType").onchange=()=>{renderQsCategories();updateQuickAccountHint()};
el("qsCategoryToggle").onclick=()=>{
 const open=el("qsCategoryOptions").hidden;
 setQsCategoryOptionsOpen(open);
 if(open)el("qsCategorySearch").focus({preventScroll:true});
};
el("qsCategorySearch").addEventListener("input",filterQsCategoryOptions);
el("qsCategoryPicker").addEventListener("keydown",event=>{
 if(el("qsCategoryOptions").hidden||event.isComposing)return;
 if(event.key==="Escape"){
   event.preventDefault();
   event.stopPropagation();
   setQsCategoryOptionsOpen(false);
   el("qsCategoryToggle").focus();
 }
 if(event.key==="ArrowDown"||event.key==="ArrowUp"){
   const options=[...el("qsCategoryResults").querySelectorAll("button:not([hidden])")];
   const index=options.indexOf(document.activeElement);
   const next=index<0?(event.key==="ArrowDown"?0:options.length-1):index+(event.key==="ArrowDown"?1:-1);
   event.preventDefault();
   options[Math.max(0,Math.min(next,options.length-1))]?.focus();
 }
 if(event.key==="Enter"&&document.activeElement===el("qsCategorySearch")){
   event.preventDefault();
   el("qsCategoryResults").querySelector("button:not([hidden])")?.click();
 }
});
document.addEventListener("click",event=>{
 if(!el("qsCategoryOptions").hidden&&!el("qsCategoryPicker").contains(event.target))setQsCategoryOptionsOpen(false);
});
el("qsAccount").onchange=updateQuickAccountHint;
el("qsDate").addEventListener("change",syncQuickDateButtons);
el("quickSheet").querySelectorAll("[data-day]").forEach(b=>b.onclick=()=>{
 el("qsDate").value=addDaysISO(todayISO(),Number(b.dataset.day));
 syncQuickDateButtons();
});
el("qsDesc").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();quickSave(false)}});
el("qsAmount").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();el("qsDesc").focus()}});
["qsAmount","qsUnits"].forEach(id=>el(id).addEventListener("input",()=>updateUnitsHint("qsAmount","qsAsset","qsUnits","qsUnitsHint")));el("qsAsset").addEventListener("change",()=>updateUnitsHint("qsAmount","qsAsset","qsUnits","qsUnitsHint"));
document.addEventListener("keydown",e=>{
 if(e.key==="Escape"&&sheetIsOpen()&&!el("movementDiscardDialog").open&&!window.Swal?.isVisible()){
   e.preventDefault();
   requestCloseQuickSheet();
 }
});
el("quickSheet").addEventListener("focusin",keepMovementFieldVisible);
window.visualViewport?.addEventListener("resize",resizeMovementEditor);
window.visualViewport?.addEventListener("scroll",resizeMovementEditor);
el("dashboardPrivacyToggle").onclick=()=>{
 dashboardBalancesHidden=!dashboardBalancesHidden;
 try{localStorage.setItem(DASHBOARD_BALANCES_KEY,dashboardBalancesHidden?"1":"0")}catch{}
 renderSummary();
};
el("periodPrev").onclick=()=>shiftPeriod(-1);el("periodNext").onclick=()=>shiftPeriod(1);
el("toggleFilters").onclick=()=>{
 const collapsed=el("searchbar").classList.toggle("collapsed");
 el("toggleFilters").setAttribute("aria-expanded",String(!collapsed));
};
el("monthlyToggle").onclick=()=>{monthlyShowAll=!monthlyShowAll;drawMonthlyChart()};
// Si el sistema cambia entre claro y oscuro con la app abierta, se repintan los gráficos con los colores del nuevo tema.
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change",()=>{
 if(currentPage==="dashboard")renderCharts();
 if(currentPage==="assets")drawNetWorthChart();
});
const assetForm=el("assetFormDetails"),assetFormButton=el("openAssetForm");
function setAssetFormOpen(open){
 assetForm.open=open;
 assetFormButton.setAttribute("aria-expanded",String(open));
 assetFormButton.textContent=open?"Cerrar formulario":"Añadir activo";
}
assetFormButton.onclick=()=>setAssetFormOpen(!assetForm.open);
el("aType").onchange=()=>{el("aCurrentNote").hidden=el("aType").value!=="Cuenta corriente";el("aDebtNote").hidden=el("aType").value!=="Deuda";renderNewAssetIcon()};
window.addEventListener("resize",layoutDashboardCards);
document.fonts?.ready.then(layoutDashboardCards);
window.matchMedia("(max-width:1200px), (max-width:1366px) and (any-hover:none)").addEventListener("change",()=>{
 if(currentPage==="dashboard")renderCharts();
 if(currentPage==="assets")drawNetWorthChart();
});
el("loginGoogle").onclick=login;el("loginFallback").onclick=login;el("logoutSidebar").onclick=logout;el("logoutSettings").onclick=logout;el("logoutMore").onclick=logout;
el("authRetry").onclick=()=>{if(pendingUser)enterApp(pendingUser)};
enableSheetSwipe();
initSyncControls();
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden")flushRemoteSave();else{refreshFirebaseState();checkPendingRecurring()}});
setInterval(checkPendingRecurring,60000); // por si la app se queda abierta y cambia el día sin salir de ella
for(const event of ["online","offline"])window.addEventListener(event,()=>{
 if(event==="online"&&remoteSaveTimer&&!pendingRemoteSaves.size)flushRemoteSave();
 if(event==="online"){refreshAfterSave=true;refreshFirebaseState()}else syncInfo.awaiting=true;
 updateSaveNotification();
});
window.addEventListener("pagehide",flushRemoteSave);
// Service worker: cachea la app (HTML, iconos y librerías de CDN) para abrir al instante y sin conexión cuando está instalada.
if(!usingMock&&"serviceWorker" in navigator&&(location.protocol==="https:"||location.hostname==="localhost"))navigator.serviceWorker.register("./sw.js").catch(err=>console.warn("Service worker no registrado",err));
// La app arranca en onAuthStateChanged → enterApp(user) una vez comprobado el acceso.
})();
