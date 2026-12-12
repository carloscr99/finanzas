// Utilidades de interfaz comunes: acceso al DOM, colores del tema, avisos breves.
import { pendingRemoteSaves, remoteSaveFailed, remoteSaveTimer, saveNotificationsEnabled, waitingForConnection } from "../data/persistence.js";

export const colors={Ingreso:"#16803b",Gasto:"#c73737","Inversión":"#2563eb"}; // se refresca desde los tokens CSS en renderCharts (modo claro/oscuro)
export function tok(name){return getComputedStyle(document.documentElement).getPropertyValue(name).trim()}
export function el(id){return document.getElementById(id)}

// ---------- Móvil y avisos breves (toast) ----------
export function isMobile(){return window.matchMedia("(max-width:1200px), (max-width:1366px) and (any-hover:none)").matches}
export function isTouch(){return window.matchMedia("(hover: none)").matches}
export let toastTimer=null;
export function toast(msg,persistent=false){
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
export function parseAmount(s){let t=String(s||"").trim().replace(/[\s€]/g,"");if(t.includes(".")&&t.includes(","))t=t.replace(/\./g,"").replace(",",".");else if(t.includes(","))t=t.replace(",",".");return t?Number(t):NaN}
