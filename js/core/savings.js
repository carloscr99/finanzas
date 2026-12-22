// @ts-check
// Tasa de ahorro por meses y años, y reparto del crecimiento del patrimonio entre ahorro propio y mercado.
import { statAmount } from "./accounts.js";

/**
 * Parte de los ingresos que no se gasta. Las inversiones cuentan como ahorro, no como gasto.
 * @param {number} income @param {number} expense @returns {number|null} null si no hay ingresos
 */
export function savingsRate(income,expense){return income>0?(income-expense)/income:null}

/** @param {any[]} movements @param {(m:any)=>boolean} keep */
function totals(movements,keep){
 let income=0,expense=0,investment=0;
 for(const m of movements){
   if(!keep(m))continue;
   const v=statAmount(m);
   if(m.type==="Ingreso")income+=v;else if(m.type==="Gasto")expense+=v;else if(m.type==="Inversión")investment+=v;
 }
 return{income,expense,investment,saved:income-expense,rate:savingsRate(income,expense)};
}

/**
 * Los últimos `count` meses hasta `endYm` (AAAA-MM) incluido, del más antiguo al más reciente.
 * @param {any[]} movements @param {string} endYm @param {number} [count]
 */
export function monthlySavings(movements,endYm,count=12){
 const [y,m]=endYm.split("-").map(Number),out=[];
 for(let i=count-1;i>=0;i--){
   const d=new Date(Date.UTC(y,m-1-i,1)),ym=`${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,"0")}`;
   out.push({ym,...totals(movements,x=>String(x.date||"").slice(0,7)===ym)});
 }
 return out;
}

/** Totales y tasa de ahorro entre dos meses (AAAA-MM), ambos incluidos. @param {any[]} movements @param {string} fromYm @param {string} toYm */
export function savingsBetween(movements,fromYm,toYm){
 return totals(movements,x=>{const ym=String(x.date||"").slice(0,7);return ym>=fromYm&&ym<=toYm});
}

/**
 * Cuánto ha crecido el patrimonio desde `fromDate` y qué parte se debe al mercado (lo que ganan o pierden los fondos sin
 * contar lo aportado) y qué parte al ahorro propio (el resto: lo que se mete, más los intereses de las cuentas).
 * Usa el histórico diario {date,value,invested,funds}. El punto de partida es el guardado más cercano a `fromDate`; si queda a más
 * de una semana (el histórico empieza después o tiene huecos), `partial` lo indica.
 * @param {{date:string,value:number,invested:number,funds:number}[]} history @param {string} fromDate
 */
export function growthBreakdown(history,fromDate){
 const h=(history||[]).filter(p=>p&&p.date).slice().sort((a,b)=>a.date.localeCompare(b.date));
 if(h.length<2)return null;
 const end=h[h.length-1];
 // Vale el último punto anterior si está a una semana como mucho; si no, el primero posterior (y se avisa si queda lejos).
 const day=iso=>Date.parse(iso+"T00:00:00Z")/864e5,target=day(fromDate);
 let before=null,after=null;
 for(const p of h){if(p.date<=fromDate)before=p;else{after=p;break}}
 const start=before&&(target-day(before.date)<=7||!after)?before:after||before;
 const partial=!Number.isFinite(target)||Math.abs(day(start.date)-target)>7;
 if(start.date>=end.date)return null;
 const gain=p=>(Number(p.funds)||0)-(Number(p.invested)||0);
 const total=(Number(end.value)||0)-(Number(start.value)||0),market=gain(end)-gain(start);
 return{from:start.date,to:end.date,partial,total,market,saving:total-market};
}
