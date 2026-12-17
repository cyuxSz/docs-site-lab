// Estado de la rama del código elegida en el navegador: localStorage seguro, URL con replaceState, bloques y aviso.
import { almacenSeguro, type Almacen } from "../lib/rutas.ts";
import { avisoRama, AVISO_RAMA_NO_DISPONIBLE, buscarConRama, buscarConRamaExplicita, claveRama, ramaElegida, ramaExplicitaNoDisponible, sinContextoRama, type OpcionRama } from "../lib/rama-elegida.ts";

type OpcionMin = Pick<OpcionRama, "id" | "etiqueta" | "principal">;

export interface EntornoRama {
  document?: Document;
  almacen?: Almacen;
  location?: Pick<Location, "pathname" | "search" | "hash">;
  history?: Pick<History, "replaceState">;
  CustomEvent?: typeof CustomEvent;
}

const alm = almacenSeguro(() => localStorage);

const cssEscape = (s: string): string =>
  typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(s)
    : s.replace(/([^\w-])/g, "\\$1");

function opcionesDeSelector(el: Element): OpcionMin[] {
  return [...el.querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((r) => ({
    id: r.value,
    etiqueta:
      r.dataset.etiqueta ??
      r.closest("label")?.querySelector(".rama-etiqueta > span:not([aria-hidden])")?.textContent?.trim() ??
      r.closest("label")?.textContent?.trim() ??
      r.value,
    principal: r.dataset.principal === "true" || r.defaultChecked,
  }));
}

function opcionesDeBloques(proyecto: string, doc: Document): OpcionMin[] {
  const esc = cssEscape(proyecto);
  return [...doc.querySelectorAll<HTMLElement>(`[data-rama-bloque][data-rama-proyecto="${esc}"]`)]
    .map((b) => ({
      id: b.dataset.ramaBloque ?? "",
      etiqueta: b.dataset.ramaBloque ?? "",
      principal: b.dataset.ramaPrincipal === "true",
    }))
    .filter((o) => o.id !== "");
}

function opcionesParaProyecto(proyecto: string, doc: Document): OpcionMin[] {
  const sel = doc.querySelector<HTMLElement>(`[data-rama-selector][data-proyecto="${cssEscape(proyecto)}"]`);
  return sel ? opcionesDeSelector(sel) : opcionesDeBloques(proyecto, doc);
}

function aplicarDom(proyecto: string, id: string, opciones: readonly OpcionMin[], env?: EntornoRama): void {
  const doc = env?.document ?? document;
  const loc = env?.location ?? location;
  const esc = cssEscape(proyecto);
  for (const bloque of doc.querySelectorAll<HTMLElement>("[data-rama-bloque]")) {
    if (bloque.dataset.ramaProyecto && bloque.dataset.ramaProyecto !== proyecto) continue;
    bloque.hidden = bloque.dataset.ramaBloque !== id;
  }

  for (const sel of doc.querySelectorAll<HTMLElement>(`[data-rama-selector][data-proyecto="${esc}"]`)) {
    for (const radio of sel.querySelectorAll<HTMLInputElement>('input[type="radio"]')) {
      radio.checked = radio.value === id;
    }
  }

  const retirada = ramaExplicitaNoDisponible(opciones, loc.search);
  const aviso = avisoRama(opciones, id);
  for (const el of doc.querySelectorAll<HTMLElement>("[data-rama-aviso]")) {
    if (el.dataset.proyecto && el.dataset.proyecto !== proyecto) continue;
    // La región role="status" queda siempre visible tras iniciar JS; vacía no ocupa sitio (:empty).
    el.hidden = false;
    if (retirada) {
      el.textContent = AVISO_RAMA_NO_DISPONIBLE;
      continue;
    }
    if (!aviso) {
      el.replaceChildren();
      continue;
    }
    const enlace = doc.createElement("a");
    enlace.href = `${loc.pathname}${buscarConRamaExplicita(loc.search, opciones, aviso.principal)}${loc.hash}`;
    enlace.textContent = aviso.enlace;
    enlace.addEventListener("click", (e) => {
      e.preventDefault();
      elegirRama(proyecto, aviso.principal, opciones, env);
      const radio = doc.querySelector<HTMLInputElement>(
        `[data-rama-selector][data-proyecto="${esc}"] input[value="${cssEscape(aviso.principal)}"]`,
      );
      radio?.focus();
      if (radio && doc.activeElement !== radio) {
        doc.querySelector<HTMLElement>("main[tabindex]")?.focus();
      }
    });
    el.replaceChildren(doc.createTextNode(`${aviso.texto} `), enlace);
  }
}

function actualizarUrl(
  loc: Pick<Location, "pathname" | "search" | "hash">,
  history: Pick<History, "replaceState">,
  query: string,
): void {
  const destino = `${loc.pathname}${query}${loc.hash}`;
  if (`${loc.pathname}${loc.search}${loc.hash}` !== destino) {
    history.replaceState(null, "", destino);
  }
}

/** Cambia la rama activa del proyecto, persiste en localStorage, reescribe ?rama= sin navegar y notifica al grafo. */
export function elegirRama(
  proyecto: string,
  id: string,
  opciones?: readonly OpcionMin[],
  env?: EntornoRama,
): void {
  const doc = env?.document ?? (typeof document !== "undefined" ? document : undefined);
  if (!doc) return;
  const loc = env?.location ?? location;
  const hist = env?.history ?? history;
  const almacen = env?.almacen ?? alm;
  const CE = env?.CustomEvent ?? doc.defaultView?.CustomEvent ?? CustomEvent;

  const opts = opciones?.length ? opciones : opcionesParaProyecto(proyecto, doc);
  if (!opts.length || !opts.some((o) => o.id === id)) return;
  const clave = claveRama(proyecto);
  almacen.set(clave, id);
  // El almacén seguro absorbe errores de cuota. Sin confirmar la escritura, la URL
  // debe ganar a cualquier preferencia antigua, incluso al elegir la principal.
  const buscar = almacen.get(clave) === id ? buscarConRama : buscarConRamaExplicita;
  const search = ramaExplicitaNoDisponible(opts, loc.search) ? sinContextoRama(loc.search) : loc.search;
  actualizarUrl(loc, hist, buscar(search, opts, id));
  aplicarDom(proyecto, id, opts, env);
  doc.dispatchEvent(new CE("rama-codigo", { detail: { proyecto, id } }));
}

export function iniciar(env?: EntornoRama): void {
  const doc = env?.document ?? (typeof document !== "undefined" ? document : undefined);
  if (!doc) return;
  const loc = env?.location ?? location;
  const hist = env?.history ?? history;
  const almacen = env?.almacen ?? alm;
  const iniciados = new Set<string>();
  const query = new URLSearchParams(loc.search);
  const vistaPaginas = query.get("vista") === "paginas";
  if (vistaPaginas && query.has("rama")) {
    // Un enlace de wiki no identifica una rama ROS. Rechaza el pin antiguo
    // antes de resolver los bloques para que el HTML y React coincidan.
    query.delete("rama");
    actualizarUrl(loc, hist, "?" + query.toString());
  }
  const pintarInicial = (proyecto: string, opts: readonly OpcionMin[]) => {
    const retirada = ramaExplicitaNoDisponible(opts, loc.search);
    const id = ramaElegida(opts, loc.search, retirada ? null : almacen.get(claveRama(proyecto)));
    if (!id) return;
    // Un enlace explícito a la principal también debe ganar al hidratar React.
    if (!vistaPaginas && !retirada && new URLSearchParams(loc.search).get("rama") !== id) actualizarUrl(loc, hist, buscarConRama(loc.search, opts, id));
    aplicarDom(proyecto, id, opts, env);
  };

  for (const el of doc.querySelectorAll<HTMLElement>("[data-rama-aviso]")) {
    el.hidden = false;
  }

  for (const sel of doc.querySelectorAll<HTMLElement>("[data-rama-selector][data-proyecto]")) {
    const proyecto = sel.dataset.proyecto;
    if (!proyecto) continue;
    iniciados.add(proyecto);
    sel.hidden = false;
    const opts = opcionesDeSelector(sel);
    pintarInicial(proyecto, opts);
    // La principal ya marcada provisionalmente no dispara change al confirmarla.
    sel.addEventListener("click", (e) => {
      const t = e.target as HTMLInputElement | null;
      if (t?.type === "radio" && t.checked && opts.some((o) => o.principal && o.id === t.value) && ramaExplicitaNoDisponible(opts, loc.search)) {
        elegirRama(proyecto, t.value, opts, env);
      }
    });
    sel.addEventListener("change", (e) => {
      const t = e.target as HTMLInputElement | null;
      if (t?.type === "radio" && t.checked) elegirRama(proyecto, t.value, opts, env);
    });
  }

  const proyectosBloques = new Set<string>();
  for (const b of doc.querySelectorAll<HTMLElement>("[data-rama-bloque][data-rama-proyecto]")) {
    const p = b.dataset.ramaProyecto;
    if (p && !iniciados.has(p)) proyectosBloques.add(p);
  }
  for (const proyecto of proyectosBloques) {
    pintarInicial(proyecto, opcionesDeBloques(proyecto, doc));
  }

  doc.addEventListener("rama-codigo", (e) => {
    const detail = (e as CustomEvent<{ proyecto?: string; id?: string }>).detail;
    if (!detail?.proyecto || !detail?.id) return;
    aplicarDom(detail.proyecto, detail.id, opcionesParaProyecto(detail.proyecto, doc), env);
  });
}

if (typeof document !== "undefined") iniciar();
