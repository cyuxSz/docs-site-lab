// Índice lateral del editor de hardware: pinta las páginas del área y permite ordenarlas con flechas o arrastrando.
import { conTitulosRecientes, moverEnOrden, paginaActual, urlPagina, type PaginaIndice } from "../lib/hardware-editor";
import type { PaginaHw, Respuesta } from "./hardware-editor";

interface OpcionesIndice {
  proyecto: string;
  disciplina: string;
  senal: AbortSignal;
  // Estado vivo del editor: se consulta en cada acción porque cambia.
  ed: { readonly indice: PaginaIndice[]; readonly editable: boolean; readonly pagina: PaginaHw | null };
  zonaDescargar: HTMLElement | null;
  api: (metodo: string, opciones?: { query?: Record<string, string>; cuerpo?: Record<string, unknown> }) => Promise<Respuesta>;
  msg: (r: Respuesta) => string;
  puedeEscribir: () => boolean;
  esTablero: () => boolean;
  alReordenar: (paginas: PaginaIndice[]) => void;
  mostrarEstado: (texto: string) => void;
}

export function conectarIndice({ proyecto, disciplina, senal, ed, zonaDescargar, api, msg, puedeEscribir, esTablero, alReordenar, mostrarEstado }: OpcionesIndice) {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const escuchar = (el: EventTarget, tipo: string, fn: (e: any) => unknown) => el.addEventListener(tipo, fn, { signal: senal });
  const listaIndice = $("[data-hw-indice]");
  const btnOrganizar = $<HTMLButtonElement>("[data-hw-organizar]");
  const btnPanelOrganizar = $<HTMLButtonElement>("[data-hw-panel-organizar]");
  const ayudaOrganizar = $("[data-hw-organizar-ayuda]");
  const estadoOrganizar = $("[data-hw-organizar-estado]");
  const errorOrganizar = $("[data-hw-organizar-error]");

  let organizando = false;
  let guardandoOrden = false;
  let origenArrastre: HTMLLIElement | null = null;
  let destinoArrastre: HTMLLIElement | null = null;
  const puedeOrganizar = () => puedeEscribir() && ed.indice.length > 1;
  const puedeMover = () => organizando && puedeOrganizar() && !guardandoOrden;

  function limpiarDestino() {
    destinoArrastre?.removeAttribute("data-hw-soltar");
    destinoArrastre = null;
  }
  function limpiarArrastre() {
    limpiarDestino();
    origenArrastre?.removeAttribute("data-hw-arrastrando");
    origenArrastre = null;
  }
  function cerrarOrganizar() {
    organizando = false;
    estadoOrganizar.textContent = "";
    errorOrganizar.textContent = "";
  }

  function pintarIndice(foco?: { slug: string; dir: -1 | 1 }) {
    const activo = document.activeElement;
    const filaActiva = activo?.closest<HTMLLIElement>("[data-hw-indice-slug]");
    // Si se tabuló sin salir de la lista durante la petición, restaura el control actual, no el anterior.
    const focoConservado = filaActiva?.parentElement === listaIndice ? {
      slug: filaActiva.dataset.hwIndiceSlug,
      dir: activo?.classList.contains("hw-mover-btn") ? (activo.getAttribute("data-dir") === "-1" ? -1 as const : 1 as const) : null,
    } : null;
    limpiarArrastre();
    if (!puedeOrganizar()) cerrarOrganizar();
    if (zonaDescargar) zonaDescargar.hidden = !ed.indice.length;
    const sinOrden = !ed.editable || ed.indice.length < 2;
    // En el tablero ya está entre las acciones: el del índice sale al empezar, junto a la lista, para terminar ahí.
    btnOrganizar.hidden = sinOrden || (esTablero() && !organizando);
    listaIndice.toggleAttribute("data-hw-organizando", organizando);
    btnOrganizar.setAttribute("aria-pressed", String(organizando));
    if (btnPanelOrganizar) {
      btnPanelOrganizar.hidden = sinOrden || organizando;
    }
    ayudaOrganizar.hidden = !organizando;
    const actual = esTablero() ? null : ed.pagina?.slug ?? paginaActual(location.search, ed.indice);
    const items = ed.indice.map((p, i) => {
      const li = document.createElement("li");
      li.className = "hw-item";
      li.dataset.hwIndiceSlug = p.slug;
      const a = document.createElement("a");
      a.href = urlPagina(proyecto, disciplina, p.slug);
      a.textContent = p.titulo;
      if (p.slug === actual) a.setAttribute("aria-current", "page");
      li.append(a);
      if (organizando) {
        a.draggable = false;
        const asa = document.createElement("span");
        asa.className = "hw-arrastrar";
        asa.draggable = !guardandoOrden;
        asa.setAttribute("aria-hidden", "true");
        asa.title = "Arrastra para mover esta página";
        asa.textContent = "⠿";
        const grupo = document.createElement("span");
        grupo.className = "hw-mover";
        for (const dir of [-1, 1] as const) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "hw-mover-btn";
          b.dataset.slug = p.slug;
          b.dataset.dir = String(dir);
          b.textContent = dir < 0 ? "↑" : "↓";
          b.setAttribute("aria-label", `${dir < 0 ? "Subir" : "Bajar"} ${p.titulo}`);
          b.title = dir < 0 ? "Subir" : "Bajar";
          if (guardandoOrden || i + dir < 0 || i + dir >= ed.indice.length) b.setAttribute("aria-disabled", "true");
          grupo.append(b);
        }
        li.prepend(asa);
        li.append(grupo);
      }
      return li;
    });
    listaIndice.replaceChildren(...items);
    if (foco && organizando) {
      enfocarMovimiento(items[ed.indice.findIndex((p) => p.slug === foco.slug)], foco.dir);
    } else if (focoConservado) {
      const fila = items[ed.indice.findIndex((p) => p.slug === focoConservado.slug)];
      if (organizando && focoConservado.dir !== null) enfocarMovimiento(fila, focoConservado.dir);
      else fila?.querySelector<HTMLAnchorElement>("a")?.focus();
    }
  }

  function enfocarMovimiento(fila: HTMLLIElement | undefined, dir: -1 | 1) {
    const flechas = [...(fila?.querySelectorAll<HTMLButtonElement>(".hw-mover-btn:not([aria-disabled])") ?? [])];
    (flechas.find((b) => b.dataset.dir === String(dir)) ?? flechas[0] ?? btnOrganizar).focus();
  }

  escuchar(btnOrganizar, "click", () => {
    if (!puedeOrganizar() || guardandoOrden) return;
    if (organizando) cerrarOrganizar();
    else organizando = true;
    pintarIndice();
    // Al terminar en el tablero, este botón se esconde: el foco sigue en la lista.
    if (btnOrganizar.hidden) listaIndice.querySelector<HTMLAnchorElement>("a")?.focus();
  });

  async function guardarOrden(orden: string[], slug: string, dir: -1 | 1) {
    if (!puedeMover() || orden.every((s, i) => s === ed.indice[i]?.slug)) return;
    const focoInicial = document.activeElement;
    guardandoOrden = true;
    listaIndice.setAttribute("aria-busy", "true");
    btnOrganizar.setAttribute("aria-disabled", "true");
    listaIndice.querySelectorAll(".hw-mover-btn").forEach((b) => b.setAttribute("aria-disabled", "true"));
    estadoOrganizar.textContent = "Guardando el orden…";
    errorOrganizar.textContent = "";
    mostrarEstado("");
    const antes = ed.indice;
    const r = await api("POST", { cuerpo: { accion: "reordenar", orden } });
    if (senal.aborted) return;
    let confirmadas: PaginaIndice[] | undefined = r.json?.paginas;
    // Si aquí se guardó un título mientras tanto, esa respuesta puede ser anterior o posterior: se vuelve a preguntar.
    if (r.status === 200 && ed.indice.some((p) => antes.find((a) => a.slug === p.slug)?.titulo !== p.titulo)) {
      const alPedir = ed.indice; // también puede guardarse otro durante esta petición
      const g = await api("GET");
      if (senal.aborted) return;
      confirmadas = g.status === 200 && Array.isArray(g.json?.paginas)
        ? conTitulosRecientes(g.json.paginas, alPedir, ed.indice)
        : Array.isArray(confirmadas) ? conTitulosRecientes(conTitulosRecientes(confirmadas, antes, alPedir), alPedir, ed.indice) : undefined;
    }
    guardandoOrden = false;
    listaIndice.removeAttribute("aria-busy");
    btnOrganizar.removeAttribute("aria-disabled");
    const mismoIndice = ed.indice.length === orden.length && ed.indice.every(({ slug }) => orden.includes(slug));
    const confirmacionValida = mismoIndice && Array.isArray(confirmadas) && confirmadas.length === orden.length
      && confirmadas.every((p, i) => p?.slug === orden[i] && typeof p?.titulo === "string");
    if (r.status === 200 && confirmacionValida) {
      alReordenar(confirmadas);
      const posicion = orden.indexOf(slug);
      if (organizando) estadoOrganizar.textContent = `${ed.indice[posicion].titulo}: posición ${posicion + 1} de ${ed.indice.length}. Orden guardado.`;
    } else if (organizando) {
      estadoOrganizar.textContent = "";
      errorOrganizar.textContent = `No se pudo guardar el orden. ${r.status === 200 ? "Recarga para comprobar el orden de las páginas." : msg(r)}`;
    }
    pintarIndice(document.activeElement === focoInicial && listaIndice.contains(focoInicial) ? { slug, dir } : undefined);
  }

  escuchar(listaIndice, "click", (e: MouseEvent) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("button.hw-mover-btn");
    if (!b || !puedeMover() || b.getAttribute("aria-disabled") === "true") return;
    const slug = b.dataset.slug!;
    const dir = b.dataset.dir === "-1" ? -1 : 1;
    b.focus();
    void guardarOrden(moverEnOrden(ed.indice.map((p) => p.slug), slug, dir), slug, dir);
  });

  escuchar(listaIndice, "dragstart", (e: DragEvent) => {
    const asa = (e.target as Element).closest(".hw-arrastrar");
    const fila = asa?.closest<HTMLLIElement>("[data-hw-indice-slug]");
    if (!fila || !e.dataTransfer || !puedeMover()) {
      if (asa) e.preventDefault();
      return;
    }
    origenArrastre = fila;
    fila.setAttribute("data-hw-arrastrando", "");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("application/x-vanttec-pagina", fila.dataset.hwIndiceSlug!);
  });

  function lugarDeArrastre(e: DragEvent) {
    const fila = (e.target as Element).closest<HTMLLIElement>("[data-hw-indice-slug]");
    if (!fila || !listaIndice.contains(fila)) return null;
    const caja = fila.getBoundingClientRect();
    return { fila, despues: e.clientY >= caja.top + caja.height / 2 };
  }

  escuchar(listaIndice, "dragover", (e: DragEvent) => {
    if (!origenArrastre || !puedeMover()) return;
    const destino = lugarDeArrastre(e);
    limpiarDestino();
    if (!destino) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    if (destino.fila === origenArrastre) return;
    destinoArrastre = destino.fila;
    destinoArrastre.setAttribute("data-hw-soltar", destino.despues ? "despues" : "antes");
  });
  escuchar(listaIndice, "dragleave", (e: DragEvent) => {
    if (!(e.relatedTarget instanceof Node) || !listaIndice.contains(e.relatedTarget)) limpiarDestino();
  });
  escuchar(listaIndice, "dragend", limpiarArrastre);
  escuchar(listaIndice, "drop", (e: DragEvent) => {
    if (!origenArrastre || !puedeMover()) return;
    const origen = origenArrastre;
    const destino = lugarDeArrastre(e);
    limpiarArrastre();
    if (!destino) return;
    e.preventDefault();
    if (destino.fila === origen) return;
    const slug = origen.dataset.hwIndiceSlug!;
    const orden = ed.indice.map((p) => p.slug);
    const anterior = orden.indexOf(slug);
    if (anterior < 0) return;
    orden.splice(anterior, 1);
    const relativo = orden.indexOf(destino.fila.dataset.hwIndiceSlug!);
    if (relativo < 0) return;
    const nuevo = relativo + Number(destino.despues);
    if (anterior === nuevo) return;
    orden.splice(nuevo, 0, slug);
    const dir = nuevo > anterior ? 1 : -1;
    enfocarMovimiento(origen, dir);
    void guardarOrden(orden, slug, dir);
  });

  if (btnPanelOrganizar) escuchar(btnPanelOrganizar, "click", () => {
    if (!puedeOrganizar() || guardandoOrden) return;
    btnOrganizar.click();
    if (!organizando) return;
    // Abre el índice con el mismo mecanismo de cajón/plegado y lleva el foco al control de orden.
    if (!btnOrganizar.getClientRects().length || getComputedStyle(btnOrganizar).visibility === "hidden") {
      document.dispatchEvent(new CustomEvent("wiki:barras", { detail: "izquierda" }));
    }
    btnOrganizar.focus();
  });

  return { pintarIndice, estaOrganizando: () => organizando };
}
