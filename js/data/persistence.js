// Persistencia en Firestore: carga, guardado combinado, copia de recuperación y estado de sincronización.
import { firebaseConfig } from "../../firebase-config.js";
import { setState, state } from "../app-state.js";
import { setAuthStatus, showAuthScreen } from "../auth.js";
import { todayISO } from "../core/dates.js";
import { defaultState, normalizeState, uuid } from "../core/state.js";
import { assembleState, cleanForFirestore, mergeSyncValue, sameSyncValue, splitState, stateSignature, syncConflictError, syncContent } from "../core/sync.js";
import { deferSyncDuringDeviceSettings, retryApplePay, stopApplePay, subscribeApplePay } from "./apple-pay.js";
import { ensureInitialPortfolioUpdateReference } from "./meta.js";
import { portfolioTotals, refreshDerivedAssets } from "./portfolio.js";
import { updateMarketPrices } from "./prices.js";
import { stopSplits, subscribeSplits } from "./splits.js";
import { collection, doc, getAuth, getDocFromCache, getDocFromServer, getDocsFromCache, getDocsFromServer, initializeApp, initializeFirestore, onSnapshot, persistentLocalCache, persistentMultipleTabManager, runTransaction } from "../firebase.js";
import { checkPendingRecurring, generateRecurring } from "../pages/recurring.js";
import { uiAlert, uiConfirm } from "../ui/dialogs.js";
import { el, toast, toastTimer } from "../ui/dom.js";
import { showPage } from "../ui/navigation.js";
import { updateYearOptions } from "../ui/period.js";
import { refreshPushUI } from "../ui/push.js";
import { openQuickSheet } from "../ui/quick-sheet.js";
import { renderAll } from "../ui/render.js";

const firebaseApp=initializeApp(firebaseConfig);
export const auth=getAuth(firebaseApp);
export const db=initializeFirestore(firebaseApp,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})});
const LEGACY_STORAGE_KEY="controlFinanzas_v1"; // clave de la versión anterior (solo lectura, para migrar)
// ---------- Persistencia en Firestore ----------
// Documento principal users/{uid}: categorías, recurrentes, activos, traspasos, presupuestos y meta (pequeño).
// Movimientos: un documento por año en users/{uid}/years/{yyyy} ({movements:[…]}), para no acercarse al límite de 1 MiB
// por documento. Al abrir se cargan todos y se juntan en memoria: la app trabaja siempre con la lista completa.
// Al guardar se combinan únicamente los cambios locales con el servidor en una transacción.
// Un conflicto sobre el mismo dato detiene el guardado y conserva una copia local recuperable.
// Las cuentas con el formato antiguo (movimientos dentro del principal) se migran la primera vez que se guardan.
export let currentUser=null,userDocRef=null,yearsColRef=null,unsubscribeMain=null,unsubscribeYears=null,remoteSaveTimer=null,appReady=false;
let lastMainSnap=null,lastYearsSnap=null; // últimas instantáneas recibidas, para reconstruir el estado al cambiar cualquiera
let written={main:null,years:new Map()}; // JSON de lo último escrito o leído por documento: solo se reescribe lo que cambia
export const pendingRemoteSaves=new Set();
export let remoteSaveFailed=false,saveNotificationsEnabled=false,syncConflict=false,waitingForConnection=false;
let recoveryWarningShown=false;
const syncInfo={checkedAt:null,awaiting:true,checking:false,readError:"",listenerFailed:false,generation:0};
export let syncRefreshPromise=null,refreshAfterSave=false,startupUpdatesPending=false,startupUpdatesRunning=false,startupUpdatesToken=null;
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
 // En Gastos compartidos las cabeceras van dentro de la lista y del detalle, no colgando de la página.
 document.querySelectorAll(".page > .page-head, #page-split .page-head").forEach(head=>{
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
   actions.append(control);(top||head.querySelector(".footer-tools")||head).append(actions);
   control.querySelector(".sync-close").addEventListener("click",()=>{control.open=false;control.querySelector("summary").focus()});
   control.querySelector(".sync-check").addEventListener("click",()=>refreshFirebaseState({retry:true}));
   control.addEventListener("toggle",()=>{if(control.open)document.querySelectorAll(".sync-control").forEach(other=>{if(other!==control)other.open=false})});
 });
 el("syncWarningAction").addEventListener("click",()=>{
   const control=[...document.querySelectorAll(".page.active .sync-control")].find(c=>c.getClientRects().length);if(!control)return; // la visible: una página puede tener más de una cabecera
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
export async function recoveryEntry(uid,change){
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
export let legacyWrites=false; // true si las reglas de Firestore aún no permiten los documentos de año: se guarda todo en el principal, como antes
export function knownMovementYears(){return written.years.keys()}
// Histórico del patrimonio: un punto por día (se sobrescribe el del mismo día), máximo 730 puntos, para el gráfico de evolución.
function recordNetWorthPoint(){
 if(!state.assets.length)return;
 refreshDerivedAssets();
 const t=portfolioTotals(),date=todayISO(),point={date,value:Math.round(t.nw*100)/100,invested:Math.round(t.invested*100)/100,funds:Math.round(t.invValue*100)/100};
 state.meta=state.meta||{};const h=Array.isArray(state.meta.netWorthHistory)?state.meta.netWorthHistory:[];
 const i=h.findIndex(x=>x.date===date);if(i>=0)h[i]=point;else h.push(point);
 h.sort((a,b)=>a.date.localeCompare(b.date));state.meta.netWorthHistory=h.slice(-730);
}
export function saveState({notify=false}={}){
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
   try{setState(normalizeState(mergeSyncValue(local,cleanForFirestore(state),merged)));updateYearOptions();renderAll()}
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
export function withReadTimeout(operation,ms=8000,code="deadline-exceeded"){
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
export function refreshFirebaseState({retry=false}={}){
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
     if(stateSignature(state)!==stateSignature(incoming.state)){setState(incoming.state);updateYearOptions();renderAll()}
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
 if(stateSignature(incoming)!==stateSignature(state)){setState(incoming);updateYearOptions();renderAll()}
 if(!syncInfo.checking&&!syncInfo.listenerFailed){markFirebaseReceived();finishStartupUpdates()}
 if(needsMigration)saveState(); // otra versión de la web ha escrito movimientos en el principal: se pasan a los años
}
// Formato antiguo (reglas sin publicar): el documento principal lleva todo, como en la versión anterior.
function applyLegacySnapshot(snap){
 if(!snap||!snap.exists()||snap.metadata.fromCache||snap.metadata.hasPendingWrites||remoteSaveTimer||pendingRemoteSaves.size||remoteSaveFailed)return;
 const incoming=normalizeState(snap.data());
 rememberWritten(snap.data(),new Map());
 if(stateSignature(incoming)!==stateSignature(state)){setState(incoming);updateYearOptions();renderAll()}
 if(!syncInfo.checking&&!syncInfo.listenerFailed){markFirebaseReceived();finishStartupUpdates()}
}
export async function startApp(user){
 appReady=false;
 stopApplePay();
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
   setState(r.state);needsMigration=r.needsMigration;
   rememberWritten(mainData,yearDocs);
 }else{
   const legacy=readLegacyLocalState();
   if(initial.serverChecked&&legacy&&await uiConfirm("Hay datos de la versión anterior guardados en este navegador. ¿Quieres subirlos a tu cuenta?",{title:"Datos antiguos",confirmText:"Sí, subirlos"}))setState(legacy);
   else setState(defaultState());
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
   if(restore){setState(normalizeState(recovery.state));written={main:recovery.base.main,years:new Map(recovery.base.years)};legacyWrites=!!recovery.legacyWrites;saveState({notify:true})}
   else if(!initial.serverChecked&&!initial.snap?.exists())throw new Error("No hay una copia de la nube disponible. Recupera los cambios pendientes o vuelve a intentarlo con conexión.");
   else try{await recoveryEntry(user.uid,entry=>{
     entry.confirmed=[{at:recovery.at,state:recovery.state,pending:true},...(entry.confirmed||[])].slice(0,3);
     if(entry.pending?.id===recovery.id)entry.pending=null;
   })}catch{recoveryWarning()}
   // La edición descartada de la vista queda disponible entre las copias exportables.
 }
 subscribeRemoteState();
 subscribeSplits();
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
 subscribeApplePay();
 if(initial.serverChecked)finishStartupUpdates();
 else refreshFirebaseState();
 renderSyncStatus();
 refreshPushUI();
}
export function stopApp(){
 appReady=false;
 stopApplePay();stopSplits();
 syncInfo.checkedAt=null;syncInfo.awaiting=true;syncInfo.checking=false;syncInfo.readError="";syncRefreshPromise=null;refreshAfterSave=false;startupUpdatesPending=false;startupUpdatesRunning=false;startupUpdatesToken=null;
 document.querySelectorAll(".sync-control").forEach(control=>{control.open=false});
 if(remoteSaveTimer)flushRemoteSave();
 pendingRemoteSaves.clear();remoteSaveFailed=false;saveNotificationsEnabled=false;syncConflict=false;waitingForConnection=false;
 clearTimeout(toastTimer);el("toast").hidden=true;
 if(unsubscribeMain){unsubscribeMain();unsubscribeMain=null}
 if(unsubscribeYears){unsubscribeYears();unsubscribeYears=null}
 userDocRef=null;yearsColRef=null;currentUser=null;lastMainSnap=null;lastYearsSnap=null;written={main:null,years:new Map()};legacyWrites=false;setState(defaultState());
 showAuthScreen(true);
}

export function resumeSyncAfterDeviceSettings(deferred){
 if(!appReady||document.visibilityState==="hidden")return;
 if(deferred||syncInfo.readError)refreshFirebaseState();
}

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initPersistence(){
 initSyncControls();
 document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="hidden"){flushRemoteSave();return}
  if(!deferSyncDuringDeviceSettings())refreshFirebaseState();
  checkPendingRecurring();if(appReady)retryApplePay();
 });
 for(const event of ["online","offline"])window.addEventListener(event,()=>{
  if(event==="online"&&remoteSaveTimer&&!pendingRemoteSaves.size)flushRemoteSave();
  if(event==="online"){refreshAfterSave=true;refreshFirebaseState()}else syncInfo.awaiting=true;
  updateSaveNotification();
 });
 window.addEventListener("pagehide",flushRemoteSave);
}
