// @ts-check
// Cuadre con el extracto del banco: lectura de la hoja y emparejamiento con los movimientos de la app.
import { legacyCurrentAccount, movementAccountId, movementNet } from "./accounts.js";
import { addDaysISO } from "./dates.js";
import { appState } from "./store.js";
import { normText } from "./text.js";

// ---------- Cuadre con el banco ----------
// Umbral (€) a partir del cual una diferencia o un movimiento del banco se considera importante. Por defecto, 50 €.
export function reconcileThreshold(){const v=Number(appState().meta?.reconcileThreshold);return Number.isFinite(v)&&v>=0?v:50}
export const rc={rows:null,file:"",balance:null,balanceDate:null};
export function parseBankDate(v){
 if(v instanceof Date&&!isNaN(v.getTime()))return v.toISOString().slice(0,10);
 if(typeof v==="number"&&v>20000&&v<80000){const d=new Date(Date.UTC(1899,11,30)+v*864e5);return d.toISOString().slice(0,10)}
 const m=/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/.exec(String(v||"").trim());
 if(m){const y=m[3].length===2?"20"+m[3]:m[3];return `${y}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`}
 const iso=/^(\d{4})-(\d{2})-(\d{2})/.exec(String(v||""));return iso?iso[0]:null;
}
export function parseBankAmount(v){
 if(typeof v==="number")return v;
 let t=String(v||"").replace(/[€\sEUR]/g,"");if(!t)return null;
 if(/,\d{1,2}$/.test(t))t=t.replace(/\./g,"").replace(",",".");else t=t.replace(/,/g,"");
 const n=Number(t);return Number.isFinite(n)?n:null;
}
// Busca la fila de cabecera (concepto + importe) y lee las columnas: fecha valor (o la de operación), concepto, importe y saldo.
export function parseBankSheet(rows){
 const norm=x=>normText(String(x??"")).trim();
 const h=rows.findIndex(r=>r.some(c=>/concepto|descripcion|movimiento/.test(norm(c)))&&r.some(c=>/importe|cantidad/.test(norm(c))));
 if(h<0)throw new Error("No encuentro las columnas de concepto e importe en el archivo.");
 const head=rows[h].map(norm),col=re=>head.findIndex(c=>re.test(c));
 const cDate=[col(/fecha valor/),col(/fecha operacion/),col(/^fecha/)].find(i=>i>=0),cConcept=col(/concepto|descripcion|movimiento/),cAmount=col(/importe|cantidad/),cBalance=col(/saldo/);
 if(cDate===undefined||cDate<0||cAmount<0)throw new Error("No encuentro las columnas de fecha e importe en el archivo.");
 const out=[];
 for(const r of rows.slice(h+1)){
   const date=parseBankDate(r[cDate]),amount=parseBankAmount(r[cAmount]);
   if(!date||amount===null||!amount)continue;
   out.push({date,amount:Math.round(amount*100)/100,concept:String(r[cConcept]??"").replace(/\s+/g," ").trim(),balance:cBalance>=0?parseBankAmount(r[cBalance]):null});
 }
 if(!out.length)throw new Error("El archivo no tiene movimientos que pueda leer.");
 return out;
}
export function reconcileMatch(acc,rows){
 const legacy=legacyCurrentAccount()?.id||"",from=addDaysISO(rows.reduce((m,x)=>x.date<m?x.date:m,rows[0].date),-7),to=addDaysISO(rc.balanceDate,12);
 const app=appState().movements.filter(m=>m.date>=from&&m.date<=to&&movementAccountId(m,legacy)===acc.id);
 const days=(a,b)=>Math.abs((Date.parse(a)-Date.parse(b))/864e5);
 const pairs=[];
 rows.forEach((b,i)=>app.forEach((m,j)=>{const net=Math.round(movementNet(m)*100)/100;if(Math.abs(net-b.amount)<0.005&&days(m.date,b.date)<=7)pairs.push([days(m.date,b.date),i,j])}));
 pairs.sort((a,b)=>a[0]-b[0]);
 const ub=new Set(),ua=new Set();
 for(const [,i,j] of pairs){if(ub.has(i)||ua.has(j))continue;ub.add(i);ua.add(j)}
 const net=m=>Math.round(movementNet(m)*100)/100,similar=[];
 // 2.º: una transferencia al bróker repartida en varias aportaciones (Inversión), que el fondo ejecuta hasta 12 días después.
 rows.forEach((b,i)=>{
   if(ub.has(i)||b.amount>=0)return;
   const lo=addDaysISO(b.date,-2),hi=addDaysISO(b.date,12),tol=Math.max(0.005,Math.abs(b.amount)*0.01);
   const cand=app.map((m,j)=>({m,j})).filter(({m,j})=>!ua.has(j)&&m.type==="Inversión"&&m.date>=lo&&m.date<=hi&&net(m)<0).slice(0,12);
   const find=(start,left,pick)=>{if(Math.abs(left)<=tol&&pick.length>1)return pick;if(pick.length>=5)return null;
     for(let k=start;k<cand.length;k++){const r=find(k+1,Math.round((left-net(cand[k].m))*100)/100,[...pick,cand[k]]);if(r)return r}return null};
   const combo=find(0,b.amount,[]);
   if(combo){ub.add(i);combo.forEach(c=>ua.add(c.j));similar.push({bank:b,app:combo.map(c=>c.m),kind:"split"})}
 });
 // 3.º: mismo sentido y fecha cercana con un importe parecido (la nómina real frente a la del recurrente, un recibo que sube unos céntimos…).
 rows.forEach((b,i)=>{
   if(ub.has(i))return;
   let best=/** @type {{j:number,m:any,diff:number}|null} */(null);
   app.forEach((m,j)=>{if(ua.has(j)||m.type==="Inversión"||Math.sign(net(m))!==Math.sign(b.amount)||days(m.date,b.date)>7)return;
     const diff=Math.abs(net(m)-b.amount);if(diff<=Math.max(1,Math.abs(b.amount)*0.1)&&(!best||diff<best.diff))best={j,m,diff}});
   if(best){ub.add(i);ua.add(best.j);similar.push({bank:b,app:[best.m],kind:"close"})}
 });
 const first=rows.reduce((m,x)=>x.date<m?x.date:m,rows[0].date);
 return{bankOnly:rows.filter((_,i)=>!ub.has(i)),appOnly:app.filter((m,j)=>!ua.has(j)&&m.date>=first&&m.date<=rc.balanceDate),matched:ub.size-similar.length,similar};
}
