// @ts-check
// Fechas ISO (AAAA-MM-DD) en hora de Madrid y cálculo de periodicidades.
// Las pruebas fijan la fecha de «hoy» para que los resultados no dependan del día en que se ejecutan.
let fixedToday=null;
/** @param {string|null} iso */
export function setTodayForTests(iso){fixedToday=iso}
export function todayISO(){
 if(fixedToday)return fixedToday;
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Madrid",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
 const get=t=>parts.find(p=>p.type===t)?.value;
 return `${get("year")}-${get("month")}-${get("day")}`;
}
export function dateToMs(iso){const t=Date.parse(String(iso||"")+"T00:00:00");return Number.isFinite(t)?t:NaN}
export function monthKey(iso){return iso.slice(0,7)}
// Todo el cálculo de fechas va en UTC: antes se creaba la fecha a las 00:00 hora local y se pasaba a texto con
// toISOString() (UTC), que en España da el día anterior, y cada recurrente mensual retrocedía un día al mes (1 → 30 → 29…).
// `day` es el día del mes elegido (1–31): si un mes no lo tiene se usa su último día, y al mes siguiente se vuelve a él.
export function daysInMonthUTC(y,m){return new Date(Date.UTC(y,m+1,0)).getUTCDate()}
export function addMonthsISO(iso,n,day){
 const [y,m,d]=iso.split("-").map(Number),t=new Date(Date.UTC(y,m-1+n,1)),ty=t.getUTCFullYear(),tm=t.getUTCMonth();
 const dd=Math.min(day||d,daysInMonthUTC(ty,tm));
 return `${ty}-${String(tm+1).padStart(2,"0")}-${String(dd).padStart(2,"0")}`;
}
export function addDaysISO(iso,n){const d=new Date(iso+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)}
export function nextDate(iso,f,day){return f==="weekly"?addDaysISO(iso,7):f==="yearly"?addMonthsISO(iso,12,day):addMonthsISO(iso,1,day)}
export function freqLabel(f){return f==="weekly"?"Semanal":f==="yearly"?"Anual":"Mensual"}
export function monthStartISO(iso){return iso.slice(0,8)+"01"}
export function daysUntil(iso){return Math.round((Date.parse(iso+"T00:00:00Z")-Date.parse(todayISO()+"T00:00:00Z"))/864e5)}
export function inTimeText(iso){
 const days=daysUntil(iso);
 if(days===0)return "hoy";if(days===1)return "mañana";if(days<0)return `hace ${-days===1?"1 día":`${-days} días`}`;
 if(days<45)return `en ${days} días`;
 const months=Math.round(days/30.44);return months<24?`en ${months} meses`:`en ${(months/12).toFixed(1).replace(".",",").replace(",0","")} años`;
}
