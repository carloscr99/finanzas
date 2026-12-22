// Página Movimientos: alta, edición, búsqueda y cambios en bloque.
import { state } from "../app-state.js";
import { NO_ACCOUNT, legacyCurrentAccount, movementAccountId, movementAccounts } from "../core/accounts.js";
import { escapeHtml, euro, formatDate, intFmt } from "../core/format.js";
import { getCat, uuid } from "../core/state.js";
import { markDataUpdate, nowISO } from "../data/meta.js";
import { saveState } from "../data/persistence.js";
import { accountAffectsPortfolio, accountLabel, applyInvestmentMovementToAsset, applyMovementEffects, applyMovementToAccount, currentAccountSnapshot, defaultAccount, keepCurrentAccountsByDifference, latestAssetPrice, linkSavingsAccount, movementUnitsInfo } from "../data/portfolio.js";
import { updateMarketPrices } from "../data/prices.js";
import { uiConfirm, uiError } from "../ui/dialogs.js";
import { el, toast } from "../ui/dom.js";
import { catIconSvg } from "../ui/icon-picker.js";
import { showPage } from "../ui/navigation.js";
import { updateYearOptions } from "../ui/period.js";
import { openQuickSheet } from "../ui/quick-sheet.js";
import { goToSplitGroup } from "./split.js";
import { renderAll } from "../ui/render.js";

const movementFilterIds=["searchText","searchType","searchAccount","searchFrom","searchTo"];
function renderFilterOptions(select,options,selected=select.value){
 select.replaceChildren(new Option("Todas",""),...options);
 if([...select.options].some(option=>option.value===selected))select.value=selected;
}
function selectedSearchCategories(){
 return new Set([...el("searchCategoryOptions").querySelectorAll("input:checked")].map(input=>input.value));
}
function updateSearchCategorySummary(){
 const categories=selectedSearchCategories();
 const name=categories.size===1?getCat([...categories][0])?.name:null;
 el("searchCategorySummary").textContent=name||(categories.size?`${categories.size} categorías`:"Todas");
}
function renderSearchCategories(selected=selectedSearchCategories()){
 const type=el("searchType").value;
 const categories=state.categories.filter(c=>!type||c.type===type).sort((a,b)=>a.name.localeCompare(b.name,"es"));
 el("searchCategoryOptions").innerHTML=categories.map(c=>`<label><input type="checkbox" value="${escapeHtml(c.id)}"${selected.has(c.id)?" checked":""}><span>${escapeHtml(c.name)}</span></label>`).join("")||'<p class="empty">No hay categorías de este tipo.</p>';
 updateSearchCategorySummary();
}
export function renderMovementFilters(){
 renderSearchCategories();
 const accounts=movementAccounts().sort((a,b)=>a.name.localeCompare(b.name,"es"));
 const options=accounts.map(a=>new Option(a.name,a.id));
 options.push(new Option("Fuera del patrimonio",NO_ACCOUNT));
 renderFilterOptions(el("searchAccount"),options);
}
// Guardado único de movimientos (formulario de escritorio y hoja rápida). Devuelve un mensaje de error o null.
// Participaciones a partir del importe y la última cotización del activo (6 decimales). null si el activo no tiene cotización.
export function estimateUnits(amount,asset){
 const price=latestAssetPrice(asset);
 return price>0&&Number.isFinite(amount)&&amount>0?Math.round(amount/price*1e6)/1e6:null;
}
export function persistMovement(d,id){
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
     if(categoryId!==prev.categoryId||type!==prev.type)delete next.categoryInferred;
     if(accountId)next.accountId=accountId;
     // Traspaso entre fondos: mueve el activo, pero en las estadísticas cuenta 0 (ownAmount) porque no es dinero nuevo.
     if(d.transfer&&usesUnits){next.transfer=true;next.ownAmount=0}else if(prev.transfer){delete next.transfer;delete next.ownAmount}
     if(usesUnits){next.assetId=assetId;next.units=units;if(estimated)next.unitsEstimated=true;else delete next.unitsEstimated}else{const wasLinked=!!prev.assetId;delete next.assetId;delete next.units;if(wasLinked)linkSavingsAccount(next)}
     const curBefore=currentAccountSnapshot([prev,next]);
     state.movements[i]=next;applyMovementEffects(next,1);
     keepCurrentAccountsByDifference(curBefore,prev,next);
   }else return "Este movimiento ya no está disponible.";
 }else{
   const m={id:uuid(),date,type,categoryId,description,amount,createdAt:nowISO()};
   if(accountId)m.accountId=accountId;
   if(d.transfer&&usesUnits){m.transfer=true;m.ownAmount=0}
   if(usesUnits){m.assetId=assetId;m.units=units;if(estimated)m.unitsEstimated=true}else linkSavingsAccount(m);
   state.movements.push(m);applyMovementEffects(m,1);
 }
 markDataUpdate(type==="Inversión"||accountAffectsPortfolio(accountId)?"movement+portfolio":"movement");
 saveState({notify:true});updateYearOptions();renderAll();if(usesUnits)updateMarketPrices(false);
 return null;
}
// Un movimiento de un gasto compartido se cambia desde su grupo, que es quien lo calcula.
function openSplitOwner(movement){
 if(!movement?.split||!goToSplitGroup(movement.split.groupId))return false;
 toast("Este movimiento sale de un gasto compartido: cámbialo desde su grupo");return true;
}
// Nota junto al importe de un movimiento compartido: qué parte cuenta en las estadísticas.
export function ownAmountNote(m){
 if(m.ownAmount==null||Number(m.ownAmount)===Number(m.amount))return "";
 if(m.transfer)return "traspaso, no cuenta como inversión";
 return Number(m.ownAmount)>0?`tu parte ${euro.format(m.ownAmount)}`:m.split?.kind==="payment"?"liquidación, no cuenta":"no cuenta como gasto";
}
function editMovement(id){
 const movement=state.movements.find(m=>m.id===id);
 if(movement&&!openSplitOwner(movement))openQuickSheet(movement);
}
export function deleteMovementById(id){const m=state.movements.find(x=>x.id===id);if(m)applyMovementEffects(m,-1);state.movements=state.movements.filter(x=>x.id!==id);markDataUpdate(m?.type==="Inversión"||accountAffectsPortfolio(m?.accountId)?"movement+portfolio":"movement");saveState();renderAll()}
async function deleteMovement(id){if(openSplitOwner(state.movements.find(m=>m.id===id)))return;if(!(await uiConfirm("Esta acción no se puede deshacer.",{title:"¿Eliminar este movimiento?",danger:true,confirmText:"Eliminar"})))return;deleteMovementById(id);toast("Movimiento eliminado")}
// Orden: fecha descendente y, dentro del mismo día, hora de creación descendente.
// Los movimientos antiguos sin createdAt cuentan como anteriores y se desempatan por su posición (orden de alta).
function movementComparator(){
 const idx=new Map(state.movements.map((m,i)=>[m.id,i]));
 return(a,b)=>b.date.localeCompare(a.date)||String(b.createdAt||"").localeCompare(String(a.createdAt||""))||(idx.get(b.id)??0)-(idx.get(a.id)??0);
}
function movementSearchResults(){
 const q=el("searchText").value.trim().toLowerCase(),type=el("searchType").value,categories=selectedSearchCategories(),from=el("searchFrom").value,to=el("searchTo").value;
 const account=el("searchAccount").value,accountId=account===NO_ACCOUNT?"":account;
 const legacyId=account?(legacyCurrentAccount()?.id||""):"";
 return state.movements.filter(m=>{
   const c=getCat(m.categoryId)?.name||"";
   return (!q||(m.description+" "+c).toLowerCase().includes(q))&&(!type||m.type===type)&&(!categories.size||categories.has(m.categoryId))
    &&(!account||movementAccountId(m,legacyId)===accountId)&&(!from||m.date>=from)&&(!to||m.date<=to);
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
 state.movements.forEach(m=>{if(!ids.has(m.id))return;if(m.assetId&&m.units>0)applyInvestmentMovementToAsset(m,-1);applyMovementToAccount(m,-1);delete m.assetId;delete m.units;delete m.categoryInferred;m.type=type;m.categoryId=categoryId;applyMovementToAccount(m,1)});
 markDataUpdate("movement+portfolio");saveState();toggleBulkPanel(false);renderAll();
 toast(`${intFmt.format(movs.length)} movimientos pasados a ${type} › ${cat.name}`);
}
// Botón de acción solo con icono (editar, borrar, pausar…); el texto va en aria-label y en el tooltip.
export function iconBtn(cls,attrs,icon,label){return `<button type="button" class="${cls} small icon-btn" ${attrs} aria-label="${label}" title="${label}"><svg class="ico" aria-hidden="true"><use href="#${icon}"/></svg></button>`}
// Etiqueta de cuenta en los listados: en recurrentes solo cuando no es la cuenta por defecto (el caso normal no se etiqueta).
export function movementAccountTag(m){if(!m.accountId)return "";const def=defaultAccount()?.id||"";return m.accountId===def?"":accountLabel(m)}
// En Movimientos la cuenta sale siempre, también en apuntes antiguos sin cuenta guardada (pertenecen a la cuenta corriente original).
function movementAccountLabel(m){return accountLabel(m)}
function movementOrigin(m){
 if(String(m.id).startsWith("applepay-"))return '<span class="movement-origin movement-origin-apple-pay">Apple Pay</span>';
 if(m.recurringId)return '<span class="movement-origin movement-origin-recurring">Recurrente</span>';
 if(m.split&&!m.split.adopted)return '<span class="movement-origin movement-origin-split">Compartido</span>';
 return '<span class="movement-origin">Manual</span>';
}
function movementTotalLabel(movements){
 const totals=new Map();
 for(const {type,amount} of movements){
   const value=Number(amount);
   totals.set(type,(totals.get(type)||0)+(Number.isFinite(value)?value:0));
 }
 const selectedType=el("searchType").value;
 if(!totals.size&&selectedType)totals.set(selectedType,0);
 return [["Gasto","gastos"],["Ingreso","ingresos"],["Inversión","inversiones"]]
  .filter(([type])=>totals.has(type))
  .map(([type,label])=>`${euro.format(totals.get(type))} en ${label}`)
  .join(" · ")||euro.format(0);
}
export function renderMovements(){
 const movs=movementSearchResults(),count=intFmt.format(movs.length);
 const countLabel=movs.length===1?"movimiento visible":"movimientos visibles";
 const nFilters=movementFilterIds.filter(id=>el(id).value.trim()).length+(selectedSearchCategories().size?1:0);
 const total=nFilters?` · ${movementTotalLabel(movs)}`:"";
 el("visibleCount").textContent=count;
 el("visibleCountLabel").textContent=countLabel;
 el("visibleTotal").textContent=total;
 el("visibleTotal").hidden=!total;
 el("movementTable").innerHTML=movs.length?movs.map(m=>{const u=movementUnitsInfo(m);return `<tr><td>${formatDate(m.date)}</td><td><span class="pill ${m.type}">${m.type}</span></td><td><span class="cat-cell">${catIconSvg(getCat(m.categoryId))}${escapeHtml(getCat(m.categoryId)?.name||"Sin categoría")}</span></td><td>${escapeHtml(m.description)}${movementOrigin(m)}</td><td class="muted mv-account">${escapeHtml(movementAccountLabel(m)||"—")}</td><td class="amount">${euro.format(m.amount)}${u?` <span class="badge"${u.estimated?` title="Aproximadas: importe ÷ última cotización de prices.json"`:""}>${u.text}</span>`:""}${ownAmountNote(m)?` <span class="badge">${ownAmountNote(m)}</span>`:""}</td><td class="actions">${iconBtn("secondary",`data-edit="${m.id}"`,"i-pencil","Editar")}${iconBtn("danger",`data-del="${m.id}"`,"i-trash","Borrar")}</td></tr>`}).join(""):`<tr><td colspan="7" class="empty">No hay movimientos.</td></tr>`;
 el("movementTable").querySelectorAll("[data-edit]").forEach(b=>b.onclick=()=>editMovement(b.dataset.edit));
 el("movementTable").querySelectorAll("[data-del]").forEach(b=>b.onclick=()=>deleteMovement(b.dataset.del));
 // Lista táctil para móvil (agrupada por día; tocar abre la hoja de edición). El círculo lleva el icono de la categoría con el color del tipo; signo + texto: el tipo nunca se indica solo por color.
 const list=el("movementList"),LIMIT=300,shown=movs.slice(0,LIMIT);let html="",lastDate="";
 const historyCount=`<div class="movement-history-count"><b>${count}</b> ${countLabel}${total?`<span class="movement-filter-total">${escapeHtml(total)}</span>`:""}</div>`;
 const TYPE_UI={Gasto:{cls:"negative",k:"g",sign:"−"},Ingreso:{cls:"positive",k:"i",sign:"+"},"Inversión":{cls:"inv",k:"v",sign:""}};
 shown.forEach(m=>{
   if(m.date!==lastDate){
     if(html)html+="</div>";
     lastDate=m.date;
     html+=`<div class="mday">${formatDate(m.date)}</div><div class="movement-day-items">`;
   }
   const t=TYPE_UI[m.type]||TYPE_UI.Gasto,u=movementUnitsInfo(m),account=movementAccountLabel(m);
   const origin=`<span class="movement-origin-group">${account?'<span aria-hidden="true">· </span>':""}${movementOrigin(m)}</span>`;
   const details=`<small class="movement-meta"><span class="movement-type">${escapeHtml(m.type)}</span> · ${escapeHtml(getCat(m.categoryId)?.name||"Sin categoría")}<span class="movement-account">${account?`${escapeHtml(account)} `:""}${origin}</span></small>`;
   html+=`<button type="button" class="mitem" data-id="${m.id}"><span class="mico ${t.k}">${catIconSvg(getCat(m.categoryId))}</span><span class="mtext"><b>${escapeHtml(m.description)}</b>${details}</span><span class="mamt"><span class="amt ${t.cls}">${t.sign}${euro.format(m.amount)}</span>${u?`<small class="munits"${u.estimated?' title="Aproximadas: importe ÷ última cotización de prices.json"':""}>${u.text}</small>`:""}${ownAmountNote(m)?`<small class="munits">${ownAmountNote(m)}</small>`:""}</span></button>`;
 });
 if(html)html+="</div>";
 if(!html)html=`<div class="empty-state"><svg class="ico" aria-hidden="true"><use href="#i-list"/></svg><p>${state.movements.length?"Ningún movimiento coincide con los filtros.":"Todavía no hay movimientos."}</p><button type="button" class="primary" data-empty-add>Añadir movimiento</button></div>`;
 if(movs.length>LIMIT)html+=`<div class="empty">Mostrando ${intFmt.format(LIMIT)} de ${intFmt.format(movs.length)}. Usa los filtros para acotar.</div>`;
 list.innerHTML=historyCount+html;
 list.querySelectorAll("[data-id]").forEach(b=>b.onclick=()=>editMovement(b.dataset.id));
 const emptyAdd=list.querySelector("[data-empty-add]");if(emptyAdd)emptyAdd.onclick=()=>openQuickSheet(null);
 el("toggleFilters").textContent=nFilters?`Filtros (${nFilters})`:"Filtros";
}

// ---------- Ir a Movimientos con un filtro ya aplicado (desde gráficos y tabla) ----------
export function goToMovements(filter){
 el("searchText").value="";el("searchType").value=filter.type||"";el("searchAccount").value="";
 el("searchCategory").open=false;
 renderSearchCategories(new Set(filter.categoryId?[filter.categoryId]:[]));
 el("searchFrom").value=filter.from||"";el("searchTo").value=filter.to||"";
 const parts=[filter.type?{Gasto:"Gastos",Ingreso:"Ingresos","Inversión":"Inversiones"}[filter.type]:"Todos los tipos",filter.categoryId?(getCat(filter.categoryId)?.name||""):"todas las categorías",filter.label||""].filter(Boolean);
 el("filterNoticeText").textContent="Filtro aplicado desde el Dashboard: "+parts.join(" · ");
 el("filterNotice").hidden=false;
 showPage("movements");renderMovements();
 setTimeout(()=>el("movementTable").scrollIntoView({behavior:"smooth",block:"start"}),80);
}
function clearMovementFilters(){
 movementFilterIds.forEach(id=>el(id).value="");
 el("searchCategory").open=false;
 renderSearchCategories(new Set());
 el("filterNotice").hidden=true;renderMovements();
}

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initMovements(){
 const categoryPicker=el("searchCategory"),categorySummary=categoryPicker.querySelector("summary");
 const refreshFilteredMovements=()=>{el("filterNotice").hidden=true;renderMovements()};
 const closeCategoryPicker=()=>{categoryPicker.open=false;categorySummary.focus({preventScroll:true})};
 movementFilterIds.forEach(id=>el(id).addEventListener(id==="searchText"?"input":"change",()=>{
  if(id==="searchType")renderSearchCategories();
  refreshFilteredMovements();
 }));
 el("searchCategoryOptions").addEventListener("change",()=>{updateSearchCategorySummary();refreshFilteredMovements()});
 el("clearSearchCategories").onclick=()=>{
  el("searchCategoryOptions").querySelectorAll("input:checked").forEach(input=>input.checked=false);
  updateSearchCategorySummary();refreshFilteredMovements();
 };
 el("closeSearchCategories").onclick=closeCategoryPicker;
 categoryPicker.addEventListener("keydown",event=>{
  if(event.key==="Escape"&&categoryPicker.open){event.preventDefault();closeCategoryPicker()}
 });
 document.addEventListener("click",event=>{if(categoryPicker.open&&!categoryPicker.contains(event.target))categoryPicker.open=false});
 el("clearFilters").onclick=clearMovementFilters;
 el("bulkToggle").onclick=()=>toggleBulkPanel(el("bulkPanel").hidden);el("bulkCancel").onclick=()=>toggleBulkPanel(false);el("bulkType").onchange=updateBulkCategories;el("bulkApply").onclick=bulkRecategorize;
 el("toggleFilters").onclick=()=>{
  const collapsed=el("searchbar").classList.toggle("collapsed");
  if(collapsed)categoryPicker.open=false;
  el("toggleFilters").setAttribute("aria-expanded",String(!collapsed));
 };
}
