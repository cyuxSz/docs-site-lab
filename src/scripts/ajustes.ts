// Panel de Ajustes (filtro visual) y devolución de foco al cerrar los popovers (#ajustes y #proy-menu).
import { conectarFiltro, conectarOpcionesPrueba } from "../lib/riel.ts";

conectarFiltro(document, () => localStorage);
conectarOpcionesPrueba(document, () => localStorage);

const invocadores = new Map<string, HTMLElement>();

const esVisible = (el: HTMLElement) => el.isConnected && el.getClientRects().length > 0;

document.addEventListener("click", (e) => {
  const btn = (e.target as Element | null)?.closest?.("[popovertarget]");
  if (!(btn instanceof HTMLElement)) return;
  const id = btn.getAttribute("popovertarget");
  if (!id) return;
  const pop = document.getElementById(id);
  if (pop && !pop.matches(":popover-open")) invocadores.set(id, btn);
});

for (const id of ["ajustes", "proy-menu"]) {
  const pop = document.getElementById(id);
  if (!pop) continue;

  pop.addEventListener("beforetoggle", (e) => {
    const ev = e as ToggleEvent & { source?: Element | null };
    if (ev.newState !== "open") return;
    const src = ev.source ?? document.activeElement;
    if (src instanceof HTMLElement && src.getAttribute("popovertarget") === id) {
      invocadores.set(id, src);
    }
  });

  pop.addEventListener("toggle", (e) => {
    if ((e as ToggleEvent).newState !== "closed") return;
    const activo = document.activeElement;
    const focoPerdido = !activo || activo === document.body || activo === document.documentElement || pop.contains(activo);
    if (!focoPerdido) return;
    const guardado = invocadores.get(id);
    const respaldo = [...document.querySelectorAll<HTMLElement>(`[popovertarget="${id}"]`)].find(esVisible);
    const destino = guardado && esVisible(guardado) ? guardado : respaldo;
    destino?.focus();
  });
}
