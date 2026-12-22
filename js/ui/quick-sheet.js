// Hoja de alta y edición rápida de movimientos.
import { state } from "../app-state.js";
import { suggestCategory } from "../core/categorize.js";
import { NO_ACCOUNT, isInvestmentAsset, movementAccountId } from "../core/accounts.js";
import { addDaysISO, todayISO } from "../core/dates.js";
import { escapeHtml, euro } from "../core/format.js";
import { normText } from "../core/text.js";
import { defaultAccount, investmentCategoryUsesUnits, renderAccountSelect, renderInvestmentAssetSelect, updateQuickAccountHint, updateUnitsHint } from "../data/portfolio.js";
import { deleteMovementById, persistMovement } from "../pages/movements.js";
import { splitAddAction } from "../pages/split.js";
import { uiConfirm, uiError } from "./dialogs.js";
import { el, isMobile, parseAmount, toast } from "./dom.js";
import { catIconSvg } from "./icon-picker.js";
import { currentPage, sheetIsOpen, syncBackTrap } from "./navigation.js";

// categoryTouched: el usuario ha elegido la categoría a mano; categorySuggested: la ha puesto la app por el concepto.
const qs={editId:null,initialValues:"",lastAmountInput:"",categoryTouched:false,categorySuggested:false};
const amountInputPattern=/^\d*(?:[.,]\d*)?$/;
export function quickMovementType(){return el("qsType").querySelector("input:checked").value}
function categoryUsage(type){const c=new Map();state.movements.forEach(m=>{if(m.type===type)c.set(m.categoryId,(c.get(m.categoryId)||0)+1)});return c}
function qsCategories(){const type=quickMovementType(),usage=categoryUsage(type);return state.categories.filter(c=>c.type===type).sort((a,b)=>(usage.get(b.id)||0)-(usage.get(a.id)||0)||a.name.localeCompare(b.name,"es"))}
function setQsCategoryOptionsOpen(open){
 const dropdown=el("qsCategoryOptions");
 el("qsCategoryToggle").setAttribute("aria-expanded",String(open));
 dropdown.hidden=!open;
 if(open){
   el("qsCategorySearch").value="";
   filterQsCategoryOptions();
 }else{
   dropdown.style.removeProperty("--category-options-height");
 }
}
function filterQsCategoryOptions(){
 const query=normText(el("qsCategorySearch").value.trim());
 const results=el("qsCategoryResults");
 let visible=0;
 for(const option of results.querySelectorAll("button")){
   option.hidden=!option.dataset.search.includes(query);
   if(!option.hidden)visible++;
 }
 el("qsCategoryEmpty").hidden=visible>0;
 results.scrollTop=0;
}
function selectQsCategory(category){
 el("qsCategory").value=category?.id||"";
 el("qsCategoryValue").innerHTML=category
   ?`${catIconSvg(category)}<span>${escapeHtml(category.name)}${qs.categorySuggested?' <small class="category-suggested">Sugerida</small>':""}</span>`
   :"<span>Crea una categoría de este tipo</span>";
}
function renderQsCategories(selectedId){
 const categories=qsCategories(),selected=categories.find(c=>c.id===selectedId)||categories[0];
 const options=el("qsCategoryResults");
 setQsCategoryOptionsOpen(false);
 el("qsCategorySearch").value="";
 selectQsCategory(selected);
 el("qsCategoryToggle").disabled=!selected;
 options.replaceChildren();
 for(const category of categories){
   const option=document.createElement("button");
   option.type="button";
   option.className="movement-category-option";
   option.dataset.search=normText(category.name);
   option.setAttribute("aria-pressed",String(category===selected));
   option.innerHTML=`${catIconSvg(category)}<span>${escapeHtml(category.name)}</span>`;
   option.onclick=()=>{
     const wasSuggested=qs.categorySuggested;
     qs.categoryTouched=true;qs.categorySuggested=false;
     if(el("qsCategory").value!==category.id||wasSuggested)renderQsCategories(category.id);
     else setQsCategoryOptionsOpen(false);
     el("qsCategoryToggle").focus({preventScroll:true});
   };
   options.append(option);
 }
 filterQsCategoryOptions();
 updateQsInvest(true);
}
// Al escribir el concepto de un movimiento nuevo se propone la categoría, salvo que el usuario ya haya elegido una.
function applyCategorySuggestion(){
 if(qs.editId||qs.categoryTouched)return;
 const id=suggestCategory(el("qsDesc").value,quickMovementType(),state);
 if(id){if(!qs.categorySuggested||el("qsCategory").value!==id){qs.categorySuggested=true;renderQsCategories(id)}}
 else if(qs.categorySuggested){qs.categorySuggested=false;renderQsCategories()}
}
function updateQsInvest(reset){
 const categoryId=el("qsCategory").value,compatible=state.assets.filter(isInvestmentAsset);
 const show=investmentCategoryUsesUnits(quickMovementType(),categoryId,compatible);
 el("qsInvest").hidden=!show;el("qsAccount").disabled=show&&el("qsTransfer").checked;
 if(!show)return;
 renderInvestmentAssetSelect("qsAsset",categoryId,compatible,reset);
 updateUnitsHint("qsAmount","qsAsset","qsUnits","qsUnitsHint");
}
function updateDescSuggestions(){
 const seen=new Set(),out=[];
 [...state.movements].sort((a,b)=>b.date.localeCompare(a.date)).forEach(m=>{const d=(m.description||"").trim();if(d&&!seen.has(d.toLowerCase())){seen.add(d.toLowerCase());out.push(d)}});
 el("qsDescList").innerHTML=out.slice(0,40).map(d=>`<option value="${escapeHtml(d)}">`).join("");
}
export function syncQuickDateButtons(){
 const date=el("qsDate").value,today=todayISO();
 el("quickSheet").querySelectorAll("[data-day]").forEach(b=>{
   b.setAttribute("aria-pressed",String(date===addDaysISO(today,Number(b.dataset.day))));
 });
}
function quickMovementFormValues(){
 return JSON.stringify({
   amount:el("qsAmount").value,
   type:quickMovementType(),
   description:el("qsDesc").value,
   category:el("qsCategory").value,
   date:el("qsDate").value,
   account:el("qsAccountWrap").hidden?"":el("qsAccount").value,
   asset:el("qsInvest").hidden?"":el("qsAsset").value,
   units:el("qsInvest").hidden?"":el("qsUnits").value,
   transfer:!el("qsInvest").hidden&&el("qsTransfer").checked
 });
}
// Un traspaso entre fondos no sale de ninguna cuenta: se fija «Ninguna» y se bloquea el selector mientras esté marcado.
function syncQuickTransfer(){
 const on=!el("qsInvest").hidden&&el("qsTransfer").checked;
 if(on)el("qsAccount").value=NO_ACCOUNT;
 el("qsAccount").disabled=on;
 updateQuickAccountHint();
 if(on&&!el("qsAccountWrap").hidden)el("qsAccountHint").textContent="Traspaso entre fondos: no sale de ninguna cuenta.";
}
function fillQuickMovementForm(movement){
 qs.editId=movement?.id||null;qs.categoryTouched=false;qs.categorySuggested=false;
 el("qsTitle").textContent=movement?"Editar movimiento":"Nuevo movimiento";
 el("qsDelete").hidden=!movement;el("qsSaveMore").hidden=!!movement;el("qsSave").textContent=movement?"Guardar cambios":"Guardar movimiento";
 qs.lastAmountInput=movement?String(movement.amount).replace(".",","):"";
 el("qsAmount").value=qs.lastAmountInput;
 el("qsDesc").value=movement?movement.description:"";
 el("qsDate").value=movement?movement.date:todayISO();
 syncQuickDateButtons();
 el("qsUnits").value=movement?.units?String(movement.units).replace(".",","):"";
 el("qsTransfer").checked=!!movement?.transfer;
 const types=[...el("qsType").querySelectorAll("input")];
 const selectedType=types.find(input=>input.value===movement?.type)||types[0];
 selectedType.checked=true;
 el("qsAsset").replaceChildren();
 renderQsCategories(movement?.categoryId);
 if(movement?.assetId&&[...el("qsAsset").options].some(option=>option.value===movement.assetId)){el("qsAsset").value=movement.assetId;updateUnitsHint("qsAmount","qsAsset","qsUnits","qsUnitsHint")}
 renderAccountSelect("qsAccount","qsAccountWrap",movement?(movementAccountId(movement)||NO_ACCOUNT):(defaultAccount()?.id||NO_ACCOUNT));
 syncQuickTransfer();
 updateDescSuggestions();
 qs.initialValues=quickMovementFormValues();
}
export function openQuickSheet(movement){
 sheetSession++;
 fillQuickMovementForm(movement);
 const sheet=el("quickSheet"),backdrop=el("sheetBackdrop");
 clearTimeout(sheetCloseTimer);sheet.style.transform="";sheet.classList.remove("dragging");
 sheetOpener=document.activeElement;
 backdrop.hidden=false;sheet.hidden=false;document.body.style.overflow="hidden";
 sheet.querySelector(".movement-editor-fields").scrollTop=0;
 resizeMovementEditor();
 void sheet.offsetHeight; // fuerza el reflow para que la transición de entrada se ejecute desde display:none
 backdrop.classList.add("open");sheet.classList.add("open");
 el("qsAmount").focus({preventScroll:true});
 syncBackTrap();
}
let sheetCloseTimer=null,sheetOpener=null,editorScrollFrame=0,sheetSession=0,discardConfirmationPending=false;
function keepMovementFieldVisible(){
 if(!isMobile()||!sheetIsOpen())return;
 cancelAnimationFrame(editorScrollFrame);
 editorScrollFrame=requestAnimationFrame(()=>{
   const field=document.activeElement,fields=el("quickSheet").querySelector(".movement-editor-fields");
   if(!sheetIsOpen()||!field?.matches("input:not([type=hidden]),select,#qsCategoryToggle")||!fields.contains(field))return;
   const gap=8,dropdown=el("qsCategoryOptions");
   const searching=field===el("qsCategorySearch")&&!dropdown.hidden;
   if(searching){
     // El buscador y su lista comparten el espacio que queda por encima del teclado.
     dropdown.style.setProperty("--category-options-height",`${Math.max(0,fields.clientHeight-2*gap)}px`);
   }
   const bounds=fields.getBoundingClientRect();
   const target=(searching?dropdown:field).getBoundingClientRect();
   if(target.top<bounds.top+gap)fields.scrollTop+=target.top-bounds.top-gap;
   else if(target.bottom>bounds.bottom-gap)fields.scrollTop+=target.bottom-bounds.bottom+gap;
 });
}
function resizeMovementEditor(){
 const viewport=window.visualViewport,sheet=el("quickSheet");
 if(!viewport||!isMobile()||sheet.hidden)return;
 const bottom=Math.max(0,window.innerHeight-viewport.height-viewport.offsetTop);
 sheet.style.setProperty("--movement-keyboard-offset",`${bottom}px`);
 sheet.style.setProperty("--movement-visible-height",`${Math.max(0,viewport.height-8)}px`);
 keepMovementFieldVisible();
}
export async function requestCloseQuickSheet(){
 if(!sheetIsOpen()||discardConfirmationPending)return;
 if(quickMovementFormValues()===qs.initialValues){closeQuickSheet();return}
 const session=sheetSession,dialog=el("movementDiscardDialog");
 discardConfirmationPending=true;
 const discard=await new Promise(resolve=>{
   dialog.returnValue="";
   dialog.addEventListener("close",()=>{
     const confirmed=dialog.returnValue==="discard";
     dialog.returnValue="";
     resolve(confirmed);
   },{once:true});
   dialog.showModal();
 });
 discardConfirmationPending=false;
 if(session!==sheetSession)return;
 if(discard)closeQuickSheet();
 else syncBackTrap();
}
export function closeQuickSheet(){
 const sheet=el("quickSheet"),backdrop=el("sheetBackdrop");
 sheetSession++;
 if(el("movementDiscardDialog").open)el("movementDiscardDialog").close("cancel");
 qs.editId=null;document.body.style.overflow="";
 if(sheet.hidden)return;
 sheet.classList.remove("open","dragging");backdrop.classList.remove("open");sheet.style.transform="";
 if(sheet.contains(document.activeElement))document.activeElement.blur();
 sheetOpener?.focus({preventScroll:true});
 sheetOpener=null;
 clearTimeout(sheetCloseTimer);
 sheetCloseTimer=setTimeout(()=>{sheet.hidden=true;backdrop.hidden=true},160); // espera la animación de salida (más corta que la de entrada)
 syncBackTrap();
}
// Deslizar hacia abajo desde el asa o la cabecera cierra la hoja (el botón × sigue disponible; el gesto no es el único camino).
function enableSheetSwipe(){
 const sheet=el("quickSheet");let startY=null,dy=0;
 const start=e=>{if(!isMobile())return;startY=e.touches[0].clientY;dy=0;sheet.classList.add("dragging")};
 const move=e=>{if(startY===null)return;dy=Math.max(0,e.touches[0].clientY-startY);sheet.style.transform=`translate(-50%,${dy}px)`};
 const end=()=>{if(startY===null)return;startY=null;sheet.classList.remove("dragging");sheet.style.transform="";if(dy>60)requestCloseQuickSheet()};
 [el("sheetHandle"),el("sheetHead")].forEach(n=>{n.addEventListener("touchstart",start,{passive:true});n.addEventListener("touchmove",move,{passive:true});n.addEventListener("touchend",end);n.addEventListener("touchcancel",end)});
}
function quickSave(keepOpen){
 const amount=parseAmount(el("qsAmount").value),description=el("qsDesc").value.trim(),date=el("qsDate").value,type=quickMovementType(),categoryId=el("qsCategory").value;
 const usesUnits=investmentCategoryUsesUnits(type,categoryId),assetId=usesUnits?el("qsAsset").value:"",units=usesUnits?parseAmount(el("qsUnits").value):0,transfer=usesUnits&&el("qsTransfer").checked,accountId=transfer?NO_ACCOUNT:el("qsAccountWrap").hidden?"":el("qsAccount").value;
 const wasEdit=!!qs.editId;
 const err=persistMovement({date,type,categoryId,description,amount,usesUnits,assetId,units,accountId,transfer},qs.editId);
 if(err)return uiError(err);
 toast(wasEdit?"Cambios guardados":`${type} guardado: ${euro.format(amount)}`);
 if(!keepOpen)closeQuickSheet();
 fillQuickMovementForm(null);
 if(keepOpen){
   el("quickSheet").querySelector(".movement-editor-fields").scrollTop=0;
   el("qsAmount").focus({preventScroll:true});
   keepMovementFieldVisible();
 }
}
async function quickDelete(){
 const id=qs.editId;
 if(!id||!(await uiConfirm("Esta acción no se puede deshacer.",{title:"¿Eliminar este movimiento?",danger:true,confirmText:"Eliminar"})))return;
 deleteMovementById(id);
 if(qs.editId===id)closeQuickSheet();
 toast("Movimiento eliminado");
}

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initQuickSheet(){
 // Hoja rápida de alta, barra inferior con "+", filtro de periodo y filtros plegables
 [el("navAdd"),el("fabAdd")].forEach(b=>b.onclick=()=>currentPage==="split"?splitAddAction():openQuickSheet(null)); // en Gastos compartidos el «+» añade un gasto del grupo
 el("qsClose").onclick=requestCloseQuickSheet;el("sheetBackdrop").onclick=requestCloseQuickSheet;
 el("qsSave").onclick=()=>quickSave(false);el("qsSaveMore").onclick=()=>quickSave(true);el("qsDelete").onclick=quickDelete;
 el("qsType").onchange=()=>{qs.categoryTouched=false;qs.categorySuggested=false;renderQsCategories();applyCategorySuggestion();updateQuickAccountHint()};
 el("qsDesc").addEventListener("input",applyCategorySuggestion);
 el("qsCategoryToggle").onclick=()=>{
  const open=el("qsCategoryOptions").hidden;
  setQsCategoryOptionsOpen(open);
  if(open)el("qsCategorySearch").focus({preventScroll:true});
 };
 el("qsCategorySearch").addEventListener("input",()=>{
  filterQsCategoryOptions();
  keepMovementFieldVisible();
 });
 el("qsCategoryPicker").addEventListener("keydown",event=>{
  if(el("qsCategoryOptions").hidden||event.isComposing)return;
  if(event.key==="Escape"){
    event.preventDefault();
    event.stopPropagation();
    setQsCategoryOptionsOpen(false);
    el("qsCategoryToggle").focus();
  }
  if(event.key==="ArrowDown"||event.key==="ArrowUp"){
    const options=[...el("qsCategoryResults").querySelectorAll("button:not([hidden])")];
    const index=options.indexOf(document.activeElement);
    const next=index<0?(event.key==="ArrowDown"?0:options.length-1):index+(event.key==="ArrowDown"?1:-1);
    event.preventDefault();
    options[Math.max(0,Math.min(next,options.length-1))]?.focus();
  }
  if(event.key==="Enter"&&document.activeElement===el("qsCategorySearch")){
    event.preventDefault();
    el("qsCategoryResults").querySelector("button:not([hidden])")?.click();
  }
 });
 document.addEventListener("click",event=>{
  if(!el("qsCategoryOptions").hidden&&!el("qsCategoryPicker").contains(event.target))setQsCategoryOptionsOpen(false);
 });
 el("qsAccount").onchange=updateQuickAccountHint;el("qsTransfer").onchange=syncQuickTransfer;
 el("qsDate").addEventListener("change",syncQuickDateButtons);
 el("quickSheet").querySelectorAll("[data-day]").forEach(b=>b.onclick=()=>{
  el("qsDate").value=addDaysISO(todayISO(),Number(b.dataset.day));
  syncQuickDateButtons();
 });
 el("qsDesc").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();quickSave(false)}});
 const amountInput=el("qsAmount");
 amountInput.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();el("qsDesc").focus()}});
 amountInput.addEventListener("beforeinput",event=>{
  if(!event.cancelable||typeof event.data!=="string")return;
  const {value,selectionStart,selectionEnd}=amountInput;
  const nextValue=value.slice(0,selectionStart)+event.data+value.slice(selectionEnd);
  if(!amountInputPattern.test(nextValue))event.preventDefault();
 });
 amountInput.addEventListener("input",()=>{
  const {value,selectionStart}=amountInput;
  if(amountInputPattern.test(value)){
   qs.lastAmountInput=value;
   return;
  }
  // Algunos teclados y pegados no permiten cancelar beforeinput.
  const caret=Math.max(0,selectionStart-(value.length-qs.lastAmountInput.length));
  amountInput.value=qs.lastAmountInput;
  amountInput.setSelectionRange(caret,caret);
 });
 ["qsAmount","qsUnits"].forEach(id=>el(id).addEventListener("input",()=>updateUnitsHint("qsAmount","qsAsset","qsUnits","qsUnitsHint")));el("qsAsset").addEventListener("change",()=>updateUnitsHint("qsAmount","qsAsset","qsUnits","qsUnitsHint"));
 document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&sheetIsOpen()&&!el("movementDiscardDialog").open&&!window.Swal?.isVisible()){
    e.preventDefault();
    requestCloseQuickSheet();
  }
 });
 el("quickSheet").addEventListener("focusin",keepMovementFieldVisible);
 window.visualViewport?.addEventListener("resize",resizeMovementEditor);
 window.visualViewport?.addEventListener("scroll",resizeMovementEditor);
 enableSheetSwipe();
}
