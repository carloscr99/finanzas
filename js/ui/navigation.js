// Cambio de página y botón «atrás».
import { refreshApplePaySettings } from "../data/apple-pay.js";
import { refreshFirebaseState } from "../data/persistence.js";
import { layoutDashboardCards } from "../pages/dashboard.js";
import { renderReconcile, renderReconcileAccounts } from "../pages/reconcile.js";
import { checkPendingRecurring } from "../pages/recurring.js";
import { drawNetWorthChart, renderCharts } from "./charts.js";
import { el, isMobile } from "./dom.js";
import { refreshPushUI } from "./push.js";
import { requestCloseQuickSheet } from "./quick-sheet.js";

export function showPage(name,scrollBehavior="smooth"){
 currentPage=name;
 document.querySelectorAll(".sync-control").forEach(control=>{control.open=false});
 document.querySelectorAll(".page").forEach(p=>p.classList.toggle("active",p.id==="page-"+name));
 const navName=SUBPAGES.includes(name)?"more":name;
 document.querySelectorAll("[data-page]").forEach(b=>{
   const inNav=!!b.closest(".mobile-nav"),active=b.dataset.page===name||(inNav&&b.dataset.page===navName);
   b.classList.toggle("active",active);
   if(b.closest("nav")){if(active)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current")}
 });
 ["navAdd","fabAdd"].forEach(id=>{const label=name==="split"?"Añadir gasto compartido":"Añadir movimiento";el(id).setAttribute("aria-label",label);if(el(id).title)el(id).title=label});
 window.scrollTo({top:0,behavior:scrollBehavior});
 if(name==="dashboard"){layoutDashboardCards();setTimeout(renderCharts,20)}
 if(name==="assets")setTimeout(drawNetWorthChart,20);
 if(name==="settings"){refreshPushUI();refreshApplePaySettings()}
 if(name==="reconcile"){renderReconcileAccounts();renderReconcile()}
 syncBackTrap();
}
// ---------- Botón "atrás" (Android y navegador) ----------
// Las secciones no son páginas distintas: sin esto, "atrás" sacaba de la app (y Firefox Android dejaba la pantalla en negro).
// Mientras haya algo a lo que volver (otra sección, la hoja de alta o un diálogo) se mantiene una entrada de historial
// extra {finanzasBack:1}; al pulsar "atrás" el navegador la consume y la app decide a dónde vuelve. En Inicio y sin nada
// abierto no hay entrada extra, así que "atrás" sale de la app como siempre.
export let currentPage="dashboard",ignoreNextPop=false;
const SUBPAGES=["categories","recurring","settings","budget","goals","reconcile","split"];
export function sheetIsOpen(){return el("quickSheet").classList.contains("open")}
function needsBackTrap(){return !document.querySelector(".app").hidden&&(currentPage!=="dashboard"||sheetIsOpen())}
export function syncBackTrap(){
 const trapped=history.state?.finanzasBack===1;
 if(needsBackTrap()&&!trapped)history.pushState({finanzasBack:1},"");
 else if(!needsBackTrap()&&trapped){ignoreNextPop=true;history.back()} // p. ej. al pulsar "Inicio": quita la entrada sobrante
}

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initNavigation(){
 window.addEventListener("popstate",()=>{
  if(ignoreNextPop){ignoreNextPop=false;return}
  if(el("movementDiscardDialog").open){el("movementDiscardDialog").close("cancel");syncBackTrap()}
  else if(el("splitHelp")?.open){el("splitHelp").close();syncBackTrap()}
  else if(window.Swal?.isVisible()){Swal.close();syncBackTrap()}
  else if(el("splitExpenseSheet")&&!el("splitExpenseSheet").hidden){el("closeSplitExpense").click();syncBackTrap()}
  else if(document.querySelector(".chart-pop")){document.querySelectorAll(".chart-pop").forEach(p=>p.remove());syncBackTrap()}
  else if(sheetIsOpen())requestCloseQuickSheet();
  else if(currentPage!=="dashboard")showPage(SUBPAGES.includes(currentPage)&&isMobile()?"more":"dashboard");
 });
 // Si el navegador restaura la página desde su caché al volver (bfcache), los lienzos de los gráficos pueden quedar vacíos.
 window.addEventListener("pageshow",e=>{if(!e.persisted)return;if(el("page-dashboard").classList.contains("active"))renderCharts();if(el("page-assets").classList.contains("active"))drawNetWorthChart();refreshFirebaseState();checkPendingRecurring()});

 document.querySelectorAll("[data-page]").forEach(b=>b.onclick=()=>{
  const page=b.dataset.page;
  const mobileTab=b.closest(".mobile-nav");
  if(b.closest("nav")&&currentPage===page){
    const behavior=window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth";
    requestAnimationFrame(()=>document.scrollingElement.scrollTo({top:0,behavior}));
    return;
  }
  showPage(page,mobileTab?"instant":"smooth");
 });
}
