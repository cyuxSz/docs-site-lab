// Lote diag-disenador-mermaid (sub-lote A), editor visual: el menú «/» gana «Diagrama Mermaid», que abre el diseñador con la
// plantilla y, al aceptar, inserta un bloque ```mermaid con el texto. Contrato que fijan estos tests:
//   - `TEXTOS.mermaid.label` («Diagrama Mermaid») en `src/lib/editor-visual.ts`.
//   - `ampliarMenu(builder, opciones?)` en `src/lib/editor-visual-crepe.ts`: tras «flujo» añade al grupo «advanced» el ítem
//     «mermaid» ({ label, icon, onRun(ctx) }). `opciones.abrirDisenador?: (texto: string) => Promise<string | null>` sustituye
//     al diseñador real (Crepe llama a `buildMenu` con un solo argumento, así que en el portal se usa el de verdad:
//     `abrirDisenador` de mermaid-disenador-ui.ts con `dibujarMermaidTexto` de scripts/mermaid.ts).
//   - `onRun` borra la «/» al momento, abre el diseñador con PLANTILLA_MERMAID y, si devuelve texto, inserta el bloque; con null
//     (cancelar) o si falla, no inserta nada.
// El DOM se prepara antes de importar Milkdown (su DOMPurify se ata a la ventana al cargarse).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepararDom } from "./fixtures/dom-editor.mjs";

const dom = prepararDom({ bloquesVisibles: true });
const doc = dom.window.document;
const crepe = await import("../src/lib/editor-visual-crepe.ts");
const visual = await import("../src/lib/editor-visual.ts");
const { crearRenderizador } = await import("../src/lib/hardware-md.ts");
const { TextSelection } = await import("@milkdown/kit/prose/state");
const { montarCrepe } = crepe;
const { vistaBloque, TEXTOS } = visual;
const { html } = crearRenderizador(dom.window, { proyecto: "uuv" });
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const plantilla = async () => (await import("../src/lib/mermaid-disenador.ts")).PLANTILLA_MERMAID;
const rechazos = [];
process.on("unhandledRejection", (e) => rechazos.push(e));

async function montar(md) {
  const raiz = doc.createElement("div");
  doc.body.append(raiz);
  const ed = await montarCrepe(raiz, md, { renderizarBloque: (l, c) => vistaBloque(html, l, c, { editable: true }) });
  await pausa(250);
  return { raiz, ed };
}
// GroupBuilder de prueba: apunta lo que se le pide, como el de Crepe.
function constructorFalso() {
  const llamadas = [];
  const grupo = (clave) => ({
    addItem(key, item) {
      llamadas.push({ grupo: clave, key, item });
      return this;
    },
    clear() {
      llamadas.push({ grupo: clave, borrado: true });
      return this;
    },
  });
  return {
    llamadas,
    getGroup: (clave) => grupo(clave),
    addGroup: (clave) => {
      llamadas.push({ grupoNuevo: clave });
      return grupo(clave);
    },
    clear() {
      llamadas.push({ borradoTotal: true });
      return this;
    },
  };
}
function itemMermaid(opciones) {
  const b = constructorFalso();
  crepe.ampliarMenu(b, opciones);
  const llamada = b.llamadas.find((l) => l.key === "mermaid");
  assert.ok(llamada, `ampliarMenu añade el ítem «mermaid»: ${JSON.stringify(b.llamadas.map((l) => l.key))}`);
  return llamada.item;
}
// Pone el cursor en el párrafo «/», como cuando se abre el menú.
function cursorEnBarra(ed) {
  let pos = -1;
  ed.vista.state.doc.descendants((nodo, p) => {
    if (nodo.isTextblock && nodo.textContent === "/") pos = p + 2;
  });
  assert.ok(pos > 0, "se encuentra el párrafo «/»");
  ed.vista.dispatch(ed.vista.state.tr.setSelection(TextSelection.create(ed.vista.state.doc, pos)));
}

test("textos: el ítem se llama «Diagrama Mermaid» y los demás no cambian", () => {
  assert.equal(TEXTOS.mermaid?.label, "Diagrama Mermaid");
  assert.equal(TEXTOS.flujo.label, "Diagrama de flujo");
  assert.equal(TEXTOS.blockEdit.advancedGroup.codeBlock.label, "Código");
  assert.equal(TEXTOS.blockEdit.advancedGroup.table.label, "Tabla");
});

test("ampliarMenu: «flujo» y después «mermaid», los dos en «advanced», sin borrar ni crear grupos; icono SVG fijo sin relleno", () => {
  const b = constructorFalso();
  crepe.ampliarMenu(b);
  assert.deepEqual(b.llamadas.map((l) => [l.grupo, l.key]), [["advanced", "flujo"], ["advanced", "mermaid"]]);
  const [flujo, mermaid] = b.llamadas.map((l) => l.item);
  assert.equal(flujo.label, "Diagrama de flujo", "el ítem de flujo no cambia");
  assert.equal(mermaid.label, "Diagrama Mermaid");
  assert.equal(mermaid.label, TEXTOS.mermaid?.label, "el texto sale de TEXTOS");
  assert.equal(typeof mermaid.onRun, "function");
  assert.equal(typeof mermaid.icon, "string");
  assert.match(mermaid.icon.trim(), /^<svg[\s>][\s\S]*<\/svg>$/, "icono SVG en línea");
  assert.notEqual(mermaid.icon, flujo.icon, "icono propio, distinto del de flujo");
  assert.doesNotMatch(mermaid.icon, /<script|<foreignObject|<image|\son\w+\s*=|javascript:|href/i, "icono fijo e inerte");
  assert.doesNotMatch(mermaid.icon, /https?:|xmlns/i, "sin xmlns");
  assert.doesNotMatch(mermaid.icon, /#[0-9a-f]{3,8}\b|rgb\(/i, "sin color fijo: hereda el del menú (currentColor)");
  assert.match(mermaid.icon, /stroke="currentColor"/);
  const formas = mermaid.icon.match(/<(rect|path|circle|line|polyline|polygon|ellipse)\b[^>]*>/g) ?? [];
  assert.ok(formas.length >= 2, "al menos dos formas");
  for (const f of formas) assert.match(f, /\sfill="none"/, `Crepe rellena los svg del menú por CSS: ${f}`);
});

test("editor-visual-crepe.ts: el diseñador real es el panel del lote con el dibujo strict del portal, y sigue sin URLs", () => {
  const s = readFileSync(new URL("../src/lib/editor-visual-crepe.ts", import.meta.url), "utf8");
  assert.match(s, /mermaid-disenador-ui/, "usa el panel de mermaid-disenador-ui.ts");
  assert.match(s, /\babrirDisenador\b/);
  assert.match(s, /\bdibujarMermaidTexto\b/, "la vista previa usa el dibujo de scripts/mermaid.ts");
  assert.match(s, /\bPLANTILLA_MERMAID\b/);
  assert.match(s, /buildMenu:\s*ampliarMenu\b/, "montarCrepe sigue pasando ampliarMenu como buildMenu");
  assert.doesNotMatch(s, /https?:\/\//);
  assert.doesNotMatch(s, /innerHTML|securityLevel/, "ni marcado a mano ni otra configuración de Mermaid");
});

test("menú /: al aceptar el diseñador se inserta un bloque ```mermaid con ese texto y la «/» desaparece", async () => {
  const recibidos = [];
  const TEXTO = "flowchart LR\n  x[\"Sensor\"] --> y{\"¿Listo?\"}";
  const item = itemMermaid({ abrirDisenador: async (t) => (recibidos.push(t), TEXTO) });
  const { ed } = await montar("Antes.\n\n/\n\nDespués.\n");
  try {
    cursorEnBarra(ed);
    ed.editor.action((ctx) => item.onRun(ctx));
    await pausa(250);
    assert.deepEqual(recibidos, [await plantilla()], "el diseñador se abre una vez, con la plantilla");
    const md = ed.getMarkdown();
    assert.ok(md.includes("```mermaid\n" + TEXTO + "\n```"), `el bloque entra con el texto del diseñador: ${md}`);
    assert.equal(md.match(/```mermaid/g).length, 1);
    assert.match(md, /Antes\./, "no toca el texto anterior");
    assert.match(md, /Después\./, "ni el posterior");
    assert.ok(md.indexOf("Antes.") < md.indexOf("```mermaid") && md.indexOf("```mermaid") < md.indexOf("Después."), "el bloque va donde estaba la «/»");
    assert.doesNotMatch(md, /^\/$/m, "la barra que abrió el menú se borra");
    assert.doesNotMatch(md, /```flujo/, "no inserta el bloque del otro ítem");
  } finally {
    await ed.destruir();
  }
});

test("menú /: la «/» se borra al elegir el ítem, antes de que el diseñador responda", async () => {
  let soltar;
  const item = itemMermaid({ abrirDisenador: () => new Promise((r) => (soltar = r)) });
  const { ed } = await montar("Antes.\n\n/\n\nDespués.\n");
  try {
    cursorEnBarra(ed);
    ed.editor.action((ctx) => item.onRun(ctx));
    await pausa(50);
    assert.equal(typeof soltar, "function", "el diseñador se abrió");
    assert.doesNotMatch(ed.getMarkdown(), /^\/$/m, "la «/» ya no está mientras el diseñador sigue abierto");
    assert.doesNotMatch(ed.getMarkdown(), /```/);
    soltar("sequenceDiagram\n  Ana->>Luis: hola");
    await pausa(250);
    assert.ok(ed.getMarkdown().includes("```mermaid\nsequenceDiagram\n  Ana->>Luis: hola\n```"), ed.getMarkdown());
  } finally {
    await ed.destruir();
  }
});

test("menú /: al cancelar (null), con texto en blanco o si el diseñador falla, no se inserta nada", async () => {
  const casos = [
    ["cancelar", async () => null],
    ["en blanco", async () => "  \n "],
    ["falla", async () => Promise.reject(new Error("sin diseñador"))],
  ];
  for (const [nombre, abrirDisenador] of casos) {
    const item = itemMermaid({ abrirDisenador });
    const { ed } = await montar("Antes.\n\n/\n\nDespués.\n");
    const antes = rechazos.length;
    try {
      cursorEnBarra(ed);
      ed.editor.action((ctx) => item.onRun(ctx));
      await pausa(250);
      const md = ed.getMarkdown();
      assert.doesNotMatch(md, /```/, `${nombre}: sin bloque de código`);
      assert.match(md, /Antes\./);
      assert.match(md, /Después\./);
      assert.equal(rechazos.length, antes, `${nombre}: sin promesas rechazadas sueltas`);
    } finally {
      await ed.destruir();
    }
  }
});

test("menú /: si el editor se destruye con el diseñador abierto, aceptar después no lanza", async () => {
  let soltar;
  const item = itemMermaid({ abrirDisenador: () => new Promise((r) => (soltar = r)) });
  const { ed } = await montar("Antes.\n\n/\n");
  cursorEnBarra(ed);
  ed.editor.action((ctx) => item.onRun(ctx));
  await pausa(50);
  assert.equal(typeof soltar, "function", "el diseñador se abrió");
  await ed.destruir();
  const antes = rechazos.length;
  soltar("flowchart LR\n  a --> b");
  await pausa(100);
  assert.equal(rechazos.length, antes, "sin promesas rechazadas sueltas");
});
