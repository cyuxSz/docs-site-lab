// Una foto insertada detrás de un texto va en su propio párrafo, en el editor visual y en el de Markdown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fotoEnParrafo, insertarEnTexto } from "../src/lib/hardware-editor.ts";
import { prepararDom } from "./fixtures/dom-editor.mjs";

const FOTO = "![a.png](/api/archivos/?proyecto=uuv&id=1)";

test("editor visual: párrafo propio tras un texto, y otra foto debajo; a mitad de frase o en una lista, donde está el cursor", async () => {
  const dom = prepararDom();
  const { montarCrepe } = await import("../src/lib/editor-visual-crepe.ts");
  const { TextSelection } = await import("@milkdown/kit/prose/state");
  const montar = async (md, pos) => {
    const raiz = dom.window.document.createElement("div");
    dom.window.document.body.append(raiz);
    const ed = await montarCrepe(raiz, md);
    const { doc } = ed.vista.state;
    ed.vista.dispatch(ed.vista.state.tr.setSelection(pos === undefined ? TextSelection.atEnd(doc) : TextSelection.create(doc, pos)));
    return ed;
  };
  const casos = [
    ["Uno dos.\n", undefined, 1, `Uno dos.\n\n${FOTO}\n`],
    ["Uno dos.\n", undefined, 2, `Uno dos.\n\n${FOTO}\n\n${FOTO}\n`],
    ["Uno dos.\n", 5, 1, `Uno ${FOTO}dos.\n`],
    ["- uno\n", undefined, 1, `- uno${FOTO}\n`],
  ];
  for (const [md, pos, veces, espera] of casos) {
    const ed = await montar(md, pos);
    for (let i = 0; i < veces; i++) assert.equal(ed.insertarMarkdown(FOTO, { enLinea: true }), true);
    assert.equal(ed.getMarkdown(), espera);
    await ed.destruir();
  }
});

test("editor de Markdown: solo al final de una línea de texto", () => {
  const al = (antes, despues = "", que = FOTO) => fotoEnParrafo(antes + despues, antes.length, que);
  assert.equal(al("Uno dos."), true);
  assert.equal(al("Uno\nDos.", "\nTres"), true);
  assert.equal(al("**Nota**"), true);
  for (const antes of ["", "Uno\n", "- uno", "1. uno", "> cita", "| a |", "```bom", "    codigo"]) assert.equal(al(antes), false, antes);
  assert.equal(al("Uno ", "dos"), false);
  assert.equal(al("Uno dos.", "", "[a](/b)"), false, "un enlace a un archivo sigue en la frase");
});

test("Markdown conserva la celda y el ejemplo, y separa la foto del párrafo siguiente", () => {
  for (const [antes, despues] of [["A | B\n--- | ---\nx | y", "\nz | w"], ["~~~js\nconst a=1;", "\n~~~"]]) {
    assert.equal(fotoEnParrafo(antes + despues, antes.length, FOTO), false);
    assert.equal(insertarEnTexto(antes + despues, antes.length, antes.length, FOTO).texto, antes + FOTO + despues);
  }
  assert.deepEqual(insertarEnTexto("Uno\nDos", 3, 3, FOTO), { texto: `Uno\n\n${FOTO}\n\nDos`, cursor: 6 + FOTO.length });
  assert.equal(insertarEnTexto("Uno\n\nDos", 3, 3, FOTO).texto, `Uno\n\n${FOTO}\n\nDos`);
});
