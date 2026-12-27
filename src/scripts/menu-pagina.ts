// Menú "⋯" de la página de la wiki y colocación de la línea de metadatos bajo el título. La lógica está en src/lib/menu-pagina.ts.
import { menuPagina } from "../lib/menu-pagina.ts";

// La nueva cabecera de la wiki ya ordena el título, la introducción y los datos en el servidor.
const linea = document.querySelector<HTMLElement>("[data-pagina-meta]");
if (linea && !linea.closest(".wiki-titular")) {
  const ancla = document.querySelector<HTMLElement>(".prose .titulo-pagina") ?? document.querySelector<HTMLElement>(".prose h1");
  if (ancla) ancla.after(linea);
}

const btn = document.querySelector<HTMLButtonElement>("[data-pagina-menu-btn]");
const panel = document.getElementById("pagina-menu");
if (btn && panel) {
  let abierto = false;
  const aplicar = (a: boolean) => {
    abierto = a;
    btn.setAttribute("aria-expanded", String(a));
    panel.hidden = !a;
  };
  const evento = (ev: string) => {
    const r = menuPagina(abierto, ev);
    if (!r) return false;
    aplicar(r.abierto);
    if (r.foco === "primero") panel.querySelector<HTMLElement>("a[href], button:not([hidden])")?.focus();
    else if (r.foco === "boton") btn.focus();
    return true;
  };

  // Un diálogo abierto desde el menú (borrar la página) se atiende solo, y al cerrarse el foco vuelve al menú.
  const enDialogo = () => document.querySelector("dialog[open]") !== null;
  btn.addEventListener("click", () => evento("alternar"));
  document.addEventListener("click", (e) => {
    const t = e.target as Element;
    // El clic que cierra el diálogo llega aquí con él ya cerrado.
    if (!t.closest("dialog") && !btn.contains(t) && !panel.contains(t)) evento("fuera");
  });
  // En captura y con stopPropagation: el Escape que cierra el menú no llega al de las barras (no sale del modo lectura).
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || e.repeat || enDialogo()) return;
      if (evento("escape")) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
  // El foco que sale del botón y del panel (Tab) cierra el menú sin mover el foco.
  document.addEventListener("focusin", (e) => {
    const t = e.target as Node;
    if (abierto && !enDialogo() && !btn.contains(t) && !panel.contains(t)) evento("salir");
  });
}
