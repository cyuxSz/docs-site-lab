// diag-disenador-reabrir, hallazgos MEDIA: etiqueta de un cable recto que salta capa sin montar sobre cajas, y SVG del diseñador con ancho natural.
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const { parsearFlujo, construirFlujo } = await import("../src/lib/flujo.ts");
const { dibujarMermaidTexto } = await import("../src/scripts/mermaid.ts");

test("la etiqueta de un cable recto que salta una capa no monta sobre ninguna caja", () => {
  const win = new JSDOM("<!doctype html><body></body>").window;
  const doc = win.document;
  const datos = parsearFlujo("A -> B\nB -> C\nA -> C: salto\nA -> D\nD -> C");
  assert.ok(datos);
  const svg = construirFlujo(doc, datos);
  const cajas = [...svg.querySelectorAll("g.flujo-caja rect")].map((r) => ({ x: +r.getAttribute("x"), y: +r.getAttribute("y"), w: +r.getAttribute("width"), h: +r.getAttribute("height") }));
  const t = [...svg.querySelectorAll("text")].find((e) => e.textContent === "salto");
  assert.ok(t, "hay etiqueta");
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

test("el SVG del diseñador conserva su ancho natural para desplazarse dentro de la vista", async () => {
  const win = new JSDOM("<!doctype html><body><div id='d'></div></body>").window;
  const doc = win.document;
  const api = {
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
  const destino = doc.getElementById("d");
  assert.equal(await dibujarMermaidTexto(destino, "flowchart LR\nA-->B", { cargar: async () => api }), true);
  const svg = destino.querySelector("svg");
  assert.equal(svg.style.maxWidth, "none");
  assert.equal(svg.style.width, "1200px");
});
