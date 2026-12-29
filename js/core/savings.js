// @ts-check
// Tasa de ahorro por meses y por tramos de meses.
import { statAmount } from "./accounts.js";
import { addMonthsISO, monthStartISO } from "./dates.js";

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

/** @param {number} amount */
const roundMoney=amount=>Math.round(amount*100)/100;

/** @param {any[]} movements @param {string} type */
function categoryTotals(movements,type){
 /** @type {Map<string,number>} */
 const byCategory=new Map();
 for(const m of movements){
   if(m.type!==type)continue;
   const id=m.categoryId||"";
   byCategory.set(id,(byCategory.get(id)||0)+statAmount(m));
 }
 return byCategory;
}

/** @param {any[]} current @param {any[]} previous @param {Map<string,string>} categoryTypes */
function compareSavings(current,previous,categoryTypes){
 const now=totals(current,()=>true),before=totals(previous,()=>true);
 const difference=roundMoney(now.saved-before.saved);
 if(!difference)return{difference,driver:null};
 const incomeChange=roundMoney(now.income-before.income),expenseChange=roundMoney(now.expense-before.expense);
 const type=Math.abs(incomeChange)>Math.abs(expenseChange)?"Ingreso":"Gasto";
 const change=type==="Ingreso"?incomeChange:expenseChange;
 const currentGroups=categoryTotals(current,type),previousGroups=categoryTotals(previous,type);
 let categoryId="",categoryChange=0;
 for(const id of new Set([...currentGroups.keys(),...previousGroups.keys()])){
   const diff=roundMoney((currentGroups.get(id)||0)-(previousGroups.get(id)||0));
   if(Math.sign(diff)===Math.sign(change)&&Math.abs(diff)>Math.abs(categoryChange)){
     categoryId=id;categoryChange=diff;
   }
 }
 return{difference,driver:categoryTypes.get(categoryId)===type?{type,categoryId,change:categoryChange}:{type,categoryId:"",change}};
}

/**
 * Compara ingresos menos gastos entre meses completos o hasta el mismo día de ambos meses.
 * Compara el gasto variable del mes elegido con los tres anteriores, usando los mismos días si está en curso.
 * @param {any[]} movements @param {any[]} categories @param {string} month Primer día del mes elegido (AAAA-MM-01).
 * @param {string} today Fecha actual (AAAA-MM-DD).
 */
export function financialHealth(movements,categories,month,today){
 if(month>today)return{comparison:null,opportunity:null,opportunityStatus:"future"};
 const currentMonth=month===monthStartISO(today);
 const priorMonths=[-1,-2,-3].map(offset=>addMonthsISO(month,offset)),previousMonth=priorMonths[0];
 const endOfMonth=/** @param {string} from */ from=>addMonthsISO(from,0,31);
 const sharedDay=Math.min(Number(today.slice(-2)),Number(endOfMonth(previousMonth).slice(-2)));
 const rangeFor=/** @param {string} from */ from=>({from,to:currentMonth?addMonthsISO(from,0,sharedDay):endOfMonth(from)});
 const currentRange=rangeFor(month),previousRange=rangeFor(previousMonth);
 const oldest=priorMonths[2];
 const cashflow=movements.filter(m=>m.date>=oldest&&m.date<=currentRange.to&&!m.transfer&&(m.type==="Ingreso"||m.type==="Gasto")&&statAmount(m)!==0);
 /** @param {{from:string,to:string}} range */
 const inRange=({from,to})=>cashflow.filter(m=>m.date>=from&&m.date<=to);
 const current=inRange(currentRange),previous=inRange(previousRange);
 const categoryTypes=new Map(categories.map(c=>[c.id,c.type]));
 const comparison=current.length&&previous.length
   ?{...compareSavings(current,previous,categoryTypes),currentRange,previousRange,partial:currentMonth}
   :null;

 const opportunityDay=currentMonth?Math.min(sharedDay,...priorMonths.map(from=>Number(endOfMonth(from).slice(-2)))):31;
 const opportunityRangeFor=/** @param {string} from */ from=>({from,to:addMonthsISO(from,0,opportunityDay)});
 const opportunityRange=opportunityRangeFor(month);
 /** @param {{from:string,to:string}} range */
 const variableExpenses=range=>categoryTotals(inRange(range).filter(m=>!m.recurringId),"Gasto");
 const historyRanges=priorMonths.map(opportunityRangeFor);
 const history=historyRanges.map(variableExpenses);
 // Comprobamos si hay historial del mes completo aunque el gasto se compare solo hasta el día común.
 const hasRecordedHistory=priorMonths.every(from=>{
   const to=endOfMonth(from);
   return movements.some(m=>m.date>=from&&m.date<=to);
 });
 /** @type {{categoryId:string,excess:number,annual:number|null,from:string,to:string,spent:number,average:number,history:{from:string,to:string,spent:number}[]}|null} */
 let opportunity=null;
 let hasExpenses=false,hasComparableHistory=false;
 for(const [categoryId,amount] of variableExpenses(opportunityRange)){
   if(categoryTypes.get(categoryId)!=="Gasto"||amount<=0)continue;
   hasExpenses=true;
   if(!hasRecordedHistory)continue;
   const past=history.map(totals=>totals.get(categoryId)||0);
   if(past.some(total=>total<0)||past.filter(total=>total>0).length<2)continue;
   hasComparableHistory=true;
   const average=past.reduce((sum,total)=>sum+total,0)/past.length;
   const excess=roundMoney(amount-average);
   if(excess<10||(opportunity&&excess<=opportunity.excess))continue;
   opportunity={
     categoryId,excess,annual:currentMonth?null:roundMoney(excess*12),...opportunityRange,
     spent:amount,average,history:historyRanges.map((range,index)=>({...range,spent:past[index]})),
   };
 }
 const opportunityStatus=opportunity?"available":hasComparableHistory?"below-threshold":hasExpenses?"insufficient-history":"no-expenses";
 return{comparison,opportunity,opportunityStatus};
}
