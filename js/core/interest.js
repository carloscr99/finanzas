// @ts-check
// Intereses de cuentas y depósitos (bruto, neto tras la retención) y vencimientos.
import { isCurrentAccount, isDebt, isInvestmentAsset } from "./accounts.js";
import { addMonthsISO, monthStartISO, todayISO } from "./dates.js";
import { appState } from "./store.js";

// ---------- Interés anual de cuentas, depósitos y seguros de ahorro ----------
// interestRate: % anual (TAE o el tipo que dé la entidad, p. ej. el del BCE en Trade Republic). Es informativo: la app no
// suma intereses sola al saldo; estima lo que rinde el saldo actual al mes y al año. No aplica a fondos (cotizan) ni a deudas.
export function supportsInterest(a){return !!a&&!isDebt(a)&&!isInvestmentAsset(a)&&!["Fondo","Cripto","Oro"].includes(String(a.type||""))}
// rateChanges: [{from:"AAAA-MM-DD",rate}] = «a partir de esa fecha el interés anual es ese». interestRate es el tipo anterior
// al primer cambio. Los cambios ya pasados (y, si los intereses se suman solos, ya contados) se vuelcan en interestRate.
export function rateChanges(a){
 return (Array.isArray(a?.rateChanges)?a.rateChanges:[])
   .filter(c=>c&&/^\d{4}-\d{2}-\d{2}$/.test(String(c.from))&&Number.isFinite(Number(c.rate))&&Number(c.rate)>=0)
   .sort((x,y)=>x.from<y.from?-1:x.from>y.from?1:0);
}
export function assetRateOn(a,date){
 if(!supportsInterest(a))return 0;
 let r=Number(a.interestRate);r=Number.isFinite(r)&&r>0?r:0;
 for(const c of rateChanges(a))if(c.from<=date)r=Number(c.rate);
 return r;
}
// Tipo vigente hoy.
export function assetInterestRate(a){return assetRateOn(a,todayISO())}
function daysBetween(from,to){return Math.round((Date.parse(to+"T00:00:00Z")-Date.parse(from+"T00:00:00Z"))/864e5)}
// Tipo medio del periodo [from, to), ponderando cada tipo por los días que ha estado vigente.
export function averageRate(a,from,to){
 const total=daysBetween(from,to);if(!(total>0))return assetRateOn(a,from);
 const cuts=[from,...rateChanges(a).map(c=>c.from).filter(f=>f>from&&f<to),to];
 let sum=0;for(let i=0;i<cuts.length-1;i++)sum+=assetRateOn(a,cuts[i])*daysBetween(cuts[i],cuts[i+1]);
 return sum/total;
}
// Intereses que se suman solos (interestAuto): cada día 1 se añade al saldo el interés neto del mes anterior, calculado
// sobre el saldo de ese momento y descontada la retención del IRPF del ahorro (19 %). Es una estimación: al poner el saldo
// real con «Editar activo», ese manda y se reinicia el cálculo. interestAccruedTo = primer día del último mes ya sumado.
export const SAVINGS_TAX=19;
export function netRate(r){return r*(1-SAVINGS_TAX/100)}
export function accrueInterest(){
 const today=todayISO(),cur=monthStartISO(today);let changed=false;
 for(const a of appState().assets){
   if(!supportsInterest(a))continue;
   const auto=!!a.interestAuto&&!isCurrentAccount(a)&&(Number(a.interestRate)>0||rateChanges(a).length>0);
   if(auto){
     if(!a.interestAccruedTo){a.interestAccruedTo=cur;changed=true}
     let d=a.interestAccruedTo,guard=0;
     while(d<cur&&guard<120){
       const from=d;d=addMonthsISO(d,1,1);guard++;
       // Si el tipo cambia a mitad de mes, cada tramo cuenta por sus días.
       const gain=Math.round(Math.max(0,Number(a.value||0))*netRate(averageRate(a,from,d))/1200*100)/100;
       a.value=Math.round((Number(a.value||0)+gain)*100)/100;
       a.interestEstimated=Math.round((Number(a.interestEstimated||0)+gain)*100)/100;
     }
     if(d!==a.interestAccruedTo){a.interestAccruedTo=d;a.updatedAt=d;a.priceSource="Intereses estimados";changed=true}
   }
   // Cambios de tipo ya aplicados del todo: pasan a ser el interés base y salen de la lista.
   const limit=auto?a.interestAccruedTo:today,list=rateChanges(a),done=list.filter(c=>c.from<=limit);
   if(done.length){
     const r=Number(done[done.length-1].rate);if(r>0)a.interestRate=r;else delete a.interestRate;
     const rest=list.filter(c=>c.from>limit);if(rest.length)a.rateChanges=rest;else delete a.rateChanges;
     changed=true;
   }
 }
 return changed;
}
export function parseRate(t){const x=String(t??"").trim().replace("%","").trim();if(x==="")return 0;const n=Number(x.replace(",","."));return Number.isFinite(n)&&n>=0&&n<100?n:null}
// ---------- Vencimientos de depósitos, seguros de ahorro y recurrentes que terminan ----------
// maturityDate: fecha en la que vence un depósito o un seguro de ahorro (SIALP). Se avisa por push 7 días antes y el mismo día.
export function supportsMaturity(a){return supportsInterest(a)&&!isCurrentAccount(a)}
