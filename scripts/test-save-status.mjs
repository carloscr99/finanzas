import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
// El motor de guardado (js/data/persistence.js y piezas de js/auth.js, js/ui/dom.js, js/data/prices.js) se ejecuta
// por trozos en una máquina virtual con Firebase simulado. Los módulos se leen sin import/export y se juntan en un
// solo texto; cada fichero termina con FILE_END para poder cortar hasta el final de uno.
// La fusión y el reparto por años (js/core/sync.js) se cargan en la misma máquina, sin import/export, para que usen
// las mismas piezas simuladas (normalizeState…) que el resto del motor.
const FILE_END='//@@FIN-DE-FICHERO';
const stripModule=text=>text.replace(/^import [^\n]*\n/gm,'').replace(/^export /gm,'');
const source=['data/persistence.js','auth.js','ui/dom.js','data/prices.js']
 .map(f=>stripModule(readFileSync(new URL('../js/'+f,import.meta.url),'utf8'))+'\n'+FILE_END+'\n').join('');
const syncSource=stripModule(readFileSync(new URL('../js/core/sync.js',import.meta.url),'utf8'))+'\nfunction setState(next){state=next;return next}';
// apple-pay.js usa la sugerencia de categoría por nombre de js/core/categorize.js (y esta, normText de text.js).
const applePaySource=['core/text.js','core/categorize.js','data/apple-pay.js'].map(f=>stripModule(readFileSync(new URL('../js/'+f,import.meta.url),'utf8'))).join('\n');
function section(start,end){const from=source.indexOf(start),to=source.indexOf(end,from);assert.ok(from>=0&&to>from,start);return source.slice(from,to)}
const clone=x=>x===undefined?undefined:JSON.parse(JSON.stringify(x));
const empty=()=>({categories:[],movements:[],recurring:[],assets:[],transfers:[],budgets:{},meta:{netWorthHistory:[]}});
const settle=async()=>{for(let i=0;i<60;i++)await Promise.resolve()};
function app(initial=empty(),shared){
 const server=shared||new Map(),timers=new Map(),operations=[],alerts=[],handlers=new Map(),backups=new Map();
 const toast={textContent:'',hidden:true};let timerId=0,id=0;
 if(!shared){const {movements,...main}=clone(initial);server.set('account',{...main,schema:2});for(const m of movements){const y=m.date.slice(0,4);if(!server.has(y))server.set(y,{movements:[]});server.get(y).movements.push(m)}}
 const context=vm.createContext({state:clone(initial),defaultState:empty,db:{},navigator:{onLine:true},Date,uuid:()=>`uuid-${++id}`,nowISO:()=>new Date().toISOString(),
  window:{addEventListener:(event,fn)=>handlers.set(event,fn)},console:{error(){},warn(){},info(){}},el:()=>toast,uiAlert:msg=>alerts.push(msg),
  normalizeState:s=>Object.fromEntries(Object.entries(empty()).map(([k,v])=>[k,clone(s?.[k]??v)])),updateYearOptions(){},renderAll(){},
  doc:(_, ...parts)=>({id:parts.at(-1)==='u'?'account':parts.at(-1)}),collection:()=>({id:'years'}),URLSearchParams,location:{search:'',pathname:'/'},
  query:(ref,...constraints)=>({ref,constraints}),where:(...args)=>args,limit:count=>count,
  runTransaction:(_,fn)=>new Promise((resolve,reject)=>{
   const op={writes:[],reject};operations.push(op);
   const tx={get:async ref=>{const data=clone(server.get(ref.id));return{id:ref.id,ref,exists:()=>data!==undefined,data:()=>data}},set:(ref,data)=>op.writes.push({ref,data:clone(data)}),delete:ref=>op.writes.push({ref,deleted:true})};
   op.retry=()=>{op.writes.length=0;return Promise.resolve(fn(tx)).then(result=>{op.resolve=()=>{for(const w of op.writes){if(w.deleted)server.delete(w.ref.id);else server.set(w.ref.id,clone(w.data))}resolve(result)}},reject)};op.retry();
  }),
  setTimeout(fn,delay){const id=++timerId;timers.set(id,{fn,delay});return id},clearTimeout:id=>timers.delete(id)
 });
 vm.runInContext(syncSource+'\n'+applePaySource+'\n'+section('let currentUser=null','async function startApp(user)')+section('function resumeSyncAfterDeviceSettings(','// Enganche de eventos')+'\nlet toastTimer=null;\n'+section('function toast(msg,','function parseAmount(')+section('for(const event of ["online","offline"])','window.addEventListener("pagehide"')+`
 currentUser={uid:'u'};userDocRef={id:'account'};yearsColRef={id:'years'};
 recordNetWorthPoint=()=>{};renderSyncStatus=()=>{syncStates.push(syncStatus().state)};
 recoveryEntry=async(uid,change)=>{const entry=backups.get(uid)||{pending:null,confirmed:[]};if(change)change(entry);backups.set(uid,entry);return entry};
 `,Object.assign(context,{backups,syncStates:[]}));
 const run=code=>vm.runInContext(code,context);
 context.main=clone(server.get('account'));context.years=[...server].filter(([key])=>key!=='account').map(([key,data])=>[key,clone(data)]);
 run('rememberWritten(main,new Map(years));');
 const flush=()=>run('flushRemoteSave()');
 async function save(notify=true){run(`saveState({notify:${notify}})`);flush();await settle()}
 async function ack(index=operations.length-1){assert.equal(typeof operations[index]?.resolve,'function','transacción preparada');operations[index].resolve();await settle()}
 async function start(restore=true,missing=false,cache=false){
  context.initial=missing?{snap:{exists:()=>false},years:null,serverChecked:false}: {snap:{exists:()=>true,data:()=>clone(server.get('account'))},years:{forEach:fn=>[...server].filter(([key])=>key!=='account').forEach(([id,data])=>fn({id,data:()=>clone(data)}))},serverChecked:!cache};
  context.restore=restore;context.startupCalls=[];context.startupPriceTask??=null;
  run(`subscribeSplits=()=>{};stopSplits=()=>{};loadInitialState=async()=>initial;uiConfirm=async()=>restore;setAuthStatus=()=>{};showAuthScreen=()=>{};ensureInitialPortfolioUpdateReference=()=>startupCalls.push("reference");generateRecurring=()=>startupCalls.push("recurring");updateMarketPrices=()=>{startupCalls.push("prices");return startupPriceTask};showPage=()=>{};refreshPushUI=()=>{};onSnapshot=()=>()=>{};`);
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
await test('Apple Pay incorpora el gasto y consume el recibo en la misma transacción',async()=>{
 const a=app(fixture());await a.start();
 const id='purchase-202612090000001';
 a.server.set(id,{status:'pending',accountId:'cash',description:' Comercio de prueba ',amountCents:123,date:'2026-12-09',currency:'EUR'});
 const ingest=()=>a.run(`importApplePayBatch(applePayStream,[{id:${JSON.stringify(id)}}])`);
 const first=ingest();await settle();
 assert.equal(a.server.get(id).status,'pending');
 await a.ack();await first;
 const combined=a.server.get('2026');
 assert.deepEqual(combined.movements.map(m=>m.id),['old','applepay-'+id]);
 assert.deepEqual(combined.movements[1],{id:'applepay-'+id,accountId:'cash',type:'Gasto',categoryId:'',description:'Comercio de prueba',amount:1.23,date:'2026-12-09',createdAt:combined.movements[1].createdAt});
 assert.equal(a.server.get('account')._sync.years['2026'],combined._syncRevision);
 assert.deepEqual(a.server.get(id),{status:'imported'});
 const retry=ingest();await settle();assert.equal(a.operations.at(-1).writes.length,0);await a.ack();await retry;
 assert.equal(a.server.get('2026').movements.length,2);
});
await test('Las compras importadas respetan el historial y solo deducen categorías claras por nombre',async()=>{
 const history=(id,description,categoryId,date='2026-03-01',extra={})=>({id,description,categoryId,date,type:'Gasto',amount:3,...extra});
 const a=app({...empty(),categories:[
   {id:'food',name:'Supermercado',type:'Gasto'},
   {id:'shopping',name:'Compras',type:'Gasto'},
   {id:'dining',name:'Restaurantes',type:'Gasto'},
   {id:'transport',name:'Transporte',type:'Gasto'},
   {id:'fuel',name:'Gasolina',type:'Gasto'},
   {id:'health',name:'Salud',type:'Gasto'},
   {id:'leisure',name:'Ocio',type:'Gasto'},
   {id:'income',name:'Otros ingresos',type:'Ingreso'}
 ],movements:[
   history('m1','MERCADONA','food'),history('a1','Amazon','shopping'),history('a2','Amazon','shopping'),
   history('x1','Cafetería','shopping'),history('x2','Cafetería','shopping',undefined,{categoryInferred:true}),
   history('x3','Cafetería','income',undefined,{type:'Ingreso'}),history('x4','Cafetería','shopping','2026-12-10'),
   history('c1','Bar Conocido','food'),history('c2','Bar Conocido','dining'),
   history('p1','Restaurante Prueba','shopping'),history('p2','Restaurante Prueba','shopping')
 ]});
 await a.start();
 // Otro dispositivo añadió un año de historial después de que este iniciase sesión.
 a.server.get('account')._sync={years:{2025:'remote-2025'}};
 a.server.set('2025',{_syncRevision:'remote-2025',movements:[
   history('m2',' mercadona ','food','2025-11-25'),history('a3','AMAZON','food','2025-11-25')
 ]});
 const purchases=['Mercadona','Amazon','Cafetería','Amazon Marketplace','Comercio nuevo',
   'Restaurante Casa Pepe','Bar La Plaza','La Cafetería Avenida','Barbería Central','Bar Conocido','Restaurante Prueba',
   'Supermercado La Plaza','Aparcamiento Central','Farmacia Mayor','Cine Avenida','Estación de servicio Repsol',
   'Supermercado y gasolinera Valle','Clínica veterinaria Norte','El Mercado de la Plaza'];
 a.context.receiptRefs=purchases.map((description,i)=>{
   const id=`purchase-20261209000000${i}`;
   a.server.set(id,{status:'pending',description,accountId:'cash',amountCents:123,date:'2026-12-09',currency:'EUR'});
   return {id};
 });
 const imported=a.run('importApplePayBatch(applePayStream,receiptRefs)');
 await settle();await a.ack();await imported;
 const newMovements=a.server.get('2026').movements.filter(m=>m.id.startsWith('applepay-'));
 assert.deepEqual(newMovements.map(m=>[m.description,m.categoryId,m.categoryInferred]),[
   ['Mercadona','food',true],['Amazon','',undefined],['Cafetería','',undefined],
   ['Amazon Marketplace','',undefined],['Comercio nuevo','',undefined],
   ['Restaurante Casa Pepe','dining',true],['Bar La Plaza','dining',true],['La Cafetería Avenida','dining',true],
   ['Barbería Central','',undefined],['Bar Conocido','',undefined],['Restaurante Prueba','shopping',true],
   ['Supermercado La Plaza','food',true],['Aparcamiento Central','transport',true],
   ['Farmacia Mayor','health',true],['Cine Avenida','leisure',true],['Estación de servicio Repsol','',undefined],
   ['Supermercado y gasolinera Valle','',undefined],['Clínica veterinaria Norte','',undefined],
   ['El Mercado de la Plaza','',undefined]
 ]);
 assert.equal(a.server.get('2025')._syncRevision,'remote-2025');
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
 a.run(section('document.addEventListener("visibilitychange"','for(const event of ["online","offline"])'));a.handlers.get('visibilitychange')();await settle();assert.equal(reads,1);assert.equal(status(a),'ready');
});
await test('Volver a la app durante la vinculación espera al guardado y comprueba Firebase una vez',async()=>{
 const a=app();await a.start();let reads=0;
 a.context.getFresh=()=>{reads++;return serverState(a)};
 a.context.document={visibilityState:'visible',addEventListener:(event,fn)=>a.handlers.set(event,fn)};
 a.run('loadServerState=async()=>getFresh();checkPendingRecurring=()=>{};renderApplePaySettings=()=>{};applePayBusy=true');
 a.run(section('document.addEventListener("visibilitychange"','for(const event of ["online","offline"])'));
 a.handlers.get('visibilitychange')();a.handlers.get('visibilitychange')();await settle();
 assert.equal(reads,0);assert.equal(status(a),'ready');
 a.run('finishApplePaySettings(userDocRef)');await settle();
 assert.equal(reads,1);assert.equal(status(a),'ready');
 a.run('loadServerState=async()=>{throw {code:"unavailable"}};applePayBusy=true');
 a.handlers.get('visibilitychange')();a.run('finishApplePaySettings(userDocRef)');await settle();
 assert.equal(status(a),'error');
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

function fireTimer(a,delay){const timer=[...a.timers].find(([,t])=>t.delay===delay);assert.ok(timer,'Temporizador '+delay);a.timers.delete(timer[0]);timer[1].fn();}
function cachedReads(a,revision='r1'){
 const main={...clone(a.server.get('account')),_sync:{revision:'r1',years:{2026:'r1'}}};
 a.context.cachedMain={exists:()=>true,data:()=>main,metadata:{fromCache:true,hasPendingWrites:false}};
 a.context.cachedYears={metadata:{fromCache:true,hasPendingWrites:false},forEach:fn=>fn({id:'2026',data:()=>({movements:clone(a.context.state.movements),_syncRevision:revision})})};
 a.run('getDocFromCache=async()=>cachedMain;getDocsFromCache=async()=>cachedYears');
}
await test('Una caché completa abre sin esperar a una red que no responde',async()=>{
 const a=app(fixture());cachedReads(a);a.run('loadServerState=()=>{throw new Error("No debe bloquear con una copia local válida")};');
 const loaded=await a.run('loadInitialState(userDocRef,yearsColRef)');assert.equal(loaded.serverChecked,false);assert.equal(loaded.deferredServer,true);assert.equal(loaded.snap.exists(),true);assert.equal(a.operations.length,0);
});
await test('Una caché con revisiones incompletas no se utiliza para abrir la app',async()=>{
 const a=app(fixture());cachedReads(a,'old');freshReads(a);const loaded=await a.run('loadInitialState(userDocRef,yearsColRef)');assert.equal(loaded.serverChecked,true);assert.equal(loaded.snap.data().assets[1].invested,400);
});
await test('Sin caché la lectura se corta con un error recuperable en lugar de quedarse cargando',async()=>{
 const a=app();a.run('loadCachedState=async()=>null;loadServerState=()=>new Promise(()=>{})');const loading=a.run('loadInitialState(userDocRef,yearsColRef)');await settle();fireTimer(a,8000);const result=await loading;assert.equal(result.error.code,'deadline-exceeded');assert.equal(result.snap,null);assert.equal(a.operations.length,0);
});
await test('Una lectura lenta de IndexedDB tampoco deja el arranque esperando sin límite',async()=>{
 const a=app();a.run('getDocFromCache=()=>new Promise(()=>{});getDocsFromCache=()=>new Promise(()=>{})');const cached=a.run('loadCachedState(userDocRef,yearsColRef)');fireTimer(a,2000);assert.equal(await cached,null);
});
await test('Una respuesta tardía después del plazo no modifica el estado',async()=>{
 const a=app();let resolve;a.context.lateRead=new Promise(r=>resolve=r);const read=a.run('withReadTimeout(lateRead)');fireTimer(a,8000);await assert.rejects(read,e=>e.code==='deadline-exceeded');resolve({assets:[{id:'unexpected'}]});await settle();assert.equal(a.context.state.assets.length,0);
});
await test('Las primeras lecturas del servidor se lanzan en paralelo y no escriben datos',async()=>{
 const a=app(fixture());let mainResolve,yearsResolve;a.context.firstMain=new Promise(r=>mainResolve=r);a.context.firstYears=new Promise(r=>yearsResolve=r);
 a.run('let mainStarted=false,yearsStarted=false;getDocFromServer=()=>{mainStarted=true;return firstMain};getDocsFromServer=()=>{yearsStarted=true;return firstYears}');const load=a.run('loadServerState(userDocRef,yearsColRef)');assert.equal(a.run('mainStarted&&yearsStarted'),true);
 const fresh=serverState(a);mainResolve(fresh.snap);yearsResolve(fresh.years);await settle();await a.ack();assert.equal((await load).serverChecked,true);assert.equal(a.operations[0].writes.length,0);
});
await test('Abrir la copia local no genera recurrentes ni actualiza activos antes de recibir Firebase',async()=>{
 const a=app(fixture());let resolve;a.context.slowServer=new Promise(r=>resolve=r);a.run('loadServerState=()=>slowServer');await a.start(true,false,true);
 assert.equal(a.run('appReady'),true);assert.deepEqual(a.context.startupCalls,[]);assert.equal(status(a),'checking');resolve(serverState(a));await settle();assert.deepEqual(a.context.startupCalls,['reference','recurring','prices']);assert.equal(status(a),'ready');
 await a.run('refreshFirebaseState()');assert.deepEqual(a.context.startupCalls,['reference','recurring','prices']);
});
await test('El acceso queda pendiente de reintentar si la comprobación de permisos tarda demasiado',async()=>{
 const a=app();a.run(section('async function checkAllowed(email)','// Botón oficial de Google'));a.run('getDoc=()=>new Promise(()=>{})');const allowed=a.run('checkAllowed("fixture@example.invalid")');fireTimer(a,4000);assert.equal(await allowed,'unknown');
 a.run('getDoc=async()=>{throw {code:"permission-denied"}}');assert.equal(await a.run('checkAllowed("fixture@example.invalid")'),'no');
});
await test('Un borrador pendiente se puede recuperar aunque no haya caché ni respuesta del servidor',async()=>{
 const a=app(fixture());a.context.state.assets[1].invested=450;await a.save();a.operations[0].reject({code:'unavailable'});await settle();a.context.navigator.onLine=false;
 await a.start(true,true,true);assert.equal(a.run('appReady'),true);assert.equal(a.context.state.assets[1].invested,450);assert.equal(status(a),'pending');assert.equal(a.backups.get('u').pending.state.assets[1].invested,450);
});
await test('Si no puede leerse la recuperación local se permite reintentar sin olvidar los borradores',async()=>{
 const a=app();a.run('recoveryEntry=()=>new Promise(()=>{})');const loading=a.start();await settle();fireTimer(a,4000);await assert.rejects(loading,e=>e.code==='local-storage-timeout');assert.equal(a.run('appReady'),false);assert.equal(a.operations.length,0);
});

await test('El arranque no pasa a verde entre la recepción de Firebase y las cotizaciones',async()=>{
 const a=app(fixture());let finishPrices;a.context.startupPriceTask=new Promise(r=>finishPrices=r);await a.start();assert.equal(status(a),'checking');assert.equal(a.context.syncStates.includes('ready'),false);
 finishPrices();await settle();assert.equal(status(a),'ready');assert.equal(a.run('startupUpdatesRunning'),false);
});
await test('Las confirmaciones intermedias no ponen la nube verde antes del último guardado',async()=>{
 const a=app(fixture());let finishPrices;a.context.startupPriceTask=new Promise(r=>finishPrices=r);await a.start();freshReads(a);
 a.context.state.meta.reference=1;await a.save(false);await a.ack();assert.equal(status(a),'checking');assert.equal(a.context.syncStates.includes('ready'),false);
 a.context.state.meta.lastPricesSyncAt='2026-12-02T18:00:00Z';await a.save(false);finishPrices();await settle();assert.equal(status(a),'uploading');assert.equal(a.context.syncStates.includes('ready'),false);
 await a.ack();assert.equal(status(a),'ready');
});
await test('Los errores y la desconexión prevalecen sobre la actividad inicial',async()=>{
 const a=app();let finishPrices;a.context.startupPriceTask=new Promise(r=>finishPrices=r);await a.start();a.context.navigator.onLine=false;assert.equal(status(a),'offline');a.context.navigator.onLine=true;
 a.run('syncConflict=true;remoteSaveFailed=true');assert.equal(status(a),'conflict');finishPrices();await settle();assert.equal(status(a),'conflict');
});
await test('Una tarea antigua de arranque no cambia el estado de otra sesión',async()=>{
 const a=app();let finishPrices;a.context.startupPriceTask=new Promise(r=>finishPrices=r);await a.start();a.run('userDocRef={id:"other"};startupUpdatesToken={};startupUpdatesRunning=true');finishPrices();await settle();assert.equal(a.run('startupUpdatesRunning'),true);
});
await test('Las cotizaciones no dejan el indicador girando indefinidamente si la red no responde',async()=>{
 const a=app(fixture());a.context.AbortController=AbortController;
 a.run('priceUpdateInProgress=false;PRICE_FEED_URL="./prices.json";assetMarketConfig=()=>({feedKey:"fund"});fetch=(_,options)=>new Promise((resolve,reject)=>options.signal.addEventListener("abort",()=>reject(new Error("aborted"))));');
 a.run(section('async function updateMarketPrices(',FILE_END));const prices=a.run('updateMarketPrices(false)');fireTimer(a,8000);await prices;assert.equal(a.run('priceUpdateInProgress'),false);assert.equal(a.operations.length,0);
});
console.log(`${checks} comprobaciones correctas.`);
