// @ts-check
// Objetivos de ahorro: saldo actual, aportación, rentabilidad y simulación hasta la fecha objetivo.
import { addDaysISO, addMonthsISO, inTimeText, monthStartISO, nextDate, todayISO } from "./dates.js";
import { escapeHtml, euro, formatDate, monthYear } from "./format.js";
import { assetInterestRate, netRate } from "./interest.js";
import { monthlyEquivalent, recurringAsset, recurringEnded } from "./recurring.js";
import { appState } from "./store.js";

export function goalAssets(g){return (g.assetIds||[]).map(id=>appState().assets.find(a=>a.id===id)).filter(Boolean)}
export function goalRecurring(g){const ids=new Set(g.assetIds||[]);return appState().recurring.filter(r=>r.active!==false&&!recurringEnded(r)&&ids.has(recurringAsset(r)?.id))}
export function goalCurrent(g){return goalAssets(g).reduce((s,a)=>s+Number(a.value||0),0)}
// Rentabilidad anual: la indicada en el objetivo o, si no, la media del interés neto de sus cuentas ponderada por saldo (fondos = 0 %).
export function goalReturn(g){
 if(Number.isFinite(Number(g.expectedReturn))&&g.expectedReturn!==null&&g.expectedReturn!=="")return Number(g.expectedReturn);
 const as=goalAssets(g),tot=as.reduce((s,a)=>s+Math.max(0,Number(a.value||0)),0);
 return tot?as.reduce((s,a)=>s+Math.max(0,Number(a.value||0))*netRate(assetInterestRate(a)),0)/tot:0;
}
// Simula mes a mes (hasta 50 años): interés compuesto mensual y las aportaciones de los recurrentes en sus fechas.
export function simulateGoal(g,stop){
 const r=goalReturn(g)/100/12,recs=goalRecurring(g).map(x=>({...x}));
 let value=goalCurrent(g),from=todayISO(),to=addMonthsISO(monthStartISO(from),1,1);const points=[];
 for(let k=1;k<=600;k++){
   value*=1+r;
   for(const x of recs){let guard=0;while(x.nextDate&&x.nextDate>=from&&x.nextDate<to&&(!x.endDate||x.nextDate<=x.endDate)&&guard<40){value+=Number(x.amount)||0;x.nextDate=nextDate(x.nextDate,x.frequency,x.day);guard++}
     guard=0;while(x.nextDate&&x.nextDate<from&&guard<600){x.nextDate=nextDate(x.nextDate,x.frequency,x.day);guard++}}
   points.push({month:addDaysISO(to,-1),value});
   if(stop&&stop(points.at(-1)))break;
   from=to;to=addMonthsISO(to,1,1);
 }
 return points;
}
export function goalStatus(g){
 // «Aportas al mes» = lo que aportas ahora: los recurrentes que empiezan más adelante (p. ej. el que sustituye a otro que
 // termina) no se suman todavía; los cambios previstos se cuentan aparte y la simulación ya los tiene en cuenta.
 const recs=goalRecurring(g),soon=addMonthsISO(todayISO(),1),current=goalCurrent(g),target=Number(g.target)||0,ret=goalReturn(g);
 const monthly=recs.filter(r=>r.nextDate<=soon).reduce((s,r)=>s+monthlyEquivalent(r),0);
 const changes=[...recs.filter(r=>r.nextDate>soon).map(r=>({date:r.nextDate,text:`+${euro.format(monthlyEquivalent(r))} desde ${monthYear(r.nextDate)} (${escapeHtml(r.description||"")})`})),
   ...recs.filter(r=>r.endDate).map(r=>({date:r.endDate,text:`−${euro.format(monthlyEquivalent(r))} después de ${monthYear(r.endDate)} (${escapeHtml(r.description||"")}, último pago)`}))]
   .sort((x,y)=>x.date.localeCompare(y.date));
 const out={current,target,monthly,ret,pct:target?current/target*100:null,lines:[],changes:changes.map(c=>c.text)};
 if(target&&current>=target){out.lines.push("¡Objetivo conseguido!");out.done=true}
 else if(target){
   const pts=simulateGoal(g,p=>p.value>=target),hit=pts.at(-1);
   if(hit&&hit.value>=target){out.eta=hit.month;out.lines.push(`Al ritmo actual llegas en <b>${monthYear(hit.month)}</b> (${inTimeText(hit.month)}).`)}
   else out.lines.push("Con las aportaciones actuales no se llega en 50 años: añade un recurrente o aumenta el importe.");
 }
 if(g.targetDate){
   const pts=simulateGoal(g,p=>p.month>=g.targetDate),at=[...pts].reverse().find(p=>p.month<=g.targetDate)||{value:current};
   out.atDate=at.value;
   out.lines.push(`El ${formatDate(g.targetDate)} tendrías unos <b>${euro.format(at.value)}</b>.`);
   if(target&&at.value<target){
     const n=pts.filter(p=>p.month<=g.targetDate).length,r=ret/100/12,factor=n?(r?((1+r)**n-1)/r:n):0;
     if(factor)out.lines.push(`Para llegar a tiempo tendrías que apartar unos <b>${euro.format((target-at.value)/factor)}</b> más al mes.`);
   }
 }
 if(!g.targetDate&&!target){
   // Sin importe ni fecha (p. ej. la jubilación): cuánto habría a 10, 20 y 30 años al ritmo actual.
   const pts=simulateGoal(g,p=>false).filter((p,i)=>i<360),at=y=>pts[y*12-1]?.value;
   out.lines.push(`Al ritmo actual tendrías unos <b>${euro.format(at(10))}</b> en 10 años, <b>${euro.format(at(20))}</b> en 20 y <b>${euro.format(at(30))}</b> en 30.`);
 }
 return out;
}
