// @ts-check
// Movimientos recurrentes: fin, pagos pendientes, equivalente mensual y próximos vencimientos.
import { assetMarketConfig, savingsAccounts } from "./accounts.js";
import { addDaysISO, freqLabel, nextDate, todayISO } from "./dates.js";
import { euro } from "./format.js";
import { supportsMaturity } from "./interest.js";
import { getCat } from "./state.js";
import { appState } from "./store.js";
import { bestAssetForText } from "./text.js";

// endDate: fecha del último pago (incluida). Cuando la próxima fecha la supera, el recurrente ha terminado y no genera más.
export function recurringEnded(r){return !!(r?.endDate&&r.nextDate&&r.nextDate>r.endDate)}
export function recurringRemaining(r){
 if(!r?.endDate||recurringEnded(r))return 0;let n=0,d=r.nextDate;
 while(d&&d<=r.endDate&&n<600){n++;d=nextDate(d,r.frequency,r.day)}return n;
}
export function monthlyEquivalent(r){const a=Number(r.amount)||0;return r.frequency==="weekly"?a*52/12:r.frequency==="yearly"?a/12:a}
export function upcomingEvents(limitDays=365){
 const today=todayISO(),limit=addDaysISO(today,limitDays),out=[];
 for(const a of appState().assets)if(a.maturityDate&&supportsMaturity(a)&&a.maturityDate<=limit&&a.maturityDate>=addDaysISO(today,-30))
   out.push({date:a.maturityDate,kind:"maturity",title:`Vence ${a.name}`,sub:`${euro.format(a.value||0)} · ${a.type}`,assetId:a.id});
 for(const r of appState().recurring)if(r.active!==false&&r.endDate&&!recurringEnded(r)&&r.endDate<=limit&&r.endDate>=addDaysISO(today,-30))
   out.push({date:r.endDate,kind:"end",title:`Último pago: ${r.description}`,sub:`${euro.format(r.amount)} · ${freqLabel(r.frequency).toLowerCase()}`,recurringId:r.id});
 return out.sort((a,b)=>a.date.localeCompare(b.date));
}
export function recurringAsset(r){
 if(r?.type!=="Inversión")return null;
 const txt=(getCat(r.categoryId)?.name||"")+" "+String(r.description||"");
 return bestAssetForText(txt,savingsAccounts())||bestAssetForText(txt,appState().assets.filter(x=>assetMarketConfig(x)));
}
