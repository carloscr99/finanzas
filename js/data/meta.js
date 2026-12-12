// Marcas de última actualización de datos y cotizaciones.
import { state } from "../app-state.js";
import { formatDate } from "../core/format.js";
import { saveState } from "./persistence.js";

export function nowISO(){return new Date().toISOString()}
export function markDataUpdate(kind){
 state.meta=state.meta||{};
 const now=nowISO();state.meta.lastDataUpdateAt=now;
 if(kind==="movement")state.meta.lastMovementUpdateAt=now;
 if(kind==="portfolio")state.meta.lastPortfolioUpdateAt=now;
 if(kind==="movement+portfolio"){state.meta.lastMovementUpdateAt=now;state.meta.lastPortfolioUpdateAt=now}
}
export function ensureInitialPortfolioUpdateReference(){
 state.meta=state.meta||{};
 if(state.assets.length&&!state.meta.lastPortfolioUpdateAt){
   const now=nowISO();
   state.meta.lastPortfolioUpdateAt=now;
   if(!state.meta.lastDataUpdateAt)state.meta.lastDataUpdateAt=now;
   saveState();
 }
}
export function formatDateTime(value){
 if(!value)return"—";
 if(/^\d{4}-\d{2}-\d{2}$/.test(value))return formatDate(value);
 const d=new Date(value);if(!Number.isFinite(d.getTime()))return String(value);
 return new Intl.DateTimeFormat("es-ES",{timeZone:"Europe/Madrid",day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"}).format(d);
}
export function latestMovementReference(){
 return state.meta?.lastMovementUpdateAt||null;
}
export function latestPortfolioReference(){
 return state.meta?.lastPortfolioUpdateAt||null;
}
