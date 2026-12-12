// @ts-check
// Acceso al estado de la app (lo guarda js/app.js) para la lógica que vive en estos módulos.
/** @type {() => any} */
let getState=()=>{throw new Error("Estado de la app sin enlazar: falta bindState() en js/app.js")};
/** Enlaza el estado de la app. js/app.js lo reasigna al cargar o sincronizar, por eso se guarda una función y no el objeto.
 * @param {() => any} getter */
export function bindState(getter){getState=getter}
/** Estado actual de la app (categorías, movimientos, recurrentes, activos…).
 * @returns {any} */
export function appState(){return getState()}
