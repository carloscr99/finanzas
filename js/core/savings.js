// @ts-check
// Tasa de ahorro por meses y por tramos de meses.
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
 * Qué hizo distinto un mes: sus totales frente a la media de `baselineYms` (otros meses, sin él) y las categorías que
 * más se desvían de su propia media, cada una con su movimiento más grande del mes.
 * @param {any[]} movements @param {string} ym @param {string[]} baselineYms
 */
export function explainMonth(movements,ym,baselineYms){
 const base=baselineYms.filter(m=>m!==ym),n=base.length;
 const month=totals(movements,x=>String(x.date||"").slice(0,7)===ym);
 const baseSet=new Set(base),all=totals(movements,x=>baseSet.has(String(x.date||"").slice(0,7)));
 const avgIncome=n?all.income/n:0,avgExpense=n?all.expense/n:0;
 /** @param {string} type */
 const byCategory=type=>{
   /** @type {Map<string,{amount:number,base:number,top:any}>} */
   const map=new Map();
   for(const m of movements){
     if(m.type!==type)continue;
     const key=String(m.date||"").slice(0,7),mine=key===ym;
     if(!mine&&!baseSet.has(key))continue;
     const v=statAmount(m);if(!v)continue;
     const id=m.categoryId||"",row=map.get(id)||{amount:0,base:0,top:null};
     if(mine){row.amount+=v;if(!row.top||v>statAmount(row.top))row.top=m}else row.base+=v;
     map.set(id,row);
   }
   return [...map].map(([categoryId,r])=>({categoryId,amount:r.amount,avg:n?r.base/n:0,diff:r.amount-(n?r.base/n:0),
     top:r.top?{description:String(r.top.description||""),amount:statAmount(r.top)}:null}));
 };
 // Solo cuentan las desviaciones en el mismo sentido que el total y con peso: al menos 20 € y un 15 % de la diferencia.
 /** @param {ReturnType<typeof byCategory>} rows @param {number} totalDiff */
 const notable=(rows,totalDiff)=>{
   const sign=totalDiff<0?-1:1,min=Math.max(20,Math.abs(totalDiff)*0.15);
   return rows.filter(r=>r.diff*sign>=min).sort((a,b)=>(b.diff-a.diff)*sign).slice(0,3);
 };
 const expenseDiff=month.expense-avgExpense,incomeDiff=month.income-avgIncome;
 return{ym,...month,months:n,avgIncome,avgExpense,expenseDiff,incomeDiff,
  expenseCategories:n?notable(byCategory("Gasto"),expenseDiff):[],incomeCategories:n?notable(byCategory("Ingreso"),incomeDiff):[]};
}
