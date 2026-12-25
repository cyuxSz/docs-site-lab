// Dibujo del grafo sin navegador: Sigma de mentira para comprobar qué se pinta, los avisos, la limpieza y el encuadre.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const { outputFiles } = await build({
  stdin: { contents: `import * as D from "./src/lib/grafo-dibujo.ts"; window.D = D;`, resolveDir: RAIZ, loader: "ts" },
  bundle: true, write: false, format: "iife", platform: "browser",
  plugins: [{
    name: "sigma-de-mentira",
    setup(b) {
      b.onResolve({ filter: /^sigma$/ }, () => ({ path: "sigma", namespace: "falso" }));
      b.onLoad({ filter: /.*/, namespace: "falso" }, () => ({
        contents: `export default class { constructor(g, el, op) { this.op = op; this.ev = {}; window.sigmas.push(this); }
          on(n, f) { this.ev[n] = f; } kill() { this.muerto = true; } setCustomBBox(c) { this.caja = c; } }`,
      }));
    },
  }],
});

const nodo = (id, extra = {}) => ({ id, label: id, group: "control", kind: "node", configs: [], status: "ok", x: 0, y: 0, size: 10, ...extra });
const DATOS = {
  nodes: [nodo("a"), nodo("b", { x: 1 }), nodo("c", { x: 2 }), nodo("futuro", { x: 3, soloPlan: true })],
  edges: [],
  flowEdges: [{ source: "a", target: "b", label: "/orden" }, { source: "b", target: "c", label: "/fuerza" }],
  planFlowEdges: [{ source: "c", target: "futuro", label: "/meta" }],
};

async function montar(t, cambios = {}) {
  const { window } = new JSDOM("<main></main>", { runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => window.close());
  const vigias = [];
  window.sigmas = [];
  window.matchMedia = () => ({ matches: true });
  window.IntersectionObserver = class { constructor() { vigias.push(this); } observe() {} disconnect() { this.fin = true; } };
  window.eval(outputFiles[0].text);
  const vivo = { visibles: new Set(["a", "b", "c", "futuro"]), pocos: false, plan: false, lados: null, resalte: null, contexto: new Set(), foco: null, ...cambios };
  const avisos = [];
  const dibujo = window.D.montarDibujo({
    data: DATOS, capas: true, projectId: "uuv", el: window.document.querySelector("main"), flujo: null,
    nodeById: new Map(DATOS.nodes.map((n) => [n.id, n])), groupColor: new Map([["control", "#123456"]]), vivo: () => vivo,
    alSenalar: (id) => avisos.push(["señalar", id]), alElegir: (id) => avisos.push(["elegir", id]),
    alVaciar: () => avisos.push(["vaciar"]), alListo: () => avisos.push(["listo"]),
  });
  await new Promise((r) => setTimeout(r, 0));
  const s = window.sigmas[0];
  const pinta = (id) => s.op.nodeReducer(id, dibujo.grafo.getNodeAttributes(id));
  const pintaArista = (id) => s.op.edgeReducer(id, dibujo.grafo.getEdgeAttributes(id));
  return { window, vivo, avisos, dibujo, s, pinta, pintaArista, vigias };
}

test("dibujo: los filtros ocultan sin volver a crear Sigma y el foco resalta su vecindario", async (t) => {
  const { window, vivo, pinta, pintaArista } = await montar(t);
  assert.equal(pinta("a").color, "#123456");
  assert.equal(pintaArista("e0").label, undefined);
  vivo.visibles = new Set(["a", "b"]);
  assert.equal(pinta("c").hidden, true);
  assert.equal(pintaArista("e1").hidden, true, "sin uno de sus extremos la conexión no se ve");
  vivo.visibles = new Set(["a", "b", "c"]);
  vivo.foco = "a";
  assert.equal(pinta("a").highlighted, true);
  assert.equal(pinta("b").forceLabel, true);
  assert.notEqual(pinta("c").color, "#123456", "lo lejano se atenúa");
  assert.equal(pintaArista("e0").label, "/orden");
  assert.equal(window.sigmas.length, 1);
});

test("dibujo: plan, comparación, camino y contexto", async (t) => {
  const { vivo, pinta, pintaArista } = await montar(t);
  assert.equal(pintaArista("p0").hidden, true, "el plan empieza oculto");
  vivo.plan = true;
  vivo.foco = "futuro";
  assert.match(pintaArista("p0").label, /^plan · /);
  assert.equal(pinta("futuro").label, "futuro (plan)");
  vivo.foco = null;
  vivo.lados = new Map([["a", "a"]]);
  assert.match(pinta("a").label, /^\S+ a$/);
  vivo.lados = null;
  vivo.resalte = { nodos: new Set(["a", "b"]), aristas: new Set(["a>b"]) };
  assert.equal(pinta("a").highlighted, true);
  assert.equal(pinta("c").highlighted, undefined);
  assert.equal(pintaArista("e0").size, 3);
  vivo.resalte = null;
  vivo.contexto = new Set(["c"]);
  assert.equal(pinta("c").label, "");
  assert.equal(pinta("c").size, 7);
});

test("dibujo: avisa de cada gesto y al limpiar suelta Sigma y el vigía de pantalla", async (t) => {
  const { avisos, s, dibujo, vigias } = await montar(t);
  s.ev.enterNode({ node: "a" });
  s.ev.leaveNode({});
  s.ev.clickNode({ node: "b" });
  s.ev.clickStage({});
  assert.deepEqual(avisos, [["listo"], ["señalar", "a"], ["señalar", null], ["elegir", "b"], ["vaciar"]]);
  dibujo.limpiar();
  assert.equal(s.muerto, true);
  assert.equal(vigias[0].fin, true);
});

test("dibujo: el encuadre fija el alto solo en teléfono y sin nodos no toca nada", async (t) => {
  const { window, s, dibujo } = await montar(t);
  const el = window.document.querySelector("main");
  const medir = (ancho, alto) => Object.defineProperties(el, { clientWidth: { value: ancho, configurable: true }, clientHeight: { value: alto, configurable: true } });
  const pedir = (extra) => window.D.encuadrarDibujo(s, dibujo.grafo, el, { data: DATOS, capas: true, visibles: new Set(["a", "b", "c"]), clave: "all", plan: false, comparando: false, altoLibre: false, letra: 14, ...extra });
  medir(1000, 600);
  assert.equal(pedir(), null);
  assert.ok(s.caja);
  medir(360, 600);
  assert.ok(pedir() >= 300);
  assert.equal(pedir({ altoLibre: true }), null, "en pantalla completa manda el CSS");
  assert.equal(pedir({ visibles: new Set() }), undefined);
});
