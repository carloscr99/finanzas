// Página Gastos compartidos: grupos (p. ej. «Navidad 2026»), gastos repartidos entre varios, saldos y liquidación.
// Las personas son solo nombres: nadie más necesita cuenta. La lógica del reparto está en js/core/split.js y el guardado
// y el reflejo en Movimientos, en js/data/splits.js.
import { state } from "../app-state.js";
import { NO_ACCOUNT } from "../core/accounts.js";
import { todayISO } from "../core/dates.js";
import { escapeHtml, euro, formatDate } from "../core/format.js";
import { expenseShares, fromCents, groupBalances, groupSettlement, groupSummaryText, groupTotalCents, personBreakdown, personName, splitMe, toCents } from "../core/split.js";
import { uuid } from "../core/state.js";
import { nowISO } from "../data/meta.js";
import { defaultAccount, renderAccountSelect } from "../data/portfolio.js";
import { deleteGroup, linkCandidates, onSplitsChange, saveGroup, splitGroups, splitsStatus, syncGroupMovements } from "../data/splits.js";
import { uiAlert, uiConfirm, uiError } from "../ui/dialogs.js";
import { el, parseAmount, toast } from "../ui/dom.js";
import { showPage } from "../ui/navigation.js";
import { updateYearOptions } from "../ui/period.js";
import { renderAll } from "../ui/render.js";
import { iconBtn } from "./movements.js";

let openGroupId=null,editingGroupId=null,editingExpenseId=null;
let formPeople=[]; // personas del formulario de grupo: [{id,name,me?}]
const money=cents=>euro.format(fromCents(cents));
const openGroup=()=>splitGroups.find(g=>g.id===openGroupId)||null;
const ico=id=>`<svg class="ico sm" aria-hidden="true"><use href="#${id}"/></svg>`;
function balanceText(cents,mine){
 if(!cents)return{text:"En paz",cls:"muted"};
 return cents>0?{text:`${mine?"Te deben":"Le deben"} ${money(cents)}`,cls:"positive"}:{text:`${mine?"Debes":"Debe"} ${money(-cents)}`,cls:"negative"};
}
function personInUse(group,id){
 return (group?.expenses||[]).some(e=>e.paidBy===id||Number(e.shares?.[id])>0)||(group?.payments||[]).some(p=>p.from===id||p.to===id);
}
// Guarda el grupo y deja sus movimientos enlazados al día.
function persistGroup(group){
 const saved=saveGroup(group);if(!saved)return;
 syncGroupMovements(saved.id,saved);updateYearOptions();renderAll();
}
export function goToSplitGroup(groupId){
 if(!splitGroups.some(g=>g.id===groupId))return false;
 openGroupId=groupId;resetExpenseForm();cancelGroupEdit();showPage("split");renderSplit();return true;
}

// ---------- Pintado ----------
export function renderSplit(){
 if(!el("page-split"))return;
 const group=openGroup();if(!group){openGroupId=null;closeExpenseSheet()}
 el("splitHome").hidden=!!group;el("splitDetail").hidden=!group;
 const notice=el("splitNotice"),denied=splitsStatus==="denied";
 notice.hidden=splitsStatus==="ready"||splitsStatus==="loading";
 notice.textContent=denied?"Falta publicar la regla de los gastos compartidos en Firebase: copia firestore.rules en la consola (Firestore › Reglas) y publícala. Hasta entonces los grupos no se pueden guardar."
  :"No se han podido cargar los grupos. Revisa la conexión y vuelve a abrir la app.";
 el("splitGroupDetails").hidden=denied||(!!group&&editingGroupId!==group.id);
 if(!editingGroupId&&!el("splitGroupDetails").open)renderGroupLinkFields(null); // categorías y cuentas al día
 if(group)renderGroup(group);else renderGroupList();
}
function renderGroupList(){
 const list=el("splitGroupList");
 if(splitsStatus==="loading"){list.innerHTML=`<div class="panel empty">Cargando grupos…</div>`;return}
 if(splitsStatus!=="ready"){list.innerHTML="";return}
 list.innerHTML=splitGroups.length?`<div class="panel">`+splitGroups.map(g=>{
   const mine=splitMe(g),bal=balanceText(mine?groupBalances(g)[mine.id]||0:0,true),n=(g.expenses||[]).length;
   return `<button type="button" class="mitem" data-group="${escapeHtml(g.id)}"><span class="mico v">${ico("c-users")}</span><span class="mtext"><b>${escapeHtml(g.name)}</b><small>${(g.people||[]).length} personas · ${n} gasto${n===1?"":"s"} · ${money(groupTotalCents(g))}</small></span><span class="mamt"><span class="amt ${bal.cls}">${bal.text}</span></span></button>`;
 }).join("")+`</div>`:`<div class="panel empty-state">${ico("c-gift")}<p>Crea un grupo para los regalos de Navidad, un viaje o una cena: apuntas quién paga cada cosa y quién entra, y la app dice quién debe a quién.</p></div>`;
 list.querySelectorAll("[data-group]").forEach(b=>b.onclick=()=>goToSplitGroup(b.dataset.group));
}
function renderGroup(group){
 const mine=splitMe(group),people=group.people||[],order=people.map(p=>p.id),balances=groupBalances(group);
 const my=mine?personBreakdown(group,mine.id):{paidCents:0,shareCents:0,balanceCents:0},myBal=balanceText(my.balanceCents,true);
 el("splitTitle").textContent=group.name;
 el("splitSubtitle").textContent=`${people.map(p=>p.name).join(", ")}${group.link?.enabled?"":" · no se refleja en tus movimientos"}`;
 const card=(label,value,sub,cls="")=>`<div class="card"><div class="metric-label">${label}</div><div class="metric-value ${cls}">${value}</div><div class="metric-sub">${sub}</div></div>`;
 const n=(group.expenses||[]).length;
 el("splitCards").innerHTML=card("Total del grupo",money(groupTotalCents(group)),`${n} gasto${n===1?"":"s"}`)
  +card("Te toca",money(my.shareCents),"Tu parte de los gastos en los que entras")
  +card("Has pagado",money(my.paidCents),"Lo que has adelantado")
  +card("Tu saldo",my.balanceCents?money(Math.abs(my.balanceCents)):"0,00 €",myBal.text,my.balanceCents?myBal.cls:"");
 // Liquidación pendiente
 const pending=groupSettlement(group);
 el("splitSettle").innerHTML=pending.length?pending.map((t,i)=>`<div class="mitem static"><span class="mico ${t.to===mine?.id?"i":t.from===mine?.id?"g":"v"}">${ico("c-send")}</span><span class="mtext"><b>${escapeHtml(personName(group,t.from))} paga a ${escapeHtml(personName(group,t.to))}</b><small>${money(t.amountCents)}</small></span><button type="button" class="secondary small" data-pay="${i}">Marcar pagado</button></div>`).join("")
  :`<div class="empty">${n?"Todo está saldado.":"Añade el primer gasto y aquí verás quién debe a quién."}</div>`;
 el("splitSettle").querySelectorAll("[data-pay]").forEach(b=>b.onclick=()=>addPayment(pending[Number(b.dataset.pay)]));
 // Gastos
 const expenses=[...(group.expenses||[])].sort((a,b)=>String(b.date).localeCompare(String(a.date)));
 el("splitExpenses").innerHTML=expenses.length?expenses.map(e=>{
   const shares=expenseShares(e,order),ids=Object.keys(shares),everyone=ids.length===people.length;
   const who=!ids.length?"sin repartir":everyone?"entran todos":`entran ${ids.map(id=>personName(group,id)).join(", ")}`;
   const mineShare=mine?shares[mine.id]||0:0;
   return `<button type="button" class="mitem" data-expense="${escapeHtml(e.id)}"><span class="mico g">${ico("c-gift")}</span><span class="mtext"><b>${escapeHtml(e.description)}</b><small>${formatDate(e.date)} · pagó ${escapeHtml(personName(group,e.paidBy))} · ${escapeHtml(who)}</small></span><span class="mamt"><span class="amt">${money(e.amountCents)}</span><small class="munits">${mineShare?`tu parte ${money(mineShare)}`:"no entras"}</small></span></button>`;
 }).join(""):`<div class="empty">Todavía no hay gastos.</div>`;
 el("splitExpenses").querySelectorAll("[data-expense]").forEach(b=>b.onclick=()=>editExpense(b.dataset.expense));
 // Por persona: en qué entra cada uno
 el("splitPeople").innerHTML=people.map(p=>{
   const b=personBreakdown(group,p.id),bal=balanceText(balances[p.id]||0,!!p.me);
   return `<details class="split-person"><summary><span class="mico ${p.me?"i":"v"}">${ico("c-users")}</span><span class="mtext"><b>${escapeHtml(p.name)}${p.me?" (tú)":""}</b><small>Le toca ${money(b.shareCents)} · ha pagado ${money(b.paidCents)}</small></span><span class="amt ${bal.cls}">${bal.text}</span></summary>`
    +(b.items.length?`<ul>${b.items.map(i=>`<li><span>${escapeHtml(i.description)} <span class="muted">(${money(i.amountCents)}, pagó ${escapeHtml(personName(group,i.paidBy))})</span></span><span>${money(i.shareCents)}</span></li>`).join("")}</ul>`:`<ul><li><span>No entra en ningún gasto.</span><span></span></li></ul>`)+`</details>`;
 }).join("");
 // Pagos hechos
 const payments=[...(group.payments||[])].sort((a,b)=>String(b.date).localeCompare(String(a.date)));
 el("splitPayments").innerHTML=payments.length?payments.map(p=>`<div class="mitem static"><span class="mico v">${ico("c-send")}</span><span class="mtext"><b>${escapeHtml(personName(group,p.from))} → ${escapeHtml(personName(group,p.to))}</b><small>${formatDate(p.date)}</small></span><span class="mamt"><span class="amt">${money(p.amountCents)}</span></span>${iconBtn("danger",`data-delpay="${escapeHtml(p.id)}"`,"i-trash","Borrar pago")}</div>`).join("")
  :`<div class="empty">Aún no se ha apuntado ningún pago.</div>`;
 el("splitPayments").querySelectorAll("[data-delpay]").forEach(b=>b.onclick=()=>deletePayment(b.dataset.delpay));
 renderExpensePeople(group);
}

// ---------- Formulario de gasto ----------
function personOptions(group,selected){return (group.people||[]).map(p=>`<option value="${escapeHtml(p.id)}"${p.id===selected?" selected":""}>${escapeHtml(p.name)}${p.me?" (tú)":""}</option>`).join("")}
// Rellena «Lo pagó», «Quién entra» y los selectores de pago sin perder lo que el usuario ya tenía marcado.
function renderExpensePeople(group,expense){
 const box=el("sxPeople"),ids=(group.people||[]).map(p=>p.id);
 const known=new Set([...box.querySelectorAll("input")].map(i=>i.value));
 const checked=expense?new Set(Object.keys(expense.shares||{}).filter(id=>Number(expense.shares[id])>0)):new Set([...box.querySelectorAll("input:checked")].map(i=>i.value));
 box.innerHTML=(group.people||[]).map(p=>`<label class="split-switch"><span class="split-name">${escapeHtml(p.name)}${p.me?" (tú)":""}</span><input type="checkbox" role="switch" value="${escapeHtml(p.id)}"${checked.has(p.id)||(!expense&&!known.has(p.id))?" checked":""}><span class="split-track" aria-hidden="true"></span></label>`).join("");
 box.querySelectorAll("input").forEach(i=>i.onchange=updateExpenseHint);
 const keep=(id,fallback)=>{const sel=el(id),want=ids.includes(sel.value)?sel.value:fallback;sel.innerHTML=personOptions(group,want)};
 const mine=splitMe(group)?.id||ids[0]||"";
 if(expense)el("sxPaidBy").innerHTML=personOptions(group,expense.paidBy);else keep("sxPaidBy",mine);
 keep("spFrom",ids.find(id=>id!==mine)||mine);keep("spTo",mine);
 updateExpenseHint();
}
function updateExpenseHint(){
 const names=[...el("sxPeople").querySelectorAll("input:checked")].map(i=>i.closest("label").querySelector(".split-name").textContent.replace(/ \(tú\)$/,""));
 const n=names.length,cents=toCents(parseAmount(el("sxAmount").value)),base=Math.floor(cents/n),extra=cents%n;
 const list=a=>a.length>1?`${a.slice(0,-1).join(", ")} y ${a.at(-1)}`:a[0];
 el("sxHint").textContent=!n?"Activa al menos a una persona."
  :cents<=0?`Se reparte a partes iguales entre ${n===1?"una persona":`las ${n} personas`} activadas. Si el regalo es para alguien del grupo, desactívalo.`
  :n===1?`Todo le toca a ${names[0]}: ${money(cents)}.`
  :!extra?`A partes iguales entre ${n}: ${money(base)} cada uno.`
  :`Entre ${n} no sale exacto: ${list(names.slice(0,extra))} ${extra>1?"ponen":"pone"} ${money(base+1)} y ${list(names.slice(extra))} ${n-extra>1?"ponen":"pone"} ${money(base)}.`;
}
function resetExpenseForm(){
 editingExpenseId=null;
 el("sxDesc").value="";el("sxAmount").value="";el("sxDate").value=todayISO();
 el("sxPeople").innerHTML="";el("sxPaidBy").innerHTML="";
 el("splitExpenseTitle").textContent="Nuevo gasto compartido";el("saveSplitExpense").textContent="Añadir gasto";el("deleteSplitExpense").hidden=true;
 const group=openGroup();if(group)renderExpensePeople(group);
}
// El formulario de gasto es una hoja como la de los movimientos: se abre con el «+» o tocando un gasto.
let expenseSheetTimer=null,expenseSheetOpener=null;
function openExpenseSheet(){
 const sheet=el("splitExpenseSheet"),backdrop=el("splitSheetBackdrop");
 clearTimeout(expenseSheetTimer);expenseSheetOpener=document.activeElement;
 backdrop.hidden=false;sheet.hidden=false;document.body.style.overflow="hidden";sheet.scrollTop=0;
 void sheet.offsetHeight; // reflow para que la transición de entrada arranque desde display:none
 backdrop.classList.add("open");sheet.classList.add("open");
 if(!editingExpenseId)el("sxDesc").focus({preventScroll:true});
}
function closeExpenseSheet(){
 const sheet=el("splitExpenseSheet"),backdrop=el("splitSheetBackdrop");
 if(sheet.hidden)return;
 sheet.classList.remove("open");backdrop.classList.remove("open");document.body.style.overflow="";
 if(sheet.contains(document.activeElement))/** @type {HTMLElement} */(document.activeElement).blur();
 expenseSheetOpener?.focus?.({preventScroll:true});expenseSheetOpener=null;
 clearTimeout(expenseSheetTimer);
 expenseSheetTimer=setTimeout(()=>{sheet.hidden=true;backdrop.hidden=true;resetExpenseForm()},160);
}
// El «+» general, cuando se está en Gastos compartidos: gasto nuevo en el grupo abierto o, sin grupo, el alta de grupo.
export function splitAddAction(){
 if(openGroup()){resetExpenseForm();openExpenseSheet();return}
 if(splitsStatus!=="ready")return;
 toast(splitGroups.length?"Abre un grupo para añadirle un gasto, o crea uno nuevo":"Crea primero un grupo");
 el("splitGroupDetails").open=true;el("splitGroupDetails").scrollIntoView({behavior:"smooth",block:"start"});el("sgName").focus({preventScroll:true});
}
function editExpense(id){
 const group=openGroup(),e=group?.expenses?.find(x=>x.id===id);if(!e)return;
 editingExpenseId=id;
 el("sxDesc").value=e.description;el("sxAmount").value=String(fromCents(e.amountCents)).replace(".",",");el("sxDate").value=e.date;
 renderExpensePeople(group,e);
 el("splitExpenseTitle").textContent="Editar gasto";el("saveSplitExpense").textContent="Guardar cambios";el("deleteSplitExpense").hidden=false;
 openExpenseSheet();
}
// Si ya hay un movimiento apuntado con ese importe (a mano o por Apple Pay), se ofrece usarlo en vez de duplicarlo.
async function pickExistingMovement(group,type,cents,date,what){
 if(!group.link?.enabled)return "";
 const found=linkCandidates(type,fromCents(cents),date)[0];
 if(!found)return "";
 const use=await uiConfirm(`Ya tienes apuntado «${found.description}» del ${formatDate(found.date)} por ${euro.format(found.amount)}. ¿Es este ${what}?`,{title:"Movimiento ya apuntado",confirmText:"Sí, usar ese",cancelText:"No, crear otro"});
 return use?found.id:"";
}
async function saveExpense(){
 const group=openGroup();if(!group)return;
 const description=el("sxDesc").value.trim(),amountCents=toCents(parseAmount(el("sxAmount").value)),date=el("sxDate").value,paidBy=el("sxPaidBy").value;
 const ids=[...el("sxPeople").querySelectorAll("input:checked")].map(i=>i.value);
 if(!description||!date||!(amountCents>0))return uiError("Completa concepto, importe y fecha.");
 if(!paidBy)return uiError("Indica quién lo pagó.");
 if(!ids.length)return uiError("Marca al menos una persona que entre en el gasto.");
 const prev=editingExpenseId?group.expenses.find(e=>e.id===editingExpenseId):null,groupId=group.id,mine=splitMe(group)?.id;
 const expense={id:prev?.id||uuid(),date,description,amountCents,paidBy,shares:Object.fromEntries(ids.map(id=>[id,1]))};
 if(prev?.movementId&&paidBy===mine&&state.movements.some(m=>m.id===prev.movementId))expense.movementId=prev.movementId;
 else if(paidBy===mine&&!(prev&&prev.paidBy===mine)){const id=await pickExistingMovement(group,"Gasto",amountCents,date,"gasto");if(id)expense.movementId=id}
 const current=splitGroups.find(g=>g.id===groupId);if(!current)return;
 persistGroup({...current,expenses:prev?current.expenses.map(e=>e.id===prev.id?expense:e):[...(current.expenses||[]),expense]});
 toast(prev?"Gasto actualizado":`Gasto añadido: ${money(amountCents)}`);
 closeExpenseSheet();
}
async function deleteExpense(){
 const group=openGroup(),e=group?.expenses?.find(x=>x.id===editingExpenseId);if(!e)return;
 if(!(await uiConfirm("Los saldos del grupo se recalculan sin este gasto.",{title:`¿Borrar «${e.description}»?`,danger:true,confirmText:"Borrar"})))return;
 const current=splitGroups.find(g=>g.id===group.id);if(!current)return;
 persistGroup({...current,expenses:current.expenses.filter(x=>x.id!==e.id)});
 toast("Gasto borrado");closeExpenseSheet();
}

// ---------- Pagos ----------
async function addPayment({from,to,amountCents},date=todayISO()){
 const group=openGroup();if(!group)return;
 const mine=splitMe(group)?.id,payment={id:uuid(),date,from,to,amountCents},groupId=group.id;
 if(from===mine||to===mine){const id=await pickExistingMovement(group,from===mine?"Gasto":"Ingreso",amountCents,date,"pago");if(id)payment.movementId=id}
 const current=splitGroups.find(g=>g.id===groupId);if(!current)return;
 persistGroup({...current,payments:[...(current.payments||[]),payment]});
 toast(`Pago apuntado: ${personName(current,from)} → ${personName(current,to)}, ${money(amountCents)}`);
}
function saveManualPayment(){
 const from=el("spFrom").value,to=el("spTo").value,amountCents=toCents(parseAmount(el("spAmount").value)),date=el("spDate").value||todayISO();
 if(!from||!to||from===to)return uiError("Elige dos personas distintas.");
 if(!(amountCents>0))return uiError("Indica un importe válido.");
 el("spAmount").value="";el("splitPaymentDetails").open=false;
 addPayment({from,to,amountCents},date);
}
async function deletePayment(id){
 const group=openGroup(),p=group?.payments?.find(x=>x.id===id);if(!p)return;
 if(!(await uiConfirm(`${personName(group,p.from)} → ${personName(group,p.to)}, ${money(p.amountCents)}. Volverá a aparecer como pendiente.`,{title:"¿Borrar este pago?",danger:true,confirmText:"Borrar"})))return;
 const current=splitGroups.find(g=>g.id===group.id);if(!current)return;
 persistGroup({...current,payments:current.payments.filter(x=>x.id!==id)});
 toast("Pago borrado");
}

// ---------- Formulario de grupo ----------
function renderGroupPeople(){
 const group=editingGroupId?splitGroups.find(g=>g.id===editingGroupId):null;
 el("sgPeople").innerHTML=formPeople.map((p,i)=>{
   const locked=p.me||personInUse(group,p.id);
   return `<div class="split-person-row"><input data-person="${i}" value="${escapeHtml(p.name)}" placeholder="${p.me?"Tu nombre":"Nombre"}" autocomplete="off" aria-label="${p.me?"Tu nombre":`Persona ${i+1}`}">${p.me?"":`<button type="button" class="secondary small icon-btn" data-delperson="${i}" aria-label="Quitar persona" title="${locked?"Tiene gastos o pagos: no se puede quitar":"Quitar persona"}"${locked?" disabled":""}><svg class="ico" aria-hidden="true"><use href="#i-x"/></svg></button>`}</div>`;
 }).join("");
 el("sgPeople").querySelectorAll("[data-person]").forEach(i=>i.oninput=()=>{formPeople[Number(i.dataset.person)].name=i.value});
 el("sgPeople").querySelectorAll("[data-delperson]").forEach(b=>b.onclick=()=>{formPeople.splice(Number(b.dataset.delperson),1);renderGroupPeople()});
}
function renderGroupLinkFields(link){
 renderAccountSelect("sgAccount","sgAccountWrap",link?(link.accountId||NO_ACCOUNT):(defaultAccount()?.id||NO_ACCOUNT));
 const cats=state.categories.filter(c=>c.type==="Gasto").sort((a,b)=>a.name.localeCompare(b.name,"es"));
 const selected=cats.find(c=>c.id===link?.categoryId)||cats.find(c=>c.id===el("sgCategory").value)||cats.find(c=>/regalo/i.test(c.name))||cats[0];
 el("sgCategory").innerHTML=cats.map(c=>`<option value="${escapeHtml(c.id)}"${c===selected?" selected":""}>${escapeHtml(c.name)}</option>`).join("")||`<option value="">Sin categorías de gasto</option>`;
 el("sgLinkFields").hidden=!el("sgLink").checked;
}
function cancelGroupEdit(){
 editingGroupId=null;
 el("sgName").value="";el("sgLink").checked=true;
 formPeople=[{id:uuid(),name:"",me:true},{id:uuid(),name:""},{id:uuid(),name:""}];
 renderGroupPeople();renderGroupLinkFields(null);
 el("splitGroupFormTitle").textContent="Nuevo grupo";el("saveSplitGroup").textContent="Crear grupo";el("cancelSplitGroup").hidden=true;el("deleteSplitGroup").hidden=true;
 el("splitGroupDetails").open=false;
}
function editGroup(){
 const group=openGroup();if(!group)return;
 editingGroupId=group.id;
 el("sgName").value=group.name;el("sgLink").checked=!!group.link?.enabled;
 formPeople=(group.people||[]).map(p=>({...p}));
 renderGroupPeople();renderGroupLinkFields(group.link||null);
 el("splitGroupFormTitle").textContent="Editar grupo";el("saveSplitGroup").textContent="Guardar cambios";el("cancelSplitGroup").hidden=false;el("deleteSplitGroup").hidden=false;
 el("splitGroupDetails").hidden=false;el("splitGroupDetails").open=true;el("splitGroupDetails").scrollIntoView({behavior:"smooth",block:"start"});
}
function saveGroupForm(){
 const name=el("sgName").value.trim();
 const people=formPeople.map(p=>({...p,name:p.name.trim()})).filter(p=>p.name||p.me);
 if(!name)return uiError("Ponle un nombre al grupo.");
 if(!people[0]?.name)return uiError("Escribe tu nombre en la primera casilla.");
 if(people.length<2)return uiError("Añade al menos otra persona.");
 if(new Set(people.map(p=>p.name.toLowerCase())).size!==people.length)return uiError("Hay dos personas con el mismo nombre: distínguelas (p. ej. «Ana M.» y «Ana R.»).");
 const prev=editingGroupId?splitGroups.find(g=>g.id===editingGroupId):null;
 const missing=prev?(prev.people||[]).filter(p=>!people.some(x=>x.id===p.id)&&personInUse(prev,p.id)):[];
 if(missing.length)return uiError(`${missing.map(p=>p.name).join(", ")} tiene gastos o pagos apuntados: no se puede quitar.`);
 const enabled=el("sgLink").checked,link={enabled,accountId:el("sgAccountWrap").hidden?"":el("sgAccount").value,categoryId:el("sgCategory").value};
 const group={...(prev||{id:uuid(),createdAt:nowISO(),expenses:[],payments:[]}),name,people:people.map(p=>p.me?{id:p.id,name:p.name,me:true}:{id:p.id,name:p.name}),link};
 const isNew=!prev;
 persistGroup(group);
 toast(isNew?"Grupo creado":"Grupo actualizado");
 cancelGroupEdit();
 if(isNew)goToSplitGroup(group.id);
}
async function removeGroup(){
 const group=editingGroupId?splitGroups.find(g=>g.id===editingGroupId):null;if(!group)return;
 const created=state.movements.filter(m=>m.split?.groupId===group.id&&!m.split.adopted).length;
 const text=`Se borran sus gastos, pagos y saldos.${created?` También los ${created} movimiento${created===1?"":"s"} que creó en Movimientos; los que ya tenías apuntados se conservan.`:""} No se puede deshacer.`;
 if(!(await uiConfirm(text,{title:`¿Borrar el grupo «${group.name}»?`,danger:true,confirmText:"Borrar grupo"})))return;
 deleteGroup(group.id);syncGroupMovements(group.id,null);
 openGroupId=null;cancelGroupEdit();updateYearOptions();renderAll();toast("Grupo borrado");
}

// ---------- Compartir el resumen ----------
async function shareGroup(){
 const group=openGroup();if(!group)return;
 const text=groupSummaryText(group);
 if(navigator.share){
   try{await navigator.share({title:group.name,text});return}
   catch(err){if(err?.name==="AbortError")return}
 }
 try{await navigator.clipboard.writeText(text);toast("Resumen copiado: pégalo en WhatsApp")}
 catch{uiAlert(text,{title:"Resumen del grupo",icon:"info"})}
}

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initSplit(){
 onSplitsChange(renderSplit);
 el("splitBack").onclick=()=>{openGroupId=null;cancelGroupEdit();renderSplit();window.scrollTo({top:0})};
 el("splitShare").onclick=shareGroup;el("splitEdit").onclick=editGroup;
 document.querySelectorAll("[data-split-help]").forEach(b=>b.onclick=()=>{el("splitHelp").showModal();el("splitHelp").scrollTop=0});
 el("saveSplitExpense").onclick=saveExpense;el("closeSplitExpense").onclick=closeExpenseSheet;el("splitSheetBackdrop").onclick=closeExpenseSheet;el("addSplitExpense").onclick=splitAddAction;
 document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!el("splitExpenseSheet").hidden&&!window.Swal?.isVisible())closeExpenseSheet()});
 el("deleteSplitExpense").onclick=deleteExpense;
 el("sxAmount").addEventListener("input",updateExpenseHint);
 el("sxAll").onclick=()=>{el("sxPeople").querySelectorAll("input").forEach(i=>{i.checked=true});updateExpenseHint()};
 el("sxNone").onclick=()=>{el("sxPeople").querySelectorAll("input").forEach(i=>{i.checked=false});updateExpenseHint()};
 el("saveSplitPayment").onclick=saveManualPayment;
 el("sgAddPerson").onclick=()=>{formPeople.push({id:uuid(),name:""});renderGroupPeople();[...el("sgPeople").querySelectorAll("input")].at(-1)?.focus()};
 el("sgLink").onchange=()=>{el("sgLinkFields").hidden=!el("sgLink").checked};
 el("saveSplitGroup").onclick=saveGroupForm;el("cancelSplitGroup").onclick=cancelGroupEdit;el("deleteSplitGroup").onclick=removeGroup;
 el("spDate").value=todayISO();
 cancelGroupEdit();
}
