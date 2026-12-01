import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../index.html',import.meta.url),'utf8');
function section(start,end){const from=source.indexOf(start),to=source.indexOf(end,from);assert.ok(from>=0&&to>from,start);return source.slice(from,to)}
const clone=x=>x===undefined?undefined:JSON.parse(JSON.stringify(x));
const empty=()=>({categories:[],movements:[],recurring:[],assets:[],transfers:[],budgets:{},meta:{netWorthHistory:[]}});
const settle=async()=>{for(let i=0;i<60;i++)await Promise.resolve()};
function app(initial=empty(),shared){
 const server=shared||new Map(),timers=new Map(),operations=[],alerts=[],handlers=new Map(),backups=new Map();
 const toast={textContent:'',hidden:true};let timerId=0,id=0;
 if(!shared){const {movements,...main}=clone(initial);server.set('account',{...main,schema:2});for(const m of movements){const y=m.date.slice(0,4);if(!server.has(y))server.set(y,{movements:[]});server.get(y).movements.push(m)}}
 const context=vm.createContext({state:clone(initial),db:{},navigator:{onLine:true},Date,uuid:()=>`uuid-${++id}`,
  window:{addEventListener:(event,fn)=>handlers.set(event,fn)},console:{error(){},warn(){},info(){}},el:()=>toast,uiAlert:msg=>alerts.push(msg),
  normalizeState:s=>Object.fromEntries(Object.entries(empty()).map(([k,v])=>[k,clone(s?.[k]??v)])),updateYearOptions(){},renderAll(){},
  doc:(_, ...parts)=>({id:parts.at(-1)==='u'?'account':parts.at(-1)}),collection:()=>({id:'years'}),URLSearchParams,location:{search:'',pathname:'/'},
  runTransaction:(_,fn)=>new Promise((resolve,reject)=>{
   const op={writes:[],reject};operations.push(op);
   const tx={get:async ref=>{const data=clone(server.get(ref.id));return{exists:()=>data!==undefined,data:()=>data}},set:(ref,data)=>op.writes.push({ref,data:clone(data)}),delete:ref=>op.writes.push({ref,deleted:true})};
   op.retry=()=>{op.writes.length=0;return Promise.resolve(fn(tx)).then(result=>{op.resolve=()=>{for(const w of op.writes){if(w.deleted)server.delete(w.ref.id);else server.set(w.ref.id,clone(w.data))}resolve(result)}},reject)};op.retry();
  }),
  setTimeout(fn,delay){const id=++timerId;timers.set(id,{fn,delay});return id},clearTimeout:id=>timers.delete(id)
 });
 vm.runInContext(section('let currentUser=null','async function startApp(user)')+'\nlet toastTimer=null;\n'+section('function toast(msg,','function parseAmount(')+section('for(const event of ["online","offline"])','window.addEventListener("pagehide"')+`
 currentUser={uid:'u'};userDocRef={id:'account'};yearsColRef={id:'years'};
 recordNetWorthPoint=()=>{};renderSyncStatus=()=>{};
 recoveryEntry=async(uid,change)=>{const entry=backups.get(uid)||{pending:null,confirmed:[]};if(change)change(entry);backups.set(uid,entry);return entry};
 `,Object.assign(context,{backups}));
 const run=code=>vm.runInContext(code,context);
 context.main=clone(server.get('account'));context.years=[...server].filter(([key])=>key!=='account').map(([key,data])=>[key,clone(data)]);
 run('rememberWritten(main,new Map(years));');
 const flush=()=>run('flushRemoteSave()');
 async function save(notify=true){run(`saveState({notify:${notify}})`);flush();await settle()}
 async function ack(index=operations.length-1){assert.equal(typeof operations[index]?.resolve,'function','transacción preparada');operations[index].resolve();await settle()}
 async function start(restore=true,missing=false,cache=false){
  context.initial=missing?{snap:{exists:()=>false},years:null,serverChecked:false}: {snap:{exists:()=>true,data:()=>clone(server.get('account'))},years:{forEach:fn=>[...server].filter(([key])=>key!=='account').forEach(([id,data])=>fn({id,data:()=>clone(data)}))},serverChecked:!cache};
  context.restore=restore;
  run(`loadInitialState=async()=>initial;uiConfirm=async()=>restore;setAuthStatus=()=>{};showAuthScreen=()=>{};ensureInitialPortfolioUpdateReference=()=>{};generateRecurring=()=>{};updateMarketPrices=()=>{};showPage=()=>{};refreshPushUI=()=>{};onSnapshot=()=>()=>{};`);
  run(section('async function startApp(user)','function stopApp()'));
  await run('startApp({uid:"u",email:"test@example.invalid"})');await settle();
 }
 return{run,context,server,operations,timers,alerts,toast,handlers,backups,flush,save,ack,start};
}
let checks=0;
async function test(name,fn){await fn();console.log(`ok ${++checks} - ${name}`)}
function fixture(){return{...empty(),assets:[{id:'cash',value:100,invested:100},{id:'fund',value:500,invested:400}],movements:[{id:'old',date:'2026-11-30',amount:20,type:'Gasto'}]}}
await test('Un activo editado desde datos antiguos conserva traspasos e ingresos del PC',async()=>{
 const base=fixture(),pc=app(base),mobile=app(base,pc.server);
 pc.context.state.transfers.push({id:'transfer',amount:30});pc.context.state.assets[0].value=70;
 pc.context.state.movements.push({id:'income',date:'2026-12-01',amount:50,type:'Ingreso'});
 await pc.save();await pc.ack();
 mobile.context.state.assets[1].invested=450;await mobile.save();await mobile.ack();
 assert.equal(pc.server.get('account').transfers[0].id,'transfer');assert.equal(pc.server.get('account').assets[0].value,70);
 assert.equal(pc.server.get('account').assets[1].invested,450);assert.equal(pc.server.get('2026').movements.length,2);
 assert.equal(mobile.context.state.movements.length,2);assert.equal(mobile.context.state.transfers.length,1);
 // El segundo guardado tampoco puede deshacer lo que acabamos de combinar.
 mobile.context.state.assets[1].invested=460;await mobile.save();await mobile.ack();assert.equal(pc.server.get('account').transfers.length,1);
});
await test('Dos movimientos nuevos en un año que el cliente desconocía se conservan',async()=>{
 const a=app(),b=app(empty(),a.server);a.context.state.movements.push({id:'a',date:'2027-01-01'});await a.save();await a.ack();
 b.context.state.movements.push({id:'b',date:'2027-01-02'});await b.save();await b.ack();
 assert.deepEqual(a.server.get('2027').movements.map(m=>m.id).sort(),['a','b']);
});
await test('Eliminar el último movimiento conocido no borra los nuevos del servidor',async()=>{
 const initial=fixture(),a=app(initial),b=app(initial,a.server);
 a.context.state.movements.push({id:'new',date:'2026-12-01'});await a.save();await a.ack();
 b.context.state.movements=[];await b.save();await b.ack();assert.deepEqual(a.server.get('2026').movements.map(m=>m.id),['new']);
});
await test('Mover un movimiento de año lo elimina del antiguo y lo añade al nuevo',async()=>{
 const a=app(fixture());a.context.state.movements[0].date='2027-01-01';await a.save();await a.ack();
 assert.equal(a.server.has('2026'),false);assert.equal(a.server.get('2027').movements[0].id,'old');
});
await test('Mover simultáneamente el mismo movimiento a dos años distintos produce conflicto',async()=>{
 const initial=fixture(),a=app(initial),b=app(initial,a.server);a.context.state.movements[0].date='2028-01-01';await a.save();await a.ack();
 b.context.state.movements[0].date='2027-01-01';await b.save();assert.equal(b.alerts.length,1);assert.equal(a.server.has('2027'),false);assert.equal(a.server.get('2028').movements[0].id,'old');
});
await test('Dos cambios incompatibles sobre el capital detienen todo el envío',async()=>{
 const initial=fixture(),a=app(initial),b=app(initial,a.server);a.context.state.assets[1].invested=600;await a.save();await a.ack();
 b.context.state.assets[1].invested=700;b.context.state.movements.push({id:'pending',date:'2026-12-01'});await b.save();
 assert.equal(a.server.get('account').assets[1].invested,600);assert.equal(a.server.get('2026').movements.length,1);
 assert.equal(b.toast.textContent,'Error al guardar');assert.match(b.alerts[0],/No se ha sobrescrito/);assert.equal(b.backups.get('u').pending.state.assets[1].invested,700);
 assert.equal(b.operations[0].writes.length,0);assert.equal(b.context.state.assets[1].invested,700);
});
await test('No se recrea un activo eliminado remotamente si se edita desde datos antiguos',async()=>{
 const initial=fixture(),a=app(initial),b=app(initial,a.server);a.context.state.assets.pop();await a.save();await a.ack();
 b.context.state.assets[1].invested=700;await b.save();assert.equal(a.server.get('account').assets.length,1);assert.equal(b.alerts.length,1);
});
await test('Una transacción reintentada usa el servidor nuevo y no una escritura precalculada',async()=>{
 const a=app(fixture());a.context.state.assets[1].invested=450;await a.save();
 a.server.get('account').transfers.push({id:'while-saving'});
 await a.operations[0].retry();await settle();await a.ack();assert.equal(a.server.get('account').transfers[0].id,'while-saving');
});
await test('Los cambios nuevos en otra cuenta no bloquean la edición de un nombre',async()=>{
 const initial=fixture(),a=app(initial),b=app(initial,a.server);a.context.state.assets[0].value=800;await a.save();await a.ack();
 b.context.state.assets[1].name='Nuevo nombre';await b.save();await b.ack();assert.equal(a.server.get('account').assets[0].value,800);assert.equal(a.server.get('account').assets[1].name,'Nuevo nombre');
});
await test('Los envíos se serializan y Guardado espera el último',async()=>{
 const a=app();a.context.state.meta.flag=1;await a.save();a.context.state.meta.flag=2;await a.save();assert.equal(a.operations.length,1);
 await a.ack(0);assert.equal(a.operations.length,2);assert.equal(a.toast.textContent,'Guardando…');await a.ack(1);assert.equal(a.toast.textContent,'Guardado en Firebase');assert.equal(a.server.get('account').meta.flag,2);
});
await test('Los guardados automáticos no muestran avisos al abrir',async()=>{
 const a=app();a.context.state.meta.flag=1;await a.save(false);assert.equal(a.toast.hidden,true);await a.ack();assert.equal(a.toast.hidden,true);
});
await test('No hay Guardado antes de la confirmación ni una copia perdida al cerrar',async()=>{
 const a=app();a.context.state.meta.flag=1;await a.save();a.run('toast("Movimiento guardado")');assert.equal(a.toast.textContent,'Guardando…');assert.equal(a.backups.get('u').pending.state.meta.flag,1);
 await a.ack();assert.equal(a.toast.textContent,'Guardado en Firebase');assert.equal(a.backups.get('u').pending,null);assert.equal(a.backups.get('u').confirmed.length,1);
});
await test('Sin red el borrador permanece y se reintenta al reconectar',async()=>{
 const a=app();a.context.state.meta.flag=1;await a.save();a.context.navigator.onLine=false;a.operations[0].reject({code:'unavailable'});await settle();
 assert.equal(a.toast.textContent,'Pendiente de conexión');assert.equal(a.alerts.length,0);assert.equal(a.backups.get('u').pending.state.meta.flag,1);
 a.context.navigator.onLine=true;a.handlers.get('online')();await settle();await a.ack(1);assert.equal(a.toast.textContent,'Guardado en Firebase');
});
await test('El formato antiguo también combina cambios y espera la confirmación',async()=>{
 const initial=fixture(),a=app(initial);a.server.set('account',clone(initial));a.run('legacyWrites=true;rememberWritten(state,new Map());');
 a.server.get('account').transfers.push({id:'new-transfer'});a.context.state.assets[1].invested=410;await a.save();await a.ack();
 assert.equal(a.server.get('account').transfers.length,1);assert.equal(a.server.get('account').movements.length,1);assert.equal(a.toast.textContent,'Guardado en Firebase');
});
await test('Migración del formato antiguo conserva movimientos y crea documentos por año',async()=>{
 const initial=fixture(),a=app(initial);a.server.clear();a.server.set('account',clone(initial));a.run('rememberWritten(state,new Map());');await a.save(false);await a.ack();
 assert.equal(a.server.get('account').movements,undefined);assert.equal(a.server.get('2026').movements.length,1);
});
await test('Sin cambios reales no hay transacción ni Guardando permanente',async()=>{
 const a=app();await a.save();assert.equal(a.operations.length,0);assert.equal(a.toast.textContent,'Sin cambios pendientes');assert.equal(a.backups.get('u').pending,null);
});
await test('Snapshots incompletos o de caché no reemplazan el estado',async()=>{
 const a=app(fixture());a.context.main=clone(a.server.get('account'));a.context.main._sync={years:{2026:'new'}};
 a.run(`lastMainSnap={exists:()=>true,data:()=>main,metadata:{}};lastYearsSnap={metadata:{},forEach:fn=>fn({id:'2026',data:()=>({movements:[],_syncRevision:'old'})})};applyRemoteSnapshots();`);
 assert.equal(a.context.state.movements.length,1);
 a.run(`lastMainSnap={exists:()=>true,data:()=>({...main,assets:[]}),metadata:{fromCache:true}};applyRemoteSnapshots();`);assert.equal(a.context.state.assets.length,2);
});
await test('Un eco idéntico actualiza la base sin generar una escritura espuria',async()=>{
 const a=app();a.context.main=clone(a.server.get('account'));a.context.main._sync={revision:'new',years:{}};
 a.run(`lastMainSnap={exists:()=>true,data:()=>main,metadata:{}};lastYearsSnap={metadata:{},forEach:()=>{}};applyRemoteSnapshots();`);
 assert.equal(a.run('JSON.parse(written.main)._sync.revision'),'new');await a.save();assert.equal(a.operations.length,0);
});
await test('Reabrir recupera el borrador y su base original sin sobrescribir la nube',async()=>{
 const a=app(fixture());a.context.state.assets[1].invested=450;await a.save();a.operations[0].reject({code:'unavailable'});await settle();
 a.server.get('account').transfers.push({id:'after-offline'});await a.start();assert.equal(a.context.state.assets[1].invested,450);assert.equal(a.server.get('account').assets[1].invested,400);
 a.flush();await settle();await a.ack();assert.equal(a.server.get('account').transfers.length,1);assert.equal(a.server.get('account').assets[1].invested,450);
});
await test('Elegir la nube archiva el borrador para exportarlo sin cambiar los datos remotos',async()=>{
 const a=app(fixture());a.context.state.assets[1].invested=450;await a.save();a.operations[0].reject({code:'unavailable'});await settle();
 await a.start(false);assert.equal(a.context.state.assets[1].invested,400);assert.equal(a.backups.get('u').pending,null);assert.equal(a.backups.get('u').confirmed[0].state.assets[1].invested,450);
});
await test('Un arranque sin datos ni conexión no crea una cuenta vacía',async()=>{
 const a=app();await assert.rejects(a.start(true,true),/No se han podido cargar/);assert.equal(a.operations.length,0);
});
await test('La respuesta de otra sesión no modifica la nueva cuenta',async()=>{
 const a=app();a.context.state.meta.flag=1;await a.save();a.run('pendingRemoteSaves.clear();userDocRef={id:"other"};');a.operations[0].reject({code:'permission-denied'});await settle();assert.equal(a.alerts.length,0);
});

function serverState(a){
 const main=clone(a.server.get('account'));
 return{snap:{exists:()=>main!==undefined,data:()=>main,metadata:{fromCache:false,hasPendingWrites:false}},years:{metadata:{fromCache:false,hasPendingWrites:false},forEach:fn=>[...a.server].filter(([key])=>key!=='account').forEach(([id,data])=>fn({id,data:()=>clone(data)}))},serverChecked:true};
}
function freshReads(a){a.context.getFresh=()=>serverState(a);a.run('loadServerState=async()=>getFresh()');}
const status=a=>a.run('syncStatus().state');
await test('La nube solo se pone verde tras cargar datos confirmados por el servidor',async()=>{
 const a=app();assert.equal(status(a),'receiving');await a.start();assert.equal(status(a),'ready');assert.ok(a.run('syncInfo.checkedAt'));
});
await test('Arrancar con caché sin red no inventa una confirmación con Firebase',async()=>{
 const a=app();a.context.navigator.onLine=false;await a.start(true,false,true);assert.equal(status(a),'offline');assert.equal(a.run('syncInfo.checkedAt'),null);
});
await test('Tener Internet no pone la nube verde mientras la consulta sigue pendiente',async()=>{
 const a=app();await a.start();let resolve;a.context.serverRead=new Promise(r=>resolve=r);a.run('loadServerState=()=>serverRead');const check=a.run('refreshFirebaseState()');assert.equal(status(a),'checking');
 resolve(serverState(a));await check;assert.equal(status(a),'ready');
});
await test('Un fallo de lectura mantiene los datos y muestra error de actualización',async()=>{
 const a=app(fixture());await a.start();a.run('loadServerState=async()=>{throw {code:"unavailable"}}');await a.run('refreshFirebaseState()');assert.equal(status(a),'error');assert.equal(a.context.state.assets[1].invested,400);assert.equal(a.operations.length,0);
 freshReads(a);await a.run('refreshFirebaseState()');assert.equal(status(a),'ready');
});
await test('Los cambios pendientes sin conexión prevalecen sobre el estado gris sin red',async()=>{
 const a=app();await a.start();a.context.navigator.onLine=false;a.context.state.meta.flag=1;a.run('saveState({notify:true})');assert.equal(status(a),'pending');assert.match(a.run('syncStatus().description'),/Todavía no estarán disponibles/);
});
await test('No se muestra actualizado hasta terminar el envío y comprobar los datos',async()=>{
 const a=app();await a.start();let resolve;a.context.serverRead=new Promise(r=>resolve=r);a.run('loadServerState=()=>serverRead');a.context.state.meta.flag=1;await a.save();assert.equal(status(a),'uploading');await a.ack();assert.equal(status(a),'checking');
 resolve(serverState(a));await settle();assert.equal(status(a),'ready');assert.equal(a.toast.textContent,'Guardado en Firebase');
});
await test('Comprobar mientras hay un borrador no sustituye los cambios locales',async()=>{
 const a=app(fixture());await a.start();freshReads(a);a.context.state.assets[1].invested=450;a.run('saveState({notify:true})');await a.run('refreshFirebaseState()');await settle();assert.equal(a.context.state.assets[1].invested,450);assert.equal(status(a),'uploading');
 await a.ack();assert.equal(status(a),'ready');assert.equal(a.context.state.assets[1].invested,450);
});
await test('Un cambio local durante la descarga impide aplicar la respuesta antigua',async()=>{
 const a=app(fixture());await a.start();let resolve;const read=new Promise(r=>resolve=r);const old=serverState(a);a.context.getFresh=()=>serverState(a);a.context.firstRead=read;
 a.run('let readCount=0;loadServerState=()=>++readCount===1?firstRead:Promise.resolve(getFresh())');const check=a.run('refreshFirebaseState()');a.context.state.assets[1].invested=450;await a.save();resolve(old);await check;assert.equal(a.context.state.assets[1].invested,450);
 await a.ack();assert.equal(status(a),'ready');assert.equal(a.context.state.assets[1].invested,450);
});
await test('La vuelta a la app dispara una comprobación real del servidor',async()=>{
 const a=app();await a.start();let reads=0;a.context.getFresh=()=>{reads++;return serverState(a)};a.run('loadServerState=async()=>getFresh();checkPendingRecurring=()=>{}');
 a.context.document={visibilityState:'visible',addEventListener:(event,fn)=>a.handlers.set(event,fn)};
 a.run(section('document.addEventListener("visibilitychange"','setInterval(checkPendingRecurring'));a.handlers.get('visibilitychange')();await settle();assert.equal(reads,1);assert.equal(status(a),'ready');
});
await test('La reconexión comprueba Firebase antes de volver al estado actualizado',async()=>{
 const a=app();await a.start();a.context.navigator.onLine=false;a.handlers.get('offline')();assert.equal(status(a),'offline');let resolve;a.context.serverRead=new Promise(r=>resolve=r);a.run('loadServerState=()=>serverRead');a.context.navigator.onLine=true;a.handlers.get('online')();assert.equal(status(a),'checking');resolve(serverState(a));await settle();assert.equal(status(a),'ready');
});
await test('Los listeners de caché o incompletos no confirman toda la información',async()=>{
 const a=app();await a.start();a.context.listeners=[];a.run('onSnapshot=(ref,options,next,error)=>{listeners.push({next,error});return()=>{}};subscribeRemoteState()');
 const main=serverState(a).snap;a.context.listeners[0].next({...main,metadata:{fromCache:true}});assert.equal(status(a),'receiving');a.context.listeners[1].next(serverState(a).years);assert.equal(status(a),'receiving');a.context.listeners[0].next(main);assert.equal(status(a),'ready');
 a.context.listeners[0].error({code:'permission-denied'});assert.equal(status(a),'error');
});
await test('Un conflicto de escritura se distingue de una actualización pendiente',async()=>{
 const a=app(fixture());await a.start();a.server.get('account').assets[1].invested=500;a.context.state.assets[1].invested=450;await a.save();assert.equal(status(a),'conflict');assert.equal(a.run('syncStatus().icon'),'warning');
});
await test('Una respuesta de lectura de otra sesión no confirma la cuenta nueva',async()=>{
 const a=app();await a.start();let resolve;a.context.serverRead=new Promise(r=>resolve=r);a.run('loadServerState=()=>serverRead');const check=a.run('refreshFirebaseState()');
 a.run('userDocRef={id:"other"};syncInfo.checkedAt=null;syncInfo.awaiting=true;syncInfo.checking=false;');resolve(serverState(a));await check;assert.equal(status(a),'receiving');assert.equal(a.run('syncInfo.checkedAt'),null);
});
console.log(`${checks} comprobaciones correctas.`);
