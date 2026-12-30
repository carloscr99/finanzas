// Service worker de Mis Finanzas: cachea la "carcasa" de la app para que, instalada en el móvil, abra al instante
// y también sin conexión. Los datos (Firestore), el login (Google) y las cotizaciones (prices.json) nunca pasan por aquí.
//
// Sube la versión de CACHE cada vez que cambie la lista PRECACHE o una librería de vendor/ o de Firebase.
// Los ficheros propios de la app (index.html, css/, js/, icons.svg) se piden a la red en cada apertura (con revalidación,
// así nunca se mezclan ficheros de dos versiones) y la caché solo se usa sin conexión: no hace falta subir CACHE al cambiarlos.
// Al añadir un módulo nuevo en js/ hay que apuntarlo aquí (la prueba scripts/test-service-worker.mjs lo comprueba).
const CACHE = "finanzas-v19";
const BADGE_CACHE = "finanzas-notification-badge";
const APP_FILES = [
  "./",
  "./index.html",
  "./css/app.css",
  "./icons.svg",
  "./js/app.js",
  "./js/icons.js",
  "./js/firebase.js",
  "./js/app-state.js",
  "./js/auth.js",
  "./js/data/apple-pay.js",
  "./js/data/meta.js",
  "./js/data/persistence.js",
  "./js/data/portfolio.js",
  "./js/data/prices.js",
  "./js/data/splits.js",
  "./js/pages/assets.js",
  "./js/pages/budget.js",
  "./js/pages/categories.js",
  "./js/pages/dashboard.js",
  "./js/pages/goals.js",
  "./js/pages/movements.js",
  "./js/pages/reconcile.js",
  "./js/pages/recurring.js",
  "./js/pages/settings.js",
  "./js/pages/split.js",
  "./js/ui/category-picker.js",
  "./js/ui/charts.js",
  "./js/ui/dialogs.js",
  "./js/ui/dom.js",
  "./js/ui/icon-picker.js",
  "./js/ui/navigation.js",
  "./js/ui/period.js",
  "./js/ui/push.js",
  "./js/ui/quick-sheet.js",
  "./js/ui/rankings.js",
  "./js/ui/render.js",
  "./js/core/accounts.js",
  "./js/core/dates.js",
  "./js/core/format.js",
  "./js/core/goals.js",
  "./js/core/categorize.js",
  "./js/core/interest.js",
  "./js/core/reconcile.js",
  "./js/core/savings.js",
  "./js/core/recurring.js",
  "./js/core/split.js",
  "./js/core/state.js",
  "./js/core/store.js",
  "./js/core/sync.js",
  "./js/core/text.js",
  "./js/core/xirr.js",
  "./firebase-config.js",
  "./push-config.js"
];
const STATIC_FILES = [
  "./manifest.webmanifest?v=12",
  "./icon-192.png",
  "./icon-192.png?v=12",
  "./icon-512.png?v=12",
  "./icon-maskable.png?v=12",
  "./badge-96.png",
  "./apple-touch-icon.png?v=12",
  "./vendor/chart.umd.min.js",
  "./vendor/sweetalert2.all.min.js",
  "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js",
  "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js"
];
const PRECACHE = [...APP_FILES, ...STATIC_FILES];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE)
      // Cada recurso se añade por separado: si uno falla (p. ej. sin red) no se cancela la instalación entera.
      .then(cache => Promise.all(PRECACHE.map(url => cache.add(new Request(url, { cache: "no-cache" })).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== BADGE_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Ruta relativa al ámbito del service worker (la app vive en /finanzas/ en GitHub Pages), p. ej. "js/app.js".
function scopePath(url) {
  const base = new URL(self.registration?.scope || "./", self.location.href).pathname;
  return url.pathname.startsWith(base) ? url.pathname.slice(base.length) : null;
}
function routeFor(req) {
  if (req.method !== "GET") return "network";
  const url = new URL(req.url);
  if (req.mode === "navigate") return "page";
  if (url.origin === self.location.origin) {
    const path = scopePath(url);
    if (path === null) return "network";
    // Código de la app, con todas sus carpetas (js/, js/core, js/data, js/pages, js/ui): red primero (revalidando), caché sin
    // conexión. Si una carpeta se queda fuera, el navegador guarda esos módulos 10 minutos y tras publicar conviven con un index.html nuevo. El simulador de pruebas (js/dev/) nunca se guarda.
    if (path === "" || path === "index.html" || /^(css\/[\w-]+\.css|js\/(?:(?:core|data|pages|ui)\/)?[\w-]+\.js|icons\.svg|firebase-config\.js|push-config\.js)$/.test(path)) return "app";
    // Iconos, manifest y librerías fijadas de vendor/: caché primero.
    if (/^(manifest\.webmanifest|icon-192\.png|icon-512\.png|icon-maskable\.png|badge-96\.png|apple-touch-icon\.png|vendor\/[\w.-]+\.js)$/.test(path)) return "static";
    // Todo lo demás (prices.json, js/dev/…) va directo a la red.
    return "network";
  }
  if (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) return "static";
  // Firestore, autenticación de Google y fuentes van directo a la red.
  return "network";
}

self.addEventListener("fetch", event => {
  const req = event.request;
  const route = routeFor(req);
  if (route === "page") {
    event.respondWith(
      fetch(req)
        .then(res => { if (res.ok) putInCache(req, res.clone()); return res; })
        .catch(() => caches.match(req).then(hit => hit || caches.match("./index.html")))
    );
  } else if (route === "app") {
    event.respondWith(
      fetch(req, { cache: "no-cache" })
        .then(res => { if (res.ok) putInCache(req, res.clone()); return res; })
        .catch(error => caches.match(req, { ignoreSearch: true }).then(hit => hit || Promise.reject(error)))
    );
  } else if (route === "static") {
    event.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => { if (res.ok) putInCache(req, res.clone()); return res; }))
    );
  }
  // "network": sin respondWith, el navegador lo pide a la red como siempre.
});

// Los avisos que comparten etiqueta se sustituyen. Cada etiqueta cuenta una vez hasta abrir la app.
let badgeUpdate = Promise.resolve();
function updateAppBadge(tag, displayed = true) {
  if (!/\biPhone\b/i.test(self.navigator?.userAgent || "") || typeof self.navigator.setAppBadge !== "function") {
    return Promise.resolve();
  }
  // Serializa las llegadas y la apertura de la app para que no se pierda ningún aviso ni reaparezca un contador leído.
  badgeUpdate = badgeUpdate.then(async () => {
    if (!await displayed) return;
    const cache = await caches.open(BADGE_CACHE);
    const key = new URL(".push-badge", self.registration.scope).href;
    if (!tag) {
      await Promise.all([cache.delete(key), self.navigator.setAppBadge(0)]);
      return;
    }
    const previous = await cache.match(key);
    const pending = new Set(previous ? await previous.json() : []);
    pending.add(tag);
    await cache.put(key, new Response(JSON.stringify([...pending])));
    await self.navigator.setAppBadge(pending.size);
  }).catch(error => console.warn("No se pudo actualizar el contador de avisos", error));
  return badgeUpdate;
}

self.addEventListener("message", event => {
  if (event.data?.type === "clear-notification-badge") event.waitUntil(updateAppBadge());
  if (event.data?.type === "test-notification-shown") event.waitUntil(updateAppBadge("finanzas-prueba"));
});

// Notificaciones push (Web Push estándar + VAPID). El emisor manda un JSON pequeño:
// { title, body, tag, url, kind }. Si el payload no es JSON, se muestra el texto tal cual.
self.addEventListener("push", event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : "" };
  }
  const title = payload.title || "Mis Finanzas";
  // URLs absolutas: algunos navegadores no cargan bien los iconos relativos y acaban mostrando su propio logo.
  // `icon` es el favicon de la app; `badge` es su silueta monocroma para la barra de estado de Android.
  const scope = self.registration.scope || self.location.href;
  const options = {
    body: payload.body || "",
    icon: new URL("icon-192.png", scope).href,
    badge: new URL("badge-96.png", scope).href,
    tag: payload.tag || "finanzas",
    data: { url: payload.url || "./" }
  };
  const displayed = self.registration.showNotification(title, options).then(
    () => true,
    error => {
      console.error("No se pudo mostrar la notificación", error);
      return false;
    }
  );
  event.waitUntil(Promise.all([displayed, updateAppBadge(options.tag, displayed)]));
});

// Al tocar la notificación: reutiliza la pestaña/app abierta y la lleva a la página adecuada.
self.addEventListener("notificationclick", event => {
  event.notification.close();
  // La app puede vivir en un subdirectorio (GitHub Pages): se resuelve contra el scope del service worker.
  const scope = self.registration.scope || self.location.href;
  const scopeOrigin = new URL(scope).origin;
  const target = new URL(event.notification.data?.url || "./", scope).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin !== scopeOrigin) continue;
      await client.focus();
      if ("navigate" in client) await client.navigate(target).catch(() => null);
      return;
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});

function putInCache(req, res) {
  return caches.open(CACHE).then(cache => cache.put(req, res)).catch(() => null);
}
