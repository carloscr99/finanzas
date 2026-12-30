# Mis Finanzas (online)

App de finanzas personales publicada en **GitHub Pages** (gratis), con **inicio de sesión con Google** y datos guardados por usuario en **Cloud Firestore** (plan gratuito Spark de Firebase). Cada usuario solo ve sus propios datos; solo pueden entrar las cuentas que tú apuntes en una lista.

Ficheros:

| Fichero | Para qué sirve |
|---|---|
| `index.html` | La página de la aplicación (solo HTML) |
| `css/app.css` | Estilos (tokens de color claro/oscuro, móvil y escritorio) |
| `icons.svg` | Sprite de iconos; lo carga `js/icons.js` al abrir la app |
| `js/app.js` | Arranque: llama una vez al `init…()` de cada apartado, en orden fijo |
| `js/pages/` | Un módulo por página: Inicio (`dashboard`), Movimientos, Categorías, Recurrentes, Patrimonio (`assets`), Presupuesto, Objetivos, Conciliar (`reconcile`), Gastos compartidos (`split`) y Ajustes |
| `js/ui/` | Piezas de interfaz compartidas: navegación y botón «atrás», hoja de alta rápida, periodo, gráficos, rankings, iconos, diálogos, avisos push y repintado (`render.js`) |
| `js/data/` | Guardado y sincronización con Firestore (`persistence.js`), cuentas e inversiones (`portfolio.js`), cotizaciones (`prices.js`) y marcas de actualización (`meta.js`) |
| `js/auth.js` / `js/app-state.js` | Inicio de sesión con Google / el estado en memoria (`state`) y `setState()` para sustituirlo |
| `js/core/` | Lógica sin interfaz, en módulos ES con pruebas: fechas, formato, cuentas, intereses, recurrentes, objetivos, cuadre bancario, XIRR y fusión de la sincronización |
| `js/firebase.js` | Carga el SDK de Firebase (o el simulador local con `?mock`, ver «Probar en local») |
| `js/dev/` | Simulador de Firebase y datos de demostración inventados, solo para pruebas en local |
| `vendor/` | Librerías fijadas dentro del repositorio: Chart.js 4.5.1, SweetAlert2 11.14.5 y SheetJS 0.20.3 |
| `sw.js` | Service worker: app instalable, sin conexión y avisos push |
| `firebase-config.js` | Identificadores de tu proyecto de Firebase (se rellenan una vez) |
| `push-config.js` | Clave pública VAPID de las notificaciones push (no es secreta) |
| `firestore.rules` | Reglas de seguridad de Firestore (se pegan en la consola de Firebase) |
| `prices.json` | Cotizaciones de BTC, fondos y oro (lo actualiza una tarea automática) |
| `scripts/` | Tareas automáticas: cotizaciones (`update-prices.mjs`) y avisos push (`send-notifications.mjs`) |
| `package.json` / `package-lock.json` | Dependencias de las tareas de GitHub Actions y de las pruebas (`npm test`) |
| `tsconfig.json` | Comprobación de tipos de `js/core/` (sin compilar nada; ver «Pruebas automáticas») |
| `.nojekyll` | Le dice a GitHub Pages que publique los ficheros tal cual |

## 1. Crear el proyecto de Firebase

1. Entra en https://console.firebase.google.com con tu cuenta de Google y pulsa **Crear un proyecto**. Ponle un nombre (por ejemplo `mis-finanzas`). Desactiva Google Analytics (no hace falta).
2. En la página principal del proyecto pulsa el icono **Web** (`</>`) para añadir una app web. Ponle un apodo cualquiera. **No** marques Firebase Hosting.
3. Firebase te enseñará un bloque `const firebaseConfig = { ... }`. Copia los valores en `firebase-config.js` de este repositorio (apiKey, authDomain, projectId, storageBucket, messagingSenderId, appId).

## 2. Activar el inicio de sesión con Google

1. Menú **Compilación → Authentication → Comenzar**.
2. Pestaña **Sign-in method** → **Google** → Habilitar. Indica el correo de asistencia del proyecto y guarda.
3. Pestaña **Settings → Dominios autorizados** → **Añadir dominio** → escribe `carloscr99.github.io` (tu usuario de GitHub en minúsculas). `localhost` ya está añadido para pruebas.

## 3. Crear la base de datos Firestore

1. Menú **Compilación → Firestore Database → Crear base de datos**.
2. Ubicación: `eur3 (europe-west)`. Modo: **producción**. Crear.
3. Pestaña **Reglas**: borra lo que haya, pega el contenido completo de `firestore.rules` y pulsa **Publicar**.

## 4. Decir quién puede entrar (lista de permitidos)

1. Pestaña **Datos** → **Iniciar colección** → ID de colección: `allowlist`.
2. ID del documento: tu correo de Gmail **en minúsculas** (por ejemplo `nombre@gmail.com`). Añade un campo `enabled` de tipo boolean con valor `true`. Guardar.
3. Repite con cada persona que deba tener acceso. Para quitar a alguien, borra su documento.

Quien no esté en la lista verá "La cuenta … no está autorizada" al intentar entrar, y las reglas de Firestore le impiden leer o escribir nada aunque se salte la pantalla. Lo único que cuenta es el **ID** del documento: debe coincidir con el correo que muestra ese mensaje (las reglas y la app lo comparan en minúsculas). Fallos típicos: ID automático con el correo como campo, un espacio al final, o la persona ha entrado con otra cuenta de Google. No hay que crear nada en `users`: la app crea el documento de cada persona en su primer acceso.

### Botón oficial de Google (Google Identity Services)

El login con la ventana emergente de Firebase pasa por un dominio intermedio (`finanzas-3effc.firebaseapp.com`) que algunos navegadores aíslan (Safari con "Impedir rastreo entre sitios", navegadores integrados en WhatsApp/Instagram/Teams, modo privado) y entonces la ventana de Google termina con "Unable to process request due to missing initial state". Para evitarlo, la pantalla de acceso usa el botón oficial "Iniciar sesión con Google", que entrega la identidad directamente a la web y esta se la pasa a Firebase (`signInWithCredential`). Requiere:

1. Consola de Firebase → **Authentication → Sign-in method → Google** → desplegar "Configuración del SDK web" → copiar el **ID de cliente web** (termina en `.apps.googleusercontent.com`).
2. [Google Cloud Console → APIs y servicios → Credenciales](https://console.cloud.google.com/apis/credentials) (proyecto `finanzas-3effc`) → abrir ese cliente ("Web client (auto created by Google Service)") → en **Orígenes autorizados de JavaScript** añadir `https://carloscr99.github.io` y, para pruebas, `http://localhost:8000` → Guardar. Los cambios tardan unos minutos en aplicarse.
3. Pegar el ID en `googleClientId` de `firebase-config.js` y publicar.

Con `googleClientId` vacío, o si la librería de Google no carga, la pantalla muestra el botón de la ventana emergente de siempre; con el botón oficial, debajo queda el enlace "¿No se abre? Entrar con la ventana de Google" como reserva.

## 5. Publicar en GitHub Pages

1. Crea un repositorio **público** en GitHub (por ejemplo `finanzas`) y sube estos ficheros. Puedes hacerlo con git o arrastrándolos en la web de GitHub (**Add file → Upload files**).
2. En el repositorio: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, rama `main`, carpeta `/ (root)`. Guardar.
3. En uno o dos minutos la web estará en `https://carloscr99.github.io/finanzas/`.

Cada vez que cambies un fichero y lo subas, Pages se vuelve a publicar solo.

## 6. Cotizaciones automáticas (`prices.json`)

La app lee `prices.json` de este mismo repositorio. Lo actualiza solo un **workflow de GitHub Actions** (`.github/workflows/update-prices.yml`) que corre en los servidores de GitHub dos veces al día, a las 06:00 y a las 18:00 UTC (08:00 y 20:00 en verano, hora de Madrid), con el ordenador apagado. La pasada de la tarde recoge el valor liquidativo del día anterior, que los fondos publican a lo largo del día; la de la mañana es un respaldo. Las fechas de "Cotizaciones" en Patrimonio significan: *sincronizadas* = cuándo tu navegador descargó el fichero, *fichero GitHub* = última vez que el robot encontró un precio nuevo, *cotización más reciente* = fecha de valor del fondo (siempre uno o dos días atrás; Bitcoin es en tiempo real):

1. Ejecuta `scripts/update-prices.mjs`, que para cada clave de `assets` en `prices.json` consulta el valor liquidativo en el Financial Times (fondos, por ISIN; ETF y ETC, por el símbolo de cotización del campo `symbol`, p. ej. `"PPFB:GER:EUR"`) o el precio en CoinGecko (clave `BTC`).
2. Si obtiene un precio válido, actualiza `price`, `priceDate` (fecha real del dato) y `source`. Si una fuente falla, conserva el precio anterior y lo deja anotado en el registro de la ejecución.
3. Si `prices.json` ha cambiado, hace commit y push; GitHub Pages republica la web en un par de minutos.

Para lanzarlo a mano o ver el historial: pestaña **Actions** del repositorio → "Actualizar cotizaciones" → **Run workflow**. Para añadir un fondo basta con crearlo en Patrimonio con su ISIN: en cada pasada el script lee de Firestore (con el secreto `FIREBASE_SERVICE_ACCOUNT`, el mismo de los avisos push) los ISIN de los activos de todos los usuarios y añade a `prices.json` los que falten, con su cotización desde esa misma pasada. Solo se publica el ISIN; el nombre se toma del FT, nunca del que pusiste al activo. Mientras tanto la app avisa de que el ISIN está pendiente y lo indica en la línea de «Cotizaciones» de Patrimonio. Si quieres el precio ya, lanza el workflow a mano. La app rechaza un ISIN mal escrito (comprueba el dígito de control). Para un ETF o ETC, la clave sigue siendo el ISIN pero hay que añadir `symbol` con el código que usa el FT (se encuentra en `https://markets.ft.com/data/searchapi/searchsecurities?query=ISIN`; conviene la cotización en euros, p. ej. Xetra `:GER:EUR`). Si el fondo no aparece en el FT con `ISIN:EUR`, el script lo dirá en el registro y habrá que buscar otra fuente.

**Cómo casa la app cada activo con su cotización**: por el campo ISIN del activo en Patrimonio, que debe ser exactamente la clave usada en `prices.json`. Bitcoin se reconoce por el nombre ("Bitcoin" o "BTC") y usa la clave `BTC`. Para añadir otro fondo basta con crear el activo con su ISIN (el robot lo añade solo a `prices.json`); un ETF o ETC necesita además el campo `symbol` a mano.

**Cómo enlaza un movimiento de inversión con su activo**: al elegir una categoría de Inversión cuyo nombre coincide con el de un activo cotizable (por ejemplo categoría "Amundi MSCI World" y activo "Amundi Index MSCI World AE-C"), el formulario pide el activo y las participaciones compradas; el importe suma al capital aportado y las participaciones al activo, y así se calcula la rentabilidad anualizada (XIRR) por activo.

## 7. Primer uso

1. **Antes de nada**, en la versión antigua (`mis_finanzas_web_v17.html`) ve a **Ajustes → Exportar datos** y guarda el `.json`.
2. Abre la URL de GitHub Pages y pulsa **Entrar con Google**.
3. Ve a **Ajustes → Importar datos** y elige el `.json` exportado. Desde ese momento todo se guarda en Firestore y se sincroniza entre dispositivos.
4. Sigue disponible **Ajustes → Exportar datos** como copia de seguridad periódica.

Si abres la nueva `index.html` en el mismo navegador y la misma dirección donde usabas la antigua, la app detecta los datos guardados y te ofrece subirlos directamente; pero lo normal es que la dirección cambie, así que el camino fiable es exportar e importar.

## Usar en el móvil

La web está pensada para usarse también desde el teléfono. Para tenerla como una app con su icono y a pantalla completa:

- **Android (Chrome o Firefox)**: abre la URL, menú ⋮ → "Instalar" o "Añadir a pantalla de inicio".
- **iPhone / iPad (Safari)**: abre la URL, botón Compartir → "Añadir a pantalla de inicio". Desde Firefox para iOS el acceso directo puede abrirse dentro del navegador en lugar de a pantalla completa.

La sesión de Google queda guardada en el dispositivo: al abrir la app verás "Comprobando sesión…" un instante y entrarás sin volver a pulsar nada. Solo se cierra la sesión si la cuenta deja de estar en la lista de permitidos o si pulsas "Cerrar sesión"; un fallo de red no la cierra. El fichero `sw.js` (service worker) guarda la app, los iconos y las librerías en el dispositivo, así que también abre sin conexión (los datos ya los guarda Firestore). Los ficheros propios (`index.html`, `css/`, `js/`, `icons.svg`) se piden a la red en cada apertura y la copia guardada solo se usa sin conexión, así que los cambios llegan solos. Si cambias una librería de `vendor/` o la versión de Firebase, sube la versión `CACHE` que hay al principio de `sw.js`; si añades un módulo nuevo en `js/`, apúntalo en su lista `APP_FILES` (las pruebas avisan si falta).

**Accesos directos**: manteniendo pulsado el icono de la app instalada (Android) aparecen «Añadir movimiento», «Patrimonio» y «Presupuesto». También sirven como enlaces: `…/finanzas/?action=add` abre directamente el alta rápida y `…/finanzas/?page=assets` la página indicada.

En el móvil, el botón **+** de la barra inferior abre la hoja de alta rápida: importe, tipo, categoría (las más usadas primero), concepto con sugerencias y fecha. La hoja se cierra con la × o deslizándola hacia abajo. Tocar un movimiento de la lista lo abre para editar o borrar. Los gráficos horizontales se muestran como listas de barras tocables, y la evolución mensual enseña seis meses (botón "Ver 12 meses" para el año completo). Al tocar una barra aparece su valor y el botón "Ver movimientos". La página "Más" reúne la cuenta, las categorías, los recurrentes, los ajustes y el cierre de sesión.

## Probar en local

Sirve la carpeta con cualquier servidor estático y abre `http://localhost:8000`. No funciona abriendo `index.html` directamente como fichero, porque los módulos JavaScript y el login de Google necesitan `http://`.

Opciones sin instalar nada:

- Extensión **Live Server** de Visual Studio Code (botón "Go Live").
- Si tienes Python: `python -m http.server 8000`.
- Si tienes Node: `npx serve -l 8000 .`.

**Sin iniciar sesión (simulador)**: en local, añadir `?mock` a la dirección (`http://localhost:8000/?mock`) sustituye Firebase por un simulador en memoria (`js/dev/firebase-mock.js`) con datos de demostración inventados (`js/dev/demo-data.json`). Los guardados funcionan pero se pierden al recargar, y nunca tocan Firestore. Con `?mock=mis-finanzas-importacion-excel.json` (o cualquier JSON exportado desde Ajustes y guardado en la carpeta, que git ignora) se prueba con esos datos. Más opciones al principio de `js/dev/firebase-mock.js` (`&legacy=1`, `&denied=1`, `&signedout=1`). El simulador solo se activa en `localhost`: en GitHub Pages `?mock` no hace nada.

## Organización del código

- Cada apartado vive en su módulo y exporta lo que usan los demás; los `import` se resuelven en el navegador, sin compilar.
- Los módulos solo declaran funciones y datos al cargarse. Lo que engancha botones o arranca algo va dentro de su `init…()`, y `js/app.js` las llama todas una vez, en orden fijo. Así da igual que dos módulos se importen entre sí.
- El estado se lee con `state` (de `js/app-state.js`) y se modifica en el sitio (`state.movements.push(…)`). Para sustituirlo entero se usa `setState(nuevo)`: los `import` de JavaScript no se pueden reasignar.
- Tras cambiar datos: `saveState()` (en `js/data/persistence.js`) y `renderAll()` (en `js/ui/render.js`).
- Un fichero nuevo en `js/` se añade a `APP_FILES` en `sw.js`; si se olvida, `npm test` falla.

## Pruebas automáticas

`npm test` ejecuta las pruebas (lógica de `js/core/`, motor de guardado y sincronización, service worker y avisos push) y la comprobación de tipos de `js/core/` con TypeScript (`npm run typecheck`, sin compilar: la web sigue siendo JavaScript tal cual). GitHub las ejecuta en cada push: en `main`, el workflow «Publicar en GitHub Pages» no publica si alguna falla; en otras ramas y pull requests lo hace el workflow «Pruebas». En este PC no hace falta Node: basta con mirar el resultado en la pestaña **Actions**.

## Dashboard: tarjetas y gráficos

- **Ahorro acumulado** = ingresos − gastos de todo el histórico. Las inversiones no se restan: no son gasto, es dinero que sigue siendo tuyo en fondos y cuentas de ahorro. **Liquidez restante** (por periodo) sí las resta: es lo que queda en la cuenta corriente ese mes o ese año.
- **Evolución del patrimonio** (en Patrimonio, no en el Dashboard): la app guarda un punto por día (`meta.netWorthHistory`, máximo 730) cada vez que cambia algo: cotizaciones, movimientos, traspasos o actualizaciones manuales. Muestra patrimonio total, valor de los fondos y capital aportado a los fondos, según el periodo elegido. Hasta que no haya dos días con datos no se dibuja.

- **Tasa de ahorro** (gráfico): qué parte de los ingresos de cada mes no se gasta, en los 12 últimos meses completos y el mes en curso (más claro). Las inversiones cuentan como ahorro y de los gastos compartidos solo la parte propia. El subtítulo da la media de 12 meses y la de este año y el anterior. El eje se corta en −100 % para que un mes malo no aplaste el resto. Al pulsar un mes se explica qué pasó: gasto e ingreso frente a la media de los demás meses completos y las categorías que más se desvían de su propia media, con su movimiento mayor. Lógica en `js/core/savings.js`.

## Compras de fondos: participaciones estimadas

Cuando un recurrente de Inversión apunta a un fondo con ISIN (por ejemplo "Compra Amundi MSCI World"), la app no sabe cuántas participaciones compró MyInvestor. Las **estima** con la última cotización (importe ÷ precio), las suma al activo y marca el movimiento con «≈ … part. (estimadas)». Cuando llega una cotización con fecha igual o posterior a la compra, recalcula las participaciones con ese precio y las da por definitivas. Si el extracto dice otra cifra, edita el movimiento y escribe las participaciones reales.

Lo mismo vale para las compras que se escriben a mano (formulario de escritorio y hoja rápida del móvil): basta con el importe en euros. Si la casilla "Participaciones / títulos comprados" se deja vacía, se estiman igual y bajo la casilla se ve la estimación en vivo (≈ N part., importe ÷ precio). Si se escribe una cifra, esa es la que se guarda, como definitiva. Si el activo aún no tiene cotización, hay que indicar las participaciones.

En el listado de **Movimientos** las aportaciones a fondos muestran las participaciones junto al importe, también en la versión móvil (debajo del importe, para que no se pierdan al recortar el texto de la fila). Si el apunte no las guardó (histórico importado o una categoría que no quedó enlazada al activo), la app deduce el fondo por la categoría o el concepto y muestra las aproximadas con «≈» usando el importe ÷ la última cotización de `prices.json`.

## Movimientos recurrentes

Los recurrentes activos generan sus movimientos pendientes al abrir la app. En el móvil, si la app instalada se queda abierta en segundo plano (acceso directo), al volver a ella se comprueban solos; y si sigue abierta, se revisan cada minuto, así que no hace falta refrescar para ver los del día 1. También se pueden forzar con «Generar pendientes» en la página Recurrentes.

**Último pago** (opcional): para pagos con fin conocido (las cuotas del coche, un seguro que vence). A partir de esa fecha el recurrente deja de generar movimientos y de avisar; en la tabla se ve cuántos pagos quedan, y sale en «Próximos vencimientos» de Patrimonio.

## Registro automático de compras

Cada usuario de Finanzas vincula su propio dispositivo con una cuenta corriente de su patrimonio. En iPhone, la automatización de Apple Pay envía el comercio, la fecha y el importe en EUR desde Atajos con Finanzas cerrada. La confirmación la muestra Atajos cuando Firestore devuelve el recibo guardado. La siguiente sincronización de Finanzas incorpora el recibo a Movimientos en la cuenta elegida. El identificador del recibo evita duplicados si se vuelve a enviar. En Android lo hace la app de la carpeta `android/` (ver «App Android»), que lee el aviso del pago.

Al incorporar una compra, Finanzas usa el historial del usuario para asignar la categoría si encuentra al menos dos gastos del mismo comercio con la misma categoría y ninguno con otra. Si el usuario todavía no ha clasificado ese comercio, Finanzas puede reconocer tipos claros por el nombre, como restaurante, supermercado, aparcamiento, gasolinera, farmacia, cine, veterinaria o peluquería. Solo asigna categoría si existe una única categoría de gasto compatible en esa cuenta. Si el nombre o el historial dan señales contradictorias, queda **Sin categoría**. Las categorías asignadas automáticamente no se cuentan como decisiones del usuario.

### Configuración en Firebase y Finanzas

1. En Firebase Console, publica `firestore.rules` y activa **Authentication → Métodos de acceso → Anónimo**. La sesión de Finanzas sigue usando Google. Las reglas solo autorizan a la identidad del atajo a crear recibos para su vinculación. Los movimientos, saldos y ajustes siguen protegidos por las reglas de la cuenta de Google.
2. En la web publicada, inicia sesión con tu propio usuario, abre **Ajustes → Registro automático de compras**, selecciona tu cuenta corriente y pulsa **Vincular y descargar configuración**. Guarda `mis-finanzas-compras.json` desde Archivos en una carpeta privada que Atajos pueda leer y sobrescribir. Este archivo contiene una credencial revocable. No lo compartas ni lo pegues en un asistente. **Desvincular dispositivo** revoca el permiso de guardado de tu dispositivo.

### Texto para preparar el atajo en el iPhone

Puedes copiar el siguiente texto para preparar las acciones. Selecciona después el archivo en el iPhone. Pruébalo en un atajo independiente con datos ficticios antes de añadir las acciones a la automatización Santander que ya has probado.

> Prepara un atajo llamado «Probar envío a Finanzas». Usa como datos de prueba el comercio «Compra de prueba», el importe 1,23 EUR y la fecha actual. Formatea la fecha como `yyyy-MM-dd` en la zona horaria del iPhone. Multiplica el importe numérico en euros por 100 y redondea al entero más próximo. Convierte el resultado a texto sin separadores de miles ni decimales (por ejemplo, `123`). Si falta el comercio o el importe no es positivo, detén el atajo. Recorta el comercio a 160 caracteres como máximo.
>
> Lee el archivo local `mis-finanzas-compras.json` y obtén su diccionario. Extrae `refreshUrl`, `purchaseUrl`, `accountId` y `refreshToken`. Con «Obtener contenido de URL», haz un POST a `refreshUrl` con el cuerpo de tipo Formulario y dos campos de texto: `grant_type` con `refresh_token`, y `refresh_token` con el valor `refreshToken` del archivo.
>
> Extrae `id_token` y `refresh_token` de la respuesta. Si falta `id_token`, termina sin mostrar confirmación. Si `refresh_token` cambia, reemplaza solo `refreshToken` en el diccionario de configuración y guarda el mismo archivo, sobrescribiéndolo y sin preguntar dónde guardar.
>
> Para la prueba, usa `prueba-finanzas-applepay-01` como identificador de compra fijo. Envía un POST a `[purchaseUrl]?documentId=[identificador]` con el encabezado `Authorization` igual a `Bearer [id_token]`. Usa un cuerpo JSON. Sigue la estructura de abajo. Cada campo que indica `stringValue` o `integerValue` lleva un valor de tipo texto en el JSON. Usa las variables reales para `accountId`, `date`, `description` y `amountCents`.
>
> Obtén `name` del JSON que devuelve Firestore. Solo si termina en `/applePayPurchases/[identificador]`, muestra «Compra guardada en Firebase» con el comercio, importe y fecha. Si se rechaza la petición, no muestres un aviso de guardado. No uses «Abrir URL» en ningún paso.

```json
{
  "fields": {
    "status": {"stringValue": "pending"},
    "accountId": {"stringValue": "CUENTA_DEL_ARCHIVO"},
    "date": {"stringValue": "FECHA_ISO"},
    "description": {"stringValue": "COMERCIO"},
    "amountCents": {"integerValue": "123"},
    "currency": {"stringValue": "EUR"}
  }
}
```

1. Ejecuta el atajo de prueba con Finanzas cerrada. Comprueba el aviso y, al abrir Finanzas, el gasto de 1,23 € en tu cuenta vinculada. Vuelve a ejecutar el mismo atajo con el mismo identificador. Firestore debe rechazar este segundo envío y Finanzas debe seguir mostrando un solo gasto. Puedes borrar el gasto de prueba en Movimientos. Para repetir la prueba con un gasto nuevo, cambia el identificador de prueba.
2. En la automatización real de Cartera, usa el importe y el comercio del pago. Genera un identificador nuevo por compra. Puedes unir una fecha con formato `yyyyMMddHHmmssSSS`, un guion y un número aleatorio de nueve cifras. Si reintentas el envío de esa compra, conserva el mismo identificador. Sustituye el aviso de prueba por la confirmación condicionada a la respuesta de Firestore. Este atajo está pensado para compras en euros.
3. En tu siguiente compra presencial, confirma que Atajos avisa y que el gasto aparece al abrir Finanzas. Si no hay conexión en el momento del pago, el atajo no puede confirmar el guardado. Comprueba si el movimiento llegó antes de introducirlo manualmente.

### App Android

La carpeta `android/` contiene una app que hace dos cosas:

- **Abre la web publicada** (`https://carloscr99.github.io/finanzas/`) con el navegador Chrome del móvil. La web no va dentro del instalador: cualquier cambio publicado llega solo, sin reinstalar. La sesión es la de Chrome, así que la primera vez hay que iniciar sesión ahí.
- **Captura los pagos**: con el permiso de «acceso a notificaciones», lee los avisos de las apps que elijas (por defecto Google Wallet), saca comercio e importe y los envía al mismo buzón que el atajo de iPhone. Si no hay conexión, los guarda y los reenvía en el siguiente aviso o al abrir «Finanzas · Pagos».

Se instalan dos iconos: **Finanzas** (la app) y **Finanzas · Pagos** (ajustes de la captura).

**Instalar y configurar**

1. Descarga `finanzas.apk` del artefacto `finanzas-android` de la última ejecución del workflow **App Android** en GitHub e instálalo (Android pedirá permitir la instalación desde el navegador o el gestor de archivos).
2. Abre **Finanzas**, inicia sesión y en **Ajustes → Registro automático de compras** elige tu cuenta y pulsa **Vincular y descargar configuración**. Se descarga `mis-finanzas-compras.json`: contiene una credencial revocable, no lo compartas.
3. Abre **Finanzas · Pagos** y sigue los pasos: elegir ese archivo, conceder el acceso a notificaciones y marcar las apps de pago.
4. Pulsa **Enviar compra de prueba**: debe aparecer un gasto de 0,01 € al abrir Finanzas. Bórralo después en Movimientos.

**Apps de pago.** Solo se leen los avisos de las apps marcadas. Cuando otra app (Bizum, el banco) muestre un aviso con un pago en euros, aparecerá en la lista para activarla; de las apps sin marcar solo se guarda el nombre. El registro de «Finanzas · Pagos» enseña el texto de cada aviso leído y qué se hizo con él: si un formato no se reconoce bien, ese texto es lo que hace falta para ajustar `PaymentParser.java` (tiene pruebas en `PaymentParserTest.java`).

**Límites.** No apunta ingresos, devoluciones ni pagos rechazados. Una misma compra avisada por dos apps marcadas (Wallet y el banco) se apuntaría dos veces: marca solo una. Si Android cierra la app para ahorrar batería puede dejar de leer avisos; en ese caso exclúyela de la optimización de batería.

**Firma y actualizaciones.** El workflow firma el instalador con la clave guardada en los secretos `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` y `ANDROID_KEY_ALIAS`; así cada versión nueva se instala encima de la anterior. Sin esos secretos compila una versión de depuración que solo sirve para probar. La parte Android solo cambia cuando se toca `android/`.

**Barra de dirección.** Para que la web se vea a pantalla completa, Chrome exige el archivo `/.well-known/assetlinks.json` en la raíz de `carloscr99.github.io` con la huella de la clave de firma. Eso requiere un repositorio `carloscr99.github.io`; hasta entonces la app funciona igual, con una barra fina de dirección arriba.

## Avisos push (gratis)

Las notificaciones usan **Web Push estándar + VAPID**, sin cuotas por mensaje ni servicios de terceros. Cada dispositivo se suscribe por separado desde **Ajustes → Avisos push** y puede desactivarlas cuando quiera. La app guarda la suscripción en `users/{uid}/push/{dispositivo}` y una tarea diaria de GitHub (con una cuenta de servicio de Firebase) decide qué avisos toca enviar.

**Qué avisa y cuándo**

- **Gastos recurrentes**: un solo aviso el día anterior al vencimiento (alquiler, teléfono, suscripciones…), con concepto e importe. Nunca avisa de ingresos ni de inversiones en este apartado.
- **Inversiones recurrentes**: el mismo día de la aportación, solo si está relacionada con un fondo con ISIN o Bitcoin, para recordar revisar las participaciones. También avisa si la app ya generó el movimiento con participaciones **estimadas** (`unitsEstimated`), que es justo cuando conviene ajustarlas.
- **Vencimientos**: 7 días antes y el mismo día en que vence un depósito o seguro de ahorro (fecha «Vence el» del activo), y 7 días antes del último pago de un recurrente con fecha de fin. Abre Patrimonio.
- **Cuadre de inicio de mes**: el día 1, un recordatorio para poner el saldo real de las cuentas corrientes y de las cuentas que suman intereses solas. Abre «Cuadrar con el banco».
- Cada tipo se puede desactivar por dispositivo en Ajustes → Avisos push.
- Si no hay nada que avisar, no se envía nada. Cada dispositivo recuerda en su documento la última fecha enviada de cada tipo, así que las pasadas repetidas del workflow no duplican notificaciones.

**Hora de envío**

El objetivo son las **10:00 de Madrid**. GitHub Actions programa en UTC y Madrid cambia de hora, así que el workflow hace tres pasadas (08:00, 09:00 y 10:00 UTC) y el script solo envía a partir de las 10:00 de Madrid; las demás pasadas no hacen nada. En invierno envía la de las 09:00 UTC (10:00 Madrid) y en verano la de las 08:00 UTC (10:00 Madrid). La de las 10:00 UTC es un respaldo por si GitHub retrasa o se salta alguna. Una ejecución manual desde Actions no espera a esa hora (`FORCE_RUN=1`).

**Configuración inicial (una vez)**

1. **Publicar las reglas**: pega el `firestore.rules` actualizado en Firebase Console → Firestore → Reglas. Incluye la subcolección `push`, necesaria para que cada usuario guarde su suscripción.
2. **Cuenta de servicio**: Firebase Console → Configuración del proyecto → **Cuentas de servicio** → **Generar nueva clave privada**. Guarda el JSON y pégalo completo como secreto `FIREBASE_SERVICE_ACCOUNT` en GitHub → Settings → Secrets and variables → Actions. No lo subas al repositorio.
3. **Clave privada VAPID**: la clave privada generada está en `.vapid-private-key` (ignorada por git). Pégala como secreto `VAPID_PRIVATE_KEY`. La pública ya está en `push-config.js`; si algún día se regeneran las claves, actualiza las dos y vuelve a activar los avisos en cada dispositivo.
4. Opcional: secreto `VAPID_SUBJECT` con un `mailto:` o una URL de contacto. Si no se indica, se usa la URL del proyecto.
5. En GitHub → Actions → **Avisos push** → **Run workflow** para probar el envío. Para probar sin enviar nada: `npm test` y `npm run notify:dry`.

**Límites y letra pequeña**

- En **iPhone/iPad** los avisos web solo funcionan desde **iOS 16.4** y con la web **añadida a la pantalla de inicio** (no vale un marcador normal). Si se deniega el permiso, iOS no vuelve a preguntar: hay que activarlo en Ajustes.
- El icono de la notificación es el favicon (`icon-192.png`). En Android la barra de estado usa `badge-96.png`, una silueta monocroma del mismo icono, porque el sistema la recorta en blanco. En Mac, Chrome/Safari muestran además su propio logo de aplicación a la izquierda: eso lo controla el sistema y no se puede cambiar desde la web. En Windows, Chrome puede mostrar su logo si la web no está instalada como app; instalándola desde el menú del navegador usa el icono del manifest. En iPhone/iPad el icono es el de la pantalla de inicio; si cambiaste el icono, hay que quitar y volver a añadir la web a la pantalla de inicio para que se actualice.
- En Android y escritorio funcionan en Chrome, Edge y Firefox, instalada o en una pestaña.
- GitHub puede retrasar el cron varios minutos. El aviso sigue siendo válido el mismo día. Si el workflow estuviera inactivo 60 días, GitHub puede pausar los programados; el workflow de cotizaciones genera actividad a diario, así que no debería pasar.
- El texto incluye concepto e importe, así que se verá en la pantalla de bloqueo si el sistema muestra el contenido. Se puede ocultar desde los ajustes de notificaciones del móvil.
- No hay garantía de entrega: el sistema operativo puede agrupar o retrasar avisos con batería baja. Si un endpoint caduca (404/410), la tarea borra esa suscripción automáticamente.

## Presupuesto mensual por categoría (sección propia)

La sección **Presupuesto** (sidebar en escritorio; página "Más" en móvil) tiene su propio navegador de meses y muestra: presupuestado, gastado (más lo gastado en categorías sin presupuesto), disponible o excedido, y el **ritmo** (euros al día gastados y cuánto se puede gastar al día en lo que queda de mes). Debajo, una barra por categoría (verde, naranja a partir del 80 %, rojo si se pasa) que lleva a sus movimientos, y la lista de categorías sin presupuesto con gasto ese mes.

En «Ajustar presupuestos» está la tabla con cada categoría de gasto, su tipo, la media y el máximo de los últimos 12 meses completos, la **propuesta** y la casilla editable (vacía = sin presupuesto). La propuesta se calcula así:

- **Fijo (recurrente)**: hay un recurrente de gasto en esa categoría → su importe mensual (semanales × 52/12, anuales / 12), redondeado al euro.
- **Habitual**: gasto en 6 o más de los últimos 12 meses → el mayor entre la media y la mediana de esos 12 meses.
- **Irregular**: gasto en 2 a 5 de los últimos 12 meses → el gasto del año repartido entre 12.
- **Sin datos suficientes**: 1 mes o menos → sin propuesta. Tampoco se propone si sale por debajo de 10 € (salvo fijos).
- Redondeo hacia arriba a 5 € por debajo de 100 € y a 10 € a partir de 100 €.

«Rellenar con la propuesta» aplica la propuesta a todas las categorías que la tienen; «Quitar todos» borra los presupuestos. Se guardan en `budgets` (categoría → €/mes).

## Deudas en el patrimonio

El tipo de activo **Deuda** (préstamo del coche, pago final pendiente…) guarda en «Valor actual» lo que queda por pagar. Resta del **patrimonio neto** (activos − deudas), no cuenta como inversión ni aparece en la distribución. Se actualiza a mano o con un traspaso desde una cuenta hacia la deuda, que la reduce (traspasar desde la deuda la aumenta).

## Categorías

Alta, baja (no deja borrar categorías en uso) y **renombrado** con el lápiz del chip; al renombrar se conserva el identificador, así que movimientos, recurrentes y presupuestos no cambian. Conviene que las categorías digan en qué se va el dinero, no por dónde sale (Bizum o compra online son canales de pago, no motivos de gasto).

## Corregir el histórico: cambiar categoría en bloque

En Movimientos, filtra los apuntes que quieras corregir (texto, tipo, categoría, fechas) y pulsa «Cambiar categoría de los visibles…»: eliges el nuevo tipo y la nueva categoría y se aplican a todos los visibles de una vez. Solo cambia tipo y categoría, así que sirve para reclasificar el histórico sin duplicar importes en las cuentas; los movimientos que tienen una cuenta de ahorro asignada se recalculan en ella con el nuevo tipo. Si el movimiento sale de una categoría de Inversión con participaciones, pierde el enlace con el fondo.

## Patrimonio: cuenta corriente, cuentas de ahorro y traspasos

- **Cuenta de cada movimiento**: al dar de alta un ingreso, gasto o inversión (formulario, hoja rápida del móvil y recurrentes) se elige en qué cuenta entra o de cuál sale el dinero: cualquier cuenta corriente, cuenta de ahorro, efectivo u «otro» del patrimonio, o «Ninguna (fuera del patrimonio)» para dinero que no se controla en la app. El selector viene marcado con la **cuenta por defecto**, que se elige en Patrimonio con el botón «Usar por defecto» de la tarjeta de la cuenta (si no se ha elegido ninguna, es la cuenta corriente más antigua). En una cuenta corriente el movimiento entra en el saldo calculado; en las demás cuentas un ingreso suma al saldo (sin contar como aportado, como unos intereses) y un gasto o una inversión restan del saldo y de lo aportado. Al editar o borrar el movimiento, la cuenta se recalcula. En el listado de Movimientos la cuenta sale siempre: columna «Cuenta» en la tabla de escritorio y bajo el concepto en la lista del móvil (con «Fuera del patrimonio» cuando no pertenece a ninguna). Los movimientos anteriores a esta función (sin cuenta guardada) pertenecen a la cuenta corriente original.
- **Cuenta corriente** (tipo de activo; puede haber varias, por ejemplo el banco principal y Revolut): se da de alta con el saldo real de hoy y desde entonces la app lo recalcula sola: saldo de referencia + ingresos − gastos − inversiones registrados en esa cuenta a partir de esa fecha. «Actualizar manualmente» fija el saldo real del banco como nueva referencia y avisa de la diferencia con lo registrado (dinero que ha entrado o salido sin apuntarse).
- **Cuentas de ahorro** (tipo Cuenta): un movimiento de Inversión cuya categoría coincide con el nombre de la cuenta (RenaultBank, Trade Republic…) suma su importe al saldo y al aportado de esa cuenta, también cuando lo genera un recurrente. Las cuentas, depósitos y seguros cuentan en el patrimonio total pero no en «capital invertido» ni en la rentabilidad, que solo miran los fondos con ISIN y cripto.
- **Traspasos entre cuentas** (Patrimonio → «Traspaso entre cuentas»): mueven dinero entre dos cuentas sin contar como ingreso, gasto ni inversión. Sirven para el camino de vuelta (un depósito que vence y vuelve a la cuenta corriente) o entre cuentas de ahorro; quedan listados los últimos. Un traspaso equivocado se deshace registrando el inverso.

## Vencimientos

Los depósitos y seguros de ahorro (no las cuentas corrientes ni los fondos) admiten una fecha **«Vence el»** al darlos de alta o con «Editar activo». Se ve en la fila del activo y en su detalle, y Patrimonio muestra el panel **Próximos vencimientos** (los de los próximos 12 meses, junto con los últimos pagos de recurrentes).

## Objetivos de ahorro (Más → Objetivos)

Cada objetivo es una hucha formada por activos (por ejemplo, el piso con Trade Republic, el fondo de renta fija y el SIALP; la jubilación con los indexados). La app muestra lo que llevas (suma del valor de esos activos), la barra de progreso, lo que aportas al mes (los recurrentes de Inversión que van a esos activos, hasta su último pago) y una previsión mes a mes con interés compuesto: cuándo llegas al importe, cuánto tendrías en la fecha objetivo y cuánto más habría que apartar al mes para llegar a tiempo. Sin importe ni fecha, enseña la proyección a 10, 20 y 30 años. La rentabilidad es la que pongas (para fondos, una supuesta, p. ej. 5 %) o, si la dejas vacía, la media del interés neto de sus cuentas ponderada por saldo (los fondos cuentan como 0 %).

## Gastos compartidos (Más → Gastos compartidos)

Para regalos, viajes o cenas a medias, sin que los demás tengan que registrarse: las personas son solo nombres.

- **Grupo**: nombre (p. ej. «Navidad 2026») y personas; la primera eres tú.
- **Gastos**: concepto, importe, quién lo pagó y quién entra (a partes iguales; el céntimo que sobre se reparte solo). Si el regalo es para alguien del grupo, se desmarca.
- **Para quedar en paz**: la lista mínima de pagos pendientes, con «Marcar pagado». «Por persona» enseña en qué gastos entra cada uno y cuánto le toca.
- **Compartir resumen**: texto con gastos, partes y pagos pendientes para enviarlo por WhatsApp (menú de compartir del móvil; en escritorio se copia al portapapeles).
- **Reflejar en mis movimientos** (opción del grupo, activada por defecto):
  - lo que pagas tú sale entero de la cuenta, pero en Dashboard y Presupuesto solo cuenta tu parte (campo `ownAmount` del movimiento);
  - tu parte de lo que pagan otros se apunta «fuera del patrimonio»;
  - los pagos para liquidar mueven el saldo de la cuenta y no cuentan como ingreso ni gasto.
  Si el gasto o el pago ya estaba apuntado (a mano o por Apple Pay), la app ofrece usar ese movimiento en vez de crear otro. Estos movimientos se cambian desde el grupo, no desde Movimientos.

Los grupos se guardan en `users/{uid}/splits/{grupo}`, aparte del documento principal. **Hay que publicar `firestore.rules`** (incluye la regla de `splits`) en Firebase Console → Firestore → Reglas; hasta entonces la página avisa y no deja crear grupos. La copia de seguridad de Ajustes los incluye (`splitGroups`).

## Cuadrar con el banco (Más → Cuadrar con el banco)

- **Al poner el saldo real** de una cuenta corriente con «Editar activo», la app lo compara con lo que tenía calculado y solo avisa si la diferencia llega al umbral de Ajustes → «Cuadre con el banco» (50 € por defecto); por debajo lo da por bueno.
- **Importar extracto**: se elige la cuenta y se sube el Excel o CSV del banco (el del Santander sirve tal cual). Se lee en el dispositivo con SheetJS (`vendor/xlsx.full.min.js`, cargado solo al usarlo) y no se sube a ningún sitio. Compara importe y fecha (±7 días) con los movimientos de la cuenta y separa: lo que cuadra, lo **parecido** (la nómina real frente a la del recurrente; una transferencia al bróker que en la app son varias aportaciones de Inversión, hasta 12 días después), lo que está **en el banco y no en la app** por encima del importe mínimo (con «Añadir», que abre el alta rellenada) y, plegado, lo que está en la app y no en el banco (pagos con otra tarjeta, que no hay que tocar). Las huchas y redondeos se ignoran si se marca la casilla. Muestra el saldo del banco frente al de la app en la fecha del extracto y permite usarlo como saldo real.

## Cómo se publica la web

GitHub Pages está configurado en modo **GitHub Actions**: el workflow `.github/workflows/deploy-pages.yml` empaqueta el repositorio y lo despliega en cada push a `main` (también a mano desde Actions → "Publicar en GitHub Pages" → Run workflow). El workflow de cotizaciones lo llama después de cada commit de `prices.json`, porque los commits hechos con `GITHUB_TOKEN` no disparan otros workflows por sí solos. Se cambió el 14/10/2026 porque el constructor clásico de Pages se quedó colgado varias veces ("in progress deployment"); si volviera a pasar con el workflow, en Actions se puede cancelar el despliegue atascado y relanzar.

## Límites de Firebase y tamaño de los datos

Cada documento de Firestore tiene un **límite de 1 MiB**. Desde el 15/10/2026 los datos van repartidos: el documento principal `users/{uid}` guarda categorías, recurrentes, activos, traspasos, presupuestos y `meta` (unos 7 KB más el histórico de patrimonio), y los movimientos van en un documento por año, `users/{uid}/years/{yyyy}` (`{movements:[…]}`, unos 90 KB por año a 45 movimientos al mes). La web carga el principal y todos los años al abrir y trabaja siempre con la lista completa en memoria, así que búsquedas, comparativas y presupuestos no distinguen años. Al guardar escribe, en un solo lote atómico, solo los documentos que han cambiado (normalmente el principal y el año del movimiento tocado); un año que se queda sin movimientos se borra.

Ajustes muestra "Tamaño de tus datos": el tamaño del principal y del año más grande, medidos como JSON compacto (buena aproximación de lo que mide Firestore). El aviso cambia a naranja a partir del 70 % y a rojo a partir del 90 % del documento mayor; a este ritmo ningún documento se acerca.

**Migración desde el formato antiguo** (todo en el principal, hasta el 14/10/2026): automática. Al abrir la web, si el principal todavía trae `movements`, se reparten por años y se quitan del principal en el mismo lote. Si otra versión antigua de la web escribiera movimientos en el principal, se juntan con los de los años (sin duplicar por `id`) y se vuelven a migrar al guardar. Si las reglas de Firestore aún no permiten los documentos de año, la web lo detecta (aviso en la consola del navegador) y sigue guardando en el formato antiguo hasta que se publiquen: **al actualizar hay que publicar `firestore.rules` en la consola de Firebase**.

Otras cuotas del plan gratuito (Spark): 50.000 lecturas y 20.000 escrituras al día, 1 GiB de almacenamiento; un solo usuario no se acerca. No hay copias de seguridad automáticas: exporta el JSON desde Ajustes de vez en cuando. El estado del proyecto, las decisiones y lo pendiente están en `docs/ESTADO-PROYECTO.md`.

## Seguridad: qué es público y qué no

- Los datos de `firebase-config.js` identifican el proyecto pero no dan acceso a nada: la protección está en `firestore.rules` y en los dominios autorizados.
- Opcional: en Google Cloud Console → **APIs y servicios → Credenciales**, restringe la clave "Browser key" a los referentes `carloscr99.github.io/*` y `localhost/*`.
- `prices.json` es público (solo cotizaciones). Tus movimientos y patrimonio nunca pasan por GitHub: de tus activos el robot de cotizaciones solo lee el ISIN, que es un código público del fondo.
