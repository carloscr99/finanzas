// Página Categorías.
import { state } from "../app-state.js";
import { escapeHtml } from "../core/format.js";
import { getCat, uuid } from "../core/state.js";
import { normText } from "../core/text.js";
import { markDataUpdate } from "../data/meta.js";
import { saveState } from "../data/persistence.js";
import { uiConfirm, uiError, uiPrompt } from "../ui/dialogs.js";
import { el, toast } from "../ui/dom.js";
import { applyIconChoice, catIconSvg, categoryIcon, chooseCategoryIcon, pickIcon } from "../ui/icon-picker.js";
import { renderAll } from "../ui/render.js";

// Icono elegido para la categoría que se está creando (null = automático según el nombre).
let newCatIcon=null;
function renderNewCatIcon(){el("cIconBtn").innerHTML=catIconSvg({name:el("cName").value,type:el("cType").value,...(newCatIcon||{})},"ico")}
async function chooseNewCatIcon(){
 const draft={name:el("cName").value,type:el("cType").value,...(newCatIcon||{})};
 const choice=await pickIcon("Icono de la nueva categoría",categoryIcon(draft),!!newCatIcon);if(!choice)return;
 newCatIcon=choice==="auto"?null:choice;renderNewCatIcon();
}
export function renderCategoryList(){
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

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initCategories(){
 el("categorySearch").addEventListener("input",renderCategoryList);
 el("categoryFilterType").addEventListener("change",renderCategoryList);
 el("clearCategoryFilters").onclick=()=>{
  el("categorySearch").value="";
  el("categoryFilterType").value="";
  renderCategoryList();
 };
 el("addCategory").onclick=addCategory;el("cIconBtn").onclick=chooseNewCatIcon;
 el("cName").addEventListener("input",renderNewCatIcon);el("cType").addEventListener("change",renderNewCatIcon);renderNewCatIcon();
}
