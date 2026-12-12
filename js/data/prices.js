// Cotizaciones de fondos (prices.json, que actualiza el robot de GitHub Actions).
import { state } from "../app-state.js";
import { assetMarketConfig } from "../core/accounts.js";
import { todayISO } from "../core/dates.js";
import { formatDate } from "../core/format.js";
import { formatDateTime, nowISO } from "./meta.js";
import { saveState, userDocRef } from "./persistence.js";
import { finalizeEstimatedUnits, priceHistories } from "./portfolio.js";
import { uiAlert } from "../ui/dialogs.js";
import { el } from "../ui/dom.js";
import { renderAll } from "../ui/render.js";

let priceUpdateInProgress=false;
const PRICE_FEED_URL="./prices.json"; // mismo repositorio que la web (GitHub Pages)
export async function updateMarketPrices(showAlert=false){
 if(priceUpdateInProgress)return;
 const targets=state.assets.filter(a=>assetMarketConfig(a));
 const status=el("priceStatus");
 if(!targets.length){
   if(status)status.textContent="Cotizaciones: no hay activos con cotización (fondos con ISIN o Bitcoin).";
   return;
 }
 priceUpdateInProgress=true;
 const activeRef=userDocRef,controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
 if(status)status.textContent="Cotizaciones: sincronizando con GitHub…";
 try{
   const response=await fetch(`${PRICE_FEED_URL}?t=${Date.now()}`,{cache:"no-store",signal:controller.signal});
   if(!response.ok)throw new Error(`HTTP ${response.status}`);
   const feed=await response.json();
   if(userDocRef!==activeRef)return;
   if(!feed||!feed.assets)throw new Error("Formato de prices.json no válido");
   let changed=0;const missing=[];
   for(const a of targets){
     const cfg=assetMarketConfig(a),row=cfg?feed.assets[cfg.feedKey]:null;
     const price=Number(row?.price);
     if(!row||!Number.isFinite(price)||price<=0){missing.push(a);continue}
     a.unitPrice=price;
     if(Number(a.units)>0)a.value=Number(a.units)*price;
     a.updatedAt=row.priceDate||todayISO();
     a.priceSource=row.source||"GitHub";
     if(row.history)priceHistories[a.id]=row.history;
     changed++;
   }
   finalizeEstimatedUnits();
   state.meta=state.meta||{};
   const syncAt=nowISO(),feedAt=feed.updatedAt||syncAt;
   state.meta.lastPricesSyncAt=syncAt;
   state.meta.lastPriceFeedUpdateAt=feedAt;
   state.meta.lastPortfolioUpdateAt=syncAt;
   state.meta.lastDataUpdateAt=syncAt;
   saveState();renderAll();
   if(status){
     const priceDates=targets.map(a=>a.updatedAt).filter(Boolean).sort();
     const newest=priceDates.length?priceDates[priceDates.length-1]:null;
     const pend=missing.length?` · sin cotización todavía: ${missing.map(a=>a.name).join(", ")} (se añadirá${missing.length===1?"":"n"} en la próxima actualización automática)`:"";
     status.textContent=`Cotizaciones: sincronizadas ${formatDateTime(syncAt)} · fichero GitHub ${formatDateTime(feedAt)}${newest?` · cotización más reciente ${formatDate(newest)}`:""}${pend}.`;
   }
   if(showAlert)uiAlert(`Cotizaciones sincronizadas desde GitHub. ${changed} activo${changed===1?"":"s"} actualizado${changed===1?"":"s"}.${missing.length?` Pendiente${missing.length===1?"":"s"} de añadir a las cotizaciones: ${missing.map(a=>a.name).join(", ")}.`:""}`);
   return{changed,missing};
 }catch(err){
   if(status){
     const last=state.meta?.lastPricesSyncAt;
     status.textContent=`Cotizaciones: no se pudo conectar con GitHub${last?` · última sincronización correcta ${formatDateTime(last)}`:""}.`;
   }
   if(showAlert)uiAlert("No se han podido sincronizar las cotizaciones desde GitHub. Se mantienen los últimos precios guardados.",{icon:"warning",title:"Sin conexión con GitHub"});
 }finally{
   clearTimeout(timeout);priceUpdateInProgress=false;
 }
}
