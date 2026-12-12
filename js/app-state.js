// El estado de la app (en memoria) y cómo sustituirlo entero.
import { defaultState } from "./core/state.js";
import { bindState } from "./core/store.js";

export let state=defaultState();
bindState(()=>state); // la lógica de js/core/ lee el estado a través de appState()

export function setState(next){state=next;return next}
