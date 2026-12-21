// Página Ajustes: datos, exportar e importar, tamaño de los datos.
import { setState, state } from "../app-state.js";
import { todayISO } from "../core/dates.js";
import { intFmt } from "../core/format.js";
import { defaultState, normalizeState } from "../core/state.js";
import { splitState } from "../core/sync.js";
import { initApplePaySettings } from "../data/apple-pay.js";
import { markDataUpdate } from "../data/meta.js";
import { currentUser, recoveryEntry, saveState } from "../data/persistence.js";
import { updateMarketPrices } from "../data/prices.js";
import { replaceAllGroups, splitGroups } from "../data/splits.js";
import { generateRecurring } from "./recurring.js";
import { uiAlert, uiConfirm, uiError } from "../ui/dialogs.js";
import { el } from "../ui/dom.js";
import { setupPeriodSelectors, updateYearOptions } from "../ui/period.js";
import { renderAll } from "../ui/render.js";

// Tamaño de los documentos de Firestore (límite 1 MiB cada uno): el principal y el año con más movimientos.
export function renderDataSize(){
 const node=el("dataSize");if(!node)return;
 const {main,years}=splitState(state),limit=1024*1024,size=o=>new Blob([JSON.stringify(o)]).size;
 const mainBytes=size(main);let bigYear=null,bigBytes=0;for(const [y,d] of years){const b=size(d);if(b>bigBytes){bigBytes=b;bigYear=y}}
 const worst=Math.max(mainBytes,bigBytes),pct=worst/limit*100,level=pct>=90?"peligro":pct>=70?"aviso":"ok";
 const n=state.movements.length,h=(state.meta?.netWorthHistory||[]).length,kb=b=>intFmt.format(Math.round(b/1024));
 node.style.color=level==="ok"?"":level==="aviso"?"var(--warning)":"var(--danger)";
 node.innerHTML=`<b>Tamaño de tus datos:</b> documento principal ${kb(mainBytes)} KB${bigYear?` · año ${bigYear} ${kb(bigBytes)} KB (el mayor)`:""} · límite 1.024 KB por documento (el mayor va al ${pct.toFixed(1).replace(".",",")} %) · ${intFmt.format(n)} movimientos, ${state.assets.length} activos, ${intFmt.format(h)} punto${h===1?"":"s"} de patrimonio. `+
  (level==="ok"?`Cada año va en su propio documento: a unos 45 movimientos al mes, un año ocupa en torno a 100 KB.`:level==="aviso"?`Un documento pasa del 70 %: revisa si hay movimientos duplicados o descripciones muy largas en ese año.`:`Un documento pasa del 90 %: el guardado fallará al llegar al límite. Reduce ese año o pide ayuda para partirlo por meses.`);
}
function exportData(){
 const blob=new Blob([JSON.stringify({...state,splitGroups},null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=`mis-finanzas-${todayISO()}.json`;a.click();URL.revokeObjectURL(url);
}
async function exportRecovery(){
 try{
   const entry=await recoveryEntry(currentUser.uid);
   const blob=new Blob([JSON.stringify(entry,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");
   a.href=url;a.download=`mis-finanzas-recuperacion-${todayISO()}.json`;a.click();URL.revokeObjectURL(url);
 }catch{uiError("No se han podido leer las copias locales.")}
}
function importData(file){
 if(!file)return;const r=new FileReader();r.onload=()=>{try{const data=JSON.parse(r.result);if(!Array.isArray(data?.assets)||!Array.isArray(data?.movements)||!Array.isArray(data?.categories))throw new Error("Formato no válido");setState(normalizeState(data));if(Array.isArray(data.splitGroups))replaceAllGroups(data.splitGroups);markDataUpdate("movement+portfolio");saveState();updateYearOptions();generateRecurring(false);renderAll();updateMarketPrices(false);uiAlert("Datos importados correctamente.",{icon:"success",title:"Importación"})}catch{uiError("Archivo no válido.","Importación")}};r.readAsText(file);
}
async function clearAll(){if(!(await uiConfirm("Se borrarán movimientos, categorías, recurrentes, patrimonio y gastos compartidos de tu cuenta. Exporta antes una copia.",{title:"¿Borrar todos los datos?",danger:true,confirmText:"Borrar todo"})))return;setState(defaultState());replaceAllGroups([]);saveState();setupPeriodSelectors();renderAll()}

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initSettings(){
 initApplePaySettings();
 el("exportData").onclick=exportData;el("exportRecovery").onclick=exportRecovery;el("importData").onchange=e=>importData(e.target.files[0]);el("clearAll").onclick=clearAll;
}
