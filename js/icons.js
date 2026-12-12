// Carga el sprite de iconos (icons.svg) dentro de <svg id="iconSprite"> de index.html, para que todos los
// <use href="#id"/> de la app funcionen igual que cuando el sprite iba escrito en la página.
// Se añade al principio sin borrar nada: los iconos de Iconify que la app inserta al vuelo (ensureIconSymbol) se conservan.
// El service worker guarda icons.svg en caché, así que también funciona sin conexión.
const sprite = document.getElementById("iconSprite");

export const iconsReady = fetch(new URL("../icons.svg", import.meta.url))
  .then(res => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  })
  .then(text => {
    const start = text.indexOf(">", text.indexOf("<svg")) + 1;
    const end = text.lastIndexOf("</svg>");
    sprite?.insertAdjacentHTML("afterbegin", text.slice(start, end));
  })
  .catch(error => console.error("No se han podido cargar los iconos (icons.svg)", error));
