// Gastos compartidos: carga y guardado de los grupos y su reflejo en los movimientos propios.
// Cada grupo es un documento users/{uid}/splits/{id}, aparte del documento principal: una versión antigua de la app
// (un dispositivo sin conexión con la caché vieja) no conoce estos datos y no puede borrarlos al guardar.
// El grupo manda: los movimientos enlazados (m.split) se crean, corrigen y borran aquí, nunca desde Movimientos.
import { state } from "../app-state.js";
import { groupMovementSpecs, splitMovementId } from "../core/split.js";
import { cleanForFirestore, sameSyncValue } from "../core/sync.js";
import { collection, deleteDoc, doc, onSnapshot, setDoc } from "../firebase.js";
import { toast } from "../ui/dom.js";
import { markDataUpdate, nowISO } from "./meta.js";
import { saveState, userDocRef } from "./persistence.js";
import { applyMovementEffects, currentAccountSnapshot, keepCurrentAccountsByDifference } from "./portfolio.js";

export let splitGroups=[];
// loading: aún sin respuesta · ready · denied: falta publicar la regla de Firestore · error
export let splitsStatus="loading";
let unsubscribe=null,colRef=null,onChange=()=>{};
const byNewest=(a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||""))||String(a.id).localeCompare(String(b.id));
export function onSplitsChange(fn){onChange=fn}
export function subscribeSplits(){
 stopSplits();
 if(!userDocRef)return;
 const col=colRef=collection(userDocRef,"splits");
 unsubscribe=onSnapshot(col,snap=>{
   if(colRef!==col)return;
   const list=[];snap.forEach(d=>list.push({...d.data(),id:d.id}));
   splitGroups=list.sort(byNewest);splitsStatus="ready";onChange();
 },err=>{
   if(colRef!==col)return;
   splitsStatus=err.code==="permission-denied"?"denied":"error";
   if(splitsStatus==="denied")console.warn("Las reglas de Firestore no permiten users/{uid}/splits: publica firestore.rules en la consola de Firebase.");
   onChange();
 });
}
export function stopSplits(){if(unsubscribe)unsubscribe();unsubscribe=null;colRef=null;splitGroups=[];splitsStatus="loading"}
const saveFailed=err=>{console.warn("Gastos compartidos: guardado fallido",err);toast("No se ha podido guardar el grupo")};
export function saveGroup(group){
 if(!colRef)return null;
 const data=cleanForFirestore({...group,updatedAt:nowISO()});
 splitGroups=[data,...splitGroups.filter(g=>g.id!==data.id)].sort(byNewest);
 setDoc(doc(colRef,data.id),data).catch(saveFailed);
 return data;
}
export function deleteGroup(id){
 if(!colRef)return;
 splitGroups=splitGroups.filter(g=>g.id!==id);
 deleteDoc(doc(colRef,id)).catch(saveFailed);
}
// Copia de seguridad: sustituye todos los grupos por los del fichero importado (o los borra todos con una lista vacía).
export function replaceAllGroups(groups){
 if(!colRef)return;
 const keep=new Set(groups.map(g=>g.id));
 for(const g of [...splitGroups])if(!keep.has(g.id))deleteGroup(g.id);
 for(const g of groups)if(g?.id&&Array.isArray(g.people))saveGroup(g);
 onChange();
}

// ---------- Reflejo en Movimientos ----------
function incomeCategoryId(){
 const cats=state.categories.filter(c=>c.type==="Ingreso");
 return (cats.find(c=>/bizum/i.test(c.name))||cats.find(c=>/otros/i.test(c.name))||cats[0])?.id||"";
}
function replaceMovement(prev,next){
 const i=state.movements.indexOf(prev);
 if(prev.amount===next.amount&&prev.type===next.type&&prev.accountId===next.accountId&&prev.date===next.date){state.movements[i]=next;return}
 const snap=currentAccountSnapshot([prev,next]);
 applyMovementEffects(prev,-1);state.movements[i]=next;applyMovementEffects(next,1);
 keepCurrentAccountsByDifference(snap,prev,next);
}
// Deja los movimientos enlazados a un grupo tal como el grupo dice (group=null: el grupo se ha borrado).
// Devuelve cuántos movimientos ha creado, cambiado o quitado. No repinta: lo hace quien llama.
export function syncGroupMovements(groupId,group){
 const specs=group?groupMovementSpecs(group):[],wanted=new Map();
 for(const s of specs){
   const adopted=!!s.movementId&&state.movements.some(m=>m.id===s.movementId&&(!m.split||m.split.groupId===groupId));
   wanted.set(adopted?s.movementId:splitMovementId(s.ref),{...s,adopted});
 }
 let changed=0;
 for(const m of state.movements.filter(x=>x.split?.groupId===groupId)){
   if(wanted.has(m.id))continue;
   if(m.split.adopted){const i=state.movements.indexOf(m),next={...m};delete next.split;delete next.ownAmount;state.movements[i]=next} // ya existía: se suelta, no se borra
   else{applyMovementEffects(m,-1);state.movements=state.movements.filter(x=>x!==m)}
   changed++;
 }
 const expenseCategory=state.categories.some(c=>c.id===group?.link?.categoryId)?group.link.categoryId:"";
 for(const [id,s] of wanted){
   const prev=state.movements.find(m=>m.id===id);
   const split={groupId,ref:s.ref,kind:s.kind};
   let next;
   if(s.adopted){
     // Movimiento que ya estaba apuntado: conserva fecha, cuenta, concepto y categoría; solo sigue el importe del grupo.
     next={...prev,amount:s.amount,split:{...split,adopted:true}};
   }else{
     next={...(prev||{id,createdAt:nowISO()}),date:s.date,type:s.type,description:s.description,amount:s.amount,categoryId:s.type==="Ingreso"?(prev?.type==="Ingreso"&&prev.categoryId||incomeCategoryId()):expenseCategory,split};
     if(s.accountId)next.accountId=s.accountId;else delete next.accountId;
   }
   if(s.ownAmount!==next.amount)next.ownAmount=s.ownAmount;else delete next.ownAmount;
   if(!prev){state.movements.push(next);applyMovementEffects(next,1);changed++}
   else if(!sameSyncValue(prev,next)){replaceMovement(prev,next);changed++}
 }
 if(changed){markDataUpdate("movement+portfolio");saveState()}
 return changed;
}
// Gastos sin enlazar que podrían ser el mismo gasto ya apuntado (o importado de Apple Pay): mismo tipo e importe, ±10 días.
export function linkCandidates(type,amount,date){
 const t=Date.parse(date+"T00:00:00Z");
 return state.movements.filter(m=>m.type===type&&!m.split&&!m.assetId&&Math.abs(Number(m.amount)-amount)<0.005&&Math.abs(Date.parse(m.date+"T00:00:00Z")-t)<=10*864e5)
  .sort((a,b)=>Math.abs(Date.parse(a.date+"T00:00:00Z")-t)-Math.abs(Date.parse(b.date+"T00:00:00Z")-t)).slice(0,8);
}
