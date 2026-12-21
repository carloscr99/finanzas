// @ts-check
// Activos y cuentas: tipos, cotizables, cuentas corrientes y saldo calculado a partir de los movimientos.
import { todayISO } from "./dates.js";
import { appState } from "./store.js";
import { normText } from "./text.js";

// ISIN: 2 letras de país + 9 alfanuméricos + dígito de control (Luhn sobre las letras pasadas a números, A=10…Z=35).
export function isValidIsin(value){
 const isin=String(value||"").trim().toUpperCase();if(!/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin))return false;
 const digits=isin.replace(/[A-Z]/g,ch=>String(ch.charCodeAt(0)-55));let sum=0;
 for(let i=digits.length-1,dbl=false;i>=0;i--,dbl=!dbl){let n=Number(digits[i]);if(dbl){n*=2;if(n>9)n-=9}sum+=n}
 return sum%10===0;
}
export function assetMarketConfig(a){
 const isin=String(a?.isin||"").trim().toUpperCase();if(isin)return{feedKey:isin,label:a.name||isin};
 // El primer nombre conserva la identificación de Bitcoin tras un cambio de título.
 const n=normText(a?.previousNames?.[0]??a?.name),type=normText(a?.type);
 if(n.includes("bitcoin")||n==="btc"||(type==="cripto"&&n.includes("btc")))return{feedKey:"BTC",label:"Bitcoin"};
 return null;
}
// Solo los activos con cotización (fondos con ISIN y Bitcoin) cuentan como "capital invertido" y entran en la rentabilidad.
// Cuentas, depósitos, seguros de ahorro y demás forman parte del patrimonio total, pero no de la ganancia.
export function isInvestmentAsset(a){return !!assetMarketConfig(a)}
// Deudas (préstamos, pago final del coche…): su "valor" es lo pendiente de pagar y resta del patrimonio neto.
export function isDebt(a){return String(a?.type||"")==="Deuda"}
// ---------- Cuenta corriente: saldo calculado desde una referencia ----------
// value = saldo de referencia + (ingresos − gastos − inversiones) registrados desde la fecha de referencia.
// refDayNet guarda lo que ya había apuntado ese mismo día al fijar la referencia, para no contarlo dos veces.
export function isCurrentAccount(a){return String(a?.type||"")==="Cuenta corriente"}
export function savingsAccounts(){return appState().assets.filter(a=>!assetMarketConfig(a)&&!isCurrentAccount(a)&&!isDebt(a))}
// ---------- Cuenta de cada movimiento ----------
// Cada ingreso, gasto o inversión sale de (o entra en) una cuenta: accountId. Puede ser cualquier cuenta corriente, cuenta de
// ahorro, efectivo u "otro" del patrimonio (no fondos ni deudas), o NO_ACCOUNT para dinero que no está en el patrimonio.
// Los movimientos anteriores a este campo (sin accountId) pertenecen a la cuenta corriente original (la más antigua).
export const NO_ACCOUNT="none";
export function movementAccounts(){return appState().assets.filter(a=>!assetMarketConfig(a)&&!isDebt(a))}
export function legacyCurrentAccount(){return appState().assets.filter(isCurrentAccount).sort((a,b)=>String(a.createdAt||"").localeCompare(String(b.createdAt||"")))[0]||null}
export function movementAccountId(m,legacyId){if(m.accountId===NO_ACCOUNT)return "";return m.accountId||(legacyId!==undefined?legacyId:(legacyCurrentAccount()?.id||""))}
// Importe que cuenta en las estadísticas (Dashboard, presupuesto, gráficos). En un gasto compartido es solo la parte propia
// (ownAmount); el saldo de la cuenta y el cuadre con el banco siguen usando el importe completo (amount).
export function statAmount(m){const own=m?.ownAmount;return own!=null&&Number.isFinite(Number(own))?Number(own):Number(m?.amount)||0}
export function movementNet(m){const v=Number(m.amount)||0;return m.type==="Ingreso"?v:-v}
export function netOnDate(date,accountId){const legacy=legacyCurrentAccount()?.id||"";return appState().movements.filter(m=>m.date===date&&movementAccountId(m,legacy)===accountId).reduce((s,m)=>s+movementNet(m),0)}
export function netSince(date,accountId){const legacy=legacyCurrentAccount()?.id||"";return appState().movements.filter(m=>m.date>=date&&movementAccountId(m,legacy)===accountId).reduce((s,m)=>s+movementNet(m),0)}
export function currentAccountValue(a){return Number(a.refBalance||0)+netSince(a.refDate||todayISO(),a.id)-Number(a.refDayNet||0)}
