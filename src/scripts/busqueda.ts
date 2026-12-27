// Buscador (Ctrl/Cmd+K y "/"): Pagefind UI con carga diferida, búsquedas recientes y ?q= en los resultados. Electrónica y
// Mecánica viven en D1: las busca la API, que solo devuelve lo que esta persona puede leer.
// El texto de localStorage se pinta solo con textContent; nunca con HTML.
import { agregarReciente, borrarRecientes, PARAM_RESALTADO, recientes } from "../lib/lectura.ts";
import { almacenPersonal, EVENTO_CUENTA_INVALIDADA } from "../lib/cuenta-lectura.ts";
import { almacenSeguro } from "../lib/rutas.ts";
import { fijarRamaResultado } from "../lib/pagefind-grafo.ts";
import { enComponente, escribiendoEn } from "../lib/atajos";
import { buscarCodigos, leerIndice, leerTitulos, pareceCodigo, unirCoincidencias, type Coincidencias } from "../lib/busqueda-codigos.ts";
import { plegar, titulosParecidos } from "../lib/parecidos.ts";
import { contarWiki, estadoDescarga, filasCodigoHardware, filasHardware, filasParecidas, MIN_LETRAS, textoEstado, textoTotal } from "../lib/busqueda-hardware.ts";

// Búsquedas recientes de esta cuenta. Si el buscador ya estaba abierto al saberse cuál es, se pintan entonces.
const { alm, cambiar } = almacenPersonal(document, almacenSeguro(() => localStorage), () => {
  if (!dialog.open) return;
  pintarRecientes();
  actualizarPanel();
});
const dialog = document.getElementById("search") as HTMLDialogElement;
const extra = dialog.querySelector<HTMLElement>("[data-search-extra]");
const lista = dialog.querySelector<HTMLElement>("[data-recientes]");
const borrar = dialog.querySelector<HTMLButtonElement>("[data-borrar-recientes]");
const bloqueRecientes = lista?.closest<HTMLElement>("[data-bloque-recientes]") ?? null;
const bloqueSugerencias = dialog.querySelector<HTMLElement>("[data-bloque-sugerencias]");

interface PagefindUIInstancia {
  triggerSearch(t: string): void;
}
let ui: PagefindUIInstancia | null = null;
let loaded = false;
let fallo = false; // Pagefind no cargó en un intento anterior

// Recibe las teclas desde que se abre el diálogo hasta que Pagefind termina de cargar.
const provisional = dialog.querySelector<HTMLInputElement>("[data-busqueda-provisional]");
let componiendo = false; // acento o texto a medio componer
provisional?.addEventListener("compositionstart", () => (componiendo = true));
provisional?.addEventListener("compositionend", () => (componiendo = false));

const campo = () => dialog.querySelector<HTMLInputElement>("input.pagefind-ui__search-input") ?? (provisional?.isConnected ? provisional : null);

// Pasa lo escrito al campo de Pagefind en el mismo turno en que aparece: no hay hueco donde se pierda una tecla.
function relevarProvisional() {
  const nuevo = campo();
  if (!provisional || !nuevo || nuevo === provisional) return;
  const { value, selectionStart, selectionEnd } = provisional;
  provisional.remove();
  // Las coincidencias exactas van justo debajo del campo, antes de los filtros y resultados de Pagefind.
  const cajon = dialog.querySelector(".pagefind-ui__drawer");
  if (total) cajon?.before(total);
  if (cajaCod) cajon?.before(cajaCod);
  if (value) {
    nuevo.value = value;
    ui?.triggerSearch(value);
  }
  // Pagefind solo le pone `title`: conserva el nombre que tenía el campo.
  nuevo.setAttribute("aria-label", provisional.getAttribute("aria-label") ?? "Buscar");
  nuevo.focus();
  nuevo.setSelectionRange(selectionStart, selectionEnd);
}

// --- Electrónica y Mecánica (D1) ---
const cajaHw = dialog.querySelector<HTMLElement>("[data-busqueda-hw]");
const estadoHw = dialog.querySelector<HTMLElement>("[data-busqueda-hw-estado]");
const listaHw = dialog.querySelector<HTMLElement>("[data-busqueda-hw-lista]");
const tituloHw = dialog.querySelector<HTMLElement>("#busqueda-hw-titulo");
let esperaHw = 0;
let peticionHw: AbortController | null = null;
let ultimaHw = "";
let sugerido = 0; // el turno que ya pidió sugerencias de la wiki
let filasWiki: HTMLElement[] = []; // las que puso
const conFiltro = () => cajaPagefind.querySelector(".pagefind-ui__filter-checkbox:checked") !== null;
let turnoHw = 0; // sube con cada búsqueda y al cerrar: lo que llega tarde no entra en otra, aunque el texto sea el mismo
// «aviso» es un texto que hay que leer aunque la wiki tenga resultados: no se pudo buscar o no se revisó todo.
let hw: { estado: "" | "buscando" | "vacio" | "parecidas" | "hay" | "aviso"; filas: number; hayMas: boolean; parcial?: boolean } = { estado: "", filas: 0, hayMas: false };
const total = dialog.querySelector<HTMLElement>("[data-busqueda-total]");

// Las dos búsquedas llegan por separado y se leen como una: «sin resultados» solo sale cuando ninguna encontró nada, y los
// filtros, que son de la wiki, solo cuando hay algo que filtrar.
function combinar() {
  const wiki = contarWiki(cajaPagefind);
  const conCodigos = cajaCod?.hidden === false;
  if (filasWiki.length && conFiltro()) {
    // Las sugeridas no obedecen a los filtros: se retiran, y vuelven al quitarlos.
    for (const fila of filasWiki) fila.remove();
    filasWiki = [];
    sugerido = 0;
    if (!listaHw?.childElementCount) hw = { ...hw, estado: "vacio" };
  }
  if (cajaHw) cajaHw.hidden = !hw.estado || (ui !== null && (hw.estado === "vacio" || (hw.estado === "parecidas" && conCodigos && !hw.parcial)));
  if (tituloHw) tituloHw.textContent = hw.estado === "parecidas" ? "Quizá buscabas" : "Electrónica y Mecánica";
  if (estadoHw && hw.estado === "parecidas") {
    const parecidos = `${wiki === 0 ? "No hay resultados con esas palabras. Estos títulos se parecen:" : "Títulos parecidos a lo que escribiste:"}${hw.parcial ? " (no se pudo revisar todo)" : ""}`;
    if (estadoHw.textContent !== parecidos) estadoHw.textContent = parecidos;
  }
  const texto = textoTotal(wiki, hw.filas, hw.hayMas);
  if (total && total.textContent !== texto) total.textContent = texto;
  const algoFuera = conCodigos || (hw.estado !== "" && hw.estado !== "vacio" && hw.estado !== "aviso") || hw.filas > 0;
  cajaPagefind.toggleAttribute("data-sin-aviso", texto !== "" || (wiki === 0 && algoFuera));
  cajaPagefind.toggleAttribute("data-sin-filtros", wiki === 0 && !conFiltro());
  estadoHw?.toggleAttribute("data-en-total", texto !== "" && hw.estado === "hay" && !hw.hayMas);
  if (wiki !== null && !conCodigos && (hw.estado === "vacio" || hw.estado === "parecidas")) void sugerirWiki();
}

// Las páginas de la wiki con un título parecido se suman a las que sugiere la API. No basta con que Pagefind no encuentre nada:
// de una palabra que no existe busca su comienzo, y casi siempre trae algo.
async function sugerirWiki() {
  const texto = ultimaHw;
  const turno = turnoHw;
  if (!texto || turno === sugerido || conFiltro()) return;
  sugerido = turno;
  const titulos = leerTitulos(await pedirIndice());
  if (!dialog.open || turno !== turnoHw) return;
  // Se marcó un filtro mientras llegaba: al quitarlo se vuelve a intentar.
  if (conFiltro()) return void (sugerido = 0);
  const buscados = plegar(texto).split(/\s+/).filter(Boolean);
  // Con un título que ya tiene esas palabras, no hay nada que corregir.
  if (titulos.some(({ titulo }) => buscados.every((t) => plegar(titulo).includes(t)))) return;
  const filas = titulosParecidos(titulos, buscados);
  if (!filas.length || !listaHw) return;
  filasWiki = filas.map(({ ruta, titulo }) => filaHw({ titulo, href: ruta, origen: "Wiki", extracto: "" }));
  listaHw.prepend(...filasWiki);
  hw = { ...hw, estado: "parecidas" };
  combinar();
}

// --- Palabras sin red: Pagefind necesita su índice, que solo viene entero en la descarga ---
const cajaPagefind = document.getElementById("pagefind")!;
const aviso = dialog.querySelector<HTMLElement>("[data-busqueda-aviso]");
const SIN_INDICE = "Sin conexión no se pueden buscar palabras: este dispositivo no tiene descargado el sitio o la descarga venció. Cuando tengas red, descárgalo en «Leer sin conexión».";
let hayIndice: boolean | undefined; // lo que dijo la última búsqueda terminada
function avisarIndice(hay: boolean) {
  hayIndice = hay;
  if (!hay) cajaPagefind.dataset.sinIndice = "";
  // Pagefind no reintenta lo que no pudo cargar: al volver la red hace falta recargar.
  if (aviso) aviso.textContent = !hay ? SIN_INDICE : "sinIndice" in cajaPagefind.dataset ? "Ya hay conexión. Recarga la página para buscar palabras." : "";
}

function buscarHw() {
  const texto = (campo()?.value ?? "").trim();
  // Pagefind puede terminar de cargar con el diálogo ya cerrado: no se gasta una búsqueda en nadie.
  if (!dialog.open || !cajaHw || !estadoHw || !listaHw || texto === ultimaHw) return;
  ultimaHw = texto;
  turnoHw++;
  filasWiki = [];
  clearTimeout(esperaHw);
  peticionHw?.abort();
  listaHw.replaceChildren();
  estadoHw.textContent = "";
  codigosHw = SIN_CODIGOS;
  hw = { estado: texto.length < MIN_LETRAS ? "" : "buscando", filas: 0, hayMas: false };
  combinar();
  if (!hw.estado) return;
  estadoHw.textContent = "Buscando…";
  esperaHw = window.setTimeout(async () => {
    const peticion = (peticionHw = new AbortController());
    try {
      const r = await fetch(`/api/hardware/?${new URLSearchParams({ buscar: texto.slice(0, 80) })}`, { credentials: "same-origin", signal: peticion.signal });
      const datos = r.ok ? await r.json() : null;
      if (peticion.signal.aborted) return;
      avisarIndice(true);
      codigosHw = filasCodigoHardware(datos?.codigos);
      const filas = filasHardware(datos);
      const parecidas = filas?.length === 0 ? filasParecidas(datos) : [];
      const [hayMas, parcial] = [datos?.hayMas === true, datos?.parcial === true];
      // Un código que solo está en una tabla de materiales o en un bloque sale arriba, no aquí: «Sin resultados» lo negaría.
      estadoHw.textContent = textoEstado(filas?.length ?? null, hayMas, parcial, codigosHw.total);
      listaHw.replaceChildren(...(parecidas.length ? parecidas : filas ?? []).map(filaHw));
      hw = { parcial, estado: parecidas.length ? "parecidas" : !filas || parcial ? "aviso" : filas.length ? "hay" : "vacio", filas: filas?.length ?? 0, hayMas };
      pintarCod();
    } catch {
      if (peticion.signal.aborted) return;
      // Sin red, los códigos se buscan en lo descargado. El módulo solo se carga entonces.
      const deps = { caches: globalThis.caches, pedir: (u: string, i?: RequestInit) => fetch(u, i), origen: location.origin, signal: peticion.signal };
      const [local, hayIndice] = await import("../lib/codigos-descargados.ts")
        .then((m) => Promise.all([m.buscarEnDescarga(texto, deps), m.hayIndiceDescargado(deps)]))
        .catch(() => [null, false] as const);
      if (peticion.signal.aborted) return;
      avisarIndice(hayIndice);
      estadoHw.textContent = local ? estadoDescarga(local.parcial) : textoEstado(null, false);
      codigosHw = filasCodigoHardware(local);
      hw = { estado: "aviso", filas: 0, hayMas: false };
      pintarCod();
    }
  }, 300);
}

// --- Coincidencias exactas: tópicos, hexadecimales y nombres técnicos, que Pagefind parte en palabras ---
const cajaCod = dialog.querySelector<HTMLElement>("[data-busqueda-codigos]");
const estadoCod = dialog.querySelector<HTMLElement>("[data-busqueda-codigos-estado]");
const listaCod = dialog.querySelector<HTMLElement>("[data-busqueda-codigos-lista]");
const SIN_CODIGOS: Coincidencias = { filas: [], total: 0 };
let indiceCod: Promise<unknown> | null = null;
let codigosWiki = SIN_CODIGOS;
let codigosHw = SIN_CODIGOS; // los de Electrónica y Mecánica llegan después, con la respuesta de la API

function pintarCod() {
  if (!cajaCod || !estadoCod || !listaCod) return;
  const { filas, total } = unirCoincidencias(codigosWiki, codigosHw);
  cajaCod.hidden = !filas.length;
  estadoCod.textContent = !filas.length ? "" : total > filas.length ? `${filas.length} de ${total} páginas` : total === 1 ? "1 página" : `${total} páginas`;
  listaCod.replaceChildren(...filas.map(filaHw));
  combinar();
}

// Se descarga la primera vez que hace falta. Si falla, se reintenta con la siguiente tecla.
async function pedirIndice(): Promise<unknown> {
  indiceCod ??= fetch("/pagefind/codigos.json", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const datos = await indiceCod;
  if (!leerIndice(datos)) indiceCod = null;
  return datos;
}

async function buscarCod() {
  const texto = (campo()?.value ?? "").trim();
  if (!dialog.open || !pareceCodigo(texto)) {
    codigosWiki = SIN_CODIGOS;
    return pintarCod();
  }
  const indice = leerIndice(await pedirIndice());
  if (!dialog.open || (campo()?.value ?? "").trim() !== texto) return;
  codigosWiki = buscarCodigos(indice ?? [], texto);
  pintarCod();
}

function filaHw(fila: { titulo: string; href: string; origen: string; extracto: string }) {
  const li = document.createElement("li");
  const enlace = document.createElement("a");
  enlace.href = fila.href;
  enlace.textContent = fila.titulo;
  const detalle = document.createElement("p");
  detalle.textContent = `${fila.origen}${fila.extracto ? ` · ${fila.extracto}` : ""}`;
  li.append(enlace, detalle);
  return li;
}

// Recientes: botones con textContent; el bloque (y su botón de borrar) se oculta si no hay ninguno.
function pintarRecientes() {
  if (!lista) return;
  const items = recientes(alm);
  lista.replaceChildren(
    ...items.map((t) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = t;
      b.addEventListener("click", () => {
        const input = campo();
        if (input) input.value = t;
        ui?.triggerSearch(t);
        input?.focus();
        actualizarPanel();
      });
      li.append(b);
      return li;
    }),
  );
  if (bloqueRecientes) bloqueRecientes.hidden = items.length === 0;
  if (borrar) borrar.hidden = items.length === 0;
}

// El panel solo se ve con el campo vacío.
function actualizarPanel() {
  buscarHw();
  void buscarCod();
  if (!extra) return;
  const vacio = !(campo()?.value ?? "").trim();
  const hayRecientes = lista ? lista.children.length > 0 : false;
  const haySugerencias = bloqueSugerencias ? bloqueSugerencias.querySelector("a") !== null : false;
  extra.hidden = !vacio || (!hayRecientes && !haySugerencias);
  if (bloqueSugerencias) bloqueSugerencias.hidden = !haySugerencias;
}

async function openSearch() {
  pintarRecientes();
  dialog.showModal();
  campo()?.focus();
  actualizarPanel();
  if (!loaded) {
    loaded = true;
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "/pagefind/pagefind-ui.css";
    document.head.append(css);
    try {
      await new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "/pagefind/pagefind-ui.js";
        s.onload = resolve;
        s.onerror = reject;
        document.head.append(s);
      });
      // Cambiar de campo a mitad de una composición la cortaría.
      if (componiendo) await new Promise((r) => provisional?.addEventListener("compositionend", r, { once: true }));
      // highlightParam: la UI lo reenvía al núcleo (pagefind_options) y los resultados enlazan a …/?q=término.
      // @ts-expect-error global que define pagefind-ui.js
      ui = new window.PagefindUI({ element: "#pagefind", showSubResults: true, resetStyles: false, autofocus: true, highlightParam: PARAM_RESALTADO, openFilters: window.matchMedia?.("(min-width: 700px)")?.matches ? ["proyecto", "tipo", "paquete"] : [], processResult: (r: Parameters<typeof fijarRamaResultado>[0]) => fijarRamaResultado(r, location.origin) }) as PagefindUIInstancia;
      if (fallo) {
        delete cajaPagefind.dataset.sinIndice;
        if (aviso) aviso.textContent = "";
        ultimaHw = ""; // la búsqueda de antes se repite: vuelve a decir si hay índice
      }
      relevarProvisional();
      combinar();
      // Pagefind no avisa cuando termina: se mira lo que pinta.
      new MutationObserver(combinar).observe(cajaPagefind, { childList: true, subtree: true, characterData: true });
    } catch {
      // Sin red no cargó: se reintenta la próxima vez que se abra. En `astro dev` no existe.
      loaded = false;
      fallo = true;
      cajaPagefind.dataset.sinIndice = ""; // si había red, el aviso pide recargar en vez de callar
      if (hayIndice !== undefined) avisarIndice(hayIndice);
      if (import.meta.env?.DEV) cajaPagefind.textContent = "La búsqueda solo existe en el sitio construido (npm run build).";
    }
    actualizarPanel();
  }
}

document.querySelectorAll("[data-search-open]").forEach((b) => b.addEventListener("click", openSearch));
dialog.querySelector("[data-search-close]")!.addEventListener("click", () => dialog.close());

dialog.addEventListener("input", actualizarPanel);
// El botón de limpiar de Pagefind cambia el valor sin evento "input".
dialog.addEventListener("click", (e) => {
  const el = e.target as Element | null;
  const enlace = el?.closest?.<HTMLAnchorElement>(".pagefind-ui__result-link, [data-busqueda-hw-lista] a, [data-busqueda-codigos-lista] a");
  if (enlace) {
    const t = campo()?.value;
    if (t) cambiar(() => agregarReciente(alm, t));
    // Una sección de la página abierta no la recarga: sin cerrar, el diálogo la taparía.
    if (enlace.hash && enlace.pathname === location.pathname && enlace.search === location.search && !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) dialog.close();
    return;
  }
  if (el?.closest?.(".pagefind-ui__search-clear")) setTimeout(actualizarPanel, 0);
});
borrar?.addEventListener("click", () => {
  cambiar(() => borrarRecientes(alm));
  pintarRecientes();
  actualizarPanel();
  campo()?.focus();
});
// La sesión ya no es de la cuenta de esta página: fuera lo que encontró y lo que esté por llegar, aunque no se pueda recargar.
document.addEventListener(EVENTO_CUENTA_INVALIDADA, () => {
  clearTimeout(esperaHw);
  peticionHw?.abort();
  ultimaHw = "";
  turnoHw++;
  codigosHw = SIN_CODIGOS;
  hw = { estado: "", filas: 0, hayMas: false };
  pintarCod();
  if (estadoHw) estadoHw.textContent = "";
  listaHw?.replaceChildren();
  pintarRecientes();
});
dialog.addEventListener("close", () => {
  clearTimeout(esperaHw);
  peticionHw?.abort();
  ultimaHw = "";
  turnoHw++;
  // Al reabrir se vuelve a pintar; aquí solo se evita mostrar datos viejos.
  pintarRecientes();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !(escribiendoEn(e) || enComponente(e)) && !dialog.open) {
    e.preventDefault();
    openSearch();
  }
  // Ctrl/Cmd+K abre la búsqueda también dentro de un campo de texto.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key?.toLowerCase() === "k") {
    e.preventDefault();
    if (!dialog.open) openSearch();
  }
});
if (/Mac|iPhone|iPad/.test(navigator.platform)) document.querySelectorAll("[data-search-kbd]").forEach((k) => (k.textContent = "⌘K"));
