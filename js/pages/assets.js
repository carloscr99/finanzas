// Página Patrimonio: cuentas, fondos, depósitos, traspasos y vencimientos.
import { state } from "../app-state.js";
import { assetMarketConfig, currentAccountValue, isCurrentAccount, isDebt, isInvestmentAsset, isValidIsin, movementAccounts } from "../core/accounts.js";
import { addMonthsISO, inTimeText, monthStartISO, todayISO } from "../core/dates.js";
import { escapeHtml, euro, fmtRate, formatDate, intFmt } from "../core/format.js";
import { SAVINGS_TAX, assetInterestRate, averageRate, netRate, parseRate, rateChanges, supportsInterest, supportsMaturity } from "../core/interest.js";
import { upcomingEvents } from "../core/recurring.js";
import { uuid } from "../core/state.js";
import { formatDateTime, latestPortfolioReference, markDataUpdate, nowISO } from "../data/meta.js";
import { saveState } from "../data/persistence.js";
import { assetAnnualizedReturn, assetAverageCost, assetDisplayUnits, assetHoldingDays, assetInvestmentMovements, assetPriceSeries, assetTotalReturn, assetUnitLabel, defaultAccount, movementUnitsInfo, portfolioTotals, pricePeriods, resetAccountSelect, setAccountReference, sliceByPeriod } from "../data/portfolio.js";
import { updateMarketPrices } from "../data/prices.js";
import { renderReconcile, reportBalanceDifference } from "./reconcile.js";
import { drawAssetPriceChart } from "../ui/charts.js";
import { fitDialogToViewport, swalBase, uiAlert, uiConfirm, uiError, uiSelect } from "../ui/dialogs.js";
import { el, toast } from "../ui/dom.js";
import { applyIconChoice, assetIconId, assetIconSvg, chooseAssetIcon, pickIcon } from "../ui/icon-picker.js";
import { currentPage, showPage } from "../ui/navigation.js";
import { renderAll } from "../ui/render.js";

// Icono elegido para el activo que se está creando (null = automático: categoría, nombre o tipo).
let newAssetIcon=null;
function renderNewAssetIcon(){el("aIconBtn").innerHTML=assetIconSvg({name:el("aName").value,type:el("aType").value,...(newAssetIcon||{})},"ico")}
async function chooseNewAssetIcon(){
 const draft={name:el("aName").value,type:el("aType").value,...(newAssetIcon||{})};
 const choice=await pickIcon("Icono del nuevo activo",assetIconId(draft),!!newAssetIcon);if(!choice)return;
 newAssetIcon=choice==="auto"?null:choice;renderNewAssetIcon();
}
// ---------- Traspasos entre cuentas (no son ingreso, gasto ni inversión) ----------
function transferableAssets(){return state.assets.filter(a=>!assetMarketConfig(a))}
function applyTransferToAsset(a,delta){
 if(isCurrentAccount(a)){a.refBalance=Number(a.refBalance||0)+delta;a.value=currentAccountValue(a);a.invested=a.value}
 else if(isDebt(a)){a.value=Math.max(0,Number(a.value||0)-delta)} // traspasar dinero a una deuda la reduce; desde una deuda, la aumenta
 else{a.value=Number(a.value||0)+delta;a.invested=Math.max(0,Number(a.invested||0)+delta)}
 a.updatedAt=todayISO();
}
export function renderTransferForm(){
 const opts=transferableAssets().map(a=>`<option value="${a.id}">${escapeHtml(a.name)} (${euro.format(a.value||0)})</option>`).join("");
 ["tFrom","tTo"].forEach(id=>{const sel=el(id),cur=sel.value;sel.innerHTML=opts||`<option value="">Añade primero cuentas en Patrimonio</option>`;if(cur&&[...sel.options].some(o=>o.value===cur))sel.value=cur});
 if(el("tTo").options.length>1&&el("tTo").value===el("tFrom").value)el("tTo").selectedIndex=1;
 if(!el("tDate").value)el("tDate").value=todayISO();
 const rows=[...(state.transfers||[])].sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt.localeCompare(a.createdAt)).slice(0,8);
 const name=id=>state.assets.find(a=>a.id===id)?.name||"(cuenta borrada)";
 el("transferList").innerHTML=rows.length?`<h3>Últimos traspasos</h3>`+rows.map(t=>`<div class="chip" style="width:100%;justify-content:space-between;margin-bottom:6px"><span>${formatDate(t.date)} · ${escapeHtml(name(t.fromId))} → ${escapeHtml(name(t.toId))}</span><b>${euro.format(t.amount)}</b></div>`).join(""):"";
}
async function doTransfer(){
 const fromId=el("tFrom").value,toId=el("tTo").value,amount=Number(el("tAmount").value),date=el("tDate").value||todayISO();
 const from=state.assets.find(a=>a.id===fromId),to=state.assets.find(a=>a.id===toId);
 if(!from||!to)return uiError("Elige la cuenta de origen y la de destino.");
 if(from.id===to.id)return uiError("Origen y destino no pueden ser la misma cuenta.");
 if(!Number.isFinite(amount)||amount<=0)return uiError("Indica un importe válido.");
 if(!(await uiConfirm(`${euro.format(amount)} de ${from.name} a ${to.name}. No cuenta como ingreso, gasto ni inversión.`,{title:"¿Registrar traspaso?",confirmText:"Traspasar"})))return;
 applyTransferToAsset(from,-amount);applyTransferToAsset(to,amount);
 state.transfers=state.transfers||[];state.transfers.push({id:uuid(),date,fromId,toId,amount,createdAt:nowISO()});
 if(state.transfers.length>200)state.transfers=state.transfers.slice(-200);
 el("tAmount").value="";markDataUpdate("portfolio");saveState({notify:true});renderAll();toast("Traspaso registrado");
}

function addAsset(){
 const name=el("aName").value.trim(),type=el("aType").value,value=Number(el("aValue").value||0),invested=el("aInvested").value===""?0:Number(el("aInvested").value),units=el("aUnits").value===""?0:Number(el("aUnits").value),isin=el("aIsin").value.trim().toUpperCase(),interestRate=parseRate(el("aRate").value),maturityDate=el("aMaturity").value;
 if(interestRate===null)return uiError("El interés anual debe ser un porcentaje entre 0 y 100 (p. ej. 2,5).");
 if(!name||!Number.isFinite(value)||(value<0&&(units>0||isin||!/^(Cuenta|Efectivo|Otro)/i.test(type)))||!Number.isFinite(invested)||invested<0||!Number.isFinite(units)||units<0)return uiError("Completa los datos correctamente.");
 if(isin&&!isValidIsin(isin))return uiError(`El ISIN «${isin}» no es válido: revisa que tenga 12 caracteres (p. ej. LU0996182563).`);
 const asset={id:uuid(),name,type,value,invested,units,isin,createdAt:todayISO()};applyIconChoice(asset,newAssetIcon);
 if(interestRate>0&&supportsInterest(asset))asset.interestRate=interestRate;
 if(maturityDate&&supportsMaturity(asset))asset.maturityDate=maturityDate;
 if(isCurrentAccount(asset))setAccountReference(asset,value,todayISO());
 state.assets.push(asset);["aName","aValue","aInvested","aUnits","aIsin","aRate","aMaturity"].forEach(id=>el(id).value="");newAssetIcon=null;renderNewAssetIcon();markDataUpdate("portfolio");saveState();renderAll();
 updateMarketPrices(false).then(res=>{
   // ISIN que aún no está en prices.json: la tarea automática de cotizaciones lo descubre en Firestore y lo añade.
   if(isin&&res?.missing?.includes(asset))uiAlert(`El ISIN ${isin} todavía no está en las cotizaciones. Se añadirá solo en la próxima actualización automática (dos veces al día) y desde entonces su precio se actualizará como el de los demás fondos.`,{icon:"info",title:"Cotización pendiente"});
 });
}
async function editAsset(id){
 const asset=state.assets.find(a=>a.id===id);if(!asset)return;
 const initialName=asset.name,isAccount=isCurrentAccount(asset),hasUnits=Number(asset.units)>0,invest=isInvestmentAsset(asset),withRate=supportsInterest(asset);
 const initialRate=assetInterestRate(asset)?String(assetInterestRate(asset)).replace(".",","):"";
 const pending=withRate?rateChanges(asset):[];
 const withAuto=withRate&&!isAccount,initialAuto=!!asset.interestAuto,withMaturity=supportsMaturity(asset),initialMaturity=asset.maturityDate||"";
 const label=isAccount?"Saldo real de hoy":hasUnits?"Precio por participación o título":"Valor actual";
 const initialAmount=isAccount?currentAccountValue(asset).toFixed(2):String((hasUnits?asset.unitPrice:asset.value)??"");
 const fmt=(v,d)=>String(Math.round(Number(v||0)*10**d)/10**d).replace(".",",");
 const num=t=>{const x=String(t).trim();const n=Number(x.replace(",","."));return x!==""&&Number.isFinite(n)&&n>=0?n:null};
 const unitName=assetUnitLabel(asset,true),UnitName=unitName[0].toUpperCase()+unitName.slice(1);
 // Fondos y cripto: además del nombre y el precio se cuadran las participaciones y lo aportado con los del bróker.
 const readValues=(nameInput,amountInput,unitsInput,investedInput,rateInput,autoInput,maturityInput,newRateInput,newRateFromInput,dropInput)=>{
   const name=nameInput.trim(),text=amountInput.trim();
   if(!name)return "Escribe un nombre para el activo.";
   const out={name};
   if(withRate&&rateInput!==undefined&&String(rateInput).trim()!==initialRate){
     const r=parseRate(rateInput);if(r===null)return "El interés anual debe ser un porcentaje entre 0 y 100 (p. ej. 2,5).";
     out.rate=r;
   }
   // Cambio de interés con fecha: «a partir del día X el interés será Y» (X puede ser pasado o futuro).
   const newRateText=String(newRateInput??"").trim(),newRateFrom=String(newRateFromInput??"").trim();
   if(withRate&&(newRateText||newRateFrom)){
     if(!newRateText||!newRateFrom)return "Para un cambio de interés indica el nuevo interés y la fecha desde la que se aplica.";
     const r=parseRate(newRateText);if(r===null)return "El nuevo interés debe ser un porcentaje entre 0 y 100 (p. ej. 2,5).";
     out.change={from:newRateFrom,rate:r};
   }
   if(withRate&&dropInput?.length)out.drop=dropInput;
   if(withAuto&&autoInput!==undefined&&!!autoInput!==initialAuto)out.auto=!!autoInput;
   if(withMaturity&&maturityInput!==undefined&&maturityInput!==initialMaturity)out.maturity=maturityInput;
   if(text!==initialAmount){
     const amount=Number(text.replace(",","."));
     if(!text||!Number.isFinite(amount)||(!isAccount&&hasUnits&&amount<0))return "Indica un importe válido.";
     out.amount=amount;
   }
   if(invest){
     const u=num(unitsInput),i=num(investedInput);
     if(u===null||i===null)return "Indica participaciones y aportado válidos.";
     if(Math.abs(u-Number(asset.units||0))>1e-9)out.units=u;
     if(Math.abs(i-Number(asset.invested||0))>0.004)out.invested=i;
   }
   return out;
 };
 const S=swalBase();
 let values;
 if(S){
   const editorEvents=new AbortController();
   const {signal}=editorEvents;
   const result=await S.fire({title:"Editar activo",showCancelButton:true,confirmButtonText:"Guardar",cancelButtonText:"Cancelar",
     customClass:{htmlContainer:"asset-edit-scroll"},
     html:`<div class="asset-edit-fields">
       <div><label for="editAssetName">Nombre</label><input id="editAssetName" value="${escapeHtml(initialName)}"></div>
       <div><label for="editAssetAmount">${label}</label><input id="editAssetAmount" inputmode="decimal" value="${escapeHtml(initialAmount)}"></div>
       ${invest?`<div><label for="editAssetUnits">${UnitName}</label><input id="editAssetUnits" inputmode="decimal" value="${fmt(asset.units,8)}"></div>
       <div><label for="editAssetInvested">Aportado (€)</label><input id="editAssetInvested" inputmode="decimal" value="${fmt(asset.invested,2)}"></div>`:""}
       ${withRate?`<div><label for="editAssetRate">Interés anual (%)</label><input id="editAssetRate" inputmode="decimal" placeholder="Sin interés" value="${escapeHtml(initialRate)}"></div>`:""}
       ${withRate?`<div class="asset-edit-pair"><div><label for="editAssetNewRate">Nuevo interés (%)</label><input id="editAssetNewRate" inputmode="decimal" placeholder="Ej. 2,1"></div>
       <div><label for="editAssetNewRateFrom">A partir del</label><input id="editAssetNewRateFrom" type="date"></div>
       <small class="muted">Solo si el interés cambia en una fecha concreta: los intereses de ese mes se calculan con cada tipo por sus días.</small></div>
       ${pending.map(c=>`<label class="asset-edit-check"><input type="checkbox" data-rate-drop="${escapeHtml(c.from)}"> Quitar el cambio al ${fmtRate(c.rate)} desde el ${formatDate(c.from)}</label>`).join("")}`:""}
       ${withMaturity?`<div><label for="editAssetMaturity">Vence el</label><input id="editAssetMaturity" type="date" value="${escapeHtml(initialMaturity)}"></div>`:""}
       ${withAuto?`<label class="asset-edit-check"><input type="checkbox" id="editAssetAuto"${initialAuto?" checked":""}> Sumar los intereses al saldo cada mes (estimados, ya con el ${SAVINGS_TAX} % de IRPF descontado)</label>`:""}
     </div>`,
     didOpen:popup=>{
       const scrollArea=popup.querySelector(".asset-edit-scroll");
       const keepFieldVisible=()=>{
         const field=document.activeElement;
         if(!popup.parentElement?.classList.contains("dialog-keyboard-open")||!field?.matches("input")||!scrollArea.contains(field))return;
         const gap=6,bounds=scrollArea.getBoundingClientRect();
         const group=field.closest(".asset-edit-fields > *").getBoundingClientRect();
         const visible=group.height<=scrollArea.clientHeight-2*gap?group:field.getBoundingClientRect();
         if(visible.bottom>bounds.bottom-gap)scrollArea.scrollTop+=visible.bottom-bounds.bottom+gap;
         else if(visible.top<bounds.top+gap)scrollArea.scrollTop+=visible.top-bounds.top-gap;
       };
       scrollArea.addEventListener("focusin",keepFieldVisible,{signal});
       scrollArea.addEventListener("input",keepFieldVisible,{signal});
       fitDialogToViewport(popup,signal,keepFieldVisible);
     },
     didDestroy:()=>editorEvents.abort(),
     preConfirm:()=>{
       const result=readValues(el("editAssetName").value,el("editAssetAmount").value,el("editAssetUnits")?.value,el("editAssetInvested")?.value,el("editAssetRate")?.value,el("editAssetAuto")?.checked,el("editAssetMaturity")?.value,
         el("editAssetNewRate")?.value,el("editAssetNewRateFrom")?.value,[...document.querySelectorAll("[data-rate-drop]:checked")].map(i=>i.dataset.rateDrop));
       if(typeof result==="string"){Swal.showValidationMessage(result);return false}
       return result;
     }});
   if(!result.isConfirmed)return;
   values=result.value;
 }else{
   const name=prompt("Nombre del activo",initialName);if(name===null)return;
   const amount=prompt(label,initialAmount);if(amount===null)return;
   values=readValues(name,amount,fmt(asset.units,8),fmt(asset.invested,2));
   if(typeof values==="string")return uiError(values);
 }
 const current=state.assets.find(a=>a.id===id);if(!current)return;
 const {name,amount,units,invested,rate,auto,maturity,change,drop}=values,nameChanged=name!==initialName&&name!==current.name;
 if(!nameChanged&&amount===undefined&&units===undefined&&invested===undefined&&rate===undefined&&auto===undefined&&maturity===undefined&&!change&&!drop)return;
 if(maturity!==undefined){if(maturity)current.maturityDate=maturity;else delete current.maturityDate}
 if(rate!==undefined||change||drop){
   let list=rateChanges(current);
   // Corregir el interés a mano lo deja como el de siempre: solo se conservan los cambios futuros.
   if(rate!==undefined){if(rate>0)current.interestRate=rate;else delete current.interestRate;list=list.filter(c=>c.from>todayISO())}
   if(drop)list=list.filter(c=>!drop.includes(c.from));
   if(change)list=[...list.filter(c=>c.from!==change.from),change];
   if(list.length)current.rateChanges=list.map(c=>({from:c.from,rate:Number(c.rate)})).sort((x,y)=>x.from<y.from?-1:1);else delete current.rateChanges;
 }
 if(auto!==undefined){
   if(auto){current.interestAuto=true;current.interestAccruedTo=monthStartISO(todayISO())}
   else{delete current.interestAuto;delete current.interestAccruedTo;delete current.interestEstimated}
 }
 if((amount!==undefined||units!==undefined)&&(isCurrentAccount(current)!==isAccount||(!isAccount&&(Number(current.units)>0)!==hasUnits))){
   return uiError("El activo ha cambiado. Vuelve a abrir la edición.");
 }
 if(nameChanged){
   current.previousNames=[...new Set([...(current.previousNames||[]),current.name])];
   current.name=name;
 }
 if(units!==undefined){
   // Las compras con participaciones aún estimadas se dan por buenas para que no vuelvan a mover el total.
   state.movements.filter(m=>m.assetId===id&&m.unitsEstimated).forEach(m=>{delete m.unitsEstimated});
   current.units=units;
   if(Number(current.unitPrice)>0)current.value=units*Number(current.unitPrice);
 }
 if(invested!==undefined)current.invested=invested;
 let balanceCheck=null;
 if(amount!==undefined){
   if(isAccount){const before=currentAccountValue(current);setAccountReference(current,amount,todayISO());balanceCheck=[current,before,amount]}
   else{
     if(hasUnits)current.unitPrice=amount;
     current.value=hasUnits?Number(current.units)*amount:amount;
     current.updatedAt=todayISO();current.priceSource="Manual";
     // El saldo real manda: se reinician los intereses estimados y el próximo se suma el día 1 que viene.
     delete current.interestEstimated;if(current.interestAuto)current.interestAccruedTo=monthStartISO(todayISO());
   }
 }
 markDataUpdate("portfolio");saveState({notify:true});renderAll();
 if(balanceCheck)reportBalanceDifference(...balanceCheck);else toast("Activo actualizado");
}
// Mini-gráfico de la fila: la cotización del último año resumida en unos 24 puntos, sin ejes. En gris, porque el color lo lleva la rentabilidad.
function sparklineSvg(asset,cls=""){
 const all=assetPriceSeries(asset);if(all.length<2)return "";
 const year=sliceByPeriod(all,365),step=Math.max(1,Math.ceil(year.length/24)),last=year.length-1;
 const s=year.filter((_,i)=>(last-i)%step===0),W=44,H=24,prices=s.map(p=>p.price),min=Math.min(...prices),range=(Math.max(...prices)-min)||1;
 const pts=s.map((p,i)=>`${(i/(s.length-1)*W).toFixed(1)},${(H-2-(p.price-min)/range*(H-4)).toFixed(1)}`).join(" ");
 return `<svg class="asset-spark${cls}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
function renderAssetGroups(grid){
 const transfer=el("transferDetails");
 const transferFocus=transfer.contains(document.activeElement)?document.activeElement:null;
 if(grid.contains(transfer))grid.after(transfer);
 const groups={"Cuentas y liquidez":[],"Inversiones":[],"Deudas":[]};
 for(const asset of state.assets){
   const group=isDebt(asset)?"Deudas":isInvestmentAsset(asset)||["Fondo","Cripto","Oro"].includes(asset.type)?"Inversiones":"Cuentas y liquidez";
   groups[group].push(asset);
 }
 grid.innerHTML=Object.entries(groups).filter(([,assets])=>assets.length).map(([name,assets])=>`
   <section class="panel asset-group${name==="Cuentas y liquidez"?" asset-liquidity":""}"><h3>${name}</h3>
   ${assets.map(a=>`<button type="button" class="asset-row" data-asset-detail="${escapeHtml(a.id)}">
     <span class="asset-row-icon">${assetIconSvg(a)}</span>
     <span><b>${escapeHtml(a.name)}</b><small>${escapeHtml(a.type)}${assetInterestRate(a)?` · ${fmtRate(assetInterestRate(a))}`:""}${a.maturityDate&&supportsMaturity(a)?` · vence ${formatDate(a.maturityDate)}`:""}${name==="Inversiones"?sparklineSvg(a," asset-spark-inline"):""}</small></span>
     <span class="asset-row-end">${name==="Inversiones"?sparklineSvg(a):""}<span><strong class="${isDebt(a)?"negative":""}">${isDebt(a)?"−":""}${euro.format(a.value)}</strong>${
       name==="Inversiones"&&assetTotalReturn(a)!==null?`<small class="${assetTotalReturn(a)<0?"negative":"positive"}">${signedPct(assetTotalReturn(a))}</small>`:""}</span></span>
     <svg class="ico sm" aria-hidden="true"><use href="#i-caret-right"/></svg>
   </button>`).join("")}</section>`).join("")||'<div class="empty">No has añadido activos.</div>';
 grid.querySelector(".asset-liquidity")?.append(transfer);
 transferFocus?.focus({preventScroll:true});
 grid.querySelectorAll("[data-asset-detail]").forEach(button=>{
   button.onclick=()=>showAssetDetail(button.dataset.assetDetail);
 });
}
const signedPct=v=>`${v>=0?"+":"−"}${Math.abs(v*100).toFixed(2).replace(".",",")} %`;
// Periodo elegido en el gráfico de precio de la ficha; se conserva al pasar de un activo a otro.
let assetPricePeriod="1M";
const BUYS_SHOWN=5;
// Gráfico de precio de la ficha: cabecera con el cambio del periodo, la línea y los botones de periodo.
function drawAssetPrice(asset){
 const box=el("assetPrice");if(!box)return;
 const all=assetPriceSeries(asset),periods=pricePeriods(all);
 const period=periods.find(p=>p.key===assetPricePeriod)||periods[periods.length-1],series=sliceByPeriod(all,period.days);
 const first=series[0],last=series[series.length-1],change=(last.price-first.price)/first.price;
 el("assetPriceNow").textContent=euro.format(last.price);
 const ch=el("assetPriceChange");ch.textContent=`${signedPct(change)} desde el ${formatDate(first.date)}`;ch.className=change<0?"negative":"positive";
 box.querySelectorAll("[data-price-period]").forEach(b=>{const on=b.dataset.pricePeriod===period.key;b.classList.toggle("active",on);b.setAttribute("aria-pressed",String(on))});
 box.querySelector(".chart-box").hidden=!drawAssetPriceChart("assetPriceChart",series);
}
function assetPriceHtml(asset){
 const periods=pricePeriods(assetPriceSeries(asset));if(!periods.length)return "";
 return `<section class="asset-price" id="assetPrice">
   <div class="asset-price-head"><small>Cotización por ${assetUnitLabel(asset)==="BTC"?"BTC":String(asset.type)==="Fondo"?"participación":"título"}</small><strong id="assetPriceNow"></strong><span id="assetPriceChange"></span></div>
   <div class="chart-box"><canvas id="assetPriceChart" role="img" aria-label="Evolución de la cotización de ${escapeHtml(asset.name)}"></canvas></div>
   <div class="seg" role="group" aria-label="Periodo del gráfico">${periods.map(p=>`<button type="button" data-price-period="${p.key}">${p.key}</button>`).join("")}</div>
 </section>`;
}
// Aportaciones al activo, de la más reciente a la más antigua, con lo que ha rentado cada una a la cotización actual.
function assetBuysHtml(asset){
 const movs=assetInvestmentMovements(asset).reverse();if(!movs.length)return "";
 const price=Number(asset.unitPrice||0);
 const rows=movs.map((m,i)=>{
   const amount=Number(m.amount),units=m.assetId===asset.id?Number(m.units)||0:0,info=movementUnitsInfo(m);
   const ret=units>0&&price>0&&amount>0?(units*price-amount)/amount:null;
   const now=units*price,gain=now-amount;
   return `<li${i>=BUYS_SHOWN?" hidden":""}><div><b>${formatDate(m.date)}</b><b>${euro.format(amount)}</b></div>
     ${info?`<small>Compraste ${escapeHtml(info.text)}${units>0?` a ${euro.format(amount/units)} cada una`:""}</small>`:""}
     ${ret===null?"":`<small class="${ret<0?"negative":"positive"}">Hoy valen ${euro.format(now)} · ${gain<0?"−":"+"}${euro.format(Math.abs(gain))} (${signedPct(ret)})</small>`}</li>`;
 }).join("");
 return `<section class="asset-buys"><h3>Tus aportaciones <small>${intFmt.format(movs.length)}</small></h3>
   <p class="asset-detail-source">Lo que pusiste cada vez y lo que vale hoy esa compra con la cotización actual.</p><ul>${rows}</ul>
   ${movs.length>BUYS_SHOWN?`<button type="button" class="secondary small" data-more-buys>Ver las ${intFmt.format(movs.length)}</button>`:""}</section>`;
}
function showAssetDetail(id){
 const asset=state.assets.find(a=>a.id===id);
 if(!asset)return;
 const detail=el("assetDetail"),key=escapeHtml(id),name=escapeHtml(asset.name);
 const debt=isDebt(asset),account=isCurrentAccount(asset),units=Number(asset.units||0),price=Number(asset.unitPrice||0);
 const gain=Number(asset.value)-Number(asset.invested||0),irr=assetAnnualizedReturn(asset),tot=assetTotalReturn(asset),unit=assetUnitLabel(asset,true);
 const metric=(label,value,cls="")=>`<div><small>${label}</small><strong class="${cls}">${value}</strong></div>`;
 const changeClass=value=>value<0?"negative":"positive";
 const priceChart=account||debt?"":assetPriceHtml(asset),avgCost=assetAverageCost(asset);
 const source=debt?["Pendiente de pagar. Resta del patrimonio neto. Puedes registrar un pago con un traspaso hacia esta deuda."]:account
   ?[`Saldo calculado desde la referencia de ${euro.format(asset.refBalance||0)} del ${formatDate(asset.refDate)}, más los movimientos posteriores.`]
   :[
     price>0&&!priceChart?`Cotización: ${euro.format(price)} por unidad`:"",
     [asset.priceSource?`Fuente: ${escapeHtml(asset.priceSource)}`:"",asset.updatedAt?formatDate(asset.updatedAt):""].filter(Boolean).join(" · ")
   ].filter(Boolean);
 if(!account&&!debt&&irr===null&&!units&&assetInvestmentMovements(asset).length){
   source.push("Las aportaciones registradas no cuadran con el capital aportado.");
 }
 const eligible=movementAccounts().includes(asset),isDefault=eligible&&asset.id===defaultAccount()?.id;
 detail.dataset.assetId=id;
 detail.innerHTML=`<div class="sheet-handle" aria-hidden="true"></div>
   <header class="asset-detail-head">
     <button type="button" class="asset-row-icon icon-btn" data-iconasset="${key}" aria-label="Cambiar icono">${assetIconSvg(asset)}</button>
     <div><h2 id="assetDetailName">${name}</h2><button type="button" class="badge" data-typeasset="${key}" title="Cambiar tipo">${escapeHtml(asset.type)}</button></div>
     <button type="button" class="icon-btn" data-close-asset aria-label="Cerrar" autofocus><svg class="ico sm" aria-hidden="true"><use href="#i-x"/></svg></button>
   </header>
   <div class="metric-label">${debt?"Pendiente de pagar":account?"Saldo actual":"Valor actual"}</div>
   <div class="asset-detail-total ${debt?"negative":""}">${debt?"−":""}${euro.format(asset.value)}</div>
   ${priceChart}
   ${account||debt?"":`<div class="asset-detail-metrics">
     ${metric("Aportado",euro.format(asset.invested||0))}
     ${metric("Diferencia",euro.format(gain),changeClass(gain))}
     ${units>0||isInvestmentAsset(asset)?metric(unit[0].toUpperCase()+unit.slice(1),assetDisplayUnits(units,unit==="BTC"?8:6)):""}
     ${avgCost===null?"":metric("Coste medio",euro.format(avgCost))}
     ${metric("Rentabilidad",tot===null?"—":`${tot>=0?"+":""}${(tot*100).toFixed(2).replace(".",",")} %`,tot===null?"":changeClass(tot))}
     ${irr!==null&&assetHoldingDays(asset)>=365?metric("Anualizada",`${(irr*100).toFixed(2).replace(".",",")} %`,changeClass(irr)):""}
   </div>`}
   ${source.length?`<p class="asset-detail-source">${source.join("<br>")}</p>`:""}
   ${assetInterestRate(asset)||(supportsInterest(asset)&&rateChanges(asset).length)?(()=>{const r=assetInterestRate(asset),v=Math.max(0,Number(asset.value||0));
     const today=todayISO(),m0=monthStartISO(today),avg=averageRate(asset,m0,addMonthsISO(m0,1,1));
     const extra=[Math.abs(avg-r)>1e-9?`Este mes el interés cambia: se calcula con cada tipo por sus días (media del mes ${fmtRate(avg)}, ≈ ${euro.format(v*netRate(avg)/1200)} netos).`:"",
       ...rateChanges(asset).filter(c=>c.from>today).map(c=>`Desde el ${formatDate(c.from)}: ${fmtRate(c.rate)} anual (≈ ${euro.format(v*netRate(Number(c.rate))/1200)} netos al mes).`)].filter(Boolean).map(t=>`<br>${t}`).join("");
     return `<p class="asset-detail-source">Interés: ${fmtRate(r)} anual · ≈ ${euro.format(v*netRate(r)/1200)} netos al mes (${euro.format(v*r/1200)} brutos, menos el ${SAVINGS_TAX} % de IRPF) con el saldo actual.<br>${
       asset.interestAuto?`Se suman solos al saldo cada día 1 (estimados)${Number(asset.interestEstimated)>0?` · +${euro.format(asset.interestEstimated)} desde la última actualización manual`:""}.`
       :isCurrentAccount(asset)?"":"No se suman solos: actívalo en «Editar activo» si la cuenta los abona cada mes."}${extra}</p>`})():""}
   ${asset.maturityDate&&supportsMaturity(asset)?`<p class="asset-detail-source">${asset.maturityDate<todayISO()?"Venció":"Vence"} el ${formatDate(asset.maturityDate)} (${inTimeText(asset.maturityDate)}). Te aviso por push 7 días antes y ese mismo día.</p>`:""}
   ${isDefault?'<p class="asset-detail-source">Cuenta por defecto de los nuevos movimientos</p>':""}
   ${account||debt?"":assetBuysHtml(asset)}
   <div class="asset-detail-actions">
     <button type="button" class="primary" data-editasset="${key}">Editar activo</button>
     ${eligible&&!isDefault?`<button type="button" class="secondary" data-defacc="${key}">Usar por defecto</button>`:""}
     ${account?`<button type="button" class="secondary" data-reconcile="${key}">Cuadrar con extracto</button>`:""}
     <button type="button" class="danger" data-delasset="${key}">Eliminar activo</button>
   </div>`;
 detail.querySelector("[data-close-asset]").onclick=()=>detail.close();
 detail.querySelectorAll("[data-price-period]").forEach(b=>{b.onclick=()=>{assetPricePeriod=b.dataset.pricePeriod;drawAssetPrice(asset)}});
 detail.querySelector("[data-more-buys]")?.addEventListener("click",e=>{detail.querySelectorAll(".asset-buys li[hidden]").forEach(li=>{li.hidden=false});e.currentTarget.remove()});
 detail.querySelector("[data-reconcile]")?.addEventListener("click",()=>{detail.close();showPage("reconcile");el("rcAccount").value=id;renderReconcile()});
 bindAssetActions(detail,async action=>{
   detail.close();
   await action();
   if(currentPage==="assets")showAssetDetail(id);
 });
 if(!detail.open)detail.showModal();
 drawAssetPrice(asset);
}
export function renderAssets(){
 const {nw:total,invested,gain,liquidity,invValue,debts}=portfolioTotals(),portfolioRef=latestPortfolioReference();
 el("assetSplit").textContent=state.assets.length?`${euro.format(liquidity)} en cuentas y otros · ${euro.format(invValue)} en fondos${debts>0?` − ${euro.format(debts)} de deudas`:""}`:"—";
 el("assetTotal").classList.toggle("negative",total<0);
 el("assetTotal").textContent=euro.format(total);el("assetInvested").textContent=euro.format(invested);el("assetGain").textContent=euro.format(gain);el("assetGain").classList.toggle("negative",gain<0);el("assetGain").classList.toggle("positive",gain>=0);
 el("assetLastUpdate").textContent=portfolioRef?`Actualizado ${formatDateTime(portfolioRef)}`:(state.assets.length?"Pendiente de registrar actualización":"Sin patrimonio");
 el("assetCountSummary").textContent=`${intFmt.format(state.assets.length)} ${state.assets.length===1?"activo":"activos"}`;
 const grid=el("assetGrid"),detail=el("assetDetail");
 renderAssetGroups(grid);
 if(detail.open){
   if(state.assets.some(a=>a.id===detail.dataset.assetId))showAssetDetail(detail.dataset.assetId);
   else detail.close();
 }
}
function bindAssetActions(root,run){
 root.querySelectorAll("[data-defacc]").forEach(b=>b.onclick=()=>{const a=state.assets.find(x=>x.id===b.dataset.defacc);if(!a)return;state.meta.defaultAccountId=a.id;saveState();renderAll();resetAccountSelect("rAccount");toast(`${a.name} es ahora la cuenta por defecto`)});
 root.querySelectorAll("[data-delasset]").forEach(b=>b.onclick=()=>run(async()=>{if(await uiConfirm("Desaparecerá del patrimonio; los movimientos no se tocan.",{title:"¿Eliminar este activo?",danger:true,confirmText:"Eliminar"})){state.assets=state.assets.filter(x=>x.id!==b.dataset.delasset);markDataUpdate("portfolio");saveState();renderAll()}}));
 root.querySelectorAll("[data-iconasset]").forEach(b=>b.onclick=()=>run(()=>chooseAssetIcon(b.dataset.iconasset)));
 // Cambiar el tipo de un activo. La cuenta corriente queda fuera porque su saldo se calcula a partir de los movimientos.
 root.querySelectorAll("[data-typeasset]").forEach(b=>b.onclick=()=>run(async()=>{const a=state.assets.find(x=>x.id===b.dataset.typeasset);if(!a)return;
   if(isCurrentAccount(a))return uiAlert("El tipo de la cuenta corriente no se puede cambiar: su saldo se calcula con los movimientos.");
   const types=[...el("aType").options].map(o=>o.value).filter(t=>t!=="Cuenta corriente");
   const t=await uiSelect(`Tipo de ${a.name}:`,types,a.type,{title:"Cambiar tipo"});if(!t||t===a.type)return;
   a.type=t;markDataUpdate("portfolio");saveState();renderAll()}));
 root.querySelectorAll("[data-editasset]").forEach(b=>b.onclick=()=>run(()=>editAsset(b.dataset.editasset)));
}
export function renderMaturities(){
 const panel=el("maturityPanel");if(!panel)return;
 const items=upcomingEvents();
 panel.hidden=!items.length;if(!items.length){panel.innerHTML="";return}
 panel.innerHTML=`<h2>Próximos vencimientos</h2><div class="event-list">${items.map(x=>`<button type="button" class="event-row" ${x.assetId?`data-asset-detail="${escapeHtml(x.assetId)}"`:`data-page-link="recurring"`}>
   <span class="event-date"><b>${formatDate(x.date)}</b><small>${inTimeText(x.date)}</small></span>
   <span><b>${escapeHtml(x.title)}</b><small>${escapeHtml(x.sub)}</small></span>
   <svg class="ico sm" aria-hidden="true"><use href="#i-caret-right"/></svg></button>`).join("")}</div>`;
 panel.querySelectorAll("[data-asset-detail]").forEach(b=>b.onclick=()=>showAssetDetail(b.dataset.assetDetail));
 panel.querySelectorAll("[data-page-link]").forEach(b=>b.onclick=()=>showPage(b.dataset.pageLink));
}
const assetForm=el("assetFormDetails"),assetFormButton=el("openAssetForm");
function setAssetFormOpen(open){
 assetForm.open=open;
 assetFormButton.setAttribute("aria-expanded",String(open));
 assetFormButton.textContent=open?"Cerrar formulario":"Añadir activo";
}

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initAssets(){
 el("aIconBtn").onclick=chooseNewAssetIcon;el("aName").addEventListener("input",renderNewAssetIcon);renderNewAssetIcon();
 el("doTransfer").onclick=doTransfer;
 el("addAsset").onclick=addAsset;el("refreshPrices").onclick=()=>updateMarketPrices(true);
 assetFormButton.onclick=()=>setAssetFormOpen(!assetForm.open);
 el("aType").onchange=()=>{el("aCurrentNote").hidden=el("aType").value!=="Cuenta corriente";el("aDebtNote").hidden=el("aType").value!=="Deuda";renderNewAssetIcon()};
}
