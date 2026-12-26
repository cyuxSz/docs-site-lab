import { Marked } from "marked";
import createDOMPurify from "dompurify";
import { aplicarFondoPcbKicad, aplicarTemaVisorKicad, esperarVisorKicad, guardarFondoKicad, leerFondoKicad, temaKicad, visorInternoKicad, type FondoKicad } from "./kicad-fondo.ts";
import { type Diagrama } from "./diagramas.ts";
import { localizarBloques } from "./bloques-md.ts";
import { construirFlujo, type Flujo } from "./flujo.ts";
export { cabeBom, reemplazarDiagrama, diagramaReemplazable } from "./bloques-md.ts";
export { anclarEncabezados } from "./codigos-hardware.ts";
import { csvBom, ETIQUETAS_PIEZA, formatoCantidad, formatoCosto, formatoUnitario, nombreCsvBom, tipoKicad, MAX_KICAD_VISOR, type Bom, type DatosKicad, type DatosModelo, type DatosPdf, type DatosPieza } from "./visores.ts";
import { cargarThree, leerArchivoModelo, liberarModelos, montarModelo, soportaWebgl, type OpcionesModelo } from "./modelo-visor.ts";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const esc2 = (s: string) => esc(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const cp = (n: number) => (n >= 0xd800 && n <= 0xdfff ? "" : String.fromCodePoint(Math.min(n, 0x10ffff)));
function normal(v: string) {
  return v.replace(/&#x([0-9a-f]+);?/gi, (_, h) => cp(parseInt(h, 16))).replace(/&#(\d+);?/g, (_, d) => cp(Number(d)))
    .replace(/&(colon|tab|newline);?/gi, (_, n) => ({ colon: ":", tab: "\t", newline: "\n" } as any)[n.toLowerCase()])
    .replace(/[\u0000-\u0020\u007f-\u009f]/g, "");
}
export function urlSegura(valor: string, tipo: "href" | "src"): string | null {
  const v = String(valor ?? "").trim();
  const n = normal(v);
  if (!n) return null;
  if (tipo === "src") return /^\/api\/archivos\/?\?/.test(n) && n === v ? v : null;
  if (["//", "\\\\", "/\\", "\\/"].some((p) => n.startsWith(p))) return null;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(n);
  if (m) return /^(https?|mailto)$/i.test(m[1]) ? v : null;
  if (/&colon;|&#/i.test(v)) return null;
  return v;
}
// El HTML del Markdown se muestra como texto; solo <br> (sin atributos) vuelve a ser un salto de línea.
const htmlComoTexto = (s: string) => esc(s).replace(/&lt;br\s*\/?&gt;/gi, "<br>");
const TAGS = ["a","p","br","hr","h1","h2","h3","h4","h5","h6","strong","em","del","s","code","pre","blockquote","ul","ol","li","table","thead","tbody","tfoot","tr","th","td","img","input","figure","figcaption"];
const ATTR = ["href","src","alt","title","align","start","type","checked","disabled","class"];
const PROYECTO = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export const diagramasDe = (md: string): Diagrama[] => localizarBloques(md).filter((x) => x.tipo === "diagrama").map((x) => x.datos as Diagrama);

export type Visor = { tipo: "pdf"; datos: DatosPdf } | { tipo: "kicad"; datos: DatosKicad } | { tipo: "modelo"; datos: DatosModelo } | { tipo: "bom"; datos: Bom } | { tipo: "flujo"; datos: Flujo };
export const visoresDe = (md: string): Visor[] => localizarBloques(md).filter((x) => x.tipo !== "diagrama").map((x) => ({ tipo: x.tipo, datos: x.datos }) as Visor);

const urlArchivo = (proyecto: string, id: string) => `/api/archivos/?proyecto=${encodeURIComponent(proyecto)}&id=${id}`;
const nombreEnlace = (url: string) => { try { return new URL(url).hostname || url; } catch { return url; } };

// Tabla del BOM: todo el texto va escapado; el único atributo dinámico es el href http(s) ya validado por parsearBom.
function tablaBom(b: Bom): string {
  const { proveedor, enlace } = b.opcionales;
  const extra = (proveedor ? 1 : 0) + (enlace ? 1 : 0) + b.extras.length;
  const cab = ["Referencia", "Descripción", "Cantidad", "Costo unitario", "Subtotal", ...(proveedor ? ["Proveedor"] : []), ...(enlace ? ["Enlace"] : []), ...b.extras.map(esc)];
  // Sin costo se dice «Sin costo»: nunca un cero que parezca un precio.
  const costo = (n: number | null, formato: (n: number) => string) => (n === null ? "Sin costo" : formato(n));
  const filas = b.filas.map((f) => {
    const link = f.enlace ? `<a href="${esc2(f.enlace)}">${esc(nombreEnlace(f.enlace))}</a>` : "";
    return `<tr><td>${esc(f.referencia)}</td><td>${esc(f.descripcion)}</td><td>${formatoCantidad(f.cantidad)}</td><td>${costo(f.costoUnitario, formatoUnitario)}</td><td>${costo(f.subtotal, formatoCosto)}</td>${proveedor ? `<td>${esc(f.proveedor ?? "")}</td>` : ""}${enlace ? `<td>${link}</td>` : ""}${b.extras.map((_, i) => `<td>${esc(f.extras?.[i] ?? "")}</td>`).join("")}</tr>`;
  });
  const falta = b.sinCosto === 1 ? "falta 1 costo" : `faltan ${b.sinCosto} costos`;
  const pie = `<tr><th>${b.sinCosto ? `Total incompleto: ${falta}` : "Total"}</th> <td></td> <td>${formatoCantidad(b.totales.cantidad)}</td> <td></td> <td>${formatoCosto(b.totales.costo)}</td>${"<td></td>".repeat(extra)}</tr>`;
  return `<figure class="hw-bom"><table><thead><tr>${cab.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${filas.join("")}</tbody><tfoot>${pie}</tfoot></table></figure>\n`;
}

// Revisión y estado de una pieza, en texto (no solo color). Vacío si el bloque no los trae: la figura queda como siempre.
function datosPieza(d: DatosPieza): string {
  const partes = [d.estado ? `<strong>Estado:</strong> ${esc(ETIQUETAS_PIEZA[d.estado])}` : "", d.revision ? `<strong>Revisión:</strong> ${esc(d.revision)}` : ""].filter(Boolean);
  return partes.length ? `<p>${partes.join(" · ")}</p>` : "";
}

// Cada tabla del texto queda en una caja que se desliza de lado (también con el teclado): una palabra muy larga no ensancha la
// página. Las de materiales ya van en su <figure>.
function envolverTablas(frag: DocumentFragment): DocumentFragment {
  for (const tabla of frag.querySelectorAll("table")) {
    if (tabla.closest("figure")) continue;
    const caja = tabla.ownerDocument.createElement("div");
    caja.className = "hw-tabla";
    caja.setAttribute("tabindex", "0");
    caja.setAttribute("role", "group");
    caja.setAttribute("aria-label", "Tabla");
    tabla.replaceWith(caja);
    caja.append(tabla);
  }
  return frag;
}

export function crearRenderizador(win: any, opciones: { proyecto?: string } = {}) {
  const proyecto = typeof opciones?.proyecto === "string" && PROYECTO.test(opciones.proyecto) ? opciones.proyecto : "";
  const figura = {
    name: "diagrama",
    renderer(t: any) {
      const d = t.datos as Diagrama;
      const src = `/api/archivos/?proyecto=${encodeURIComponent(proyecto)}&id=${d.svg}`;
      const alt = d.titulo ? `Diagrama: ${d.titulo}` : "Diagrama";
      return `<figure class="hw-diagrama"><img src="${src}" alt="${esc2(alt)}">${d.titulo ? `<figcaption>${esc(d.titulo)}</figcaption>` : ""}</figure>\n`;
    },
  };
  const pdf = {
    name: "pdf",
    renderer(t: any) {
      const d = t.datos as DatosPdf;
      return `<figure class="hw-pdf"><a href="${esc2(urlArchivo(proyecto, d.archivo))}">Abrir PDF</a>${d.titulo ? `<figcaption>${esc(d.titulo)}</figcaption>` : ""}</figure>\n`;
    },
  };
  const kicad = {
    name: "kicad",
    renderer(t: any) {
      const d = t.datos as DatosKicad;
      const respaldo = d.respaldo ? ` <a href="${esc2(urlArchivo(proyecto, d.respaldo))}">Abrir respaldo (PDF/SVG)</a>` : "";
      return `<figure class="hw-kicad"><a href="${esc2(urlArchivo(proyecto, d.archivo))}">Descargar archivo de KiCad</a>${respaldo}${datosPieza(d)}${d.titulo ? `<figcaption>${esc(d.titulo)}</figcaption>` : ""}</figure>\n`;
    },
  };
  // Solo el enlace de descarga: el lienzo lo añade montarVisores (src/lib/modelo-visor.ts).
  const modelo = {
    name: "modelo",
    renderer(t: any) {
      const d = t.datos as DatosModelo;
      return `<figure class="hw-modelo"><a href="${esc2(urlArchivo(proyecto, d.archivo))}">Descargar modelo 3D</a>${datosPieza(d)}${d.titulo ? `<figcaption>${esc(d.titulo)}</figcaption>` : ""}</figure>\n`;
    },
  };
  const bom = { name: "bom", renderer: (t: any) => tablaBom(t.datos as Bom) };
  // Solo el código de respaldo: montarVisores lo cambia por el SVG (construirFlujo) a partir de los datos del bloque.
  const flujo = { name: "flujo", renderer: (t: any) => `<figure class="hw-flujo"><pre><code class="language-flujo">${esc(String(t.texto ?? ""))}</code></pre></figure>\n` };
  const marked = new Marked({ gfm: true, renderer: { html({ text }: any) { return htmlComoTexto(text); } }, extensions: [figura, pdf, kicad, modelo, bom, flujo] as any });
  // Solo bloques de primer nivel y con proyecto: el resto de bloques ```diagrama sigue siendo código.
  const analizar = (md: string) => {
    const tokens = marked.lexer(String(md));
    if (!proyecto) return tokens;
    const buenos = new Map(localizarBloques(String(md), tokens).map((x) => [x.token, x]));
    if (!buenos.size) return tokens;
    return tokens.map((t: any) => {
      const b = buenos.get(t);
      return b ? { type: b.tipo, raw: t.raw, datos: b.datos, texto: t.text } : t;
    });
  };
  const convertir = (md: string) => marked.parser(analizar(md) as any) as string;
  const P = createDOMPurify(win);
  P.addHook("afterSanitizeAttributes", (el: any) => {
    for (const a of ["href", "src"]) if (el.hasAttribute(a)) { const s = urlSegura(el.getAttribute(a), a as any); if (s === null) el.removeAttribute(a); }
    if (el.tagName === "A" && /^https?:/i.test(el.getAttribute("href") ?? "")) el.setAttribute("rel", "noopener noreferrer");
    if (el.tagName === "INPUT") { if (el.getAttribute("type") !== "checkbox") el.remove(); else el.setAttribute("disabled", ""); }
    if (el.hasAttribute("class") && !(el.tagName === "CODE" && /^language-[\w+#-]+$/.test(el.getAttribute("class"))) && !(el.tagName === "FIGURE" && ["hw-diagrama", "hw-pdf", "hw-kicad", "hw-modelo", "hw-bom", "hw-flujo"].includes(el.getAttribute("class")))) el.removeAttribute("class");
  });
  const conf = { ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTR, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false };
  return {
    html: (md: string) => P.sanitize(convertir(md), conf) as string,
    fragmento: (md: string) => envolverTablas(P.sanitize(convertir(md), { ...conf, RETURN_DOM_FRAGMENT: true }) as DocumentFragment),
  };
}

const cargasKicanvas = new WeakMap<object, Promise<void>>();
let reintentosKicanvas = 0;
// Añade el <script type=module> de KiCanvas (mismo origen, sin código en línea); memoiza la promesa mientras carga o si cargó.
// Si falla, se borra de la caché y se retira el <script>; el reintento usa otra URL (?reintento=N) porque el mapa de módulos
// del navegador recuerda el fallo por URL.
export function cargarKicanvas(doc: any): Promise<void> {
  const previa = cargasKicanvas.get(doc);
  if (previa) return previa;
  const s = doc.createElement("script");
  const p: Promise<void> = new Promise<void>((resolve, reject) => {
    s.setAttribute("type", "module");
    s.setAttribute("src", reintentosKicanvas ? `/vendor/kicanvas/kicanvas.js?reintento=${reintentosKicanvas}` : "/vendor/kicanvas/kicanvas.js");
    s.addEventListener("load", () => resolve());
    s.addEventListener("error", () => {
      if (cargasKicanvas.get(doc) === p) cargasKicanvas.delete(doc);
      reintentosKicanvas++;
      s.remove();
      reject(new Error("No se pudo cargar KiCanvas"));
    });
    doc.head.appendChild(s);
  });
  cargasKicanvas.set(doc, p);
  return p;
}

type OpcionesKicad = { cargarScript(): Promise<void>; leer(url: string): Promise<string>; webgl2(): boolean; esperaVisorMs?: number };
// KiCanvas necesita WebGL2: se comprueba con un <canvas> desechable.
export function soportaWebgl2(doc: any): boolean {
  try {
    return doc.createElement("canvas").getContext("webgl2") != null;
  } catch {
    return false;
  }
}
export async function leerArchivoKicad(doc: any, url: string): Promise<string> {
  const win = doc.defaultView ?? globalThis;
  const res = await win.fetch(url, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const largo = Number(res.headers.get("content-length"));
  if (Number.isFinite(largo) && largo > MAX_KICAD_VISOR) throw new Error("Archivo demasiado grande");
  const bytes: ArrayBuffer = await res.arrayBuffer();
  if (bytes.byteLength > MAX_KICAD_VISOR) throw new Error("Archivo demasiado grande");
  return new TextDecoder().decode(bytes);
}

type VisorKicad = { embed: any; esquema: boolean };
const visoresKicad = new WeakMap<object, VisorKicad>();
const fondoPagina = new WeakMap<object, FondoKicad>();
const fondoActual = (doc: any): FondoKicad => fondoPagina.get(doc) ?? leerFondoKicad(doc.defaultView);

function crearEmbed(doc: any, texto: string): any {
  const embed = doc.createElement("kicanvas-embed");
  embed.setAttribute("controls", "basic");
  embed.setAttribute("controlslist", "nodownload nofullscreen noflipview");
  const fuente = doc.createElement("kicanvas-source");
  fuente.textContent = texto;
  embed.appendChild(fuente);
  return embed;
}
// Esquemático: tema del bundle tal cual. PCB: paleta clara propia en claro y «witchhazel» en oscuro; false si el visor no la admite.
function aplicarFondoVisor(visor: any, esquema: boolean, fondo: FondoKicad): boolean {
  return esquema ? aplicarTemaVisorKicad(visor, temaKicad(fondo)) : aplicarFondoPcbKicad(visor, fondo);
}
// Aplica el fondo en caliente a todos los visores montados (esquemáticos y PCB) y sincroniza los botones.
function aplicarFondo(doc: any, fondo: FondoKicad): void {
  for (const fig of doc.querySelectorAll("figure.hw-kicad")) {
    const v = visoresKicad.get(fig);
    if (!v) continue;
    // Si el tema no se aplicó a este visor, su botón conserva el estado (no dice «pulsado» con el lienzo sin cambiar).
    if (!aplicarFondoVisor(visorInternoKicad(v.embed), v.esquema, fondo)) continue;
    fig.setAttribute("data-kicad-fondo", fondo);
    for (const b of fig.querySelectorAll(":scope > button.btn")) b.setAttribute("aria-pressed", String(fondo === "oscuro"));
  }
}

function colocarBoton(doc: any, fig: any, fondo: FondoKicad): void {
  if (fig.querySelector(":scope > button.btn")) return;
  const boton = doc.createElement("button");
  boton.setAttribute("type", "button");
  boton.className = "btn";
  boton.setAttribute("aria-pressed", String(fondo === "oscuro"));
  boton.textContent = "Fondo oscuro";
  boton.addEventListener("click", () => {
    const nuevo: FondoKicad = boton.getAttribute("aria-pressed") === "true" ? "claro" : "oscuro";
    fondoPagina.set(doc, nuevo);
    guardarFondoKicad(doc.defaultView, nuevo);
    aplicarFondo(doc, nuevo);
  });
  const enlaces = [...fig.children].filter((c: any) => c.tagName === "A");
  const ultimo = enlaces[enlaces.length - 1];
  if (ultimo) ultimo.after(boton);
  else fig.insertBefore(boton, fig.querySelector("figcaption"));
}

// Quita el indicador después de on_draw, en el mismo cuadro. Si no hay cuadro que esperar, lo quita en el acto.
function descubrirKicad(doc: any, fig: any, region: any, aviso: any, enActo = false): void {
  const listo = () => {
    if (!region.isConnected) return;
    fig.setAttribute("data-kicad-estado", "listo");
    region.removeAttribute("aria-busy");
    aviso.remove();
  };
  const win = doc.defaultView;
  if (!enActo && win && typeof win.requestAnimationFrame === "function") {
    try { win.requestAnimationFrame(listo); return; } catch { /* se descubre en el acto */ }
  }
  listo();
}

async function montarKicad(doc: any, fig: any, d: DatosKicad, proyecto: string, kicad: OpcionesKicad): Promise<void> {
  if (fig.hasAttribute("data-kicad-estado")) return;
  const marco = doc.createElement("div");
  marco.className = "hw-kicad-visor";
  const region = doc.createElement("div");
  region.setAttribute("role", "region");
  region.setAttribute("aria-label", d.titulo ? `Visor de KiCad: ${d.titulo}` : "Visor de KiCad");
  region.setAttribute("aria-busy", "true");
  // El aviso es hermano de la región ocupada: aria-busy no bloquea su anuncio.
  const aviso = doc.createElement("p");
  aviso.className = "hw-kicad-cargando";
  aviso.setAttribute("role", "status");
  marco.append(region, aviso);
  fig.setAttribute("data-kicad-fondo", fondoActual(doc));
  fig.setAttribute("data-kicad-estado", "cargando");
  fig.insertBefore(marco, fig.firstChild);
  aviso.textContent = "Cargando visor de KiCad…";

  let embed: any;
  let esquema: boolean;
  try {
    if (!kicad.webgl2()) throw new Error("Sin WebGL2");
    const texto = await kicad.leer(urlArchivo(proyecto, d.archivo));
    const tipo = tipoKicad(texto);
    if (texto.length > MAX_KICAD_VISOR || !tipo) throw new Error("No es un archivo de KiCad");
    await kicad.cargarScript();
    esquema = tipo !== "pcb";
    const nombre = esquema ? "Esquemático de KiCad" : "PCB de KiCad";
    region.setAttribute("aria-label", d.titulo ? `${nombre}: ${d.titulo}` : nombre);
    embed = crearEmbed(doc, texto);
    // La preferencia pudo cambiar (otra figura) durante la descarga o la carga del script.
    fig.setAttribute("data-kicad-fondo", fondoActual(doc));
    region.appendChild(embed);
    visoresKicad.set(fig, { embed, esquema });
  } catch {
    fig.setAttribute("data-kicad-estado", "error");
    fig.removeAttribute("data-kicad-fondo");
    region.remove();
    aviso.classList.remove("hw-kicad-cargando");
    aviso.textContent = d.respaldo
      ? "No se pudo mostrar el visor de KiCad. Usa el respaldo o descarga el archivo."
      : "No se pudo mostrar el visor de KiCad. Descarga el archivo.";
    return;
  }
  // Espera acotada al visor interno y aplica su fondo antes de mostrarlo.
  const finalizar = (visor: any) => {
    if (!embed.isConnected) return;
    if (!visor) {
      // Si vence la espera o el bundle no expone el visor, revela lo que haya sin afirmar que se cargó.
      descubrirKicad(doc, fig, region, aviso, true);
      const nota = doc.createElement("p");
      nota.className = "hw-kicad-nota";
      nota.textContent = d.respaldo
        ? "Si el visor no aparece, usa el respaldo o descarga el archivo."
        : "Si el visor no aparece, descarga el archivo.";
      marco.appendChild(nota);
      return;
    }
    const fondo = fondoActual(doc);
    fig.setAttribute("data-kicad-fondo", fondo);
    let ok = false;
    try { ok = aplicarFondoVisor(visor, esquema, fondo); } catch { ok = false; }
    if (ok) colocarBoton(doc, fig, fondo);
    descubrirKicad(doc, fig, region, aviso);
  };
  void esperarVisorKicad(embed, doc.defaultView, kicad.esperaVisorMs ?? 20000).then(finalizar, () => finalizar(null));
}

// Añade a los visores ya pintados (y saneados) lo que no puede venir del Markdown: el <iframe> del PDF y el botón "Exportar CSV".
// Empareja por orden las figuras con los bloques de `md`; si no coinciden no toca nada. Todo se crea con createElement a partir de
// los datos del bloque (nunca del DOM). Es idempotente. En la vista previa no se crean iframes (no recargar el PDF en cada tecla).
export function montarVisores(
  raiz: any,
  md: string,
  { proyecto, slug, vistaPrevia, descargar, kicad, modelo }: { proyecto: string; slug: string; vistaPrevia: boolean; descargar: (nombre: string, csv: string) => void; kicad?: OpcionesKicad; modelo?: OpcionesModelo },
): Promise<void> {
  if (!raiz) return Promise.resolve();
  // Los visores 3D de figuras que ya no están en el documento (repintado, otra página) sueltan su contexto WebGL.
  liberarModelos(raiz.ownerDocument ?? raiz);
  if (!PROYECTO.test(String(proyecto ?? ""))) return Promise.resolve();
  const visores = visoresDe(md);
  const figuras: any[] = [...raiz.querySelectorAll("figure.hw-pdf, figure.hw-kicad, figure.hw-modelo, figure.hw-bom, figure.hw-flujo")];
  if (figuras.length !== visores.length) return Promise.resolve();
  if (figuras.some((f, i) => !f.classList.contains(`hw-${visores[i].tipo}`))) return Promise.resolve();
  const doc = raiz.ownerDocument ?? raiz;
  const total = visores.filter((v) => v.tipo === "bom").length;
  let n = 0;
  const montajes: Promise<void>[] = [];
  const opcKicad: OpcionesKicad = kicad ?? { cargarScript: () => cargarKicanvas(doc), leer: (url) => leerArchivoKicad(doc, url), webgl2: () => soportaWebgl2(doc) };
  const opcModelo: OpcionesModelo = modelo ?? { cargarThree: () => cargarThree(doc), leer: (url) => leerArchivoModelo(doc, url), webgl: () => soportaWebgl(doc) };
  visores.forEach((v, i) => {
    const fig = figuras[i];
    if (v.tipo === "kicad") {
      if (!vistaPrevia) montajes.push(montarKicad(doc, fig, v.datos, proyecto, opcKicad));
      return;
    }
    if (v.tipo === "modelo") {
      if (!vistaPrevia) montajes.push(montarModelo(doc, fig, v.datos, urlArchivo(proyecto, v.datos.archivo), opcModelo));
      return;
    }
    if (v.tipo === "flujo") {
      // La figura es la región desplazable: se puede mover con el teclado.
      fig.setAttribute("tabindex", "0");
      fig.setAttribute("role", "region");
      fig.setAttribute("aria-label", "Diagrama de flujo");
      // El SVG sale de los datos del bloque; si ya está montado no se rehace (la chispa no se reinicia).
      if (fig.children.length === 1 && fig.firstElementChild.localName === "svg") return;
      fig.replaceChildren(construirFlujo(doc, v.datos));
      return;
    }
    if (v.tipo === "pdf") {
      // Sin visor de PDF integrado (móvil) el iframe sería un recuadro en blanco: queda solo "Abrir PDF".
      if (vistaPrevia || fig.querySelector("iframe") || doc.defaultView?.navigator?.pdfViewerEnabled === false) return;
      const marco = doc.createElement("iframe");
      marco.setAttribute("src", urlArchivo(proyecto, v.datos.archivo));
      marco.setAttribute("title", v.datos.titulo ? `PDF: ${v.datos.titulo}` : "PDF");
      marco.setAttribute("loading", "lazy");
      fig.insertBefore(marco, fig.firstChild);
      return;
    }
    const k = n++;
    // La figura es la región desplazable: se puede mover con el teclado.
    fig.setAttribute("tabindex", "0");
    fig.setAttribute("role", "region");
    fig.setAttribute("aria-label", total > 1 ? `Tabla BOM ${k + 1}` : "Tabla BOM");
    if (fig.querySelector("button")) return;
    const boton = doc.createElement("button");
    boton.setAttribute("type", "button");
    boton.className = "btn hw-bom-exportar";
    boton.textContent = "Exportar CSV";
    if (total > 1) boton.setAttribute("aria-label", `Exportar CSV de la tabla ${k + 1}`);
    const bom = v.datos;
    boton.addEventListener("click", () => descargar(nombreCsvBom(slug, k), csvBom(bom)));
    fig.appendChild(boton);
  });
  return Promise.all(montajes).then(() => undefined);
}
