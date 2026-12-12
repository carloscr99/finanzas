import { firebaseConfig } from "../../firebase-config.js";
import { state } from "../app-state.js";
import { isCurrentAccount } from "../core/accounts.js";
import { uuid } from "../core/state.js";
import { assembleState, groupMovementsByYear, movementYear } from "../core/sync.js";
import { collection, deleteDoc, doc, getDocFromServer, limit, onSnapshot, query, runTransaction, usingMock, where } from "../firebase.js";
import { uiAlert } from "../ui/dialogs.js";
import { el } from "../ui/dom.js";
import { currentPage } from "../ui/navigation.js";
import { nowISO } from "./meta.js";
import { db, knownMovementYears, legacyWrites, resumeSyncAfterDeviceSettings, userDocRef } from "./persistence.js";

// Los recibos del atajo se guardan por separado y se incorporan a Movimientos al sincronizar.
let stopApplePayListener=null,applePayStream=null,applePayBusy=false,applePayConnection=null;
let applePayRefreshDeferred=false;
function applePayMovement(id,purchase,createdAt){
 const date=new Date(purchase.date+"T00:00:00Z");
 if(!Number.isFinite(date.valueOf())||date.toISOString().slice(0,10)!==purchase.date)return null;
 return {id:"applepay-"+id,accountId:purchase.accountId,type:"Gasto",categoryId:"",description:purchase.description.trim(),amount:purchase.amountCents/100,date:purchase.date,createdAt};
}
function purchaseMerchantKey(description){
 return String(description||"").normalize("NFC").trim().replace(/\s+/g," ").toLocaleLowerCase("es-ES");
}
const PURCHASE_CATEGORY_HINTS=[
 {merchants:["restaurante","bar","cafeteria"],categories:["restaurante","restaurantes"]},
 {merchants:["supermercado","hipermercado"],categories:["supermercado","supermercados"]},
 {merchants:["aparcamiento","parking","taxi","taxis","peaje"],categories:["transporte"]},
 {merchants:["gasolinera","estacion de servicio"],categories:["combustible","gasolina","transporte"]},
 {merchants:["farmacia"],categories:["farmacia","farmacias","salud"]},
 {merchants:["cine","teatro"],categories:["ocio","cultura"]},
 {merchants:["veterinaria","clinica veterinaria"],categories:["mascotas","veterinaria"]},
 {merchants:["peluqueria","barberia"],categories:["peluqueria","cuidado personal"]}
];
function purchaseHintKey(value){return purchaseMerchantKey(value).normalize("NFD").replace(/\p{M}/gu,"")}
function categoryFromPurchaseName(merchant,expenses){
 const name=purchaseHintKey(merchant).replace(/[\s:–-]+/g," ").trim().replace(/^(?:el|la) /,"");
 const words=` ${name} `;
 const hints=PURCHASE_CATEGORY_HINTS.filter(hint=>hint.merchants.some(term=>words.includes(` ${term} `)));
 if(hints.length!==1||!hints[0].merchants.some(term=>name.startsWith(term+" ")))return "";
 const candidates=expenses.filter(c=>hints[0].categories.includes(purchaseHintKey(c.name)));
 return candidates.length===1?candidates[0].id:"";
}
function categorizeImportedPurchases(main,years,movements){
 const history=assembleState(main,years).state;
 const expenses=history.categories.filter(c=>c.type==="Gasto");
 const expenseCategories=new Set(expenses.map(c=>c.id));
 const byMerchant=new Map(movements.map(m=>[purchaseMerchantKey(m.description),[]]));
 for(const past of history.movements){
   // Una categoría elegida por la app no cuenta como una decisión del usuario.
   if(past?.type!=="Gasto"||past.categoryInferred||!expenseCategories.has(past.categoryId))continue;
   byMerchant.get(purchaseMerchantKey(past.description))?.push(past);
 }
 return movements.map(m=>{
   const merchant=purchaseMerchantKey(m.description);
   const matches=byMerchant.get(merchant).filter(past=>past.date&&past.date<=m.date);
   let categoryId="";
   if(matches.length>=2&&matches.every(past=>past.categoryId===matches[0].categoryId)){
     categoryId=matches[0].categoryId;
   }else if(!matches.length){
     categoryId=categoryFromPurchaseName(merchant,expenses);
   }
   return categoryId?{...m,categoryId,categoryInferred:true}:m;
 });
}
function applePayYearUpdates(main,years,movements,revision,now){
 const legacyIds=new Set((main.movements||[]).map(m=>m.id));
 const versions={...main._sync?.years};
 const updates=new Map();
 for(const [year,batch] of groupMovementsByYear(movements)){
   const data=years.get(year)||{};
   const seen=new Set((data.movements||[]).map(m=>m.id));
   const additions=batch.filter(m=>!seen.has(m.id)&&!legacyIds.has(m.id));
   if(!additions.length)continue;
   updates.set(year,{...data,movements:[...(data.movements||[]),...additions],_syncRevision:revision});
   versions[year]=revision;
 }
 const meta={...main.meta};
 for(const key of ["lastMovementUpdateAt","lastDataUpdateAt"]){if(!meta[key]||meta[key]<now)meta[key]=now}
 return {updates,main:{...main,meta,_sync:{revision,years:versions}}};
}
async function importApplePayBatch(stream,refs){
 await runTransaction(db,async tx=>{
   if(applePayStream!==stream)return;
   const [main,...receipts]=await Promise.all([tx.get(stream.ref),...refs.map(ref=>tx.get(ref))]);
   if(!main.exists()||applePayStream!==stream)return;
   const now=nowISO();
   const pending=receipts.filter(snap=>snap.exists()&&snap.data().status==="pending");
   if(!pending.length)return;
   const pairs=pending.map(snap=>({snap,movement:applePayMovement(snap.id,snap.data(),now)}));
   const movements=pairs.map(item=>item.movement).filter(Boolean);
   const mainData=main.data();
   // Lee el historial del mismo usuario dentro de la transacción, incluidas correcciones de otro dispositivo.
   const yearIds=movements.length?[...new Set([
     ...movements.map(movementYear),...knownMovementYears(),...Object.keys(mainData._sync?.years||{})
   ])]:[];
   const yearRefs=yearIds.map(year=>doc(stream.ref,"years",year));
   const yearSnaps=await Promise.all(yearRefs.map(ref=>tx.get(ref)));
   if(applePayStream!==stream)return;
   const years=new Map(yearSnaps.map((snap,i)=>[yearIds[i],snap.data()]));
   const categorized=movements.length?categorizeImportedPurchases(mainData,years,movements):movements;
   const result=applePayYearUpdates(mainData,years,categorized,uuid(),now);
   if(result.updates.size){
     tx.set(stream.ref,result.main);
     for(const [year,data] of result.updates)tx.set(doc(stream.ref,"years",year),data);
   }
   // El recibo se consume en la misma transacción. Conserva el ID, sin repetir la compra ni guardar otra copia de sus datos.
   for(const {snap,movement} of pairs)tx.set(snap.ref,{status:movement?"imported":"discarded"});
 });
}
export function stopApplePay(){
 stopApplePayListener?.();
 stopApplePayListener=null;applePayStream=null;applePayBusy=false;applePayConnection=null;applePayRefreshDeferred=false;
}
export function retryApplePay(){if(applePayStream?.error)subscribeApplePay()}
export function deferSyncDuringDeviceSettings(){
 if(!applePayBusy)return false;
 applePayRefreshDeferred=true;
 return true;
}
function finishApplePaySettings(ref){
 if(userDocRef!==ref)return;
 const refresh=applePayRefreshDeferred;
 applePayRefreshDeferred=false;applePayBusy=false;
 renderApplePaySettings();
 resumeSyncAfterDeviceSettings(refresh);
}
async function drainApplePay(stream){
 if(applePayStream!==stream||stream.running||!stream.refs.length)return;
 stream.running=true;
 try{
   while(applePayStream===stream&&stream.refs.length){
     const refs=stream.refs;
     stream.refs=[];
     await importApplePayBatch(stream,refs);
   }
 }catch(error){
   if(applePayStream===stream){stream.error=true;renderApplePaySettings();console.warn("Apple Pay: sincronización pendiente",error.code||"unknown")}
 }finally{stream.running=false}
}
export function subscribeApplePay(){
 stopApplePayListener?.();
 const stream={ref:userDocRef,refs:[],running:false,error:false};
 applePayStream=stream;
 if(!stream.ref||legacyWrites){stopApplePayListener=null;return}
 const pending=query(collection(stream.ref,"applePayPurchases"),where("status","==","pending"),limit(20));
 stopApplePayListener=onSnapshot(pending,{includeMetadataChanges:true},snap=>{
   if(applePayStream!==stream||snap.metadata.fromCache||snap.metadata.hasPendingWrites)return;
   stream.refs=snap.docs.map(item=>item.ref);
   stream.error=false;
   if(currentPage==="settings")renderApplePaySettings();
   void drainApplePay(stream);
 },error=>{
   if(applePayStream!==stream)return;
   stream.error=true;
   if(currentPage==="settings")renderApplePaySettings();
   if(error.code!=="permission-denied")console.warn("Apple Pay: escucha no disponible",error.code||"unknown");
 });
}
function applePayAccounts(){
 return state.assets.filter(isCurrentAccount);
}
function renderApplePaySettings(message){
 const select=el("applePayAccount"),selected=select.value;
 const linked=!!applePayConnection?.deviceUid;
 const accounts=applePayAccounts();
 const prompt=new Option(accounts.length?"Selecciona tu cuenta corriente":"No tienes cuentas corrientes","");
 prompt.disabled=true;
 select.replaceChildren(prompt,...accounts.map(a=>new Option(a.name,a.id)));
 const preferred=[selected,applePayConnection?.accountId].find(id=>accounts.some(a=>a.id===id));
 select.value=preferred||(accounts.length===1?accounts[0].id:"");
 select.hidden=linked;select.labels[0].hidden=linked;
 select.disabled=linked||applePayBusy||!accounts.length;
 const linkedAccount=state.assets.find(a=>a.id===applePayConnection?.accountId);
 el("applePayLink").hidden=linked;
 el("applePayLink").disabled=linked||applePayBusy||!accounts.length||legacyWrites||applePayConnection===null;
 el("applePayUnlink").hidden=!linked;
 el("applePayUnlink").disabled=applePayBusy;
 el("applePayStatus").textContent=message||(legacyWrites?"Publica las reglas de Firestore para usar el registro automático.":
   applePayConnection===null?"Comprobando la vinculación…":
   applePayStream?.error?"Hay compras que no se han podido sincronizar. Prueba a volver a abrir Finanzas.":
   applePayConnection.deviceUid?`Dispositivo vinculado${linkedAccount?" a "+linkedAccount.name:". La cuenta vinculada ya no está en Patrimonio"}.`:
   accounts.length?"Sin vincular. Elige la cuenta donde quieres guardar tus compras.":"Añade una cuenta corriente en Patrimonio para vincular tu móvil.");
}
export async function refreshApplePaySettings(){
 const ref=userDocRef;
 if(!ref||applePayBusy)return;
 renderApplePaySettings();
 if(legacyWrites)return;
 try{
   const snap=await getDocFromServer(doc(ref,"applePay","connection"));
   if(ref!==userDocRef||applePayBusy)return;
   applePayConnection=snap.data()||{};
   if(applePayStream?.error)subscribeApplePay();
   renderApplePaySettings();
 }catch(error){
   if(ref===userDocRef&&!applePayBusy)renderApplePaySettings(error.code==="permission-denied"?"Publica las reglas de Firestore para vincular tu móvil.":"No se puede comprobar la vinculación. Revisa la conexión y vuelve a Ajustes.");
 }
}
async function linkApplePay(event){
 event.preventDefault();
 const ref=userDocRef,accountId=el("applePayAccount").value;
 if(!ref||applePayBusy||!applePayConnection||applePayConnection.deviceUid||!applePayAccounts().some(a=>a.id===accountId))return;
 if(usingMock){renderApplePaySettings("En la demostración local puedes simular compras. Vincula tu iPhone en la web publicada.");return}
 applePayBusy=true;renderApplePaySettings("Preparando la configuración del atajo…");
 try{
   const key=encodeURIComponent(firebaseConfig.apiKey);
   // Una identidad anónima independiente. La sesión de Google de Finanzas sigue separada.
   const response=await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${key}`,{
     method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({returnSecureToken:true})
   });
   const identity=await response.json();
   if(!response.ok||!identity.localId||!identity.refreshToken){
     throw new Error(identity.error?.message==="OPERATION_NOT_ALLOWED"?"Activa el proveedor Anónimo en Firebase Authentication para vincular Atajos.":"Firebase no ha podido crear el acceso de Atajos.");
   }
   if(userDocRef!==ref)return;
   const link={deviceUid:identity.localId,accountId};
   const connectionRef=doc(ref,"applePay","connection");
   const existing=await runTransaction(db,async tx=>{
     const snap=await tx.get(connectionRef);
     if(snap.exists())return snap.data();
     if(userDocRef===ref)tx.set(connectionRef,link);
     return null;
   });
   if(userDocRef!==ref)return;
   if(existing){applePayConnection=existing;return}
   applePayConnection=link;
   const config={
     refreshUrl:`https://securetoken.googleapis.com/v1/token?key=${key}`,
     purchaseUrl:`https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/users/${ref.id}/applePayPurchases`,
     accountId,refreshToken:identity.refreshToken
   };
   const url=URL.createObjectURL(new Blob([JSON.stringify(config,null,2)],{type:"application/json"}));
   const a=document.createElement("a");a.href=url;a.download="mis-finanzas-compras.json";a.click();
   setTimeout(()=>URL.revokeObjectURL(url),1000);
 }catch(error){
   if(userDocRef===ref)await uiAlert(error.code?"No se ha podido guardar la vinculación en Firebase.":error.message,{title:"Registro automático de compras",icon:"error"});
 }finally{finishApplePaySettings(ref)}
}
async function unlinkApplePay(){
 const ref=userDocRef;
 if(!ref||applePayBusy||!applePayConnection?.deviceUid)return;
 applePayBusy=true;renderApplePaySettings("Desvinculando el dispositivo…");
 try{
   await deleteDoc(doc(ref,"applePay","connection"));
   if(userDocRef===ref)applePayConnection={};
 }catch(error){if(userDocRef===ref)await uiAlert("No se ha podido desvincular el dispositivo.",{title:"Registro automático de compras",icon:"error"})}
 finally{finishApplePaySettings(ref)}
}
export function initApplePaySettings(){
 el("applePayForm").addEventListener("submit",linkApplePay);
 el("applePayUnlink").addEventListener("click",unlinkApplePay);
}
