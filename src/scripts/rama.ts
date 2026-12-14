// Estado de la rama del código elegida en el navegador: localStorage seguro, URL con replaceState, bloques y aviso.
import { almacenSeguro } from "../lib/rutas.ts";
import { avisoRama, buscarConRama, claveRama, ramaElegida, type OpcionRama } from "../lib/rama-elegida.ts";

type OpcionMin = Pick<OpcionRama, "id" | "etiqueta" | "principal">;

const alm = almacenSeguro(() => localStorage);

function opcionesDeSelector(el: Element): OpcionMin[] {
  return [...el.querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((r) => ({
    id: r.value,
    etiqueta: r.dataset.etiqueta ?? r.closest("label")?.textContent?.trim() ?? r.value,
    principal: r.dataset.principal === "true" || r.defaultChecked,
  }));
}

function opcionesDeBloques(proyecto: string): OpcionMin[] {
  const esc = CSS.escape(proyecto);
  return [...document.querySelectorAll<HTMLElement>(`[data-rama-bloque][data-rama-proyecto="${esc}"]`)]
    .map((b) => ({
      id: b.dataset.ramaBloque ?? "",
      etiqueta: b.dataset.ramaBloque ?? "",
      principal: b.dataset.ramaPrincipal === "true",
    }))
    .filter((o) => o.id !== "");
}

function opcionesParaProyecto(proyecto: string): OpcionMin[] {
  const sel = document.querySelector<HTMLElement>(`[data-rama-selector][data-proyecto="${CSS.escape(proyecto)}"]`);
  return sel ? opcionesDeSelector(sel) : opcionesDeBloques(proyecto);
}

function aplicarDom(proyecto: string, id: string, opciones: readonly OpcionMin[]): void {
  const esc = CSS.escape(proyecto);
  for (const bloque of document.querySelectorAll<HTMLElement>("[data-rama-bloque]")) {
    if (bloque.dataset.ramaProyecto && bloque.dataset.ramaProyecto !== proyecto) continue;
    bloque.hidden = bloque.dataset.ramaBloque !== id;
  }

  for (const sel of document.querySelectorAll<HTMLElement>(`[data-rama-selector][data-proyecto="${esc}"]`)) {
    for (const radio of sel.querySelectorAll<HTMLInputElement>('input[type="radio"]')) {
      radio.checked = radio.value === id;
    }
  }

  const aviso = avisoRama(opciones, id);
  for (const el of document.querySelectorAll<HTMLElement>("[data-rama-aviso]")) {
    if (el.dataset.proyecto && el.dataset.proyecto !== proyecto) continue;
    if (!aviso) {
      el.replaceChildren();
      el.hidden = true;
      continue;
    }
    const enlace = document.createElement("a");
    enlace.href = `${location.pathname}${buscarConRama(location.search, opciones, aviso.principal)}`;
    enlace.textContent = aviso.enlace;
    enlace.addEventListener("click", (e) => {
      e.preventDefault();
      elegirRama(proyecto, aviso.principal, opciones);
      document
        .querySelector<HTMLInputElement>(`[data-rama-selector][data-proyecto="${esc}"] input[value="${CSS.escape(aviso.principal)}"]`)
        ?.focus();
    });
    el.replaceChildren(document.createTextNode(`${aviso.texto} `), enlace);
    el.hidden = false;
  }
}

function actualizarUrl(opciones: readonly OpcionMin[], id: string): void {
  const query = buscarConRama(location.search, opciones, id);
  const destino = `${location.pathname}${query}${location.hash}`;
  if (`${location.pathname}${location.search}${location.hash}` !== destino) {
    history.replaceState(null, "", destino);
  }
}

/** Cambia la rama activa del proyecto, persiste en localStorage, reescribe ?rama= sin navegar y notifica al grafo. */
export function elegirRama(proyecto: string, id: string, opciones?: readonly OpcionMin[]): void {
  if (typeof document === "undefined") return;
  const opts = opciones?.length ? opciones : opcionesParaProyecto(proyecto);
  if (opts.length && !opts.some((o) => o.id === id)) return;
  alm.set(claveRama(proyecto), id);
  if (opts.length) actualizarUrl(opts, id);
  aplicarDom(proyecto, id, opts);
  document.dispatchEvent(new CustomEvent("rama-codigo", { detail: { proyecto, id } }));
}

function iniciar(): void {
  const iniciados = new Set<string>();

  for (const sel of document.querySelectorAll<HTMLElement>("[data-rama-selector][data-proyecto]")) {
    const proyecto = sel.dataset.proyecto;
    if (!proyecto) continue;
    iniciados.add(proyecto);
    sel.hidden = false;
    const opts = opcionesDeSelector(sel);
    const id = ramaElegida(opts, location.search, alm.get(claveRama(proyecto)));
    if (id) {
      actualizarUrl(opts, id);
      aplicarDom(proyecto, id, opts);
    }
    sel.addEventListener("change", (e) => {
      const t = e.target as HTMLInputElement | null;
      if (t?.type === "radio" && t.checked) elegirRama(proyecto, t.value, opts);
    });
  }

  const proyectosBloques = new Set<string>();
  for (const b of document.querySelectorAll<HTMLElement>("[data-rama-bloque][data-rama-proyecto]")) {
    const p = b.dataset.ramaProyecto;
    if (p && !iniciados.has(p)) proyectosBloques.add(p);
  }
  for (const proyecto of proyectosBloques) {
    const opts = opcionesDeBloques(proyecto);
    const id = ramaElegida(opts, location.search, alm.get(claveRama(proyecto)));
    if (id) {
      actualizarUrl(opts, id);
      aplicarDom(proyecto, id, opts);
    }
  }

  document.addEventListener("rama-codigo", (e) => {
    const detail = (e as CustomEvent<{ proyecto?: string; id?: string }>).detail;
    if (!detail?.proyecto || !detail?.id) return;
    aplicarDom(detail.proyecto, detail.id, opcionesParaProyecto(detail.proyecto));
  });
}

if (typeof document !== "undefined") iniciar();
