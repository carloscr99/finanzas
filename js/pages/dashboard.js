// Página Inicio: resumen del periodo, patrimonio, colchón y rankings.
import { state } from "../app-state.js";
import { isCurrentAccount, isInvestmentAsset, statAmount } from "../core/accounts.js";
import { todayISO } from "../core/dates.js";
import { escapeHtml, euro, formatDate, intFmt, months } from "../core/format.js";
import { financialHealth } from "../core/savings.js";
import { getCat } from "../core/state.js";
import { formatDateTime, latestMovementReference, latestPortfolioReference } from "../data/meta.js";
import { assetInvestmentMovements, assetTotalReturn, defaultAccount, portfolioDistributionData, portfolioTotals } from "../data/portfolio.js";
import { goToMovements } from "./movements.js";
import { pct1 } from "../ui/charts.js";
import { el, isMobile } from "../ui/dom.js";
import { assetIconSvg, catIconSvg } from "../ui/icon-picker.js";
import { calcSummary, monthMovements, monthRange, pctChange, periodLabel, periodMovements, periodRange, prevMonth, selectedPeriod } from "../ui/period.js";
import { colAmt, colBar, colName, emptyRank, pctTxt, renderRank } from "../ui/rankings.js";

const DASHBOARD_BALANCES_KEY="finanzas.dashboardBalancesHidden";
let dashboardBalancesHidden=false;
try{dashboardBalancesHidden=localStorage.getItem(DASHBOARD_BALANCES_KEY)==="1"}catch{}
export function layoutDashboardCards(){
 const range=document.createRange(),mobile=isMobile();
 document.querySelectorAll("#page-dashboard .summary-grid").forEach(grid=>{
   const labels=[...grid.querySelectorAll(".card:not(#dashboardNetWorthCard) .metric-label")];
   labels.forEach(label=>label.style.minHeight="");
   if(!mobile)return;
   for(let i=0;i+1<labels.length;i+=2){
     const left=labels[i],right=labels[i+1];
     const height=Math.max(left.offsetHeight,right.offsetHeight);
     left.style.minHeight=right.style.minHeight=`${height}px`;
   }
 });
 document.querySelectorAll("#page-dashboard .summary-grid .metric-value").forEach(amount=>{
   amount.style.fontSize="";
   const available=amount.clientWidth;
   if(!available)return;
   range.selectNodeContents(amount);
   // Las cifras tabulares pueden cambiar de ancho por escalones al reducir el tamaño.
   for(let attempt=0;attempt<2;attempt++){
     const width=range.getBoundingClientRect().width;
     if(width<=available)break;
     const size=parseFloat(getComputedStyle(amount).fontSize);
     amount.style.fontSize=`${Math.floor(size*(available-1)/width*10)/10}px`;
   }
 });
}
function renderDashboardNetWorth({nw,debts,gross}){
 const value=el("netWorth"),account=el("currentAccountNote");
 value.textContent=euro.format(nw);
 value.classList.toggle("negative",nw<0);
 const count=state.assets.length;
 el("assetCount").textContent=debts>0
   ?`${euro.format(gross)} en activos − ${euro.format(debts)} de deudas`
   :`${count} activo${count===1?"":"s"}`;
 const cc=defaultAccount();
 account.hidden=!cc;
 account.textContent=cc?`${cc.name}: ${euro.format(cc.value||0)}`:"";
}
function applyDashboardPrivacy(){
 const hidden=dashboardBalancesHidden,toggle=el("dashboardPrivacyToggle");
 const values=[
   ...document.querySelectorAll("#page-dashboard .summary-grid .metric-value"),
   ...["cmpIncome","cmpExpense","cmpInvestment","savingsRate","portfolioReturnPct","assetCount","currentAccountNote","portfolioUpdateDashboard","cushionCash","cushionSpend"].map(el)
 ];
 for(const value of values){
   const masked=hidden&&/\d/.test(value.textContent);
   value.classList.toggle("is-masked",masked);
   if(masked)value.textContent="••••";
 }
 const label=hidden?"Mostrar valores de las tarjetas de Inicio":"Ocultar valores de las tarjetas de Inicio";
 toggle.setAttribute("aria-label",label);
 toggle.title=label;
 toggle.querySelector("use").setAttribute("href",hidden?"#i-eye-off":"#i-eye");
}
export function renderSummary(){
 const s=calcSummary(periodMovements());
 el("sumIncome").textContent=euro.format(s.income);el("sumExpense").textContent=euro.format(s.expense);
 el("sumInvestment").textContent=euro.format(s.investment);el("sumBalance").textContent=euro.format(s.balance);
 el("sumBalance").classList.toggle("negative",s.balance<0);el("sumBalance").classList.toggle("positive",s.balance>=0);
 // Tasa de ahorro: lo que no se gasta de lo que entra. Las inversiones cuentan como ahorro, no como gasto.
 const rate=s.income?(s.income-s.expense)/s.income*100:null;
 el("savingsRate").textContent=rate===null?"Tasa de ahorro: sin ingresos":`${rate.toFixed(1).replace(".",",")} % de ahorro`;

 const p=selectedPeriod();
 if(p.mode==="month"){
   const pm=prevMonth(p.year,p.month),prev=calcSummary(monthMovements(pm.y,pm.m));
   el("cmpIncome").textContent=pctChange(s.income,prev.income);
   el("cmpExpense").textContent=pctChange(s.expense,prev.expense);
   el("cmpInvestment").textContent=pctChange(s.investment,prev.investment);
 }else{
   ["cmpIncome","cmpExpense","cmpInvestment"].forEach(id=>el(id).textContent="Compara en la vista mensual");
 }
 const totals=portfolioTotals();
 const {invested,gain:portfolioGain}=totals,portfolioPct=invested?portfolioGain/invested*100:0;
 el("portfolioReturn").textContent=`${portfolioGain>=0?"+":""}${euro.format(portfolioGain)}`;
 el("portfolioReturn").classList.toggle("negative",portfolioGain<0);el("portfolioReturn").classList.toggle("positive",portfolioGain>=0);
 el("portfolioReturnPct").textContent=invested?`${portfolioPct>=0?"+":""}${portfolioPct.toFixed(1).replace(".",",")} % sobre lo aportado`:"Sin capital aportado";
 renderDashboardNetWorth(totals);
 const portfolioRef=latestPortfolioReference();
 el("portfolioUpdateDashboard").textContent=portfolioRef?`Actualizado ${formatDateTime(portfolioRef)}`:(state.assets.length?"Pendiente de registrar actualización":"Sin patrimonio");
 const all=calcSummary(state.movements);el("cumulativeSavings").textContent=euro.format(all.income-all.expense);
 renderCushion();
 renderFinancialHealth(p);
 applyDashboardPrivacy();
 layoutDashboardCards();
}
function healthMonth(date){
 const [year,month]=date.split("-").map(Number);
 return `${months[month-1].toLowerCase()} de ${year}`;
}
function healthAction(target,label){
 return `<button type="button" class="financial-health-link" data-health-link="${target}">${escapeHtml(label)}<svg class="ico sm" aria-hidden="true"><use href="#i-caret-right"/></svg></button>`;
}
function renderOpportunityComparison(opportunity,open){
 const {from,to,categoryId,spent,average,annual,history}=opportunity;
 const periodLabel=annual===null?`Del 1 al ${Number(to.slice(-2))} de cada mes`:"Meses completos";
 const monthLabel=date=>{
   const [year,month]=date.split("-").map(Number);
   return `${months[month-1]} ${year}`;
 };
 const row=(label,amount)=>`<div><dt>${label}</dt><dd>${euro.format(amount)}</dd></div>`;
 return `<details class="financial-health-comparison" data-period="${from}" data-category="${escapeHtml(categoryId)}"${open?" open":""}>
   <summary>Ver comparación<svg class="ico sm" aria-hidden="true"><use href="#i-caret-right"/></svg></summary>
   <p>${periodLabel}</p>
   <div class="financial-health-comparison-values">
     <dl>${row(monthLabel(from),spent)}${row("Media de los 3 meses anteriores",average)}</dl>
     <dl>${history.map(month=>row(monthLabel(month.from),month.spent)).join("")}</dl>
   </div>
 </details>`;
}
const opportunityEmptyMessages={
 future:"Este mes todavía no ha empezado.",
 "no-expenses":"Aún no hay gastos no recurrentes con categoría que revisar en este periodo.",
 "insufficient-history":"Para comparar hacen falta movimientos en los tres meses anteriores y gasto no recurrente de la misma categoría en al menos dos periodos.",
 "below-threshold":"Ninguna de las categorías comparables supera su media en 10 € o más durante este periodo.",
};
function renderFinancialHealth(period){
 const card=el("financialHealth"),content=el("financialHealthContent");
 card.hidden=period.mode!=="month";
 if(card.hidden||dashboardBalancesHidden){content.textContent=card.hidden?"":"Importes ocultos";return}

 const {comparison,opportunity,opportunityStatus}=financialHealth(state.movements,state.categories,monthRange(period.year,period.month).from,todayISO());
 let summary='<p class="muted">Aún faltan movimientos para comparar este mes con el anterior.</p>',driverBlock="",opportunityBlock="";
 if(comparison){
   const {difference,driver,currentRange,previousRange,partial}=comparison;
   const change=difference?`Has ahorrado <span class="${difference>0?"positive":"financial-health-change"}">${euro.format(Math.abs(difference))} ${difference>0?"más":"menos"}</span>`:"Tu ahorro se mantiene";
   const context=partial
     ?`Del 1 al ${Number(currentRange.to.slice(-2))} de ${healthMonth(currentRange.from)}, frente a los mismos días de ${healthMonth(previousRange.from)}.`
     :`Comparación entre ${healthMonth(currentRange.from)} y ${healthMonth(previousRange.from)}.`;
   summary=`<div class="financial-health-summary"><strong>${change}</strong><p>${context}</p></div>`;
   if(driver){
     const category=getCat(driver.categoryId),name=category?.name||(driver.type==="Gasto"?"Gastos":"Ingresos");
     const type=driver.type==="Gasto"?"gasto":"ingreso";
     driverBlock=`<div class="financial-health-driver">${catIconSvg(category)}<div><strong>${escapeHtml(name)}</strong><p><strong>${euro.format(Math.abs(driver.change))} ${driver.change>0?"más":"menos"}</strong> de ${type} frente al periodo anterior.</p>${healthAction("driver",category?`Ver movimientos de ${name}`:`Ver ${name.toLowerCase()}`)}</div></div>`;
   }
 }
 if(opportunity){
   const category=getCat(opportunity.categoryId),name=escapeHtml(category.name),month=healthMonth(opportunity.from);
   const amount=euro.format(opportunity.excess),partial=opportunity.annual===null;
   const detail=partial
     ?`Del 1 al ${Number(opportunity.to.slice(-2))} de ${month}, tu gasto no recurrente en <strong>${name}</strong> superó la media de esos mismos días de los tres meses anteriores.`
     :`En <strong>${name}</strong>, el gasto no recurrente de ${month} superó tu media de los tres meses anteriores. Si recortaras esa diferencia cada mes, serían <strong>${euro.format(opportunity.annual)} al año</strong>.`;
   const previousComparison=content.querySelector(".financial-health-comparison[open]");
   const open=previousComparison?.dataset.period===opportunity.from&&previousComparison.dataset.category===opportunity.categoryId;
   opportunityBlock=`<div class="financial-health-opportunity">
     <div class="financial-health-opportunity-head"><h3>Oportunidad de ahorro</h3><strong${partial?' class="negative"':""}>${partial?`${amount} de más`:`${amount}/mes`}</strong></div>
     <p>${detail}</p>
     ${renderOpportunityComparison(opportunity,open)}
     ${healthAction("opportunity",`Ver gastos en ${category.name}`)}
   </div>`;
 }else{
   opportunityBlock=`<div class="financial-health-opportunity financial-health-opportunity-empty">
     <div class="financial-health-opportunity-head"><h3>Oportunidad de ahorro</h3></div>
     <p>${opportunityEmptyMessages[opportunityStatus]}</p>
   </div>`;
 }
 content.innerHTML=`<div class="financial-health-overview">${summary}${driverBlock}</div>${opportunityBlock}`;
 const driverLink=content.querySelector('[data-health-link="driver"]');
 if(driverLink){
   const {driver,currentRange,previousRange}=comparison;
   const range=driver.change>0?currentRange:previousRange;
   driverLink.onclick=()=>goToMovements({...range,type:driver.type,categoryId:driver.categoryId,label:healthMonth(range.from)});
 }
 const opportunityLink=content.querySelector('[data-health-link="opportunity"]');
 if(opportunityLink)opportunityLink.onclick=()=>goToMovements({from:opportunity.from,to:opportunity.to,type:"Gasto",categoryId:opportunity.categoryId,label:healthMonth(opportunity.from)});
}
// Colchón de liquidez: cuántos meses de gasto medio cubre el saldo de las cuentas corrientes (sin ahorro, depósitos, efectivo ni fondos).
// El gasto medio sale de los últimos 12 meses completos, o de los que haya desde el primer movimiento.
function renderCushion(){
 const cash=state.assets.filter(isCurrentAccount).reduce((t,a)=>t+Number(a.value||0),0);
 const first=state.movements.reduce((min,m)=>!min||m.date<min?m.date:min,"").slice(0,7);
 const now=new Date();let y=now.getFullYear(),m=now.getMonth()+1,spent=0,months=0;
 for(let i=0;i<12;i++){({y,m}=prevMonth(y,m));const key=`${y}-${String(m).padStart(2,"0")}`;if(!first||key<first)break;spent+=calcSummary(monthMovements(y,m)).expense;months++}
 const avg=months?spent/months:0;
 el("cushionCash").textContent=`${euro.format(cash)} disponibles`;
 el("cushionSpend").textContent=avg?`Gasto medio: ${euro.format(avg)}/mes (${months} mes${months===1?"":"es"})`:"Sin meses completos de gasto";
 el("cushionMonths").textContent=avg?`${(cash/avg).toFixed(1).replace(".",",")} meses`:"—";
}
export function renderFreshness(){
 const mov=latestMovementReference(),port=latestPortfolioReference(),prices=state.meta?.lastPricesSyncAt;
 const node=el("dataFreshness");
 if(node){
   const updates=[["Movimientos",mov],["Patrimonio",port],["Cotizaciones",prices]];
   const separator='<span class="freshness-separator"> · </span>';
   node.innerHTML="<b>Últimas actualizaciones</b>"+separator+
     updates.map(([label,date])=>`<span class="freshness-item"><span>${label}<span class="freshness-colon">: </span></span><span class="freshness-date">${formatDateTime(date)}</span></span>`).join(separator);
 }
}

// Resumen por tipo (pestañas Gastos / Ingresos / Inversiones).
let sumType="Gasto";
const SUM_TYPE_UI={Gasto:{k:"g",cls:"negative",sign:"−",color:"var(--expense)",plural:"gastos"},Ingreso:{k:"i",cls:"positive",sign:"+",color:"var(--income)",plural:"ingresos"},"Inversión":{k:"v",cls:"inv",sign:"",color:"var(--investment)",plural:"inversiones"}};
export function renderCategorySummary(){
 const movs=periodMovements(),totals=new Map(),counts=new Map(),typeTotals={Ingreso:0,Gasto:0,"Inversión":0};
 movs.forEach(m=>{const amount=statAmount(m);if(!amount&&(m.split||m.transfer))return;totals.set(m.categoryId,(totals.get(m.categoryId)||0)+amount);counts.set(m.categoryId,(counts.get(m.categoryId)||0)+1);typeTotals[m.type]+=amount});
 const t=SUM_TYPE_UI[sumType];
 const list=[...totals.entries()].map(([id,total])=>{const c=getCat(id);return{id,c,type:c?.type||"Gasto",total,count:counts.get(id)||0}}).filter(r=>r.type===sumType).sort((a,b)=>b.total-a.total);
 const n=list.reduce((s,r)=>s+r.count,0);
 el("subSummary").textContent=`${periodLabel()} · ${list.length} categoría${list.length===1?"":"s"} · ${intFmt.format(n)} movimiento${n===1?"":"s"}`;
 el("sumTypeToggle").querySelectorAll("button").forEach(b=>b.classList.toggle("active",b.dataset.sumtype===sumType));
 const rows=list.map(r=>{const pct=typeTotals[sumType]?r.total/typeTotals[sumType]*100:0;return{key:r.id,icon:catIconSvg(r.c),ico:t.k,name:r.c?.name||"Sin categoría",count:r.count,sub:`${pctTxt(pct)} · ${intFmt.format(r.count)} mov.`,bar:[pct,t.color],barText:pctTxt(pct),amt:`${t.sign}${euro.format(r.total)}`,amtCls:t.cls}});
 const totalAmt=`${t.sign}${euro.format(typeTotals[sumType])}`;
 renderRank("summaryRank",{rows,empty:emptyRank(`Sin ${t.plural} en este periodo.`),
  cols:[colName("Categoría"),colBar("% del total"),{h:"Movimientos",cls:()=>"muted",cell:r=>intFmt.format(r.count)},colAmt("Importe")],
  total:{label:`Total ${t.plural}`,amt:totalAmt,amtCls:t.cls,cells:[`Total ${t.plural}`,"",intFmt.format(n),totalAmt]},
  onClick:id=>{const r=periodRange();goToMovements({type:sumType,categoryId:id,from:r.from,to:r.to,label:periodLabel()})}});
}

// Distribución del patrimonio (sin deudas) y rentabilidad anualizada por activo.
export function renderPatrimonyRank(){
 const assets=portfolioDistributionData(),ref=latestPortfolioReference(),total=assets[0]?.total||0;
 el("subPatrimony").textContent=assets.length?`Valor actual · actualizado ${formatDateTime(ref)}`:"Añade activos en Patrimonio para ver su distribución";
 const rows=assets.map(a=>{const asset=state.assets.find(x=>x.id===a.id);return{key:a.id,icon:assetIconSvg(asset),ico:"v",name:a.name,kind:asset?.type||"",sub:`${pct1(a.pct)} %${asset?.type?" · "+escapeHtml(asset.type):""}`,bar:[a.pct,"var(--investment)"],barText:pct1(a.pct)+" %",amt:euro.format(a.value)}});
 renderRank("patrimonyRank",{rows,empty:emptyRank("Sin activos con valor."),
  cols:[colName("Activo"),colBar("% del total"),{h:"Tipo",cls:()=>"muted",cell:r=>escapeHtml(r.kind)},colAmt("Valor")],
  total:{label:"Total patrimonio",amt:euro.format(total),cells:["Total patrimonio","","",euro.format(total)]}});
}
export function renderReturnRank(){
 const data=state.assets.map(a=>({asset:a,name:a.name||"Activo",rate:isInvestmentAsset(a)?assetTotalReturn(a):null,invested:Number(a.invested||0),value:Number(a.value||0),since:assetInvestmentMovements(a)[0]?.date})).filter(x=>x.rate!==null&&Number.isFinite(x.rate)).sort((a,b)=>b.rate-a.rate);
 el("subReturn").textContent=data.length?"Ganancia sobre lo aportado en cada activo (rentabilidad total, sin anualizar)":"Necesito activos con cotización y capital aportado";
 const max=Math.max(...data.map(d=>Math.abs(d.rate)),1e-9),rateTxt=r=>`${r>=0?"+":""}${(r*100).toFixed(2).replace(".",",")} %`;
 const rows=data.map(d=>({key:d.asset.id,icon:assetIconSvg(d.asset),ico:d.rate>=0?"i":"g",name:d.name,d,sub:`${euro.format(d.invested)} → ${euro.format(d.value)}`,bar:[Math.abs(d.rate)/max*100,d.rate>=0?"var(--income)":"var(--expense)"],barText:rateTxt(d.rate),amt:rateTxt(d.rate),amtCls:d.rate>=0?"positive":"negative"}));
 renderRank("returnRank",{rows,empty:emptyRank("Sin datos de rentabilidad."),
  cols:[colName("Activo"),colBar("Rentabilidad"),{h:"Aportado",num:true,cls:()=>"muted",cell:r=>euro.format(r.d.invested)},{h:"Valor",num:true,cell:r=>euro.format(r.d.value)},{h:"Desde",num:true,cls:()=>"muted",cell:r=>r.d.since?formatDate(r.d.since):"—"}]});
}

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initDashboard(){
 el("sumTypeToggle").querySelectorAll("[data-sumtype]").forEach(b=>b.onclick=()=>{sumType=b.dataset.sumtype;renderCategorySummary()});
 el("dashboardPrivacyToggle").onclick=()=>{
  dashboardBalancesHidden=!dashboardBalancesHidden;
  try{localStorage.setItem(DASHBOARD_BALANCES_KEY,dashboardBalancesHidden?"1":"0")}catch{}
  renderSummary();
 };
 window.addEventListener("resize",layoutDashboardCards);
 document.fonts?.ready.then(layoutDashboardCards);
}
