// Anillo de lectura: lo pintan igual la portada, la carátula del proyecto y Software.
import { etiquetaLectura } from "./progreso-lectura.ts";

/** Pinta «hechas/total» en el anillo que hay dentro de `caja`. */
export function actualizarAnillo(caja: Element, hechas: number, total: number): void {
  const etiqueta = etiquetaLectura(hechas, total);
  const anillo = caja.querySelector(".tb-anillo");
  anillo?.setAttribute("title", etiqueta);
  anillo?.querySelector("svg")?.setAttribute("aria-label", etiqueta);

  const progreso = caja.querySelector("[data-anillo-progreso]");
  const vuelta = Number(progreso?.getAttribute("stroke-dasharray")) || 0;
  progreso?.setAttribute("stroke-dashoffset", String(vuelta * (1 - (total > 0 ? Math.min(hechas, total) / total : 0))));

  const texto = caja.querySelector("[data-anillo-texto]");
  if (!texto) return;
  let resto = texto.querySelector("tspan");
  if (!resto) {
    resto = caja.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "tspan");
    for (const [k, v] of [["class", "tb-anillo-total"], ["fill", "var(--muted)"], ["font-size", "12"], ["font-weight", "600"]]) resto.setAttribute(k, v);
  }
  resto.textContent = `/${total}`;
  texto.replaceChildren(String(hechas), resto);
}
