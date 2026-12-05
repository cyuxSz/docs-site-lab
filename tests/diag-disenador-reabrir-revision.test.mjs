// Lote diag-disenador-reabrir, correcciones de revisión: foco tras aceptar «Editar diagrama», un solo dibujo visible al redibujar
// por tema y botón de 44 px en pantallas estrechas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepararDom } from "./fixtures/dom-editor.mjs";

const dom = prepararDom({ bloquesVisibles: true });
const doc = dom.window.document;
const { montarCrepe } = await import("../src/lib/editor-visual-crepe.ts");
const { vistaBloque } = await import("../src/lib/editor-visual.ts");
const { crearRenderizador } = await import("../src/lib/hardware-md.ts");
const { html } = crearRenderizador(dom.window, { proyecto: "uuv" });
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, mensaje, ms = 2000) {
  const fin = Date.now() + ms;
  for (;;) {
    const v = cond();
    if (v) return v;
    if (Date.now() > fin) assert.fail(`no ocurrió a tiempo: ${mensaje}`);
    await pausa(10);
  }
}
const SVG = "http://www.w3.org/2000/svg";
const UNO = "flowchart LR\n  a --> b";
const MD = ["Antes.", "", "```mermaid\n" + UNO + "\n```", "", "Después.", ""].join("\n");

async function montar({ dibujarMermaid, abrirDisenador }) {
  const raiz = doc.createElement("div");
  doc.body.append(raiz);
  const ed = await montarCrepe(raiz, MD, {
    renderizarBloque: (l, c) => vistaBloque(html, l, c, { editable: true }),
    dibujarMermaid,
    abrirDisenador,
  });
  const figs = () => [...raiz.querySelectorAll("figure.hw-mermaid-previa")];
  await hasta(() => figs().length === 1, "la figura");
  return { raiz, ed, figs };
}
const dibujoFalso = async (destino, texto) => {
  const svg = doc.createElementNS(SVG, "svg");
  svg.setAttribute("data-fuente", texto);
  destino.append(svg);
  return true;
};

test("tras aceptar, el foco no se pierde en <body>: queda dentro del editor", async () => {
  const NUEVO = "flowchart TD\n  p --> q";
  const { raiz, ed, figs } = await montar({ dibujarMermaid: dibujoFalso, abrirDisenador: async () => NUEVO });
  try {
    await hasta(() => figs()[0].querySelector("svg"), "dibujado");
    const b = figs()[0].querySelector("button[data-mermaid-editar]");
    b.focus();
    assert.equal(doc.activeElement, b);
    b.click();
    await hasta(() => ed.getMarkdown().includes(NUEVO), "bloque reemplazado");
    await hasta(() => raiz.contains(doc.activeElement) && doc.activeElement !== doc.body, "el foco sigue en el editor", 2500);
    assert.notEqual(doc.activeElement, doc.body);
    assert.ok(raiz.contains(doc.activeElement));
  } finally {
    await ed.destruir();
  }
});

test("al redibujar por tema nunca hay dos dibujos visibles en la figura y al terminar queda uno", async () => {
  let retener = false;
  let soltar;
  const dibujar = async (destino, texto) => {
    await dibujoFalso(destino, texto);
    if (retener) await new Promise((r) => (soltar = r));
    return true;
  };
  const { ed, figs } = await montar({ dibujarMermaid: dibujar, abrirDisenador: async () => null });
  const raizDoc = doc.documentElement;
  const previo = raizDoc.getAttribute("data-theme");
  try {
    await hasta(() => figs()[0].querySelector("svg"), "dibujado");
    await pausa(100);
    retener = true;
    raizDoc.setAttribute("data-theme", previo === "light" ? "dark" : "light");
    await hasta(() => typeof soltar === "function", "redibujo en curso");
    const visibles = () => [...figs()[0].querySelectorAll("svg")].filter((s) => !s.closest(".hw-mermaid-trabajo"));
    assert.equal(visibles().length, 1, "el dibujo en curso va en un contenedor de trabajo");
    retener = false;
    soltar();
    await hasta(() => figs()[0].querySelectorAll("svg").length === 1, "queda un solo dibujo");
    assert.equal(figs()[0].querySelector(".hw-mermaid-trabajo"), null);
  } finally {
    await ed.destruir();
    if (previo === null) raizDoc.removeAttribute("data-theme");
    else raizDoc.setAttribute("data-theme", previo);
  }
});

test("editor-visual.css: el botón sube a 44 px en estrecho y el contenedor de trabajo sale del flujo", () => {
  const css = readFileSync(new URL("../src/styles/editor-visual.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const medio = /@media\s*\(max-width:\s*720px\)\s*\{((?:[^{}]*\{[^{}]*\})+)\s*\}/.exec(css);
  assert.ok(medio, "hay un @media (max-width: 720px)");
  assert.match(medio[1], /\.hw-mermaid-editar\s*\{[^}]*min-height:\s*44px/);
  const trabajo = /\.hw-mermaid-trabajo\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.match(trabajo, /position:\s*absolute/);
  assert.match(trabajo, /visibility:\s*hidden/);
  const figura = /figure\.hw-mermaid-previa\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.match(figura, /position:\s*relative/);
});
