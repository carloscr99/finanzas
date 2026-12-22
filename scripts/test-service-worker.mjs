// Pruebas del service worker: eventos push y notificationclick, y qué ficheros guarda en caché, sin navegador real.
// Se ejecutan con: npm test (o node scripts/test-service-worker.mjs)
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "..", "sw.js"), "utf8");
const scope = "https://carloscr99.github.io/finanzas/";

const handlers = {};
const notifications = [];
const focused = [];
const navigated = [];
const opened = [];
const badgeCounts = [];
const badgeState = new Map();

const selfStub = {
  addEventListener(type, handler) { handlers[type] = handler; },
  skipWaiting() {},
  navigator: {
    userAgent: "iPhone",
    setAppBadge: async count => badgeCounts.push(count)
  },
  clients: {
    claim() {},
    matchAll: async () => [{ url: `${scope}index.html`, focus: async () => focused.push(true), navigate: async url => navigated.push(url) }],
    openWindow: async url => opened.push(url)
  },
  registration: {
    scope,
    showNotification: async (title, options) => notifications.push({ title, options })
  },
  location: { href: `${scope}sw.js`, origin: new URL(scope).origin }
};

const context = vm.createContext({
  self: selfStub,
  caches: {
    open: async name => {
      if (name !== "finanzas-notification-badge") return { add: async () => null, put: async () => null };
      return {
        match: async key => badgeState.get(key)?.clone(),
        put: async (key, response) => badgeState.set(key, response),
        delete: async key => badgeState.delete(key)
      };
    },
    keys: async () => [],
    delete: async () => null,
    match: async () => null
  },
  fetch: async () => ({ ok: true, clone() { return this; } }),
  Response,
  URL,
  Promise,
  console,
  setTimeout,
  clearTimeout
});

vm.runInContext(source, context, { filename: "sw.js" });

function dispatch(type, event) {
  let pending;
  event.waitUntil = value => { pending = value; };
  handlers[type](event);
  return pending;
}

let checks = 0;
async function test(name, fn) {
  await fn();
  checks++;
  console.log(`ok ${checks} - ${name}`);
}

await test("registra los eventos push y notificationclick", () => {
  assert.equal(typeof handlers.push, "function");
  assert.equal(typeof handlers.notificationclick, "function");
});

await test("muestra la notificación con título, cuerpo, icono y destino", async () => {
  notifications.length = 0;
  await dispatch("push", {
    data: {
      json: () => ({
        title: "Mañana vence un pago",
        body: "Alquiler · 900,00 €",
        tag: "finanzas-gastos-2026-11-04",
        url: "./?page=recurring"
      })
    }
  });
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].title, "Mañana vence un pago");
  assert.equal(notifications[0].options.body, "Alquiler · 900,00 €");
  assert.equal(notifications[0].options.icon, `${scope}icon-192.png`);
  assert.equal(notifications[0].options.badge, `${scope}badge-96.png`);
  assert.equal(notifications[0].options.tag, "finanzas-gastos-2026-11-04");
  assert.equal(notifications[0].options.data.url, "./?page=recurring");
});

await test("si el payload no es JSON, muestra el texto recibido", async () => {
  notifications.length = 0;
  await dispatch("push", {
    data: {
      json: () => { throw new Error("no es JSON"); },
      text: () => "Aviso de prueba"
    }
  });
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].title, "Mis Finanzas");
  assert.equal(notifications[0].options.body, "Aviso de prueba");
});

await test("el contador acumula avisos por etiqueta y abrir la app lo borra", async () => {
  badgeState.clear();
  badgeCounts.length = 0;
  const push = tag => dispatch("push", { data: { json: () => ({ tag }) } });
  await Promise.all([push("gastos"), push("inversiones"), push("gastos")]);
  assert.deepEqual(badgeCounts, [1, 2, 2]);
  const displayed = notifications.length;
  await dispatch("message", { data: { type: "clear-notification-badge" } });
  assert.equal(notifications.length, displayed);
  assert.equal(badgeCounts.at(-1), 0);
  await dispatch("message", { data: { type: "test-notification-shown" } });
  assert.equal(badgeCounts.at(-1), 1);
});

await test("Android muestra el aviso sin actualizar el contador de iPhone", async () => {
  selfStub.navigator.userAgent = "Android";
  badgeCounts.length = 0;
  const displayed = notifications.length;
  await dispatch("push", {});
  assert.equal(notifications.length, displayed + 1);
  assert.deepEqual(badgeCounts, []);
  selfStub.navigator.userAgent = "iPhone";
});

await test("al tocar la notificación enfoca la app y abre la página indicada", async () => {
  focused.length = 0;
  navigated.length = 0;
  opened.length = 0;
  let closed = false;
  await dispatch("notificationclick", {
    notification: {
      close() { closed = true; },
      data: { url: "./?page=recurring" }
    }
  });
  assert.equal(closed, true);
  assert.equal(focused.length, 1);
  assert.deepEqual(navigated, [`${scope}?page=recurring`]);
  assert.equal(opened.length, 0);
});

await test("si no hay ventanas abiertas, abre una nueva en el destino", async () => {
  selfStub.clients.matchAll = async () => [];
  focused.length = 0;
  navigated.length = 0;
  opened.length = 0;
  await dispatch("notificationclick", {
    notification: {
      close() {},
      data: { url: "./?page=assets" }
    }
  });
  assert.equal(focused.length, 0);
  assert.equal(opened.length, 1);
  assert.equal(opened[0], `${scope}?page=assets`);
});

// ---------- Caché de la app (fetch) ----------
const root = join(here, "..");
const run = code => vm.runInContext(code, context);
const route = (path, mode = "cors", method = "GET") => run("routeFor")({ url: new URL(path, scope).href, mode, method });

await test("PRECACHE incluye todos los ficheros propios que carga la app", () => {
  const precache = run("PRECACHE");
  const modules = ["js", "js/core", "js/data", "js/pages", "js/ui"].flatMap(dir => readdirSync(join(root, dir)).filter(f => f.endsWith(".js")).map(f => `./${dir}/${f}`));
  const html = readFileSync(join(root, "index.html"), "utf8");
  const local = [...html.matchAll(/(?:src|href)="((?:css|js|vendor)\/[^"]+)"/g)].map(m => `./${m[1]}`);
  for (const file of [...modules, ...local, "./icons.svg", "./index.html", "./firebase-config.js", "./push-config.js"]) {
    assert.ok(precache.includes(file), `falta ${file} en PRECACHE de sw.js`);
  }
  for (const file of precache.filter(f => f.startsWith("./") && f !== "./")) {
    const path = join(root, file.slice(2).split("?")[0]);
    assert.ok(readdirSync(dirname(path)).includes(path.split(/[\\/]/).pop()), `${file} está en PRECACHE pero no existe`);
  }
  assert.ok(!precache.some(f => f.includes("/dev/")), "el simulador de pruebas no se guarda en caché");
});

await test("la app se pide a la red primero; iconos y librerías, a la caché", () => {
  assert.equal(route("./", "navigate"), "page");
  assert.equal(route("./?page=assets", "navigate"), "page");
  for (const path of ["./index.html", "./js/app.js", "./js/core/sync.js", "./js/data/persistence.js", "./js/pages/dashboard.js", "./js/ui/charts.js", "./css/app.css", "./icons.svg", "./firebase-config.js"]) assert.equal(route(path), "app", path);
  for (const path of ["./vendor/chart.umd.min.js", "./vendor/xlsx.full.min.js", "./icon-192.png?v=12", "./manifest.webmanifest?v=12", "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js"]) assert.equal(route(path), "static", path);
  for (const path of ["./prices.json", "./js/dev/firebase-mock.js", "./js/dev/demo-data.json", "https://firestore.googleapis.com/x", "https://fonts.googleapis.com/css2"]) assert.equal(route(path), "network", path);
  assert.equal(route("./js/app.js", "cors", "POST"), "network");
  assert.equal(route("https://carloscr99.github.io/otra-web/js/app.js"), "network", "otra web del mismo dominio");
});

console.log(`\n${checks} comprobaciones correctas.`);
