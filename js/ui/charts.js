// Gráficos (Chart.js).
import { state } from "../app-state.js";
import { todayISO } from "../core/dates.js";
import { esNumberFormat, escapeHtml, euro, formatDate, intFmt, months } from "../core/format.js";
import { explainMonth, monthlySavings, savingsBetween } from "../core/savings.js";
import { getCat } from "../core/state.js";
import { goToMovements } from "../pages/movements.js";
import { colors, el, isMobile, isTouch, tok } from "./dom.js";
import { currentPage } from "./navigation.js";
import { calcSummary, firstMovementMonth, monthAbbr, monthMovements, monthRange, selectedPeriod } from "./period.js";

// Etiquetas del eje de importes de los gráficos: con los decimales que hagan falta para que dos marcas seguidas nunca se
// lean igual (con un paso de 50 € en torno a 6.300 € salía "6.3k" en todas). Por debajo de 10.000 €, el importe entero.
function axisMoney(v,i,ticks){
 const step=ticks?.length>1?Math.abs(ticks[1].value-ticks[0].value):0,maxAbs=Math.max(...(ticks||[{value:v}]).map(t=>Math.abs(t.value)));
 const unit=maxAbs>=1e6?1e6:maxAbs>=1e4?1e3:1,x=step/unit;let dec=0;
 while(step&&dec<3&&Math.abs(Math.round(x*10**dec)-x*10**dec)>1e-6)dec++;if(Math.abs(v)<1e-9)return "0";
 return esNumberFormat({minimumFractionDigits:dec,maximumFractionDigits:dec}).format(v/unit)+(unit===1e6?"M":unit===1e3?"K":" €");
}

// ---------- Gráficos (Chart.js) ----------
const charts={};
const FONT="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif";
function mountChart(id,config){
 const canvas=el(id);
 const {x,y}=config.options.scales;
 x.border={display:false};
 y.border={display:false};
 y.grid={color:tok("--border"),drawTicks:false};
 y.ticks={...y.ticks,maxTicksLimit:5,padding:8};
 if(charts[id]){
   charts[id].destroy();
   canvas.parentElement.querySelector(".savings-tooltip")?.remove();
 }
 charts[id]=new Chart(canvas,config);
 return charts[id];
}
function withAlpha(hex,a){return hex+Math.round(a*255).toString(16).padStart(2,"0")}
function pointerCursor(e,els){if(e?.native?.target)e.native.target.style.cursor=els.length?"pointer":"default"}
function renderSavingsTooltip({chart,tooltip}){
 const box=chart.canvas.parentElement;
 let popup=box.querySelector(".savings-tooltip");
 const point=tooltip.dataPoints?.[0];
 if(!tooltip.opacity||!point){if(popup)popup.hidden=true;return}
 if(!popup){
   popup=document.createElement("div");popup.className="savings-tooltip";
   popup.setAttribute("aria-hidden","true");box.append(popup);
 }
 popup.innerHTML=`<strong>${escapeHtml(tooltip.title.join(" "))}</strong>`
   +tooltip.body.flatMap(item=>item.lines).map(line=>`<span>${escapeHtml(line.trim())}</span>`).join("");
 popup.hidden=false;
 const {x,y}=point.element.tooltipPosition(),width=popup.offsetWidth;
 const left=Math.max(0,Math.min(x-width/2,chart.width-width));
 // Solo las barras necesitan dejar libre la mitad inferior. En una línea el aviso sigue la altura del punto.
 const {base}=point.element,{top,bottom}=chart.chartArea;
 const anchorY=base==null?y:Math.min(y,base,(top+bottom)/2);
 popup.style.left=`${left}px`;popup.style.top=`${anchorY-8}px`;
 popup.style.setProperty("--tooltip-caret",`${x-left}px`);
}
const savingsTooltip={enabled:false,external:renderSavingsTooltip};
export function pct1(v){return v.toFixed(1).replace(".",",")}
function drawMonthlyChart(){
 const p=selectedPeriod();let labels,rows,ranges,sub;
 if(p.mode==="all"){
   const f=firstMovementMonth(),now=new Date(),y0=f?f.y:now.getFullYear(),y1=Math.max(now.getFullYear(),...state.movements.map(m=>Number(m.date.slice(0,4))));
   labels=[];rows=[];ranges=[];
   for(let y=y0;y<=y1;y++){labels.push(String(y));rows.push(calcSummary(state.movements.filter(m=>Number(m.date.slice(0,4))===y)));ranges.push({from:`${y}-01-01`,to:`${y}-12-31`,label:`Año ${y}`})}
   sub=`Totales por año, ${y0} – ${y1}`;
 }else{
   let idx=months.map((_,i)=>i);
   const compact=isMobile()&&!monthlyShowAll;
   if(compact){const now=new Date(),endM=p.mode==="month"?p.month:(p.year===now.getFullYear()?now.getMonth()+1:12),startM=Math.max(1,endM-5);idx=[];for(let i=startM-1;i<endM;i++)idx.push(i)}
   labels=idx.map(i=>months[i].slice(0,3));rows=idx.map(i=>calcSummary(monthMovements(p.year,i+1)));ranges=idx.map(i=>({...monthRange(p.year,i+1),label:`${months[i]} ${p.year}`}));
   sub=compact?`${months[idx[0]]} – ${months[idx[idx.length-1]]} de ${p.year}${p.mode==="month"?", "+months[p.month-1].toLowerCase()+" resaltado":""}`:p.mode==="month"?`Los 12 meses de ${p.year}, con ${months[p.month-1].toLowerCase()} resaltado`:`Los 12 meses de ${p.year}`;
 }
 el("subMonthly").textContent=sub;
 el("monthlyToggle").hidden=p.mode==="all";el("monthlyToggle").textContent=monthlyShowAll?"Ver 6 meses":"Ver 12 meses";
 const sel=p.mode==="month"?labels.findIndex((_,i)=>ranges[i].from===monthRange(p.year,p.month).from):-1;
 // Resaltado: por defecto el mes elegido en el periodo; al pulsar una barra, solo esa barra (hasta cerrar su aviso o pulsar fuera).
 const shade=(color,i,dsi,hit)=>(hit?i===hit.index&&dsi===hit.datasetIndex:sel<0||i===sel)?color:withAlpha(color,0.35);
 const ds=(label,key,color,type)=>({label,data:rows.map(r=>r[key]),backgroundColor:rows.map((_,i)=>shade(color,i,DS_COLORS.indexOf(color),null)),borderRadius:6,_type:type,_color:color});
 const highlight=(chart,hit)=>{chart.data.datasets.forEach((d,dsi)=>{d.backgroundColor=rows.map((_,i)=>shade(d._color,i,dsi,hit))});chart.update("none")};
 const DS_COLORS=[colors.Ingreso,colors.Gasto,colors["Inversión"]];
 mountChart("monthlyChart",{type:"bar",data:{labels,datasets:[ds("Ingresos","income",colors.Ingreso,"Ingreso"),ds("Gastos","expense",colors.Gasto,"Gasto"),ds("Inversiones","investment",colors["Inversión"],"Inversión")]},
  options:{responsive:true,maintainAspectRatio:false,animation:{duration:250},interaction:{mode:"nearest",axis:"x",intersect:false}, // se acierta aunque la barra sea baja
   // La leyenda y el tooltip toman por defecto el color de la primera barra de cada serie, que puede estar atenuada o resaltada: se usa el color pleno.
   plugins:{legend:{labels:{usePointStyle:true,boxWidth:8,font:{family:FONT},generateLabels:chart=>Chart.defaults.plugins.legend.labels.generateLabels(chart).map(l=>{const c=chart.data.datasets[l.datasetIndex]._color;return{...l,fillStyle:c,strokeStyle:c}})}},
    tooltip:{callbacks:{label:c=>` ${c.dataset.label}: ${euro.format(c.parsed.y)}`,labelColor:c=>({borderColor:c.dataset._color,backgroundColor:c.dataset._color})}}},
   scales:{x:{grid:{display:false},ticks:{maxRotation:0,autoSkip:false}},y:{beginAtZero:true,ticks:{callback:axisMoney}}},
   onClick:(e,els,chart)=>{
    if(!els.length){highlight(chart,null);el("monthlyChart").closest(".panel").querySelector(".chart-pop")?.remove();return}
    const {datasetIndex,index}=els[0],r=ranges[index],ds=chart.data.datasets[datasetIndex];
    if(isTouch())highlight(chart,{datasetIndex,index});
    chartTap("monthlyChart",`${r.label} · ${ds.label}: ${euro.format(ds.data[index])}`,()=>goToMovements({type:ds._type,from:r.from,to:r.to,label:r.label}),()=>highlight(chart,null))},
   onHover:pointerCursor}});
}
function cumulativeSeries(){
 const f=firstMovementMonth();if(!f)return[];
 const now=new Date(),endY=now.getFullYear(),endM=now.getMonth()+1,out=[];let cum=0,y=f.y,m=f.m;
 while(y<endY||(y===endY&&m<=endM)){const s=calcSummary(monthMovements(y,m));cum+=s.income-s.expense;out.push({y,m,net:s.income-s.expense,cum});m++;if(m>12){m=1;y++}}
 return out;
}
function drawSavingsChart(){
 const p=selectedPeriod(),all=cumulativeSeries();
 const series=p.mode==="all"?all:all.filter(x=>x.y===p.year);
 el("subSavings").textContent=!all.length?"Sin movimientos todavía":p.mode==="all"?`Acumulado desde ${monthAbbr(all[0].y,all[0].m)} hasta hoy`:`Acumulado desde ${monthAbbr(all[0].y,all[0].m)}, mostrando ${p.year}`;
 const labels=series.map(x=>p.mode==="all"?`${months[x.m-1].slice(0,3)} ${String(x.y).slice(2)}`:months[x.m-1].slice(0,3));
 const sel=p.mode==="month"?series.findIndex(x=>x.m===p.month):-1;
 // Punto resaltado: el mes del periodo; al pulsar uno, ese (hasta cerrar su aviso o pulsar fuera de la línea).
 const radius=hit=>series.map((_,i)=>i===(hit??sel)?6:series.length>40?0:3),pointColor=hit=>series.map((_,i)=>i===(hit??sel)?colors["Inversión"]:tok("--chart-neutral"));
 const highlight=(chart,hit)=>{const d=chart.data.datasets[0];d.pointRadius=radius(hit);d.pointBackgroundColor=pointColor(hit);chart.update("none")};
 mountChart("savingsChart",{type:"line",data:{labels,datasets:[{label:"Ahorro acumulado",data:series.map(x=>x.cum),borderColor:tok("--chart-neutral"),backgroundColor:withAlpha(tok("--chart-neutral"),0.08),fill:true,tension:0.25,pointRadius:radius(null),pointHoverRadius:6,pointBackgroundColor:pointColor(null)}]},
  options:{responsive:true,maintainAspectRatio:false,animation:{duration:250},interaction:{mode:"index",axis:"x",intersect:false},
   plugins:{legend:{display:false},tooltip:{...savingsTooltip,callbacks:{title:items=>{const x=series[items[0].dataIndex];return `${months[x.m-1]} ${x.y}`},label:c=>{const x=series[c.dataIndex];return[` Acumulado: ${euro.format(x.cum)}`,` Este mes: ${x.net>=0?"+":""}${euro.format(x.net)}`]}}}},
   scales:{x:{grid:{display:false}},y:{ticks:{callback:axisMoney}}},
   onClick:(e,els,chart)=>{
    if(!els.length){highlight(chart,null);el("savingsChart").closest(".panel").querySelector(".chart-pop")?.remove();return}
    const i=els[0].index,x=series[i],r=monthRange(x.y,x.m),lbl=`${months[x.m-1]} ${x.y}`;
    if(isTouch())highlight(chart,i);
    chartTap("savingsChart",`${lbl} · acumulado ${euro.format(x.cum)} (${x.net>=0?"+":""}${euro.format(x.net)} este mes)`,()=>goToMovements({from:r.from,to:r.to,label:lbl}),()=>highlight(chart,null))},
   onHover:pointerCursor}});
}
// Al pulsar un mes del gráfico de tasa de ahorro: cuánto se gastó e ingresó frente a la media de los demás meses
// completos y qué categorías lo explican, con su movimiento más grande.
let explainedYm="";
function renderMonthExplain(rows){
 const box=el("savingsRateDetail"),i=rows.findIndex(r=>r.ym===explainedYm);
 if(i<0){explainedYm="";box.hidden=true;box.innerHTML="";return}
 const r=rows[i],[y,m]=r.ym.split("-").map(Number),current=i===rows.length-1,label=`${months[m-1]} ${y}`;
 const x=explainMonth(state.movements,r.ym,rows.slice(0,12).map(q=>q.ym)),money=v=>`${intFmt.format(Math.round(v))} €`;
 const cat=c=>`${escapeHtml(getCat(c.categoryId)?.name||"Sin categoría")} ${c.diff<0?"−":"+"}${money(Math.abs(c.diff))}${c.top&&c.diff>0?` (${escapeHtml(c.top.description)}, ${money(c.top.amount)})`:""}`;
 const line=(verb,amount,diff,avg,cats)=>{
   const same=Math.abs(diff)<Math.max(20,avg*0.05);
   return `<p>${verb} <b>${money(amount)}</b>, ${same?`parecido a tu media de los otros meses (${money(avg)}).`
    :`<b>${money(Math.abs(diff))} ${diff>0?"más":"menos"}</b> que tu media de los otros meses (${money(avg)}). ${cats.length?`${diff>0?"Lo que más subió":"Lo que más bajó"}: ${cats.map(cat).join(" · ")}.`:"Repartido entre varias categorías, ninguna destaca."}`}</p>`;
 };
 box.innerHTML=`<div class="month-explain-head"><div class="month-explain-summary"><b>${label}${current?" (en curso)":""}</b><span>${r.rate===null?"Sin ingresos":`Tasa de ahorro ${pct1(r.rate*100)} %`}</span></div><button type="button" class="secondary small" data-x aria-label="Cerrar">×</button></div>`
  +(x.months?line("Gastaste",x.expense,x.expenseDiff,x.avgExpense,x.expenseCategories)+line("Ingresaste",x.income,x.incomeDiff,x.avgIncome,x.incomeCategories):`<p>No hay otros meses con los que comparar.</p>`)
  +(current?`<p class="muted">El mes no ha terminado: la comparación todavía puede cambiar.</p>`:"")
  +`<button type="button" class="secondary small" data-go>Ver movimientos del mes</button>`;
 box.hidden=false;
 box.querySelector("[data-x]").onclick=()=>{explainedYm="";drawSavingsRateChart()};
 box.querySelector("[data-go]").onclick=()=>{const range=monthRange(y,m);goToMovements({from:range.from,to:range.to,label})};
}
// Tasa de ahorro mes a mes: los 12 últimos meses completos y el mes en curso (atenuado, porque aún puede cambiar).
function drawSavingsRateChart(){
 if(!el("savingsRateChart"))return;
 const endYm=todayISO().slice(0,7),rows=monthlySavings(state.movements,endYm,13),done=rows.slice(0,12);
 const year=Number(endYm.slice(0,4)),avg=savingsBetween(state.movements,done[0].ym,done[11].ym).rate;
 const thisYear=savingsBetween(state.movements,`${year}-01`,endYm).rate,lastYear=savingsBetween(state.movements,`${year-1}-01`,`${year-1}-12`).rate;
 const pct=r=>`${pct1(r*100)} %`;
 el("subSavingsRate").textContent=avg===null?"Sin ingresos registrados en los últimos 12 meses"
  :`Media de los últimos 12 meses completos: ${pct(avg)}${thisYear===null?"":` · ${year}: ${pct(thisYear)}`}${lastYear===null?"":` · ${year-1}: ${pct(lastYear)}`}`;
 const labels=rows.map(r=>{const [y,m]=r.ym.split("-").map(Number);return `${months[m-1].slice(0,3)} ${String(y).slice(2)}`});
 // Un mes desastroso (mucho gasto con poco ingreso) no debe aplastar el resto: el eje se corta en −100 %.
 const shown=rows.map(r=>r.rate===null?null:Math.max(-1,r.rate)*100);
 const barStyle=()=>{
   const selected=rows.findIndex(r=>r.ym===explainedYm);
   return{
     backgroundColor:rows.map((r,i)=>{
       const color=r.rate<0?colors.Gasto:colors.Ingreso,current=i===rows.length-1;
       if(i===selected)return color;
       if(selected>=0)return withAlpha(color,current?0.18:0.28);
       return current?withAlpha(color,0.4):color;
     }),
     borderWidth:rows.map((_,i)=>i===selected?2:0),
   };
 };
 mountChart("savingsRateChart",{data:{labels,datasets:[
   {type:"bar",label:"Tasa de ahorro",data:shown,minBarLength:3,borderRadius:6,order:2,borderColor:tok("--text"),...barStyle()},
   {type:"line",label:"Media de 12 meses",data:rows.map(()=>avg===null?null:avg*100),borderColor:tok("--chart-neutral"),borderDash:[5,4],borderWidth:2,pointRadius:0,pointHoverRadius:0,order:1}]},
  options:{responsive:true,maintainAspectRatio:false,animation:{duration:250},interaction:{mode:"index",axis:"x",intersect:false},
   plugins:{legend:{display:false},tooltip:{...savingsTooltip,filter:item=>item.datasetIndex===0,callbacks:{
     title:items=>{const [y,m]=rows[items[0].dataIndex].ym.split("-").map(Number);return `${months[m-1]} ${y}${items[0].dataIndex===12?" (en curso)":""}`},
     label:c=>{const r=rows[c.dataIndex];return r.rate===null?[" Sin ingresos este mes",` Gastos: ${euro.format(r.expense)}`]
      :[` Tasa de ahorro: ${pct(r.rate)}`,` Ingresos: ${euro.format(r.income)}`,` Gastos: ${euro.format(r.expense)}`,` Ahorrado: ${euro.format(r.saved)}`,` De ello, invertido: ${euro.format(r.investment)}`]}}}},
   scales:{x:{grid:{display:false},ticks:{maxRotation:0,autoSkip:true}},y:{suggestedMin:0,suggestedMax:50,ticks:{callback:v=>`${v} %`}}},
   // Se actualiza el gráfico en vez de recrearlo: destruirlo dentro de su propio clic hace fallar a Chart.js.
   onClick:(e,els,chart)=>{
     if(!els.length)return;
     const ym=rows[els[0].index].ym;
     explainedYm=explainedYm===ym?"":ym;
     Object.assign(chart.data.datasets[0],barStyle());
     chart.update("none");renderMonthExplain(rows);
   },
   onHover:pointerCursor}});
 renderMonthExplain(rows);
}
export function drawNetWorthChart(){
 if(typeof Chart==="undefined")return;
 const all=state.meta?.netWorthHistory||[],series=all;
 showChartCanvas("netWorthChart");const box=chartBoxFor("netWorthChart");let note=box.parentElement.querySelector(".empty-state");
 if(series.length<2){
   if(charts.netWorthChart){charts.netWorthChart.destroy();delete charts.netWorthChart}
   box.style.display="none";
   if(!note){note=document.createElement("div");note.className="empty-state";box.after(note)}
   const n=all.length,msg=n===0?"Se irá dibujando a medida que se sincronicen cotizaciones y registres movimientos.":"Hoy se ha guardado el primer punto. A partir de mañana, con dos días o más, aparecerá la línea.";
   note.innerHTML=`<svg class="ico" aria-hidden="true"><use href="#i-trend"/></svg><p>${msg}</p>`;
   el("subNetWorth").textContent=n===0?"Todavía sin histórico":n===1?`1 punto guardado (${formatDate(all[0].date)})`:`${intFmt.format(n)} puntos guardados desde ${formatDate(all[0].date)}`;return;
 }
 if(note)note.remove();box.style.display="";
 const first=series[0],last=series[series.length-1],delta=last.value-first.value;
 const investmentColor=tok("--investment");
 el("subNetWorth").textContent=`${formatDate(first.date)} – ${formatDate(last.date)} · ${delta>=0?"+":""}${euro.format(delta)} desde el primer punto`;
 const labels=series.map(x=>series.length>180?`${months[Number(x.date.slice(5,7))-1].slice(0,3)} ${x.date.slice(2,4)}`:`${x.date.slice(8,10)}/${x.date.slice(5,7)}`);
 Chart.defaults.color=tok("--muted");
 mountChart("netWorthChart",{type:"line",data:{labels,datasets:[
   {label:"Patrimonio total",data:series.map(x=>x.value),borderColor:tok("--chart-neutral"),backgroundColor:withAlpha(tok("--chart-neutral"),0.08),fill:true,tension:0.25,pointRadius:series.length>60?0:2,pointHoverRadius:6},
   {label:"Fondos (valor)",data:series.map(x=>x.funds),borderColor:investmentColor,backgroundColor:"transparent",tension:0.25,pointRadius:series.length>60?0:2,pointHoverRadius:6},
   {label:"Fondos (aportado)",data:series.map(x=>x.invested),borderColor:investmentColor,borderDash:[5,4],backgroundColor:"transparent",tension:0.25,pointRadius:0}]},
  options:{responsive:true,maintainAspectRatio:false,animation:{duration:250},interaction:{mode:"index",intersect:false},
   plugins:{legend:{labels:{usePointStyle:true,boxWidth:8,font:{family:FONT}}},tooltip:{callbacks:{title:items=>formatDate(series[items[0].dataIndex].date),label:c=>` ${c.dataset.label}: ${euro.format(c.parsed.y)}`}}},
   scales:{x:{grid:{display:false},ticks:{maxRotation:0,autoSkip:true,maxTicksLimit:8}},y:{ticks:{callback:axisMoney}}}}});
}
// Precio de un activo en la ficha de Patrimonio: una sola línea, verde si sube en el periodo y roja si baja.
export function drawAssetPriceChart(id,series){
 if(typeof Chart==="undefined"||!el(id))return false;
 const color=tok(series[series.length-1].price>=series[0].price?"--income":"--expense");
 Chart.defaults.color=tok("--muted");Chart.defaults.font.family=FONT;
 mountChart(id,{type:"line",data:{labels:series.map(p=>series.length>120?`${months[Number(p.date.slice(5,7))-1].slice(0,3)} ${p.date.slice(2,4)}`:`${p.date.slice(8,10)}/${p.date.slice(5,7)}`),datasets:[
   {label:"Precio",data:series.map(p=>p.price),borderColor:color,backgroundColor:withAlpha(color,0.08),fill:true,tension:0.25,borderWidth:2,pointRadius:0,pointHoverRadius:5}]},
  options:{responsive:true,maintainAspectRatio:false,animation:{duration:250},interaction:{mode:"index",intersect:false},
   plugins:{legend:{display:false},tooltip:{displayColors:false,callbacks:{title:items=>formatDate(series[items[0].dataIndex].date),label:c=>euro.format(c.parsed.y)}}},
   scales:{x:{grid:{display:false},ticks:{maxRotation:0,autoSkip:true,maxTicksLimit:5}},y:{ticks:{callback:axisMoney}}}}});
 return true;
}
export function renderCharts(){
 if(typeof Chart==="undefined"){document.querySelectorAll(".chart-sub").forEach(n=>n.textContent="No se ha podido cargar la librería de gráficos (sin conexión).");return}
 // Colores de los gráficos según el tema activo (claro u oscuro)
 colors.Ingreso=tok("--income");colors.Gasto=tok("--expense");colors["Inversión"]=tok("--investment");
 Chart.defaults.color=tok("--muted");Chart.defaults.borderColor=tok("--border");Chart.defaults.font.family=FONT;
 drawMonthlyChart();drawSavingsChart();drawSavingsRateChart();
}

// Popover táctil de los gráficos.
function chartBoxFor(id){return el(id).closest(".chart-box")}
function showChartCanvas(id){chartBoxFor(id).style.display=""}
function chartTap(id,text,action,onClose){
 if(!isTouch()){action();return}
 const panel=el(id).closest(".panel");let pop=panel.querySelector(".chart-pop");
 if(!pop){pop=document.createElement("div");pop.className="chart-pop";chartBoxFor(id).after(pop)}
 pop.innerHTML=`<span>${escapeHtml(text)}</span><span><button type="button" class="secondary small" data-go>Ver movimientos</button> <button type="button" class="secondary small" data-x aria-label="Cerrar">×</button></span>`;
 pop.querySelector("[data-go]").onclick=()=>{pop.remove();action()};pop.querySelector("[data-x]").onclick=()=>{pop.remove();onClose?.()};
}
let monthlyShowAll=false;

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initCharts(){
 el("monthlyToggle").onclick=()=>{monthlyShowAll=!monthlyShowAll;drawMonthlyChart()};
 // Si el sistema cambia entre claro y oscuro con la app abierta, se repintan los gráficos con los colores del nuevo tema.
 window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change",()=>{
  if(currentPage==="dashboard")renderCharts();
  if(currentPage==="assets")drawNetWorthChart();
 });
 window.matchMedia("(max-width:1200px), (max-width:1366px) and (any-hover:none)").addEventListener("change",()=>{
  if(currentPage==="dashboard")renderCharts();
  if(currentPage==="assets")drawNetWorthChart();
 });
}
