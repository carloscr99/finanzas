// Página Inicio: resumen del periodo, patrimonio, colchón y rankings.
import { state } from "../app-state.js";
import { isCurrentAccount, isInvestmentAsset, statAmount } from "../core/accounts.js";
import { addDaysISO, addMonthsISO, todayISO } from "../core/dates.js";
import { escapeHtml, euro, formatDate, intFmt } from "../core/format.js";
import { growthBreakdown } from "../core/savings.js";
import { getCat } from "../core/state.js";
import { formatDateTime, latestMovementReference, latestPortfolioReference } from "../data/meta.js";
import { assetInvestmentMovements, assetTotalReturn, defaultAccount, portfolioAnnualizedReturn, portfolioDistributionData, portfolioTotals } from "../data/portfolio.js";
import { goToMovements } from "./movements.js";
import { pct1 } from "../ui/charts.js";
import { el, isMobile } from "../ui/dom.js";
import { assetIconSvg, catIconSvg } from "../ui/icon-picker.js";
import { calcSummary, monthMovements, pctChange, periodLabel, periodMovements, periodRange, prevMonth, selectedPeriod } from "../ui/period.js";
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
 applyDashboardPrivacy();
 layoutDashboardCards();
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
 movs.forEach(m=>{const amount=statAmount(m);if(!amount&&m.split)return;totals.set(m.categoryId,(totals.get(m.categoryId)||0)+amount);counts.set(m.categoryId,(counts.get(m.categoryId)||0)+1);typeTotals[m.type]+=amount});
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
// Rentabilidad de toda la cartera y de dónde viene el crecimiento del patrimonio (ahorro propio o mercado).
export function renderInvestmentInsight(){
 const box=el("portfolioInsight");if(!box)return;
 const t=portfolioTotals(),ann=portfolioAnnualizedReturn(),signed=v=>`${v<0?"−":"+"}${intFmt.format(Math.abs(Math.round(v)))} €`,cls=v=>v<0?"negative":"positive";
 const pct=(r,d=1)=>`${r<0?"−":"+"}${Math.abs(r*100).toFixed(d).replace(".",",")} %`;
 const stat=(label,value,sub,c="")=>`<div class="insight-stat"><span>${label}</span><b class="${c}">${value}</b><small>${sub}</small></div>`;
 if(!(t.invested>0)){
   el("subGrowth").textContent="Fondos con ISIN y cripto";
   box.innerHTML=emptyRank("Añade en Patrimonio un fondo con cotización y sus aportaciones para ver su rentabilidad.");
 }else{
   el("subGrowth").textContent="Todos tus fondos con ISIN y cripto, juntos";
   const annSub=!ann?"Faltan aportaciones con fecha para calcularla":`desde ${formatDate(ann.since)}${ann.days<365?" · menos de un año: orientativa":""}${ann.excluded?` · sin ${ann.excluded} activo${ann.excluded===1?"":"s"} con datos incompletos`:""}`;
   const share=t.invValue>0?Math.round(Math.max(0,Math.min(1,t.gain/t.invValue))*100):0;
   box.innerHTML=`<div class="insight-stats">`
    +stat("Rentabilidad anualizada",ann?`${pct(ann.rate)} al año`:"—",annSub,ann?cls(ann.rate):"")
    +stat("Ganancia total",signed(t.gain),`${pct(t.gain/t.invested)} sobre lo aportado`,cls(t.gain))
    +stat("Aportado → valor",`${intFmt.format(Math.round(t.invested))} € → ${intFmt.format(Math.round(t.invValue))} €`,"Lo que has metido y lo que vale hoy")
    +`</div><div class="insight-bar" role="img" aria-label="Parte aportada y parte ganada del valor de los fondos"><span style="width:${100-share}%"></span><span class="gain" style="width:${share}%"></span></div>`
    +`<p class="insight-text">${t.gain>=0?`De cada 100 € que tienes en fondos, <b>${100-share}</b> los has puesto tú y <b>${share}</b> los ha generado el mercado.`:`Ahora mismo el mercado te resta <b>${intFmt.format(Math.abs(Math.round(t.gain)))} €</b> sobre lo que has aportado.`}</p>`;
 }
 // Reparto del crecimiento: se quitan los periodos que acabarían arrancando en el mismo punto del histórico.
 const today=todayISO(),h=state.meta?.netWorthHistory||[],seen=new Set();
 const rows=[["Últimos 30 días",addDaysISO(today,-30)],[`En ${today.slice(0,4)}`,`${Number(today.slice(0,4))-1}-12-31`],["Últimos 12 meses",addMonthsISO(today,-12)],["Todo el registro","1900-01-01"]]
  .map(([label,from])=>({label,g:growthBreakdown(h,from)})).filter(r=>r.g&&!seen.has(r.g.from)&&seen.add(r.g.from))
  .map(r=>({...r,label:r.g.partial?`Desde el ${formatDate(r.g.from)}`:r.label}));
 el("growthTable").innerHTML=rows.length?`<table class="insight-table"><thead><tr><th>Periodo</th><th>Patrimonio</th><th>Por tu ahorro</th><th>Por el mercado</th></tr></thead><tbody>`
   +rows.map(r=>`<tr><td>${r.label}</td><td class="${cls(r.g.total)}">${signed(r.g.total)}</td><td>${signed(r.g.saving)}</td><td class="${cls(r.g.market)}">${signed(r.g.market)}</td></tr>`).join("")+`</tbody></table>`
  :`<p class="insight-text muted">Aparecerá cuando haya al menos dos días de histórico del patrimonio guardados.</p>`;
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
