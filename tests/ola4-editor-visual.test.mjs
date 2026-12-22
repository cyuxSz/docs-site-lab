// Ola 4 · Editor visual real en jsdom: el menú «/» ofrece el catálogo completo, «Estado y revisión» cambia solo su bloque
// y renombrar cambia solo el primer encabezado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { prepararDom } from "./fixtures/dom-editor.mjs";

const dom = prepararDom({ bloquesVisibles: true });
const { montarCrepe } = await import("../src/lib/editor-visual-crepe.ts");
const { vistaBloque } = await import("../src/lib/editor-visual.ts");
const { CATALOGO_INSERTAR } = await import("../src/lib/catalogo-insertar.ts");
const { mdDePlantilla, PLANTILLAS_PAGINA } = await import("../lib/plantillas-pagina.mjs");
const { crearRenderizador } = await import("../src/lib/hardware-md.ts");
const { cambiarPieza } = await import("../src/lib/visores.ts");
const { html } = crearRenderizador(dom.window, { proyecto: "uuv" });
const pausa = (ms = 150) => new Promise((r) => setTimeout(r, ms));
async function montar(md, opciones = {}) {
  const raiz = dom.window.document.createElement("div");
  dom.window.document.body.append(raiz);
  const ed = await montarCrepe(raiz, md, { renderizarBloque: (l, c) => vistaBloque(html, l, c, { editable: true }), ...opciones });
  return { ed, raiz };
}
const A = "3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a90";
const PIEZA = `\`\`\`kicad\narchivo: ${A}\ntitulo: PDB\n\`\`\`\n`;

test("menú «/»: tiene cada acción del catálogo una vez, con el mismo nombre", async () => {
  const { ed, raiz } = await montar("Texto\n", { insertar() {} });
  await pausa(300);
  const items = [...raiz.querySelectorAll(".menu-group li")].map((li) => li.textContent.trim());
  for (const x of CATALOGO_INSERTAR) {
    const n = items.filter((i) => i === x.etiqueta).length;
    if (x.id === "titulo") assert.ok(items.includes("Título 2"));
    else assert.equal(n, 1, x.etiqueta);
  }
  await ed.destruir();
});

test("dos piezas con el mismo archivo: «Estado y revisión» cambia solo la pulsada; cancelar no cambia nada", async () => {
  const md = `# P\n\n${PIEZA}\nEntre\n\n${PIEZA}`;
  let respuesta = null;
  const { ed, raiz } = await montar(md, { editarPieza: async (t) => (respuesta ? cambiarPieza(t, respuesta) : null) });
  await pausa();
  const botones = () => [...raiz.querySelectorAll("button[data-pieza-editar]")];
  assert.equal(botones().length, 2);
  botones()[1].click();
  await pausa(30);
  assert.equal(ed.getMarkdown(), md, "sin claves nuevas se guarda byte a byte");
  respuesta = { revision: "B", estado: "rota" };
  botones()[1].click();
  await pausa();
  assert.equal(ed.getMarkdown(), `# P\n\n${PIEZA}\nEntre\n\n${PIEZA.replace("PDB\n", "PDB\nrevision: B\nestado: rota\n")}`);
  assert.match(raiz.textContent, /Estado: Rota · Revisión: B/);
  await ed.destruir();
});

test("sin permiso para cambiar piezas no hay botón", async () => {
  const { ed, raiz } = await montar(PIEZA);
  await pausa();
  assert.ok(raiz.querySelector("figure.hw-kicad"));
  assert.equal(raiz.querySelector("[data-pieza-editar]"), null);
  await ed.destruir();
});

test("cambiarEncabezado y nuevoParrafo en el editor", async () => {
  const { ed } = await montar("# PCB\n\nPCB\n");
  assert.equal(ed.cambiarEncabezado("Otra", "X"), false);
  assert.equal(ed.cambiarEncabezado("PCB", "Placa"), true);
  assert.equal(ed.getMarkdown(), "# Placa\n\nPCB\n");
  const antes = ed.vista.state.doc.childCount;
  ed.nuevoParrafo();
  ed.nuevoParrafo();
  assert.equal(ed.vista.state.doc.childCount, antes + 1, "un párrafo vacío se reutiliza");
  assert.equal(ed.getMarkdown(), "# Placa\n\nPCB\n", "y vacío no ensucia el texto");
  await ed.destruir();
});

test("las plantillas de página sobreviven intactas al editor visual", async () => {
  for (const p of PLANTILLAS_PAGINA) {
    const { ed } = await montar(mdDePlantilla("Título", p));
    assert.equal(ed.getMarkdown(), mdDePlantilla("Título", p), p);
    await ed.destruir();
  }
});

test("insertar con el cursor en el título (recién abierta la página) no lo parte: tabla y foto van debajo", async () => {
  const { ed } = await montar("# Placa\n\nTexto\n");
  ed.insertarMarkdown(CATALOGO_INSERTAR.find((x) => x.id === "tabla").md);
  assert.match(ed.getMarkdown(), /^# Placa\n\n\| Columna 1/);
  await ed.destruir();
  const { ed: e2 } = await montar("# Placa\n\nTexto\n");
  const foto = `![f.png](/api/archivos/?proyecto=uuv&id=${A})`;
  assert.equal(e2.insertarMarkdown(foto, { enLinea: true }), true);
  assert.equal(e2.getMarkdown(), `# Placa\n\n${foto}\n\nTexto\n`);
  await e2.destruir();
});
