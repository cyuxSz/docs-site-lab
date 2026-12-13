// Lote vw-mermaid-hw: los bloques ```mermaid de una página de hardware se dibujan como en la wiki, en la lectura y en la
// vista previa del editor de Markdown. La función nueva es `dibujarMermaidEn(raiz, { cargar })` de src/scripts/mermaid.ts:
//   - actúa solo dentro de `raiz` y saca documento y ventana de `raiz.ownerDocument` (aquí no hay globales de navegador);
//   - `cargar()` devuelve la API de Mermaid ({ initialize, run }); por defecto es el import dinámico de "mermaid".
// Mermaid es un doble que imita a `mermaid.run({ nodes })`: salta los nodos con data-processed, deja un <svg> en los válidos
// y deja el texto tal cual en los inválidos (como hace el real con suppressErrors).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const modulo = () => import("../src/scripts/mermaid.ts");
const md = () => import("../src/lib/hardware-md.ts");
const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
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

const bloque = (cuerpo) => "```mermaid\n" + cuerpo + "\n```\n";
const A = "graph LR\n  A-->B";
const B = "sequenceDiagram\n  Ana->>Luis: hola";
const C = "flowchart TD\n  X-->Y";
const INVALIDO = "graph LR\n  INVALIDO -->";
const SVG = "http://www.w3.org/2000/svg";

function ventana() {
  const win = new JSDOM('<!doctype html><html><head></head><body><article class="prose hw-lectura"></article><div class="prose hw-previa"></div></body></html>', {
    url: "https://docs.example/uuv/electronica/",
  }).window;
  win.lectura = win.document.querySelector(".hw-lectura");
  win.previa = win.document.querySelector(".hw-previa");
  return win;
}
// Como pintarMd: fragmento saneado de hardware-md y replaceChildren.
async function pintar(win, raiz, texto) {
  const { crearRenderizador } = await md();
  raiz.replaceChildren(crearRenderizador(win, { proyecto: "uuv" }).fragmento(texto));
}

function dobleMermaid(win, { retraso = 0, runLanza = false } = {}) {
  const reg = { cargas: 0, init: [], runs: [], opciones: [] };
  const api = {
    initialize(conf) {
      reg.init.push(conf);
    },
    async run(opciones = {}) {
      const lista = [...(opciones.nodes ?? [])];
      reg.opciones.push(opciones);
      reg.runs.push(lista.map((n) => ({ nodo: n, fuente: n.textContent, conectado: n.isConnected, hijos: n.children.length, clase: n.className })));
      if (retraso) await pausa(retraso);
      if (runLanza) throw new Error("mermaid roto");
      let fallo = null;
      for (const n of lista) {
        if (n.getAttribute("data-processed")) continue;
        n.setAttribute("data-processed", "true");
        const fuente = n.textContent;
        if (/INVALIDO/.test(fuente)) {
          fallo = new Error("Parse error");
          continue;
        }
        const svg = win.document.createElementNS(SVG, "svg");
        svg.setAttribute("viewBox", "0 0 200 100");
        svg.setAttribute("data-fuente", fuente.trim());
        n.replaceChildren(svg);
      }
      if (fallo && !opciones.suppressErrors) throw fallo;
    },
  };
  return {
    reg,
    api,
    cargar: async () => {
      reg.cargas++;
      return api;
    },
  };
}
// Todos los nodos que se le han pasado a run, en orden.
const pasados = (reg) => reg.runs.flat();
const diagramas = (raiz) => [...raiz.querySelectorAll(".mermaid")];
const dibujados = (raiz) => diagramas(raiz).filter((d) => d.querySelector("svg"));
const fuentesDibujadas = (raiz) => dibujados(raiz).map((d) => d.querySelector("svg").getAttribute("data-fuente"));
const crudos = (raiz) => [...raiz.querySelectorAll("pre > code.language-mermaid")];
const botones = (raiz) => [...raiz.querySelectorAll(".zoom-open")];
const hayDibujados = (raiz, n) => () => dibujados(raiz).length === n && crudos(raiz).length === 0;

// Cuenta los MutationObserver activos sobre <html> (el observador de tema).
function contarObservadoresDeTema(win) {
  const Original = win.MutationObserver;
  const activos = new Set();
  win.MutationObserver = class extends Original {
    observe(objetivo, opciones) {
      if (objetivo === win.document.documentElement) activos.add(this);
      return super.observe(objetivo, opciones);
    }
    disconnect() {
      activos.delete(this);
      return super.disconnect();
    }
  };
  return activos;
}
// jsdom no trae IntersectionObserver: este doble deja disparar la entrada en pantalla a mano.
function ponerIntersectionObserver(win) {
  const instancias = [];
  win.IntersectionObserver = class {
    constructor(cb, opciones) {
      this.cb = cb;
      this.opciones = opciones;
      this.objetivos = new Set();
      instancias.push(this);
    }
    observe(el) {
      this.objetivos.add(el);
    }
    unobserve(el) {
      this.objetivos.delete(el);
    }
    disconnect() {
      this.objetivos.clear();
    }
    takeRecords() {
      return [];
    }
  };
  const entrar = () => {
    for (const io of instancias) {
      const entradas = [...io.objetivos].map((target) => ({ target, isIntersecting: true, intersectionRatio: 1 }));
      if (entradas.length) io.cb(entradas, io);
    }
  };
  return { instancias, entrar };
}
async function fn() {
  const { dibujarMermaidEn } = await modulo();
  assert.equal(typeof dibujarMermaidEn, "function", "src/scripts/mermaid.ts exporta dibujarMermaidEn(raiz, { cargar })");
  return dibujarMermaidEn;
}

// ---------- C1. Se dibuja en la lectura y en la vista previa, con el aspecto y el botón de la wiki ----------

test("C1: en la lectura, el bloque ```mermaid pasa a ser div.mermaid con su SVG, en el mismo sitio; el resto del contenido no cambia", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win);
  await pintar(win, win.lectura, `# Placa\n\nAntes.\n\n${bloque(A)}\nDespués.\n\n\`\`\`js\nconst x = 1;\n\`\`\`\n`);
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  await hasta(hayDibujados(win.lectura, 1), "el diagrama se dibuja");
  const [d] = diagramas(win.lectura);
  assert.equal(d.tagName, "DIV");
  assert.ok(d.classList.contains("mermaid"));
  assert.equal(d.parentElement, win.lectura, "ocupa el lugar del <pre>");
  assert.equal(d.previousElementSibling?.textContent, "Antes.");
  assert.equal(d.nextElementSibling?.textContent, "Después.");
  assert.deepEqual(fuentesDibujadas(win.lectura), [A], "la fuente llega íntegra a Mermaid");
  assert.equal(win.lectura.querySelectorAll("pre > code.language-js").length, 1, "los demás bloques de código siguen como código");
  assert.equal(win.lectura.querySelector("h1")?.textContent, "Placa");
});

test("C1: cada diagrama lleva el mismo botón «⤢ Ampliar» que la wiki: <button type=button class=zoom-open> nativo y enfocable", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win);
  await pintar(win, win.lectura, `${bloque(A)}\n${bloque(B)}`);
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  await hasta(hayDibujados(win.lectura, 2), "dos diagramas");
  await hasta(() => botones(win.lectura).length === 2, "un botón por diagrama");
  for (const d of diagramas(win.lectura)) {
    const bs = [...d.querySelectorAll("button")];
    assert.equal(bs.length, 1, "un solo control por diagrama");
    const b = bs[0];
    assert.equal(b.tagName, "BUTTON");
    assert.equal(b.getAttribute("type"), "button");
    assert.ok(b.classList.contains("zoom-open"));
    assert.equal(b.textContent, "⤢ Ampliar");
    assert.equal(b.getAttribute("aria-label"), "Ver el diagrama a pantalla completa");
    assert.notEqual(b.getAttribute("tabindex"), "-1");
    assert.equal(b.disabled, false);
  }
});

test("C1: actúa solo dentro de la raíz dada; la vista previa se dibuja igual que la lectura y lo de fuera queda intacto", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win);
  await pintar(win, win.lectura, bloque(A));
  await pintar(win, win.previa, bloque(B));
  const fuera = win.document.createElement("div");
  await pintar(win, fuera, bloque(C));
  win.document.body.append(fuera);
  dibujarMermaidEn(win.previa, { cargar: m.cargar });
  await hasta(hayDibujados(win.previa, 1), "la vista previa se dibuja");
  await pausa(30);
  assert.deepEqual(fuentesDibujadas(win.previa), [B]);
  assert.equal(botones(win.previa).length, 1);
  assert.equal(crudos(win.lectura).length, 1, "la lectura no se toca al dibujar la vista previa");
  assert.equal(crudos(fuera).length, 1, "ni lo que está fuera de la raíz");
  assert.equal(diagramas(win.lectura).length + diagramas(fuera).length, 0);
  assert.ok(pasados(m.reg).every((p) => win.previa.contains(p.nodo)), "a Mermaid solo le llegan nodos de la raíz");
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  await hasta(hayDibujados(win.lectura, 1), "la lectura se dibuja");
  assert.deepEqual(fuentesDibujadas(win.lectura), [A]);
  assert.equal(botones(win.lectura).length, 1);
  assert.equal(crudos(fuera).length, 1);
});

test("C1: pintarMd de hardware-editor.ts llama a dibujarMermaidEn(destino) después de destino.replaceChildren(frag)", () => {
  const fuente = leer("src/scripts/hardware-editor.ts");
  assert.match(fuente, /import\s*\{[^}]*\bdibujarMermaidEn\b[^}]*\}\s*from\s*["']\.\/mermaid["']|import\(\s*["']\.\/mermaid["']\s*\)/, "importa ./mermaid");
  const inicio = fuente.indexOf("async function pintarMd(");
  assert.ok(inicio >= 0);
  const cuerpo = fuente.slice(inicio, fuente.indexOf("function descargarCsv(", inicio));
  const publica = cuerpo.indexOf("destino.replaceChildren(frag)");
  const llamada = cuerpo.search(/dibujarMermaidEn\(\s*destino\b/);
  assert.ok(publica >= 0, "pintarMd sigue publicando con replaceChildren");
  assert.ok(llamada > publica, "dibujarMermaidEn(destino) va después de publicar el fragmento");
  assert.equal(fuente.match(/dibujarMermaidEn\(/g)?.length, 1, "una sola llamada: sirve a la lectura y a la vista previa");
});

// ---------- C2. Carga de Mermaid: inyectable, solo si hay bloques, diferida y tolerante a fallos ----------

test("C2: sin bloques ```mermaid no se carga Mermaid ni se crea ningún observador", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win);
  const tema = contarObservadoresDeTema(win);
  const io = ponerIntersectionObserver(win);
  await pintar(win, win.lectura, "# Sin diagramas\n\nTexto.\n\n```js\nconst x = 1;\n```\n\n```\nmermaid\n```\n");
  assert.doesNotThrow(() => dibujarMermaidEn(win.lectura, { cargar: m.cargar }));
  win.previa.replaceChildren();
  assert.doesNotThrow(() => dibujarMermaidEn(win.previa, { cargar: m.cargar }));
  await pausa(40);
  assert.equal(m.reg.cargas, 0, "cargar() no se llama");
  assert.equal(tema.size, 0, "sin observador de tema");
  assert.equal(io.instancias.length, 0, "sin IntersectionObserver");
  assert.equal(win.lectura.querySelectorAll("pre").length, 2);
});

test("C2: con IntersectionObserver, Mermaid no se carga hasta que un bloque de la raíz entra en pantalla", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win);
  const io = ponerIntersectionObserver(win);
  await pintar(win, win.lectura, `Texto.\n\n${bloque(A)}`);
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  await pausa(40);
  assert.equal(m.reg.cargas, 0, "fuera de pantalla no se descarga");
  assert.equal(crudos(win.lectura).length, 1, "mientras tanto se ve el código");
  const observados = io.instancias.flatMap((i) => [...i.objetivos]);
  assert.ok(observados.length >= 1, "se observa el bloque");
  assert.ok(observados.every((el) => win.lectura.contains(el)), "solo se observan nodos de la raíz");
  io.entrar();
  await hasta(hayDibujados(win.lectura, 1), "al entrar en pantalla se dibuja");
  assert.equal(m.reg.cargas, 1);
  assert.equal(botones(win.lectura).length, 1);
});

test("C2: sin IntersectionObserver (jsdom) se dibuja directamente", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  assert.equal(win.IntersectionObserver, undefined);
  const m = dobleMermaid(win);
  await pintar(win, win.lectura, bloque(A));
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  await hasta(hayDibujados(win.lectura, 1), "se dibuja");
});

test("C2: si la carga de Mermaid falla, el bloque se queda como código, no hay rechazo sin capturar y la siguiente llamada lo reintenta", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win);
  let intentos = 0;
  const cargarRoto = async () => {
    intentos++;
    throw new Error("Failed to fetch dynamically imported module");
  };
  await pintar(win, win.lectura, `Antes.\n\n${bloque(A)}`);
  assert.doesNotThrow(() => dibujarMermaidEn(win.lectura, { cargar: cargarRoto }));
  await hasta(() => intentos === 1, "se intentó cargar");
  await pausa(40);
  assert.deepEqual(rechazos, [], "sin rechazos sin capturar");
  assert.equal(crudos(win.lectura).length, 1, "el código sigue a la vista");
  assert.equal(crudos(win.lectura)[0].textContent.trim(), A);
  assert.equal(botones(win.lectura).length, 0);
  assert.equal(win.lectura.querySelector("[role=status], [role=alert]"), null, "sin avisos nuevos");
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  await hasta(hayDibujados(win.lectura, 1), "el reintento dibuja");
  assert.deepEqual(fuentesDibujadas(win.lectura), [A]);
});

// ---------- C3. Idempotente y sin acumular observadores ----------

test("C3: llamar otra vez sobre la misma raíz ya dibujada no duplica nada, no redibuja y no vuelve a cargar", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win);
  await pintar(win, win.lectura, `${bloque(A)}\n${bloque(B)}`);
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  await hasta(hayDibujados(win.lectura, 2), "dos diagramas");
  await hasta(() => botones(win.lectura).length === 2, "dos botones");
  const nodos = diagramas(win.lectura);
  const svgs = nodos.map((d) => d.querySelector("svg"));
  const cargas = m.reg.cargas;
  for (let i = 0; i < 3; i++) dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  await pausa(60);
  assert.deepEqual(diagramas(win.lectura), nodos, "los mismos nodos");
  assert.deepEqual(nodos.map((d) => d.querySelector("svg")), svgs, "los mismos SVG: no se redibuja");
  assert.equal(botones(win.lectura).length, 2, "un botón por diagrama");
  assert.equal(m.reg.cargas, cargas, "sin bloques pendientes no se vuelve a cargar");
  const vistos = pasados(m.reg).map((p) => p.nodo);
  assert.equal(new Set(vistos).size, vistos.length, "ningún nodo pasa dos veces por Mermaid");
});

test("C3: dos llamadas seguidas antes de que termine la primera dan un solo diagrama con un solo botón por bloque", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win, { retraso: 20 });
  await pintar(win, win.lectura, `${bloque(A)}\n${bloque(B)}`);
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  await hasta(hayDibujados(win.lectura, 2), "dos diagramas");
  await pausa(80);
  assert.equal(diagramas(win.lectura).length, 2);
  assert.deepEqual(fuentesDibujadas(win.lectura), [A, B]);
  assert.equal(botones(win.lectura).length, 2);
  for (const d of diagramas(win.lectura)) assert.equal(d.querySelectorAll("svg").length, 1);
});

test("C3: tras muchos repintados (lectura y vista previa) hay como mucho un observador de tema por documento", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win);
  const tema = contarObservadoresDeTema(win);
  for (let i = 0; i < 8; i++) {
    const raiz = i % 3 === 0 ? win.lectura : win.previa;
    await pintar(win, raiz, `Vuelta ${i}.\n\n${bloque(`${A}${i}`)}\n${bloque(B)}`);
    dibujarMermaidEn(raiz, { cargar: m.cargar });
    await hasta(hayDibujados(raiz, 2), `repintado ${i}`);
    assert.ok(tema.size <= 1, `repintado ${i}: ${tema.size} observadores de tema`);
  }
  assert.equal(tema.size, 1, "un observador de tema mientras haya diagramas");
  assert.equal(botones(win.lectura).length, 2);
  assert.equal(botones(win.previa).length, 2);
  assert.equal(win.document.querySelectorAll(".mermaid").length, 4, "solo quedan los diagramas del último repintado de cada raíz");
});

// ---------- C4. Repintados: nada sobre nodos desconectados ni renders obsoletos ----------

test("C4: si la raíz se repinta mientras Mermaid se descarga, solo se dibuja el contenido vigente", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win);
  let soltar;
  const pendiente = new Promise((r) => (soltar = r));
  let cargas = 0;
  const cargar = () => {
    cargas++;
    return pendiente;
  };
  await pintar(win, win.previa, bloque(A));
  dibujarMermaidEn(win.previa, { cargar });
  await pintar(win, win.previa, `Texto nuevo.\n\n${bloque(B)}`);
  dibujarMermaidEn(win.previa, { cargar });
  await pausa(20);
  assert.equal(crudos(win.previa).length, 1, "mientras carga se ve el código vigente");
  soltar(m.api);
  await hasta(hayDibujados(win.previa, 1), "se dibuja el bloque vigente");
  await pausa(40);
  assert.ok(cargas >= 1);
  assert.deepEqual(fuentesDibujadas(win.previa), [B]);
  assert.equal(win.document.querySelectorAll(".mermaid").length, 1, "el diagrama anterior no vuelve al documento");
  assert.equal(win.previa.firstElementChild?.textContent, "Texto nuevo.");
  assert.equal(botones(win.previa).length, 1);
  assert.ok(pasados(m.reg).every((p) => p.conectado), "a Mermaid no se le pasan nodos ya desconectados");
  assert.ok(pasados(m.reg).every((p) => p.fuente.trim() === B), "el bloque reemplazado no se dibuja");
});

test("C4: si la raíz se repinta mientras Mermaid dibuja, el render viejo no se publica sobre el DOM nuevo", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win, { retraso: 40 });
  await pintar(win, win.previa, `${bloque(A)}\n${bloque(C)}`);
  dibujarMermaidEn(win.previa, { cargar: m.cargar });
  await hasta(() => m.reg.runs.length === 1, "empieza el primer dibujo");
  await pintar(win, win.previa, `Texto nuevo.\n\n${bloque(B)}`);
  dibujarMermaidEn(win.previa, { cargar: m.cargar });
  await hasta(hayDibujados(win.previa, 1), "se dibuja el bloque vigente");
  await pausa(120);
  assert.deepEqual(fuentesDibujadas(win.previa), [B]);
  assert.equal(win.document.querySelectorAll(".mermaid").length, 1, "nada del dibujo anterior queda en el documento");
  assert.equal(win.document.querySelectorAll(".zoom-open").length, 1);
  assert.equal(win.previa.firstElementChild?.textContent, "Texto nuevo.");
  assert.equal(win.previa.children.length, 2, "el contenido de la raíz es el del último repintado");
  assert.ok(pasados(m.reg).every((p) => p.conectado), "a Mermaid no se le pasan nodos ya desconectados");
  assert.deepEqual(rechazos, []);
});

test("C4: al cambiar de tema solo se redibujan los diagramas que siguen en el documento", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win);
  for (let i = 0; i < 4; i++) {
    await pintar(win, win.previa, `${bloque(`${A}${i}`)}`);
    dibujarMermaidEn(win.previa, { cargar: m.cargar });
    await hasta(hayDibujados(win.previa, 1), `repintado ${i}`);
  }
  await pintar(win, win.lectura, bloque(B));
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  await hasta(hayDibujados(win.lectura, 1), "lectura");
  const antes = m.reg.runs.length;
  win.document.documentElement.dataset.theme = "light";
  await hasta(() => m.reg.runs.length > antes, "se redibuja al cambiar de tema");
  await pausa(40);
  const redibujados = m.reg.runs.slice(antes).flat();
  assert.ok(redibujados.every((p) => p.conectado), "ningún nodo desconectado");
  assert.deepEqual(redibujados.map((p) => p.fuente.trim()).sort(), [`${A}3`, B].sort(), "solo los dos diagramas vigentes");
});

// ---------- C5. Colores del portal y redibujo al cambiar de tema ----------

test("C5: Mermaid se configura como en la wiki: tema base, securityLevel strict y los tokens del portal", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win);
  const raizCss = win.document.documentElement.style;
  const tokens = { "--surface": "#101010", "--accent-soft": "#202020", "--accent": "#303030", "--text": "#404040", "--bg": "#505050", "--muted": "#606060", "--line": "#707070" };
  for (const [k, v] of Object.entries(tokens)) raizCss.setProperty(k, v);
  await pintar(win, win.lectura, bloque(A));
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  await hasta(hayDibujados(win.lectura, 1), "se dibuja");
  const conf = m.reg.init.at(-1);
  assert.equal(conf.startOnLoad, false);
  assert.equal(conf.theme, "base");
  assert.equal(conf.securityLevel, "strict");
  assert.equal(conf.fontFamily, "inherit");
  assert.deepEqual(conf.themeVariables, {
    darkMode: true, // sin data-theme el portal es oscuro
    background: "#101010",
    primaryColor: "#202020",
    primaryBorderColor: "#303030",
    primaryTextColor: "#404040",
    secondaryColor: "#101010",
    tertiaryColor: "#505050",
    lineColor: "#606060",
    textColor: "#404040",
    edgeLabelBackground: "#101010",
    clusterBkg: "#505050",
    clusterBorder: "#707070",
  });
  assert.ok(m.reg.opciones.every((o) => o.suppressErrors === true), "run con suppressErrors");
});

test("C5: al cambiar data-theme los diagramas se redibujan desde su fuente con los colores nuevos y conservan un solo botón", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win);
  win.document.documentElement.style.setProperty("--accent", "#111111");
  await pintar(win, win.lectura, `${bloque(A)}\n${bloque(B)}`);
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  await hasta(hayDibujados(win.lectura, 2), "dos diagramas");
  await hasta(() => botones(win.lectura).length === 2, "dos botones");
  const antes = m.reg.runs.length;
  const svgs = dibujados(win.lectura).map((d) => d.querySelector("svg"));
  win.document.documentElement.style.setProperty("--accent", "#eeeeee");
  win.document.documentElement.dataset.theme = "light";
  await hasta(() => m.reg.runs.length > antes, "se redibuja");
  await hasta(() => dibujados(win.lectura).length === 2 && dibujados(win.lectura).every((d, i) => d.querySelector("svg") !== svgs[i]), "SVG nuevos");
  await hasta(() => botones(win.lectura).length === 2, "botones tras redibujar");
  const conf = m.reg.init.at(-1);
  assert.equal(conf.themeVariables.darkMode, false);
  assert.equal(conf.themeVariables.primaryBorderColor, "#eeeeee");
  assert.equal(conf.securityLevel, "strict");
  const redibujados = m.reg.runs.slice(antes).flat();
  assert.deepEqual(redibujados.map((p) => p.fuente.trim()), [A, B], "se parte otra vez de la fuente");
  assert.ok(redibujados.every((p) => p.hijos === 0), "la fuente vuelve como texto, sin el SVG ni el botón anteriores");
  assert.deepEqual(fuentesDibujadas(win.lectura), [A, B]);
  for (const d of diagramas(win.lectura)) {
    assert.equal(d.querySelectorAll("svg").length, 1);
    assert.equal(d.querySelectorAll(".zoom-open").length, 1);
  }
  win.document.documentElement.dataset.theme = "dark";
  await hasta(() => m.reg.init.at(-1).themeVariables.darkMode === true, "de vuelta al oscuro");
});

// ---------- C6. Diagrama con error: se queda el código, sin controles ni textos nuevos ----------

test("C6: un diagrama inválido se queda como bloque de código con su fuente intacta y sin botón; los demás se dibujan", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win);
  await pintar(win, win.lectura, `${bloque(A)}\nEntre medias.\n\n${bloque(INVALIDO)}\n${bloque(B)}`);
  assert.doesNotThrow(() => dibujarMermaidEn(win.lectura, { cargar: m.cargar }));
  await hasta(() => dibujados(win.lectura).length === 2 && crudos(win.lectura).length === 1 && diagramas(win.lectura).length === 2, "dos dibujados y el inválido como código");
  await pausa(40);
  assert.deepEqual(fuentesDibujadas(win.lectura), [A, B]);
  const [codigo] = crudos(win.lectura);
  assert.equal(codigo.textContent.trim(), INVALIDO, "la fuente queda tal cual");
  assert.equal(codigo.children.length, 0);
  assert.equal(codigo.parentElement.previousElementSibling?.textContent, "Entre medias.", "en su sitio");
  assert.equal(diagramas(win.lectura).filter((d) => !d.querySelector("svg")).length, 0, "no queda un recuadro .mermaid vacío o con texto suelto");
  assert.equal(botones(win.lectura).length, 2, "sin «Ampliar» en el inválido");
  assert.equal(win.lectura.querySelector("[role=status], [role=alert]"), null, "sin avisos");
  assert.equal(win.lectura.querySelectorAll("button").length, 2, "sin controles nuevos");
  assert.deepEqual(rechazos, []);
});

test("C6: si mermaid.run lanza, no hay rechazo sin capturar y los bloques quedan como código", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win, { runLanza: true });
  await pintar(win, win.previa, `${bloque(A)}\n${bloque(B)}`);
  assert.doesNotThrow(() => dibujarMermaidEn(win.previa, { cargar: m.cargar }));
  await hasta(() => m.reg.runs.length >= 1, "se intentó dibujar");
  await hasta(() => crudos(win.previa).length === 2 && diagramas(win.previa).length === 0, "los dos bloques vuelven a ser código");
  await pausa(40);
  assert.deepEqual(crudos(win.previa).map((c) => c.textContent.trim()), [A, B]);
  assert.equal(botones(win.previa).length, 0);
  assert.deepEqual(rechazos, []);
});

// ---------- C7. Seguridad: la fuente entra como texto ----------

test("C7: la fuente del editor llega a Mermaid como texto (textContent), nunca como HTML", async () => {
  const dibujarMermaidEn = await fn();
  const win = ventana();
  const m = dobleMermaid(win);
  const malo = 'graph LR\n  A["<img src=x onerror=alert(1)>"]-->B\n  click A href "javascript:alert(1)"\n  </code></pre><script>alert(1)</script>';
  await pintar(win, win.lectura, bloque(malo));
  dibujarMermaidEn(win.lectura, { cargar: m.cargar });
  await hasta(hayDibujados(win.lectura, 1), "se dibuja");
  const [p] = pasados(m.reg);
  assert.equal(p.fuente.trim(), malo, "la fuente es literal");
  assert.equal(p.hijos, 0, "el nodo que recibe Mermaid no tiene elementos hijos: solo texto");
  assert.equal(p.clase, "mermaid");
  assert.equal(win.document.querySelector("img, script, a[href^='javascript']"), null);
});

test("C7: mermaid.ts no añade innerHTML ni relaja securityLevel; la dependencia mermaid no cambia", () => {
  const fuente = leer("src/scripts/mermaid.ts");
  assert.equal(fuente.match(/\.(innerHTML|outerHTML)\b|insertAdjacentHTML/g)?.length ?? 0, 1, "solo el innerHTML fijo del diálogo de zoom");
  assert.match(fuente, /d\.innerHTML = `<div class="zoom-bar">/);
  assert.match(fuente, /securityLevel:\s*"strict"/);
  assert.doesNotMatch(fuente, /securityLevel:\s*"(loose|antiscript|sandbox)"|htmlLabels:\s*true/);
  assert.match(fuente, /import\(\s*"mermaid"\s*\)/, "la carga por defecto sigue siendo el import dinámico");
  assert.doesNotMatch(fuente, /^import[^(\n]*["']mermaid["']/m, "sin import estático de mermaid (pesa ~950 KB)");
  assert.equal(JSON.parse(leer("package.json")).dependencies.mermaid, "11.17.2");
});
