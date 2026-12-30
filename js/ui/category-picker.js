// Selector con búsqueda para los formularios de movimientos y recurrentes.
import { escapeHtml } from "../core/format.js";
import { normText } from "../core/text.js";
import { el } from "./dom.js";
import { catIconSvg } from "./icon-picker.js";

export function createCategoryPicker(prefix,{onSelect,onSearch,emptyLabel="Crea una categoría de este tipo"}={}){
 const id=`${prefix}Category`;
 const picker=el(`${id}Picker`);
 picker.innerHTML=`
   <span class="category-picker-label" id="${id}Label">Categoría</span>
   <input type="hidden" id="${id}">
   <button type="button" class="category-picker-toggle" id="${id}Toggle" aria-labelledby="${id}Label ${id}Value" aria-expanded="false" aria-controls="${id}Options">
     <span class="category-picker-value" id="${id}Value"></span><svg class="ico sm" aria-hidden="true"><use href="#i-caret-right"/></svg>
   </button>
   <div class="category-picker-options" id="${id}Options" role="group" aria-labelledby="${id}Label" hidden>
     <div class="movement-category-search">
       <label for="${id}Search">Buscar categoría</label>
       <input type="search" id="${id}Search" placeholder="Nombre de la categoría" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" aria-controls="${id}Results">
     </div>
     <div class="category-picker-results" id="${id}Results"></div>
     <p class="category-picker-empty" role="status" hidden>No hay categorías que coincidan.</p>
   </div>`;
 const toggle=el(`${id}Toggle`),value=el(id),label=el(`${id}Value`);
 const panel=el(`${id}Options`),search=el(`${id}Search`),results=el(`${id}Results`);
 const empty=panel.querySelector(".category-picker-empty");
 let categories=[],lastOptions="";

 function filter(){
  const query=normText(search.value.trim());
  let matches=false;
  for(const option of results.children){
   option.hidden=!option.dataset.search.includes(query);
   if(!option.hidden)matches=true;
  }
  empty.hidden=matches;
  results.scrollTop=0;
 }
 function close(){
  panel.hidden=true;
  toggle.setAttribute("aria-expanded","false");
  panel.style.removeProperty("--category-options-height");
 }
 function render(nextCategories,{selectedId=value.value,defaultToFirst=true,suggested=false}={}){
  categories=nextCategories;
  const selected=categories.find(category=>category.id===selectedId)||(defaultToFirst?categories[0]:null);
  value.value=selected?.id||"";
  label.innerHTML=selected
    ?`${catIconSvg(selected)}<span>${escapeHtml(selected.name)}${suggested?' <small class="category-suggested">Sugerida</small>':""}</span>`
    :`<span>${categories.length?"Selecciona una categoría":escapeHtml(emptyLabel)}</span>`;
  toggle.disabled=!categories.length;
  if(toggle.disabled)close();
  const options=categories.map(category=>`
    <button type="button" class="movement-category-option" data-category-id="${escapeHtml(category.id)}" data-search="${escapeHtml(normText(category.name))}" aria-pressed="${category===selected}">
      ${catIconSvg(category)}<span>${escapeHtml(category.name)}</span>
    </button>`).join("");
  if(options!==lastOptions){
   results.innerHTML=options;
   lastOptions=options;
   filter();
  }
 }

 toggle.onclick=()=>{
  if(!panel.hidden){close();return}
  search.value="";
  filter();
  panel.hidden=false;
  toggle.setAttribute("aria-expanded","true");
  search.focus({preventScroll:true});
  onSearch?.();
 };
 search.addEventListener("input",()=>{
  filter();
  onSearch?.();
 });
 results.addEventListener("click",event=>{
  const option=event.target.closest(".movement-category-option");
  if(!option)return;
  const previous=value.value;
  render(categories,{selectedId:option.dataset.categoryId});
  close();
  toggle.focus({preventScroll:true});
  onSelect?.(value.value,previous);
 });
 picker.addEventListener("keydown",event=>{
  if(panel.hidden||event.isComposing)return;
  if(event.key==="Escape"){
   event.preventDefault();
   event.stopPropagation();
   close();
   toggle.focus();
  }
  if(event.key==="ArrowDown"||event.key==="ArrowUp"){
   const options=[...results.querySelectorAll("button:not([hidden])")];
   const index=options.indexOf(document.activeElement);
   const next=index<0?(event.key==="ArrowDown"?0:options.length-1):index+(event.key==="ArrowDown"?1:-1);
   event.preventDefault();
   options[Math.max(0,Math.min(next,options.length-1))]?.focus();
  }
  if(event.key==="Enter"&&document.activeElement===search){
   event.preventDefault();
   results.querySelector("button:not([hidden])")?.click();
  }
 });
 document.addEventListener("click",event=>{
  if(!panel.hidden&&!picker.contains(event.target))close();
 });

 return{
  render,close,
  get searching(){return !panel.hidden&&document.activeElement===search},
  scrollDelta(top,bottom){
   const gap=8;
   panel.style.setProperty("--category-options-height",`${Math.max(0,bottom-top-2*gap)}px`);
   const bounds=panel.getBoundingClientRect();
   if(bounds.top<top+gap)return bounds.top-top-gap;
   return Math.max(0,bounds.bottom-bottom+gap);
  },
 };
}
