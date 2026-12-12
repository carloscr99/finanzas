// Diálogos: SweetAlert2 con los colores del tema; sin la librería, los nativos del navegador.
import { tok } from "./dom.js";

// ---------- Diálogos: SweetAlert2 con los colores del tema; si la librería no carga (sin conexión), diálogos nativos ----------
export function swalBase(){
 if(!window.Swal)return null;
 return Swal.mixin({background:tok("--panel"),color:tok("--text"),confirmButtonColor:tok("--action-blue"),cancelButtonColor:tok("--muted"),reverseButtons:true,heightAuto:false,scrollbarPadding:false});
}
export async function uiAlert(msg,opts={}){const S=swalBase();if(!S){alert(msg);return}await S.fire({title:opts.title||"",text:msg,icon:opts.icon||"info",confirmButtonText:opts.confirmText||"Entendido"})}
export function uiError(msg,title="Revisa los datos"){return uiAlert(msg,{icon:"error",title})}
export async function uiConfirm(msg,opts={}){
 const S=swalBase();if(!S)return confirm((opts.title?opts.title+" ":"")+msg);
 const r=await S.fire({title:opts.title||"¿Seguro?",text:msg,icon:opts.icon||(opts.danger?"warning":"question"),showCancelButton:true,confirmButtonText:opts.confirmText||"Sí, continuar",cancelButtonText:opts.cancelText||"Cancelar",confirmButtonColor:opts.danger?tok("--danger"):tok("--action-blue"),focusCancel:!!opts.danger});
 return r.isConfirmed;
}
export async function uiPrompt(msg,def,opts={}){
 const S=swalBase();if(!S)return prompt(msg,def);
 const r=await S.fire({title:opts.title||"",text:msg,input:"text",inputValue:def==null?"":String(def),inputAttributes:{inputmode:opts.inputmode||"decimal",autocomplete:"off"},showCancelButton:true,confirmButtonText:opts.confirmText||"Guardar",cancelButtonText:"Cancelar"});
 return r.isConfirmed?r.value:null;
}
export async function uiSelect(msg,options,def,opts={}){
 const S=swalBase();if(!S){const v=prompt(`${msg} (${options.join(", ")})`,def);return options.includes(v)?v:null}
 const r=await S.fire({title:opts.title||"",text:msg,input:"select",inputOptions:Object.fromEntries(options.map(o=>[o,o])),inputValue:def,showCancelButton:true,confirmButtonText:opts.confirmText||"Guardar",cancelButtonText:"Cancelar"});
 return r.isConfirmed?r.value:null;
}
