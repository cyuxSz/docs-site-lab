// Lote diag-mermaid-animado: una «chispa» recorre las aristas de los flowcharts que ya pinta Mermaid, sin sintaxis nueva.
// Contrato que fijan estos tests:
//   - `src/scripts/mermaid.ts` exporta `ponerChispas(svg)`: dado el <svg> ya dibujado, añade tras cada arista
//     (`g.edgePaths path.flowchart-link` de un SVG con aria-roledescription="flowchart-v2") un <path class="chispa">
//     hermano, con el mismo `d`, `pathLength="100"`, `aria-hidden="true"` y tres variables CSS en línea:
//       --chispa-aristas  n, las aristas con chispa del diagrama
//       --chispa-ciclo    máx(4,8 s, n × 0,6 s), en segundos
//       --chispa-retardo  i × ciclo / n, en segundos (el turno de la arista i, en el orden del SVG)
//     Con más de 16 aristas, o con otro tipo de diagrama, no añade nada. Es idempotente y no usa globales.
//   - `dibuja` la llama en las dos rutas (wiki y hardware), también al redibujar por cambio de tema.
//   - La animación es solo CSS, en `src/styles/mermaid-chispa.css` (importado en Base.astro); global.css no cambia.
// La ruta de la wiki (`renderMermaid`, que usa globales) se prueba en diag-mermaid-animado-wiki.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const modulo = () => import("../src/scripts/mermaid.ts");
const md = () => import("../src/lib/hardware-md.ts");
const ruta = (rel) => new URL(`../${rel}`, import.meta.url);
const leer = (rel) => readFileSync(ruta(rel), "utf8");
const RUTA_CSS = "src/styles/mermaid-chispa.css";
const leerCss = () => {
  assert.ok(existsSync(ruta(RUTA_CSS)), `falta ${RUTA_CSS}`);
  return leer(RUTA_CSS).replace(/\/\*[\s\S]*?\*\//g, "");
};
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

const rechazos = [];
process.on("unhandledRejection", (e) => rechazos.push(e));

const SVG = "http://www.w3.org/2000/svg";
const VARIABLES = ["--chispa-aristas", "--chispa-ciclo", "--chispa-retardo"];
const ATRIBUTOS = ["aria-hidden", "class", "d", "pathLength", "style"];

function ventana() {
  const win = new JSDOM('<!doctype html><html><head></head><body><article class="prose hw-lectura"></article><div class="prose hw-previa"></div></body></html>', {
    url: "https://docs.example/uuv/electronica/",
  }).window;
  win.lectura = win.document.querySelector(".hw-lectura");
  win.previa = win.document.querySelector(".hw-previa");
  return win;
}
const el = (doc, nombre, atributos = {}, padre = null) => {
  const nodo = doc.createElementNS(SVG, nombre);
  for (const [k, v] of Object.entries(atributos)) nodo.setAttribute(k, v);
  padre?.append(nodo);
  return nodo;
};
const dDe = (i) => `M${10 * i},0L${10 * i},40C${10 * i},60 ${10 * i + 5},80 ${10 * i + 9},100`;
function aristaEn(doc, grupo, i, extra = {}) {
  return el(
    doc,
    "path",
    {
      d: dDe(i),
      id: `L_N${i}_N${i + 1}_0`,
      class: "edge-thickness-normal edge-pattern-solid edge-thickness-normal edge-pattern-solid flowchart-link",
      style: ";",
      "data-edge": "true",
      "data-et": "edge",
      "data-id": `L_N${i}_N${i + 1}_0`,
      "marker-end": "url(#mermaid-1_flowchart-v2-pointEnd)",
      ...extra,
    },
    grupo,
  );
}
// SVG sintético con la forma del flowchart de Mermaid 11: svg[aria-roledescription=flowchart-v2] > g.root > g.edgePaths > path.flowchart-link.
function flowchart(doc, n, { rol = "flowchart-v2" } = {}) {
  const svg = el(doc, "svg", { id: "mermaid-1", class: "flowchart", viewBox: "0 0 200 100", role: "graphics-document document", "aria-roledescription": rol, style: "max-width: 200px;" });
  const raiz = el(doc, "g", { class: "root" }, svg);
  el(doc, "g", { class: "clusters" }, raiz);
  const aristas = el(doc, "g", { class: "edgePaths" }, raiz);
  for (let i = 0; i < n; i++) aristaEn(doc, aristas, i);
  el(doc, "g", { class: "edgeLabels" }, raiz);
  const nodos = el(doc, "g", { class: "nodes" }, raiz);
  el(doc, "rect", { class: "basic label-container", width: "40", height: "20" }, el(doc, "g", { class: "node default", id: "flowchart-N0-0" }, nodos));
  return svg;
}
const aristasDe = (svg) => [...svg.querySelectorAll("g.edgePaths path.flowchart-link")];
const chispasDe = (raiz) => [...raiz.querySelectorAll(".chispa")];
const segundos = (chispa, nombre) => {
  const v = chispa.style.getPropertyValue(nombre).trim();
  assert.match(v, /^\d+(\.\d+)?s$/, `${nombre} va en segundos (es «${v}»)`);
  return Number.parseFloat(v);
};
const cerca = (real, esperado, mensaje) => assert.ok(Math.abs(real - esperado) < 1e-6, `${mensaje}: esperaba ${esperado} y es ${real}`);
const cercaTodos = (reales, esperados, mensaje) => {
  assert.equal(reales.length, esperados.length, mensaje);
  reales.forEach((r, i) => cerca(r, esperados[i], mensaje));
};
const ciclos = (svg) => chispasDe(svg).map((c) => segundos(c, "--chispa-ciclo"));
const retardos = (svg) => chispasDe(svg).map((c) => segundos(c, "--chispa-retardo"));
const atributos = (nodo) => Object.fromEntries(nodo.getAttributeNames().map((k) => [k, nodo.getAttribute(k)]));
async function fn() {
  const { ponerChispas } = await modulo();
  assert.equal(typeof ponerChispas, "function", "src/scripts/mermaid.ts exporta ponerChispas(svg)");
  return ponerChispas;
}

// ---------- C1. Una chispa por arista, en el orden del SVG ----------

test("C1: cada arista del flowchart recibe una chispa hermana, justo detrás de ella y en el orden del SVG", async () => {
  const ponerChispas = await fn();
  const { document } = ventana();
  const svg = flowchart(document, 5);
  document.body.append(svg);
  const aristas = aristasDe(svg);
  ponerChispas(svg);
  const chispas = chispasDe(svg);
  assert.equal(chispas.length, 5, "una chispa por arista");
  chispas.forEach((c, i) => {
    assert.equal(c.previousElementSibling, aristas[i], `la chispa ${i} va justo detrás de su arista (mismo grupo, mismas transformaciones)`);
    assert.equal(c.getAttribute("d"), dDe(i), "con el mismo trazado");
    assert.equal(c.namespaceURI, SVG);
    assert.equal(c.localName, "path");
    assert.equal(c.ownerDocument, document);
  });
  assert.deepEqual(aristasDe(svg), aristas, "las aristas siguen siendo las mismas: la chispa no cuenta como arista");
});

test("C1: funciona con un SVG suelto (sin insertar en el documento) y sin globales de navegador", async () => {
  const ponerChispas = await fn();
  assert.equal(typeof globalThis.document, "undefined", "este archivo no pone globales");
  const { document } = ventana();
  const svg = flowchart(document, 2);
  assert.doesNotThrow(() => ponerChispas(svg));
  assert.equal(chispasDe(svg).length, 2);
  assert.equal(chispasDe(document).length, 0, "no toca el documento, solo el SVG que recibe");
});

test("C1: las aristas de un subgrafo (g.root anidado con su propio g.edgePaths) también cuentan, en orden de documento", async () => {
  const ponerChispas = await fn();
  const { document } = ventana();
  const svg = flowchart(document, 2);
  const interior = el(document, "g", { class: "root", transform: "translate(40, 20)" });
  svg.querySelector("g.clusters").after(interior);
  const grupo = el(document, "g", { class: "edgePaths" }, interior);
  const anidada = aristaEn(document, grupo, 7);
  ponerChispas(svg);
  const chispas = chispasDe(svg);
  assert.equal(chispas.length, 3);
  assert.equal(chispas[0].previousElementSibling, anidada, "la del subgrafo aparece antes en el SVG: va primero");
  assert.equal(chispas[0].parentNode, grupo, "y se queda dentro del grupo transformado de su arista");
  cercaTodos(retardos(svg), [0, 1.6, 3.2], "un solo ciclo para todo el diagrama");
});

// ---------- C2. La chispa es decorativa y solo copia el trazado ----------

test("C2: la chispa lleva clase «chispa», pathLength=100 y aria-hidden=true; nada de marker-*, id ni datos de la arista", async () => {
  const ponerChispas = await fn();
  const { document } = ventana();
  const svg = flowchart(document, 3);
  aristasDe(svg)[1].setAttribute("marker-start", "url(#mermaid-1_flowchart-v2-pointStart)");
  aristasDe(svg)[1].setAttribute("marker-mid", "url(#x)");
  ponerChispas(svg);
  for (const c of chispasDe(svg)) {
    assert.equal(c.getAttribute("class"), "chispa", "solo la clase «chispa» (sin flowchart-link ni las de grosor)");
    assert.equal(c.getAttribute("pathLength"), "100");
    assert.equal(c.getAttribute("aria-hidden"), "true");
    for (const a of ["marker-end", "marker-start", "marker-mid", "id", "data-id", "data-edge", "data-et", "fill", "stroke"]) assert.equal(c.hasAttribute(a), false, `sin ${a}`);
    assert.deepEqual(c.getAttributeNames().filter((a) => !ATRIBUTOS.includes(a)), [], `solo ${ATRIBUTOS.join(", ")}`);
    assert.equal(c.childNodes.length, 0);
  }
});

test("C2: de una arista con atributos hostiles solo pasa `d`, tal cual; el estilo en línea son únicamente las variables --chispa-*", async () => {
  const ponerChispas = await fn();
  const { document } = ventana();
  const svg = flowchart(document, 1);
  const d = 'M0,0L10,10"/><script>alert(1)</script><path d="';
  aristaEn(document, svg.querySelector("g.edgePaths"), 1, {
    d,
    onclick: "alert(1)",
    onload: "alert(1)",
    href: "javascript:alert(1)",
    "xlink:href": "javascript:alert(1)",
    style: "stroke: red; background: url(https://malo.example/x)",
    filter: "url(https://malo.example/f.svg#f)",
    tabindex: "0",
  });
  ponerChispas(svg);
  const chispas = chispasDe(svg);
  assert.equal(chispas.length, 2);
  const c = chispas[1];
  assert.equal(c.getAttribute("d"), d, "el trazado se copia como valor de atributo, sin interpretarlo");
  assert.deepEqual(c.getAttributeNames().filter((a) => !ATRIBUTOS.includes(a)), []);
  assert.equal(svg.querySelectorAll("script").length, 0);
  assert.equal(svg.querySelectorAll("path").length, 4, "dos aristas y dos chispas, ningún nodo de más");
  for (const x of chispas) {
    assert.deepEqual([...x.style].sort(), VARIABLES, "en línea solo van las variables que dependen del diagrama");
    assert.doesNotMatch(x.getAttribute("style"), /red|url\(|malo/);
  }
});

test("C2: no cambia lo que anuncia el diagrama: los atributos del <svg>, de las aristas y de los nodos quedan igual", async () => {
  const ponerChispas = await fn();
  const { document } = ventana();
  const svg = flowchart(document, 4);
  const antes = { svg: atributos(svg), aristas: aristasDe(svg).map(atributos), nodos: svg.querySelector("g.nodes").outerHTML, n: svg.querySelectorAll("*").length };
  ponerChispas(svg);
  assert.deepEqual(atributos(svg), antes.svg);
  assert.deepEqual(aristasDe(svg).map(atributos), antes.aristas, "las aristas conservan clase, estilo y puntas de flecha");
  assert.equal(svg.querySelector("g.nodes").outerHTML, antes.nodos);
  assert.equal(svg.querySelectorAll("*").length, antes.n + 4, "solo se añaden las cuatro chispas");
  assert.equal(svg.querySelectorAll("style, animate, animateMotion, animateTransform, set, title, desc, text").length, 0, "sin SMIL, sin <style> y sin textos nuevos");
});

test("C2: una arista sin `d` (o con `d` vacío) se salta y no cuenta para el reparto", async () => {
  const ponerChispas = await fn();
  const { document } = ventana();
  const svg = flowchart(document, 4);
  const aristas = aristasDe(svg);
  aristas[1].removeAttribute("d");
  aristas[2].setAttribute("d", "  ");
  ponerChispas(svg);
  const chispas = chispasDe(svg);
  assert.deepEqual(chispas.map((c) => c.previousElementSibling), [aristas[0], aristas[3]]);
  assert.deepEqual(chispas.map((c) => c.style.getPropertyValue("--chispa-aristas").trim()), ["2", "2"]);
  cercaTodos(retardos(svg), [0, 2.4], "turnos de las dos aristas con trazado");
});

// ---------- C3. Una sola chispa a la vez: turnos dentro de un ciclo común ----------

test("C3: ciclo = máx(4,8 s, n × 0,6 s) y la arista i empieza en i × ciclo / n", async () => {
  const ponerChispas = await fn();
  const { document } = ventana();
  for (const [n, ciclo] of [
    [1, 4.8],
    [2, 4.8],
    [3, 4.8],
    [8, 4.8],
    [9, 5.4],
    [12, 7.2],
    [16, 9.6],
  ]) {
    const svg = flowchart(document, n);
    ponerChispas(svg);
    const chispas = chispasDe(svg);
    assert.equal(chispas.length, n, `${n} aristas`);
    ciclos(svg).forEach((c) => cerca(c, ciclo, `ciclo con ${n} aristas`));
    retardos(svg).forEach((r, i) => cerca(r, (i * ciclo) / n, `turno de la arista ${i} de ${n}`));
    for (const c of chispas) assert.equal(c.style.getPropertyValue("--chispa-aristas").trim(), String(n), "cada chispa sabe entre cuántas se reparte el ciclo");
  }
});

test("C3: los turnos no se solapan: retardos crecientes, separados un turno (ciclo / n) y el último termina con el ciclo", async () => {
  const ponerChispas = await fn();
  const { document } = ventana();
  for (const n of [2, 5, 8, 13, 16]) {
    const svg = flowchart(document, n);
    ponerChispas(svg);
    const r = retardos(svg);
    const ciclo = ciclos(svg)[0];
    const turno = ciclo / n;
    assert.equal(r[0], 0, "la primera arista arranca el ciclo");
    for (let i = 1; i < n; i++) cerca(r[i] - r[i - 1], turno, `separación entre las aristas ${i - 1} y ${i} (n=${n})`);
    cerca(r[n - 1] + turno, ciclo, `la última termina con el ciclo (n=${n})`);
    assert.ok(turno >= 0.6 - 1e-9, "ningún turno dura menos de 0,6 s");
  }
});

test("C3: las variables van en cada chispa, no en el <svg>: el clon del diálogo «Ampliar» (cloneNode + sin style) las conserva", async () => {
  const ponerChispas = await fn();
  const { document } = ventana();
  const svg = flowchart(document, 3);
  ponerChispas(svg);
  assert.equal(svg.getAttribute("style"), "max-width: 200px;", "el estilo del <svg> no se toca");
  const copia = svg.cloneNode(true);
  copia.removeAttribute("style");
  assert.equal(chispasDe(copia).length, 3);
  cercaTodos(retardos(copia), [0, 1.6, 3.2], "turnos en el clon");
  cercaTodos(ciclos(copia), [4.8, 4.8, 4.8], "ciclo en el clon");
  for (const c of chispasDe(copia)) assert.equal(c.getAttribute("aria-hidden"), "true");
});

// ---------- C4. Tope, diagramas sin aristas, otros tipos e idempotencia ----------

test("C4: con más de 16 aristas el diagrama queda estático; con 0 aristas no se añade nada", async () => {
  const ponerChispas = await fn();
  const { document } = ventana();
  for (const n of [0, 17, 18, 40]) {
    const svg = flowchart(document, n);
    const antes = svg.outerHTML;
    assert.doesNotThrow(() => ponerChispas(svg));
    assert.equal(chispasDe(svg).length, 0, `${n} aristas: sin chispas`);
    assert.equal(svg.outerHTML, antes, `${n} aristas: el SVG queda exactamente igual`);
  }
  const justo = flowchart(document, 16);
  ponerChispas(justo);
  assert.equal(chispasDe(justo).length, 16, "16 todavía se anima");
});

test("C4: otros tipos de diagrama no reciben chispas aunque tengan g.edgePaths o trazos parecidos", async () => {
  const ponerChispas = await fn();
  const { document } = ventana();
  for (const rol of ["sequence", "classDiagram", "stateDiagram", "er", "gantt", "pie", "flowchart", ""]) {
    const svg = flowchart(document, 3, { rol });
    if (!rol) svg.removeAttribute("aria-roledescription");
    el(document, "path", { class: "messageLine0", d: "M0,0L10,0" }, svg);
    el(document, "path", { class: "relation", d: "M0,0L10,0" }, svg.querySelector("g.edgePaths"));
    const antes = svg.outerHTML;
    assert.doesNotThrow(() => ponerChispas(svg));
    assert.equal(svg.outerHTML, antes, `aria-roledescription="${rol}": intacto`);
  }
});

test("C4: en un flowchart solo cuentan los path.flowchart-link dentro de g.edgePaths", async () => {
  const ponerChispas = await fn();
  const { document } = ventana();
  const svg = flowchart(document, 2);
  el(document, "path", { class: "flowchart-link", d: "M0,0L5,5" }, svg.querySelector("g.nodes"));
  el(document, "path", { class: "arrowMarkerPath", d: "M0,0L5,5" }, el(document, "marker", { id: "mermaid-1_flowchart-v2-pointEnd" }, svg));
  el(document, "path", { class: "otra", d: "M0,0L5,5" }, svg.querySelector("g.edgePaths"));
  ponerChispas(svg);
  assert.equal(chispasDe(svg).length, 2);
  assert.ok(chispasDe(svg).every((c) => c.parentNode === svg.querySelector("g.edgePaths")));
});

test("C4: es idempotente: llamarla dos o tres veces deja las mismas chispas, sin duplicados ni chispas de chispas", async () => {
  const ponerChispas = await fn();
  const { document } = ventana();
  const svg = flowchart(document, 6);
  ponerChispas(svg);
  const primera = svg.outerHTML;
  ponerChispas(svg);
  ponerChispas(svg);
  assert.equal(chispasDe(svg).length, 6);
  assert.equal(svg.outerHTML, primera, "el SVG no cambia en las llamadas siguientes");
  assert.equal(aristasDe(svg).length, 6);
});

// ---------- C5. Ruta de hardware: lectura y vista previa, y redibujo por tema ----------

const bloque = (cuerpo) => "```mermaid\n" + cuerpo + "\n```\n";
const cadena = (n) => "flowchart LR\n" + Array.from({ length: n }, (_, i) => `  N${i}-->N${i + 1}`).join("\n");
const SECUENCIA = "sequenceDiagram\n  Ana->>Luis: hola\n  Luis-->>Ana: qué tal";
async function pintar(win, raiz, texto) {
  const { crearRenderizador } = await md();
  raiz.replaceChildren(crearRenderizador(win, { proyecto: "uuv" }).fragmento(texto));
}
// Doble de mermaid.run: un flowchart con tantas aristas como «-->» tenga la fuente; lo demás, un SVG de otro tipo.
function dobleMermaid(win) {
  const reg = { runs: 0 };
  const api = {
    initialize() {},
    async run({ nodes = [] } = {}) {
      reg.runs++;
      for (const n of [...nodes]) {
        if (n.getAttribute("data-processed")) continue;
        n.setAttribute("data-processed", "true");
        const fuente = n.textContent;
        const esFlowchart = /^\s*(graph|flowchart)\b/.test(fuente);
        const svg = flowchart(win.document, esFlowchart ? fuente.split("-->").length - 1 : 2, { rol: esFlowchart ? "flowchart-v2" : "sequence" });
        n.replaceChildren(svg);
      }
    },
  };
  return { reg, cargar: async () => api };
}
const svgsDe = (raiz) => [...raiz.querySelectorAll(".mermaid > svg")];
const cuentas = (raiz) => svgsDe(raiz).map((s) => chispasDe(s).length);

test("C5: en la lectura y en la vista previa de hardware, cada flowchart dibujado queda con sus chispas; el de secuencia y el de más de 16, sin ellas", async () => {
  const { dibujarMermaidEn } = await modulo();
  const win = ventana();
  const m = dobleMermaid(win);
  await pintar(win, win.lectura, `${bloque(cadena(3))}\n${bloque(SECUENCIA)}\n${bloque(cadena(17))}`);
  await pintar(win, win.previa, bloque(cadena(9)));
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  dibujarMermaidEn(win.previa, { cargar: m.cargar });
  await hasta(() => svgsDe(win.lectura).length === 3 && svgsDe(win.previa).length === 1, "se dibujan los cuatro diagramas");
  await hasta(() => win.document.querySelectorAll(".zoom-open").length === 4, "los cuatro botones");
  assert.deepEqual(cuentas(win.lectura), [3, 0, 0], "lectura: 3 aristas animadas, secuencia y 17 aristas estáticos");
  assert.deepEqual(cuentas(win.previa), [9], "vista previa");
  cercaTodos(retardos(svgsDe(win.lectura)[0]), [0, 1.6, 3.2], "turnos en la lectura");
  ciclos(svgsDe(win.previa)[0]).forEach((c) => cerca(c, 5.4, "ciclo de 9 aristas"));
  assert.equal(win.document.querySelectorAll("button").length, 4, "sin controles nuevos: solo «Ampliar»");
  assert.equal(win.document.querySelectorAll(".chispa:not([aria-hidden=true])").length, 0);
  assert.deepEqual(rechazos, []);
});

test("C5: al cambiar data-theme se redibuja y el SVG nuevo trae sus chispas, una por arista, sin duplicados", async () => {
  const { dibujarMermaidEn } = await modulo();
  const win = ventana();
  const m = dobleMermaid(win);
  await pintar(win, win.lectura, `${bloque(cadena(4))}\n${bloque(SECUENCIA)}`);
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  await hasta(() => svgsDe(win.lectura).length === 2 && win.lectura.querySelectorAll(".zoom-open").length === 2, "primer dibujo");
  assert.deepEqual(cuentas(win.lectura), [4, 0]);
  for (const tema of ["light", "dark", "light"]) {
    const viejos = svgsDe(win.lectura);
    const antes = m.reg.runs;
    win.document.documentElement.dataset.theme = tema;
    await hasta(() => m.reg.runs > antes && svgsDe(win.lectura).length === 2 && svgsDe(win.lectura).every((s, i) => s !== viejos[i]), `SVG nuevos con el tema ${tema}`);
    await hasta(() => win.lectura.querySelectorAll(".zoom-open").length === 2, "botones tras redibujar");
    assert.deepEqual(cuentas(win.lectura), [4, 0], `tema ${tema}: cuatro chispas, ni una más`);
    assert.equal(chispasDe(win.document).length, 4, "no quedan chispas sueltas fuera de los SVG vigentes");
    cercaTodos(retardos(svgsDe(win.lectura)[0]), [0, 1.2, 2.4, 3.6], "turnos tras cambiar de tema");
  }
  assert.deepEqual(rechazos, []);
});

test("C5: volver a llamar a dibujarMermaidEn sobre una raíz ya dibujada no duplica chispas", async () => {
  const { dibujarMermaidEn } = await modulo();
  const win = ventana();
  const m = dobleMermaid(win);
  await pintar(win, win.previa, bloque(cadena(5)));
  dibujarMermaidEn(win.previa, { cargar: m.cargar });
  await hasta(() => svgsDe(win.previa).length === 1 && win.previa.querySelectorAll(".zoom-open").length === 1, "se dibuja");
  dibujarMermaidEn(win.previa, { cargar: m.cargar });
  dibujarMermaidEn(win.previa, { cargar: m.cargar });
  await pausa(40);
  assert.deepEqual(cuentas(win.previa), [5]);
});

// ---------- C6. La animación es solo CSS; el script no añade observadores, temporizadores ni HTML ----------

test("C6: ponerChispas vive en mermaid.ts, se llama desde `dibuja` tras mermaid.run y no añade observadores, temporizadores ni HTML", () => {
  const fuente = leer("src/scripts/mermaid.ts");
  assert.match(fuente, /export function ponerChispas\(/, "mermaid.ts exporta ponerChispas");
  assert.doesNotMatch(fuente, /^import\s/m, "mermaid.ts sigue sin imports estáticos: la función vive aquí, bajo las guardas de este archivo");
  const dibuja = fuente.slice(fuente.indexOf("async function dibuja("), fuente.indexOf("let dialog"));
  assert.match(dibuja, /await mermaid\.run\([\s\S]*ponerChispas\(/, "se llama después de dibujar, en la función que comparten la wiki y hardware");
  assert.equal(fuente.match(/new (win\.)?MutationObserver\(/g)?.length, 2, "los dos observadores de tema de siempre, ninguno nuevo");
  assert.equal(fuente.match(/new (IO|IntersectionObserver)\(/g)?.length, 2, "los dos IntersectionObserver de siempre");
  assert.doesNotMatch(fuente, /setTimeout|setInterval|requestAnimationFrame|requestIdleCallback|\.animate\(|ResizeObserver/, "la animación es solo CSS");
  assert.equal(fuente.match(/\.(innerHTML|outerHTML)\b|insertAdjacentHTML/g)?.length ?? 0, 1, "solo el innerHTML fijo del diálogo de zoom");
  assert.doesNotMatch(fuente, /cloneNode\((?!true\) as SVGSVGElement)/, "las chispas se crean con createElementNS; el único cloneNode es el del diálogo");
  assert.match(fuente, /createElementNS\(/, "las chispas se crean con createElementNS");
  assert.match(fuente, /securityLevel:\s*"strict"/, "securityLevel sigue en strict");
  assert.equal(JSON.parse(leer("package.json")).dependencies.mermaid, "11.17.2", "sin tocar dependencias");
});

// ---------- C7. Hoja de estilos propia ----------

// Cuerpo del primer bloque cuya cabecera casa con `cabecera` (cuenta llaves para llegar al cierre).
function cuerpoDe(css, cabecera) {
  const m = cabecera.exec(css);
  if (!m) return null;
  const abre = css.indexOf("{", m.index);
  let nivel = 0;
  for (let i = abre; i < css.length; i++) {
    if (css[i] === "{") nivel++;
    if (css[i] === "}" && --nivel === 0) return css.slice(abre + 1, i);
  }
  return null;
}
// Declaraciones de todas las reglas de primer nivel (fuera de @media y @keyframes) cuyo selector nombra .chispa.
function reglasBase(css) {
  let resto = css;
  for (;;) {
    const m = /@(media|keyframes|supports)[^{]*\{/.exec(resto);
    if (!m) break;
    const cuerpo = cuerpoDe(resto.slice(m.index), /@/);
    resto = resto.slice(0, m.index) + resto.slice(m.index + m[0].length + cuerpo.length + 1);
  }
  return [...resto.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((r) => /\.chispa\b/.test(r[1])).map((r) => ({ selector: r[1].trim(), cuerpo: r[2] }));
}

test("C7: mermaid-chispa.css se importa en Base.astro junto a kicad.css y global.css no cambia", () => {
  const base = leer("src/layouts/Base.astro");
  assert.match(base, /import "\.\.\/styles\/kicad\.css";\r?\nimport "\.\.\/styles\/mermaid-chispa\.css";/, "Base.astro importa mermaid-chispa.css justo después de kicad.css");
  assert.ok(existsSync(ruta(RUTA_CSS)), `existe ${RUTA_CSS}`);
  const global = leer("src/styles/global.css");
  assert.doesNotMatch(global.replace(/\/\*[\s\S]*?\*\//g, ""), /chispa/i, "los estilos nuevos no van en global.css (otra rama lo está tocando)");
  assert.match(global, /\.prose \.mermaid \{ display: flex;/);
  assert.match(global, /\.prose \.mermaid \{ position: relative; cursor: zoom-in; \}/);
  for (const rel of ["src/pages/[project]/[disciplina].astro", "src/scripts/hardware-editor.ts", "src/styles/kicad.css"]) assert.doesNotMatch(leer(rel), /chispa/i, `${rel} no se toca`);
});

test("C7: la chispa es un guion corto con el acento del portal: sin relleno, extremos redondeados y sin recibir clics", () => {
  const css = leerCss();
  const reglas = reglasBase(css);
  assert.ok(reglas.length >= 1, "hay al menos una regla para .chispa");
  const todo = reglas.map((r) => r.cuerpo).join(";");
  assert.match(todo, /(^|[;\s])stroke:\s*var\(--accent\)\s*(;|$)/, "color: el acento, que ya sigue al tema y al proyecto");
  assert.match(todo, /fill:\s*none/);
  assert.match(todo, /stroke-linecap:\s*round/);
  assert.match(todo, /stroke-width:\s*[\d.]+(px)?\s*(;|$)/);
  assert.match(todo, /pointer-events:\s*none/);
  assert.match(todo, /stroke-dasharray:\s*6[ ,]+\S/, "un guion de 6 sobre pathLength=100 y un hueco mayor que el trazo");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(/i, "ningún color fijo");
  assert.doesNotMatch(css, /marker-(start|mid|end)|content:/, "sin puntas de flecha ni textos");
  for (const { selector } of [...css.matchAll(/([^{}]+)\{/g)].map((m) => ({ selector: m[1] })).filter((r) => /\.chispa\b/.test(r.selector))) {
    assert.doesNotMatch(selector, /\.prose|\.mermaid\b/, `«${selector.trim()}» también debe aplicar al clon del diálogo «Ampliar», que vive fuera de .prose .mermaid`);
  }
});

test("C7: la animación es un @keyframes de stroke-dashoffset gobernado por las tres variables de cada chispa", () => {
  const css = leerCss();
  const nombre = /@keyframes\s+([\w-]+)/.exec(css)?.[1];
  assert.ok(nombre, "hay un @keyframes");
  const fotogramas = cuerpoDe(css, /@keyframes\s+[\w-]+/);
  assert.ok((fotogramas.match(/stroke-dashoffset:/g) ?? []).length >= 2, "el guion viaja del origen al destino moviendo stroke-dashoffset");
  assert.doesNotMatch(fotogramas, /opacity|transform|filter|stroke-width/, "solo se mueve el guion: sin parpadeos ni escalados");
  const todo = reglasBase(css).map((r) => r.cuerpo).join(";");
  assert.match(todo, new RegExp(`animation(-name)?:[^;]*\\b${nombre}\\b`), "la chispa usa ese @keyframes");
  assert.match(todo, /animation[^;]*infinite|animation-iteration-count:\s*infinite/, "al terminar la última arista vuelve a empezar");
  for (const v of VARIABLES) assert.match(css, new RegExp(`var\\(${v}\\b`), `el CSS consume ${v}`);
  assert.match(todo, /animation(-duration)?:[^;]*var\(--chispa-ciclo\b/, "todas las chispas comparten la duración del ciclo");
  assert.match(todo, /animation(-delay)?:[^;]*var\(--chispa-retardo\b/, "y cada una espera su turno");
});

test("C7: el calc del recorrido de la chispa lleva unidades (un calc() de números sin unidad no vale para stroke-dashoffset)", () => {
  const css = leerCss();
  const declaraciones = [...css.matchAll(/stroke-dashoffset:\s*([^;}]+)/g)].map((m) => m[1].trim());
  assert.ok(declaraciones.length >= 3, "reposo, from y to declaran stroke-dashoffset");
  for (const valor of declaraciones) {
    const sinVariables = valor.replace(/var\([^)]*\)/g, "");
    const numeros = sinVariables.match(/(?<![\w.-])-?\d*\.?\d+(?![\w.%])/g) ?? [];
    const conUnidad = sinVariables.match(/-?\d*\.?\d+px\b/g) ?? [];
    assert.deepEqual(numeros.filter((n) => Number(n) !== 0), [], `«${valor}» tiene números sin unidad`);
    assert.ok(conUnidad.length >= 1, `«${valor}» usa px`);
  }
  const fotogramas = cuerpoDe(css, /@keyframes\s+[\w-]+/);
  assert.match(fotogramas, /from\s*\{[^}]*stroke-dashoffset:\s*20px/, "el from usa px");
  assert.match(fotogramas, /to\s*\{[^}]*stroke-dashoffset:\s*calc\(\s*20px\s*-\s*126px\s*\*\s*var\(--chispa-aristas\)\s*\)/, "el to usa calc con px");
});

// ---------- C8. Movimiento reducido e impresión ----------

test("C8: con prefers-reduced-motion: reduce no hay animación y la chispa no se ve (no queda un guion parado)", () => {
  const css = leerCss();
  const reducido = cuerpoDe(css, /@media[^{]*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
  assert.ok(reducido, "hay un @media (prefers-reduced-motion: reduce)");
  assert.match(reducido, /\.chispa\b[^{}]*\{[^{}]*display:\s*none/, "la chispa se quita del todo");
  assert.doesNotMatch(css, /prefers-reduced-motion:\s*no-preference/, "se apaga con reduce; no se enciende con no-preference (un navegador sin la consulta la vería quieta)");
});

test("C8: al imprimir tampoco se ve", () => {
  const css = leerCss();
  const impresion = cuerpoDe(css, /@media\s+print\b/);
  assert.ok(impresion, "hay un @media print");
  assert.match(impresion, /\.chispa\b[^{}]*\{[^{}]*display:\s*none/);
});
