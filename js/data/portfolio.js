// Cuentas e inversiones: unidades, rentabilidad y efecto de cada movimiento en los activos.
import { state } from "../app-state.js";
import { NO_ACCOUNT, assetMarketConfig, currentAccountValue, isCurrentAccount, isDebt, isInvestmentAsset, legacyCurrentAccount, movementAccountId, movementAccounts, movementNet, netOnDate, savingsAccounts } from "../core/accounts.js";
import { dateToMs, todayISO } from "../core/dates.js";
import { escapeHtml, euro } from "../core/format.js";
import { getCat } from "../core/state.js";
import { bestAssetForText, normText } from "../core/text.js";
import { xirr } from "../core/xirr.js";
import { estimateUnits } from "../pages/movements.js";
import { el, parseAmount } from "../ui/dom.js";
import { quickMovementType } from "../ui/quick-sheet.js";

export function portfolioTotals(){
 const all=state.assets.filter(a=>!isDebt(a)),inv=all.filter(isInvestmentAsset);
 const sum=(xs,k)=>xs.reduce((s,x)=>s+Number(x[k]||0),0);
 const gross=sum(all,"value"),debts=sum(state.assets.filter(isDebt),"value"),invValue=sum(inv,"value"),invested=sum(inv,"invested");
 return{nw:gross-debts,gross,debts,invValue,invested,gain:invValue-invested,liquidity:gross-invValue};
}
export function assetDisplayUnits(v,digits=6){return Number(v||0).toLocaleString("es-ES",{maximumFractionDigits:digits})}
// Unidad en que se compra cada activo con cotización: participaciones en los fondos, BTC en Bitcoin y títulos en el resto (oro, ETF…).
export function assetUnitLabel(a,long=false){if(assetMarketConfig(a)?.feedKey==="BTC")return "BTC";return String(a?.type||"")==="Fondo"?(long?"participaciones":"part."):"títulos"}
// Último precio conocido de un activo con cotización: el sincronizado desde prices.json o, si aún no hay,
// el último valor de su histórico. Sirve para estimar las participaciones de una aportación (importe ÷ precio).
export function latestAssetPrice(a){
 const p=Number(a?.unitPrice);if(p>0)return p;
 const h=priceHistories[a?.id]||{},dates=Object.keys(h).sort(),last=dates[dates.length-1],v=last?Number(h[last]):0;
 return v>0?v:null;
}
// Unidades compradas en un movimiento de inversión, p. ej. "0,4512 part.", "3 títulos" o "≈ 0,002784 BTC" si aún son estimadas.
// Si el movimiento no guardó participaciones (apuntes antiguos o aportaciones sin activo enlazado) se muestran las aproximadas:
// importe ÷ última cotización de prices.json. estimated=true indica que llevan "≈".
export function movementUnitsInfo(m){
 if(m?.type!=="Inversión")return null;
 let a=null,units=0,estimated=false;
 if(m.assetId){a=state.assets.find(x=>x.id===m.assetId)||null;units=Number(m.units)||0;estimated=!!m.unitsEstimated}
 else{a=movementAsset(m);estimated=true} // sin activo enlazado: se deduce por la categoría o el concepto
 if(!a||!assetMarketConfig(a))return null;
 if(!(units>0)){const est=estimateUnits(Number(m.amount),a);if(est==null)return null;units=est;estimated=true}
 return{text:`${estimated?"≈ ":""}${assetDisplayUnits(units,assetUnitLabel(a)==="BTC"?8:6)} ${assetUnitLabel(a)}`,estimated};
}
function movementAsset(m){
 if(m?.assetId){const linked=state.assets.find(a=>a.id===m.assetId);if(linked)return linked}
 if(m?.type!=="Inversión")return null;
 return bestAssetForText((getCat(m.categoryId)?.name||"")+" "+String(m.description||""));
}
// Serie de precios de un activo con cotización, ordenada por fecha: el histórico de prices.json más la última cotización.
export function assetPriceSeries(asset){
 const h={...(priceHistories[asset?.id]||{})};
 if(Number(asset?.unitPrice)>0&&asset.updatedAt)h[String(asset.updatedAt).slice(0,10)]=Number(asset.unitPrice);
 return Object.entries(h).map(([date,price])=>({date,price:Number(price)})).filter(p=>p.price>0&&Number.isFinite(dateToMs(p.date))).sort((a,b)=>a.date.localeCompare(b.date));
}
// Periodos del gráfico de precio: solo los que caben en el histórico disponible, y siempre "Todo" al final.
const PRICE_PERIODS=[["1S",7],["1M",30],["3M",91],["6M",182],["1A",365]];
export function pricePeriods(series){
 if(series.length<2)return[];
 const span=(dateToMs(series[series.length-1].date)-dateToMs(series[0].date))/86400000;
 return[...PRICE_PERIODS.filter(([,days])=>days<span).map(([key,days])=>({key,days})),{key:"Todo",days:Infinity}];
}
export function sliceByPeriod(series,days){
 if(!Number.isFinite(days))return series;
 const from=dateToMs(series[series.length-1].date)-days*86400000,out=series.filter(p=>dateToMs(p.date)>=from);
 return out.length>=2?out:series.slice(-2);
}
// Coste medio por participación: lo aportado entre las participaciones que se tienen.
export function assetAverageCost(asset){const u=Number(asset?.units||0),inv=Number(asset?.invested||0);return u>0&&inv>0?inv/u:null}
export function assetInvestmentMovements(asset){
 return state.movements.filter(m=>m.type==="Inversión"&&movementAsset(m)?.id===asset.id&&Number(m.amount)>0&&Number.isFinite(dateToMs(m.date))).sort((a,b)=>a.date.localeCompare(b.date));
}
export function assetAnnualizedReturn(asset){
 const movs=assetInvestmentMovements(asset);if(!movs.length||Number(asset.value)<=0)return null;
 // En cuentas y otros activos sin participaciones, el XIRR solo es fiable si las aportaciones registradas cuadran con el
 // capital aportado; si parte del saldo viene de antes del histórico (sin apuntes), la fórmula daría una rentabilidad falsa.
 if(!(Number(asset.units)>0)){
   const contributed=movs.reduce((s,m)=>s+Number(m.amount||0),0);
   if(Math.abs(contributed-Number(asset.invested||0))>1)return null;
 }
 const asOf=asset.updatedAt&&Number.isFinite(dateToMs(asset.updatedAt))?asset.updatedAt:todayISO();
 const flows=movs.map(m=>({date:m.date,amount:-Math.abs(Number(m.amount))}));
 flows.push({date:asOf,amount:Number(asset.value)});
 return xirr(flows);
}
// Rentabilidad total acumulada (como la muestra MyInvestor): (valor − aportado) ÷ aportado. No se anualiza.
export function assetTotalReturn(asset){const inv=Number(asset?.invested||0);return inv>0?(Number(asset.value||0)-inv)/inv:null}
// Días desde la primera aportación hasta la última cotización; el anualizado solo tiene sentido pasado un año.
export function assetHoldingDays(asset){const first=assetInvestmentMovements(asset)[0]?.date;if(!first)return 0;const end=asset.updatedAt&&Number.isFinite(dateToMs(asset.updatedAt))?asset.updatedAt:todayISO();return (dateToMs(end)-dateToMs(first))/86400000}
export function portfolioDistributionData(){
 const rows=state.assets.filter(a=>!isDebt(a)).map(a=>({id:a.id,name:a.name||"Activo",value:Math.max(0,Number(a.value||0))})).filter(a=>a.value>0).sort((a,b)=>b.value-a.value);
 const total=rows.reduce((s,a)=>s+a.value,0);if(!total)return[];
 const tenths=rows.map(a=>Math.round(a.value/total*1000));const diff=1000-tenths.reduce((s,x)=>s+x,0);if(tenths.length)tenths[0]+=diff;
 return rows.map((a,i)=>({...a,pct:tenths[i]/10,total}));
}
function investmentAssetForCategory(categoryId,compatible){
 const match=bestAssetForText(getCat(categoryId)?.name||"",compatible);
 if(match)return match;
 const linkedIds=new Set(state.movements.filter(m=>m.type==="Inversión"&&m.categoryId===categoryId&&m.assetId).map(m=>m.assetId));
 const linked=compatible.filter(a=>linkedIds.has(a.id));
 return linked.length===1?linked[0]:null;
}
export function investmentCategoryUsesUnits(type,categoryId,compatible=state.assets.filter(isInvestmentAsset)){
 if(type!=="Inversión"||!categoryId)return false;
 if(investmentAssetForCategory(categoryId,compatible))return true;
 // Las categorías de fondos, ETF, cripto y oro pueden requerir un activo aunque no haya una coincidencia clara.
 return /fondo|etf|indexad|bitcoin|btc|\boro\b|gold|accion|msci|world|emerging|bond|bono/.test(normText(getCat(categoryId)?.name));
}
export function renderInvestmentAssetSelect(id,categoryId,compatible,reset){
 const select=el(id),previous=select.value;
 const placeholder=compatible.length?"Selecciona un activo":"Añade primero un activo con cotización en Patrimonio";
 select.innerHTML=`<option value="">${placeholder}</option>`+compatible.map(a=>`<option value="${a.id}">${escapeHtml(a.name)}</option>`).join("");
 select.value=!reset&&compatible.some(a=>a.id===previous)?previous:(investmentAssetForCategory(categoryId,compatible)?.id||"");
}
// Pista bajo la casilla de participaciones: la estimación con la última cotización, o el aviso de que no hay cotización.
export function updateUnitsHint(amountEl,assetEl,unitsEl,hintEl){
 const h=el(hintEl);if(!h)return;
 const a=state.assets.find(x=>x.id===el(assetEl).value),amount=parseAmount(el(amountEl).value),typed=parseAmount(el(unitsEl).value);
 if(typed>0){h.textContent="Se guardan las participaciones indicadas.";return}
 const est=estimateUnits(amount,a);
 h.textContent=!a?"":est==null?(Number(a.unitPrice)>0?"Escribe el importe para ver la estimación.":"El activo aún no tiene cotización: indica las participaciones.")
  :`Vacío = se estiman ≈ ${assetDisplayUnits(est)} part. (${euro.format(amount)} ÷ ${euro.format(a.unitPrice)}); se ajustan solas al llegar la cotización del día.`;
}
export function applyInvestmentMovementToAsset(m,sign){
 if(m?.type!=="Inversión"||!m.assetId)return;const a=state.assets.find(x=>x.id===m.assetId);if(!a)return;
 a.invested=Math.max(0,Number(a.invested||0)+sign*Number(m.amount||0));
 if(!assetMarketConfig(a)){a.value=Number(a.value||0)+sign*Number(m.amount||0);return} // cuenta de ahorro: el dinero entra tal cual
 a.units=Math.max(0,Number(a.units||0)+sign*Number(m.units||0));
 if(Number(a.unitPrice)>0&&Number.isFinite(Number(a.units)))a.value=Number(a.units)*Number(a.unitPrice);
}
// Cuenta por defecto al dar de alta un movimiento: la marcada en Patrimonio («Usar por defecto») o, si no hay, la cuenta corriente original.
export function defaultAccount(){const id=state.meta?.defaultAccountId;return (id&&movementAccounts().find(a=>a.id===id))||legacyCurrentAccount()}
function movementAccount(m){const id=movementAccountId(m);return id?state.assets.find(a=>a.id===id)||null:null}
export function accountLabel(m){if(m.accountId===NO_ACCOUNT)return "Fuera del patrimonio";const a=movementAccount(m);return a?a.name:(m.accountId?"(cuenta borrada)":"")}
// Saldo de una cuenta que no es corriente (ahorro, efectivo, otro): se mueve al guardar, editar o borrar el movimiento.
// Ingreso: suma al saldo sin tocar lo aportado (intereses). Gasto o Inversión: resta del saldo y de lo aportado.
// La cuenta corriente no se toca aquí porque su saldo se calcula a partir de los movimientos (ver más abajo).
export function applyMovementToAccount(m,sign){
 const id=movementAccountId(m);if(!id)return;const a=state.assets.find(x=>x.id===id);
 if(!a||isCurrentAccount(a)||isDebt(a)||assetMarketConfig(a)||a.id===m.assetId)return;
 const delta=sign*movementNet(m);
 a.value=Number(a.value||0)+delta; /* puede quedar en negativo */
 if(m.type!=="Ingreso")a.invested=Math.max(0,Number(a.invested||0)+delta);
 a.updatedAt=todayISO();
}
export function applyMovementEffects(m,sign){applyInvestmentMovementToAsset(m,sign);applyMovementToAccount(m,sign)}
export function accountAffectsPortfolio(accountId){const a=accountId&&accountId!==NO_ACCOUNT?state.assets.find(x=>x.id===accountId):null;return !!a&&!isCurrentAccount(a)}
function accountOptionsHtml(){return `<option value="${NO_ACCOUNT}">Ninguna (fuera del patrimonio)</option>`+movementAccounts().map(a=>`<option value="${a.id}">${escapeHtml(a.name)} (${euro.format(a.value||0)})</option>`).join("")}
// Rellena un selector de cuenta. selected: id a marcar; undefined = conservar la selección actual (o la cuenta por defecto si no hay).
export function renderAccountSelect(selId,wrapId,selected){
 const sel=el(selId),wrap=el(wrapId),accs=movementAccounts();
 wrap.hidden=!accs.length;if(!accs.length){sel.innerHTML="";return}
 const want=selected!==undefined?selected:sel.value;sel.innerHTML=accountOptionsHtml();
 const fallback=defaultAccount()?.id||NO_ACCOUNT;
 sel.value=want&&[...sel.options].some(o=>o.value===want)?want:fallback;
}
export function resetAccountSelect(selId){const sel=el(selId);if(sel.options.length)sel.value=defaultAccount()?.id||NO_ACCOUNT}
export function updateQuickAccountHint(){
 const h=el("qsAccountHint"),sel=el("qsAccount");if(el("qsAccountWrap").hidden)return
 const a=state.assets.find(x=>x.id===sel.value),type=quickMovementType();
 h.textContent=!a?"El movimiento no toca ningún saldo del patrimonio.":isCurrentAccount(a)?`${a.name}: el saldo calculado se mueve solo con este movimiento.`:type==="Ingreso"?`${a.name}: el importe se suma al saldo (no cuenta como aportado).`:`${a.name}: el importe se resta del saldo y de lo aportado.`;
}
export function setAccountReference(a,balance,date){a.refBalance=Number(balance)||0;a.refDate=date||todayISO();a.refDayNet=netOnDate(a.refDate,a.id);a.updatedAt=a.refDate;a.priceSource="Saldo real";refreshDerivedAssets()}
// Al editar un movimiento, la cuenta corriente solo debe moverse por la diferencia (importe nuevo - importe anterior).
// Como su saldo se deriva de los movimientos desde refDate, cambiar la fecha a un lado u otro de la referencia (o del día
// de refDayNet) lo contaría entero otra vez o lo descontaría; se compensa ajustando refBalance.
function currentAccountOfMovement(m){const id=movementAccountId(m),a=id?state.assets.find(x=>x.id===id):null;return a&&isCurrentAccount(a)?a:null}
export function currentAccountSnapshot(movs){const snap=new Map();movs.forEach(m=>{const a=currentAccountOfMovement(m);if(a&&!snap.has(a.id))snap.set(a.id,currentAccountValue(a))});return snap}
export function keepCurrentAccountsByDifference(snap,prev,next){
 const oldId=currentAccountOfMovement(prev)?.id,newId=currentAccountOfMovement(next)?.id;
 snap.forEach((before,id)=>{
   const a=state.assets.find(x=>x.id===id);if(!a)return;
   const expected=before-(id===oldId?movementNet(prev):0)+(id===newId?movementNet(next):0);
   const fix=Math.round((expected-currentAccountValue(a))*100)/100;
   if(fix)a.refBalance=Math.round((Number(a.refBalance||0)+fix)*100)/100;
   a.value=currentAccountValue(a);a.invested=a.value;
 });
}
export function refreshDerivedAssets(){state.assets.forEach(a=>{if(isCurrentAccount(a)){if(a.refDate==null)setAccountReference(a,a.value,a.createdAt||todayISO());a.value=currentAccountValue(a);a.invested=a.value}})}
// Compra recurrente de un fondo con ISIN: no sabemos las participaciones exactas hasta que MyInvestor ejecuta la orden, así que
// se estiman con la última cotización (importe / precio) y se marcan como estimadas. Cuando prices.json trae el valor
// liquidativo del día de la compra (o del primer día con cotización posterior, si fue festivo), se recalculan con ese precio
// y se dan por definitivas. Siempre se pueden corregir a mano, o ajustar el total con «Ajustar participaciones».
export function linkFundEstimate(m){
 if(m.type!=="Inversión")return null;
 const a=bestAssetForText((getCat(m.categoryId)?.name||"")+" "+String(m.description||""),state.assets.filter(x=>assetMarketConfig(x)));
 if(!a||!(Number(a.unitPrice)>0))return null;
 m.assetId=a.id;m.units=Math.round(Number(m.amount)/Number(a.unitPrice)*1e6)/1e6;m.unitsEstimated=true;
 return a;
}
// Histórico de cotizaciones del último prices.json ({fecha: precio} por id de activo). Solo en memoria: no se guarda en Firestore.
export let priceHistories={};
// Precio con el que se ejecutó una compra: el de su fecha o el primero posterior. undefined = el histórico no llega a esa
// fecha (se usa la última cotización, como antes de haber histórico); null = aún no hay cotización de ese día.
function navForPurchase(history,date){
 const dates=Object.keys(history||{}).sort();if(!dates.length||dates[0]>date)return undefined;
 const d=dates.find(x=>x>=date);return d?{date:d,price:Number(history[d])}:null;
}
export function finalizeEstimatedUnits(){
 let changed=0;
 state.movements.forEach(m=>{
   if(!m.unitsEstimated||!m.assetId)return;const a=state.assets.find(x=>x.id===m.assetId);if(!a||!(Number(a.unitPrice)>0))return;
   const nav=navForPurchase(priceHistories[a.id],m.date),price=nav?.price>0?nav.price:Number(a.unitPrice);
   const units=Math.round(Number(m.amount)/price*1e6)/1e6;
   if(units!==m.units){applyInvestmentMovementToAsset(m,-1);m.units=units;applyInvestmentMovementToAsset(m,1);changed++}
   if(nav?nav.price>0:nav===undefined&&a.updatedAt&&a.updatedAt>=m.date){delete m.unitsEstimated;changed++}
 });
 return changed;
}
// Un movimiento de Inversión cuya categoría coincide con una cuenta de ahorro (RenaultBank, Trade Republic…) queda enlazado a ella.
export function linkSavingsAccount(m){
 if(m.type!=="Inversión"||m.units>0)return null;
 const a=bestAssetForText((getCat(m.categoryId)?.name||"")+" "+String(m.description||""),savingsAccounts());
 if(a)m.assetId=a.id;else delete m.assetId;
 return a;
}
