// @ts-check
// Intereses de cuentas y depósitos (bruto, neto tras la retención) y vencimientos.
import { isCurrentAccount, isDebt, isInvestmentAsset } from "./accounts.js";
import { addMonthsISO, monthStartISO, todayISO } from "./dates.js";
import { appState } from "./store.js";

// ---------- Interés anual de cuentas, depósitos y seguros de ahorro ----------
// interestRate: % anual (TAE o el tipo que dé la entidad, p. ej. el del BCE en Trade Republic). Es informativo: la app no
// suma intereses sola al saldo; estima lo que rinde el saldo actual al mes y al año. No aplica a fondos (cotizan) ni a deudas.
export function supportsInterest(a){return !!a&&!isDebt(a)&&!isInvestmentAsset(a)&&!["Fondo","Cripto","Oro"].includes(String(a.type||""))}
export function assetInterestRate(a){const r=Number(a?.interestRate);return supportsInterest(a)&&Number.isFinite(r)&&r>0?r:0}
// Intereses que se suman solos (interestAuto): cada día 1 se añade al saldo el interés neto del mes anterior, calculado
// sobre el saldo de ese momento y descontada la retención del IRPF del ahorro (19 %). Es una estimación: al poner el saldo
// real con «Editar activo», ese manda y se reinicia el cálculo. interestAccruedTo = primer día del último mes ya sumado.
export const SAVINGS_TAX=19;
export function netRate(r){return r*(1-SAVINGS_TAX/100)}
export function accrueInterest(){
 const cur=monthStartISO(todayISO());let changed=false;
 for(const a of appState().assets){
   if(!a.interestAuto||isCurrentAccount(a))continue;
   const r=assetInterestRate(a);if(!r)continue;
   if(!a.interestAccruedTo){a.interestAccruedTo=cur;changed=true;continue}
   let d=a.interestAccruedTo,guard=0;
   while(d<cur&&guard<120){
     d=addMonthsISO(d,1,1);guard++;
     const gain=Math.round(Math.max(0,Number(a.value||0))*netRate(r)/1200*100)/100;
     a.value=Math.round((Number(a.value||0)+gain)*100)/100;
     a.interestEstimated=Math.round((Number(a.interestEstimated||0)+gain)*100)/100;
   }
   if(d!==a.interestAccruedTo){a.interestAccruedTo=d;a.updatedAt=d;a.priceSource="Intereses estimados";changed=true}
 }
 return changed;
}
export function parseRate(t){const x=String(t??"").trim().replace("%","").trim();if(x==="")return 0;const n=Number(x.replace(",","."));return Number.isFinite(n)&&n>=0&&n<100?n:null}
// ---------- Vencimientos de depósitos, seguros de ahorro y recurrentes que terminan ----------
// maturityDate: fecha en la que vence un depósito o un seguro de ahorro (SIALP). Se avisa por push 7 días antes y el mismo día.
export function supportsMaturity(a){return supportsInterest(a)&&!isCurrentAccount(a)}
