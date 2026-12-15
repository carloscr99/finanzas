// Avisos push (Web Push estándar + VAPID).
import { VAPID_PUBLIC_KEY } from "../../push-config.js";
import { uuid } from "../core/state.js";
import { nowISO } from "../data/meta.js";
import { currentUser, db } from "../data/persistence.js";
import { deleteDoc, doc, getDoc, setDoc } from "../firebase.js";
import { uiConfirm, uiError } from "./dialogs.js";
import { el, toast } from "./dom.js";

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
function supportsNotificationBadge(){return /\biPhone\b/i.test(navigator.userAgent)&&isStandaloneApp()&&typeof navigator.setAppBadge==="function"}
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
export async function refreshPushUI(){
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
   if(supportsNotificationBadge())registration.active?.postMessage({type:"test-notification-shown"});
   toast("Aviso de prueba enviado");
 }catch(err){
   console.error("No se pudo mostrar el aviso de prueba",err);
   uiError("No se pudo mostrar el aviso de prueba: "+(err.code||err.message),"Avisos");
 }
}

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initPush(){
 el("pushEnable").onclick=enablePush;el("pushDisable").onclick=disablePush;el("pushTest").onclick=sendTestPush;el("pushExpenses").onchange=updatePushPrefs;el("pushInvestments").onchange=updatePushPrefs;el("pushMaturities").onchange=updatePushPrefs;el("pushMonthlyCheck").onchange=updatePushPrefs;
 if(!supportsNotificationBadge()||!("serviceWorker" in navigator))return;
 const clearBadgeWhenVisible=async()=>{
   if(document.visibilityState!=="visible")return;
   const registration=await navigator.serviceWorker.ready;
   if(document.visibilityState==="visible")registration.active?.postMessage({type:"clear-notification-badge"});
 };
 document.addEventListener("visibilitychange",clearBadgeWhenVisible);
 clearBadgeWhenVisible();
}
