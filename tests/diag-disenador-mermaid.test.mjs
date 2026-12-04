// Lote diag-disenador-mermaid (sub-lote A): diseñador de Mermaid = texto a la izquierda, vista previa a la derecha y tres
// botones que ESCRIBEN el texto. El texto es la única fuente de verdad. Contrato que fijan estos tests:
//   - `src/lib/mermaid-disenador.ts` (puro, sin DOM):
//       PLANTILLA_MERMAID            flowchart LR con dos nodos y una flecha
//       MAX_ETIQUETA = 80            tope de una etiqueta, antes de escapar
//       FORMAS                       [{ id, nombre, abre, cierra }]: rectangulo [ ], redondeado ( ), rombo { }, circulo (( ))
//       esFlowchart(texto)           la primera línea útil (sin blancos ni comentarios %%) empieza por flowchart o graph
//       listarNodos(texto)           [{ id, etiqueta }] en orden de aparición; [] si no es un flowchart
//       limpiarEtiqueta(cruda)       una línea, sin %% y como mucho MAX_ETIQUETA caracteres; después # " < > | pasan a entidades
//                                    de Mermaid (#35; #quot; #lt; #gt; #124;) y el acento grave a comilla simple
//       anadirNodo(texto, etiqueta)            añade `  nK["etiqueta"]` con el menor K libre
//       anadirFlecha(texto, de, a, etiqueta?)  añade `  de --> a` o `  de -->|"etiqueta"| a`; de y a deben existir
//       cambiarForma(texto, id, forma)         reescribe los corchetes de la declaración del nodo, etiqueta entre comillas
//     Las tres operaciones devuelven el texto IGUAL si no aplican (no es flowchart, etiqueta vacía, id o forma desconocidos).
//   - `src/scripts/mermaid.ts` exporta además `dibujarMermaidTexto(destino, texto, { cargar }?) => Promise<boolean>`:
//     dibuja `texto` dentro de `destino` con el mismo `dibuja` strict de siempre; true si quedó un SVG. Sin botón «Ampliar».
//   - `src/lib/mermaid-disenador-ui.ts` exporta `abrirDisenador({ doc?, texto?, dibujar, retardo? }) => Promise<string | null>`:
//     crea el <dialog class="mermaid-disenador"> de forma síncrona, lo abre con showModal() y resuelve con el texto o null.
//   - `src/styles/mermaid-disenador.css`, importado en Base.astro.
// El ítem del menú «/» se prueba en diag-disenador-mermaid-editor.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const ops = () => import("../src/lib/mermaid-disenador.ts");
const ui = () => import("../src/lib/mermaid-disenador-ui.ts");
const mermaid = () => import("../src/scripts/mermaid.ts");
const ruta = (rel) => new URL(`../${rel}`, import.meta.url);
const leer = (rel) => readFileSync(ruta(rel), "utf8");
const leerSi = (rel) => {
  assert.ok(existsSync(ruta(rel)), `falta ${rel}`);
  return leer(rel);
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

// Separadores de línea y de párrafo Unicode (se escriben por código para que no haya ninguno literal en este archivo).
const SEPARADORES = [String.fromCharCode(0x2028), String.fromCharCode(0x2029)];
const HOSTILES = [
  '"]; click A href "javascript:alert(1)"',
  '%%{init: {"securityLevel": "loose"}}%%',
  "uno\ndos\r\ntres",
  "<img src=x onerror=alert(1)>",
  "`**negrita**`",
  'fin"]\n  click A call alert(1)\n  X["',
  `a${SEPARADORES[0]}b${SEPARADORES[1]}c`,
];
const DIAGRAMA = ["flowchart TD", "  A[Sensor] --> B(\"Jetson Orin\")", "  B --> C{¿Listo?}", "  C -->|sí| D((Fin))", "  E"].join("\n");
const SECUENCIA = "sequenceDiagram\n  Ana->>Luis: hola";
const lineas = (t) => t.replace(/\s+$/, "").split("\n");

// ---------- 1. operaciones de texto ----------

test("plantilla, formas y tope: un flowchart LR con dos nodos y una flecha; cuatro formas cerradas", async () => {
  const m = await ops();
  assert.equal(typeof m.PLANTILLA_MERMAID, "string");
  assert.match(m.PLANTILLA_MERMAID, /^flowchart LR\n/);
  assert.equal(m.esFlowchart(m.PLANTILLA_MERMAID), true);
  assert.equal(m.listarNodos(m.PLANTILLA_MERMAID).length, 2);
  assert.equal(m.PLANTILLA_MERMAID.match(/-->/g)?.length, 1);
  assert.equal(m.MAX_ETIQUETA, 80);
  assert.deepEqual(
    m.FORMAS.map((f) => [f.id, f.nombre, f.abre, f.cierra]),
    [
      ["rectangulo", "Rectángulo", "[", "]"],
      ["redondeado", "Redondeado", "(", ")"],
      ["rombo", "Rombo", "{", "}"],
      ["circulo", "Círculo", "((", "))"],
    ],
  );
});

test("esFlowchart: flowchart o graph en la primera línea útil; lo demás no", async () => {
  const { esFlowchart } = await ops();
  for (const t of ["flowchart LR\n A-->B", "graph TD\n A-->B", "\n\n  flowchart TB", "%% nota\nflowchart LR\n A", "flowchart"]) assert.equal(esFlowchart(t), true, JSON.stringify(t));
  for (const t of ["", "   ", SECUENCIA, "classDiagram\n A <|-- B", "pie title x", "flowcharts LR", "graphql", "texto\nflowchart LR"]) assert.equal(esFlowchart(t), false, JSON.stringify(t));
});

test("listarNodos: id y etiqueta en orden de aparición, con las cuatro formas, flechas con y sin texto y nodos sueltos", async () => {
  const { listarNodos } = await ops();
  assert.deepEqual(listarNodos(DIAGRAMA), [
    { id: "A", etiqueta: "Sensor" },
    { id: "B", etiqueta: "Jetson Orin" },
    { id: "C", etiqueta: "¿Listo?" },
    { id: "D", etiqueta: "Fin" },
    { id: "E", etiqueta: "E" },
  ]);
  const otros = ["graph LR", "%% comentario: Z --> Y", "  uno --- dos", "  dos -.-> tres", "  tres ==> cuatro[\"Cuatro\"]", "", "  subgraph grupo", "    direction TB", "    cinco", "  end", "  classDef rojo fill:red", "  class uno rojo", "  style dos fill:blue", "  click uno callback", "  linkStyle 0 stroke:red"].join("\n");
  assert.deepEqual(listarNodos(otros).map((n) => n.id), ["uno", "dos", "tres", "cuatro", "cinco"], "ni comentarios ni palabras clave son nodos");
  assert.equal(listarNodos(otros).find((n) => n.id === "cuatro").etiqueta, "Cuatro");
  assert.deepEqual(listarNodos(SECUENCIA), [], "fuera de un flowchart no hay nodos");
  assert.deepEqual(listarNodos(""), []);
  assert.deepEqual(listarNodos("flowchart LR"), []);
});

test("anadirNodo: una línea nueva al final con el menor id nK libre y la etiqueta entre comillas", async () => {
  const { anadirNodo, listarNodos, PLANTILLA_MERMAID } = await ops();
  const uno = anadirNodo(DIAGRAMA, "Bomba");
  assert.deepEqual(lineas(uno).slice(0, -1), lineas(DIAGRAMA), "lo anterior no cambia");
  assert.equal(lineas(uno).at(-1), '  n1["Bomba"]');
  assert.equal(lineas(anadirNodo(uno, "Válvula")).at(-1), '  n2["Válvula"]');
  assert.deepEqual(listarNodos(uno).at(-1), { id: "n1", etiqueta: "Bomba" });
  // Sin choque: n1 y n3 ya existen (uno solo en una flecha) -> n2; con n1 y n2 -> n3.
  assert.equal(lineas(anadirNodo("flowchart LR\n  n1[Uno] --> n3\n", "X")).at(-1), '  n2["X"]');
  assert.equal(lineas(anadirNodo("flowchart LR\n  n1 --> n2", "X")).at(-1), '  n3["X"]');
  assert.equal(lineas(anadirNodo("flowchart LR\n  N1 --> n01", "X")).at(-1), '  n1["X"]', "los ids distinguen mayúsculas");
  assert.equal(lineas(anadirNodo("flowchart LR\n\n\n", "X")).join("\n"), 'flowchart LR\n  n1["X"]', "sin líneas en blanco de más");
  assert.equal(lineas(anadirNodo(PLANTILLA_MERMAID, "X")).length, lineas(PLANTILLA_MERMAID).length + 1);
  // No aplica: devuelve el mismo texto.
  assert.equal(anadirNodo(SECUENCIA, "X"), SECUENCIA);
  assert.equal(anadirNodo(DIAGRAMA, ""), DIAGRAMA);
  assert.equal(anadirNodo(DIAGRAMA, "  \n "), DIAGRAMA);
});

test("anadirFlecha: `de --> a`, con etiqueta opcional entre comillas; solo entre nodos que existen", async () => {
  const { anadirFlecha } = await ops();
  const sin = anadirFlecha(DIAGRAMA, "A", "D");
  assert.deepEqual(lineas(sin).slice(0, -1), lineas(DIAGRAMA));
  assert.equal(lineas(sin).at(-1), "  A --> D");
  assert.equal(lineas(anadirFlecha(DIAGRAMA, "E", "A", "24 V")).at(-1), '  E -->|"24 V"| A');
  assert.equal(lineas(anadirFlecha(DIAGRAMA, "A", "A", "   ")).at(-1), "  A --> A", "etiqueta en blanco = sin etiqueta");
  for (const [de, a] of [["A", "Z"], ["Z", "A"], ["", "A"], ["A", ""], ['A\nclick A href "javascript:alert(1)"', "B"], ["A", "B --> C"], ["A;B", "C"]]) {
    assert.equal(anadirFlecha(DIAGRAMA, de, a), DIAGRAMA, `no aplica: ${JSON.stringify([de, a])}`);
  }
  assert.equal(anadirFlecha(SECUENCIA, "Ana", "Luis"), SECUENCIA);
});

test("cambiarForma: cambia solo los corchetes de la declaración del nodo y deja el resto de la línea", async () => {
  const { cambiarForma, listarNodos } = await ops();
  const l = (t, i) => lineas(t)[i];
  assert.equal(l(cambiarForma(DIAGRAMA, "A", "rombo"), 1), '  A{"Sensor"} --> B("Jetson Orin")');
  assert.equal(l(cambiarForma(DIAGRAMA, "B", "circulo"), 1), '  A[Sensor] --> B(("Jetson Orin"))');
  assert.equal(l(cambiarForma(DIAGRAMA, "C", "redondeado"), 2), '  B --> C("¿Listo?")');
  assert.equal(l(cambiarForma(DIAGRAMA, "D", "rectangulo"), 3), '  C -->|sí| D["Fin"]');
  for (const [id, forma] of [["A", "rombo"], ["B", "circulo"], ["C", "redondeado"], ["D", "rectangulo"]]) {
    const t = cambiarForma(DIAGRAMA, id, forma);
    assert.equal(lineas(t).length, lineas(DIAGRAMA).length, "no añade líneas");
    assert.deepEqual(listarNodos(t), listarNodos(DIAGRAMA), "ni ids ni etiquetas cambian");
  }
  // Un nodo sin declaración (solo su id): se declara con su id como etiqueta.
  const e = cambiarForma(DIAGRAMA, "E", "rombo");
  assert.ok(lineas(e).some((x) => x.trim() === 'E{"E"}'), e);
  assert.deepEqual(listarNodos(e).map((n) => n.id), ["A", "B", "C", "D", "E"]);
  // Aplicar dos veces da lo mismo que una.
  const una = cambiarForma(DIAGRAMA, "A", "circulo");
  assert.equal(cambiarForma(una, "A", "circulo"), una);
  // No aplica.
  assert.equal(cambiarForma(DIAGRAMA, "Z", "rombo"), DIAGRAMA);
  assert.equal(cambiarForma(DIAGRAMA, "A", "estrella"), DIAGRAMA);
  assert.equal(cambiarForma(DIAGRAMA, "A", "__proto__"), DIAGRAMA);
  assert.equal(cambiarForma(SECUENCIA, "Ana", "rombo"), SECUENCIA);
});

// ---------- 2. etiquetas hostiles ----------

test("limpiarEtiqueta: una sola línea, comillas y marcas como entidades de Mermaid, sin directivas y con tope", async () => {
  const { limpiarEtiqueta, MAX_ETIQUETA } = await ops();
  assert.equal(limpiarEtiqueta("  Bomba   de  agua "), "Bomba de agua");
  assert.equal(limpiarEtiqueta('di "hola"'), "di #quot;hola#quot;");
  assert.equal(limpiarEtiqueta("uno\ndos\r\ntres\tcuatro"), "uno dos tres cuatro");
  assert.equal(limpiarEtiqueta("<img onerror>"), "#lt;img onerror#gt;");
  assert.equal(limpiarEtiqueta("%%{init: {}}%%"), "%{init: {}}%");
  assert.equal(limpiarEtiqueta("100%%%% listo"), "100% listo");
  assert.equal(limpiarEtiqueta("`md`"), "'md'");
  assert.equal(limpiarEtiqueta("a|b"), "a#124;b", "la barra cerraría la etiqueta de una flecha");
  assert.equal(limpiarEtiqueta("Motor #1; #quot;"), "Motor #35;1; #35;quot;", "la almohadilla del usuario no forma entidades");
  assert.equal(limpiarEtiqueta("ñandú 24 V (±5 %) [x] {y} 'z' a-b_c: d; e/f"), "ñandú 24 V (±5 %) [x] {y} 'z' a-b_c: d; e/f", "el resto se conserva");
  assert.equal(limpiarEtiqueta(""), "");
  assert.equal(limpiarEtiqueta(null), "");
  assert.equal(limpiarEtiqueta(undefined), "");
  assert.equal(limpiarEtiqueta("x".repeat(500)), "x".repeat(MAX_ETIQUETA));
  assert.equal(limpiarEtiqueta('"'.repeat(500)), "#quot;".repeat(MAX_ETIQUETA), "el tope se aplica antes de escapar: ninguna entidad queda cortada");
  for (const h of HOSTILES) {
    const s = limpiarEtiqueta(h);
    assert.doesNotMatch(s, /["<>|`\n\r]|%%/, JSON.stringify(s));
    assert.doesNotMatch(s, /[\u0000-\u001f\u007f]/, "sin caracteres de control");
    for (const sep of SEPARADORES) assert.ok(!s.includes(sep), "sin separadores de línea Unicode");
  }
});

test("entradas hostiles: la etiqueta nunca sale de sus comillas ni añade líneas, ni en un nodo ni en una flecha", async () => {
  const { anadirNodo, anadirFlecha, listarNodos } = await ops();
  for (const h of HOSTILES) {
    const n = anadirNodo(DIAGRAMA, h);
    assert.equal(lineas(n).length, lineas(DIAGRAMA).length + 1, `una sola línea nueva: ${JSON.stringify(h)}`);
    assert.match(lineas(n).at(-1), /^ {2}n1\["[^"<>`\n]+"\]$/, lineas(n).at(-1));
    assert.doesNotMatch(lineas(n).at(-1), /%%/);
    assert.deepEqual(listarNodos(n).map((x) => x.id), ["A", "B", "C", "D", "E", "n1"], "no aparece ningún nodo de más");
    const f = anadirFlecha(DIAGRAMA, "A", "B", h);
    assert.equal(lineas(f).length, lineas(DIAGRAMA).length + 1);
    assert.match(lineas(f).at(-1), /^ {2}A -->\|"[^"<>`|\n]+"\| B$/, lineas(f).at(-1));
    assert.doesNotMatch(lineas(f).at(-1), /%%/);
    for (const t of [n, f]) assert.equal(t.match(/\bclick\b/g)?.length ?? 0, h.match(/\bclick\b/g)?.length ?? 0, "si aparece «click» es solo como texto de la etiqueta");
  }
  assert.equal(lineas(anadirFlecha(DIAGRAMA, "A", "B", "a|b")).at(-1), '  A -->|"a#124;b"| B', "la barra no cierra la etiqueta de la flecha");
});

test("mermaid-disenador.ts es puro: sin DOM ni importaciones", () => {
  const s = leerSi("src/lib/mermaid-disenador.ts").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(s, /\b(document|window|globalThis|innerHTML|createElement)\b/);
  assert.doesNotMatch(s, /^\s*import\s/m, "no importa nada");
  assert.doesNotMatch(s, /\beval\b|new Function/);
});

// ---------- 3. dibujo de un texto suelto (mermaid.ts) ----------

const SVG = "http://www.w3.org/2000/svg";
function ventana() {
  const win = new JSDOM("<!doctype html><html><head></head><body><main><button type=button id=antes>Antes</button></main></body></html>", { url: "https://docs.example/uuv/electronica/", pretendToBeVisual: true }).window;
  // jsdom no implementa <dialog>: lo mínimo que usa el diseñador.
  const P = win.HTMLDialogElement.prototype;
  if (typeof P.showModal !== "function") {
    P.showModal = function () {
      if (this.hasAttribute("open")) throw new win.DOMException("ya abierto", "InvalidStateError");
      this.setAttribute("open", "");
    };
    P.close = function (valor) {
      if (!this.hasAttribute("open")) return;
      this.removeAttribute("open");
      if (valor !== undefined) this.returnValue = String(valor);
      this.dispatchEvent(new win.Event("close"));
    };
  }
  return win;
}
const VALIDO = /^\s*(graph|flowchart|sequenceDiagram)\b/;
function svgFalso(doc, fuente) {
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
function dobleMermaid(win) {
  const reg = { confs: [], runs: [], cargas: 0 };
  const api = {
    initialize(conf) {
      reg.confs.push(conf);
    },
    async run({ nodes = [], suppressErrors } = {}) {
      reg.runs.push({ fuentes: nodes.map((n) => n.textContent), suppressErrors, conectados: nodes.every((n) => n.isConnected) });
      for (const n of [...nodes]) {
        const fuente = n.textContent;
        if (!VALIDO.test(fuente)) continue;
        n.setAttribute("data-processed", "true");
        n.replaceChildren(svgFalso(win.document, fuente));
      }
    },
  };
  return { reg, cargar: async () => (reg.cargas++, api) };
}

test("dibujarMermaidTexto: dibuja el texto dentro del destino con Mermaid en strict y devuelve true; con chispa y sin «Ampliar»", async () => {
  const { dibujarMermaidTexto } = await mermaid();
  assert.equal(typeof dibujarMermaidTexto, "function", "mermaid.ts exporta dibujarMermaidTexto");
  const win = ventana();
  const destino = win.document.createElement("div");
  win.document.body.append(destino);
  const m = dobleMermaid(win);
  const texto = "flowchart LR\n  A --> B\n  B --> C";
  const promesa = dibujarMermaidTexto(destino, texto, { cargar: m.cargar });
  assert.ok(promesa instanceof Promise);
  assert.equal(await promesa, true);
  assert.equal(m.reg.confs.length, 1);
  assert.equal(m.reg.confs[0].securityLevel, "strict");
  assert.equal(m.reg.confs[0].startOnLoad, false);
  assert.equal(m.reg.confs[0].suppressErrorRendering, true, "un texto inválido no deja el gráfico «Syntax error» en <body>");
  assert.deepEqual(m.reg.runs, [{ fuentes: [texto], suppressErrors: true, conectados: true }]);
  const svgs = destino.querySelectorAll("svg");
  assert.equal(svgs.length, 1);
  assert.equal(svgs[0].getAttribute("data-fuente"), texto);
  assert.equal(svgs[0].querySelectorAll("path.chispa").length, 2, "la chispa de siempre");
  assert.equal(destino.querySelector(".zoom-open"), null, "sin botón «Ampliar» dentro del diseñador");
  assert.equal(destino.querySelector("button"), null);
  // Otra vez sobre el mismo destino: un solo dibujo, el nuevo.
  assert.equal(await dibujarMermaidTexto(destino, SECUENCIA, { cargar: m.cargar }), true);
  assert.deepEqual([...destino.querySelectorAll("svg")].map((s) => s.getAttribute("data-fuente")), [SECUENCIA]);
});

test("dibujarMermaidTexto: con texto inválido o sin librería devuelve false, deja el destino vacío y no lanza", async () => {
  const { dibujarMermaidTexto } = await mermaid();
  assert.equal(typeof dibujarMermaidTexto, "function", "mermaid.ts exporta dibujarMermaidTexto");
  const win = ventana();
  const destino = win.document.createElement("div");
  win.document.body.append(destino);
  const m = dobleMermaid(win);
  const antes = rechazos.length;
  assert.equal(await dibujarMermaidTexto(destino, "esto no es mermaid <img src=x onerror=alert(1)>", { cargar: m.cargar }), false);
  assert.equal(destino.childNodes.length, 0, "nada del texto queda en el destino");
  assert.equal(win.document.querySelector("img"), null);
  assert.equal(await dibujarMermaidTexto(destino, "flowchart LR\n A-->B", { cargar: () => Promise.reject(new Error("sin red")) }), false);
  assert.equal(destino.childNodes.length, 0);
  const roto = { initialize() {}, run: async () => Promise.reject(new Error("run")) };
  assert.equal(await dibujarMermaidTexto(destino, "flowchart LR\n A-->B", { cargar: async () => roto }), false);
  await pausa(20);
  assert.equal(rechazos.length, antes, "ninguna promesa rechazada sin capturar");
});

test("mermaid.ts: las exportaciones de siempre siguen y strict no se relaja", async () => {
  const m = await mermaid();
  for (const k of ["renderMermaid", "dibujarMermaidEn", "ponerChispas"]) assert.equal(typeof m[k], "function", k);
  const s = leer("src/scripts/mermaid.ts");
  assert.equal(s.match(/securityLevel/g)?.length, 1, "una sola configuración de seguridad");
  assert.match(s, /securityLevel:\s*"strict"/);
  assert.doesNotMatch(s, /loose|antiscript|sandbox/);
});

// ---------- 4. panel: estructura ----------

// Doble de `dibujar`: apunta cada llamada y pinta un <svg data-fuente> si el texto empieza por un tipo conocido.
function dibujoFalso(win) {
  const llamadas = [];
  const dibujar = async (destino, texto) => {
    llamadas.push({ texto, conectado: destino.isConnected, vacio: destino.childNodes.length === 0, enVista: !!destino.closest?.(".mdis-vista") });
    if (!VALIDO.test(texto)) return false;
    destino.append(svgFalso(win.document, texto));
    return true;
  };
  return { llamadas, dibujar };
}
async function abrir(win, opciones = {}) {
  const { abrirDisenador } = await ui();
  assert.equal(typeof abrirDisenador, "function", "mermaid-disenador-ui.ts exporta abrirDisenador");
  const falso = dibujoFalso(win);
  const estado = { resuelta: false, valor: undefined };
  const promesa = abrirDisenador({ doc: win.document, retardo: 30, dibujar: falso.dibujar, ...opciones });
  assert.ok(promesa instanceof Promise, "devuelve una promesa");
  promesa.then((v) => Object.assign(estado, { resuelta: true, valor: v }));
  const dialogo = win.document.querySelector("dialog.mermaid-disenador");
  assert.ok(dialogo, "el diálogo existe en cuanto se llama (síncrono)");
  const q = (sel) => dialogo.querySelector(sel);
  const campo = (nombre) => {
    const el = q(`[name="${nombre}"]`);
    assert.ok(el, `falta el campo ${nombre}`);
    return el;
  };
  const boton = (accion) => {
    const b = q(`[data-accion="${accion}"] button[data-hacer]`);
    assert.ok(b, `falta el botón de ${accion}`);
    return b;
  };
  const texto = campo("mermaid-texto");
  const escribir = (valor) => {
    texto.value = valor;
    texto.dispatchEvent(new win.Event("input", { bubbles: true }));
  };
  const elegir = (nombre, valor) => {
    const s = campo(nombre);
    s.value = valor;
    assert.equal(s.value, valor, `${nombre} no tiene la opción ${valor}`);
    s.dispatchEvent(new win.Event("change", { bubbles: true }));
  };
  const cerrar = (cual) => q(`button[data-cerrar="${cual}"]`).click();
  const fin = async () => {
    await hasta(() => estado.resuelta, "la promesa del diseñador se resuelve");
    return estado.valor;
  };
  return { dialogo, q, campo, boton, texto, escribir, elegir, cerrar, fin, estado, promesa, llamadas: falso.llamadas };
}
const valores = (select) => [...select.options].map((o) => o.value);

test("panel: diálogo modal «Diagrama Mermaid» con texto, vista previa, tres acciones y pie; todo etiquetado y foco en el texto", async () => {
  const win = ventana();
  const { PLANTILLA_MERMAID, FORMAS, MAX_ETIQUETA, listarNodos } = await ops();
  const p = await abrir(win);
  const d = p.dialogo;
  assert.equal(d.parentElement, win.document.body);
  assert.ok(d.hasAttribute("open"), "abierto con showModal()");
  const titulo = win.document.getElementById(d.getAttribute("aria-labelledby") ?? "");
  assert.equal(titulo?.textContent.trim(), "Diagrama Mermaid");
  assert.match(titulo.localName, /^h[1-3]$/);
  assert.ok(d.contains(titulo));
  assert.equal(p.texto.localName, "textarea");
  assert.equal(p.texto.value, PLANTILLA_MERMAID, "sin `texto` abre con la plantilla");
  assert.equal(p.texto.getAttribute("spellcheck"), "false");
  assert.equal(win.document.activeElement, p.texto, "foco inicial en el texto");
  // Tres acciones, cada una con sus campos mínimos.
  assert.deepEqual([...d.querySelectorAll("[data-accion]")].map((g) => g.dataset.accion), ["nodo", "flecha", "forma"]);
  const campos = (accion) => [...d.querySelectorAll(`[data-accion="${accion}"] :is(input, select, textarea)`)].map((c) => `${c.localName}:${c.name}`);
  assert.deepEqual(campos("nodo"), ["input:nodo-texto"]);
  assert.deepEqual(campos("flecha"), ["select:flecha-de", "select:flecha-a", "input:flecha-texto"]);
  assert.deepEqual(campos("forma"), ["select:forma-nodo", "select:forma-tipo"]);
  assert.equal(p.boton("nodo").textContent.trim(), "Añadir nodo");
  assert.equal(p.boton("flecha").textContent.trim(), "Añadir flecha");
  assert.equal(p.boton("forma").textContent.trim(), "Cambiar forma");
  assert.equal(d.querySelectorAll("[data-accion] button").length, 3, "un botón por acción, ninguno más");
  assert.equal(p.campo("nodo-texto").maxLength, MAX_ETIQUETA);
  assert.equal(p.campo("flecha-texto").maxLength, MAX_ETIQUETA);
  const ids = listarNodos(PLANTILLA_MERMAID).map((n) => n.id);
  for (const n of ["flecha-de", "flecha-a", "forma-nodo"]) assert.deepEqual(valores(p.campo(n)), ids, n);
  assert.deepEqual(valores(p.campo("forma-tipo")), FORMAS.map((f) => f.id));
  assert.deepEqual([...p.campo("forma-tipo").options].map((o) => o.textContent.trim()), FORMAS.map((f) => f.nombre));
  // Etiquetas: cada campo tiene la suya.
  const esperadas = { "mermaid-texto": "Texto Mermaid", "nodo-texto": "Texto del nodo", "flecha-de": "De", "flecha-a": "A", "flecha-texto": "Etiqueta (opcional)", "forma-nodo": "Nodo", "forma-tipo": "Forma" };
  const controles = [...d.querySelectorAll("input, select, textarea")];
  assert.equal(controles.length, Object.keys(esperadas).length, "ningún campo de más");
  for (const c of controles) {
    const nombre = c.labels?.[0]?.textContent.trim() || c.getAttribute("aria-label");
    assert.equal(nombre, esperadas[c.name], `etiqueta de ${c.name}`);
  }
  // Vista previa, aviso y pie.
  const vista = p.q(".mdis-vista");
  assert.ok(vista, "zona de vista previa");
  assert.equal(vista.getAttribute("aria-label"), "Vista previa");
  const aviso = d.querySelectorAll('[role="status"]');
  assert.equal(aviso.length, 1);
  assert.equal(aviso[0].textContent.trim(), "", "sin aviso mientras el texto es válido");
  assert.equal(p.q('button[data-cerrar="cancelar"]').textContent.trim(), "Cancelar");
  assert.equal(p.q('button[data-cerrar="usar"]').textContent.trim(), "Usar diagrama");
  const botones = [...d.querySelectorAll("button")];
  assert.equal(botones.length, 5, "tres acciones, Cancelar y Usar diagrama");
  for (const b of botones) assert.equal(b.getAttribute("type"), "button", b.textContent);
  assert.equal(d.querySelector("form, a[href], script, style, iframe, [style], [onclick]"), null);
  const nota = p.q(".mdis-nota");
  assert.ok(nota, "nota para cuando no es un flowchart");
  assert.equal(nota.hidden, true, "oculta con un flowchart");
  p.cerrar("cancelar");
  await p.fin();
});

test("panel: se construye con createElement y textContent, nunca con HTML ni con el texto del usuario como marcado", async () => {
  const s = leerSi("src/lib/mermaid-disenador-ui.ts");
  assert.doesNotMatch(s, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment|setHTML/);
  assert.match(s, /showModal\(\)/);
  assert.match(s, /from\s+["']\.\/mermaid-disenador(\.ts)?["']/, "las operaciones salen del módulo puro");
  assert.doesNotMatch(s, /["']mermaid["']|scripts\/mermaid/, "el dibujo llega inyectado: el panel no importa Mermaid");
  // Con un texto hostil abierto en el panel no nace ningún elemento.
  const win = ventana();
  const hostil = 'flowchart LR\n  A["</textarea><img src=x onerror=alert(1)><script>x</script>"]';
  const p = await abrir(win, { texto: hostil });
  assert.equal(p.texto.value, hostil);
  assert.equal(win.document.querySelector("img, script"), null);
  assert.equal(p.campo("flecha-de").options[0].textContent.includes("<img"), true, "la etiqueta se ve como texto en el selector");
  assert.equal(p.dialogo.querySelector("select img, select script"), null);
  p.cerrar("cancelar");
  await p.fin();
});

// ---------- 5. panel: botones ----------

test("botones: cada uno escribe en el texto lo que devuelve su operación y los selectores se ponen al día", async () => {
  const win = ventana();
  const o = await ops();
  const p = await abrir(win, { texto: DIAGRAMA });
  assert.deepEqual(valores(p.campo("flecha-de")), ["A", "B", "C", "D", "E"]);
  assert.match(p.campo("flecha-de").options[1].textContent, /Jetson Orin/, "cada opción enseña la etiqueta del nodo");
  // Añadir nodo.
  p.campo("nodo-texto").value = "Bomba";
  p.boton("nodo").click();
  const conNodo = o.anadirNodo(DIAGRAMA, "Bomba");
  assert.equal(p.texto.value, conNodo);
  assert.equal(p.campo("nodo-texto").value, "", "el campo se vacía");
  for (const n of ["flecha-de", "flecha-a", "forma-nodo"]) assert.deepEqual(valores(p.campo(n)), ["A", "B", "C", "D", "E", "n1"], n);
  // Sin texto no hace nada.
  p.boton("nodo").click();
  p.campo("nodo-texto").value = "   ";
  p.boton("nodo").click();
  assert.equal(p.texto.value, conNodo);
  // Añadir flecha, con etiqueta.
  p.elegir("flecha-de", "E");
  p.elegir("flecha-a", "n1");
  p.campo("flecha-texto").value = "24 V";
  p.boton("flecha").click();
  const conFlecha = o.anadirFlecha(conNodo, "E", "n1", "24 V");
  assert.equal(p.texto.value, conFlecha);
  assert.equal(lineas(p.texto.value).at(-1), '  E -->|"24 V"| n1');
  assert.equal(p.campo("flecha-texto").value, "");
  // Y sin etiqueta.
  p.elegir("flecha-de", "A");
  p.elegir("flecha-a", "D");
  p.boton("flecha").click();
  const conDos = o.anadirFlecha(conFlecha, "A", "D");
  assert.equal(p.texto.value, conDos);
  // Cambiar forma.
  p.elegir("forma-nodo", "n1");
  p.elegir("forma-tipo", "rombo");
  p.boton("forma").click();
  const conForma = o.cambiarForma(conDos, "n1", "rombo");
  assert.equal(p.texto.value, conForma);
  assert.ok(lineas(conForma).includes('  n1{"Bomba"}'));
  // El texto escrito a mano manda: los selectores siguen al textarea.
  p.escribir("flowchart LR\n  x --> y");
  for (const n of ["flecha-de", "flecha-a", "forma-nodo"]) assert.deepEqual(valores(p.campo(n)), ["x", "y"], n);
  p.cerrar("usar");
  assert.equal(await p.fin(), "flowchart LR\n  x --> y");
});

test("botones: una etiqueta hostil escrita en el panel entra como texto de una sola línea y cada botón pide redibujar", async () => {
  const win = ventana();
  const p = await abrir(win, { texto: DIAGRAMA });
  await hasta(() => p.llamadas.length === 1, "dibujo inicial");
  for (const [i, h] of HOSTILES.entries()) {
    const antes = lineas(p.texto.value).length;
    p.campo("nodo-texto").value = h;
    p.boton("nodo").click();
    assert.equal(lineas(p.texto.value).length, antes + 1, JSON.stringify(h));
    assert.match(lineas(p.texto.value).at(-1), new RegExp(`^ {2}n${i + 1}\\["[^"<>\`\\n]+"\\]$`));
  }
  assert.equal(win.document.querySelector("img, script"), null);
  await hasta(() => p.llamadas.length === 2, "los botones redibujan (una vez, tras el retardo)");
  assert.equal(p.llamadas[1].texto, p.texto.value);
  p.cerrar("cancelar");
  await p.fin();
});

test("fuera de un flowchart: los tres botones y sus campos quedan deshabilitados, con una nota, y el texto se sigue editando", async () => {
  const win = ventana();
  const p = await abrir(win, { texto: SECUENCIA });
  const deAccion = () => [...p.dialogo.querySelectorAll("[data-accion] :is(button, input, select)")];
  assert.equal(deAccion().length, 9);
  for (const c of deAccion()) assert.equal(c.disabled, true, `${c.localName} ${c.name || c.textContent}`);
  assert.equal(p.texto.disabled, false);
  assert.equal(p.texto.readOnly, false);
  const nota = p.q(".mdis-nota");
  assert.equal(nota.hidden, false);
  assert.match(nota.textContent, /flowchart/);
  assert.equal(p.q('button[data-cerrar="usar"]').disabled, false, "se puede usar cualquier diagrama Mermaid");
  // Pulsar un botón deshabilitado (o forzarlo) no cambia el texto.
  p.campo("nodo-texto").value = "X";
  p.boton("nodo").click();
  assert.equal(p.texto.value, SECUENCIA);
  // Al escribir un flowchart se habilitan; al dejar de serlo, se vuelven a deshabilitar.
  p.escribir("graph TD\n  a --> b");
  for (const c of deAccion()) assert.equal(c.disabled, false, `${c.localName} ${c.name || c.textContent}`);
  assert.equal(nota.hidden, true);
  assert.deepEqual(valores(p.campo("flecha-de")), ["a", "b"]);
  p.escribir("pie title Reparto");
  for (const c of deAccion()) assert.equal(c.disabled, true);
  assert.equal(nota.hidden, false);
  p.escribir(SECUENCIA + "\n  Luis-->>Ana: qué tal");
  p.cerrar("usar");
  assert.equal(await p.fin(), SECUENCIA + "\n  Luis-->>Ana: qué tal");
});

// ---------- 6. panel: vista previa ----------

test("vista previa: dibuja al abrir y redibuja una sola vez, tras el retardo, con el último texto", async () => {
  const win = ventana();
  const p = await abrir(win, { texto: "flowchart LR\n  a --> b", retardo: 40 });
  const vista = p.q(".mdis-vista");
  await hasta(() => vista.querySelector("svg"), "primer dibujo");
  assert.equal(p.llamadas.length, 1);
  assert.deepEqual(p.llamadas[0], { texto: "flowchart LR\n  a --> b", conectado: true, vacio: true, enVista: true }, "el destino es un elemento vacío y conectado dentro de la vista");
  p.escribir("flowchart LR\n  a --> b\n  b");
  p.escribir("flowchart LR\n  a --> b\n  b --");
  p.escribir("flowchart LR\n  a --> b\n  b --> c");
  assert.equal(p.llamadas.length, 1, "nada se dibuja antes del retardo");
  await hasta(() => p.llamadas.length === 2, "un redibujo");
  await pausa(120);
  assert.equal(p.llamadas.length, 2, "uno solo para las tres pulsaciones");
  assert.equal(p.llamadas[1].texto, "flowchart LR\n  a --> b\n  b --> c");
  assert.deepEqual([...vista.querySelectorAll("svg")].map((s) => s.getAttribute("data-fuente")), ["flowchart LR\n  a --> b\n  b --> c"], "un solo dibujo, el nuevo");
  // El mismo texto otra vez no vuelve a dibujar.
  p.escribir("flowchart LR\n  a --> b\n  b --> c");
  await pausa(120);
  assert.equal(p.llamadas.length, 2);
  p.cerrar("cancelar");
  await p.fin();
});

test("vista previa: con texto inválido avisa en español y conserva el último dibujo válido; al arreglarlo el aviso se va", async () => {
  const win = ventana();
  const bueno = "flowchart LR\n  a --> b";
  const p = await abrir(win, { texto: bueno });
  const vista = p.q(".mdis-vista");
  const aviso = p.q('[role="status"]');
  const dibujo = await hasta(() => vista.querySelector("svg"), "primer dibujo");
  p.escribir("flowchar LR\n  a --> b"); // el doble solo dibuja lo que empieza por un tipo conocido
  await hasta(() => aviso.textContent.trim() !== "", "aparece el aviso");
  assert.equal(aviso.textContent.trim(), "No se puede dibujar este texto. Se muestra el último diagrama válido.");
  assert.equal(aviso.querySelector("*"), null, "el aviso es solo texto");
  assert.deepEqual([...vista.querySelectorAll("svg")], [dibujo], "sigue el último dibujo válido, el mismo elemento");
  assert.equal(aviso.closest(".mdis-vista"), null, "el aviso no vive dentro del lienzo");
  p.escribir("flowchart LR\n  a --> c");
  await hasta(() => vista.querySelector("svg")?.getAttribute("data-fuente") === "flowchart LR\n  a --> c", "redibuja");
  assert.equal(aviso.textContent.trim(), "");
  assert.equal(vista.querySelectorAll("svg").length, 1);
  p.cerrar("cancelar");
  await p.fin();
  // Inválido desde el principio: aviso sin dibujo.
  const q = await abrir(win, { texto: "esto no es mermaid" });
  const aviso2 = q.q('[role="status"]');
  await hasta(() => aviso2.textContent.trim() !== "", "aviso sin dibujo previo");
  assert.equal(aviso2.textContent.trim(), "No se puede dibujar este texto.");
  assert.equal(q.q(".mdis-vista").querySelector("svg"), null);
  assert.equal(q.q(".mdis-vista").textContent.trim(), "", "el texto inválido no se copia a la vista");
  q.cerrar("cancelar");
  await q.fin();
});

test("vista previa: un dibujo viejo que termina tarde no pisa al nuevo, y un `dibujar` que falla solo avisa", async () => {
  const win = ventana();
  const pendientes = [];
  const dibujar = (destino, texto) =>
    new Promise((resolver, rechazar) => {
      pendientes.push({
        texto,
        ok: () => (destino.append(svgFalso(win.document, texto)), resolver(true)),
        falla: () => rechazar(new Error("sin red")),
      });
    });
  const p = await abrir(win, { texto: "flowchart LR\n  viejo", dibujar, retardo: 10 });
  const vista = p.q(".mdis-vista");
  await hasta(() => pendientes.length === 1, "primer dibujo en curso");
  p.escribir("flowchart LR\n  nuevo");
  await hasta(() => pendientes.length === 2, "segundo dibujo en curso");
  pendientes[1].ok();
  await hasta(() => vista.querySelector("svg"), "llega el nuevo");
  pendientes[0].ok();
  await pausa(30);
  assert.deepEqual([...vista.querySelectorAll("svg")].map((s) => s.getAttribute("data-fuente")), ["flowchart LR\n  nuevo"], "el viejo se descarta");
  assert.equal(p.q('[role="status"]').textContent.trim(), "");
  const antes = rechazos.length;
  p.escribir("flowchart LR\n  otro");
  await hasta(() => pendientes.length === 3, "tercer dibujo");
  pendientes[2].falla();
  await hasta(() => p.q('[role="status"]').textContent.trim() !== "", "avisa");
  await pausa(20);
  assert.equal(rechazos.length, antes, "sin promesas rechazadas sueltas");
  assert.equal(vista.querySelectorAll("svg").length, 1, "se conserva el último válido");
  assert.ok(p.dialogo.hasAttribute("open"), "el panel sigue abierto");
  p.cerrar("cancelar");
  await p.fin();
});

test("vista previa con el dibujo real del portal (cargador falso): Mermaid en strict, chispa y sin botón «Ampliar»", async () => {
  const win = ventana();
  const { dibujarMermaidTexto } = await mermaid();
  assert.equal(typeof dibujarMermaidTexto, "function", "mermaid.ts exporta dibujarMermaidTexto");
  const m = dobleMermaid(win);
  const p = await abrir(win, { dibujar: (destino, texto) => dibujarMermaidTexto(destino, texto, { cargar: m.cargar }) });
  const vista = p.q(".mdis-vista");
  await hasta(() => vista.querySelector("svg"), "dibuja la plantilla");
  assert.ok(m.reg.confs.length >= 1);
  for (const c of m.reg.confs) assert.equal(c.securityLevel, "strict");
  assert.equal(vista.querySelectorAll("svg").length, 1);
  assert.equal(vista.querySelectorAll("svg path.chispa").length, 1);
  assert.equal(p.dialogo.querySelector(".zoom-open"), null);
  assert.equal(p.dialogo.querySelectorAll("button").length, 5, "el dibujo no añade botones al panel");
  p.escribir("esto no es mermaid");
  await hasta(() => p.q('[role="status"]').textContent.trim() !== "", "avisa");
  assert.equal(vista.querySelectorAll("svg").length, 1);
  assert.equal(vista.querySelector("pre, code"), null, "el texto inválido no se pinta como código en la vista");
  p.cerrar("cancelar");
  await p.fin();
});

// ---------- 7. panel: cierre ----------

test("cierre: «Usar diagrama» entrega el texto (sin blancos al final), quita el diálogo y devuelve el foco", async () => {
  const win = ventana();
  const antes = win.document.getElementById("antes");
  antes.focus();
  const p = await abrir(win, { texto: "flowchart LR\n  a --> b" });
  assert.equal(win.document.activeElement, p.texto);
  p.escribir("flowchart TD\n  a --> b\n\n  \n");
  assert.equal(p.estado.resuelta, false);
  p.cerrar("usar");
  assert.equal(await p.fin(), "flowchart TD\n  a --> b");
  assert.equal(win.document.querySelector("dialog.mermaid-disenador"), null, "el diálogo se retira del documento");
  assert.equal(win.document.activeElement, antes, "el foco vuelve a donde estaba");
  // Se puede abrir otra vez: un solo diálogo cada vez.
  const q = await abrir(win, { texto: SECUENCIA });
  assert.equal(win.document.querySelectorAll("dialog.mermaid-disenador").length, 1);
  assert.equal(q.texto.value, SECUENCIA);
  q.cerrar("usar");
  assert.equal(await q.fin(), SECUENCIA);
});

test("cierre: Cancelar, Escape y un texto en blanco entregan null; tras cerrar no se dibuja nada más", async () => {
  const win = ventana();
  const antes = win.document.getElementById("antes");
  antes.focus();
  // Cancelar, con un redibujo pendiente.
  const p = await abrir(win, { texto: "flowchart LR\n  a --> b", retardo: 30 });
  await hasta(() => p.llamadas.length === 1, "dibujo inicial");
  p.escribir("flowchart LR\n  a --> c");
  p.cerrar("cancelar");
  assert.equal(await p.fin(), null);
  assert.equal(win.document.querySelector("dialog.mermaid-disenador"), null);
  assert.equal(win.document.activeElement, antes);
  await pausa(120);
  assert.equal(p.llamadas.length, 1, "el redibujo pendiente se cancela al cerrar");
  // Escape: el navegador lanza `cancel` y cierra el diálogo.
  const q = await abrir(win, { texto: "flowchart LR\n  a --> b" });
  q.escribir("flowchart LR\n  cambiado");
  const cancel = new win.Event("cancel", { cancelable: true });
  q.dialogo.dispatchEvent(cancel);
  if (!cancel.defaultPrevented && q.dialogo.hasAttribute("open")) q.dialogo.close();
  assert.equal(await q.fin(), null, "Escape cancela");
  assert.equal(win.document.querySelector("dialog.mermaid-disenador"), null);
  assert.equal(win.document.activeElement, antes);
  // Texto en blanco: no hay diagrama que usar.
  const r = await abrir(win, { texto: "flowchart LR\n  a --> b" });
  r.escribir("  \n \n");
  r.cerrar("usar");
  assert.equal(await r.fin(), null);
  assert.equal(win.document.querySelector("dialog.mermaid-disenador"), null);
});

// ---------- 8. estilos y guardas ----------

const RUTA_CSS = "src/styles/mermaid-disenador.css";
const leerCss = () => leerSi(RUTA_CSS).replace(/\/\*[\s\S]*?\*\//g, "");
const reglas = (css) => [...css.replace(/@media[^{]*\{/g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), cuerpo: m[2] }));

test("mermaid-disenador.css: diálogo sobrio con los tokens del tema, fondo discreto y ancho máximo de 960 px", () => {
  const css = leerCss();
  const dialogo = reglas(css).filter((r) => /^(dialog)?\.mermaid-disenador$/.test(r.selector)).map((r) => r.cuerpo).join(";");
  assert.ok(dialogo, "hay una regla para .mermaid-disenador");
  assert.match(dialogo, /border:\s*1px\s+solid\s+var\(--line\)/);
  assert.match(dialogo, /border-radius:\s*8px/);
  assert.match(dialogo, /background(-color)?:\s*var\(--surface\)/);
  assert.match(dialogo, /color:\s*var\(--text\)/);
  assert.match(dialogo, /960px/, "ancho máximo de unos 960 px");
  assert.match(dialogo, /max-width:[^;]*(100%|100vw)|width:\s*min\([^;]*(100%|100vw)/, "nunca más ancho que la página");
  const fondo = reglas(css).filter((r) => /\.mermaid-disenador::backdrop$/.test(r.selector)).map((r) => r.cuerpo).join(";");
  assert.match(fondo, /background(-color)?:\s*var\(--bg\)/, "fondo con el color del tema");
  assert.match(fondo, /opacity:\s*0?\.\d+/, "y discreto");
  assert.match(css, /\.mermaid-disenador\s+textarea[^{}]*\{[^{}]*font-family:\s*var\(--mono\)/, "el texto Mermaid va en monoespaciada");
  assert.match(css, /\.mdis-vista[^{}]*\{[^{}]*overflow:\s*auto/, "un diagrama ancho se desplaza dentro de la vista");
  assert.match(css, /\.mdis-vista[^{}]*\{[^{}]*border:\s*1px\s+solid\s+var\(--line\)/);
  assert.match(css, /min-width:\s*0/, "las columnas pueden encoger");
  assert.match(css, /:focus-visible[^{}]*\{[^{}]*outline:\s*2px\s+solid\s+var\(--accent\)/, "foco visible");
  assert.match(css, /min-height:\s*44px/, "botones con área táctil de 44 px");
});

test("mermaid-disenador.css: dos columnas en escritorio y apiladas en pantallas estrechas", () => {
  const css = leerCss();
  assert.match(css, /grid-template-columns:\s*(minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)|repeat\(2,\s*minmax\(0,\s*1fr\)\))/, "texto y vista a partes iguales, sin desbordar");
  const medio = /@media\s*\(max-width:\s*(\d+)px\)\s*\{((?:[^{}]*\{[^{}]*\})+)\s*\}/.exec(css);
  assert.ok(medio, "hay un @media (max-width: …)");
  assert.ok(+medio[1] >= 600 && +medio[1] <= 800, `corte entre 600 y 800 px: ${medio[1]}`);
  assert.match(medio[2], /grid-template-columns:\s*(1fr|minmax\(0,\s*1fr\))\s*[;}]/, "una sola columna");
});

test("mermaid-disenador.css: solo tokens, todo bajo .mermaid-disenador y sin adornos ni animaciones", () => {
  const css = leerCss();
  for (const r of reglas(css)) for (const s of r.selector.split(",")) assert.match(s, /\.mermaid-disenador\b/, `selector fuera de .mermaid-disenador: ${s.trim()}`);
  for (const token of ["--line", "--surface", "--text", "--muted", "--accent"]) assert.match(css, new RegExp(`var\\(${token}\\)`), `usa ${token}`);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, "sin colores fijos (hex)");
  assert.doesNotMatch(css, /\b(rgba?|hsla?|oklch|lab|lch)\(/i, "sin colores fijos");
  assert.doesNotMatch(css, /:\s*(white|black)\b/i, "sin colores con nombre");
  assert.doesNotMatch(css, /@keyframes|animation|transition/, "sin transiciones nuevas");
  assert.doesNotMatch(css, /gradient|box-shadow|filter:|text-shadow/, "sin sombras ni fondos decorativos");
  assert.doesNotMatch(css, /!important/);
  assert.doesNotMatch(css, /url\(|@import/);
  for (const m of css.matchAll(/font-family:\s*([^;}]+)/g)) assert.match(m[1].trim(), /^(inherit|var\(--[\w-]+\))$/, "fuentes de la página");
});

test("Base.astro importa mermaid-disenador.css; global.css no sabe del diseñador", () => {
  const base = leer("src/layouts/Base.astro");
  assert.match(base, /import\s+["']\.\.\/styles\/mermaid-disenador\.css["'];/);
  for (const hoja of ["global", "kicad", "mermaid-chispa", "flujo"]) assert.match(base, new RegExp(`import\\s+["']\\.\\./styles/${hoja}\\.css["'];`), `${hoja}.css sigue importada`);
  assert.doesNotMatch(leer("src/styles/global.css"), /mermaid-disenador|mdis-/);
});

// Guarda: el lote no toca archivos de otras ramas ni añade dependencias. Compara con el commit base del lote; si ese commit no
// está en el historial (squash, clon superficial) la guarda se salta en vez de fallar.
const BASE = "986aab69afeb4c591cf75ca2797758ceb1d1dedc";
const VETADOS_RUTAS = ["src/styles/global.css", "src/pages/[project]/[disciplina].astro", "src/scripts/hardware-editor.ts", "src/scripts/diagramas.ts", "app", "tools", "worker", "wrangler.jsonc", "wrangler.toml"];
const git = (...args) => execFileSync("git", args, { cwd: fileURLToPath(ruta(".")), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const hayBase = () => {
  try {
    git("cat-file", "-e", `${BASE}^{commit}`);
    git("merge-base", "--is-ancestor", BASE, "HEAD");
    return true;
  } catch {
    return false;
  }
};

test("guarda: los archivos vetados no cambian respecto a la base del lote y no hay dependencias nuevas", (t) => {
  if (!hayBase()) return t.skip("el commit base del lote no está en este historial");
  const tocados = git("diff", "--name-only", BASE, "--", ...VETADOS_RUTAS.map((r) => `:(literal)${r}`)).split("\n").filter(Boolean);
  assert.deepEqual(tocados, [], "archivos vetados modificados");
  const antes = JSON.parse(git("show", `${BASE}:package.json`));
  const ahora = JSON.parse(leer("package.json"));
  assert.deepEqual(ahora.dependencies, antes.dependencies, "sin dependencias nuevas");
  assert.deepEqual(ahora.devDependencies, antes.devDependencies);
});
