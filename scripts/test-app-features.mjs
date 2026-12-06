// Pruebas unitarias de la lógica de la app (index.html) sin navegador ni Firebase: recurrentes con último pago,
// vencimientos, intereses, objetivos de ahorro y cuadre con el extracto del banco.
// Se extraen las funciones del propio index.html y se ejecutan con un estado de prueba y la fecha fijada.
// Se ejecutan con: npm test (o node scripts/test-app-features.mjs)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../index.html", import.meta.url), "utf8");

// Devuelve el texto completo de `function nombre(...){...}` contando llaves (las de cadenas y plantillas van emparejadas).
function fn(name) {
  const start = source.search(new RegExp(`(^|[^\\w.])function ${name}\\(`, "m"));
  assert.ok(start >= 0, `no encuentro la función ${name} en index.html`);
  const from = source.indexOf("function", start);
  let i = source.indexOf("{", source.indexOf(")", from)), depth = 0;
  for (; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) break;
  }
  return source.slice(from, i + 1);
}
function constant(name) {
  const m = new RegExp(`const ${name}=[^\\n]*`).exec(source);
  assert.ok(m, `no encuentro la constante ${name}`);
  return m[0];
}

const FUNCTIONS = [
  "esNumberFormat", "normText", "textTokens", "assetMatchScore", "bestAssetForText", "escapeHtml", "formatDate",
  "daysInMonthUTC", "addMonthsISO", "addDaysISO", "nextDate", "freqLabel", "monthStartISO",
  "isDebt", "assetMarketConfig", "isInvestmentAsset", "isCurrentAccount", "savingsAccounts", "getCat",
  "movementNet", "legacyCurrentAccount", "movementAccountId", "netSince", "currentAccountValue", "movementAccounts",
  "supportsInterest", "assetInterestRate", "fmtRate", "netRate", "parseRate", "accrueInterest",
  "recurringEnded", "recurringRemaining",
  "supportsMaturity", "daysUntil", "inTimeText", "upcomingEvents",
  "recurringAsset", "goalAssets", "goalRecurring", "monthlyEquivalent", "goalCurrent", "goalReturn", "simulateGoal",
  "monthYear", "goalStatus",
  "reconcileThreshold", "parseBankDate", "parseBankAmount", "parseBankSheet", "reconcileMatch", "normalizeState"
];
const CONSTANTS = ["TEXT_STOP", "SAVINGS_TAX", "NO_ACCOUNT", "months"];

const code = `
${CONSTANTS.map(constant).join("\n")}
let state, TODAY;
const rc = {rows:null,file:"",balance:null,balanceDate:null};
${FUNCTIONS.map(fn).join("\n")}
const euro = esNumberFormat({style:"currency",currency:"EUR"});
function todayISO(){return TODAY}
function uuid(){return "id-"+Math.random().toString(16).slice(2)}
function defaultState(){return{categories:[],movements:[],recurring:[],assets:[],transfers:[],budgets:{},goals:[],meta:{}}}
return {
  setState(s){state=s}, setToday(t){TODAY=t}, rc, euro,
  ${FUNCTIONS.join(", ")}
};`;
const app = new Function(code)();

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

console.log(`\n${checks} comprobaciones correctas.`);
