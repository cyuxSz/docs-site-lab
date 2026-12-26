// Dibujo principal del grafo: Sigma (WebGL) con los puntos que viajan por las conexiones, y el encuadre de cada filtro.
// No sabe de React: el componente le pasa lo que hay que pintar y recibe los avisos de cada nodo.
import Graph from "graphology";
import type Sigma from "sigma";
import type { GraphData, GraphNode } from "./graph";
import { estiloComparar } from "./comparar";
import { altoPocos, encuadrarPocos } from "./encuadre-pocos";
import { estiloEstado } from "./estados";
import { drawHover } from "./grafo-etiqueta";
import { cssVar, isDark } from "./grafo-lienzo";
import { etiquetaPlan } from "./plan";

export const BROKEN = "#EF4444";
// Margen del lienzo por capas: ahí van las etiquetas de los nodos de los bordes.
const PADDING_CAPAS = 70;
const FLOW = { light: "#16a34a", dark: "#4ade80" };
// Nodos de contexto de una sección: más chicos y en gris, para que el núcleo destaque.
export const CONTEXT = { light: "#a3aebf", dark: "#5b6b9a" };

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const isNarrow = (el: HTMLElement) => el.clientWidth < 600;

/** Lo que cambia sin volver a crear el dibujo: se consulta en cada refresh y en cada cuadro. */
export interface EstadoDibujo {
  visibles: Set<string>;
  /** Con pocos nodos se ven todas las etiquetas. */
  pocos: boolean;
  plan: boolean;
  lados: Map<string, "a" | "b" | "ambas"> | null;
  /** Camino entre nodos. */
  resalte: { nodos: Set<string>; aristas: Set<string> } | null;
  /** Nodos que rodean a la sección elegida. */
  contexto: Set<string>;
  /** Nodo señalado, elegido o del paso del recorrido. */
  foco: string | null;
}

interface Montaje {
  data: GraphData;
  capas: boolean;
  projectId: string;
  el: HTMLElement;
  /** Canvas de los puntos, encima de Sigma. */
  flujo: HTMLCanvasElement | null;
  nodeById: Map<string, GraphNode>;
  groupColor: Map<string, string>;
  vivo: () => EstadoDibujo;
  alSenalar: (id: string | null) => void;
  alElegir: (id: string) => void;
  alVaciar: () => void;
  /** Sigma se carga aparte: avisa cuando ya se puede usar. */
  alListo: (renderer: Sigma) => void;
}

export function montarDibujo({ data, capas, projectId, el, flujo, nodeById, groupColor, vivo, alSenalar, alElegir, alVaciar, alListo }: Montaje): { grafo: Graph; limpiar: () => void } {
  const visible = (n: GraphNode | undefined) => Boolean(n && vivo().visibles.has(n.id));
  const g = new Graph({ multi: true, type: "directed" });
  for (const n of data.nodes) {
    const est = estiloEstado(n.status, groupColor.get(n.group) ?? "#888");
    g.addNode(n.id, { x: n.x, y: n.y, size: n.size, label: est.prefijo + n.label, color: n.status === "roto" ? BROKEN : est.color });
  }
  const edgeList = capas ? data.flowEdges! : data.edges;
  edgeList.forEach((e, i) => {
    if (g.hasNode(e.source) && g.hasNode(e.target)) g.addEdgeWithKey(`e${i}`, e.source, e.target, { size: capas ? 1 : 0.8, label: e.label ?? undefined });
  });
  // Aristas de la capa plan: están en el grafo, pero el reducer las oculta mientras el plan no esté activo.
  if (capas) {
    (data.planFlowEdges ?? []).forEach((e, i) => {
      if (g.hasNode(e.source) && g.hasNode(e.target)) g.addEdgeWithKey(`p${i}`, e.source, e.target, { size: 1.6, label: e.label ?? undefined, plan: true });
    });
  }

  const dark = isDark();
  const narrow = isNarrow(el);
  const faded = dark ? "#1b2a63" : "#e3e8ee";
  // Colores sólidos ya mezclados con el fondo: Sigma pinta las líneas sin respetar bien el alfa.
  const edgeColor = projectId === "uuv" ? (dark ? "#283863" : "#cfd8e4") : capas ? (dark ? "#344a86" : "#c3ccd7") : dark ? "#26397a" : "#d3dbe4";
  const edgeFaded = dark ? "#121d55" : "#eef2f6";
  const accent = cssVar("--accent", dark ? "#49c1d2" : "#0b7a8a");
  const edgeFocus = accent;
  const planColor = cssVar("--plan", dark ? "#b69cf0" : "#6d3fc0");
  let cancelled = false;
  let renderer: Sigma | null = null;
  let raf = 0;
  let onScreen = true;
  let io: IntersectionObserver | null = null;
  // Fase al azar por conexión para que los puntos no salgan todos a la vez.
  const phase = new Map<string, number>();
  g.forEachEdge((id) => phase.set(id, Math.random()));
  const focusOf = () => vivo().foco;

  const tick = (now: number) => {
    raf = 0;
    const r = renderer;
    const ctx = flujo?.getContext("2d");
    if (cancelled || !r || !flujo || !ctx || !onScreen) return;
    const dpr = devicePixelRatio || 1;
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (flujo.width !== Math.round(w * dpr) || flujo.height !== Math.round(h * dpr)) {
      flujo.width = Math.round(w * dpr);
      flujo.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const focus = focusOf();
    const color = dark ? FLOW.dark : FLOW.light;
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    const t = now / 1000;
    g.forEachEdge((id, attrs, s, tg) => {
      if (attrs.plan) return;
      if (!visible(nodeById.get(s)) || !visible(nodeById.get(tg))) return;
      const on = Boolean(focus && (s === focus || tg === focus));
      if (focus && !on) return;
      const a = r.getNodeDisplayData(s);
      const b = r.getNodeDisplayData(tg);
      if (!a || !b) return;
      const p = r.framedGraphToViewport(a);
      const q = r.framedGraphToViewport(b);
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      if (len < 4) return;
      // Velocidad constante en pantalla: las conexiones largas tardan más.
      const duration = Math.max(0.9, len / (on ? 110 : 60));
      const count = on ? Math.min(4, 1 + Math.floor(len / 120)) : 1;
      ctx.globalAlpha = on ? 1 : 0.8;
      ctx.shadowBlur = on ? 10 : 4;
      for (let k = 0; k < count; k++) {
        const f = (t / duration + phase.get(id)! + k / count) % 1;
        ctx.beginPath();
        ctx.arc(p.x + (q.x - p.x) * f, p.y + (q.y - p.y) * f, on ? 3.2 : 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    raf = requestAnimationFrame(tick);
  };
  const start = () => {
    if (!raf && !reducedMotion()) raf = requestAnimationFrame(tick);
  };
  // Sigma usa WebGL al importarse: se carga solo en el navegador.
  import("sigma").then(({ default: Sigma }) => {
    if (cancelled) return;
    renderer = new Sigma(g, el, {
      defaultEdgeType: capas ? "arrow" : "line",
      renderEdgeLabels: capas,
      edgeLabelColor: { color: dark ? "#a8b6d3" : "#5a6878" },
      edgeLabelSize: 11,
      edgeLabelFont: "ui-monospace, monospace",
      labelColor: { color: dark ? "#eef3fb" : "#0f1b2a" },
      labelFont: "system-ui, sans-serif",
      labelSize: 12,
      // A tiene pocos nodos: todas las etiquetas. B en teléfono: solo las de los nodos grandes.
      labelDensity: capas ? 1 : narrow ? 0.5 : 1,
      labelGridCellSize: capas ? 60 : 100,
      labelRenderedSizeThreshold: capas ? 0 : narrow ? 9 : 4,
      zIndex: true,
      // Margen para que la etiqueta del último nodo (a su derecha) no se corte en el borde.
      stagePadding: capas ? PADDING_CAPAS : 30,
      defaultDrawNodeHover: drawHover(dark, accent),
      minCameraRatio: 0.08,
      maxCameraRatio: 4,
      nodeReducer: (id, base) => {
        const raw = vivo().pocos ? { ...base, forceLabel: true } : base;
        const n = nodeById.get(id);
        if (!visible(n)) return { ...raw, hidden: true };
        // Nodo que solo existe en el plan: color de aviso y "(plan)" en la etiqueta, para no depender del color.
        let attrs = n?.soloPlan ? { ...raw, color: planColor, label: `${raw.label} (plan)`, forceLabel: true } : raw;
        // Comparar: color y ícono por lado (el ícono se antepone a la etiqueta: no depende solo del color).
        const lado = vivo().lados?.get(id);
        if (lado) {
          const est = estiloComparar(lado);
          attrs = { ...attrs, color: est.color, label: `${est.icono} ${raw.label}`, forceLabel: true };
        }
        // Camino: sus nodos resaltados y el resto atenuado.
        const res = vivo().resalte;
        if (res) {
          if (res.nodos.has(id)) return { ...attrs, highlighted: true, zIndex: 2, forceLabel: true };
          return { ...attrs, color: faded, label: capas ? attrs.label : "", forceLabel: false, zIndex: 0 };
        }
        // Contexto de la sección: chico, gris y sin etiqueta salvo que esté enfocado o junto al nodo enfocado.
        const ctx = vivo().contexto.has(id);
        const estilo = ctx ? { ...attrs, size: attrs.size * 0.7, color: dark ? CONTEXT.dark : CONTEXT.light, label: "" } : attrs;
        const focus = focusOf();
        if (!focus || !g.hasNode(focus)) return estilo;
        if (id === focus) return { ...estilo, label: attrs.label, highlighted: true, zIndex: 2, forceLabel: true };
        if (g.areNeighbors(id, focus)) return { ...estilo, label: attrs.label, zIndex: 1, forceLabel: true };
        return { ...estilo, color: faded, label: capas ? estilo.label : "", zIndex: 0 };
      },
      edgeReducer: (id, attrs) => {
        const [s, t] = g.extremities(id);
        if (!visible(nodeById.get(s)) || !visible(nodeById.get(t))) return { ...attrs, hidden: true };
        if (attrs.plan) {
          if (!vivo().plan) return { ...attrs, hidden: true };
          // Etiqueta solo al enfocar (como el resto de aristas); el "plan · " distingue por texto, no solo por color.
          const f = focusOf();
          const enfocada = Boolean(f && (s === f || t === f));
          return { ...attrs, type: "arrow", color: planColor, size: 1.6, label: enfocada ? etiquetaPlan(attrs.label) : undefined, zIndex: 1 };
        }
        const res = vivo().resalte;
        if (res) {
          const [a, b] = [s, t];
          if (res.aristas.has(`${a}>${b}`)) return { ...attrs, type: "arrow", color: edgeFocus, size: 3, zIndex: 2 };
          return { ...attrs, color: edgeFaded, label: undefined };
        }
        const focus = focusOf();
        // El nombre del topic solo aparece en las flechas del nodo enfocado, para no llenar el dibujo de texto.
        if (!focus) return { ...attrs, color: edgeColor, size: projectId === "uuv" ? 0.85 : attrs.size, label: undefined };
        if (s === focus || t === focus) return { ...attrs, type: "arrow", color: edgeFocus, size: 2.4, zIndex: 1 };
        return { ...attrs, color: edgeFaded, label: undefined };
      },
    });
    renderer.on("enterNode", ({ node }) => alSenalar(node));
    renderer.on("leaveNode", () => alSenalar(null));
    renderer.on("clickNode", ({ node }) => alElegir(node));
    renderer.on("clickStage", alVaciar);
    // Solo se anima mientras el grafo está en pantalla.
    io = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      if (onScreen) start();
    });
    io.observe(el);
    start();
    alListo(renderer);
  });
  return {
    grafo: g,
    limpiar() {
      cancelled = true;
      cancelAnimationFrame(raf);
      io?.disconnect();
      flujo?.getContext("2d")?.clearRect(0, 0, flujo.width, flujo.height);
      renderer?.kill();
    },
  };
}

interface Encuadre {
  data: GraphData;
  capas: boolean;
  visibles: Set<string>;
  /** Layout del filtro actual (claveLayout). */
  clave: string;
  plan: boolean;
  comparando: boolean;
  /** Pantalla completa o presentación: el alto lo pone el CSS. */
  altoLibre: boolean;
  letra: number;
}

/** Coloca los nodos, fija el encuadre y devuelve el alto del lienzo en teléfono (null: el del CSS; undefined: sin nodos, no se toca). */
export function encuadrarDibujo(r: Sigma, g: Graph, el: HTMLElement, { data, capas, visibles, clave, plan, comparando, altoLibre, letra }: Encuadre): number | null | undefined {
  const narrow = isNarrow(el);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const n of data.nodes) {
    let xy = (capas && n.pos?.[`capas:${clave}`]) || n.pos?.[clave];
    // Girado, las filas pasan a ser horizontales: se separan más porque el teléfono es angosto y las etiquetas
    // van a la derecha de cada nodo.
    if (xy && capas && narrow) xy = [xy[1] * 4, -xy[0]];
    g.mergeNodeAttributes(n.id, { x: xy ? xy[0] : n.x, y: xy ? xy[1] : n.y });
    if (!visibles.has(n.id)) continue;
    const { x, y } = g.getNodeAttributes(n.id);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  // El alto fijado para otro ancho o antes de la pantalla completa no cuenta: se mide el del CSS.
  const escenario = el.parentElement;
  const fijado = escenario?.style.height ?? "";
  if (escenario) escenario.style.height = "";
  const altoCss = el.clientHeight;
  if (escenario) escenario.style.height = fijado;
  const alto = narrow && !altoLibre ? altoPocos(visibles.size, innerHeight * 0.62) : altoCss;
  const vista = encuadrarPocos(
    data.nodes.filter((n) => visibles.has(n.id)).map((n) => {
      const { x, y, size, label } = g.getNodeAttributes(n.id);
      return { id: n.id, x, y, size, label: n.soloPlan ? `${label} (plan)` : comparando ? `${label}  ` : label };
    }),
    { ancho: el.clientWidth, alto, padding: capas ? PADDING_CAPAS : 30, letra },
  );
  if (vista) {
    for (const [id, [x, y]] of vista.posiciones) g.mergeNodeAttributes(id, { x, y });
    r.setCustomBBox(vista.caja);
    return narrow && !altoLibre ? alto : null;
  }
  if (Number.isFinite(x0)) {
    // Con el plan se abre el encuadre (más a la derecha, donde van las etiquetas, y arriba/abajo por la banda plan).
    const mx = plan ? (x1 - x0 || 1) * 0.02 : 0;
    const my = plan ? (y1 - y0 || 1) * 0.12 : 0;
    r.setCustomBBox({ x: [x0 - mx * 0.5, x1 + mx * 1.5], y: [y0 - my, y1 + my] });
    if (!narrow) return null;
    const aspect = (y1 - y0 || 1) / (x1 - x0 || 1);
    // Tope de 62 % del alto: deja lugar a la tarjeta del recorrido y a la barra del navegador.
    const altoFijo = Math.round(Math.min(innerHeight * 0.62, Math.max(340, el.clientWidth * aspect * 1.1 + 60)));
    if (capas) {
      // Sigma escala igual a lo ancho y a lo alto: con filas de muchos nodos quedarían todas pegadas. Se separan hasta
      // ocupar el alto del lienzo.
      const margen = 2 * PADDING_CAPAS;
      const estirar = (Math.max(1, (altoLibre ? altoCss : altoFijo) - margen) / Math.max(1, el.clientWidth - margen)) / aspect;
      if (estirar > 1) {
        for (const n of data.nodes) g.mergeNodeAttributes(n.id, { y: y0 + (g.getNodeAttribute(n.id, "y") - y0) * estirar });
        r.setCustomBBox({ x: [x0 - mx * 0.5, x1 + mx * 1.5], y: [y0 - my * estirar, y0 + (y1 - y0 + my) * estirar] });
      }
    }
    return altoFijo;
  }
  return undefined;
}
