// Página Objetivos.
import { state } from "../app-state.js";
import { isDebt } from "../core/accounts.js";
import { todayISO } from "../core/dates.js";
import { escapeHtml, euro, fmtRate } from "../core/format.js";
import { goalAssets, goalStatus } from "../core/goals.js";
import { parseRate } from "../core/interest.js";
import { uuid } from "../core/state.js";
import { saveState } from "../data/persistence.js";
import { iconBtn } from "./movements.js";
import { uiConfirm, uiError } from "../ui/dialogs.js";
import { el, toast } from "../ui/dom.js";
import { barHtml } from "../ui/rankings.js";
import { renderAll } from "../ui/render.js";

// ---------- Objetivos de ahorro (hucha formada por activos) ----------
// goal: {id,name,target?,targetDate?,expectedReturn?,assetIds:[],createdAt}. Lo ahorrado es la suma del valor de sus activos;
// la aportación mensual, la de los recurrentes de Inversión que van a esos activos (hasta su último pago, si lo tienen).
let editingGoalId=null;
export function renderGoals(){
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

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initGoals(){
 el("saveGoal").onclick=saveGoal;el("cancelGoal").onclick=()=>{cancelGoalEdit();el("goalFormDetails").open=false};
}
