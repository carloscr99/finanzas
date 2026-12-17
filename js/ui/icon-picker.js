// Iconos de categorías y activos, y el selector de iconos.
import { state } from "../app-state.js";
import { escapeHtml } from "../core/format.js";
import { getCat } from "../core/state.js";
import { assetMatchScore, normText } from "../core/text.js";
import { markDataUpdate } from "../data/meta.js";
import { saveState } from "../data/persistence.js";
import { swalBase } from "./dialogs.js";
import { el, isMobile, isTouch, tok } from "./dom.js";
import { renderAll } from "./render.js";

// ---------- Iconos de categoría ----------
// Cada categoría puede guardar su icono en c.icon; si no lo tiene, se deduce del nombre (y, en último caso, del tipo).
const CAT_ICONS=[["c-briefcase","Nómina"],["c-coins","Dinero"],["c-percent","Intereses"],["c-bizum","Bizum"],["c-smartphone","Móvil"],["c-send","Envío"],["c-users","Compartido"],["c-wallet","Cartera"],["i-house","Vivienda"],["c-sofa","Hogar"],["c-zap","Luz"],["c-droplet","Agua"],["c-flame","Gas"],["c-wifi","Internet"],["c-phone","Teléfono"],["c-cart","Supermercado"],["c-utensils","Restaurantes"],["c-coffee","Café"],["c-ticket","Ocio"],["c-tv","Suscripciones"],["c-music","Música"],["c-cloud","Nube"],["c-sparkles","IA"],["c-openai","ChatGPT"],["c-spotify","Spotify"],["c-card","Pago a plazos"],["c-klarna","Klarna"],["c-package","Compras online"],["c-shirt","Ropa"],["c-scissors","Cuidado personal"],["c-heart","Salud"],["c-pill","Farmacia"],["c-stethoscope","Médico"],["c-leaf","Bienestar"],["c-dumbbell","Deporte"],["c-ball","Fútbol"],["c-book","Formación"],["c-gift","Regalos"],["c-dice","Loterías"],["c-plane","Viajes"],["c-bus","Transporte"],["c-car","Coche"],["c-fuel","Gasolina"],["c-parking","Garaje"],["c-shield","Seguros"],["c-landmark","Impuestos"],["c-paw","Mascotas"],["c-baby","Hijos"],["c-chart","Fondos"],["c-invest","Indexados"],["i-trend","Tendencia"],["c-globe","Mundo"],["c-receipt","Bonos"],["c-piggy","Ahorro"],["c-bitcoin","Bitcoin"],["c-gem","Oro"],
 ["b-amazon","Amazon"],["b-netflix","Netflix"],["b-hbomax","HBO Max"],["b-disney","Disney+"],["b-youtube","YouTube"],["b-twitch","Twitch"],["b-steam","Steam"],["b-playstation","PlayStation"],["b-xbox","Xbox"],["b-applemusic","Apple Music"],["b-tidal","Tidal"],["b-deezer","Deezer"],["b-icloud","iCloud"],["b-googleone","Google One"],["b-dropbox","Dropbox"],["b-onedrive","OneDrive"],["b-claude","Claude"],["b-headspace","Headspace"],["b-medito","Medito"],["b-paypal","PayPal"],["b-revolut","Revolut"],["b-traderepublic","Trade Republic"],["b-myinvestor","MyInvestor"],["b-sabadell","Sabadell"],["b-santander","Santander"],["b-bbva","BBVA"],["b-renault","Renault"],["b-bitcoin","Bitcoin (logo)"],["b-uber","Uber"],["b-glovo","Glovo"],["b-justeat","Just Eat"],["b-vinted","Vinted"],["b-zara","Zara"],["b-decathlon","Decathlon"],["b-ikea","IKEA"],["b-lidl","Lidl"],["b-carrefour","Carrefour"],["b-movistar","Movistar"],["b-vodafone","Vodafone"],["b-orange","Orange"],["b-shell","Shell"],["b-ryanair","Ryanair"],["b-iberia","Iberia"],["b-renfe","Renfe"],["b-airbnb","Airbnb"]];
const CAT_ICON_RULES=[
 // Marcas con logo propio: van primero para ganar a las reglas genéricas (p. ej. «Revolut» antes que «ahorro»).
 [/amazon/,"b-amazon"],[/netflix/,"b-netflix"],[/\bhbo|\bmax\b/,"b-hbomax"],[/disney/,"b-disney"],[/youtube/,"b-youtube"],[/twitch/,"b-twitch"],
 [/\bsteam\b/,"b-steam"],[/playstation|\bps ?plus\b/,"b-playstation"],[/xbox/,"b-xbox"],[/apple music/,"b-applemusic"],[/\btidal\b/,"b-tidal"],[/deezer/,"b-deezer"],
 [/icloud/,"b-icloud"],[/google one/,"b-googleone"],[/dropbox/,"b-dropbox"],[/onedrive/,"b-onedrive"],[/claude|anthropic/,"b-claude"],[/headspace/,"b-headspace"],
 [/medito/,"b-medito"],[/paypal/,"b-paypal"],[/revolut/,"b-revolut"],[/trade ?republic/,"b-traderepublic"],[/my ?investor/,"b-myinvestor"],[/sabadell/,"b-sabadell"],
 [/santander/,"b-santander"],[/\bbbva\b/,"b-bbva"],[/renault/,"b-renault"],[/bitcoin|\bbtc\b/,"b-bitcoin"],[/\buber\b/,"b-uber"],[/glovo/,"b-glovo"],
 [/just ?eat/,"b-justeat"],[/vinted/,"b-vinted"],[/\bzara\b/,"b-zara"],[/decathlon/,"b-decathlon"],[/ikea/,"b-ikea"],[/\blidl\b/,"b-lidl"],
 [/carrefour/,"b-carrefour"],[/movistar/,"b-movistar"],[/vodafone/,"b-vodafone"],[/\borange\b/,"b-orange"],[/\bshell\b/,"b-shell"],[/ryanair/,"b-ryanair"],
 [/iberia/,"b-iberia"],[/renfe/,"b-renfe"],[/airbnb/,"b-airbnb"],
 [/nomina|salario|sueldo|paga extra/,"c-briefcase"],[/interes|dividend|cupon/,"c-percent"],[/bizum/,"c-bizum"],[/compartid/,"c-users"],
 [/gasolin|combustib|carburant|diesel/,"c-fuel"],[/garaje|parking|aparcamiento/,"c-parking"],[/coche|vehiculo|taller|itv/,"c-car"],[/transporte|metro|autobus|\bbus\b|\btren\b|taxi|cabify|\buber\b/,"c-bus"],
 [/agua/,"c-droplet"],[/\bgas\b|butano/,"c-flame"],[/farmacia/,"c-pill"],[/futbol|futbito|futsal/,"c-ball"],
 [/icloud|nube|dropbox|google one|onedrive/,"c-cloud"],[/chatgpt|openai/,"c-openai"],[/claude|\bia\b/,"c-sparkles"],[/klarna/,"c-klarna"],[/aplazame|plazos/,"c-card"],
 [/medic|doctor|consulta/,"c-stethoscope"],[/meditac|headspace|\bcalm\b|bienestar/,"c-leaf"],[/spotify/,"c-spotify"],[/musica|apple music|tidal|deezer/,"c-music"],
 [/super|mercadona|aliment|compra semanal/,"c-cart"],[/restaurant|\bbar(es)?\b|comida fuera|cena/,"c-utensils"],[/cafe/,"c-coffee"],
 [/ocio|cine|concierto|entreten|fiesta/,"c-ticket"],[/suscrip|netflix|streaming|hbo|disney/,"c-tv"],[/online|amazon|aliexpress/,"c-package"],
 [/seguro/,"c-shield"],[/telefon|movil/,"c-phone"],[/internet|fibra/,"c-wifi"],[/\bluz\b|electric|suministro/,"c-zap"],
 [/regalo/,"c-gift"],[/formacion|curso|educa|libro|colegio/,"c-book"],[/salud|dentista|optica/,"c-heart"],[/pelu|cuidado personal|belleza|estetica/,"c-scissors"],
 [/ropa|calzado|zapat/,"c-shirt"],[/impuesto|tasa|hacienda|\bibi\b|multa/,"c-landmark"],[/hogar|mueble|decoracion|bricolaje/,"c-sofa"],[/vivienda|alquiler|hipoteca|comunidad/,"i-house"],
 [/loter|apuesta|quiniela/,"c-dice"],[/viaje|vacacion|hotel|vuelo/,"c-plane"],[/deporte|gimnasio|\bgym\b|padel/,"c-dumbbell"],[/mascota|perro|gato|veterin/,"c-paw"],[/hijo|bebe|guarderia/,"c-baby"],
 [/bitcoin|cripto|\bbtc\b|ethereum/,"c-bitcoin"],[/\boro\b|\bplata\b/,"c-gem"],[/\bbonos?\b|renta fija/,"c-receipt"],[/world|global|msci|emerg|s&p|nasdaq|indice|index/,"c-invest"],
 [/fondo|\betf\b|accion|bolsa|myinvestor|indexa/,"c-chart"],[/ahorro|deposito|cuenta|banco|bank|republic|revolut|sabadell|santander|pibank|\bbbva\b|\bing\b/,"c-piggy"]
];
const CAT_ICON_DEFAULT={Ingreso:"c-coins",Gasto:"c-wallet","Inversión":"c-invest"};
function guessCategoryIcon(c){const n=normText(c?.name);const r=CAT_ICON_RULES.find(([re])=>re.test(n));return r?r[1]:(CAT_ICON_DEFAULT[c?.type]||"c-wallet")}
// Iconos externos (Iconify): al elegirlos se guarda el dibujo en la categoría (c.icon="set:nombre", c.iconSvg) para que se vean sin conexión.
const ICONIFY_API="https://api.iconify.design",ICONIFY_SETS="simple-icons,arcticons,lucide,tabler,mdi",EXT_ICON_RE=/^[a-z0-9-]+:[a-z0-9-]+$/;
function validIconSvg(v){return !!v&&typeof v.body==="string"&&v.body.length<8000&&!/<script|<foreign|\son\w+\s*=|href|url\(/i.test(v.body)}
// El grosor de trazo se escala al tamaño de la rejilla (arcticons dibuja en 48×48 y hereda el trazo).
function extIconInner(v){return `<g fill="currentColor" stroke="none" stroke-width="${Math.round(175*(+v.w||24)/24)/100}">${v.body}</g>`}
function ensureIconSymbol(name,v){
 const id="x-"+name.replace(":","-");if(document.getElementById(id))return id;
 const doc=new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg"><symbol id="${id}" viewBox="0 0 ${+v.w||24} ${+v.h||24}">${extIconInner(v)}</symbol></svg>`,"image/svg+xml");
 const sym=doc.querySelector("symbol");if(!sym||doc.querySelector("parsererror"))return null;
 el("iconSprite").append(document.importNode(sym,true));return id;
}
// Icono elegido a mano (de la app o de Iconify) para una categoría o un activo; null si no tiene o no es válido.
function chosenIcon(o){
 if(EXT_ICON_RE.test(o?.icon||"")&&validIconSvg(o.iconSvg))return ensureIconSymbol(o.icon,o.iconSvg);
 return o?.icon&&CAT_ICONS.some(([id])=>id===o.icon)?o.icon:null;
}
export function categoryIcon(c){return chosenIcon(c)||guessCategoryIcon(c)}
export function catIconSvg(c,cls="ico sm"){return `<svg class="${cls}" aria-hidden="true"><use href="#${c?categoryIcon(c):"c-wallet"}"/></svg>`}
export function catLabel(c){return `<span class="cat-cell">${catIconSvg(c)}${escapeHtml(c?.name||"Sin categoría")}</span>`}
// Icono de un activo: el elegido a mano; si no, el de la categoría de sus aportaciones (la más usada en los movimientos
// enlazados a él); si no tiene, el de la categoría de inversión que mejor encaja con su nombre; luego el que deduce su
// propio nombre y, en último caso, el de su tipo.
const ASSET_TYPE_ICONS={Cuenta:"c-piggy","Cuenta corriente":"c-wallet","Depósito":"c-landmark",SIALP:"c-shield",Fondo:"c-invest",Cripto:"c-bitcoin",Oro:"c-gem",Efectivo:"c-coins",Otro:"c-wallet",Deuda:"c-card"};
export function assetIconId(a){
 const own=chosenIcon(a);if(own)return own;
 const uses=new Map();if(a?.id)state.movements.forEach(m=>{if(m.assetId===a.id&&m.type==="Inversión")uses.set(m.categoryId,(uses.get(m.categoryId)||0)+1)});
 const linked=[...uses].sort((x,y)=>y[1]-x[1]).map(([id])=>getCat(id)).find(Boolean);if(linked)return categoryIcon(linked);
 let best=null,score=0;
 state.categories.forEach(c=>{if(c.type!=="Inversión")return;const sc=assetMatchScore(a,normText(c.name));if(sc>score){best=c;score=sc}});
 if(best)return categoryIcon(best);
 const n=normText(a?.name),r=CAT_ICON_RULES.find(([re])=>re.test(n));
 return r?r[1]:ASSET_TYPE_ICONS[a?.type]||"c-wallet";
}
export function assetIconSvg(a,cls="ico sm"){return `<svg class="${cls}" aria-hidden="true"><use href="#${assetIconId(a)}"/></svg>`}
export function applyIconChoice(c,choice){
 delete c.icon;delete c.iconSvg;
 if(choice&&choice!=="auto"){c.icon=choice.icon;if(choice.iconSvg)c.iconSvg=choice.iconSvg}
}
// Selector con buscador: filtra los iconos de la app (por nombre y por las palabras de las reglas automáticas) y busca más en Iconify.
// Devuelve {icon,iconSvg?}, "auto" o null si se cancela.
// El scroll va en el propio contenedor de SweetAlert (icon-pick-html): en móvil bloquea el arrastre dentro de scrolls anidados.
export async function pickIcon(title,cur,canAuto){
 const S=swalBase();if(!S)return null;
 const html=`<input id="icoQ" type="search" placeholder="Buscar: pizza, gym, amazon, trade republic…" autocomplete="off" aria-label="Buscar icono" style="width:100%">
  <div class="icon-scroll"><div class="icon-sec" id="icoLocalHead">Iconos de la app</div><div class="icon-grid" id="icoLocal"></div>
  <div class="icon-sec" id="icoMoreHead" hidden>Más iconos</div><div class="icon-grid" id="icoMore"></div><p class="icon-note" id="icoNote">Escribe para buscar entre miles de iconos (mejor en inglés: dog, music, baby…).</p></div>`;
 let picked=null,found={},timer=null,seq=0;
 const viewportEvents=new AbortController();
 const opt=(attr,val,label,inner,active)=>`<button type="button" class="icon-opt${active?" active":""}" ${attr}="${escapeHtml(val)}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${inner}</button>`;
 // En táctil no se enfoca el buscador al abrir: sacaría el teclado y, con iOS, un zoom que se queda al cerrar (scroll lateral).
 // returnFocus:false: el botón que abrió el selector se vuelve a pintar al guardar y devolverle el foco movía la página.
 const r=await S.fire({title,html,customClass:{container:"icon-pick-container",popup:"icon-pick-popup",htmlContainer:"icon-pick-html"},focusCancel:isTouch(),returnFocus:false,showConfirmButton:false,showCancelButton:true,cancelButtonText:"Cancelar",showDenyButton:canAuto,denyButtonText:"Automático",denyButtonColor:tok("--muted"),
  didOpen:p=>{
   const q=p.querySelector("#icoQ"),local=p.querySelector("#icoLocal"),localHead=p.querySelector("#icoLocalHead");
   const more=p.querySelector("#icoMore"),head=p.querySelector("#icoMoreHead"),note=p.querySelector("#icoNote");
   const results=p.querySelector(".icon-pick-html"),viewport=window.visualViewport;
   if(viewport){
    const container=p.parentElement;
    const resizeIconPicker=()=>{
     const keyboard=isMobile()&&viewport.scale===1&&viewport.height<window.innerHeight-1;
     container.classList.toggle("icon-pick-keyboard",keyboard);
     if(!keyboard)return;
     container.style.setProperty("--icon-pick-viewport-top",`${viewport.offsetTop}px`);
     container.style.setProperty("--icon-pick-viewport-height",`${viewport.height}px`);
    };
    resizeIconPicker();
    viewport.addEventListener("resize",resizeIconPicker,{signal:viewportEvents.signal});
    viewport.addEventListener("scroll",resizeIconPicker,{signal:viewportEvents.signal});
   }
   const renderLocal=t=>{
    const list=CAT_ICONS.filter(([ic,label])=>!t||normText(label).includes(t)||CAT_ICON_RULES.some(([re,id])=>id===ic&&re.test(t)));
    localHead.hidden=local.hidden=!list.length;
    local.innerHTML=list.map(([ic,label])=>opt("data-ic",ic,label,`<svg class="ico" aria-hidden="true"><use href="#${ic}"/></svg>`,ic===cur)).join("");
   };
   const searchMore=async t=>{
    const my=++seq;more.innerHTML="";head.hidden=true;
    if(t.length<2){
     note.textContent=local.hidden?"No hay coincidencias. Escribe al menos dos letras para buscar más.":"Escribe para buscar entre miles de iconos (mejor en inglés: dog, music, baby…).";
     return;
    }
    note.textContent="Buscando…";
    try{
     const res=await fetch(`${ICONIFY_API}/search?query=${encodeURIComponent(t)}&limit=48&prefixes=${ICONIFY_SETS}`).then(x=>x.json());
     const bySet={};(res.icons||[]).filter(n=>EXT_ICON_RE.test(n)).forEach(n=>{const [s,i]=n.split(":");(bySet[s]=bySet[s]||[]).push(i)});
     const packs=await Promise.all(Object.entries(bySet).map(([s,ids])=>fetch(`${ICONIFY_API}/${s}.json?icons=${ids.join(",")}`).then(x=>x.json()).then(d=>[s,d])));
     if(my!==seq)return;
     found={};
     for(const [s,d] of packs)for(const [i,ic] of Object.entries(d.icons||{})){const v={body:ic.body,w:ic.width||d.width||24,h:ic.height||d.height||24};if(validIconSvg(v))found[`${s}:${i}`]=v}
     const names=(res.icons||[]).filter(n=>found[n]);
     head.hidden=!names.length;
     more.innerHTML=names.map(n=>opt("data-ext",n,n.split(":")[1].replace(/-/g," "),`<svg class="ico" viewBox="0 0 ${+found[n].w} ${+found[n].h}" aria-hidden="true">${extIconInner(found[n])}</svg>`,"x-"+n.replace(":","-")===cur)).join("");
     note.textContent=names.length?"Logos de marcas (Simple Icons, Arcticons) e iconos de Lucide, Tabler y Material Design.":"No hay más iconos para esa búsqueda. Prueba en inglés.";
    }catch{if(my===seq)note.textContent="No se pudo buscar: revisa la conexión."}
   };
   renderLocal("");
   q.oninput=()=>{
    const t=normText(q.value.trim());
    renderLocal(t);results.scrollTop=0;
    clearTimeout(timer);timer=setTimeout(()=>searchMore(t),350);
   };
   p.querySelector(".icon-scroll").onclick=e=>{
    const b=e.target.closest("[data-ic],[data-ext]");if(!b)return;
    picked=b.dataset.ic?{icon:b.dataset.ic}:{icon:b.dataset.ext,iconSvg:found[b.dataset.ext]};Swal.close();
   };
  },willClose:()=>{clearTimeout(timer);seq++},didDestroy:()=>viewportEvents.abort()});
 return r.isDenied?"auto":picked;
}
export async function chooseCategoryIcon(id){
 const c=getCat(id);if(!c)return;
 const choice=await pickIcon(`Icono de «${escapeHtml(c.name)}»`,categoryIcon(c),!!c.icon);if(!choice)return;
 applyIconChoice(c,choice);saveState();renderAll();
}
export async function chooseAssetIcon(id){
 const a=state.assets.find(x=>x.id===id);if(!a)return;
 const choice=await pickIcon(`Icono de «${escapeHtml(a.name)}»`,assetIconId(a),!!a.icon);if(!choice)return;
 applyIconChoice(a,choice);markDataUpdate("portfolio");saveState();renderAll();
}
