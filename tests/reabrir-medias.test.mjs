// diag-disenador-reabrir, hallazgos MEDIA: etiqueta de un cable recto que salta capa sin montar sobre cajas, y SVG del diseñador con ancho natural.
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const { parsearFlujo, construirFlujo } = await import("../src/lib/flujo.ts");
const { dibujarMermaidTexto } = await import("../src/scripts/mermaid.ts");
const { fijarAnchoNatural } = await import("../src/lib/mermaid-disenador-ui.ts");

test("la etiqueta de un cable recto que salta una capa no monta sobre ninguna caja", () => {
  const win = new JSDOM("<!doctype html><body></body>").window;
  const doc = win.document;
  const datos = parsearFlujo("A -> B\nB -> C\nA -> C: salto\nA -> D\nD -> C");
  assert.ok(datos);
  const svg = construirFlujo(doc, datos);
  const cajas = [...svg.querySelectorAll("g.flujo-caja rect")].map((r) => ({ x: +r.getAttribute("x"), y: +r.getAttribute("y"), w: +r.getAttribute("width"), h: +r.getAttribute("height") }));
  const t = [...svg.querySelectorAll("text")].find((e) => e.textContent === "salto");
  assert.ok(t, "hay etiqueta");
  const cable = [...svg.querySelectorAll("path")].map((p) => (p.getAttribute("d") ?? "").match(/-?\d+(\.\d+)?/g)?.map(Number)).find((n) => n && n.length >= 8 && n[1] === n[7] && n[6] - n[0] > 100);
  assert.ok(cable, "el cable A -> C sale recto (misma y en origen y destino)");
  const x = +t.getAttribute("x"), y = +t.getAttribute("y");
  const w = "salto".length * 7; // aproximación del ancho
  const anc = t.getAttribute("text-anchor");
  const x0 = anc === "middle" ? x - w / 2 : anc === "end" ? x - w : x;
  const r = { x: x0, y: y - 11, w, h: 13 };
  for (const b of cajas) {
    const choca = r.x < b.x + b.w && b.x < r.x + r.w && r.y < b.y + b.h && b.y < r.y + r.h;
    assert.ok(!choca, `la etiqueta (${JSON.stringify(r)}) toca la caja ${JSON.stringify(b)}`);
  }
});

function dibujaFalso(doc) {
  return {
    initialize() {},
    async run({ nodes = [] } = {}) {
      for (const n of nodes) {
        const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("width", "100%");
        svg.setAttribute("viewBox", "0 0 1200 200");
        svg.style.maxWidth = "1200px";
        n.replaceChildren(svg);
      }
    },
  };
}

test("el SVG del diseñador conserva su ancho natural para desplazarse dentro de la vista", async () => {
  const doc = new JSDOM("<!doctype html><body><div id='d'></div></body>").window.document;
  const destino = doc.getElementById("d");
  assert.equal(await dibujarMermaidTexto(destino, "flowchart LR\nA-->B", { cargar: async () => dibujaFalso(doc) }), true);
  fijarAnchoNatural(destino);
  const svg = destino.querySelector("svg");
  assert.equal(svg.style.maxWidth, "none");
  assert.equal(svg.style.width, "1200px");
});

test("una figura del editor visual no recibe max-width none en línea", async () => {
  const doc = new JSDOM("<!doctype html><body><figure id='f'></figure></body>").window.document;
  const fig = doc.getElementById("f");
  assert.equal(await dibujarMermaidTexto(fig, "flowchart LR\nA-->B", { cargar: async () => dibujaFalso(doc) }), true);
  assert.notEqual(fig.querySelector("svg").style.maxWidth, "none");
});
