// Pruebas unitarias de la lógica de la app (js/core/) sin navegador ni Firebase: recurrentes con último pago,
// vencimientos, intereses, objetivos de ahorro y cuadre con el extracto del banco.
// Importa los módulos de js/core/ y los ejecuta con un estado de prueba y la fecha fijada.
// Se ejecutan con: npm test (o node scripts/test-app-features.mjs)
import assert from "node:assert/strict";
import { setTodayForTests } from "../js/core/dates.js";
import { bindState } from "../js/core/store.js";
import { euro as euroFormat } from "../js/core/format.js";
import { rc } from "../js/core/reconcile.js";
import * as dates from "../js/core/dates.js";
import * as accounts from "../js/core/accounts.js";
import * as interest from "../js/core/interest.js";
import * as categorize from "../js/core/categorize.js";
import * as recurring from "../js/core/recurring.js";
import * as goals from "../js/core/goals.js";
import * as reconcile from "../js/core/reconcile.js";
import * as state from "../js/core/state.js";
import * as split from "../js/core/split.js";
import * as savings from "../js/core/savings.js";

// La lógica vive en módulos ES (js/core/) que se importan tal cual; el estado de prueba se enlaza con bindState
// y la fecha de «hoy» se fija con setTodayForTests.
let current;
bindState(() => current);
const app = {
  ...dates, ...accounts, ...interest, ...categorize, ...recurring, ...goals, ...reconcile, ...state, ...split, ...savings,
  setState(s) { current = s; },
  setToday(t) { setTodayForTests(t); },
  rc,
  euro: euroFormat
};

let checks = 0;
function test(name, body) {
  body();
  checks++;
  console.log(`ok ${checks} - ${name}`);
}
const euro = value => app.euro.format(value);
const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} no está a ±${tolerance} de ${expected}`);

function baseState() {
  return {
    categories: [
      { id: "c-tr", type: "Inversión", name: "Trade Republic" },
      { id: "c-world", type: "Inversión", name: "Amundi MSCI World" },
      { id: "c-coche", type: "Gasto", name: "Coche" }
    ],
    movements: [],
    recurring: [
      { id: "r-tr", type: "Inversión", categoryId: "c-tr", description: "Trade Republic", amount: 250, frequency: "monthly", day: 2, nextDate: "2027-01-02", active: true },
      { id: "r-world", type: "Inversión", categoryId: "c-world", description: "Compra Amundi MSCI World", amount: 200, frequency: "monthly", day: 3, nextDate: "2027-01-03", active: true },
      { id: "r-coche", type: "Gasto", categoryId: "c-coche", description: "Coche", amount: 91.24, frequency: "monthly", day: 11, nextDate: "2027-01-11", endDate: "2027-02-11", active: true }
    ],
    assets: [
      { id: "cc", name: "Santander cuenta corriente", type: "Cuenta corriente", value: 0, refBalance: 1000, refDate: "2026-12-01", refDayNet: 0, createdAt: "2024-01-01" },
      { id: "tr", name: "Trade Republic", type: "Cuenta", value: 2400, interestRate: 2.5 },
      { id: "dep", name: "Santander depósito", type: "Depósito", value: 5000, interestRate: 3, maturityDate: "2027-08-10" },
      { id: "world", name: "Amundi Index MSCI World AE-C", type: "Fondo", isin: "LU0996182563", value: 3300 },
      { id: "deuda", name: "Coche", type: "Deuda", value: 1000, maturityDate: "2027-02-11" }
    ],
    transfers: [], budgets: {}, goals: [], meta: {}
  };
}
function reset(today = "2026-12-06") {
  const s = baseState();
  app.setState(s);
  app.setToday(today);
  return s;
}

// ---------- Fechas ----------
test("las fechas mensuales no se adelantan en meses cortos", () => {
  assert.equal(app.addMonthsISO("2027-01-31", 1, 31), "2027-02-28");
  assert.equal(app.addMonthsISO("2027-02-28", 1, 31), "2027-03-31");
  assert.equal(app.nextDate("2026-12-11", "monthly", 11), "2027-01-11");
  assert.equal(app.nextDate("2026-12-28", "weekly"), "2027-01-04");
  assert.equal(app.nextDate("2026-02-28", "yearly", 28), "2027-02-28");
});

test("los textos de tiempo restante cuentan desde el hoy de la app", () => {
  reset("2026-12-06");
  assert.equal(app.daysUntil("2026-12-13"), 7);
  assert.equal(app.inTimeText("2026-12-06"), "hoy");
  assert.equal(app.inTimeText("2026-12-07"), "mañana");
  assert.equal(app.inTimeText("2026-12-05"), "hace 1 día");
  assert.equal(app.inTimeText("2026-12-26"), "en 20 días");
  assert.equal(app.inTimeText("2027-08-10"), "en 8 meses");
  assert.equal(app.inTimeText("2029-12-06"), "en 3 años");
});

// ---------- Recurrentes con último pago ----------
test("un recurrente con último pago cuenta los pagos que quedan y termina después", () => {
  const coche = { frequency: "monthly", day: 11, nextDate: "2027-01-11", endDate: "2027-02-11" };
  assert.equal(app.recurringRemaining(coche), 2);
  assert.equal(app.recurringEnded(coche), false);
  assert.equal(app.recurringEnded({ ...coche, nextDate: "2027-02-11" }), false, "el último pago aún se genera");
  assert.equal(app.recurringEnded({ ...coche, nextDate: "2027-03-11" }), true);
  assert.equal(app.recurringRemaining({ ...coche, nextDate: "2027-03-11" }), 0);
  assert.equal(app.recurringEnded({ nextDate: "2027-03-11" }), false, "sin último pago no termina nunca");
  assert.equal(app.recurringRemaining({ nextDate: "2027-03-11" }), 0);
});

// ---------- Intereses ----------
test("el interés solo aplica a cuentas, depósitos y seguros, y se descuenta el 19 % de IRPF", () => {
  const s = reset();
  const byId = id => s.assets.find(a => a.id === id);
  assert.equal(app.assetInterestRate(byId("tr")), 2.5);
  assert.equal(app.assetInterestRate({ ...byId("world"), interestRate: 5 }), 0, "un fondo cotiza, no da interés");
  assert.equal(app.assetInterestRate({ ...byId("deuda"), interestRate: 5 }), 0);
  near(app.netRate(2.5), 2.025, 1e-9, "interés neto");
  assert.equal(app.parseRate("2,5"), 2.5);
  assert.equal(app.parseRate("3 %"), 3);
  assert.equal(app.parseRate(""), 0);
  assert.equal(app.parseRate("abc"), null);
  assert.equal(app.parseRate("150"), null);
});

test("los intereses automáticos se suman una vez por mes vencido", () => {
  const s = reset("2027-03-15");
  const tr = s.assets.find(a => a.id === "tr");
  Object.assign(tr, { value: 1200, interestRate: 2.5, interestAuto: true, interestAccruedTo: "2027-01-01" });
  assert.equal(app.accrueInterest(), true);
  // Dos meses (febrero y marzo): 1200 × 2,025 % / 12 = 2,03 € el primero, algo más el segundo.
  near(tr.value, 1204.06, 0.02, "saldo tras dos meses");
  assert.equal(tr.interestAccruedTo, "2027-03-01");
  assert.equal(app.accrueInterest(), false, "en el mismo mes no vuelve a sumar");
  near(tr.value, 1204.06, 0.02, "saldo sin cambios");
});

test("un cambio de interés a mitad de mes se prorratea por días", () => {
  const s = reset("2027-01-20");
  const tr = s.assets.find(a => a.id === "tr");
  Object.assign(tr, { value: 12000, interestRate: 3, interestAuto: true, interestAccruedTo: "2027-01-01", rateChanges: [{ from: "2027-01-16", rate: 2 }, { from: "2027-03-01", rate: 1 }] });
  assert.equal(app.assetRateOn(tr, "2027-01-15"), 3);
  assert.equal(app.assetRateOn(tr, "2027-01-16"), 2);
  assert.equal(app.assetInterestRate(tr), 2, "el tipo vigente hoy ya es el nuevo");
  // Enero: 15 días al 3 % y 16 al 2 %.
  near(app.averageRate(tr, "2027-01-01", "2027-02-01"), (15 * 3 + 16 * 2) / 31, 1e-9, "tipo medio de enero");
  assert.equal(app.accrueInterest(), false, "el mes en curso aún no se suma ni se vuelca el cambio");
  assert.equal(tr.rateChanges.length, 2);
  app.setToday("2027-02-01");
  assert.equal(app.accrueInterest(), true);
  near(tr.value, 12000 + 12000 * ((15 * 3 + 16 * 2) / 31) * 0.81 / 1200, 0.011, "interés de enero prorrateado");
  assert.equal(tr.interestRate, 2, "el cambio ya contado pasa a ser el interés base");
  assert.deepEqual(tr.rateChanges, [{ from: "2027-03-01", rate: 1 }], "el cambio futuro sigue pendiente");
  // Sin sumar solos: el cambio se vuelca en cuanto llega su fecha.
  const dep = s.assets.find(a => a.id === "dep");
  dep.rateChanges = [{ from: "2027-02-10", rate: 0 }];
  assert.equal(app.accrueInterest(), false);
  app.setToday("2027-02-10");
  assert.equal(app.assetInterestRate(dep), 0);
  assert.equal(app.accrueInterest(), true);
  assert.equal(dep.interestRate, undefined);
  assert.equal(dep.rateChanges, undefined);
});

// ---------- Sugerencia de categoría ----------
test("la categoría se sugiere por el historial, por el nombre de la categoría o por el tipo de comercio", () => {
  const s = reset();
  s.categories.push({ id: "c-super", type: "Gasto", name: "Supermercado" }, { id: "c-rest", type: "Gasto", name: "Restaurantes" },
    { id: "c-ocio", type: "Gasto", name: "Ocio" }, { id: "c-gym", type: "Gasto", name: "Gimnasio" }, { id: "c-nom", type: "Ingreso", name: "Nómina" });
  const mov = (description, categoryId, date, extra = {}) => ({ id: description + date, type: "Gasto", description, categoryId, date, amount: 10, ...extra });
  s.movements.push(mov("Mercadona", "c-super", "2026-11-01"), mov("MERCADONA  compra", "c-super", "2026-11-08"),
    mov("Amazon", "c-ocio", "2026-10-01"), mov("Amazon", "c-coche", "2026-10-02"),
    mov("Bar Paco", "c-ocio", "2026-11-02", { categoryInferred: true }),
    { ...mov("Empresa", "c-nom", "2026-11-28"), type: "Ingreso" });
  assert.equal(app.suggestCategory("mercadona", "Gasto"), "c-super", "mismo concepto");
  assert.equal(app.suggestCategory("Merca", "Gasto"), "c-super", "mientras se escribe");
  assert.equal(app.suggestCategory("Mercadona Alzira", "Gasto"), "c-super", "concepto más largo");
  assert.equal(app.suggestCategory("Amazon", "Gasto"), "", "sin mayoría clara no se sugiere");
  assert.equal(app.suggestCategory("Bar Paco", "Gasto"), "c-rest", "lo que eligió la app no cuenta; decide el nombre");
  assert.equal(app.suggestCategory("Cena en el restaurante Kyoto", "Gasto"), "c-rest", "palabra clave en medio del concepto");
  assert.equal(app.suggestCategory("Cuota gimnasio", "Gasto"), "c-gym", "nombre de la categoría en el concepto");
  s.categories.push({ id: "c-transp", type: "Gasto", name: "Transporte" });
  s.movements.push(mov("Metro", "c-ocio", "2026-09-01"), mov("Metro", "c-rest", "2026-09-02"), mov("Metro", "c-transp", "2026-09-03"));
  assert.equal(app.suggestCategory("Metro", "Gasto"), "c-transp", "con el historial repartido decide la palabra clave");
  assert.equal(app.suggestCategory("bus", "Gasto"), "c-transp");
  assert.equal(app.suggestCategory("Billete de tren", "Gasto"), "c-transp");
  assert.equal(app.suggestCategory("Empresa", "Gasto"), "", "solo cuenta el historial del mismo tipo");
  assert.equal(app.suggestCategory("Empresa", "Ingreso"), "c-nom");
  assert.equal(app.suggestCategory("me", "Gasto"), "", "con menos de 3 letras no sugiere");
  assert.equal(app.suggestCategory("Algo nuevo", "Gasto"), "");
});

test("las palabras clave encajan con categorías de nombre compuesto y gana la pista más larga", () => {
  const s = reset();
  const cat = (id, name, type = "Gasto") => ({ id, type, name });
  s.categories = [cat("rest", "Restaurantes y bares"), cat("salud", "Salud y farmacia"), cat("super", "Supermercado"), cat("online", "Compras online"),
    cat("subs", "Suscripciones"), cat("gas", "Gasolina"), cat("transp", "Transporte"), cat("coche", "Coche"), cat("ropa", "Ropa y calzado"),
    cat("tel", "Teléfono"), cat("otros", "Otros gastos"), cat("compartido", "Coche compartido", "Ingreso"), cat("bizum", "Bizum recibido", "Ingreso")];
  const sug = (text, type = "Gasto") => app.suggestCategory(text, type);
  assert.equal(sug("Sopar amb els amics"), "rest");
  assert.equal(sug("McDonald's"), "rest");
  assert.equal(sug("Farmacia"), "salud");
  assert.equal(sug("Compra comida"), "super", "«compra» no arrastra a Compras online");
  assert.equal(sug("Mercadona, compra"), "super", "los signos no estorban");
  assert.equal(sug("Amazon"), "online");
  assert.equal(sug("Amazon Prime"), "subs", "la pista más larga manda");
  assert.equal(sug("Uber Eats"), "rest");
  assert.equal(sug("Uber aeropuerto"), "transp");
  assert.equal(sug("Repsol"), "gas", "con Gasolina, Coche y Transporte gana la más específica");
  assert.equal(sug("Zapatillas calzado"), "ropa", "palabra propia del nombre de una categoría");
  assert.equal(sug("Yoigo"), "tel");
  assert.equal(sug("Bar del cine"), "", "dos pistas distintas: no se sugiere");
  assert.equal(sug("Otros"), "", "las palabras genéricas del nombre no cuentan");
  assert.equal(sug("Noa cotxe", "Ingreso"), "compartido");
  assert.equal(sug("Bizum Pablo", "Ingreso"), "bizum");
  // Las compras que entran solas siguen siendo conservadoras: ni marcas ni varias categorías compatibles.
  const gastos = s.categories.filter(c => c.type === "Gasto");
  assert.equal(app.categoryFromName("Amazon Marketplace", gastos), "");
  assert.equal(app.categoryFromName("Gasolinera Repsol", gastos), "", "Gasolina, Coche y Transporte son compatibles");
  assert.equal(app.categoryFromName("Farmacia Mayor", gastos), "salud");
  assert.equal(app.categoryFromName("Bar La Plaza", gastos), "rest");
});

// ---------- Vencimientos ----------
test("los vencimientos solo aplican a depósitos y seguros, no a cuentas corrientes, fondos ni deudas", () => {
  const s = reset();
  const byId = id => s.assets.find(a => a.id === id);
  assert.equal(app.supportsMaturity(byId("dep")), true);
  assert.equal(app.supportsMaturity(byId("tr")), true);
  assert.equal(app.supportsMaturity(byId("cc")), false);
  assert.equal(app.supportsMaturity(byId("world")), false);
  assert.equal(app.supportsMaturity(byId("deuda")), false);
});

test("próximos vencimientos junta depósitos y últimos pagos ordenados por fecha", () => {
  reset("2026-12-06");
  const events = app.upcomingEvents();
  assert.deepEqual(events.map(e => [e.date, e.kind]), [["2027-02-11", "end"], ["2027-08-10", "maturity"]]);
  assert.match(events[0].title, /Último pago: Coche/);
  assert.match(events[1].title, /Vence Santander depósito/);
  reset("2026-12-06");
  assert.equal(app.upcomingEvents(30).length, 0, "fuera de la ventana no sale");
});

test("un vencimiento pasado se ve 30 días y un recurrente terminado no sale", () => {
  const s = reset("2027-08-20");
  assert.deepEqual(app.upcomingEvents().map(e => e.kind), ["maturity"]);
  app.setToday("2027-09-20");
  assert.equal(app.upcomingEvents().length, 0);
  s.recurring.find(r => r.id === "r-coche").nextDate = "2027-03-11";
  app.setToday("2027-01-01");
  assert.equal(app.upcomingEvents().filter(e => e.kind === "end").length, 0);
});

// ---------- Objetivos ----------
test("el objetivo suma sus activos y las aportaciones de sus recurrentes de Inversión", () => {
  const s = reset();
  const goal = { id: "g", name: "Piso", target: 10000, assetIds: ["tr", "dep"] };
  s.goals.push(goal);
  assert.equal(app.goalCurrent(goal), 7400);
  assert.equal(app.recurringAsset(s.recurring[0]).id, "tr");
  assert.equal(app.recurringAsset(s.recurring[1]).id, "world");
  assert.equal(app.recurringAsset(s.recurring[2]), null, "un gasto no aporta a ningún objetivo");
  assert.deepEqual(app.goalRecurring(goal).map(r => r.id), ["r-tr"]);
  assert.equal(app.monthlyEquivalent({ amount: 100, frequency: "weekly" }).toFixed(2), "433.33");
  assert.equal(app.monthlyEquivalent({ amount: 1200, frequency: "yearly" }), 100);
});

test("la rentabilidad del objetivo es la indicada o la media neta ponderada por saldo", () => {
  const s = reset();
  const goal = { id: "g", assetIds: ["tr", "dep"] };
  // (2400 × 2,5 + 5000 × 3) / 7400 × 0,81
  near(app.goalReturn(goal), (2400 * 2.5 + 5000 * 3) / 7400 * 0.81, 1e-9, "media ponderada");
  assert.equal(app.goalReturn({ ...goal, expectedReturn: 5 }), 5);
  assert.equal(app.goalReturn({ ...goal, expectedReturn: 0 }), 0, "un 0 % explícito se respeta");
  assert.equal(app.goalReturn({ assetIds: ["world"] }), 0, "un fondo sin rentabilidad indicada cuenta como 0 %");
  assert.equal(app.goalReturn({ assetIds: [] }), 0);
});

test("la simulación sin interés suma exactamente las aportaciones de cada mes", () => {
  reset("2026-12-06");
  const goal = { id: "g", assetIds: ["tr"], expectedReturn: 0 };
  const points = app.simulateGoal(goal, p => p.month >= "2027-12-31");
  // Diciembre de 2026 no tiene aportación (la próxima es el 2 de enero); de enero a diciembre de 2027, 12 × 250.
  assert.equal(points.at(-1).month, "2027-12-31");
  assert.equal(points.at(-1).value, 2400 + 12 * 250);
  assert.equal(points[0].month, "2026-12-31");
  assert.equal(points[0].value, 2400);
});

test("la simulación respeta el último pago de los recurrentes", () => {
  const s = reset("2026-12-06");
  s.recurring[0].endDate = "2027-03-02";
  const points = app.simulateGoal({ assetIds: ["tr"], expectedReturn: 0 }, p => p.month >= "2027-12-31");
  assert.equal(points.at(-1).value, 2400 + 3 * 250, "solo enero, febrero y marzo");
});

test("estado del objetivo: fecha estimada, valor en la fecha objetivo y extra mensual necesario", () => {
  reset("2026-12-06");
  const st = app.goalStatus({ id: "g", target: 5400, assetIds: ["tr"], expectedReturn: 0 });
  assert.equal(st.current, 2400);
  assert.equal(st.monthly, 250);
  assert.equal(Math.round(st.pct), 44);
  assert.equal(st.eta, "2027-12-31", "faltan 3000 € a 250 €/mes = 12 meses");
  assert.match(st.lines[0], /diciembre de 2027/);

  const tight = app.goalStatus({ id: "g", target: 5400, targetDate: "2027-06-30", assetIds: ["tr"], expectedReturn: 0 });
  assert.equal(tight.atDate, 2400 + 6 * 250);
  const extra = tight.lines.find(l => l.includes("más al mes"));
  assert.ok(extra, "propone cuánto más hay que apartar");
  // Faltan 1500 € repartidos en los 7 meses simulados hasta junio (diciembre incluido).
  assert.match(extra, new RegExp((1500 / 7).toFixed(2).replace(".", ",")));
});

test("estado del objetivo: conseguido, inalcanzable y sin importe ni fecha", () => {
  const s = reset("2026-12-06");
  assert.equal(app.goalStatus({ target: 1000, assetIds: ["tr"] }).done, true);
  s.recurring = [];
  const never = app.goalStatus({ target: 1e9, assetIds: ["tr"], expectedReturn: 0 });
  assert.equal(never.eta, undefined);
  assert.match(never.lines[0], /no se llega en 50 años/);
  reset("2026-12-06");
  const long = app.goalStatus({ assetIds: ["tr"], expectedReturn: 0 });
  assert.equal(long.pct, null);
  assert.match(long.lines.join(" "), /en 10 años.*en 20.*en 30/);
  // 120 meses desde hoy: el primero es lo que queda de diciembre (sin aportación), así que entran 119.
  assert.ok(long.lines[0].includes(euro(2400 + 119 * 250)), `10 años sin interés = 119 aportaciones: ${long.lines[0]}`);
});

test("un recurrente que sustituye a otro que termina no se suma dos veces a «Aportas al mes»", () => {
  const s = reset("2026-12-06");
  s.assets.push({ id: "sialp", name: "SIALP Santander", type: "SIALP", value: 17000 });
  s.categories.push({ id: "c-sialp", type: "Inversión", name: "SIALP Santander" });
  s.recurring.push(
    { id: "r-sialp", type: "Inversión", categoryId: "c-sialp", description: "Seguro santander", amount: 119.5, frequency: "monthly", day: 1, nextDate: "2027-01-01", endDate: "2027-05-01" },
    { id: "r-tr2", type: "Inversión", categoryId: "c-tr", description: "Cuenta remunerada (lo que iba al SIALP)", amount: 119.5, frequency: "monthly", day: 2, nextDate: "2027-06-02" }
  );
  const goal = { assetIds: ["tr", "sialp"], expectedReturn: 0 };
  const st = app.goalStatus(goal);
  assert.equal(st.monthly, 369.5, "ahora: 250 de TR + 119,50 del SIALP");
  assert.equal(st.changes.length, 2);
  assert.match(st.changes[0], /después de mayo de 2027/);
  assert.match(st.changes[1], /desde junio de 2027/);
  // En la simulación cada mes entra lo mismo: 369,50 € todo 2027 (el SIALP hasta mayo y el nuevo desde junio).
  const points = app.simulateGoal(goal, p => p.month >= "2027-12-31");
  assert.equal(points.at(-1).value, 2400 + 17000 + 12 * 369.5);
});

test("con interés la hucha crece más que solo con las aportaciones", () => {
  reset("2026-12-06");
  const flat = app.simulateGoal({ assetIds: ["tr"], expectedReturn: 0 }, p => p.month >= "2036-12-31").at(-1).value;
  const grow = app.simulateGoal({ assetIds: ["tr"], expectedReturn: 5 }, p => p.month >= "2036-12-31").at(-1).value;
  assert.equal(flat, 2400 + 120 * 250);
  assert.ok(grow > flat * 1.2, `con un 5 % en 10 años debería ganar más de un 20 %: ${grow} frente a ${flat}`);
});

test("normalizeState conserva objetivos y umbral de cuadre, con valores por defecto", () => {
  const empty = app.normalizeState({});
  assert.deepEqual(empty.goals, []);
  assert.equal(empty.meta.reconcileThreshold, 50);
  const kept = app.normalizeState({ goals: [{ id: "g" }], meta: { reconcileThreshold: 0 } });
  assert.deepEqual(kept.goals, [{ id: "g" }]);
  assert.equal(kept.meta.reconcileThreshold, 0, "un umbral de 0 € es válido");
  assert.equal(app.normalizeState({ meta: { reconcileThreshold: null } }).meta.reconcileThreshold, 50);
  assert.equal(app.normalizeState({ goals: "x" }).goals.length, 0);
});

// ---------- Cuadre con el banco ----------
test("lee fechas e importes en los formatos de los bancos", () => {
  assert.equal(app.parseBankDate("04/12/2026"), "2026-12-04");
  assert.equal(app.parseBankDate("4-1-26"), "2026-01-04");
  assert.equal(app.parseBankDate("2026-12-04"), "2026-12-04");
  assert.equal(app.parseBankDate(46360), "2026-12-04", "número de serie de Excel");
  assert.equal(app.parseBankDate("Movimientos"), null);
  assert.equal(app.parseBankAmount(-70), -70);
  assert.equal(app.parseBankAmount("-1.234,56"), -1234.56);
  assert.equal(app.parseBankAmount("5.144,95 EUR"), 5144.95);
  assert.equal(app.parseBankAmount("1,234.56"), 1234.56);
  assert.equal(app.parseBankAmount(""), null);
});

// Mismo formato que el Excel del Santander: cabecera de cuenta arriba y columnas FECHA OPERACIÓN, FECHA VALOR, CONCEPTO, IMPORTE EUR, SALDO.
const santander = [
  ["", "", "CUENTA ONLINE SANTANDER", "FECHA", ""],
  ["", "", "Titular", "Saldo", ""],
  ["", "", "TITULAR DE PRUEBA", "2.000,00 EUR", ""],
  ["Movimientos", "", "", "", ""],
  ["FECHA OPERACIÓN", "FECHA VALOR", "CONCEPTO", "IMPORTE EUR", "SALDO"],
  ["07/12/2026", "04/12/2026", "Bizum de prueba", 5, 2000],
  ["03/12/2026", "03/12/2026", "Transferencia Ahorros Myinvestor", -450, 1995],
  ["30/11/2026", "30/11/2026", "Abono Nomina 11/2026", 1713.35, 2445],
  ["20/11/2026", "20/11/2026", "Hucha redondeo", -0.65, 731.65],
  ["15/11/2026", "15/11/2026", "Pago Movil Mango", -95.38, 732.3],
  ["11/11/2026", "11/11/2026", "Recibo Fce Bank", -91.24, 827.68],
  ["", "", "", "", ""]
];

test("detecta la cabecera del extracto del Santander y usa la fecha valor", () => {
  const rows = app.parseBankSheet(santander);
  assert.equal(rows.length, 6);
  assert.deepEqual(rows[0], { date: "2026-12-04", amount: 5, concept: "Bizum de prueba", balance: 2000 });
  assert.throws(() => app.parseBankSheet([["a", "b"], [1, 2]]), /concepto e importe/);
  assert.throws(() => app.parseBankSheet([["Concepto", "Importe", "Fecha"]]), /no tiene movimientos/);
});

test("cuadra exactos, sumas al bróker y parecidos, y deja solo lo que falta", () => {
  const s = reset("2026-12-06");
  s.movements = [
    { id: "m-fce", date: "2026-11-11", type: "Gasto", amount: 91.24, description: "Coche" },
    { id: "m-nom", date: "2026-12-01", type: "Ingreso", amount: 1700, description: "Nómina" },
    { id: "m-w", date: "2026-12-09", type: "Inversión", amount: 200, description: "Compra Amundi World" },
    { id: "m-e", date: "2026-12-09", type: "Inversión", amount: 49.99, description: "Compra Amundi EM" },
    { id: "m-n", date: "2026-12-10", type: "Inversión", amount: 199.97, description: "Compra Neuberger" },
    { id: "m-rest", date: "2026-11-20", type: "Gasto", amount: 40, description: "Cena (tarjeta restaurante)" },
    { id: "m-otra", date: "2026-11-15", type: "Gasto", amount: 95.38, description: "Mango", accountId: "tr" }
  ];
  const rows = app.parseBankSheet(santander).filter(x => !/hucha|redondeo/i.test(x.concept));
  Object.assign(app.rc, { rows, balanceDate: "2026-12-04" });
  const acc = s.assets.find(a => a.id === "cc");
  const { bankOnly, appOnly, matched, similar } = app.reconcileMatch(acc, rows);
  assert.equal(matched, 1, "el recibo del coche cuadra exacto");
  assert.deepEqual(similar.map(x => [x.kind, x.bank.concept, x.app.map(m => m.id).join("+")]), [
    ["split", "Transferencia Ahorros Myinvestor", "m-w+m-e+m-n"],
    ["close", "Abono Nomina 11/2026", "m-nom"]
  ]);
  assert.deepEqual(bankOnly.map(x => x.concept), ["Bizum de prueba", "Pago Movil Mango"], "el Mango de otra cuenta no cuenta");
  assert.deepEqual(appOnly.map(m => m.id), ["m-rest"], "lo pagado con otra tarjeta queda solo como informativo");
});

test("un parecido no empareja importes muy distintos ni inversiones con gastos", () => {
  const s = reset("2026-12-06");
  s.movements = [
    { id: "a", date: "2026-11-10", type: "Gasto", amount: 13, description: "Peluquería" },
    { id: "b", date: "2026-11-10", type: "Inversión", amount: 50, description: "Compra fondo" }
  ];
  const rows = [
    { date: "2026-11-10", amount: -3.95, concept: "Mercadona", balance: null },
    { date: "2026-11-10", amount: -57, concept: "Recarga tarjeta", balance: null }
  ];
  Object.assign(app.rc, { rows, balanceDate: "2026-11-10" });
  const { bankOnly, similar } = app.reconcileMatch(s.assets[0], rows);
  assert.equal(similar.length, 0);
  assert.equal(bankOnly.length, 2);
});

test("el umbral de cuadre por defecto es 50 € y se puede cambiar", () => {
  const s = reset();
  assert.equal(app.reconcileThreshold(), 50);
  s.meta.reconcileThreshold = 10;
  assert.equal(app.reconcileThreshold(), 10);
  s.meta.reconcileThreshold = -1;
  assert.equal(app.reconcileThreshold(), 50);
});

// ---------- Gastos compartidos ----------
function navidad() {
  return {
    id: "g1", name: "Navidad", people: [{ id: "yo", name: "Carlos", me: true }, { id: "ana", name: "Ana" }, { id: "luis", name: "Luis" }, { id: "marta", name: "Marta" }],
    expenses: [
      { id: "e1", date: "2026-12-20", description: "Regalo abuela", amountCents: 12000, paidBy: "yo", shares: { yo: 1, ana: 1, luis: 1, marta: 1 } },
      { id: "e2", date: "2026-12-21", description: "Regalo Marta", amountCents: 10000, paidBy: "ana", shares: { yo: 1, ana: 1, luis: 1 } }
    ],
    payments: [], link: { enabled: true, accountId: "cc", categoryId: "c-coche" }
  };
}
test("un gasto compartido se reparte al céntimo y el resto va a los primeros", () => {
  const g = navidad();
  assert.deepEqual(app.expenseShares(g.expenses[0], ["yo", "ana", "luis", "marta"]), { yo: 3000, ana: 3000, luis: 3000, marta: 3000 });
  assert.deepEqual(app.expenseShares(g.expenses[1], ["yo", "ana", "luis", "marta"]), { yo: 3334, ana: 3333, luis: 3333 });
  assert.deepEqual(app.expenseShares({ amountCents: 1000, shares: { a: 2, b: 1 } }), { a: 667, b: 333 });
  assert.deepEqual(app.expenseShares({ amountCents: 1000, shares: {} }), {});
  assert.equal(app.groupTotalCents(g), 22000);
});
test("los saldos suman cero y la liquidación los deja a cero con los pagos mínimos", () => {
  const g = navidad(), bal = app.groupBalances(g);
  assert.deepEqual(bal, { yo: 5666, ana: 3667, luis: -6333, marta: -3000 });
  assert.equal(Object.values(bal).reduce((a, b) => a + b, 0), 0);
  const pays = app.groupSettlement(g);
  assert.deepEqual(pays, [{ from: "luis", to: "yo", amountCents: 5666 }, { from: "marta", to: "ana", amountCents: 3000 }, { from: "luis", to: "ana", amountCents: 667 }]);
  g.payments = pays.map((p, i) => ({ id: "p" + i, date: "2027-01-07", ...p }));
  assert.deepEqual(app.groupSettlement(g), []);
  assert.ok(Object.values(app.groupBalances(g)).every(c => c === 0));
});
test("el desglose por persona dice en qué regalos entra y cuánto le toca", () => {
  const g = navidad(), marta = app.personBreakdown(g, "marta"), yo = app.personBreakdown(g, "yo");
  assert.deepEqual(marta.items.map(i => i.description), ["Regalo abuela"]);
  assert.equal(marta.shareCents, 3000);
  assert.equal(yo.paidCents, 12000);
  assert.equal(yo.shareCents, 6334);
  assert.equal(yo.balanceCents, 5666);
});
test("mis movimientos de un grupo: gasto entero con mi parte, parte de lo que pagan otros y liquidaciones neutras", () => {
  const g = navidad();
  g.payments = [{ id: "p1", date: "2027-01-07", from: "luis", to: "yo", amountCents: 5666 }, { id: "p2", date: "2027-01-07", from: "marta", to: "ana", amountCents: 3000 }];
  const specs = app.groupMovementSpecs(g);
  assert.deepEqual(specs.map(s => [s.ref, s.kind, s.type, s.amount, s.ownAmount, s.accountId]), [
    ["e1", "expense", "Gasto", 120, 30, "cc"],
    ["e2", "share", "Gasto", 33.34, 33.34, app.NO_ACCOUNT],
    ["p1", "payment", "Ingreso", 56.66, 0, "cc"]
  ]);
  // Lo que cuenta como gasto es exactamente lo que me toca, y la cuenta se mueve por lo pagado menos lo cobrado.
  near(specs.reduce((a, s) => a + (s.type === "Gasto" ? app.statAmount(s) : -app.statAmount(s)), 0), 63.34, 0.001, "gasto propio");
  near(specs.filter(s => s.accountId === "cc").reduce((a, s) => a + app.movementNet(s), 0), -63.34, 0.001, "efecto en la cuenta");
  g.link.enabled = false;
  assert.deepEqual(app.groupMovementSpecs(g), []);
});
test("statAmount usa la parte propia solo cuando existe", () => {
  assert.equal(app.statAmount({ amount: 120 }), 120);
  assert.equal(app.statAmount({ amount: 120, ownAmount: 30 }), 30);
  assert.equal(app.statAmount({ amount: 56.66, ownAmount: 0 }), 0);
});
test("el resumen para compartir lista gastos, partes y pagos pendientes", () => {
  const text = app.groupSummaryText(navidad()).replace(/\u00a0/g, " ");
  assert.match(text, /^\*Navidad\* · gastos compartidos\nTotal: 220,00 € en 2 gastos/);
  assert.match(text, /• Regalo abuela: 120,00 €, pagó Carlos\. Entran: Carlos, Ana, Luis, Marta \(30,00 € cada uno\)/);
  assert.match(text, /• Marta: le toca 30,00 €, ha pagado 0,00 €/);
  assert.match(text, /• Luis paga a Carlos: 56,66 €/);
});
test("la tasa de ahorro cuenta las inversiones como ahorro y solo la parte propia de lo compartido", () => {
  const movs = [
    { date: "2026-10-28", type: "Ingreso", amount: 2000 },
    { date: "2026-10-05", type: "Gasto", amount: 900 },
    { date: "2026-10-10", type: "Inversión", amount: 500 },
    { date: "2026-11-28", type: "Ingreso", amount: 2000 },
    { date: "2026-11-03", type: "Gasto", amount: 120, ownAmount: 30 },
    { date: "2026-11-04", type: "Gasto", amount: 2470 },
    { date: "2026-12-02", type: "Gasto", amount: 50 }
  ];
  const rows = app.monthlySavings(movs, "2026-12", 4);
  assert.deepEqual(rows.map(r => r.ym), ["2026-09", "2026-10", "2026-11", "2026-12"]);
  assert.equal(rows[0].rate, null, "sin ingresos no hay tasa");
  near(rows[1].rate, 0.55, 1e-9, "octubre");
  assert.equal(rows[1].investment, 500);
  near(rows[2].rate, -0.25, 1e-9, "noviembre gasta más de lo que ingresa");
  assert.equal(rows[3].rate, null);
  const both = app.savingsBetween(movs, "2026-10", "2026-11");
  near(both.rate, (4000 - 3400) / 4000, 1e-9, "dos meses");
  assert.equal(app.savingsRate(0, 100), null);
  // El cambio de año se cuenta bien hacia atrás.
  assert.deepEqual(app.monthlySavings([], "2027-02", 3).map(r => r.ym), ["2026-12", "2027-01", "2027-02"]);
});
test("un mes raro se explica por las categorías que se salen de su media", () => {
  const movs = [];
  for (const ym of ["2026-01", "2026-02", "2026-03", "2026-04"]) {
    movs.push({ date: ym + "-01", type: "Ingreso", categoryId: "nomina", amount: 1700, description: "Nómina" });
    movs.push({ date: ym + "-01", type: "Gasto", categoryId: "piso", amount: 255, description: "Piso" });
    movs.push({ date: ym + "-10", type: "Gasto", categoryId: "super", amount: 300, description: "Compra" });
  }
  movs.push({ date: "2026-04-24", type: "Gasto", categoryId: "salud", amount: 250, description: "Derma" });
  movs.push({ date: "2026-04-24", type: "Gasto", categoryId: "formacion", amount: 225, description: "Anglés" });
  movs.push({ date: "2026-04-25", type: "Gasto", categoryId: "formacion", amount: 10, description: "Libro" });
  movs.push({ date: "2026-02-15", type: "Gasto", categoryId: "salud", amount: 30, description: "Farmacia" });
  movs.push({ date: "2026-04-26", type: "Gasto", categoryId: "regalo", amount: 120, ownAmount: 0, description: "Liquidación" });
  const base = ["2026-01", "2026-02", "2026-03", "2026-04"];
  const apr = app.explainMonth(movs, "2026-04", base);
  assert.equal(apr.months, 3, "el propio mes no entra en su media");
  near(apr.expense, 1040, 1e-9, "gasto de abril");
  near(apr.avgExpense, 565, 1e-9, "media de los otros meses");
  near(apr.expenseDiff, 475, 1e-9, "diferencia");
  assert.deepEqual(apr.expenseCategories.map(c => [c.categoryId, Math.round(c.diff), c.top.description]), [["salud", 240, "Derma"], ["formacion", 235, "Anglés"]]);
  assert.deepEqual(apr.incomeCategories, [], "ingresos como siempre");
  // Un mes por debajo de la media señala lo que bajó, no lo que subió.
  const feb = app.explainMonth([...movs, { date: "2026-01-20", type: "Gasto", categoryId: "ocio", amount: 200, description: "Viaje" }, { date: "2026-03-20", type: "Gasto", categoryId: "ocio", amount: 200, description: "Concierto" }], "2026-02", base);
  assert.ok(feb.expenseDiff < 0);
  assert.equal(feb.expenseCategories[0].categoryId, "ocio");
  assert.ok(feb.expenseCategories.every(c => c.diff < 0));
  assert.deepEqual(app.explainMonth(movs, "2026-04", ["2026-04"]).expenseCategories, [], "sin otros meses no hay con qué comparar");
});

test("Salud financiera compara los mismos días incluso si el mes anterior es más corto", () => {
  const categories = [{ id: "vivienda", type: "Gasto" }, { id: "ocio", type: "Gasto" }];
  const movements = [
    { date: "2027-02-02", type: "Ingreso", amount: 1500 },
    { date: "2027-02-05", type: "Gasto", categoryId: "vivienda", amount: 500 },
    { date: "2027-02-21", type: "Gasto", categoryId: "ocio", amount: 100 },
    { date: "2027-03-02", type: "Ingreso", amount: 1500 },
    { date: "2027-03-05", type: "Gasto", categoryId: "vivienda", amount: 650 },
    { date: "2027-03-21", type: "Gasto", categoryId: "ocio", amount: 240, ownAmount: 100 },
    { date: "2027-03-22", type: "Ingreso", amount: 500, transfer: true },
    { date: "2027-03-22", type: "Inversión", amount: 300 },
    { date: "2027-03-29", type: "Gasto", categoryId: "ocio", amount: 500 },
  ];
  const { comparison } = app.financialHealth(movements, categories, "2027-03-01", "2027-03-30");
  assert.equal(comparison.difference, -150);
  assert.equal(comparison.currentRange.to, "2027-03-28");
  assert.equal(comparison.previousRange.to, "2027-02-28");
  assert.deepEqual(comparison.driver, { type: "Gasto", categoryId: "vivienda", change: 150 });
  const closed = app.financialHealth(movements, categories, "2027-03-01", "2027-04-04").comparison;
  assert.equal(closed.currentRange.to, "2027-03-31");
  assert.equal(closed.difference, -650);
});

test("Salud financiera atribuye la variación a los ingresos cuando explican la mayor diferencia", () => {
  const categories = [{ id: "nomina", type: "Ingreso" }, { id: "ocio", type: "Gasto" }];
  const movements = [
    { date: "2026-11-30", type: "Ingreso", categoryId: "nomina", amount: 1700 },
    { date: "2026-11-20", type: "Gasto", categoryId: "ocio", amount: 80 },
    { date: "2026-12-30", type: "Ingreso", categoryId: "nomina", amount: 2000 },
    { date: "2026-12-20", type: "Gasto", categoryId: "ocio", amount: 110 },
  ];
  const { comparison } = app.financialHealth(movements, categories, "2026-12-01", "2027-01-03");
  assert.equal(comparison.difference, 270);
  assert.deepEqual(comparison.driver, { type: "Ingreso", categoryId: "nomina", change: 300 });
  assert.equal(app.financialHealth(movements, categories, "2026-11-01", "2027-01-03").comparison, null);
  assert.deepEqual(app.financialHealth(movements, categories, "2027-02-01", "2027-01-03"), { comparison: null, opportunity: null, opportunityStatus: "future" });
});

test("en un mes cerrado la oportunidad usa tres meses completos de gasto variable", () => {
  const categories = [{ id: "restaurantes", type: "Gasto" }, { id: "viajes", type: "Gasto" }];
  const movements = [
    { date: "2026-09-10", type: "Gasto", categoryId: "restaurantes", amount: 40 },
    { date: "2026-10-10", type: "Gasto", categoryId: "restaurantes", amount: 50 },
    { date: "2026-11-10", type: "Gasto", categoryId: "restaurantes", amount: 60 },
    { date: "2026-12-10", type: "Gasto", categoryId: "restaurantes", amount: 160, ownAmount: 85 },
    { date: "2026-12-10", type: "Gasto", categoryId: "restaurantes", amount: 80, recurringId: "r1" },
    { date: "2026-12-14", type: "Gasto", categoryId: "viajes", amount: 700 },
    { date: "2027-01-04", type: "Gasto", categoryId: "restaurantes", amount: 200 },
  ];
  const getOpportunity = entries => app.financialHealth(entries, categories, "2026-12-01", "2027-01-07").opportunity;
  assert.deepEqual(getOpportunity(movements), {
    categoryId: "restaurantes", excess: 35, annual: 420, from: "2026-12-01", to: "2026-12-31",
    spent: 85, average: 50, history: [
      { from: "2026-11-01", to: "2026-11-30", spent: 60 },
      { from: "2026-10-01", to: "2026-10-31", spent: 50 },
      { from: "2026-09-01", to: "2026-09-30", spent: 40 },
    ],
  });
  assert.equal(getOpportunity(movements.slice(1)), null, "una categoría nueva o con poco historial no da una estimación");
  const reduced = movements.map(m => m.ownAmount === 85 ? { ...m, ownAmount: 52 } : m);
  assert.equal(getOpportunity(reduced), null, "no merece mostrar una diferencia pequeña");
  const status = entries => app.financialHealth(entries, categories, "2026-12-01", "2027-01-07").opportunityStatus;
  assert.equal(status(movements), "available");
  assert.equal(status(movements.slice(1)), "insufficient-history");
  assert.equal(status(movements.filter(m => !m.date.startsWith("2026-12"))), "no-expenses");
  assert.equal(status(reduced), "below-threshold");
});

test("en el mes en curso la oportunidad compara solo los mismos días de los tres meses anteriores", () => {
  const categories = [{ id: "restaurantes", type: "Gasto" }];
  const expense = (date, amount) => ({ date, amount, type: "Gasto", categoryId: "restaurantes" });
  const movements = [
    expense("2026-10-05", 40), expense("2026-10-17", 100),
    expense("2026-11-06", 50), expense("2026-11-08", 120),
    expense("2026-12-07", 60), expense("2026-12-20", 120),
    expense("2027-01-04", 85), expense("2027-01-08", 500),
  ];
  const { opportunity } = app.financialHealth(movements, categories, "2027-01-01", "2027-01-07");
  assert.deepEqual(opportunity, {
    categoryId: "restaurantes", excess: 35, annual: null, from: "2027-01-01", to: "2027-01-07",
    spent: 85, average: 50, history: [
      { from: "2026-12-01", to: "2026-12-07", spent: 60 },
      { from: "2026-11-01", to: "2026-11-07", spent: 50 },
      { from: "2026-10-01", to: "2026-10-07", spent: 40 },
    ],
  });
  const earlier = app.financialHealth(movements, categories, "2027-01-01", "2027-01-06").opportunity;
  assert.deepEqual(earlier.history[0], { from: "2026-12-01", to: "2026-12-06", spent: 0 });
});

test("la oportunidad admite un periodo a cero si hay historial y gasto comparable en los otros dos", () => {
  const categories = [{ id: "restaurantes", type: "Gasto" }];
  const expense = (date, amount) => ({ date, amount, type: "Gasto", categoryId: "restaurantes" });
  const movements = [expense("2026-09-05", 40), expense("2026-11-05", 50), expense("2026-12-07", 85)];
  const octoberActivity = { date: "2026-10-25", amount: 25, type: "Inversión" };
  const withOctober = [...movements, octoberActivity];
  for (const today of ["2026-12-07", "2027-01-01"]) {
    const health = entries => app.financialHealth(entries, categories, "2026-12-01", today);
    const { opportunity, opportunityStatus } = health(withOctober);
    assert.equal(opportunityStatus, "available");
    assert.deepEqual(opportunity.history.map(month => month.spent), [50, 0, 40]);
    assert.equal(opportunity.average, 30);
    assert.equal(opportunity.excess, 55);
    assert.equal(health(movements).opportunityStatus, "insufficient-history");
    const withRecurringNovember = withOctober.map(m => m.date === "2026-11-05" ? { ...m, recurringId: "r1" } : m);
    assert.equal(health(withRecurringNovember).opportunityStatus, "insufficient-history");
  }
});

test("la oportunidad del mes en curso se corta en el último día común aunque febrero no sea el mes anterior", () => {
  const categories = [{ id: "restaurantes", type: "Gasto" }];
  const expense = (date, amount) => ({ date, amount, type: "Gasto", categoryId: "restaurantes" });
  const movements = [
    expense("2027-02-28", 40), expense("2027-03-28", 50), expense("2027-04-28", 60),
    expense("2027-04-29", 120), expense("2027-05-28", 85), expense("2027-05-29", 160),
  ];
  const { opportunity } = app.financialHealth(movements, categories, "2027-05-01", "2027-05-30");
  assert.deepEqual(opportunity, {
    categoryId: "restaurantes", excess: 35, annual: null, from: "2027-05-01", to: "2027-05-28",
    spent: 85, average: 50, history: [
      { from: "2027-04-01", to: "2027-04-28", spent: 60 },
      { from: "2027-03-01", to: "2027-03-28", spent: 50 },
      { from: "2027-02-01", to: "2027-02-28", spent: 40 },
    ],
  });
});

console.log(`\n${checks} comprobaciones correctas.`);
