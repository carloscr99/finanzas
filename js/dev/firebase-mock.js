// SIMULADOR DE FIREBASE SOLO PARA PRUEBAS LOCALES. Nunca se carga en la web publicada (ver js/firebase.js).
// Uso: servir la carpeta en http://localhost:8000 y abrir http://localhost:8000/?mock
//   ?mock                 → datos de demostración (js/dev/demo-data.json, inventados)
//   ?mock=fichero.json    → un JSON exportado desde Ajustes (p. ej. ?mock=mis-finanzas-importacion-excel.json,
//                           que está ignorado por git y no se publica)
//   &legacy=1             → lo sirve todo en el documento principal (formato antiguo) para probar la migración
//   &denied=1             → simula además las reglas antiguas (no se pueden leer los documentos de año)
//   &nosplits=1           → simula que falta publicar la regla de los gastos compartidos (users/{uid}/splits)
//   &signedout=1          → arranca sin sesión (pantalla de acceso)
// Los datos viven en memoria: los guardados funcionan (y se ven en la consola) pero se pierden al recargar.
const params = new URLSearchParams(location.search);
const SOURCE = params.get("mock") || "js/dev/demo-data.json";
const LEGACY = params.has("legacy");
const DENIED = params.has("denied");
const USER = { uid: "mock-uid", email: "prueba@example.com", displayName: "Usuario de prueba", emailVerified: true };

const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const store = new Map(); // ruta del documento → datos
const listeners = new Set();
// Para inspeccionar desde la consola del navegador lo que la app ha guardado: __finanzasMock.store
globalThis.__finanzasMock = { store };
let seeded = null;

function seed() {
  return seeded ||= (async () => {
    const res = await fetch(new URL(SOURCE, document.baseURI), { cache: "no-store" });
    if (!res.ok) throw new Error(`Simulador: no se puede leer ${SOURCE} (HTTP ${res.status})`);
    const data = await res.json();
    const base = `users/${USER.uid}`;
    store.set(`allowlist/${USER.email}`, { enabled: true });
    if (LEGACY) {
      store.set(base, clone(data));
    } else {
      const { movements = [], ...main } = clone(data);
      store.set(base, { ...main, schema: 2 });
      for (const m of movements) {
        const y = String(m.date || "").slice(0, 4);
        const path = `${base}/years/${y}`;
        if (!store.has(path)) store.set(path, { movements: [] });
        store.get(path).movements.push(m);
      }
    }
    console.info(`Simulador de Firebase: datos de ${SOURCE}`, [...store.keys()]);
  })();
}

// ---------- Rutas ----------
const join = (parent, segments) => [parent?.path, ...segments].filter(Boolean).join("/");
const lastSegment = path => path.split("/").at(-1);
export function doc(parent, ...segments) { const path = join(parent, segments); return { type: "document", path, id: lastSegment(path) }; }
export function collection(parent, ...segments) { const path = join(parent, segments); return { type: "collection", path, id: lastSegment(path) }; }
export const where = (field, operator, value) => ({ kind: "where", field, operator, value });
export const limit = count => ({ kind: "limit", count });
export const query = (ref, ...constraints) => ({ ...ref, constraints });
const childrenOf = colPath => [...store.keys()].filter(p => p.startsWith(colPath + "/") && !p.slice(colPath.length + 1).includes("/"));

const META = Object.freeze({ fromCache: false, hasPendingWrites: false });
function docSnap(path) {
  const data = clone(store.get(path));
  return { id: lastSegment(path), ref: { type: "document", path, id: lastSegment(path) }, exists: () => data !== undefined, data: () => clone(data), metadata: META };
}
function querySnap(ref) {
  let docs = childrenOf(ref.path).sort().map(docSnap);
  for (const constraint of ref.constraints || []) {
    if (constraint.kind === "where") {
      if (constraint.operator !== "==") throw new Error("Simulador: filtro no admitido");
      docs = docs.filter(snap => snap.data()?.[constraint.field] === constraint.value);
    }
    if (constraint.kind === "limit") docs = docs.slice(0, constraint.count);
  }
  return { docs, size: docs.length, empty: !docs.length, forEach: fn => docs.forEach(fn), metadata: META };
}
function denied(path) {
  if (params.has("nosplits") && /\/splits(\/|$)/.test(path)) throw Object.assign(new Error("Simulador: permiso denegado"), { code: "permission-denied" });
  if (DENIED && /\/years(\/|$)/.test(path)) throw Object.assign(new Error("Simulador: permiso denegado"), { code: "permission-denied" });
}

// ---------- Firestore ----------
export const initializeFirestore = () => ({ mock: true });
export const persistentLocalCache = () => ({});
export const persistentMultipleTabManager = () => ({});
export async function getDoc(ref) { await seed(); denied(ref.path); return docSnap(ref.path); }
export const getDocFromServer = getDoc;
export async function getDocFromCache() { throw Object.assign(new Error("Simulador: sin caché local"), { code: "unavailable" }); }
export async function getDocs(ref) { await seed(); denied(ref.path); return querySnap(ref); }
export const getDocsFromServer = getDocs;
export async function getDocsFromCache() { throw Object.assign(new Error("Simulador: sin caché local"), { code: "unavailable" }); }

function write(path, data) {
  const bytes = data === undefined ? 0 : new Blob([JSON.stringify(data)]).size;
  console.log(data === undefined ? `Simulador: borrado ${path}` : `Simulador: guardado ${path} (${bytes} bytes)`);
  if (data === undefined) store.delete(path); else store.set(path, clone(data));
}
function notify() { for (const l of listeners) queueMicrotask(l.emit); }

export async function setDoc(ref, data) { await seed(); denied(ref.path); write(ref.path, data); notify(); }
export async function deleteDoc(ref) { await seed(); denied(ref.path); write(ref.path, undefined); notify(); }
export async function runTransaction(_db, fn) {
  await seed();
  const writes = [];
  const tx = {
    get: async ref => { denied(ref.path); return docSnap(ref.path); },
    set: (ref, data) => { writes.push([ref.path, clone(data)]); return tx; },
    delete: ref => { writes.push([ref.path, undefined]); return tx; }
  };
  const result = await fn(tx);
  for (const [path, data] of writes) write(path, data);
  if (writes.length) notify();
  return result;
}
export function onSnapshot(ref, ...args) {
  const fns = args.filter(a => typeof a === "function");
  const [next, error] = fns;
  const listener = {
    emit: async () => {
      try {
        await seed();
        denied(ref.path);
        next(ref.type === "collection" ? querySnap(ref) : docSnap(ref.path));
      } catch (err) { error?.(err); }
    }
  };
  listeners.add(listener);
  queueMicrotask(listener.emit);
  return () => listeners.delete(listener);
}

// ---------- App y autenticación ----------
export const initializeApp = config => ({ mock: true, options: config });
const authListeners = new Set();
let currentUser = params.has("signedout") ? null : USER;
const auth = { get currentUser() { return currentUser; } };
export const getAuth = () => auth;
function setUser(user) { currentUser = user; for (const cb of authListeners) setTimeout(() => cb(currentUser), 0); }
export function onAuthStateChanged(_auth, cb) { authListeners.add(cb); setTimeout(() => cb(currentUser), 0); return () => authListeners.delete(cb); }
export function GoogleAuthProvider() { this.setCustomParameters = () => {}; }
GoogleAuthProvider.credential = () => ({ mock: true });
export async function signInWithPopup() { setUser(USER); return { user: USER }; }
export async function signInWithCredential() { setUser(USER); return { user: USER }; }
export async function signOut() { setUser(null); }
