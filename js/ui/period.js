// Periodo seleccionado (mes, año o todo) y sus selectores.
import { state } from "../app-state.js";
import { statAmount } from "../core/accounts.js";
import { months } from "../core/format.js";
import { el } from "./dom.js";
import { renderAll } from "./render.js";

export function setupPeriodSelectors(){
 const now=new Date();
 el("monthFilter").innerHTML=months.map((m,i)=>`<option value="${i+1}">${m}</option>`).join("");
 el("monthFilter").value=String(now.getMonth()+1);
 updateYearOptions();
 el("yearFilter").value=String(now.getFullYear());
}
export function updateYearOptions(){
 const years=new Set([new Date().getFullYear()]);
 state.movements.forEach(m=>years.add(Number(m.date.slice(0,4))));
 const sorted=[...years].sort((a,b)=>b-a),cur=el("yearFilter")?.value;
 el("yearFilter").innerHTML=sorted.map(y=>`<option value="${y}">${y}</option>`).join("");
 if(sorted.includes(Number(cur)))el("yearFilter").value=cur;
}
function updatePeriodControls(){
 const mode=el("periodMode").value;
 el("monthFilter").disabled=mode!=="month";el("yearFilter").disabled=mode==="all";
}
export function selectedPeriod(){
 return{mode:el("periodMode").value,year:Number(el("yearFilter").value),month:Number(el("monthFilter").value)}
}
export function periodMovements(){
 const p=selectedPeriod();
 return state.movements.filter(m=>{
   const d=new Date(m.date+"T00:00:00");
   if(p.mode==="all")return true;
   if(d.getFullYear()!==p.year)return false;
   if(p.mode==="year")return true;
   return d.getMonth()+1===p.month;
 });
}
export function calcSummary(movs){
 const s={Ingreso:0,Gasto:0,"Inversión":0};
 movs.forEach(m=>s[m.type]=(s[m.type]||0)+statAmount(m));
 return{income:s.Ingreso||0,expense:s.Gasto||0,investment:s["Inversión"]||0,balance:(s.Ingreso||0)-(s.Gasto||0)-(s["Inversión"]||0)}
}
export function monthMovements(y,m){return state.movements.filter(x=>Number(x.date.slice(0,4))===y&&Number(x.date.slice(5,7))===m)}
export function prevMonth(y,m){return m===1?{y:y-1,m:12}:{y,m:m-1}}
export function pctChange(cur,prev){
 if(prev===0)return cur===0?"Sin cambios":"Sin dato previo";
 const p=(cur-prev)/Math.abs(prev)*100;
 return `${p>=0?"+":""}${p.toFixed(1)}% vs mes anterior`;
}

// ---------- Periodo seleccionado: etiqueta y rango de fechas ----------
export function monthAbbr(y,m){return `${months[m-1].slice(0,3).toLowerCase()} ${y}`}
export function firstMovementMonth(){
 if(!state.movements.length)return null;
 const d=state.movements.reduce((min,m)=>m.date<min?m.date:min,state.movements[0].date);
 return{y:Number(d.slice(0,4)),m:Number(d.slice(5,7))};
}
function lastDayISO(y,m){return `${y}-${String(m).padStart(2,"0")}-${String(new Date(y,m,0).getDate()).padStart(2,"0")}`}
export function periodLabel(){
 const p=selectedPeriod();
 if(p.mode==="month")return `${months[p.month-1]} ${p.year}`;
 if(p.mode==="year")return `Año ${p.year}`;
 const f=firstMovementMonth(),now=new Date();
 return f?`Todo el histórico (${monthAbbr(f.y,f.m)} – ${monthAbbr(now.getFullYear(),now.getMonth()+1)})`:"Todo el histórico";
}
export function periodRange(){
 const p=selectedPeriod();
 if(p.mode==="month")return{from:`${p.year}-${String(p.month).padStart(2,"0")}-01`,to:lastDayISO(p.year,p.month)};
 if(p.mode==="year")return{from:`${p.year}-01-01`,to:`${p.year}-12-31`};
 return{from:"",to:""};
}
export function monthRange(y,m){return{from:`${y}-${String(m).padStart(2,"0")}-01`,to:lastDayISO(y,m)}}

export function syncDashboardPeriod(){
 const p=selectedPeriod();
 el("dashboardPeriodLabel").textContent=p.mode==="month"?`${months[p.month-1]} ${p.year}`:p.mode==="year"?String(p.year):"Todo el histórico";
 el("periodPrev").disabled=el("periodNext").disabled=p.mode==="all";
}
function ensureYearOption(y){const sel=el("yearFilter");if(![...sel.options].some(o=>Number(o.value)===y)){const o=document.createElement("option");o.value=y;o.textContent=y;sel.appendChild(o);[...sel.options].sort((a,b)=>Number(b.value)-Number(a.value)).forEach(o=>sel.appendChild(o))}}
function shiftPeriod(dir){
 const p=selectedPeriod();if(p.mode==="all")return;
 if(p.mode==="month"){let m=p.month+dir,y=p.year;if(m<1){m=12;y--}if(m>12){m=1;y++}ensureYearOption(y);el("yearFilter").value=y;el("monthFilter").value=m}
 else{ensureYearOption(p.year+dir);el("yearFilter").value=p.year+dir}
 updatePeriodControls();renderAll();
}
const dashboardPeriod=el("dashboardPeriod");

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initPeriod(){
 setupPeriodSelectors();updatePeriodControls();
 document.addEventListener("click",event=>{
  if(dashboardPeriod.open&&!dashboardPeriod.contains(event.target))dashboardPeriod.open=false;
 });
 dashboardPeriod.addEventListener("keydown",event=>{
  if(event.key!=="Escape"||!dashboardPeriod.open)return;
  dashboardPeriod.open=false;
  dashboardPeriod.querySelector("summary").focus();
 });
 el("periodMode").onchange=()=>{updatePeriodControls();renderAll()};el("monthFilter").onchange=renderAll;el("yearFilter").onchange=renderAll;
 el("goCurrent").onclick=()=>{const n=new Date();el("periodMode").value="month";el("monthFilter").value=n.getMonth()+1;updateYearOptions();el("yearFilter").value=n.getFullYear();updatePeriodControls();renderAll()};
 el("periodPrev").onclick=()=>shiftPeriod(-1);el("periodNext").onclick=()=>shiftPeriod(1);
}
