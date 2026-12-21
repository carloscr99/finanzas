// Página Presupuesto.
import { state } from "../app-state.js";
import { statAmount } from "../core/accounts.js";
import { todayISO } from "../core/dates.js";
import { escapeHtml, euro, months } from "../core/format.js";
import { monthlyEquivalent } from "../core/recurring.js";
import { getCat } from "../core/state.js";
import { saveState } from "../data/persistence.js";
import { goToMovements } from "./movements.js";
import { pct1 } from "../ui/charts.js";
import { uiAlert, uiConfirm } from "../ui/dialogs.js";
import { el, toast } from "../ui/dom.js";
import { catIconSvg, catLabel } from "../ui/icon-picker.js";
import { firstMovementMonth, monthMovements, monthRange } from "../ui/period.js";
import { colAmt, colBar, colName, renderRank } from "../ui/rankings.js";
import { renderAll } from "../ui/render.js";

// ---------- Presupuestos mensuales por categoría de gasto (sección propia) ----------
const bp={y:new Date().getFullYear(),m:new Date().getMonth()+1}; // mes que se muestra en la sección Presupuesto
function roundBudget(v){return v<100?Math.ceil(v/5)*5:Math.ceil(v/10)*10}
// Estadísticas de los últimos 12 meses completos por categoría de gasto y propuesta de presupuesto.
function budgetStats(){
 const now=new Date();let y=now.getFullYear(),m=now.getMonth();if(m===0){m=12;y--} // último mes completo
 const keys=[];for(let i=11;i>=0;i--){let yy=y,mm=m-i;while(mm<=0){mm+=12;yy--}keys.push(`${yy}-${String(mm).padStart(2,"0")}`)}
 const f=firstMovementMonth(),firstKey=f?`${f.y}-${String(f.m).padStart(2,"0")}`:keys[0];
 const avail=keys.filter(k=>k>=firstKey),byCat=new Map();
 state.movements.forEach(mv=>{if(mv.type!=="Gasto")return;const k=mv.date.slice(0,7);if(!avail.includes(k))return;if(!byCat.has(mv.categoryId))byCat.set(mv.categoryId,new Map());const mm=byCat.get(mv.categoryId);mm.set(k,(mm.get(k)||0)+statAmount(mv))});
 const fixed=new Map();state.recurring.filter(r=>r.type==="Gasto"&&r.active!==false).forEach(r=>fixed.set(r.categoryId,(fixed.get(r.categoryId)||0)+monthlyEquivalent(r)));
 const out=new Map();
 state.categories.filter(c=>c.type==="Gasto").forEach(c=>{
   const mm=byCat.get(c.id)||new Map(),vals=avail.map(k=>mm.get(k)||0),n=avail.length||1;
   const total=vals.reduce((a,b)=>a+b,0),mean=total/n,sorted=[...vals].sort((a,b)=>a-b),median=sorted.length?(sorted.length%2?sorted[(sorted.length-1)/2]:(sorted[sorted.length/2-1]+sorted[sorted.length/2])/2):0;
   const months=vals.filter(v=>v>0).length,max=Math.max(0,...vals);
   let kind,proposal=null;
   if(fixed.has(c.id)){kind="Fijo (recurrente)";proposal=Math.ceil(fixed.get(c.id))}
   else if(months>=6){kind="Habitual";proposal=roundBudget(Math.max(mean,median))}
   else if(months>=2){kind="Irregular";proposal=roundBudget(mean)}
   else kind="Sin datos suficientes";
   if(proposal!==null&&proposal<10&&!fixed.has(c.id))proposal=null;
   out.set(c.id,{mean,median,max,months,kind,proposal});
 });
 return{stats:out,months:avail.length,from:avail[0],to:avail[avail.length-1]};
}
function fillBudgetsFromProposal(){
 const {stats}=budgetStats();let n=0;state.budgets=state.budgets||{};
 stats.forEach((st,id)=>{if(st.proposal!==null){state.budgets[id]=st.proposal;n++}});
 return n;
}
function monthLabelKey(k){return `${months[Number(k.slice(5,7))-1].slice(0,3)} ${k.slice(2,4)}`}
export function renderBudgetTable(){
 const {stats,months:n,from,to}=budgetStats();
 const cats=state.categories.filter(c=>c.type==="Gasto").sort((a,b)=>(stats.get(b.id)?.mean||0)-(stats.get(a.id)?.mean||0)||a.name.localeCompare(b.name,"es"));
 el("subBudgets").textContent=n?`Últimos ${n} meses completos (${monthLabelKey(from)} – ${monthLabelKey(to)})`:"Todavía no hay meses completos de histórico";
 el("budgetTable").innerHTML=cats.length?cats.map(c=>{const st=stats.get(c.id),b=state.budgets?.[c.id];return`<tr><td>${catLabel(c)}</td><td class="muted">${st.kind}</td><td class="amount muted" data-label="Media 12 m">${euro.format(st.mean)}</td><td class="amount muted" data-label="Máx. 12 m">${euro.format(st.max)}</td><td class="amount" data-label="Propuesta">${st.proposal===null?"—":euro.format(st.proposal)}</td><td class="amount" style="width:150px" data-label="Presupuesto (€/mes)"><input type="number" min="0" step="5" inputmode="decimal" aria-label="Presupuesto mensual de ${escapeHtml(c.name)}" data-budget="${c.id}" value="${b!=null?b:""}" placeholder="—" style="text-align:right"></td></tr>`}).join(""):`<tr><td colspan="6" class="empty">No hay categorías de gasto.</td></tr>`;
 el("budgetTable").querySelectorAll("[data-budget]").forEach(inp=>inp.onchange=()=>{const v=Number(String(inp.value).replace(",","."));state.budgets=state.budgets||{};if(inp.value===""||!Number.isFinite(v)||v<=0)delete state.budgets[inp.dataset.budget];else state.budgets[inp.dataset.budget]=Math.round(v*100)/100;saveState();renderBudgets();toast("Presupuesto guardado")});
}
export function renderBudgets(){
 const budgets=state.budgets||{},ids=Object.keys(budgets).filter(id=>getCat(id)&&budgets[id]>0);
 const label=`${months[bp.m-1]} ${bp.y}`,r=monthRange(bp.y,bp.m);el("bpLabel").textContent=label;
 const today=todayISO(),isCurrent=today.slice(0,7)===r.from.slice(0,7),isPast=r.to<today,daysInMonth=new Date(bp.y,bp.m,0).getDate(),dayOfMonth=isCurrent?Number(today.slice(8,10)):daysInMonth;
 const movs=monthMovements(bp.y,bp.m).filter(m=>m.type==="Gasto"),spent=new Map();movs.forEach(m=>spent.set(m.categoryId,(spent.get(m.categoryId)||0)+statAmount(m)));
 const list=el("budgetRank"),hint=el("budgetHint"),sub=el("subBudget");
 if(!ids.length){
   el("bpCards").hidden=true;sub.textContent="Sin presupuestos todavía";
   list.innerHTML=`<div class="empty-state"><svg class="ico" aria-hidden="true"><use href="#i-gauge"/></svg><p>Define cuánto quieres gastar al mes en cada categoría. Puedes partir de una propuesta calculada con tu histórico y ajustarla después en «Ajustar presupuestos».</p><button type="button" class="primary" id="budgetCreateAvg">Crear presupuestos con la propuesta</button></div>`;
   const b=el("budgetCreateAvg");if(b)b.onclick=()=>{const n=fillBudgetsFromProposal();if(!n)return uiAlert("No hay histórico de gastos suficiente para proponer presupuestos. Escríbelos a mano en «Ajustar presupuestos».");saveState();renderAll();el("budgetsPanel").open=true;toast(`${n} presupuestos creados`)};
   hint.textContent="";return;
 }
 el("bpCards").hidden=false;
 const rows=ids.map(id=>{const budget=budgets[id],sp=spent.get(id)||0;return{id,name:getCat(id).name,budget,spent:sp,pct:budget?sp/budget*100:0}}).sort((a,b)=>b.pct-a.pct);
 const totalB=rows.reduce((a,x)=>a+x.budget,0),totalS=rows.reduce((a,x)=>a+x.spent,0),other=movs.filter(m=>!budgets[m.categoryId]).reduce((a,m)=>a+statAmount(m),0),allSpent=totalS+other,left=totalB-totalS;
 el("bpBudget").textContent=euro.format(totalB);el("bpBudgetSub").textContent=`${rows.length} categoría${rows.length===1?"":"s"} con presupuesto`;
 el("bpSpent").textContent=euro.format(totalS);el("bpSpentSub").textContent=other>0?`+ ${euro.format(other)} en categorías sin presupuesto`:"Solo categorías con presupuesto";
 el("bpLeftLabel").textContent=left>=0?"Disponible":"Excedido";el("bpLeft").textContent=euro.format(Math.abs(left));el("bpLeft").className="metric-value "+(left>=0?"positive":"negative");
 el("bpLeftSub").textContent=`${pct1(totalB?totalS/totalB*100:0)} % del presupuesto${isPast?" · mes cerrado":""}`;
 if(isCurrent){const daysLeft=daysInMonth-dayOfMonth,perDay=allSpent/dayOfMonth;el("bpPace").textContent=`${euro.format(perDay)}/día`;el("bpPaceSub").textContent=daysLeft>0?(left>0?`Puedes gastar ${euro.format(left/daysLeft)}/día los ${daysLeft} días que quedan`:`Sin margen para los ${daysLeft} días que quedan`):"Último día del mes"}
 else{el("bpPace").textContent=`${euro.format(allSpent/daysInMonth)}/día`;el("bpPaceSub").textContent=isPast?"Media diaria del mes":"Mes futuro"}
 sub.textContent=`${label} · ${euro.format(totalS)} de ${euro.format(totalB)}`;
 const rankRows=rows.map(x=>{const over=x.spent>x.budget,warn=!over&&x.pct>=80,rest=x.budget-x.spent;
  return{key:x.id,icon:catIconSvg(getCat(x.id)),ico:over?"g":"i",name:x.name,x,sub:`${euro.format(x.spent)} de ${euro.format(x.budget)} · ${pct1(x.pct)} %`,bar:[x.pct,over?"var(--expense)":warn?"var(--warning)":"var(--income)"],barText:pct1(x.pct)+" %",amt:over?`+${euro.format(-rest)}`:euro.format(rest),amtCls:over?"negative":warn?"warn":"positive"}});
 renderRank("budgetRank",{rows:rankRows,empty:"",
  cols:[colName("Categoría"),colBar("Consumido"),{h:"Gastado",num:true,cell:r=>euro.format(r.x.spent)},{h:"Presupuesto",num:true,cls:()=>"muted",cell:r=>euro.format(r.x.budget)},colAmt("Queda")],
  total:{label:left>=0?"Queda en total":"Excedido en total",amt:left>=0?euro.format(left):`+${euro.format(-left)}`,amtCls:left>=0?"positive":"negative",cells:["Total","",euro.format(totalS),euro.format(totalB),left>=0?euro.format(left):`+${euro.format(-left)}`]},
  onClick:id=>goToMovements({type:"Gasto",categoryId:id,from:r.from,to:r.to,label})});
 const noBudget=[...spent.entries()].filter(([id])=>!budgets[id]).sort((a,b)=>b[1]-a[1]).map(([id,v])=>`${getCat(id)?.name||"Sin categoría"} ${euro.format(v)}`);
 hint.textContent=noBudget.length?`Sin presupuesto este mes: ${noBudget.join(" · ")}. Pulsa una fila para ver sus movimientos.`:"Pulsa una fila para ver sus movimientos. Si te pasas, «Queda» sale en rojo con un +.";
}
function shiftBudgetMonth(dir){let m=bp.m+dir,y=bp.y;if(m<1){m=12;y--}if(m>12){m=1;y++}bp.y=y;bp.m=m;renderBudgets()}

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initBudget(){
 el("bpPrev").onclick=()=>shiftBudgetMonth(-1);el("bpNext").onclick=()=>shiftBudgetMonth(1);el("bpToday").onclick=()=>{const n=new Date();bp.y=n.getFullYear();bp.m=n.getMonth()+1;renderBudgets()};
 el("budgetFillAvg").onclick=async()=>{if(!(await uiConfirm("Se sustituirán los presupuestos actuales por la propuesta calculada con tu histórico. Las categorías sin propuesta se quedan como están.",{title:"¿Rellenar con la propuesta?",confirmText:"Rellenar"})))return;const n=fillBudgetsFromProposal();saveState();renderAll();toast(`${n} presupuestos rellenados`)};
 el("budgetClearAll").onclick=async()=>{if(!(await uiConfirm("Se quitarán todos los presupuestos. Los movimientos no cambian.",{title:"¿Quitar presupuestos?",danger:true,confirmText:"Quitar"})))return;state.budgets={};saveState();renderAll();toast("Presupuestos eliminados")};
}
