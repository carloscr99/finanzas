// @ts-check
// Sincronización con Firestore: reparto en documentos por año y fusión a tres bandas (base, local, servidor).
import { normalizeState } from "./state.js";

export function syncContent(data){
 if(!data)return data;
 const {_sync,_syncRevision,...content}=data;return content;
}
export function sameSyncValue(a,b){
 const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 return JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
}
export function syncConflictError(){return Object.assign(new Error("Concurrent changes"),{code:"sync-conflict"})}
// Tres versiones: lo leído, la edición local y el servidor actual. Nunca unir listas a ciegas:
// una baja local solo borra un registro conocido y las ediciones incompatibles se rechazan.
export function mergeSyncValue(base,local,remote,path=""){
 if(sameSyncValue(local,base))return remote;
 if(sameSyncValue(remote,base)||sameSyncValue(local,remote))return local;
 const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
 if(object(base)&&object(local)&&object(remote)){
   const out={};
   for(const key of new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)])){
     const value=mergeSyncValue(base[key],local[key],remote[key],path+"/"+key);
     if(value!==undefined)out[key]=value;
   }
   return out;
 }
 const key=path==="/meta/netWorthHistory"?"date":"id";
 if([base,local,remote].every(Array.isArray)&&[base,local,remote].every(list=>list.every(x=>x&&typeof x==="object"&&x[key])&&new Set(list.map(x=>x[key])).size===list.length)){
   const maps=[base,local,remote].map(list=>new Map(list.map(x=>[x[key],x]))),out=[];
   for(const id of new Set([...maps[2].keys(),...maps[1].keys(),...maps[0].keys()])){
     // El histórico es una estimación diaria, no un movimiento contable. Prima la versión del servidor.
     const value=path==="/meta/netWorthHistory"&&maps[2].has(id)?maps[2].get(id):mergeSyncValue(...maps.map(m=>m.get(id)),path+"/"+id);
     if(value!==undefined)out.push(value);
   }
   return out;
 }
 if(/^\/meta\/last.*At$/.test(path)&&typeof local==="string"&&typeof remote==="string")return local>remote?local:remote;
 throw syncConflictError();
}
export const SCHEMA_VERSION=2;
export function cleanForFirestore(s){return JSON.parse(JSON.stringify(s))} // elimina undefined, que Firestore no admite
export function movementYear(m){const y=String(m?.date||"").slice(0,4);return /^\d{4}$/.test(y)?y:"otros"}
export function groupMovementsByYear(movs){const g=new Map();for(const m of movs){const y=movementYear(m);if(!g.has(y))g.set(y,[]);g.get(y).push(m)}return g}
// Documento principal tal como se escribe (sin movimientos) y documentos de año, a partir del estado en memoria.
export function splitState(s){
 const main=cleanForFirestore({...s,movements:undefined,schema:SCHEMA_VERSION});
 const years=new Map();for(const [y,list] of groupMovementsByYear(s.movements))years.set(y,cleanForFirestore({movements:list}));
 return{main,years};
}
// Junta el documento principal y los de año en un estado. Si el principal aún trae movimientos (formato antiguo, o escritos
// por una versión anterior de la web), se añaden los que no estén ya en los años; el siguiente guardado deja todo en el formato nuevo.
export function assembleState(mainData,yearDocs){
 const s=normalizeState(mainData);
 const legacy=Array.isArray(mainData?.movements)?mainData.movements:[];
 const movs=[];const seen=new Set();
 for(const [,d] of [...yearDocs.entries()].sort((a,b)=>a[0].localeCompare(b[0])))for(const m of (Array.isArray(d?.movements)?d.movements:[])){if(m?.id&&seen.has(m.id))continue;if(m?.id)seen.add(m.id);movs.push(m)}
 for(const m of legacy){if(m?.id&&seen.has(m.id))continue;if(m?.id)seen.add(m.id);movs.push(m)}
 s.movements=movs;
 return{state:s,needsMigration:legacy.length>0};
}
// Firma del estado independiente del orden de los movimientos (en memoria y en Firestore pueden ir en distinto orden).
export function stateSignature(s){
 const movs=[...(s.movements||[])].sort((a,b)=>(a.date||"").localeCompare(b.date||"")||String(a.id||"").localeCompare(String(b.id||"")));
 return JSON.stringify({...s,movements:movs});
}
