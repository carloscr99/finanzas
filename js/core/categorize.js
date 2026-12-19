// @ts-check
// Sugerencia de categoría a partir del concepto: primero por el historial del usuario y, si no hay, por el nombre.
import { appState } from "./store.js";
import { normText } from "./text.js";

// Palabras del concepto (sin tildes ni signos) que delatan el tipo de gasto → palabras que debe llevar el nombre de la
// categoría, por orden de preferencia: gana la primera que encaje con una única categoría del usuario.
// Solo términos genéricos y cadenas conocidas: lo personal (bares del barrio, nombres propios) lo aprende el historial.
export const CATEGORY_HINTS=[
 {merchants:["supermercado","hipermercado","mercadona","consum","lidl","aldi","carrefour","eroski","alcampo","hipercor","supercor","ahorramas","bonarea","bon area","condis","caprabo","spar","gadis","froiz","coviran","masymas","mas y mas","supermercados dia","fruteria","carniceria","panaderia","pescaderia","verduleria","forn","mercat","compra comida","compra semanal","compra super"],
  categories:["supermercado","supermercados","alimentacion","comida","compra"]},
 {merchants:["restaurante","bar","cafeteria","cafe","cerveceria","pizzeria","hamburgueseria","burger","hamburguesa","kebab","sushi","tapas","bocateria","bocadillo","bocata","taberna","meson","asador","marisqueria","arroceria","heladeria","helado","churreria","horchateria","horchata","pub","cena","almuerzo","desayuno","merienda","menu del dia","pizza","paella","cerveza","cervezas","cubata","vermut",
   "mcdonalds","mcdonald s","mcdonald","burger king","kfc","telepizza","dominos","domino s","goiko","tgb","vips","foster","fosters hollywood","100 montaditos","taco bell","five guys","popeyes","starbucks","tim hortons","la surena","lizarran","pans company","rodilla","ginos","la tagliatella","tagliatella","glovo","just eat","uber eats",
   "hamburguesas","tacos","ramen","bravas","montaditos","churros","bunuelos","chupitos","copa","copas","cubatas","vino","tinto","refresco","batido","granizado","buffet","barbacoa","cerve","cerves",
   "sopar","soparet","dinar","berenar","esmorzar","esmorzaret","cervesa","cerveses","gelat","orxata","pizzes","paelles","hamburgueses","tapes","braves","xurros","bunyols","xupitos","copes","cubates","granitzat","torrada","picadeta","bufet","menjar","beguda"],
  categories:["restaurantes","restaurante","bares","bar","restauracion","hosteleria","comer fuera"]},
 {merchants:["aparcamiento","parking","taxi","taxis","peaje","autopista","metro","bus","autobus","bonobus","tren","tranvia","cercanias","rodalies","renfe","ave","iryo","ouigo","alsa","avanza","metrovalencia","emt","blablacar","cabify","uber","bolt","freenow","valenbisi","bicing","bicimad","abono transporte","bonometro","bono metro"],
  categories:["transporte","transporte publico","transportes","movilidad"]},
 {merchants:["gasolinera","gasolina","diesel","gasoil","gasoleo","repostaje","repostar","combustible","carburante","estacion de servicio","repsol","cepsa","moeve","bp","shell","galp","petronor","ballenoil","plenoil","plenergy","petroprix"],
  categories:["gasolina","combustible","carburante","gasolinera","coche","transporte"]},
 {merchants:["coche","cotxe","taller","itv","neumaticos","ruedas","cambio de aceite","norauto","midas","feu vert","autolavado","lavado coche"],
  categories:["coche","vehiculo","automovil","moto","transporte"]},
 {merchants:["farmacia","parafarmacia","medico","dentista","clinica","optica","fisio","fisioterapia","fisioterapeuta","psicologo","dermatologo","podologo","hospital","analitica","medicamentos","lentillas"],
  categories:["farmacia","farmacias","salud","medico","sanidad"]},
 {merchants:["cine","teatro","concierto","concert","entradas","festival","museo","bolera","bolos","escape room","discoteca","monologo","karaoke","ticketmaster","cinesa","yelmo","kinepolis","steam","playstation","nintendo","xbox","videojuego","bingo","disfraz"],
  categories:["ocio","entretenimiento","cultura","diversion"]},
 {merchants:["veterinaria","veterinario","clinica veterinaria","pienso","kiwoko","tiendanimal","zooplus"],
  categories:["mascotas","mascota","veterinaria","veterinario","animales"]},
 {merchants:["peluqueria","barberia","barbero","estetica","manicura","depilacion","perfumeria","druni","primor","pelu","corte de pelo","gomina"],
  categories:["peluqueria","cuidado personal","belleza","estetica","higiene"]},
 {merchants:["suscripcion","netflix","spotify","hbo","disney","disney plus","amazon prime","prime video","youtube premium","apple tv","apple music","icloud","google one","dazn","movistar plus","filmin","skyshowtime","crunchyroll","chatgpt","twitch","patreon","audible","kindle unlimited","playstation plus","xbox game pass","nintendo online"],
  categories:["suscripciones","suscripcion","streaming","plataformas","ocio"]},
 {merchants:["movistar","vodafone","orange","yoigo","masmovil","pepephone","digi","lowi","simyo","jazztel","o2","finetwork","euskaltel","telefono","fibra","internet","tarifa movil"],
  categories:["telefono","telefonia","movil","internet","telecomunicaciones","suministros"]},
 {merchants:["amazon","aliexpress","temu","ebay","wallapop","miravia","pccomponentes","mediamarkt","compra online"],
  categories:["compras online","online","compras","tecnologia"]},
 {merchants:["ropa","calzado","zapatos","zapatillas","camiseta","pantalon","pantalones","chaqueta","abrigo","vestido","traje","sabates","roba","pantalo","pantalons","celio","zara","mango","h m","pull bear","pull and bear","bershka","stradivarius","primark","lefties","massimo dutti","springfield","cortefiel","kiabi","zalando","shein","vinted","nike","adidas","foot locker","deichmann","skechers"],
  categories:["ropa","calzado","moda","compras"]},
 {merchants:["gimnasio","gym","basic fit","mcfit","vivagym","anytime fitness","altafit","synergym","decathlon","sprinter","padel","piscina","crossfit","yoga","pilates"],
  categories:["deporte","deportes","gimnasio","gym","fitness","ocio"]},
 {merchants:["ikea","leroy merlin","bricomart","obramat","bauhaus","brico depot","bricodepot","jysk","maisons du monde","zara home","conforama","muebles","ferreteria","electrodomestico","lavadora","nevera","colchon"],
  categories:["hogar","casa","menaje","muebles","vivienda"]},
 {merchants:["alquiler","hipoteca","comunidad de vecinos","comunidad de propietarios"],
  categories:["vivienda","alquiler","hipoteca","piso","casa","hogar"]},
 {merchants:["electricidad","factura luz","recibo luz","factura agua","recibo agua","factura gas","recibo gas","gas natural","iberdrola","endesa","naturgy","totalenergies","holaluz","octopus energy"],
  categories:["suministros","facturas","recibos","luz","vivienda","hogar","casa"]},
 {merchants:["seguro","seguros","mapfre","mutua madrilena","linea directa","axa","allianz","generali","sanitas","adeslas","asisa","dkv","occident","zurich","pelayo","verti","santalucia","santa lucia"],
  categories:["seguros","seguro"]},
 {merchants:["impuesto","impuestos","impost","ibi","tasa","tasas","multa","sancion","hacienda","dgt","ayuntamiento","dni","pasaporte"],
  categories:["impuestos","tasas","impuesto","multas","administracion"]},
 {merchants:["loteria","loterias","tulotero","primitiva","euromillones","bonoloto","quiniela","cupon once","decimo","apuestas","bet365","codere","sportium"],
  categories:["loterias","loteria","apuestas","juego","ocio"]},
 {merchants:["regalo","regalos","regal","regals","amigo invisible"],
  categories:["regalos","regalo","detalles"]},
 {merchants:["curso","cursos","academia","matricula","universidad","master","ingles","angles","clases","udemy","coursera","domestika"],
  categories:["formacion","educacion","estudios","cursos"]},
 {merchants:["libro","libros","llibre","llibres","libreria","casa del libro"],
  categories:["libros","lectura","cultura","formacion","educacion"]},
 {merchants:["vuelo","vuelos","hotel","hostal","alojamiento","camping","booking","airbnb","ryanair","vueling","iberia","easyjet","air europa","volotea"],
  categories:["viajes","viaje","vacaciones"]},
 {merchants:["bizum"],categories:["bizums","bizum"]},
 {merchants:["nomina","salario","sueldo","paga extra"],categories:["nomina","salario","sueldo","trabajo"]},
 {merchants:["intereses","interes","interessos"],categories:["intereses","interes","rendimientos"]}
];
export function conceptKey(value){return normText(String(value||"").normalize("NFC")).replace(/[\s:–-]+/g," ").trim()}
// Solo letras y números separados por un espacio, con espacios en los extremos: para buscar palabras o frases completas.
const padKey=value=>` ${conceptKey(value).replace(/[^a-z0-9]+/g," ").trim()} `;
// Categoría del usuario a la que apunta una pista: la primera palabra de la lista que encaje con una sola categoría.
// strict (compras que entran solas): solo si en total hay una única categoría compatible.
function hintCategory(hint,categories,strict){
 if(strict){
   const all=categories.filter(c=>{const n=padKey(c.name);return hint.categories.some(term=>n.includes(` ${term} `))});
   return all.length===1?all[0].id:"";
 }
 for(const term of hint.categories){
   const found=categories.filter(c=>padKey(c.name).includes(` ${term} `));
   if(found.length)return found.length===1?found[0].id:"";
 }
 return "";
}
// Las compras que entran solas nadie las revisa antes de guardarse: ahí solo valen los tipos de comercio inequívocos,
// no las marcas ni las palabras sueltas del formulario.
const STRICT_TERMS=new Set(["restaurante","bar","cafeteria","supermercado","hipermercado","aparcamiento","parking","taxi","taxis","peaje",
 "metro","bus","autobus","tren","tranvia","cercanias","renfe","gasolinera","estacion de servicio","farmacia","cine","teatro",
 "veterinaria","clinica veterinaria","peluqueria","barberia"]);
// strict: solo esos términos, y el concepto debe empezar por uno de ellos («Restaurante X»).
export function categoryFromName(description,categories,strict=true){
 const padded=padKey(description).replace(/^ (?:el|la) /," "),name=padded.trim();
 let found=[];
 for(const hint of CATEGORY_HINTS)for(const term of hint.merchants)if((!strict||STRICT_TERMS.has(term))&&padded.includes(` ${term} `))found.push({hint,term});
 // «Uber Eats» contiene «uber», «Amazon Prime» contiene «amazon»: manda la pista más larga.
 found=found.filter(f=>!found.some(g=>g.hint!==f.hint&&g.term.length>f.term.length&&` ${g.term} `.includes(` ${f.term} `)));
 const hints=[...new Set(found.map(f=>f.hint))];
 if(hints.length!==1||(strict&&!found.some(f=>name.startsWith(f.term+" ")||name===f.term)))return "";
 return hintCategory(hints[0],categories,strict);
}
// Palabras propias del nombre de una categoría («Ropa y calzado» → ropa, calzado), sin la «s» final para casar plurales.
const NAME_STOP=new Set(["compra","compras","otros","otras","gastos","gasto","ingresos","ingreso","varios","varias","para","general"]);
const stem=w=>w.length>4&&w.endsWith("s")?w.slice(0,-1):w;
const nameWords=value=>padKey(value).trim().split(" ").filter(w=>w.length>=4&&!NAME_STOP.has(w)).map(stem);
const words=key=>key.split(/[^a-z0-9]+/).filter(w=>w.length>=3);
// Categoría con mayoría clara (≥ 60 %) entre los movimientos dados; a igualdad gana la usada más recientemente.
function majorityCategory(matches){
 if(!matches.length)return "";
 const votes=new Map();
 for(const m of matches){const v=votes.get(m.categoryId)||{n:0,last:""};v.n++;if(String(m.date||"")>v.last)v.last=String(m.date||"");votes.set(m.categoryId,v)}
 const [[id,top]]=[...votes].sort((a,b)=>b[1].n-a[1].n||b[1].last.localeCompare(a[1].last));
 return top.n/matches.length>=0.6?id:"";
}
/**
 * Categoría sugerida para un concepto escrito a mano en el formulario ("" si no hay una pista clara).
 * 1) mismo concepto en el historial; 2) concepto parecido (uno empieza por el otro o comparten todas las palabras);
 * 3) el nombre de una categoría (o una palabra propia de él) aparece en el concepto; 4) palabras clave de comercio.
 * @param {string} description @param {string} type @param {any} [state]
 */
export function suggestCategory(description,type,state=appState()){
 const key=conceptKey(description);if(key.length<3)return "";
 const categories=(state.categories||[]).filter(c=>c.type===type),valid=new Set(categories.map(c=>c.id));
 // Una categoría elegida por la app no cuenta como una decisión del usuario.
 const past=(state.movements||[]).filter(m=>m?.type===type&&!m.categoryInferred&&valid.has(m.categoryId)&&m.description)
   .map(m=>({categoryId:m.categoryId,date:m.date,key:conceptKey(m.description)}));
 const exact=majorityCategory(past.filter(m=>m.key===key));if(exact)return exact;
 const kw=words(key),kset=new Set(kw);
 const similar=past.filter(m=>{
   if(m.key.length<3)return false;
   if(m.key.startsWith(key)||key.startsWith(m.key+" "))return true;
   const mw=words(m.key);if(!mw.length||!kw.length)return false;
   const mset=new Set(mw);
   return mw.every(w=>kset.has(w))||kw.every(w=>mset.has(w));
 });
 const near=majorityCategory(similar);if(near)return near;
 const padded=` ${key} `,named=categories.filter(c=>{const n=conceptKey(c.name);return n.length>=3&&padded.includes(` ${n} `)});
 if(named.length===1)return named[0].id;
 // Una palabra del concepto es propia del nombre de una sola categoría («zapatillas calzado» → Ropa y calzado).
 const cw=new Set(nameWords(description)),byWord=categories.filter(c=>nameWords(c.name).some(w=>cw.has(w)));
 if(byWord.length===1)return byWord[0].id;
 return categoryFromName(description,categories,false);
}
