// @ts-check
// Formato de importes, fechas y textos para la interfaz (español de España).
// Importes con punto de miles también en cifras de 4 dígitos (2.952,70 €): el español de Intl no lo pone por defecto.
// useGrouping:"always" lo fuerza en navegadores modernos; si el navegador lo ignora, se usa el formato alemán (idéntico al español).
// Formato español con punto de miles también en números de 4 cifras (es-ES por defecto escribe "1234", norma de la RAE).
// Los navegadores sin useGrouping:"always" caen a de-DE, que usa los mismos signos y siempre agrupa.
export function esNumberFormat(opts={}){
 const f=new Intl.NumberFormat("es-ES",{...opts,useGrouping:"always"});
 return f.format(1234).includes(".")?f:new Intl.NumberFormat("de-DE",opts);
}
export const euro=esNumberFormat({style:"currency",currency:"EUR"});
export const intFmt=esNumberFormat({maximumFractionDigits:0}); // 1.370 (recuento de movimientos)
export const months=["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
export function escapeHtml(s){return String(s??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]))}
export function formatDate(iso){if(!iso)return"—";const [y,m,d]=iso.split("-");return`${d}/${m}/${y}`}
export function fmtRate(r){return `${Number(r).toLocaleString("es-ES",{maximumFractionDigits:2})} %`}
export function monthYear(iso){const [y,m]=iso.split("-").map(Number);return `${months[m-1].toLowerCase()} de ${y}`}
