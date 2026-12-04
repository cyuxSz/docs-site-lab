// Lote diag-mermaid-animado, ruta de la wiki: `renderMermaid({ cargar })` deja cada flowchart con sus chispas, también
// al redibujar por cambio de tema. El contrato de `ponerChispas` está en diag-mermaid-animado.test.mjs.
// renderMermaid usa los globales del navegador, así que este archivo los pone en globalThis (cada archivo de test corre
// en su propio proceso).
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, mensaje, ms = 1500) {
  const fin = Date.now() + ms;
  for (;;) {
    const v = cond();
    if (v) return v;
    if (Date.now() > fin) assert.fail(`no ocurrió a tiempo: ${mensaje}`);
    await pausa(5);
  }
}
const SVG = "http://www.w3.org/2000/svg";
const cadena = (n) => "flowchart TD\n" + Array.from({ length: n }, (_, i) => `  N${i}-->N${i + 1}`).join("\n") + "\n";
const SECUENCIA = "sequenceDiagram\n  Ana->>Luis: hola\n  Luis-->>Ana: qué tal\n";

const win = new JSDOM('<!doctype html><html><head></head><body><article class="prose"></article></body></html>', { url: "https://docs.example/uuv/guia/" }).window;
const observadores = [];
win.IntersectionObserver = class {
  constructor(cb) {
    this.cb = cb;
    this.objetivos = new Set();
    observadores.push(this);
  }
  observe(el) {
    this.objetivos.add(el);
  }
  unobserve(el) {
    this.objetivos.delete(el);
  }
  disconnect() {
    this.objetivos.clear();
  }
};
for (const nombre of ["window", "document", "IntersectionObserver", "MutationObserver", "getComputedStyle", "HTMLElement", "Node"]) {
  Object.defineProperty(globalThis, nombre, { configurable: true, writable: true, value: nombre === "window" ? win : win[nombre] });
}
globalThis.getComputedStyle = (el) => win.getComputedStyle(el);

const el = (nombre, atributos, padre) => {
  const nodo = win.document.createElementNS(SVG, nombre);
  for (const [k, v] of Object.entries(atributos)) nodo.setAttribute(k, v);
  padre?.append(nodo);
  return nodo;
};
const reg = { runs: 0 };
const api = {
  initialize() {},
  // Un flowchart con tantas aristas como «-->» tenga la fuente; lo demás, un SVG de secuencia con dos trazos.
  async run({ nodes }) {
    reg.runs++;
    for (const n of [...nodes]) {
      if (n.getAttribute("data-processed")) continue;
      n.setAttribute("data-processed", "true");
      const fuente = n.textContent;
      const esFlowchart = /^\s*(graph|flowchart)\b/.test(fuente);
      const svg = el("svg", { viewBox: "0 0 200 100", "aria-roledescription": esFlowchart ? "flowchart-v2" : "sequence" });
      const grupo = el("g", { class: "edgePaths" }, el("g", { class: "root" }, svg));
      const total = esFlowchart ? fuente.split("-->").length - 1 : 2;
      for (let i = 0; i < total; i++) {
        el("path", { d: `M0,${i}L100,${i}`, class: esFlowchart ? "edge-thickness-normal edge-pattern-solid flowchart-link" : "messageLine0", "marker-end": "url(#punta)" }, grupo);
      }
      n.replaceChildren(svg);
    }
  },
};
function bloqueEn(padre, fuente) {
  const pre = win.document.createElement("pre");
  const code = win.document.createElement("code");
  code.className = "language-mermaid";
  code.textContent = fuente;
  pre.append(code);
  padre.append(pre);
  return pre;
}
const svgs = () => [...win.document.querySelectorAll(".mermaid > svg")];
const cuentas = () => svgs().map((s) => s.querySelectorAll(".chispa").length);
const retardos = (svg) => [...svg.querySelectorAll(".chispa")].map((c) => Number.parseFloat(c.style.getPropertyValue("--chispa-retardo")));

test("C5: en la wiki, renderMermaid deja cada flowchart con sus chispas y las repone al redibujar por cambio de tema", async () => {
  const { renderMermaid } = await import("../src/scripts/mermaid.ts");
  const articulo = win.document.querySelector("article");
  const pres = [bloqueEn(articulo, cadena(3)), bloqueEn(articulo, SECUENCIA), bloqueEn(articulo, cadena(20)), bloqueEn(articulo, cadena(16))];

  renderMermaid({ cargar: async () => api });
  assert.equal(observadores.length, 1);
  observadores[0].cb([{ target: pres[0], isIntersecting: true }], observadores[0]);
  await hasta(() => svgs().length === 4 && win.document.querySelectorAll(".zoom-open").length === 4, "se dibujan los cuatro diagramas");
  assert.deepEqual(cuentas(), [3, 0, 0, 16], "3 aristas animadas; secuencia y 20 aristas, estáticos; 16 todavía se anima");
  retardos(svgs()[0]).forEach((r, i) => assert.ok(Math.abs(r - i * 1.6) < 1e-6, `turno de la arista ${i}: ${r}`));
  for (const c of win.document.querySelectorAll(".chispa")) {
    assert.equal(c.getAttribute("aria-hidden"), "true");
    assert.equal(c.getAttribute("pathLength"), "100");
    assert.equal(c.getAttribute("class"), "chispa");
    assert.equal(c.hasAttribute("marker-end"), false);
    assert.equal(c.previousElementSibling.getAttribute("d"), c.getAttribute("d"), "va detrás de su arista, con el mismo trazado");
  }
  assert.equal(win.document.querySelectorAll("button").length, 4, "sin controles nuevos");

  for (const tema of ["light", "dark"]) {
    const viejos = svgs();
    const antes = reg.runs;
    win.document.documentElement.dataset.theme = tema;
    await hasta(() => reg.runs > antes && svgs().length === 4 && svgs().every((s, i) => s !== viejos[i]), `SVG nuevos con el tema ${tema}`);
    await hasta(() => win.document.querySelectorAll(".zoom-open").length === 4, "botones tras redibujar");
    assert.deepEqual(cuentas(), [3, 0, 0, 16], `tema ${tema}: las mismas chispas, sin duplicados`);
    assert.equal(win.document.querySelectorAll(".chispa").length, 19);
  }
});
