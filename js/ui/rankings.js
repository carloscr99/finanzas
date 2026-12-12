// Rankings con el estilo de «Resumen por categoría»: tabla en PC y lista con icono en móvil.
import { escapeHtml } from "../core/format.js";
import { el } from "./dom.js";

// ---------- Rankings con el estilo de «Resumen por categoría»: tabla en PC y lista con icono en móvil ----------
// rows: {key,icon,ico (clase del círculo: g/i/v),name,sub (texto pequeño en móvil),amt,amtCls,bar:[ancho %,color],barText}
// cols (tabla de PC): {h,cell:r=>html,num,cls:r=>clase}; colBar() es la columna con la barra y su porcentaje.
export const barHtml=(w,color)=>`<span class="cs-bar"><i style="width:${Math.max(1,Math.min(100,w)).toFixed(1)}%;background:${color}"></i></span>`;
export const colName=h=>({h,cell:r=>`<span class="cat-cell">${r.icon}${escapeHtml(r.name)}</span>`});
export const colBar=h=>({h,barCol:true,cell:r=>`<span class="cs-pct">${barHtml(...r.bar)}<span>${r.barText}</span></span>`});
export const colAmt=h=>({h,num:true,cls:r=>r.amtCls||"",cell:r=>r.amt});
export function renderRank(id,{rows,cols,total,empty,onClick}){
 const box=el(id);
 if(!rows.length){box.innerHTML=empty;return}
 const td=(c,html,cls="")=>`<td class="${c.barCol?"cs-pct-cell ":""}${c.num?"amount ":""}${cls}">${html}</td>`;
 const tag=onClick?'button type="button" class="mitem"':'div class="mitem static"',end=onClick?"button":"div";
 box.innerHTML=`<div class="mlist mobile-only">${total?`<div class="cs-head"><span>${total.label}</span><b>${total.amt}</b></div>`:""}${rows.map(r=>
   `<${tag} data-key="${r.key}"><span class="mico ${r.ico}">${r.icon}</span><span class="mtext"><b>${escapeHtml(r.name)}</b><small>${r.sub}</small>${barHtml(...r.bar)}</span><span class="amt ${r.amtCls||""}">${r.amt}</span></${end}>`).join("")}</div>`
  +`<div class="table-wrap desktop-only"><table class="cs-table"><thead><tr>${cols.map(c=>`<th${c.num?' class="amount"':c.barCol?' class="cs-center"':""}>${c.h}</th>`).join("")}</tr></thead><tbody>`
  +rows.map(r=>`<tr${onClick?` class="clickable" data-key="${r.key}" title="Ver movimientos"`:""}>${cols.map(c=>td(c,c.cell(r),c.cls?.(r))).join("")}</tr>`).join("")
  +(total?`<tr class="cs-total">${cols.map((c,i)=>td(c,total.cells[i]??"",i===cols.length-1?total.amtCls||"":"")).join("")}</tr>`:"")+`</tbody></table></div>`;
 if(onClick)box.querySelectorAll("[data-key]").forEach(n=>n.onclick=()=>onClick(n.dataset.key));
}
export const emptyRank=text=>`<div class="empty-state"><svg class="ico" aria-hidden="true"><use href="#i-pie"/></svg><p>${text}</p></div>`;
export const pctTxt=v=>v.toFixed(1).replace(".",",")+" %";
