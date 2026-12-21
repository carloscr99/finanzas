<!-- Copia técnica del documento de traspaso. La versión completa, con datos personales, está fuera del repositorio (Descargas de Carlos). Este repositorio es público. -->

# Mis Finanzas — resumen del proyecto (estado al cierre del 14/10/2026, último commit `776c792`; estructura de ficheros actualizada el 12/12/2026)

Documento de traspaso: qué es la aplicación, cómo está hecha, dónde está cada cosa, cómo se trabaja con ella y qué queda pendiente. Sustituye a la versión del 13/10/2026.

En Ajustes de la app se ve el tamaño actual de los datos frente al límite de 1 MiB de Firestore (ver README, sección "Límites de Firebase"). Una copia técnica de este documento, sin datos personales, está en el repositorio en `docs/ESTADO-PROYECTO.md`.

---

## 1. Objetivo de la aplicación

Aplicación web personal de control de finanzas: ingresos, gastos, ahorro e inversiones, con dashboard, movimientos, categorías, recurrentes y patrimonio (cuenta corriente, cuentas de ahorro, depósitos, seguro de ahorro y fondos). Sustituye a los Excel anuales (`Gastos 2024.xlsx`, `Gastos 2025.xlsx`, `Gastos 2026.xlsx`) y al HTML original `mis_finanzas_web_v17.html`.

Requisitos fijados al principio y que se mantienen:

- Accesible online desde cualquier dispositivo, sin pagar alojamiento → **GitHub Pages**.
- Login con cuenta de Google y que cada usuario vea solo lo suyo → **Firebase Authentication (Google) + Cloud Firestore** con reglas de seguridad y colección `allowlist`.
- **JavaScript puro con módulos ES, sin build.** GitHub Pages sirve los ficheros tal cual. No se usa React ni ningún framework. Desde el 12/12/2026 la app ya no va en un solo `index.html`: HTML, estilos (`css/app.css`), iconos (`icons.svg`), un módulo por página (`js/pages/`), piezas de interfaz comunes (`js/ui/`), guardado y datos (`js/data/`) y lógica con pruebas (`js/core/*.js`) van separados, sin paso de compilación. TypeScript solo se usa para comprobar tipos de `js/core/` en GitHub Actions (JSDoc + `// @ts-check`), nunca para generar código.

---

## 2. Dónde está todo

| Qué | Dónde |
|---|---|
| Web publicada | https://carloscr99.github.io/finanzas/ |
| Repositorio (público) | https://github.com/carloscr99/finanzas |
| Copia local del repositorio | `C:\Users\Carlos\repos\finanzas` |
| Proyecto Firebase | `finanzas-3effc` → https://console.firebase.google.com |
| Cuenta GitHub | `carloscr99` (GitHub CLI `gh` autenticado en este PC) |
| Fichero de importación original (NO está en git) | `mis-finanzas-importacion-excel.json` en la copia local (ya importado el 13/10; los datos vivos están en Firestore) |
| Excel de origen | `C:\Users\Carlos\Downloads\Gastos 2024.xlsx`, `Gastos 2025.xlsx`, `Gastos 2026.xlsx` |
| Órdenes de MyInvestor (CSV) | `C:\Users\Carlos\Downloads\Órdenes 1227294.csv` |

### Ficheros del repositorio

| Fichero | Para qué |
|---|---|
| `index.html` | Solo el HTML de la app (~500 líneas). |
| `css/app.css` | Todos los estilos (tokens de `:root` claro y oscuro, móvil y escritorio). |
| `icons.svg` | Sprite de iconos (antes dentro de `index.html`); `js/icons.js` lo inserta en `#iconSprite` al abrir. |
| `js/app.js` | Solo arranque: llama una vez a `initAuth()`, `initNavigation()`… de cada módulo, en el orden de siempre, y registra el service worker. |
| `js/app-state.js` | El estado en memoria: `export let state` y `setState(nuevo)` para sustituirlo entero (un `import` no se puede reasignar). Lo enlaza a `js/core/store.js` con `bindState`. |
| `js/auth.js` | Inicio de sesión con Google (botón GIS y ventana emergente), lista de permitidos y entrada en la app. |
| `js/data/` | `persistence.js` (Firebase, carga, guardado combinado, copia de recuperación, indicador de sincronización), `portfolio.js` (cuentas, unidades y rentabilidad de inversiones, efecto de cada movimiento), `prices.js` (lee `prices.json`), `splits.js` (grupos de gastos compartidos en `users/{uid}/splits/{id}` y sus movimientos enlazados) y `meta.js` (fechas de última actualización). |
| `js/pages/` | Una por página: `dashboard`, `movements`, `categories`, `recurring`, `assets` (también traspasos y vencimientos), `budget`, `goals`, `reconcile`, `split` (gastos compartidos) y `settings`. |
| `js/ui/` | Comunes: `dom` (`el`, `toast`), `dialogs` (SweetAlert2), `navigation` (páginas y botón «atrás»), `quick-sheet` (alta y edición rápida), `period`, `charts`, `rankings`, `icon-picker`, `push` y `render` (`renderAll`). |
| `js/core/*.js` | Lógica sin interfaz, con `// @ts-check`: `dates`, `format`, `text`, `state` (forma y normalización del estado), `accounts`, `interest`, `recurring`, `goals`, `reconcile`, `split` (reparto, saldos y liquidación de gastos compartidos), `xirr`, `sync` (reparto por años y fusión a tres bandas) y `store` (acceso al estado con `appState()`). |
| `js/firebase.js` | Carga el SDK de Firebase 12.19.0 (gstatic) o, en localhost con `?mock`, el simulador `js/dev/firebase-mock.js`. |
| `js/dev/` | Simulador de Firebase en memoria y `demo-data.json` (datos inventados). Solo para pruebas locales; el service worker no lo guarda. |
| `vendor/` | Chart.js 4.5.1, SweetAlert2 11.14.5 y SheetJS 0.20.3 (antes 0.18.5 desde cdnjs, con dos vulnerabilidades conocidas). |
| `sw.js` | Service worker: los ficheros propios (`index.html`, `css/`, `js/`, `icons.svg`, lista `APP_FILES`) van red primero con revalidación y caché sin conexión; iconos, `vendor/` y Firebase, caché primero. Constante `CACHE` (hoy `finanzas-v14`): subirla al cambiar `vendor/` o Firebase. Un módulo nuevo en `js/` se apunta en `APP_FILES` (la prueba lo exige). También muestra las notificaciones push y lleva a la página indicada al tocarlas. |
| `firebase-config.js` | Identificadores del proyecto Firebase (no son secretos). |
| `push-config.js` | Clave pública VAPID de las notificaciones push (no es secreta). |
| `badge-96.png` | Silueta monocroma del icono para la barra de estado de Android. |
| `firestore.rules` | Reglas de seguridad (copia versionada; las vigentes están en la consola). |
| `prices.json` | Cotizaciones por ISIN (y `BTC`): `price`, `priceDate`, `source`, `updatedAt`. Lo reescribe el robot. |
| `scripts/update-prices.mjs` | Script Node que lee el NAV de cada fondo en el Financial Times y BTC en CoinGecko. |
| `scripts/notify-lib.mjs` | Lógica pura de los avisos: gastos que vencen mañana e inversiones del día con participaciones estimadas. |
| `scripts/send-notifications.mjs` | Emisor push: lee Firestore con una cuenta de servicio, envía con Web Push/VAPID y borra suscripciones caducadas. |
| `scripts/fixtures/notifications.json` | Datos de prueba para `npm run notify:dry`. |
| `scripts/test-*.mjs` | Pruebas (`npm test`): `test-app-features` importa `js/core/`; `test-save-status` ejecuta el motor de guardado (`js/data/persistence.js` y piezas de `auth`, `ui/dom` y `data/prices`) con Firestore simulado; `test-service-worker` (avisos y caché) y `test-notifications`. `npm test` termina con `tsc` sobre `js/core/`. |
| `tsconfig.json` | Configuración de la comprobación de tipos (sin compilar). |
| `.github/workflows/test.yml` | Pruebas en ramas y pull requests; en `main` las ejecuta el workflow de publicación antes de publicar. |
| `.github/workflows/notify.yml` | GitHub Action diaria (08:00, 09:00 y 10:00 UTC; envía a partir de las 10:00 de Madrid). |
| `package.json`, `package-lock.json` | Dependencias (`firebase-admin`, `web-push`) y scripts `notify` / `test`. |
| `.github/workflows/update-prices.yml` | GitHub Action, dos pasadas al día (06:00 y 18:00 UTC) y a mano; tras un commit de precios llama al workflow de publicación. |
| `.github/workflows/deploy-pages.yml` | Publica la web en Pages (modo "GitHub Actions") en cada push a `main`, a mano o desde el workflow de cotizaciones. |
| `manifest.webmanifest`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` | Instalación como app (id, standalone, portrait, categoría finance). `icon-192.png` es también el favicon y el icono de las notificaciones. |
| `README.md` | Guía completa: Firebase, Pages, cotizaciones, móvil, Patrimonio, cambio en bloque, Dashboard, recurrentes de fondos. |
| `.nojekyll`, `.gitignore` | Pages sin Jekyll; ignora `.claude/` y `mis-finanzas-*.json`. |

### Carpeta `.claude/` (local, ignorada por git)

| Fichero | Para qué |
|---|---|
| `serve.ps1` + `launch.json` | Servidor estático PowerShell en http://localhost:8000 para el navegador integrado de Claude. |
| `test.html`, `regen_test.py` | Obsoletos desde el 12/12/2026: el simulador está en el repositorio (`?mock`, ver §7). |
| `design-system.md` | Salida del buscador de la skill ui-ux-pro-max para este proyecto. |
| `dump-xlsx.ps1`, `parse-months.ps1`, `build-import.ps1`, `xlsx/` | Herramientas de la importación de los Excel (ya hecha). |

### Herramientas en el PC (instaladas el 14/10)

- **Python 3.12** (winget, perfil de usuario): `C:\Users\Carlos\AppData\Local\Programs\Python\Python312\python.exe`.
- **Skill ui-ux-pro-max** copiada en `C:\Users\Carlos\.claude\skills\ui-ux-pro-max\` (SKILL.md, data, references, scripts). Buscador: `python scripts\search.py "<consulta>" --domain ux|icons|color|typography|style` o `--design-system -p "Mis Finanzas"`.
- Siguen instalados Git y GitHub CLI. Node no está instalado; las pruebas corren en GitHub Actions. (El 12/12/2026 Claude usó un Node 22 portable en `C:\Users\Carlos\tools-node`, fuera del repositorio, para ejecutarlas en local.)

---

## 3. Arquitectura y funcionamiento

```
GitHub Pages (estático)                     Firebase (plan gratuito Spark)
┌──────────────────────────┐                ┌──────────────────────────────┐
│ index.html, css/, js/    │ botón Google   │ Authentication (Google)      │
│ firebase-config.js       │◄──────────────►│                              │
│ prices.json              │  SDK web 12.19 │ Firestore                    │
│ (robot 2 veces al día)   │◄──────────────►│   users/{uid}  ← estado sin  │
└──────────────────────────┘                │        movimientos (+meta)   │
                                            │   users/{uid}/years/{yyyy}   │
                                            │        ← movimientos del año │
                                            │   allowlist/{email}          │
                                            └──────────────────────────────┘
```

- **Datos** (desde el 15/10/2026): documento principal `users/{uid}` con `{categories, recurring, assets, transfers, budgets, meta, schema:2}` (~7 KB) y un documento por año `users/{uid}/years/{yyyy}` con `{movements:[…]}` (~90 KB/año). Límite 1 MiB por documento. `meta.netWorthHistory` guarda hasta 730 puntos diarios de patrimonio. Al abrir se cargan todos y se juntan en memoria (`assembleState`); la app siempre trabaja con la lista completa.
- **Guardado**: 300 ms después de cada cambio, `writeBatch` atómico con solo los documentos cuyo JSON ha cambiado respecto a lo último leído o escrito (`written`); un año sin movimientos se borra. `onSnapshot` del principal y de la colección de años sincroniza entre dispositivos (se comparan firmas independientes del orden). Caché persistente de Firestore → funciona sin conexión.
- **Migración**: si el principal aún trae `movements` (formato anterior al 15/10/2026), se reparten por años en el primer guardado. Si las reglas no permiten leer los años (`permission-denied`), `legacyWrites=true` y se guarda todo en el principal como antes, con aviso en consola: publicar `firestore.rules` en la consola de Firebase.
- **Sesión**: Firebase la guarda en IndexedDB. Al abrir se muestra "Comprobando sesión…" (sin botón) hasta que se restaura. Solo se cierra sesión si la cuenta no está en `allowlist`; un fallo de red muestra "Reintentar" y conserva la sesión (veredicto cacheado en `localStorage` como `allow:<uid>`). Login (desde el 16/10/2026): botón oficial de Google Identity Services → `signInWithCredential`, que no pasa por `authDomain` y evita el error "missing initial state" de navegadores que aíslan el almacenamiento (Safari, navegadores integrados en apps). Necesita `googleClientId` en `firebase-config.js` y el dominio en los orígenes autorizados del cliente OAuth (README §5). Reserva: ventana emergente de Firebase (`signInWithPopup`), que es lo que se muestra si el id está vacío o la librería no carga. El flujo de redirección no funciona en github.io porque `authDomain` es otro dominio. Las reglas comparan el correo en minúsculas (`.lower()`).
- **Librerías (versiones fijadas)**: Firebase 12.19.0 (gstatic, a través de `js/firebase.js`); Chart.js 4.5.1, SweetAlert2 11.14.5 y SheetJS 0.20.3 dentro del repositorio en `vendor/`; Inter (Google Fonts, con fallback al sistema).
- **Temas**: claro por defecto y oscuro automático con `prefers-color-scheme`; todos los colores son tokens de `:root`, y Chart.js los lee con `tok()`.

### Secciones de la web

- **Dashboard**: periodo (mes / año / todo), tarjetas (ingresos, gastos, inversiones, liquidez restante, rentabilidad de los fondos, patrimonio actual con nota de la cuenta corriente, ahorro acumulado), gráficos (evolución mensual, ahorro acumulado, por categoría, distribución del patrimonio, rentabilidad anualizada por activo) y tabla resumen por categoría. Clic en barras y filas lleva a Movimientos filtrado.
- **Movimientos**: alta (formulario en escritorio, hoja rápida con "+" en móvil) con selector de **cuenta** (de cuál sale o en cuál entra el dinero; por defecto la cuenta marcada en Patrimonio), búsqueda y filtros, tabla o lista por días, y **cambio de tipo y categoría en bloque** de los movimientos visibles.
- **Presupuesto** (sección propia, no en el Dashboard): navegador de meses, tarjetas (presupuestado, gastado, disponible, ritmo diario), barras por categoría y tabla «Ajustar presupuestos» con propuesta calculada (fijo por recurrente / habitual: máx(media, mediana) de 12 meses / irregular: anual entre 12 / sin propuesta con poco histórico). Se guardan en `budgets`.
- **Categorías** (alta, baja y renombrar conservando el id), **Recurrentes** (se generan al abrir la web; pausar/borrar), **Ajustes** (cuenta, exportar/importar JSON, borrar todo, tamaño de los datos).
- **Patrimonio**: activos de tipo Cuenta, **Cuenta corriente**, Fondo, Cripto, Oro, Efectivo, Otro. Sincronizar cotizaciones lee `prices.json`. Panel **Traspaso entre cuentas** con historial y gráfico de **evolución del patrimonio** (todo el histórico).
- **Móvil**: barra inferior de 5 destinos (Inicio, Movimientos, +, Patrimonio, Más) con iconos SVG y píldora activa; página "Más" con cuenta, categorías, recurrentes, ajustes y cerrar sesión; hoja rápida con asa y cierre deslizando.

### Modelo de patrimonio (decidido el 14/10)

- **Patrimonio neto** = suma del valor de los activos (cuentas, depósitos, SIALP y fondos) − deudas (tipo de activo "Deuda": lo pendiente de pagar, se actualiza a mano o con un traspaso hacia la deuda).
- **Capital invertido, ganancia/pérdida y rentabilidad** solo miran los activos con cotización (fondos con ISIN y Bitcoin). Cuentas, depósitos y seguros cuentan en el total pero no en la ganancia.
- **Cuenta de cada movimiento** (desde el 18/10/2026): campo `accountId` en movimientos y recurrentes; vacío = cuenta corriente original (la más antigua), `"none"` = fuera del patrimonio. Cuenta por defecto en `meta.defaultAccountId` (botón «Usar por defecto» en la tarjeta de la cuenta). En una cuenta corriente el movimiento entra en el cálculo del saldo; en el resto de cuentas (ahorro, efectivo, otro) `applyMovementToAccount` mueve el saldo al guardar, editar o borrar: ingreso suma a `value`, gasto e inversión restan de `value` e `invested`.
- **Cuenta corriente** (puede haber varias): valor = saldo de referencia + ingresos − gastos − inversiones de esa cuenta registrados desde la fecha de referencia (campos `refBalance`, `refDate`, `refDayNet`). "Actualizar manualmente" fija el saldo real del banco como nueva referencia y muestra la diferencia con lo registrado.
- **Cuentas de ahorro**: un movimiento de Inversión cuya categoría coincide con el nombre de la cuenta (RenaultBank, Trade Republic, SIALP Santander…) suma su importe al saldo y al aportado de esa cuenta, también cuando lo genera un recurrente. Los movimientos históricos importados no están enlazados y no se enlazan al editarlos (su importe ya está en el saldo).
- **Traspasos** entre cuentas: restan en origen y suman en destino sin contar como ingreso, gasto ni inversión. Para el camino de vuelta (depósito que vence) o entre cuentas de ahorro.
- **Rentabilidad anualizada (XIRR)** por activo: en cuentas solo se calcula si las aportaciones registradas cuadran con el aportado; si no, muestra guion con explicación.
- **Recurrentes de fondos**: las participaciones se estiman con la última cotización (`unitsEstimated`), se marcan con "≈" y se recalculan al llegar la cotización del día de compra; se pueden corregir a mano.

### Cálculos clave

- Ahorro acumulado = ingresos − gastos de todo el histórico (las inversiones no se restan).
- Liquidez restante (por periodo) = ingresos − gastos − inversiones. La tarjeta "Liquidez acumulada" se añadió y se quitó el mismo día por confusa.

---

## 4. Cronología

### 13/10/2026
Conversión del HTML original a módulo ES con Firebase; instalación de Git y gh; repo y Pages; proyecto Firebase y reglas; importación de los 36 meses de Excel (1.370 movimientos, 40 categorías, 10 recurrentes, 3 fondos) cuadrada al céntimo; cotizaciones por ISIN con robot diario; dashboard con Chart.js; primera versión móvil. Commits `75f9724` → `755a44b`.

### 14/10/2026
1. **Rediseño móvil** con la skill ui-ux-pro-max (instalada junto con Python por petición de Carlos): tokens, Inter, sprite SVG sin emojis, barra inferior nueva, lista de movimientos, hoja rápida, página Más (`c8c40ce`). El buscador de la skill proponía Glassmorphism oscuro y fuentes Caveat/Quicksand; se eligió tema claro Minimal/Flat.
2. **Arranque sin parpadeo de login**, sin cerrar sesión por fallos de red, sin fallback a redirect; **service worker** y manifest ampliado (`c8c40ce`).
3. **Cron doble** del robot (06:00 y 18:00 UTC) y README (`e68413a`, `40ea54c`). El robot se ejecutó solo por primera vez a las 13:23 (hora de Madrid).
4. **Modo oscuro** automático (`716cc01`).
5. Rentabilidad anualizada solo con aportaciones completas (`0639830`); puntos de miles en todos los importes (`f118c50`); capital invertido y ganancia solo sobre fondos con ISIN (`d16aba7`).
6. **Cuenta corriente calculada, inversiones enlazadas a cuentas de ahorro y traspasos** (`394cea7`).
7. **Cambio de categoría en bloque** (`ad17856`): con ella se reclasificó en un minuto una cuota mensual que estaba como gasto y era ahorro (seguro de ahorro SIALP).
8. **SweetAlert2** en todos los diálogos (`c3ab4af`).
9. **Gráfico de evolución del patrimonio y participaciones estimadas** en recurrentes de fondos (`6288236`); la tarjeta "Liquidez acumulada" se quitó después por confusa.

### 12/12/2026 — mantenimiento (revisión de la app)
1. **Pruebas en GitHub Actions**: `npm test` se ejecuta antes de cada publicación (si falla, la web no cambia) y en ramas/pull requests (`test.yml`). Tiempos límite en todos los workflows y de 30 s por petición en el robot de cotizaciones y en el envío de avisos.
2. **Librerías en `vendor/`**: Chart.js y SweetAlert2 dejan de depender de cdnjs; SheetJS pasa de 0.18.5 (vulnerabilidades CVE-2023-30533 y CVE-2024-22363) a 0.20.3.
3. **Accesos directos** del icono instalado (Añadir movimiento, Patrimonio, Presupuesto) y enlace `?action=add`.
4. **`index.html` dividido** sin paso de compilación: `css/app.css`, `icons.svg`, `js/app.js` y lógica en `js/core/` con `// @ts-check`; las pruebas importan los módulos en lugar de extraer funciones del HTML; simulador `?mock` en el repositorio; service worker adaptado (`finanzas-v13`). Se quitaron dos funciones repetidas (`normText`, `monthlyEquivalent`).
5. Comprobado que la app nueva produce exactamente el mismo HTML, los mismos estilos calculados (móvil y escritorio) y los mismos datos guardados que la anterior, con los datos de demostración, con el JSON de importación y con una copia de los datos reales, también al añadir, editar y borrar movimientos, traspasos, objetivos y al leer extractos .csv/.xlsx/.xls.
6. **`js/app.js` dividido por apartados** (de 211 KB a un arranque de 40 líneas): `js/pages/` (una por página), `js/ui/`, `js/data/`, `js/auth.js` y `js/app-state.js`, 26 módulos generados automáticamente a partir del original, sin reescribir funciones. Service worker `finanzas-v14`. Comprobado contra la versión anterior en móvil y escritorio: HTML de las 10 páginas, estilos calculados, datos guardados en un recorrido de 32 pasos (altas, edición con cambio de año, borrado, traspaso, categoría, recurrente, activo, presupuesto, objetivo, «atrás»), conciliación con CSV y Excel, pantallas de acceso y enlaces directos; y sin conexión desde `/finanzas/`.

### Datos cargados por Carlos en la web el 14/10
- Importación definitiva confirmada; activos de patrimonio, recurrentes y reclasificación del SIALP hechos por Carlos (detalle en el resumen privado, fuera del repositorio).

---

## 5. Importación de datos (hecha; referencia)

Las reglas de mapeo de las 36 hojas de Excel, las anomalías resueltas y el cuadre con la hoja "Gràfic" están en la versión anterior de este documento y en `.claude/xlsx/import-report.txt`. Resumen: 1.370 movimientos (ene-2024 a oct-2026), 40 categorías, 10 recurrentes desde noviembre de 2026, órdenes reales de MyInvestor de los tres fondos (XIRR por fondo funciona), fondos monetarios vendidos como "MyInvestor".

Clasificaciones dudosas que se pueden revisar con el cambio en bloque: "Mas i mas" (Ocio), "Llibre"/"Llibre Dani" (Otros gastos), "Movil mare + hub usb" 269,98 (Compras online), "Sprinter Raul" (Ropa).

---

## 6. Cotizaciones automáticas

- **Fuente fondos**: Financial Times `https://markets.ft.com/data/funds/tearsheet/summary?s=ISIN:EUR` (regex sobre `mod-ui-data-list__value`; fecha "as of"). **Bitcoin**: CoinGecko.
- **Horario**: cron `0 6 * * *` y `0 18 * * *` (08:00 y 20:00 en verano, hora de Madrid). GitHub ejecuta el cron "cuando puede": el 14/10 la pasada de las 08:00 llegó a las 13:23. Ejecución manual: pestaña Actions → "Actualizar cotizaciones" → Run workflow, o `gh workflow run update-prices.yml --repo carloscr99/finanzas`.
- **Las tres fechas de Patrimonio**: *sincronizadas* = cuándo el navegador descargó `prices.json`; *fichero GitHub* = última vez que el robot encontró un precio nuevo (`updatedAt`); *cotización más reciente* = fecha de valor liquidativo del fondo (uno o dos días atrás; la pasada de la tarde recoge el del día anterior). Bitcoin es en tiempo real.
- **Si falla una fuente**: conserva el precio anterior y lo anota en el registro.
- **Añadir un fondo**: activo con ISIN en Patrimonio + clave en `prices.json` (`price: 0`).

---

## 7. Cómo trabajar con el proyecto

### Publicar un cambio
En `C:\Users\Carlos\repos\finanzas`: `git pull` (el robot hace commits propios), editar, `git add -A`, `git commit -m "…"`, `git push`. El workflow "Publicar en GitHub Pages" la republica en 1-2 minutos (Pages está en modo GitHub Actions desde el 14/10/2026, porque el constructor clásico se colgaba). En la consola de Claude puede hacer falta recargar el PATH: `$env:Path = [Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User")`.

### Probar en local sin login
`powershell -NoProfile -ExecutionPolicy Bypass -File .claude\serve.ps1` y abrir http://localhost:8000/?mock (datos inventados de `js/dev/demo-data.json`) o http://localhost:8000/?mock=mis-finanzas-importacion-excel.json (JSON de importación, ignorado por git). Es la misma `index.html` de siempre: `js/firebase.js` cambia el SDK por el simulador en memoria `js/dev/firebase-mock.js`, así que ya no hay que regenerar ninguna copia. Los guardados funcionan hasta recargar y se ven en la consola (`Simulador: guardado …`); `__finanzasMock.store` muestra lo guardado. Con `&legacy=1` sirve el formato antiguo (prueba la migración), con `&legacy=1&denied=1` simula además las reglas antiguas y con `&signedout=1` arranca en la pantalla de acceso. Claude lo hace con el navegador integrado (`preview_start`, configuración "finanzas").

La web real (`index.html` en http://localhost:8000/) también funciona en local con login, porque `localhost` está autorizado en Firebase.

### Dar acceso a otra persona
Firestore → colección `allowlist` → documento con ID = su Gmail en minúsculas, campo `enabled: true`.

### Diseño
Antes de tocar la interfaz, consultar la skill (`search.py … --domain ux|icons|color|typography`) y mantener los tokens de `:root` (claro y oscuro) y el sprite SVG de `icons.svg`. Nada de emojis como iconos.

---

## 8. Situación actual y pendientes

### Hecho y verificado (14/10)
- Todo lo de la cronología publicado y probado en el navegador integrado a 375 px y 1280 px, en claro y oscuro, con los datos reales de la copia local, sin errores de consola.
- Carlos ha cargado los datos de Patrimonio, el recurrente de Trade Republic, el SIALP como inversión, y ha probado la app instalada en Firefox Android e iPad.

### Pendiente
1. **Fechas marcadas** (detalle en el resumen privado): traspasos de cuentas de ahorro a la corriente para un pago grande y vencimiento de un depósito, en 2027.
2. **Día 4 de cada mes**: las compras de fondos se generan con participaciones estimadas; comprobar contra el extracto de MyInvestor y corregir si hace falta (editar el movimiento). Desde el 16/10/2026 las compras manuales también se estiman si la casilla de participaciones va vacía (`estimateUnits`, pista en vivo `updateUnitsHint`).
3. **Cuenta corriente**: cuando se mire el banco, "Actualizar manualmente" con el saldo real; la diferencia que muestre es dinero no registrado.
4. Revisar las clasificaciones dudosas de la importación (§5) con el cambio en bloque, si se quiere.
5. Tamaño de Firestore: resuelto el 15/10/2026 con un documento por año; ningún documento se acerca al límite. El histórico de patrimonio está limitado a 730 puntos (~50 KB en el principal).
6. Opcional: restringir la clave de Firebase por referrer `carloscr99.github.io/*` en Google Cloud Console → Credenciales.
7. Opcional: el recurrente de Revolut (50 €) sigue como Inversión; si se prefiere como provisión del seguro, cambiarlo a Gasto › Seguros.
8. Seguir vigilando que el cron del robot dispare las dos pasadas (ver Actions).
9. Limpieza de categorías (criterio: la categoría dice el motivo, no el canal de pago): renombrar "Bizum recibido" a "Reembolsos", repartir y borrar "Bizums" (gasto) y, opcionalmente, "Compras online". Revisar los presupuestos propuestos (sección Presupuesto → Ajustar presupuestos).
10. Ideas pendientes del análisis de competencia (14/10): objetivos de ahorro ligados a cuentas, importación del extracto del banco en CSV con reglas de categoría, comparativa año contra año y "mes típico", tasa de ahorro, recordatorio de copia de seguridad, etiquetas en movimientos. Descartado: conexión bancaria, multiusuario, fotos de tickets. (Las notificaciones push se implementaron el 03/11/2026 con Web Push + VAPID.; los atajos del manifest, el 12/12/2026.)

### Limitaciones conocidas
- Sin servidor propio: los recurrentes se generan al abrir la web (con la fecha correcta aunque se abra días después).
- Si se edita a la vez en dos dispositivos, los cambios se fusionan (base, local y servidor); si tocan el mismo dato de forma incompatible, el guardado se detiene, avisa y conserva una copia local recuperable (`js/core/sync.js`).
- El FT podría cambiar el formato de su página; el script avisaría y conservaría el último precio.
- Sin conexión y sin caché: la app abre gracias al service worker, pero sin cotizaciones nuevas; los diálogos caen a los nativos del navegador si SweetAlert2 no está cacheado.
- En Firefox para iOS el acceso directo puede abrirse dentro del navegador en lugar de a pantalla completa (usar Safari para instalar).

---

## 9. Entorno del PC

Windows 11, PowerShell 5.1. Instalado: Git 2.55, GitHub CLI 2.102, Python 3.12.10 (perfil de usuario). No hay Node instalado (las pruebas corren en GitHub Actions) ni LibreOffice. Carlos usa Firefox en Android, Firefox en iPad y Firefox/Edge/Chrome en Windows. Claude Code trabaja en `C:\Users\Carlos\repos\finanzas` y guarda memoria del proyecto (dispositivos, decisiones de diseño, cuentas y modelo de patrimonio) para la próxima sesión.
