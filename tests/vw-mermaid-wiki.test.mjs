// Lote vw-mermaid-hw, criterio 8: la wiki no cambia. `renderMermaid()` sigue buscando en todo el documento, cargando Mermaid
// al entrar en pantalla y dejando los diagramas como hasta ahora. Lo único nuevo es que la carga es inyectable
// (`renderMermaid({ cargar })`) para poder probarlo aquí con un doble; sin argumentos sigue usando import("mermaid").
// renderMermaid usa los globales del navegador, así que este archivo los pone en globalThis (cada archivo de test corre
// en su propio proceso).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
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
const A = "graph LR\n  A-->B\n";
const B = "sequenceDiagram\n  Ana->>Luis: hola\n";
const INVALIDO = "graph LR\n  INVALIDO -->\n";

const win = new JSDOM('<!doctype html><html><head></head><body><article class="prose"></article><aside></aside></body></html>', { url: "https://docs.example/uuv/guia/" }).window;
const observadores = [];
win.IntersectionObserver = class {
  constructor(cb, opciones) {
    this.cb = cb;
    this.opciones = opciones;
    this.objetivos = new Set();
    this.desconectado = 0;
    observadores.push(this);
  }
  observe(el) {
    this.objetivos.add(el);
  }
  unobserve(el) {
    this.objetivos.delete(el);
  }
  disconnect() {
    this.desconectado++;
    this.objetivos.clear();
  }
};
for (const nombre of ["window", "document", "IntersectionObserver", "MutationObserver", "getComputedStyle", "HTMLElement", "Node"]) {
  Object.defineProperty(globalThis, nombre, { configurable: true, writable: true, value: nombre === "window" ? win : win[nombre] });
}
globalThis.getComputedStyle = (el) => win.getComputedStyle(el);

const reg = { cargas: 0, init: [], runs: [] };
const api = {
  initialize(conf) {
    reg.init.push(conf);
  },
  async run({ nodes }) {
    const lista = [...nodes];
    reg.runs.push(lista.map((n) => n.textContent));
    for (const n of lista) {
      if (n.getAttribute("data-processed")) continue;
      n.setAttribute("data-processed", "true");
      if (/INVALIDO/.test(n.textContent)) continue;
      const svg = win.document.createElementNS(SVG, "svg");
      svg.setAttribute("viewBox", "0 0 200 100");
      svg.setAttribute("data-fuente", n.textContent);
      n.replaceChildren(svg);
    }
  },
};
const cargar = async () => {
  reg.cargas++;
  return api;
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

test("C8: la página de la wiki sigue llamando a renderMermaid() y los estilos de .mermaid siguen en global.css", () => {
  const pagina = leer("src/pages/[project]/[...slug].astro");
  assert.match(pagina, /import \{ renderMermaid \} from "\.\.\/\.\.\/scripts\/mermaid";/);
  assert.match(pagina, /renderMermaid\(\)/);
  const css = leer("src/styles/global.css");
  assert.match(css, /\.prose \.mermaid \{ display: flex;/);
  assert.match(css, /\.prose \.mermaid \{ position: relative; cursor: zoom-in; \}/);
  assert.match(css, /\.prose pre:has\(> code\.language-mermaid\) \{/);
});

test("C8: renderMermaid({ cargar }) se comporta como hasta ahora: todo el documento, carga al entrar en pantalla, botón, tema y diagrama inválido", async () => {
  const { renderMermaid } = await import("../src/scripts/mermaid.ts");
  const articulo = win.document.querySelector("article");
  const lateral = win.document.querySelector("aside");
  const pres = [bloqueEn(articulo, A), bloqueEn(articulo, INVALIDO), bloqueEn(lateral, B)];
  const otro = win.document.createElement("pre");
  otro.innerHTML = '<code class="language-js">const x = 1;</code>';
  articulo.append(otro);

  renderMermaid({ cargar });
  await pausa(40);
  assert.equal(reg.cargas, 0, "no se carga hasta entrar en pantalla");
  assert.equal(observadores.length, 1, "un IntersectionObserver");
  assert.equal(observadores[0].opciones?.rootMargin, "200px");
  assert.deepEqual([...observadores[0].objetivos], pres, "se observan todos los bloques del documento");

  observadores[0].cb([{ target: pres[0], isIntersecting: false }], observadores[0]);
  await pausa(20);
  assert.equal(reg.cargas, 0, "una entrada que no intersecta no carga nada");

  observadores[0].cb([{ target: pres[0], isIntersecting: true }], observadores[0]);
  await hasta(() => reg.runs.length === 1 && win.document.querySelectorAll(".mermaid svg").length === 2, "se dibujan los diagramas válidos");
  await hasta(() => win.document.querySelectorAll(".zoom-open").length === 2, "botones");
  assert.equal(reg.cargas, 1);
  assert.equal(observadores[0].desconectado, 1, "el observador se desconecta al cargar");
  assert.deepEqual(reg.runs[0], [A, INVALIDO, B], "los tres bloques van a Mermaid en un solo run, con su fuente como texto");
  assert.equal(win.document.querySelectorAll("pre > code.language-mermaid").length, 0, "los tres <pre> se sustituyen");
  const cajas = [...win.document.querySelectorAll("div.mermaid")];
  assert.equal(cajas.length, 3);
  assert.equal(cajas[0].parentElement, articulo);
  assert.equal(cajas[2].parentElement, lateral);
  // Como hasta ahora: el inválido queda como div.mermaid con su texto, sin SVG y sin botón.
  assert.equal(cajas[1].querySelector("svg"), null);
  assert.equal(cajas[1].querySelector(".zoom-open"), null);
  assert.equal(cajas[1].textContent, INVALIDO);
  for (const caja of [cajas[0], cajas[2]]) {
    const b = caja.querySelector("button.zoom-open");
    assert.equal(b.textContent, "⤢ Ampliar");
    assert.equal(b.getAttribute("type"), "button");
    assert.equal(b.getAttribute("aria-label"), "Ver el diagrama a pantalla completa");
  }
  assert.equal(win.document.querySelectorAll("pre > code.language-js").length, 1);
  const conf = reg.init.at(-1);
  assert.equal(conf.securityLevel, "strict");
  assert.equal(conf.theme, "base");
  assert.equal(conf.startOnLoad, false);
  assert.equal(conf.themeVariables.darkMode, true);

  win.document.documentElement.dataset.theme = "light";
  await hasta(() => reg.runs.length === 2, "se redibuja al cambiar de tema");
  await hasta(() => win.document.querySelectorAll(".mermaid svg").length === 2, "SVG tras el cambio de tema");
  assert.deepEqual(reg.runs[1], [A, INVALIDO, B], "se redibujan los mismos tres nodos desde su fuente");
  assert.equal(reg.init.at(-1).themeVariables.darkMode, false);
  assert.equal(win.document.querySelectorAll(".zoom-open").length, 2, "un botón por diagrama tras redibujar");
  assert.deepEqual([...win.document.querySelectorAll("div.mermaid")], cajas, "los mismos nodos");
});
