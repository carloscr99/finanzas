// Página Conciliar con el extracto del banco.
import { state } from "../app-state.js";
import { currentAccountValue, isCurrentAccount, legacyCurrentAccount, movementAccountId, movementAccounts, movementNet } from "../core/accounts.js";
import { escapeHtml, euro, formatDate, intFmt } from "../core/format.js";
import { parseBankSheet, rc, reconcileMatch, reconcileThreshold } from "../core/reconcile.js";
import { getCat } from "../core/state.js";
import { markDataUpdate } from "../data/meta.js";
import { saveState } from "../data/persistence.js";
import { defaultAccount, setAccountReference, updateQuickAccountHint } from "../data/portfolio.js";
import { uiAlert, uiConfirm, uiError } from "../ui/dialogs.js";
import { el, toast } from "../ui/dom.js";
import { openQuickSheet, syncQuickDateButtons } from "../ui/quick-sheet.js";
import { renderAll } from "../ui/render.js";

// Al poner a mano el saldo real de una cuenta corriente: compara con lo calculado y avisa solo si la diferencia es importante.
export function reportBalanceDifference(asset,before,real){
 const diff=Math.round((real-before)*100)/100,limit=reconcileThreshold();
 if(Math.abs(diff)<0.005)return toast("Saldo actualizado: cuadra con lo apuntado");
 if(Math.abs(diff)<limit)return toast(`Saldo actualizado · diferencia de ${euro.format(diff)} (menos de ${euro.format(limit)})`);
 uiAlert(`El banco dice ${euro.format(real)} y la app calculaba ${euro.format(before)}: ${diff>0?"tienes":"te faltan"} ${euro.format(Math.abs(diff))} ${diff>0?"más":""} de lo apuntado. Puede que falte algún movimiento grande. Si quieres verlo, en «Cuadrar con el banco» puedes subir el extracto y la app te dirá cuáles.`,{icon:"warning",title:"Diferencia con lo apuntado"});
}
let xlsxLoading=null;
function loadXlsx(){
 if(window.XLSX)return Promise.resolve(window.XLSX);
 return xlsxLoading||=new Promise((ok,ko)=>{const s=document.createElement("script");s.src="vendor/xlsx.full.min.js";s.onload=()=>ok(window.XLSX);s.onerror=()=>{xlsxLoading=null;ko(new Error("No se ha podido cargar el lector de Excel (¿sin conexión?)."))};document.head.append(s)});
}
async function readBankFile(file){
 if(!file)return;
 el("rcResult").innerHTML='<div class="inline-note">Leyendo el extracto…</div>';
 try{
   const XLSX=await loadXlsx(),wb=XLSX.read(await file.arrayBuffer(),{type:"array"});
   const rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true,defval:""});
   rc.rows=parseBankSheet(rows);rc.file=file.name;
   // Saldo del extracto: el de la fila más reciente (los bancos ordenan de más nuevo a más antiguo; si no, el último).
   const withBal=rc.rows.filter(x=>x.balance!==null);
   const newest=withBal.length?(withBal[0].date>=withBal.at(-1).date?withBal[0]:withBal.at(-1)):null;
   rc.balance=newest?.balance??null;rc.balanceDate=rc.rows.reduce((m,x)=>x.date>m?x.date:m,rc.rows[0].date);
   renderReconcile();
 }catch(err){rc.rows=null;el("rcResult").innerHTML=`<div class="inline-note">${escapeHtml(err.message||String(err))}</div>`}
 finally{el("rcFile").value=""}
}
export function renderReconcileAccounts(){
 const sel=el("rcAccount");if(!sel)return;const want=sel.value;
 const accs=movementAccounts().filter(a=>isCurrentAccount(a)).concat(movementAccounts().filter(a=>!isCurrentAccount(a)));
 sel.innerHTML=accs.map(a=>`<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)}</option>`).join("");
 if(want&&accs.some(a=>a.id===want))sel.value=want;else if(defaultAccount())sel.value=defaultAccount().id;
}
export function renderReconcile(){
 const box=el("rcResult");if(!box||!rc.rows)return;
 const acc=state.assets.find(a=>a.id===el("rcAccount").value);if(!acc){box.innerHTML="";return}
 const min=Math.max(0,Number(String(el("rcMin").value).replace(",","."))||0),skipHucha=el("rcSkipHucha").checked;
 const rows=rc.rows.filter(x=>!(skipHucha&&/hucha|redondeo/i.test(x.concept)));
 const {bankOnly,appOnly,matched,similar}=reconcileMatch(acc,rows);
 const big=bankOnly.filter(x=>Math.abs(x.amount)>=min),bigApp=appOnly.filter(m=>Math.abs(m.amount)>=min);
 const small=bankOnly.length-big.length,first=rc.rows.reduce((m,x)=>x.date<m?x.date:m,rc.rows[0].date);
 let balanceHtml="";
 if(rc.balance!==null&&isCurrentAccount(acc)){
   const legacy=legacyCurrentAccount()?.id||"";
   const after=state.movements.filter(m=>m.date>rc.balanceDate&&movementAccountId(m,legacy)===acc.id).reduce((s,m)=>s+movementNet(m),0);
   const appAt=currentAccountValue(acc)-after,diff=Math.round((rc.balance-appAt)*100)/100;
   balanceHtml=`<div class="goal-stats section-gap">
     <div><small>Saldo del banco (${formatDate(rc.balanceDate)})</small><b>${euro.format(rc.balance)}</b></div>
     <div><small>Saldo en la app ese día</small><b>${euro.format(appAt)}</b></div>
     <div><small>Diferencia</small><b class="${Math.abs(diff)>=reconcileThreshold()?"negative":"positive"}">${euro.format(diff)}</b></div>
   </div>
   <div class="footer-tools section-gap"><button class="secondary rc-use" id="rcUseBalance">Usar ${euro.format(rc.balance)} como saldo real</button></div>`;
 }
 // Listas de filas (no tablas) para que en el móvil el concepto largo no desborde: concepto y fecha a la izquierda, importe a la derecha.
 const amountCls=v=>v<0?"negative":"positive";
 const bankRow=(x,i)=>`<li class="rc-row"><span class="rc-text"><b>${escapeHtml(x.concept)}</b><small>${formatDate(x.date)}</small></span><strong class="${amountCls(x.amount)}">${euro.format(x.amount)}</strong><button type="button" class="secondary small" data-rcadd="${i}">Añadir</button></li>`;
 const similarRow=x=>`<li class="rc-row rc-similar"><span class="rc-text"><b>${escapeHtml(x.bank.concept)}</b><small>${formatDate(x.bank.date)} · en la app: ${x.app.map(m=>`${escapeHtml(m.description||"")} ${euro.format(movementNet(m))}`).join(" + ")}</small></span><strong class="${amountCls(x.bank.amount)}">${euro.format(x.bank.amount)}</strong></li>`;
 const appRow=m=>`<li class="rc-row rc-similar"><span class="rc-text"><b>${escapeHtml(m.description||getCat(m.categoryId)?.name||"")}</b><small>${formatDate(m.date)} · ${escapeHtml(getCat(m.categoryId)?.name||"Sin categoría")}</small></span><strong class="${amountCls(movementNet(m))}">${euro.format(movementNet(m))}</strong></li>`;
 box.innerHTML=`<div class="panel section-gap">
   <h2>${escapeHtml(acc.name)} · ${escapeHtml(rc.file)}</h2>
   <p class="muted">${intFmt.format(rc.rows.length)} movimientos del banco del ${formatDate(first)} al ${formatDate(rc.balanceDate)} · ${intFmt.format(matched)} cuadran con la app${similar.length?` · ${intFmt.format(similar.length)} parecidos`:""}${small?` · ${intFmt.format(small)} pequeños (menos de ${euro.format(min)}) sin apuntar, que se ignoran`:""}.</p>
   ${balanceHtml}
 </div>
 <div class="panel section-gap">
   <h2>En el banco y no en la app${big.length?` (${big.length})`:""}</h2>
   ${big.length?`<ul class="rc-list">${big.map(x=>bankRow(x,rc.rows.indexOf(x))).join("")}</ul>`:`<p class="muted">Nada importante sin apuntar. ¡Cuadra!</p>`}
 </div>
 ${similar.length?`<details class="panel section-gap"><summary>Apuntados con otro importe o en varias partes (${similar.length})</summary>
   <p class="muted section-gap">Seguramente son el mismo movimiento: no hace falta añadirlos. Si quieres el importe exacto, corrígelo en Movimientos.</p>
   <ul class="rc-list">${similar.map(similarRow).join("")}</ul>
 </details>`:""}
 ${bigApp.length?`<details class="panel section-gap"><summary>En la app y no en el banco (${bigApp.length})</summary>
   <p class="muted section-gap">Suelen ser gastos pagados por otro sitio (tarjeta restaurante, efectivo…) o que el banco aún no ha cargado. No hace falta tocarlos.</p>
   <ul class="rc-list">${bigApp.map(appRow).join("")}</ul>
 </details>`:""}`;
 box.querySelectorAll("[data-rcadd]").forEach(b=>b.onclick=()=>addBankRow(rc.rows[Number(b.dataset.rcadd)],acc));
 el("rcUseBalance")?.addEventListener("click",async()=>{
   if(!(await uiConfirm(`La cuenta tomará ${euro.format(rc.balance)} a fecha ${formatDate(rc.balanceDate)} como saldo real, más los movimientos posteriores.`,{title:"¿Usar el saldo del extracto?",confirmText:"Usar saldo"})))return;
   setAccountReference(acc,rc.balance,rc.balanceDate);markDataUpdate("portfolio");saveState({notify:true});renderAll();toast("Saldo de referencia actualizado");
 });
}
function addBankRow(x,acc){
 if(!x)return;
 openQuickSheet();
 const type=x.amount>0?"Ingreso":"Gasto";
 const input=[...el("qsType").querySelectorAll("input")].find(i=>i.value===type);if(input){input.checked=true;input.dispatchEvent(new Event("change",{bubbles:true}))}
 el("qsAmount").value=String(Math.abs(x.amount)).replace(".",",");el("qsDesc").value=x.concept.slice(0,80);el("qsDate").value=x.date;syncQuickDateButtons();
 if([...el("qsAccount").options].some(o=>o.value===acc.id)){el("qsAccount").value=acc.id;updateQuickAccountHint()}
}

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initReconcile(){
 el("rcFile").onchange=e=>readBankFile(e.target.files[0]);el("rcAccount").onchange=renderReconcile;el("rcMin").oninput=renderReconcile;el("rcSkipHucha").onchange=renderReconcile;
 el("reconcileThreshold").onchange=()=>{const v=Number(String(el("reconcileThreshold").value).replace(",","."));if(!Number.isFinite(v)||v<0){el("reconcileThreshold").value=reconcileThreshold();return uiError("Pon un importe en euros (0 o más).")}state.meta.reconcileThreshold=v;saveState();toast("Umbral guardado")};
}
