// @ts-check
// Normalización de textos y enlace por palabras entre movimientos/categorías y activos.
import { appState } from "./store.js";

// Cotizaciones: cualquier activo con ISIN se busca en prices.json por su ISIN; Bitcoin por la clave "BTC".
// El enlace entre categorías/movimientos y activos se hace por coincidencia de palabras con el nombre del activo.
export const TEXT_STOP=new Set(["fund","fondo","fondos","index","class","clase","eur","usd","acc","dist","aportacion","aportaciones","inversion","etf","the","and","los","las","del","con"]);
export function normText(s){return String(s||"").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"")}
export function textTokens(s){return normText(s).split(/[^a-z0-9]+/).filter(t=>t.length>=3&&!TEXT_STOP.has(t))}
export function assetMatchScore(a,txt){
 const isin=normText(a?.isin).trim();if(isin&&txt.includes(isin))return 100;
 const tt=new Set(textTokens(txt));
 return [a?.name,...(a?.previousNames||[])].reduce((best,name)=>{
   const tokens=textTokens(name),common=tokens.filter(t=>tt.has(t)).length;
   return common>=Math.min(2,tokens.length)?Math.max(best,common):best;
 },0);
}
export function bestAssetForText(txt,candidates=appState().assets){
 const t=normText(txt);let best=null,bestScore=0,tie=false;
 for(const a of candidates){const s=assetMatchScore(a,t);if(s>bestScore){best=a;bestScore=s;tie=false}else if(s&&s===bestScore)tie=true}
 return bestScore&&!tie?best:null;
}
