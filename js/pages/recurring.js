// Página Recurrentes: movimientos programados y su generación.
import { state } from "../app-state.js";
import { addMonthsISO, daysInMonthUTC, freqLabel, nextDate, todayISO } from "../core/dates.js";
import { escapeHtml, euro, formatDate } from "../core/format.js";
import { accrueInterest } from "../core/interest.js";
import { recurringEnded, recurringRemaining } from "../core/recurring.js";
import { getCat, uuid } from "../core/state.js";
import { markDataUpdate, nowISO } from "../data/meta.js";
import { appReady, currentUser, saveState, startupUpdatesPending, startupUpdatesRunning } from "../data/persistence.js";
import { applyMovementEffects, linkFundEstimate, linkSavingsAccount, renderAccountSelect, resetAccountSelect } from "../data/portfolio.js";
import { iconBtn, movementAccountTag } from "./movements.js";
import { uiAlert, uiConfirm, uiError } from "../ui/dialogs.js";
import { el, toast } from "../ui/dom.js";
import { catLabel } from "../ui/icon-picker.js";
import { updateYearOptions } from "../ui/period.js";
import { renderAll } from "../ui/render.js";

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
export function updateRecurringCategories(){
 const type=el("rType").value,cats=state.categories.filter(c=>c.type===type).sort((a,b)=>a.name.localeCompare(b.name,"es")),cur=el("rCategory").value;
 el("rCategory").innerHTML=cats.length?cats.map(c=>`<option value="${c.id}">${escapeHtml(c.name)}</option>`).join(""):`<option value="">Sin categorías</option>`;
 if(cur&&cats.some(c=>c.id===cur))el("rCategory").value=cur;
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
export function generateRecurring(showAlert=false){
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
export function checkPendingRecurring(){
 if(!appReady||!currentUser||startupUpdatesPending||startupUpdatesRunning||document.visibilityState!=="visible")return;
 generateRecurring(false);
}
function recurringNextCell(r){
 if(recurringEnded(r))return `<span class="muted">Terminado</span><br><small class="muted">último ${formatDate(r.endDate)}</small>`;
 if(!r.endDate)return formatDate(r.nextDate);
 const n=recurringRemaining(r);
 return `${formatDate(r.nextDate)}<br><small class="muted">${n===1?"último pago":`quedan ${n} · hasta ${formatDate(r.endDate)}`}</small>`;
}
export function renderRecurring(){
 const rows=[...state.recurring].sort((a,b)=>(a.nextDate||"").localeCompare(b.nextDate||""));
 el("recurringTable").innerHTML=rows.length?rows.map(r=>`<tr><td>${escapeHtml(r.description)}${movementAccountTag(r)?`<br><small class="muted">${escapeHtml(movementAccountTag(r))}</small>`:""}</td><td><span class="pill ${r.type}">${r.type}</span></td><td>${catLabel(getCat(r.categoryId))}</td><td>${euro.format(r.amount)}</td><td>${freqLabel(r.frequency)}</td><td>${recurringNextCell(r)}</td><td class="actions">${iconBtn("secondary",`data-editrec="${r.id}"`,"i-pencil","Editar")}${r.active===false?iconBtn("secondary",`data-toggle="${r.id}"`,"i-play","Activar"):iconBtn("secondary",`data-toggle="${r.id}"`,"i-pause","Pausar")}${iconBtn("danger",`data-delrec="${r.id}"`,"i-trash","Borrar")}</td></tr>`).join(""):`<tr><td colspan="7" class="empty">No hay recurrentes.</td></tr>`;
 el("recurringTable").querySelectorAll("[data-editrec]").forEach(b=>b.onclick=()=>editRecurring(b.dataset.editrec));
 el("recurringTable").querySelectorAll("[data-toggle]").forEach(b=>b.onclick=async()=>{const r=state.recurring.find(x=>x.id===b.dataset.toggle);if(!r)return;const paused=r.active===false;
   if(!(await uiConfirm(paused?`Volverá a generar movimientos desde el ${formatDate(r.nextDate)}; si esa fecha ya pasó, se crearán los pendientes al generar.`:"No generará movimientos hasta que lo actives de nuevo.",{title:`¿${paused?"Activar":"Pausar"} «${escapeHtml(r.description)}»?`,confirmText:paused?"Activar":"Pausar"})))return;
   r.active=paused;saveState();renderAll()});
 el("recurringTable").querySelectorAll("[data-delrec]").forEach(b=>b.onclick=async()=>{if(await uiConfirm("Dejará de generarse; los movimientos ya creados se conservan.",{title:"¿Eliminar este recurrente?",danger:true,confirmText:"Eliminar"})){state.recurring=state.recurring.filter(x=>x.id!==b.dataset.delrec);if(editingRecurringId===b.dataset.delrec)cancelRecurringEdit();saveState();renderAll()}});
}

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initRecurring(){
 el("rStartDate").value=todayISO();
 el("rType").onchange=updateRecurringCategories;
 el("addRecurring").onclick=addRecurring;el("cancelRecurringEdit").onclick=cancelRecurringEdit;
 el("generateRecurring").onclick=()=>generateRecurring(true);
 setInterval(checkPendingRecurring,60000); // por si la app se queda abierta y cambia el día sin salir de ella
}
