// Minimapa y PNG del grafo con un Sigma y un canvas de mentira: qué se dibuja, a dónde va la cámara y qué se descarga.
import { test } from "node:test";
import assert from "node:assert/strict";
import { exportarPng, montarMinimapa, moverDesdeMinimapa } from "../src/lib/grafo-lienzo.ts";
import { aMinimapa, esquinaLibre, rectVista } from "../src/lib/minimapa.ts";

function entorno(t) {
  const puestos = [];
  const poner = (k, v) => {
    const antes = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
    puestos.push(() => (antes ? Object.defineProperty(globalThis, k, antes) : delete globalThis[k]));
  };
  t.after(() => puestos.reverse().forEach((f) => f()));
  return poner;
}

const lienzo = (extra = {}) => {
  const trazos = [];
  const ctx = new Proxy({}, { get: (o, k) => o[k] ?? ((...a) => trazos.push([k, ...a])), set: (o, k, v) => ((o[k] = v), true) });
  return { trazos, ctx, width: 0, height: 0, getContext: () => ctx, dataset: {}, offsetWidth: 160, offsetHeight: 110, ...extra };
};

const GRAFO = { forEachNode: (f) => [["a", 0, 0], ["b", 100, 50], ["oculto", 900, 900]].forEach(([id, x, y]) => f(id, { x, y, size: 4, color: "#123456" })) };

test("minimapa: pinta solo lo visible, junta los avisos de la cámara en un cuadro y al limpiar deja de escuchar", (t) => {
  const poner = entorno(t);
  const cuadros = new Map();
  let n = 0;
  poner("requestAnimationFrame", (f) => (cuadros.set(++n, f), n));
  poner("cancelAnimationFrame", (id) => cuadros.delete(id));
  poner("devicePixelRatio", 3);
  poner("document", { body: {} });
  poner("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  const oyentes = new Set();
  let estado = null;
  const camara = { on: (_, f) => oyentes.add(f), off: (_, f) => oyentes.delete(f), setState: (s) => (estado = s) };
  const r = { getCamera: () => camara, viewportToGraph: (p) => p, graphToViewport: (p) => ({ x: p.x * 2, y: p.y * 2 }), viewportToFramedGraph: (p) => ({ x: p.x + 7, y: p.y + 9 }) };
  const cv = lienzo();
  const { encuadre, limpiar } = montarMinimapa(r, GRAFO, cv, { clientWidth: 100, clientHeight: 50 }, new Set(["a", "b"]));

  assert.deepEqual([cv.width, cv.height], [320, 220], "la densidad se limita a 2");
  for (const f of oyentes) { f(); f(); }
  assert.equal(cuadros.size, 1, "un solo cuadro pendiente");
  const [id, dibujar] = [...cuadros][0];
  cuadros.delete(id);
  dibujar();
  assert.equal(cv.trazos.filter(([k]) => k === "arc").length, 2, "el nodo oculto no se pinta");
  assert.equal(cv.trazos.filter(([k]) => k === "strokeRect").length, 1, "marca la vista actual");
  const puntos = cv.trazos.filter(([k]) => k === "arc").map(([, x, y]) => [x, y]);
  assert.deepEqual(puntos, [aMinimapa(encuadre, 0, 0), aMinimapa(encuadre, 100, 50)].map(([x, y]) => [x, y]), "cada nodo en su sitio");
  const vista = rectVista(encuadre, { x0: 0, y0: 0, x1: 100, y1: 50 }, 160, 110);
  assert.deepEqual(cv.trazos.find(([k]) => k === "strokeRect").slice(1, 3), [vista.x + 0.75, vista.y + 0.75]);

  // El canvas se muestra al doble de tamaño y desplazado: el toque se convierte igual.
  const [px, py] = aMinimapa(encuadre, 100, 50);
  const tocado = { getBoundingClientRect: () => ({ left: 10, top: 20, width: 320, height: 220 }) };
  moverDesdeMinimapa(r, encuadre, { currentTarget: tocado, clientX: 10 + px * 2, clientY: 20 + py * 2 });
  assert.ok(Math.abs(estado.x - 207) < 1e-6 && Math.abs(estado.y - 109) < 1e-6, "pasa por las dos conversiones de Sigma");

  for (const f of oyentes) f();
  limpiar();
  assert.equal(cuadros.size, 0);
  assert.equal(oyentes.size, 0);
});

test("PNG: redibuja antes de copiar, junta las capas sin la del ratón y descarga con el nombre pedido", (t) => {
  const poner = entorno(t);
  const pasos = [];
  const salida = lienzo({ toBlob: (f, tipo) => { pasos.push(tipo); f({}); } });
  const enlace = { click: () => pasos.push(`clic ${enlace.download} ${enlace.href}`), remove: () => pasos.push("quitar") };
  poner("document", { body: { append: () => {} }, documentElement: { dataset: { theme: "light" } }, createElement: (k) => (k === "a" ? enlace : salida) });
  poner("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  poner("setTimeout", (f) => f());
  t.mock.method(URL, "createObjectURL", () => "blob:prueba");
  t.mock.method(URL, "revokeObjectURL", (u) => pasos.push(`soltar ${u}`));
  const nodos = { width: 300, height: 200 };
  const etiquetas = { width: 300, height: 200 };
  const capas = { nodes: nodos, labels: etiquetas, mouse: {} };
  exportarPng({ refresh: () => pasos.push("refresh"), getCanvases: () => (pasos.push("capas"), capas) }, "uuv-grafo.png");

  assert.deepEqual(pasos, ["refresh", "capas", "image/png", "clic uuv-grafo.png blob:prueba", "quitar", "soltar blob:prueba"]);
  assert.deepEqual([salida.width, salida.height, salida.ctx.fillStyle], [300, 200, "#ffffff"]);
  assert.deepEqual(salida.trazos.map(([k, c]) => (k === "drawImage" ? c : k)), ["fillRect", nodos, etiquetas]);
});

test("minimapa: va a la esquina donde tapa menos nodos y, si empatan, abajo a la derecha", () => {
  const lienzo = { ancho: 800, alto: 500 }, mini = { ancho: 160, alto: 110 };
  const nodo = (x, y) => ({ x, y, radio: 5 });
  const abajo = nodo(700, 450), arriba = nodo(700, 50), izquierda = nodo(50, 50);
  assert.equal(esquinaLibre([nodo(400, 250)], lienzo, mini), "");
  assert.equal(esquinaLibre([abajo], lienzo, mini), "arriba");
  assert.equal(esquinaLibre([abajo, arriba], lienzo, mini), "izquierda");
  assert.equal(esquinaLibre([abajo, arriba, izquierda], lienzo, mini), "", "empate");
  assert.equal(esquinaLibre([{ ...nodo(560, 450), texto: 80 }], lienzo, mini), "arriba", "el nombre también cuenta");
  assert.equal(esquinaLibre([{ ...nodo(560, 450), texto: 40 }], lienzo, mini), "");
  assert.equal(esquinaLibre([nodo(627, 450)], lienzo, mini), "arriba", "basta con que tape el borde del nodo");
});
