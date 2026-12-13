// Lote diag-disenador-reabrir (sub-lote B), editor visual: los bloques ```mermaid se ven dibujados dentro de Crepe y, en modo
// editable, llevan «Editar diagrama», que reabre el diseñador con el texto de ESE bloque. Contrato que fijan estos tests:
//   - `vistaBloque(html, "mermaid", texto, { editable })` devuelve la figura marcador `figure.hw-mermaid-previa` (ver
//     diag-disenador-reabrir.test.mjs); Crepe la sanea y la inserta con innerHTML, así que llega sin oyentes.
//   - `montarCrepe(raiz, md, opciones)` gana dos opciones, las dos solo para inyectar en pruebas:
//       `dibujarMermaid?: (destino: HTMLElement, texto: string) => Promise<boolean>`  (por defecto `dibujarMermaidTexto`)
//       `abrirDisenador?: (texto: string) => Promise<string | null>`                  (por defecto el diseñador real)
//   - Cada figura marcador que aparece bajo `raiz` se dibuja UNA vez: si `dibujarMermaid` da true queda un único <svg> y el
//     <pre> deja de verse; si da false la figura se queda como código, sin mensajes ni reintentos. Al cambiar `data-theme` en
//     <html> las figuras dibujadas se vuelven a dibujar una vez.
//   - Un único `click` delegado en `raiz`: «Editar diagrama» abre el diseñador con el texto del bloque leído del documento y,
//     si devuelve texto, reemplaza el contenido de ese nodo en una sola transacción. Con null, texto en blanco, fallo, editor en
//     solo lectura o destruido, o si en esa posición ya no está el mismo bloque (tipo, lenguaje o texto), no cambia nada.
// El DOM se prepara antes de importar Milkdown (su DOMPurify se ata a la ventana al cargarse).
import { test } from "node:test";
import assert from "node:assert/strict";
import { prepararDom } from "./fixtures/dom-editor.mjs";

const dom = prepararDom({ bloquesVisibles: true });
const win = dom.window;
const doc = win.document;
const { montarCrepe } = await import("../src/lib/editor-visual-crepe.ts");
const { vistaBloque } = await import("../src/lib/editor-visual.ts");
const { crearRenderizador } = await import("../src/lib/hardware-md.ts");
const { dibujarMermaidTexto } = await import("../src/scripts/mermaid.ts");
const { html } = crearRenderizador(win, { proyecto: "uuv" });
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
const rechazos = [];
process.on("unhandledRejection", (e) => rechazos.push(e));

const SVG = "http://www.w3.org/2000/svg";
const VALIDO = /^\s*(graph|flowchart|sequenceDiagram)\b/;
function svgFalso(fuente) {
  const svg = doc.createElementNS(SVG, "svg");
  const esFlow = /^\s*(graph|flowchart)\b/.test(fuente);
  svg.setAttribute("aria-roledescription", esFlow ? "flowchart-v2" : "sequence");
  svg.setAttribute("data-fuente", fuente);
  const g = doc.createElementNS(SVG, "g");
  g.setAttribute("class", "edgePaths");
  svg.append(g);
  const n = esFlow ? fuente.split("-->").length - 1 : 0;
  for (let i = 0; i < n; i++) {
    const p = doc.createElementNS(SVG, "path");
    p.setAttribute("class", "flowchart-link");
    p.setAttribute("d", `M${i},0L${i},40`);
    g.append(p);
  }
  return svg;
}
// Doble de la librería: dibuja lo que empieza por un tipo conocido y deja sin tocar lo demás (como Mermaid con suppressErrors).
function dobleMermaid() {
  const reg = { confs: [], fuentes: [] };
  const api = {
    initialize(conf) {
      reg.confs.push(conf);
    },
    async run({ nodes = [] } = {}) {
      for (const n of [...nodes]) {
        const fuente = n.textContent;
        reg.fuentes.push(fuente);
        if (!VALIDO.test(fuente)) continue;
        n.setAttribute("data-processed", "true");
        n.replaceChildren(svgFalso(fuente));
      }
    },
  };
  return { reg, cargar: async () => api, veces: (fuente) => reg.fuentes.filter((f) => f === fuente).length };
}

const UNO = "flowchart LR\n  a --> b";
const HOSTIL = 'flowchart LR\n  x["</code></pre><img src=x onerror=alert(1)><script>x</script>"] --> y';
const MALO = "esto no es mermaid";
const bloque = (texto, lenguaje = "mermaid") => "```" + lenguaje + "\n" + texto + "\n```";
const MD = ["Uno.", "", bloque(UNO), "", "Dos.", "", bloque(HOSTIL), "", bloque("print(1)", "python"), "", bloque(MALO), "", "Fin.", ""].join("\n");

async function montar(md, { editable = true, abrirDisenador, figuras } = {}) {
  const m = dobleMermaid();
  const raiz = doc.createElement("div");
  doc.body.append(raiz);
  // Sin diseñador inyectado, uno que falla la prueba si alguien lo abre (nunca el real: jsdom no tiene <dialog> modal).
  const abiertos = [];
  const ed = await montarCrepe(raiz, md, {
    renderizarBloque: (l, c) => vistaBloque(html, l, c, { editable }),
    dibujarMermaid: (destino, texto) => dibujarMermaidTexto(destino, texto, { cargar: m.cargar }),
    abrirDisenador: abrirDisenador ?? (async (t) => (abiertos.push(t), null)),
  });
  const figs = () => [...raiz.querySelectorAll("figure.hw-mermaid-previa")];
  const esperadas = figuras ?? (md.match(/```mermaid/g) ?? []).length;
  await hasta(() => figs().length === esperadas, `${esperadas} figuras de Mermaid en el editor (hay ${figs().length})`);
  await pausa(150);
  const botones = () => [...raiz.querySelectorAll("button[data-mermaid-editar]")];
  return { raiz, ed, m, figs, botones, abiertos };
}
// Posición y nodo de cada bloque de código del documento.
function bloques(ed) {
  const r = [];
  ed.vista.state.doc.descendants((nodo, pos) => {
    if (nodo.type.name === "code_block") r.push({ pos, nodo, lenguaje: nodo.attrs.language, texto: nodo.textContent });
  });
  return r;
}
const preVisible = (fig) => [...fig.querySelectorAll("pre")].filter((p) => !p.hidden && !p.closest("[hidden]"));

test("saneado de Crepe: la figura marcador llega con su clase, el código como texto y el botón «Editar diagrama»", async () => {
  const { raiz, ed, figs, botones } = await montar(MD);
  try {
    assert.equal(figs().length, 3, "una figura por bloque ```mermaid (el de python no lleva)");
    assert.equal(botones().length, 3, "un botón por figura");
    for (const fig of figs()) {
      assert.ok(fig.closest(".preview"), "la figura vive en el panel de vista previa del bloque");
      const b = fig.querySelector("button[data-mermaid-editar]");
      assert.ok(b, "el botón sobrevive al saneado");
      assert.equal(b.getAttribute("type"), "button");
      assert.equal(b.textContent.trim(), "Editar diagrama");
      assert.ok(b.classList.contains("hw-mermaid-editar"), "clase propia para los estilos");
      assert.equal(fig.querySelectorAll("button").length, 1, "ningún botón más (sin «Ampliar»)");
      assert.equal(fig.querySelector("img, script, iframe, object, embed, a[href], foreignObject"), null);
      for (const el of [fig, ...fig.querySelectorAll("*")]) {
        for (const a of el.attributes) {
          assert.doesNotMatch(a.name, /^on/i, `atributo ${a.name} en <${el.localName}>`);
          assert.doesNotMatch(a.value.replace(/\s/g, ""), /^javascript:/i);
        }
      }
    }
    assert.equal(raiz.querySelector(".zoom-open"), null, "sin botón «Ampliar» dentro del editor");
    assert.equal(doc.querySelector("img[src='x']"), null, "el texto hostil no crea elementos");
  } finally {
    await ed.destruir();
  }
});

test("dibujo tras la inserción: cada bloque válido queda con un solo SVG y el inválido se queda como código, sin mensajes", async () => {
  const { ed, m, figs } = await montar(MD);
  try {
    await hasta(() => figs().filter((f) => f.querySelector("svg")).length === 2, "los dos bloques válidos se dibujan");
    const [uno, hostil, malo] = figs();
    for (const [fig, fuente] of [[uno, UNO], [hostil, HOSTIL]]) {
      assert.equal(fig.querySelectorAll("svg").length, 1, "un solo dibujo");
      assert.equal(fig.querySelector("svg").getAttribute("data-fuente"), fuente, "se dibuja el texto exacto del bloque");
      assert.deepEqual(preVisible(fig), [], "con el dibujo a la vista el código ya no se muestra");
      assert.ok(fig.querySelector("button[data-mermaid-editar]"), "el botón sigue tras dibujar");
      assert.equal(fig.querySelectorAll("svg path.chispa").length, 1, "es el dibujo del portal (con chispa)");
    }
    assert.equal(malo.querySelector("svg"), null, "el inválido no se dibuja");
    assert.equal(malo.querySelector("pre > code.language-mermaid")?.textContent, MALO, "se queda como código");
    assert.equal(preVisible(malo).length, 1);
    assert.equal(malo.querySelector('[role="status"], [role="alert"]'), null, "sin avisos");
    assert.equal(malo.textContent.replace("Editar diagrama", "").trim(), MALO, "sin mensajes de error");
    assert.ok(malo.querySelector("button[data-mermaid-editar]"), "el inválido también se puede reabrir");
    assert.ok(m.reg.confs.length >= 1);
    for (const c of m.reg.confs) assert.equal(c.securityLevel, "strict");
  } finally {
    await ed.destruir();
  }
});

test("sin bucles: cada figura se dibuja una vez; al cambiar un bloque solo se dibuja ese, y el inválido no se reintenta", async () => {
  const { ed, m, figs } = await montar(MD);
  try {
    await hasta(() => m.veces(MALO) >= 1 && m.veces(UNO) >= 1 && m.veces(HOSTIL) >= 1, "los tres bloques se intentan dibujar");
    await pausa(400);
    assert.deepEqual([m.veces(UNO), m.veces(HOSTIL), m.veces(MALO)], [1, 1, 1], "una vez cada uno, también el que falla");
    const total = m.reg.fuentes.length;
    await pausa(400);
    assert.equal(m.reg.fuentes.length, total, "en reposo no se dibuja nada más (el dibujo no realimenta al observador)");
    // Cambia el texto del primer bloque: Crepe inserta una figura nueva y solo esa se dibuja.
    const NUEVO = "flowchart TD\n  p --> q --> r";
    const b = bloques(ed)[0];
    ed.vista.dispatch(ed.vista.state.tr.replaceWith(b.pos + 1, b.pos + b.nodo.nodeSize - 1, ed.vista.state.schema.text(NUEVO)));
    await hasta(() => figs()[0]?.querySelector("svg")?.getAttribute("data-fuente") === NUEVO, "el bloque cambiado se redibuja");
    await pausa(400);
    assert.equal(m.veces(NUEVO), 1);
    assert.deepEqual([m.veces(UNO), m.veces(HOSTIL), m.veces(MALO)], [1, 1, 1], "los demás no se vuelven a dibujar");
    assert.equal(figs()[0].querySelectorAll("svg").length, 1);
    // Escribir en un bloque que no es Mermaid no dibuja nada.
    const py = bloques(ed).find((x) => x.lenguaje === "python");
    const antes = m.reg.fuentes.length;
    ed.vista.dispatch(ed.vista.state.tr.insertText("x", py.pos + 1));
    await pausa(300);
    assert.equal(m.reg.fuentes.length, antes);
    assert.equal(figs().length, 3);
  } finally {
    await ed.destruir();
  }
});

test("«Editar diagrama» abre el diseñador con el texto de ESE bloque y al aceptar reemplaza solo ese bloque, en una transacción", async () => {
  const recibidos = [];
  const NUEVO = 'flowchart TD\n  s["Sensor"] --> j{"¿Listo?"}';
  const { ed, m, figs, botones } = await montar(MD, { abrirDisenador: async (t) => (recibidos.push(t), NUEVO) });
  try {
    await hasta(() => figs().filter((f) => f.querySelector("svg")).length === 2, "dibujados");
    let cambios = 0;
    const despachar = ed.vista.dispatch.bind(ed.vista);
    ed.vista.dispatch = (tr) => {
      if (tr.docChanged) cambios++;
      despachar(tr);
    };
    botones()[1].click();
    await hasta(() => ed.getMarkdown().includes(bloque(NUEVO)), "el segundo bloque pasa a tener el texto del diseñador");
    await pausa(150);
    assert.deepEqual(recibidos, [HOSTIL], "el diseñador se abre una vez, con el texto exacto del segundo bloque");
    assert.equal(cambios, 1, "una sola transacción que cambia el documento");
    const md = ed.getMarkdown();
    assert.ok(md.includes(bloque(UNO)), "el primer bloque no cambia");
    assert.ok(md.includes(bloque(MALO)), "ni el tercero");
    assert.ok(md.includes(bloque("print(1)", "python")), "ni el de python");
    assert.ok(!md.includes("<img"), "el texto viejo del segundo bloque ya no está");
    assert.equal(md.match(/```mermaid/g).length, 3, "no se añaden ni se quitan bloques");
    assert.deepEqual(bloques(ed).map((x) => x.lenguaje), ["mermaid", "mermaid", "python", "mermaid"], "el bloque sigue siendo ```mermaid");
    for (const t of ["Uno.", "Dos.", "Fin."]) assert.ok(md.includes(t), `sigue «${t}»`);
    assert.ok(md.indexOf("Dos.") < md.indexOf(bloque(NUEVO)) && md.indexOf(bloque(NUEVO)) < md.indexOf("```python"), "en su sitio");
    await hasta(() => figs()[1]?.querySelector("svg")?.getAttribute("data-fuente") === NUEVO, "la vista previa se redibuja con el texto nuevo");
    assert.equal(m.veces(UNO), 1, "el otro bloque no se redibuja");
  } finally {
    await ed.destruir();
  }
});

test("el texto que recibe el diseñador sale del documento, no del DOM de la figura", async () => {
  const recibidos = [];
  const { ed, figs, botones } = await montar(["Antes.", "", bloque(MALO), "", bloque(UNO), ""].join("\n"), { abrirDisenador: async (t) => (recibidos.push(t), null) });
  try {
    await hasta(() => figs()[1]?.querySelector("svg"), "dibujado");
    const code = figs()[0].querySelector("pre > code");
    assert.ok(code, "el bloque inválido conserva su código");
    code.textContent = "flowchart LR\n  manipulado --> enElDom";
    botones()[0].click();
    await hasta(() => recibidos.length === 1, "se abre el diseñador");
    assert.deepEqual(recibidos, [MALO]);
  } finally {
    await ed.destruir();
  }
});

test("cancelar, texto en blanco o un diseñador que falla no cambian nada ni dejan promesas rechazadas", async () => {
  const casos = [
    ["cancelar", async () => null],
    ["en blanco", async () => "  \n "],
    ["falla", async () => Promise.reject(new Error("sin diseñador"))],
  ];
  for (const [nombre, respuesta] of casos) {
    let abiertos = 0;
    const { ed, figs, botones } = await montar(MD, { abrirDisenador: (t) => (abiertos++, respuesta(t)) });
    const antes = rechazos.length;
    try {
      await hasta(() => figs().filter((f) => f.querySelector("svg")).length === 2, "dibujados");
      const md = ed.getMarkdown();
      const docAntes = ed.vista.state.doc;
      botones()[0].click();
      await hasta(() => abiertos === 1, `${nombre}: se abre el diseñador`);
      await pausa(200);
      assert.equal(ed.getMarkdown(), md, `${nombre}: el Markdown no cambia`);
      assert.ok(ed.vista.state.doc.eq(docAntes), `${nombre}: el documento no cambia`);
      assert.equal(rechazos.length, antes, `${nombre}: sin promesas rechazadas sueltas`);
      assert.equal(figs().length, 3);
    } finally {
      await ed.destruir();
    }
  }
});

test("si mientras el diseñador está abierto el bloque ya no es el mismo (otro texto, otro lenguaje u otro nodo), aceptar no hace nada", async () => {
  const casos = [
    ["texto cambiado", (ed, b) => ed.vista.dispatch(ed.vista.state.tr.insertText("%% nota\n", b.pos + 1))],
    ["otro lenguaje", (ed, b) => ed.vista.dispatch(ed.vista.state.tr.setNodeMarkup(b.pos, null, { ...b.nodo.attrs, language: "python" }))],
    ["documento reemplazado", (ed) => ed.reemplazarTodo("Otro texto, sin diagramas y bastante más largo que el bloque.\n")],
  ];
  for (const [nombre, cambiar] of casos) {
    let soltar;
    const { ed, botones } = await montar(["Antes.", "", bloque(UNO), "", "Después.", ""].join("\n"), { abrirDisenador: () => new Promise((r) => (soltar = r)) });
    const antes = rechazos.length;
    try {
      botones()[0].click();
      await hasta(() => typeof soltar === "function", `${nombre}: el diseñador se abrió`);
      cambiar(ed, bloques(ed)[0]);
      await pausa(100);
      const md = ed.getMarkdown();
      soltar("flowchart LR\n  aceptado --> tarde");
      await pausa(250);
      assert.equal(ed.getMarkdown(), md, `${nombre}: no se escribe sobre un bloque distinto`);
      assert.doesNotMatch(ed.getMarkdown(), /aceptado/);
      assert.equal(rechazos.length, antes, `${nombre}: sin promesas rechazadas sueltas`);
    } finally {
      await ed.destruir();
    }
  }
});

test("con el editor destruido y el diseñador aún abierto, aceptar después no lanza", async () => {
  let soltar;
  const { ed, botones } = await montar(["Antes.", "", bloque(UNO), ""].join("\n"), { abrirDisenador: () => new Promise((r) => (soltar = r)) });
  botones()[0].click();
  await hasta(() => typeof soltar === "function", "el diseñador se abrió");
  await ed.destruir();
  const antes = rechazos.length;
  soltar("flowchart LR\n  a --> c");
  await pausa(150);
  assert.equal(rechazos.length, antes, "sin promesas rechazadas sueltas");
});

test("en solo lectura (guardando) el botón no abre el diseñador; al volver a editable, sí", async () => {
  const { ed, botones, abiertos } = await montar(["Antes.", "", bloque(UNO), ""].join("\n"));
  try {
    ed.setSoloLectura(true);
    await pausa(50);
    botones()[0]?.click();
    await pausa(150);
    assert.deepEqual(abiertos, [], "en solo lectura no se abre");
    ed.setSoloLectura(false);
    await pausa(50);
    botones()[0].click();
    await hasta(() => abiertos.length === 1, "editable: se abre");
    assert.deepEqual(abiertos, [UNO]);
  } finally {
    await ed.destruir();
  }
});

test("sin permiso de edición (editable: false) la figura se dibuja igual pero no lleva ningún botón", async () => {
  const { raiz, ed, figs, abiertos } = await montar(MD, { editable: false });
  try {
    await hasta(() => figs().filter((f) => f.querySelector("svg")).length === 2, "los válidos se dibujan");
    assert.equal(raiz.querySelector("[data-mermaid-editar]"), null);
    assert.equal(raiz.querySelector(".preview figure.hw-mermaid-previa button"), null, "ningún botón en las figuras");
    figs()[0].click();
    await pausa(100);
    assert.deepEqual(abiertos, [], "un clic en la figura no abre nada");
  } finally {
    await ed.destruir();
  }
});

test("al cambiar de tema las figuras dibujadas se redibujan una vez con los colores nuevos; el inválido sigue como código", async () => {
  const { ed, m, figs } = await montar(MD);
  const raizDoc = doc.documentElement;
  const temaPrevio = raizDoc.getAttribute("data-theme");
  try {
    await hasta(() => figs().filter((f) => f.querySelector("svg")).length === 2, "dibujados");
    await pausa(200);
    assert.deepEqual([m.veces(UNO), m.veces(HOSTIL)], [1, 1]);
    raizDoc.setAttribute("data-theme", "light");
    await hasta(() => m.veces(UNO) === 2 && m.veces(HOSTIL) === 2, "se redibujan con el tema nuevo");
    await pausa(400);
    assert.deepEqual([m.veces(UNO), m.veces(HOSTIL)], [2, 2], "una sola vez por cambio de tema");
    assert.equal(m.reg.confs.at(-1).themeVariables.darkMode, false, "con los tokens del tema claro");
    for (const fig of figs().slice(0, 2)) {
      assert.equal(fig.querySelectorAll("svg").length, 1, "sigue habiendo un solo dibujo");
      assert.ok(fig.querySelector("button[data-mermaid-editar]"));
      assert.deepEqual(preVisible(fig), []);
    }
    assert.equal(figs()[2].querySelector("svg"), null);
    assert.equal(figs()[2].querySelector("pre > code.language-mermaid")?.textContent, MALO);
  } finally {
    await ed.destruir();
    if (temaPrevio === null) raizDoc.removeAttribute("data-theme");
    else raizDoc.setAttribute("data-theme", temaPrevio);
  }
});
