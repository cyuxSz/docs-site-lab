// Diálogo «Enlazar otra página»: carga los títulos una vez, busca en memoria y se maneja con flechas e Intro o tocando.
// Los títulos entran con textContent.
import { buscarDestinos, destinosDisciplina, destinosSoftware, MAX_RESULTADOS, type Destino } from "../lib/enlazar-pagina";
import type { PaginaIndice } from "../lib/hardware-editor";

export interface OpcionesEnlazar {
  proyecto: string;
  disciplina: string;
  etiqueta: string;
  senal: AbortSignal;
  indice: () => PaginaIndice[]; // el de esta disciplina, ya cargado
}

export function conectarEnlazar({ proyecto, disciplina, etiqueta, senal, indice }: OpcionesEnlazar): () => Promise<Destino | null> {
  const dlg = document.querySelector<HTMLDialogElement>("#hw-enlazar");
  if (!dlg) return async () => null;
  const campo = dlg.querySelector<HTMLInputElement>("#hw-enlazar-buscar")!;
  const estado = dlg.querySelector<HTMLElement>("[data-hw-enlazar-estado]")!;
  const ul = dlg.querySelector<HTMLElement>("#hw-enlazar-lista")!;
  const escuchar = (el: EventTarget, tipo: string, fn: (e: any) => void) => el.addEventListener(tipo, fn, { signal: senal });

  let otras: Destino[] | null = null; // software y las demás disciplinas
  let incompleta = false;
  let cargando: Promise<void> | null = null;
  let hallados: Destino[] = [];
  let activo = 0;
  let resolver: ((d: Destino | null) => void) | null = null;

  async function pedir(url: string): Promise<any> {
    const r = await fetch(url, { method: "GET", credentials: "same-origin", signal: senal });
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  async function cargar() {
    let areas: { id: string; etiqueta: string }[] = [];
    try {
      areas = JSON.parse(dlg.dataset.disciplinas ?? "[]");
    } catch {
      // Sin la lista de disciplinas quedan las páginas de esta.
    }
    const partes = await Promise.allSettled([
      ...(dlg.dataset.software ? [pedir(`/${proyecto}/paginas.json`).then(destinosSoftware)] : []),
      ...areas
        .filter((a) => a.id !== disciplina)
        .map((a) => pedir(`/api/hardware/?${new URLSearchParams({ proyecto, disciplina: a.id })}`).then((j) => destinosDisciplina(proyecto, a.id, a.etiqueta, j.paginas))),
    ]);
    otras = partes.flatMap((p) => (p.status === "fulfilled" ? p.value : []));
    incompleta = partes.some((p) => p.status === "rejected");
  }

  function marcarActivo() {
    [...ul.children].forEach((li, i) => li.setAttribute("aria-selected", String(i === activo)));
    const li = ul.children[activo];
    if (li) {
      campo.setAttribute("aria-activedescendant", li.id);
      li.scrollIntoView?.({ block: "nearest" });
    } else campo.removeAttribute("aria-activedescendant");
  }
  function pintar() {
    const elegido = hallados[activo]?.href;
    hallados = buscarDestinos([...destinosDisciplina(proyecto, disciplina, etiqueta, indice()), ...(otras ?? [])], campo.value);
    // Al llegar las demás páginas no se mueve lo que ya estaba marcado; al escribir se empieza por la primera.
    activo = Math.max(0, hallados.findIndex((d) => d.href === elegido));
    ul.replaceChildren(
      ...hallados.map((d, i) => {
        const li = document.createElement("li");
        li.id = `hw-enlazar-${i}`;
        li.setAttribute("role", "option");
        const titulo = document.createElement("span");
        titulo.textContent = d.titulo;
        const area = document.createElement("span");
        area.className = "hw-ayuda";
        area.textContent = d.area;
        li.append(titulo, area);
        return li;
      }),
    );
    marcarActivo();
    const texto = [
      !otras ? "Cargando las demás páginas…" : !hallados.length ? "Ninguna página con ese título." : hallados.length === MAX_RESULTADOS ? "Escribe más para afinar." : "",
      incompleta ? "No se pudieron cargar todas las páginas: puede faltar alguna." : "",
    ].filter(Boolean).join(" ");
    if (estado.textContent !== texto) estado.textContent = texto;
  }
  function terminar(d: Destino | null) {
    const fin = resolver;
    resolver = null;
    if (dlg.open) dlg.close();
    fin?.(d);
  }

  escuchar(campo, "input", () => {
    hallados = [];
    pintar();
  });
  escuchar(campo, "keydown", (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (hallados.length) activo = (activo + (e.key === "ArrowDown" ? 1 : -1) + hallados.length) % hallados.length;
      marcarActivo();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (hallados[activo]) terminar(hallados[activo]);
    }
  });
  escuchar(ul, "click", (e: Event) => {
    const li = (e.target as Element).closest("[role=option]");
    const d = li && hallados[[...ul.children].indexOf(li)];
    if (d) terminar(d);
  });
  escuchar(dlg.querySelector("[data-hw-enlazar-cerrar]")!, "click", () => terminar(null));
  // El evento llega después de cerrar: si ya se volvió a abrir, no es de esta vez.
  escuchar(dlg, "close", () => (dlg.open ? undefined : terminar(null)));
  senal.addEventListener("abort", () => terminar(null), { once: true });

  return () =>
    new Promise((listo) => {
      resolver?.(null);
      resolver = listo;
      campo.value = "";
      hallados = [];
      // Lo que no cargó la vez anterior (sin conexión) se vuelve a pedir.
      if (!otras || incompleta) {
        cargando ??= cargar().finally(() => {
          cargando = null;
          if (dlg.open) pintar();
        });
      }
      if (!dlg.open) dlg.showModal();
      pintar();
      campo.focus();
    });
}
