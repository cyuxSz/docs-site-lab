// Lo que el grafo dibuja en canvas propios, aparte del mapa principal: el minimapa y la imagen PNG.
import type Graph from "graphology";
import type Sigma from "sigma";
import { encuadre, esquinaLibre, aMinimapa, aGrafo, rectVista, type Encuadre } from "./minimapa.ts";

const MINI_W = 160;
const MINI_H = 110;
const ANCHO_LETRA = 7; // px por letra del nombre de un nodo, a 12 px

// Oscuro por defecto (como vanttec.com); <html data-theme="light"> pide el claro.
export const isDark = () => document.documentElement.dataset.theme !== "light";
// Colores del proyecto (Base.astro los pone en <body> como --accent y --p-warm); sin ellos, los del portal.
export const cssVar = (name: string, fallback: string) => getComputedStyle(document.body).getPropertyValue(name).trim() || fallback;

// Dibuja el minimapa y lo mantiene al día con la cámara; un solo rAF pendiente. Devuelve el encuadre usado y la limpieza.
export function montarMinimapa(r: Sigma, g: Graph, cv: HTMLCanvasElement, el: HTMLElement, visibleIds: { has(id: string): boolean }) {
  const pts: { x: number; y: number; radio: number; texto: number; color: string }[] = [];
  g.forEachNode((id, a) => {
    if (visibleIds.has(id)) pts.push({ x: a.x, y: a.y, radio: a.size, texto: String(a.label ?? "").length * ANCHO_LETRA, color: a.color });
  });
  const t = encuadre(pts, MINI_W, MINI_H, 8);
  // El sitio se elige con la vista inicial, no con la actual: así no salta al mover el grafo.
  const cameraState = { x: 0.5, y: 0.5, ratio: 1, angle: 0 };
  cv.dataset.esquina = esquinaLibre(
    pts.map((p) => ({ ...r.graphToViewport(p, { cameraState }), radio: p.radio, texto: p.texto })),
    { ancho: el.clientWidth, alto: el.clientHeight },
    { ancho: cv.offsetWidth, alto: cv.offsetHeight },
  );
  const dpr = Math.min(devicePixelRatio || 1, 2);
  cv.width = MINI_W * dpr;
  cv.height = MINI_H * dpr;
  let frame = 0;
  const draw = () => {
    frame = 0;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, MINI_W, MINI_H);
    for (const p of pts) {
      const [px, py] = aMinimapa(t, p.x, p.y);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(px, py, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    const a = r.viewportToGraph({ x: 0, y: 0 });
    const b = r.viewportToGraph({ x: el.clientWidth, y: el.clientHeight });
    const v = rectVista(t, { x0: a.x, y0: a.y, x1: b.x, y1: b.y }, MINI_W, MINI_H);
    ctx.strokeStyle = cssVar("--accent", "#49c1d2");
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.fillRect(v.x, v.y, v.w, v.h);
    ctx.globalAlpha = 1;
    ctx.strokeRect(v.x + 0.75, v.y + 0.75, Math.max(0, v.w - 1.5), Math.max(0, v.h - 1.5));
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(draw);
  };
  r.getCamera().on("updated", schedule);
  schedule();
  const limpiar = () => {
    r.getCamera().off("updated", schedule);
    cancelAnimationFrame(frame);
  };
  return { encuadre: t, limpiar };
}

// Lleva la cámara al punto del grafo que se tocó en el minimapa.
export function moverDesdeMinimapa(r: Sigma, t: Encuadre, e: { currentTarget: HTMLCanvasElement; clientX: number; clientY: number }) {
  const box = e.currentTarget.getBoundingClientRect();
  const [gx, gy] = aGrafo(t, ((e.clientX - box.left) * MINI_W) / (box.width || MINI_W), ((e.clientY - box.top) * MINI_H) / (box.height || MINI_H));
  const f = r.viewportToFramedGraph(r.graphToViewport({ x: gx, y: gy }));
  r.getCamera().setState({ x: f.x, y: f.y });
}

// PNG: se redibuja y, en el mismo turno (antes de que el navegador limpie el búfer de WebGL), se combinan las capas
// de Sigma sobre el fondo del tema. Se descarga con un blob: local, sin red.
export function exportarPng(r: Sigma, archivo: string) {
  r.refresh({ skipIndexation: true });
  const layers = Object.entries(r.getCanvases()).filter(([name]) => name !== "mouse");
  const first = layers[0]?.[1];
  if (!first) return;
  const out = document.createElement("canvas");
  out.width = first.width;
  out.height = first.height;
  const ctx = out.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = cssVar("--surface", isDark() ? "#0a1646" : "#ffffff");
  ctx.fillRect(0, 0, out.width, out.height);
  for (const [, canvas] of layers) ctx.drawImage(canvas, 0, 0, out.width, out.height);
  out.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = archivo;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, "image/png");
}
