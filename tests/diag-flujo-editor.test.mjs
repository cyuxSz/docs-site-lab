// Lote diag-flujo-animado, editor visual (Crepe en jsdom con los bloques montados): un bloque ```flujo se ve como diagrama dentro
// del editor y se inserta desde el menú «/». Contrato que fijan estos tests:
//   - `vistaBloque(html, "flujo", contenido, { editable })` sin `doc` usa el `document` global (así lo llama hardware-editor.ts,
//     que este lote no toca) y devuelve un <figure class="hw-flujo"> ya construido; Milkdown lo sanea y lo pinta.
//   - `src/lib/editor-visual.ts` exporta `EJEMPLO_FLUJO` (dos líneas) y `TEXTOS.flujo.label` («Diagrama de flujo»).
//   - `src/lib/editor-visual-crepe.ts` exporta `ampliarMenu(builder)`, que `montarCrepe` pasa como `buildMenu`: añade al grupo
//     «advanced» el ítem «flujo» ({ label, icon, onRun(ctx) }) sin tocar los demás. `onRun` inserta el bloque con el ejemplo.
// El DOM se prepara antes de importar Milkdown (su DOMPurify se ata a la ventana al cargarse).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { abrirMenu, prepararDom } from "./fixtures/dom-editor.mjs";

const dom = prepararDom({ bloquesVisibles: true });
const doc = dom.window.document;
const crepe = await import("../src/lib/editor-visual-crepe.ts");
const visual = await import("../src/lib/editor-visual.ts");
const { crearRenderizador } = await import("../src/lib/hardware-md.ts");
const { montarCrepe } = crepe;
const { vistaBloque, TEXTOS } = visual;
const { html } = crearRenderizador(dom.window, { proyecto: "uuv" });
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const EJEMPLO = "Sensor -> Jetson: datos\nJetson -> Motores, Luces";
const VETADOS = "script, style, img, image, iframe, object, embed, foreignObject, a, use, animate, animateMotion, set";

async function montar(md) {
  const raiz = doc.createElement("div");
  doc.body.append(raiz);
  // Igual que hardware-editor.ts: sin pasar `doc`.
  const ed = await montarCrepe(raiz, md, { renderizarBloque: (l, c) => vistaBloque(html, l, c, { editable: true }) });
  await pausa(250);
  return { raiz, ed };
}
const avanzado = (raiz) => {
  const grupo = [...raiz.querySelectorAll(".menu-group")].find((g) => g.querySelector("h6")?.textContent.trim() === TEXTOS.blockEdit.advancedGroup.label);
  assert.ok(grupo, "el menú / tiene el grupo «Avanzado»");
  return [...grupo.querySelectorAll("li")];
};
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

test("editor visual: un bloque ```flujo se ve como diagrama (figura, SVG, chispas) y el Markdown no cambia", async () => {
  const md = ["Texto.", "", "```flujo", "A -> B: sync", "B -> C, D, E", "```", ""].join("\n");
  const { raiz, ed } = await montar(md);
  try {
    const fig = raiz.querySelector("figure.hw-flujo");
    assert.ok(fig, "la figura se pinta en la vista previa del bloque");
    const svg = fig.querySelector(":scope > svg");
    assert.ok(svg, "con el SVG dentro");
    assert.equal(svg.getAttribute("role"), "img");
    assert.equal(svg.querySelector("title")?.textContent, "Diagrama de flujo");
    assert.equal(svg.querySelector("desc")?.textContent, "A envía a B (sync). B envía a C, D y E.");
    assert.deepEqual([...svg.querySelectorAll("g.flujo-caja text")].map((t) => t.textContent), ["A", "B", "C", "D", "E"]);
    assert.equal(svg.querySelectorAll("path.flujo-cable").length, 4);
    const chispas = [...svg.querySelectorAll("path.chispa")];
    assert.equal(chispas.length, 4, "las chispas sobreviven al saneado de Milkdown");
    for (const c of chispas) {
      assert.equal(c.getAttribute("pathLength") ?? c.getAttribute("pathlength"), "100");
      assert.match(c.getAttribute("style") ?? "", /--chispa-aristas:\s*2/);
      assert.match(c.getAttribute("style") ?? "", /--chispa-ciclo:\s*4\.8s/);
      assert.match(c.getAttribute("style") ?? "", /--chispa-retardo:/);
    }
    const marca = svg.querySelector("marker");
    assert.ok(marca?.id, "la punta de flecha conserva su id");
    assert.equal(svg.querySelector("path.flujo-cable").getAttribute("marker-end"), `url(#${marca.id})`);
    assert.match(ed.getMarkdown(), /```flujo\nA -> B: sync\nB -> C, D, E\n```/, "el bloque se guarda tal cual");
  } finally {
    await ed.destruir();
  }
});

test("editor visual: un flujo que no parsea se queda como código y las entradas hostiles no crean nada", async () => {
  const md = ["```flujo", "esto no es un flujo", "```", "", "```flujo", "<img src=x onerror=alert(1)> -> </text><script>x</script>: <b>", "```", ""].join("\n");
  const { raiz, ed } = await montar(md);
  try {
    const figuras = raiz.querySelectorAll("figure.hw-flujo");
    assert.equal(figuras.length, 1, "solo el bloque válido se pinta");
    const fig = figuras[0];
    assert.equal(fig.querySelector(VETADOS), null);
    for (const el of [fig, ...fig.querySelectorAll("*")]) {
      for (const a of el.attributes) {
        assert.doesNotMatch(a.name, /^on/i, `atributo ${a.name} en <${el.localName}>`);
        assert.ok(!/onerror|script|<|>/.test(a.value) || a.name === "marker-end", `el atributo ${a.name} lleva texto del usuario: ${a.value}`);
      }
    }
    assert.deepEqual([...fig.querySelectorAll("g.flujo-caja text")].map((t) => t.textContent), ["<img src=x onerror=alert(1)>", "</text><script>x</script>"], "se lee como texto");
    assert.equal(fig.querySelector("text.flujo-etiqueta")?.textContent, "<b>");
    assert.equal(doc.querySelector("script"), null, "ningún <script> llegó al documento");
  } finally {
    await ed.destruir();
  }
});

test("vistaBloque sin `doc` usa el documento del editor; las tarjetas existentes siguen siendo cadenas", () => {
  const fig = vistaBloque(html, "flujo", EJEMPLO, { editable: true });
  assert.ok(fig instanceof dom.window.HTMLElement, "devuelve un elemento ya construido");
  assert.equal(fig.ownerDocument, doc);
  assert.equal(fig.localName, "figure");
  assert.equal(fig.className, "hw-flujo");
  assert.equal(fig.querySelectorAll("svg path.chispa").length, 3);
  assert.equal(vistaBloque(html, "flujo", "no parsea", { editable: true }), null);
  const bom = vistaBloque(html, "bom", "referencia,descripcion,cantidad,costo_unitario\nR1,resistencia,1,0.5", { editable: true });
  assert.equal(typeof bom, "string");
  assert.ok(bom.startsWith('<figure class="hw-bom">'));
});

test("textos: el ítem se llama «Diagrama de flujo» y el ejemplo son dos líneas que parsean", async () => {
  assert.equal(TEXTOS.flujo?.label, "Diagrama de flujo");
  assert.equal(visual.EJEMPLO_FLUJO, EJEMPLO);
  const { parsearFlujo } = await import("../src/lib/flujo.ts");
  assert.equal(parsearFlujo(visual.EJEMPLO_FLUJO)?.lineas.length, 2);
  // Los textos del menú que ya existían no cambian.
  assert.equal(TEXTOS.blockEdit.advancedGroup.codeBlock.label, "Código");
  assert.equal(TEXTOS.blockEdit.advancedGroup.table.label, "Tabla");
});

test("ampliarMenu: el ítem de flujo va primero en el grupo «advanced», con icono SVG fijo, sin borrar ni crear grupos", () => {
  assert.equal(typeof crepe.ampliarMenu, "function", "editor-visual-crepe.ts exporta ampliarMenu");
  const b = constructorFalso();
  crepe.ampliarMenu(b);
  // El lote diag-disenador-mermaid añade un segundo ítem («mermaid») detrás de este: solo se añaden ítems, y el de flujo sigue primero.
  assert.deepEqual(b.llamadas.map((l) => [l.grupo, l.key]), [["advanced", "flujo"], ["advanced", "mermaid"]], `solo se añaden ítems a «advanced»: ${JSON.stringify(b.llamadas.map((l) => Object.keys(l)))}`);
  const [{ grupo, key, item }] = b.llamadas;
  assert.equal(grupo, "advanced");
  assert.equal(key, "flujo");
  assert.equal(item.label, "Diagrama de flujo");
  assert.equal(item.label, TEXTOS.flujo.label, "el texto sale de TEXTOS");
  assert.equal(typeof item.onRun, "function");
  assert.equal(typeof item.icon, "string");
  assert.match(item.icon.trim(), /^<svg[\s>][\s\S]*<\/svg>$/, "icono SVG en línea");
  assert.doesNotMatch(item.icon, /<script|<foreignObject|<image|\son\w+\s*=|javascript:|href/i, "icono fijo e inerte");
  assert.doesNotMatch(item.icon, /https?:|xmlns/i, "sin xmlns: en HTML no hace falta y editor-visual-portal.test.mjs veta las URLs en este archivo");
  assert.doesNotMatch(item.icon, /#[0-9a-f]{3,8}\b|rgb\(/i, "sin color fijo: hereda el del menú (currentColor)");
});

test("menú /: «Diagrama de flujo» y «Diagrama Mermaid» aparecen al final de «Avanzado», con icono, y lo demás sigue igual", async () => {
  const { raiz, ed } = await montar("Texto.\n");
  try {
    await abrirMenu(ed.vista);
    const items = avanzado(raiz);
    assert.deepEqual(items.map((li) => li.textContent.trim()), ["Código", "Tabla", "Diagrama de flujo", "Diagrama Mermaid"]);
    assert.ok(items[2].querySelector("svg"), "el ítem lleva su icono");
    assert.ok(items[3]?.querySelector("svg"), "y el de Mermaid, el suyo");
    const titulos = [...raiz.querySelectorAll(".menu-group h6")].map((h) => h.textContent.trim());
    assert.deepEqual(titulos, ["Texto", "Listas", "Avanzado"], "sin grupos nuevos");
    const todos = [...raiz.querySelectorAll(".menu-group li")].map((li) => li.textContent.trim());
    assert.deepEqual(todos, ["Párrafo", "Título 1", "Título 2", "Título 3", "Título 4", "Título 5", "Título 6", "Cita", "Separador", "Lista", "Lista numerada", "Tareas", "Código", "Tabla", "Diagrama de flujo", "Diagrama Mermaid"]);
  } finally {
    await ed.destruir();
  }
  const fuente = readFileSync(new URL("../src/lib/editor-visual-crepe.ts", import.meta.url), "utf8");
  assert.match(fuente, /buildMenu:\s*ampliarMenu\b/, "montarCrepe pasa ampliarMenu como buildMenu");
});

test("menú /: al elegirlo se inserta un bloque ```flujo con el ejemplo y la vista previa aparece al momento", async () => {
  assert.equal(typeof crepe.ampliarMenu, "function", "editor-visual-crepe.ts exporta ampliarMenu");
  const b = constructorFalso();
  crepe.ampliarMenu(b);
  const { item } = b.llamadas[0];
  const { raiz, ed } = await montar("Antes.\n\n/\n\nDespués.\n");
  try {
    // El cursor en el párrafo «/», como cuando se abre el menú.
    const { TextSelection } = await import("@milkdown/kit/prose/state");
    let pos = -1;
    ed.vista.state.doc.descendants((nodo, p) => {
      if (nodo.isTextblock && nodo.textContent === "/") pos = p + 2;
    });
    assert.ok(pos > 0, "se encuentra el párrafo «/»");
    ed.vista.dispatch(ed.vista.state.tr.setSelection(TextSelection.create(ed.vista.state.doc, pos)));
    ed.editor.action((ctx) => item.onRun(ctx));
    await pausa(250);
    const md = ed.getMarkdown();
    assert.match(md, /```flujo\nSensor -> Jetson: datos\nJetson -> Motores, Luces\n```/, `el bloque entra con el ejemplo: ${md}`);
    assert.equal(md.match(/```flujo/g).length, 1);
    assert.match(md, /Antes\./, "no toca el texto anterior");
    assert.match(md, /Después\./, "ni el posterior");
    assert.doesNotMatch(md, /^\/$/m, "la barra que abrió el menú se borra");
    const svg = raiz.querySelector("figure.hw-flujo > svg");
    assert.ok(svg, "la vista previa aparece sin escribir nada más");
    assert.deepEqual([...svg.querySelectorAll("g.flujo-caja text")].map((t) => t.textContent), ["Sensor", "Jetson", "Motores", "Luces"]);
    assert.equal(svg.querySelectorAll("path.chispa").length, 3);
  } finally {
    await ed.destruir();
  }
});
