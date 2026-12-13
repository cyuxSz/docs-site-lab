// Mermaid pesa ~950 KB: solo se descarga en páginas con diagramas y cuando el diagrama entra en pantalla.
// Cada diagrama lleva un botón "Ampliar" que lo abre a pantalla completa con zoom (en teléfono se ven diminutos).

// Lo mínimo de la API de Mermaid que se usa (permite inyectar un doble en los tests).
type Mermaid = {
  initialize(conf: any): void;
  run(o: { nodes: HTMLElement[]; suppressErrors?: boolean }): Promise<void>;
};
type Opciones = { cargar?: () => Promise<Mermaid> };
const cargarPorDefecto = (): Promise<Mermaid> => import("mermaid").then((m) => m.default as unknown as Mermaid);

export function renderMermaid(opciones: Opciones = {}) {
  const cargar = opciones.cargar ?? cargarPorDefecto;
  // Con excludeLangs, Astro deja estos bloques como <pre><code class="language-mermaid">.
  const blocks = [...document.querySelectorAll<HTMLElement>("pre:has(> code.language-mermaid)")];
  if (!blocks.length) return;
  const observer = new IntersectionObserver(
    async (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      observer.disconnect();
      let mermaid: Mermaid;
      try {
        mermaid = await cargar();
      } catch {
        return;
      }
      const nodes = blocks.map((pre) => {
        const div = document.createElement("div");
        div.className = "mermaid";
        div.textContent = pre.textContent;
        fuentes.set(div, pre.textContent ?? "");
        pre.replaceWith(div);
        return div;
      });
      await dibuja(mermaid, nodes, document).catch(() => {});
      // Con el botón de tema (data-theme en <html>) los diagramas se vuelven a dibujar con los colores nuevos.
      new MutationObserver(() => void dibuja(mermaid, nodes, document).catch(() => {})).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    },
    { rootMargin: "200px" },
  );
  blocks.forEach((b) => observer.observe(b));
}

// Diagramas ```mermaid de una página de hardware (lectura y vista previa): actúa solo dentro de `raiz`, es idempotente
// y tolera repintados. Un diagrama que Mermaid no puede dibujar vuelve a ser <pre><code> (sin recuadro ni botón).
type EstadoDoc = { nodos: Set<HTMLElement>; mermaid: Mermaid | null; observador: MutationObserver | null };
const estados = new WeakMap<Document, EstadoDoc>();
const enCurso = new WeakSet<HTMLElement>();

export function dibujarMermaidEn(raiz: HTMLElement, opciones: Opciones = {}): void {
  try {
    const doc = raiz.ownerDocument;
    const win = doc.defaultView;
    if (!win) return;
    const cargar = opciones.cargar ?? cargarPorDefecto;
    const bloques = [...raiz.querySelectorAll<HTMLElement>("pre:has(> code.language-mermaid)")].filter((p) => !enCurso.has(p));
    if (!bloques.length) return;
    bloques.forEach((p) => enCurso.add(p));
    const procesar = () => void procesarBloques(raiz, bloques, cargar).catch(() => {});
    const IO = (win as unknown as { IntersectionObserver?: typeof IntersectionObserver }).IntersectionObserver;
    if (!IO) return procesar();
    const observer = new IO(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        procesar();
      },
      { rootMargin: "200px" },
    );
    bloques.forEach((b) => observer.observe(b));
  } catch {
    /* sin diagramas: quedan los bloques de código */
  }
}

async function procesarBloques(raiz: HTMLElement, bloques: HTMLElement[], cargar: () => Promise<Mermaid>) {
  const doc = raiz.ownerDocument;
  let mermaid: Mermaid;
  try {
    mermaid = await cargar();
  } catch {
    bloques.forEach((p) => enCurso.delete(p));
    return;
  }
  // Si la raíz se repintó mientras se descargaba Mermaid, esos bloques ya no están: no se tocan.
  const vigentes = bloques.filter((p) => p.isConnected && raiz.contains(p));
  bloques.forEach((p) => enCurso.delete(p));
  if (!vigentes.length) return;
  const estado = estados.get(doc) ?? { nodos: new Set<HTMLElement>(), mermaid: null, observador: null };
  estados.set(doc, estado);
  estado.mermaid = mermaid;
  const nodes = vigentes.map((pre) => {
    const div = doc.createElement("div");
    div.className = "mermaid";
    const fuente = pre.textContent ?? "";
    div.textContent = fuente;
    fuentes.set(div, fuente);
    pre.replaceWith(div);
    estado.nodos.add(div);
    return div;
  });
  await dibujaHardware(mermaid, nodes, doc, estado);
  const win = doc.defaultView;
  if (!estado.observador && win && estado.nodos.size) {
    estado.observador = new win.MutationObserver(() => {
      for (const n of [...estado.nodos]) if (!n.isConnected) estado.nodos.delete(n);
      if (estado.mermaid && estado.nodos.size) void dibujaHardware(estado.mermaid, [...estado.nodos], doc, estado);
    });
    estado.observador.observe(doc.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }
}

async function dibujaHardware(mermaid: Mermaid, todos: HTMLElement[], doc: Document, estado: EstadoDoc) {
  const nodes = todos.filter((n) => n.isConnected);
  if (!nodes.length) return;
  try {
    await dibuja(mermaid, nodes, doc, true);
  } catch {
    /* run lanzó: todos vuelven a ser código */
  }
  // Un render viejo no se publica sobre el DOM nuevo: los nodos desconectados se olvidan.
  for (const n of nodes) {
    if (!n.isConnected) {
      estado.nodos.delete(n);
      continue;
    }
    if (n.querySelector("svg")) continue;
    const pre = doc.createElement("pre");
    const code = doc.createElement("code");
    code.className = "language-mermaid";
    code.textContent = fuentes.get(n) ?? "";
    pre.append(code);
    n.replaceWith(pre);
    estado.nodos.delete(n);
  }
}

// Código fuente de cada diagrama, para poder dibujarlo otra vez al cambiar de tema.
const fuentes = new WeakMap<HTMLElement, string>();

// Una «chispa» (solo CSS, ver src/styles/mermaid-chispa.css) recorre una a una las aristas de un flowchart ya dibujado.
// Es un <path> decorativo hermano de cada arista (hereda las transformaciones de los subgrafos) del que solo se copia `d`.
const MAX_CHISPAS = 16;
export function ponerChispas(svg: SVGSVGElement): void {
  if (svg.getAttribute("aria-roledescription") !== "flowchart-v2") return;
  if (svg.querySelector("path.chispa")) return;
  const aristas = [...svg.querySelectorAll("g.edgePaths path.flowchart-link")].filter((a) => (a.getAttribute("d") ?? "").trim() !== "");
  const n = aristas.length;
  if (n === 0 || n > MAX_CHISPAS) return;
  const ciclo = Math.max(4.8, n * 0.6);
  const doc = svg.ownerDocument;
  aristas.forEach((arista, i) => {
    const chispa = doc.createElementNS("http://www.w3.org/2000/svg", "path");
    chispa.setAttribute("class", "chispa");
    chispa.setAttribute("d", arista.getAttribute("d") ?? "");
    chispa.setAttribute("pathLength", "100");
    chispa.setAttribute("aria-hidden", "true");
    chispa.style.setProperty("--chispa-aristas", String(n));
    chispa.style.setProperty("--chispa-ciclo", `${+ciclo.toFixed(6)}s`);
    chispa.style.setProperty("--chispa-retardo", `${+((i * ciclo) / n).toFixed(6)}s`);
    arista.after(chispa);
  });
}

async function dibuja(mermaid: Mermaid, nodes: HTMLElement[], doc: Document, hardware = false, zoom = true) {
  // Colores del portal (tokens de global.css) en lugar del gris del tema por defecto.
  const css = doc.defaultView!.getComputedStyle(doc.documentElement);
  const token = (name: string) => css.getPropertyValue(name).trim();
  const dark = doc.documentElement.dataset.theme !== "light";
  mermaid.initialize({
    startOnLoad: false,
    // En hardware un diagrama inválido no deja el gráfico "Syntax error" suelto en <body>.
    ...(hardware ? { suppressErrorRendering: true } : {}),
    theme: "base",
    securityLevel: "strict",
    fontFamily: "inherit",
    themeVariables: {
      darkMode: dark,
      background: token("--surface"),
      primaryColor: token("--accent-soft"),
      primaryBorderColor: token("--accent"),
      primaryTextColor: token("--text"),
      secondaryColor: token("--surface"),
      tertiaryColor: token("--bg"),
      lineColor: token("--muted"),
      textColor: token("--text"),
      edgeLabelBackground: token("--surface"),
      clusterBkg: token("--bg"),
      clusterBorder: token("--line"),
    },
  });
  for (const n of nodes) {
    n.textContent = fuentes.get(n) ?? "";
    n.removeAttribute("data-processed");
  }
  await mermaid.run({ nodes, suppressErrors: true });
  nodes.forEach((n) => {
    const svg = n.querySelector("svg");
    if (svg) ponerChispas(svg);
  });
  if (zoom) nodes.forEach(addZoom);
}

// Dibuja un texto suelto (el diseñador de Mermaid) dentro de `destino`, que queda con un solo dibujo y sin botón «Ampliar».
// Con texto inválido, sin librería o si `run` falla devuelve false y deja `destino` vacío; nunca lanza.
export async function dibujarMermaidTexto(destino: HTMLElement, texto: string, opciones: Opciones = {}): Promise<boolean> {
  try {
    const mermaid = await (opciones.cargar ?? cargarPorDefecto)();
    destino.replaceChildren();
    fuentes.set(destino, texto);
    await dibuja(mermaid, [destino], destino.ownerDocument, true, false);
    const svg = destino.querySelector("svg");
    if (svg) {
      // Mermaid (useMaxWidth) deja width 100% y max-width en px: se fija el ancho natural para que el diagrama ancho se desplace
      // dentro de la vista del diseñador y no se encoja hasta ser ilegible.
      const natural = parseFloat(svg.style.maxWidth) || parseFloat((svg.getAttribute("viewBox") ?? "").split(/[\s,]+/)[2]);
      svg.style.maxWidth = "none";
      if (natural > 0) svg.style.width = `${natural}px`;
      return true;
    }
  } catch {
    /* sin dibujo */
  }
  destino.replaceChildren();
  return false;
}

let dialog: HTMLDialogElement | null = null;
const dialogos = new WeakMap<Document, HTMLDialogElement>();
let scale = 1;
// Un diagrama ancho en un teléfono vertical se gira 90°: así usa el alto de la pantalla en lugar de verse diminuto.
let rotated = false;

function addZoom(box: HTMLElement) {
  const svg = box.querySelector("svg");
  if (!svg) return;
  if (!box.querySelector(".zoom-open")) {
    const button = box.ownerDocument.createElement("button");
    button.type = "button";
    button.className = "zoom-open";
    button.textContent = "⤢ Ampliar";
    button.setAttribute("aria-label", "Ver el diagrama a pantalla completa");
    box.append(button);
  }
  // Todo el recuadro abre el visor: en teléfono el botón es un blanco chico. El oyente se pone una sola vez y toma
  // el SVG vigente (al cambiar de tema se dibuja uno nuevo).
  if (box.dataset.zoom) return;
  box.dataset.zoom = "1";
  box.addEventListener("click", () => {
    const actual = box.querySelector("svg");
    if (actual) openZoom(actual);
  });
}

function openZoom(svg: SVGSVGElement) {
  const doc = svg.ownerDocument;
  dialog = dialogos.get(doc) ?? createDialog(doc);
  const body = dialog.querySelector<HTMLElement>(".zoom-body")!;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  // Tamaño natural del diagrama (Mermaid lo encoge con max-width).
  const { width, height } = svg.viewBox.baseVal;
  copy.removeAttribute("style");
  copy.setAttribute("width", String(width));
  copy.setAttribute("height", String(height));
  const stage = doc.createElement("div");
  stage.className = "zoom-stage";
  stage.append(copy);
  body.replaceChildren(stage);
  dialog.showModal();
  rotated = width / height > 1.6 && body.clientHeight > body.clientWidth * 1.2;
  fit();
}

// El contenedor mide lo que ocupa el dibujo (girado o no) para que el scroll llegue a todas las orillas.
function apply() {
  const stage = dialog?.querySelector<HTMLElement>(".zoom-stage");
  const svg = stage?.querySelector("svg");
  if (!stage || !svg) return;
  const { width, height } = svg.viewBox.baseVal;
  const w = width * scale;
  const h = height * scale;
  svg.style.width = `${w}px`;
  svg.style.height = `${h}px`;
  stage.style.width = `${rotated ? h : w}px`;
  stage.style.height = `${rotated ? w : h}px`;
  svg.style.transform = rotated ? `translateX(${h}px) rotate(90deg)` : "";
  dialog!.querySelector<HTMLElement>("[data-z=rotate]")!.setAttribute("aria-pressed", String(rotated));
}

// Encaja el diagrama en la pantalla, sin pasar de su tamaño natural ×1.5.
function fit() {
  const body = dialog!.querySelector<HTMLElement>(".zoom-body")!;
  const svg = body.querySelector("svg")!;
  const { width, height } = svg.viewBox.baseVal;
  const [w, h] = rotated ? [height, width] : [width, height];
  const pad = 32;
  // Girado se ajusta solo al ancho y se recorre de arriba abajo: encajarlo completo lo dejaría ilegible.
  scale = Math.min(1.5, (body.clientWidth - pad) / w, rotated ? Infinity : (body.clientHeight - pad) / h);
  apply();
}

function createDialog(doc: Document) {
  const d = doc.createElement("dialog");
  d.className = "zoom-dialog";
  d.setAttribute("aria-label", "Diagrama a pantalla completa");
  d.innerHTML = `<div class="zoom-bar"><strong>Diagrama</strong>
    <button type="button" data-z="rotate" aria-label="Girar 90 grados">⟳</button>
    <button type="button" data-z="out" aria-label="Alejar">−</button>
    <button type="button" data-z="in" aria-label="Acercar">+</button>
    <button type="button" data-z="fit" aria-label="Encajar en la pantalla">⤢</button>
    <button type="button" data-z="close" aria-label="Cerrar">×</button></div><div class="zoom-body"></div>`;
  d.addEventListener("click", (e) => {
    dialog = d;
    const action = (e.target as HTMLElement).closest<HTMLElement>("[data-z]")?.dataset.z;
    if (action === "in") scale = Math.min(6, scale * 1.4);
    if (action === "out") scale = Math.max(0.2, scale / 1.4);
    if (action === "in" || action === "out") apply();
    if (action === "rotate") rotated = !rotated;
    if (action === "fit" || action === "rotate") fit();
    if (action === "close") d.close();
  });
  doc.body.append(d);
  dialogos.set(doc, d);
  return d;
}
