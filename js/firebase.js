// Punto único de entrada a Firebase para la app.
// En la web publicada carga siempre el SDK oficial (gstatic, versión fijada).
// Solo en un servidor local (localhost / 127.0.0.1) y con ?mock en la URL carga el simulador en memoria de
// js/dev/firebase-mock.js, para probar la app sin iniciar sesión y sin tocar los datos reales de Firestore.
// Al cambiar la versión del SDK, sube también la constante CACHE de sw.js.
const FIREBASE_VERSION = "12.19.0";
const SDK = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;

const isLocalHost = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
export const usingMock = isLocalHost && new URLSearchParams(location.search).has("mock");

const [appSdk, authSdk, firestoreSdk] = usingMock
  ? await import("./dev/firebase-mock.js").then(mock => [mock, mock, mock])
  : await Promise.all([
      import(`${SDK}/firebase-app.js`),
      import(`${SDK}/firebase-auth.js`),
      import(`${SDK}/firebase-firestore.js`)
    ]);

export const { initializeApp } = appSdk;
export const { getAuth, GoogleAuthProvider, signInWithPopup, signInWithCredential, onAuthStateChanged, signOut } = authSdk;
export const {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection, getDoc, getDocFromServer,
  getDocFromCache, getDocs, getDocsFromServer, getDocsFromCache, setDoc, deleteDoc, runTransaction, onSnapshot, query, where, limit
} = firestoreSdk;
