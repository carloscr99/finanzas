// @ts-check
// Gastos compartidos: reparto de cada gasto, saldo de cada persona, pagos para liquidar, resumen en texto
// y movimientos propios que se derivan de un grupo. Todo en céntimos enteros para que cuadre al céntimo.
//
// group: {id,name,createdAt,people:[{id,name,me?}],expenses:[{id,date,description,amountCents,paidBy,shares:{idPersona:peso},movementId?}],
//         payments:[{id,date,from,to,amountCents,movementId?}],link:{enabled,accountId,categoryId}}
// `shares` es un objeto (no una lista) para que dos dispositivos puedan cambiar participantes distintos sin pisarse.
import { NO_ACCOUNT } from "./accounts.js";
import { euro, formatDate } from "./format.js";

export function toCents(value){return Math.round((Number(value)||0)*100)}
export function fromCents(cents){return Math.round(Number(cents)||0)/100}
export function splitMe(group){return (group?.people||[]).find(p=>p.me)||null}
export function personName(group,id){return (group?.people||[]).find(p=>p.id===id)?.name||"(persona borrada)"}
function peopleOrder(group){return (group?.people||[]).map(p=>p.id)}

/** Reparto de un gasto entre quienes entran: {idPersona: céntimos}. Los céntimos que sobran van a los primeros de `order`.
 * @param {any} expense @param {string[]} [order] @returns {Record<string,number>} */
export function expenseShares(expense,order=[]){
 /** @type {[string,number][]} */
 const weights=Object.entries(expense?.shares||{}).map(([id,w])=>/** @type {[string,number]} */([id,Number(w)||0])).filter(([,w])=>w>0);
 const total=Math.round(Number(expense?.amountCents)||0),sum=weights.reduce((a,[,w])=>a+w,0);
 /** @type {Record<string,number>} */
 const out={};
 if(!sum||total<=0)return out;
 const pos=id=>{const i=order.indexOf(id);return i<0?order.length:i};
 weights.sort((a,b)=>pos(a[0])-pos(b[0])||a[0].localeCompare(b[0]));
 let left=total;
 const rows=weights.map(([id,w])=>{const exact=total*w/sum,base=Math.floor(exact+1e-9);left-=base;return{id,base,frac:exact-base}});
 [...rows].sort((a,b)=>b.frac-a.frac).slice(0,left).forEach(r=>r.base++);
 rows.forEach(r=>{out[r.id]=r.base});
 return out;
}
export function groupTotalCents(group){return (group?.expenses||[]).reduce((a,e)=>a+Math.max(0,Math.round(Number(e.amountCents)||0)),0)}

/** Saldo de cada persona en céntimos: positivo = le deben, negativo = debe.
 * @param {any} group @returns {Record<string,number>} */
export function groupBalances(group){
 const order=peopleOrder(group);
 /** @type {Record<string,number>} */
 const bal=Object.fromEntries(order.map(id=>[id,0]));
 const add=(id,cents)=>{if(id)bal[id]=(bal[id]||0)+cents};
 for(const e of group?.expenses||[]){
   const shares=expenseShares(e,order),assigned=Object.values(shares).reduce((a,c)=>a+c,0);
   if(!assigned)continue;
   add(e.paidBy,assigned);
   for(const [id,cents] of Object.entries(shares))add(id,-cents);
 }
 for(const p of group?.payments||[]){const cents=Math.round(Number(p.amountCents)||0);add(p.from,cents);add(p.to,-cents)}
 return bal;
}
/** Pagos para dejar todos los saldos a cero: el que más debe paga al que más le deben, hasta acabar.
 * @param {Record<string,number>} balances @param {string[]} [order] @returns {{from:string,to:string,amountCents:number}[]} */
export function settlement(balances,order=[]){
 const pos=id=>{const i=order.indexOf(id);return i<0?order.length:i};
 const rows=Object.entries(balances).map(([id,cents])=>({id,cents})).filter(r=>r.cents).sort((a,b)=>pos(a.id)-pos(b.id)||a.id.localeCompare(b.id));
 const debt=rows.filter(r=>r.cents<0),cred=rows.filter(r=>r.cents>0),out=[];
 while(debt.length&&cred.length){
   debt.sort((a,b)=>a.cents-b.cents);cred.sort((a,b)=>b.cents-a.cents);
   const d=debt[0],c=cred[0],amountCents=Math.min(-d.cents,c.cents);
   out.push({from:d.id,to:c.id,amountCents});d.cents+=amountCents;c.cents-=amountCents;
   if(!d.cents)debt.shift();if(!c.cents)cred.shift();
 }
 return out;
}
export function groupSettlement(group){return settlement(groupBalances(group),peopleOrder(group))}

/** Lo que ha pagado una persona, lo que le toca y en qué gastos entra. */
export function personBreakdown(group,personId){
 const order=peopleOrder(group),items=[];let paidCents=0,shareCents=0;
 for(const e of group?.expenses||[]){
   const shares=expenseShares(e,order);
   if(e.paidBy===personId)paidCents+=Object.values(shares).reduce((a,c)=>a+c,0);
   if(shares[personId]>0){shareCents+=shares[personId];items.push({id:e.id,date:e.date,description:e.description,amountCents:e.amountCents,paidBy:e.paidBy,shareCents:shares[personId]})}
 }
 return{paidCents,shareCents,balanceCents:groupBalances(group)[personId]||0,items};
}

const money=cents=>euro.format(fromCents(cents));
/** Resumen del grupo en texto plano, para enviarlo por WhatsApp o copiarlo. */
export function groupSummaryText(group){
 const order=peopleOrder(group),expenses=[...(group?.expenses||[])].sort((a,b)=>String(a.date).localeCompare(String(b.date)));
 const lines=[`*${group.name}* · gastos compartidos`,`Total: ${money(groupTotalCents(group))} en ${expenses.length} gasto${expenses.length===1?"":"s"}`];
 if(expenses.length){
   lines.push("","*Gastos*");
   for(const e of expenses){
     const shares=expenseShares(e,order),ids=Object.keys(shares),values=Object.values(shares);
     const equal=values.every(v=>v===values[0]);
     const who=!ids.length?"sin repartir":equal?`${ids.map(id=>personName(group,id)).join(", ")} (${money(values[0])} cada uno)`:ids.map(id=>`${personName(group,id)} ${money(shares[id])}`).join(", ");
     lines.push(`• ${e.description}: ${money(e.amountCents)}, pagó ${personName(group,e.paidBy)}. Entran: ${who}`);
   }
   lines.push("","*Qué le toca a cada uno*");
   for(const p of group.people||[]){const b=personBreakdown(group,p.id);lines.push(`• ${p.name}: le toca ${money(b.shareCents)}, ha pagado ${money(b.paidCents)}`)}
 }
 const payments=group?.payments||[];
 if(payments.length){
   lines.push("","*Pagos ya hechos*");
   for(const p of payments)lines.push(`• ${personName(group,p.from)} → ${personName(group,p.to)}: ${money(p.amountCents)} (${formatDate(p.date)})`);
 }
 const pending=groupSettlement(group);
 lines.push("",pending.length?"*Para quedar en paz*":expenses.length?"Todo está saldado ✔":"Todavía no hay gastos.");
 for(const t of pending)lines.push(`• ${personName(group,t.from)} paga a ${personName(group,t.to)}: ${money(t.amountCents)}`);
 return lines.join("\n");
}

// ---------- Enlace con los movimientos propios ----------
// Identificador fijo por gasto o pago: así dos dispositivos nunca crean el mismo movimiento dos veces.
export function splitMovementId(refId){return "split-"+refId}
/** Movimientos que le corresponden a «yo» por un grupo (vacío si el grupo no se refleja en Movimientos):
 *  - gasto que pagué yo: sale entero de la cuenta, pero solo mi parte cuenta como gasto (ownAmount);
 *  - gasto que pagó otro y en el que entro: mi parte, fuera del patrimonio (el dinero sale al liquidar);
 *  - pago de liquidación mío o hacia mí: mueve la cuenta y no cuenta como gasto ni ingreso (ownAmount 0).
 * `movementId` indica un movimiento que ya existía y se ha vinculado (se conservan su fecha, cuenta, concepto y categoría). */
export function groupMovementSpecs(group){
 const mine=splitMe(group),link=group?.link;
 if(!mine||!link?.enabled)return[];
 const order=peopleOrder(group),accountId=link.accountId||"",out=[];
 for(const e of group.expenses||[]){
   const cents=Math.round(Number(e.amountCents)||0),share=expenseShares(e,order)[mine.id]||0;
   if(cents<=0)continue;
   if(e.paidBy===mine.id)out.push({ref:e.id,kind:"expense",movementId:e.movementId||"",date:e.date,type:"Gasto",description:e.description,amount:fromCents(cents),ownAmount:fromCents(share),accountId});
   else if(share>0)out.push({ref:e.id,kind:"share",movementId:"",date:e.date,type:"Gasto",description:`${e.description} (pagó ${personName(group,e.paidBy)})`,amount:fromCents(share),ownAmount:fromCents(share),accountId:NO_ACCOUNT});
 }
 for(const p of group.payments||[]){
   const cents=Math.round(Number(p.amountCents)||0);
   if(cents<=0||p.from===p.to)continue;
   if(p.from===mine.id)out.push({ref:p.id,kind:"payment",movementId:p.movementId||"",date:p.date,type:"Gasto",description:`${group.name}: pago a ${personName(group,p.to)}`,amount:fromCents(cents),ownAmount:0,accountId});
   else if(p.to===mine.id)out.push({ref:p.id,kind:"payment",movementId:p.movementId||"",date:p.date,type:"Ingreso",description:`${group.name}: pago de ${personName(group,p.from)}`,amount:fromCents(cents),ownAmount:0,accountId});
 }
 return out;
}
