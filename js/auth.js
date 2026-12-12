// Inicio de sesión con Google y lista de usuarios permitidos.
import { firebaseConfig } from "../firebase-config.js";
import { escapeHtml } from "./core/format.js";
import { auth, db, startApp, stopApp, withReadTimeout } from "./data/persistence.js";
import { GoogleAuthProvider, doc, getDoc, onAuthStateChanged, signInWithCredential, signInWithPopup, signOut } from "./firebase.js";
import { uiConfirm } from "./ui/dialogs.js";
import { el } from "./ui/dom.js";
import { syncBackTrap } from "./ui/navigation.js";
import { closeQuickSheet } from "./ui/quick-sheet.js";

// ---------- Autenticación con Google + lista de permitidos ----------
// La sesión de Firebase persiste en IndexedDB: al abrir la app se muestra "Comprobando sesión…" (sin botón) hasta que
// onAuthStateChanged la restaura. Solo se cierra sesión cuando el acceso está denegado de verdad, nunca por un fallo de red.
let authBusy=true,pendingUser=null; // true: el HTML inicial ya muestra "Comprobando sesión…"
const allowKey=uid=>"allow:"+uid;
export function showAuthScreen(show){el("authScreen").hidden=!show;document.querySelector(".app").hidden=show;document.querySelector(".mobile-nav").hidden=show;el("fabAdd").hidden=show;if(show)closeQuickSheet();else syncBackTrap()}
export function setAuthStatus(msg,isError=false,busy=false){
 const n=el("authStatus");authBusy=busy;
 n.closest(".auth-card").classList.toggle("is-busy",busy);
 n.innerHTML=busy?`<span class="spinner" aria-hidden="true"></span><span>${escapeHtml(msg)}</span>${pendingUser?'<span class="auth-note">Preparando tu Dashboard</span>':""}`:escapeHtml(msg||"");
 n.classList.toggle("error",!!isError);
}
// Devuelve "yes" (está en la lista), "no" (no está o Firestore lo deniega) o "unknown" (sin conexión u otro error temporal).
async function checkAllowed(email){
 try{const snap=await withReadTimeout(getDoc(doc(db,"allowlist",String(email||"").toLowerCase())),4000);return snap.exists()?"yes":"no"}
 catch(err){return err.code==="permission-denied"?"no":"unknown"}
}
// Botón oficial de Google (Google Identity Services): entrega el token de identidad directamente a la web, sin pasar por
// el dominio intermedio de Firebase (authDomain), que algunos navegadores aíslan (Safari, navegadores dentro de apps…) y
// provoca "missing initial state". Necesita googleClientId en firebase-config.js y el dominio en los orígenes autorizados
// del cliente OAuth (Google Cloud → Credenciales). Sin eso, o si la librería no carga, se usa la ventana emergente de siempre.
const GIS_CLIENT_ID=String(firebaseConfig.googleClientId||"").trim();
let gisRendered=false;
function gisAvailable(){return !!(GIS_CLIENT_ID&&window.google&&google.accounts&&google.accounts.id)}
function renderGisButton(){
 if(gisRendered||!gisAvailable())return;
 try{
   google.accounts.id.initialize({client_id:GIS_CLIENT_ID,callback:onGisCredential,ux_mode:"popup",auto_select:false,itp_support:true,use_fedcm_for_prompt:true});
   const box=el("gisButton");box.hidden=false;
   google.accounts.id.renderButton(box,{type:"standard",theme:"outline",size:"large",text:"signin_with",shape:"pill",logo_alignment:"left",locale:"es",width:Math.min(320,Math.max(200,box.clientWidth||320))});
   gisRendered=true;
 }catch(err){console.warn("No se pudo mostrar el botón de Google; se usa la ventana emergente",err);gisRendered=false}
}
async function onGisCredential(resp){
 setAuthStatus("Entrando…",false,true);
 try{await signInWithCredential(auth,GoogleAuthProvider.credential(resp&&resp.credential))}
 catch(err){console.error(err);setAuthStatus("No se pudo iniciar sesión: "+(err.code||err.message),true)}
}
// Muestra el botón oficial si está disponible; si no, el de la ventana emergente. El enlace de reserva siempre acompaña al oficial.
function showLoginButtons(show){
 el("authAccessNote").hidden=!show;
 if(!show){el("gisButton").hidden=true;el("loginGoogle").hidden=true;el("loginFallback").hidden=true;return}
 renderGisButton();
 const useGis=gisRendered;
 el("gisButton").hidden=!useGis;el("loginGoogle").hidden=useGis;el("loginFallback").hidden=!useGis;
}
async function login(){
 setAuthStatus("Abriendo la ventana de Google…",false,true);
 const provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:"select_account"});
 try{await signInWithPopup(auth,provider)}
 catch(err){
   const code=err.code||"";
   if(code==="auth/popup-blocked"||code==="auth/operation-not-supported-in-this-environment"){
     setAuthStatus("El navegador ha bloqueado la ventana de Google. Permite las ventanas emergentes para esta web y vuelve a pulsar «Entrar con Google».",true);
   }else if(code==="auth/popup-closed-by-user"||code==="auth/cancelled-popup-request"){
     setAuthStatus("");
   }else if(code==="auth/unauthorized-domain"){
     setAuthStatus("Este dominio no está autorizado en Firebase. Añádelo en Authentication → Settings → Dominios autorizados.",true);
   }else{
     setAuthStatus("No se pudo iniciar sesión: "+(code||err.message),true);
   }
 }
}
async function logout(){if(!(await uiConfirm("Tendrás que volver a entrar con Google la próxima vez.",{title:"¿Cerrar sesión?",confirmText:"Cerrar sesión"})))return;stopApp();await signOut(auth)}
async function enterApp(user){
 showLoginButtons(false);el("authRetry").hidden=true;
 setAuthStatus("Comprobando acceso…",false,true);
 const verdict=await checkAllowed(user.email);
 if(verdict==="no"){
   try{localStorage.removeItem(allowKey(user.uid))}catch{}
   setAuthStatus(`La cuenta ${user.email} no está autorizada. Pide que la añadan a la lista de permitidos.`,true);
   await signOut(auth);return;
 }
 let cached=false;try{cached=localStorage.getItem(allowKey(user.uid))==="1"}catch{}
 if(verdict==="unknown"&&!cached){
   setAuthStatus("No se pudo comprobar el acceso. Revisa la conexión y vuelve a intentarlo.",true);
   el("authRetry").hidden=false;return;
 }
 if(verdict==="yes"){try{localStorage.setItem(allowKey(user.uid),"1")}catch{}}
 try{await startApp(user)}
 catch(err){
   console.error(err);
   if(err.code==="permission-denied"){
     setAuthStatus("Firestore ha denegado el acceso. Revisa las reglas (firestore.rules) y la lista de permitidos.",true);
     await signOut(auth);return;
   }
   setAuthStatus("Error cargando los datos: "+(["deadline-exceeded","local-storage-timeout"].includes(err.code)?err.message:(err.code||err.message)),true);
   el("authRetry").hidden=false;
 }
}

// Enganche de eventos y arranque de este apartado (lo llama js/app.js una sola vez).
export function initAuth(){
 // La librería carga en segundo plano: si llega después de mostrar la pantalla de acceso, se cambia al botón oficial.
 window.onGoogleLibraryLoad=()=>{if(!pendingUser&&!el("authScreen").hidden&&!el("loginGoogle").hidden)showLoginButtons(true)};
 onAuthStateChanged(auth,user=>{
  pendingUser=user;
  if(!user){
    showLoginButtons(true);el("authRetry").hidden=true;
    if(authBusy)setAuthStatus(""); // deja visibles los mensajes de error; quita solo el "Comprobando…"
    stopApp();return;
  }
  enterApp(user);
 });
 el("loginGoogle").onclick=login;el("loginFallback").onclick=login;el("logoutSidebar").onclick=logout;el("logoutSettings").onclick=logout;el("logoutMore").onclick=logout;
 el("authRetry").onclick=()=>{if(pendingUser)enterApp(pendingUser)};
}
