import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM, VirtualConsole } from "jsdom";

const leer = (ruta) => readFileSync(new URL(`../${ruta}`, import.meta.url), "utf8");
const html = leer("src/pages/[project]/[disciplina].astro")
  .replace(/^---[\s\S]*?\n---\r?\n/, "")
  .replace("data-hw-proyecto={p.id}", 'data-hw-proyecto="uuv"')
  .replace("data-hw-disciplina={disciplina}", 'data-hw-disciplina="electronica"')
  .replace("data-hw-etiqueta={etiqueta}", 'data-hw-etiqueta="Electrónica"')
  .replace('data-hw-usado-por={JSON.stringify(usado)}', 'data-hw-usado-por="{}"');
const ruta = "https://docs.example/uuv/electronica/";
const catalogo = [
  { slug: "uno", titulo: "Primera" },
  { slug: "dos", titulo: "Segunda" },
  { slug: "tres", titulo: "Tercera" },
];
const inicial = catalogo.map((p) => p.slug);

let compilacion;
function scriptHardware() {
  return compilacion ??= build({
    entryPoints: [fileURLToPath(new URL("../src/scripts/hardware-editor.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    // Los editores, los comentarios y sus estilos no intervienen en el índice.
    plugins: [{
      name: "fixtures-de-dependencias-ajenas",
      setup(builder) {
        builder.onResolve({ filter: /^(\.\/editor-visual|\.\/diagramas|\.\/mermaid|\.\.\/lib\/hardware-md|\.\/comentarios)$/ }, ({ path }) => ({ path, namespace: "fixture" }));
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
          contents: ({
            "./mermaid": "export function dibujarMermaidEn() {}",
            "../lib/hardware-md": `export function crearRenderizador(w) {
              return { fragmento() { return w.document.createDocumentFragment(); } };
            }
            export function montarVisores() {}
            export function diagramasDe() { return []; }`,
          })[path] ?? "",
        }));
      },
    }],
  }).then(({ outputFiles }) => outputFiles[0].text);
}

async function entorno(t, { editable = true, paginas = catalogo, url = ruta, post } = {}) {
  const errores = [];
  const consola = new VirtualConsole();
  consola.on("jsdomError", (error) => errores.push(error));
  const w = new JSDOM(html, { url, runScripts: "outside-only", virtualConsole: consola }).window;
  const { document: d } = w;
  const $ = (sel) => d.querySelector(sel);
  const posts = [];
  w.matchMedia = () => new w.EventTarget();
  w.fetch = async (url, init) => {
    const req = new URL(url, w.location.href);
    if (req.pathname !== "/api/hardware/") throw new Error(`Petición imprevista: ${url}`);
    if (init.method === "POST") {
      const cuerpo = JSON.parse(init.body);
      posts.push(cuerpo);
      return post ? post(cuerpo) : responder(cuerpo.orden);
    }
    const p = paginas.find(({ slug }) => slug === req.searchParams.get("pagina"));
    const json = p ? { editable, pagina: { ...p, md: "", actualizado: "2026-01-01T00:00:00Z", version: 1 } } : { editable, paginas };
    return { status: 200, json: async () => json };
  };
  t.after(() => { w.close(); assert.deepEqual(errores, []); });
  w.eval(await scriptHardware());
  await tick();
  return {
    w, d, $, posts,
    modo: $("[data-hw-organizar]"),
    indice: $("[data-hw-indice]"),
    orden: () => [...d.querySelectorAll("[data-hw-indice] li > a")].map((a) => new URL(a.href).searchParams.get("p")),
    flecha: (slug, dir) => $(`button.hw-mover-btn[data-slug="${slug}"][data-dir="${dir}"]`),
    asa: (slug) => $(`[data-hw-indice] li:has(a[href$="?p=${slug}"]) [draggable="true"]`),
  };
}
const tick = () => new Promise((resolver) => setImmediate(resolver));
const responder = (orden) => ({ status: 200, json: async () => ({ paginas: orden.map((slug) => catalogo.find((p) => p.slug === slug)) }) });
const dto = (orden) => ({ proyecto: "uuv", disciplina: "electronica", accion: "reordenar", orden });
function arrastrar({ w }, origen, destino, y) {
  // jsdom no ejecuta el gesto del SO: inyectamos los eventos del navegador con DataTransfer y rectángulo.
  const datos = new Map();
  const dataTransfer = { setData: (tipo, datosNuevos) => datos.set(tipo, datosNuevos), effectAllowed: "", dropEffect: "" };
  function evento(tipo, el) {
    const e = new w.MouseEvent(tipo, { bubbles: true, cancelable: true, clientY: y });
    Object.defineProperty(e, "dataTransfer", { value: dataTransfer });
    el.dispatchEvent(e);
    return e;
  }
  destino.getBoundingClientRect = () => ({ top: 0, height: 100 });
  evento("dragstart", origen);
  const over = evento("dragover", destino);
  const drop = evento("drop", destino);
  evento("dragend", origen);
  return { over, drop };
}

test("el editor activa y desactiva un modo explícito; el lector y las listas de una página no pueden activarlo", async (t) => {
  const e = await entorno(t);
  assert.ok(e.modo, "falta el botón Organizar páginas");
  assert.equal(e.modo.textContent.trim(), "Organizar páginas");
  assert.equal(e.modo.getAttribute("aria-pressed"), "false");
  assert.equal(e.flecha("uno", 1), null);
  assert.equal(e.asa("uno"), null);
  e.modo.click();
  assert.equal(e.modo.getAttribute("aria-pressed"), "true");
  assert.ok(e.flecha("uno", 1));
  assert.ok(e.asa("uno"));
  e.$("[data-hw-ver-lector]").click();
  assert.equal(e.flecha("uno", 1), null, "«Ver como lector» cierra el modo");
  e.modo.click();
  assert.equal(e.flecha("uno", 1), null, "el botón no se puede activar tampoco por evento");
  e.$("[data-hw-salir-lector]").click();
  e.modo.click();
  assert.ok(e.flecha("uno", 1));
  e.modo.click();
  assert.equal(e.flecha("uno", 1), null);
  assert.deepEqual(e.orden(), inicial);
  assert.deepEqual(e.posts, []);
  for (const opciones of [{ editable: false }, { paginas: catalogo.slice(0, 1) }, { paginas: [] }]) {
    const f = await entorno(t, opciones);
    assert.ok(f.modo.closest("[hidden]"), "el botón no se muestra");
    f.modo.click();
    assert.equal(f.flecha("uno", 1), null);
    assert.ok(f.$("[data-hw-indice]"));
    assert.deepEqual(f.posts, []);
  }
});

test("las flechas por botón nativo respetan límites; una petición en vuelo no admite doble POST", async (t) => {
  let resolver;
  const e = await entorno(t, { url: ruta + "?p=uno", post: () => new Promise((r) => { resolver = r; }) });
  assert.ok(e.modo, "falta el botón Organizar páginas");
  e.modo.click();
  assert.equal(e.flecha("uno", -1).getAttribute("aria-disabled"), "true");
  e.flecha("uno", -1).click();
  assert.deepEqual(e.posts, []);
  const arriba = e.flecha("dos", -1);
  arriba.focus();
  arriba.click(); // click nativo: la misma activación que Enter, Espacio o toque en el navegador
  e.flecha("tres", -1).click();
  assert.deepEqual(e.posts, [dto(["dos", "uno", "tres"])]);
  assert.deepEqual(e.orden(), inicial, "no se reordena antes de la confirmación");
  assert.equal(e.indice.getAttribute("aria-busy"), "true");
  resolver(responder(e.posts[0].orden));
  await tick();
  assert.deepEqual(e.orden(), ["dos", "uno", "tres"]);
  assert.equal(e.$("a[aria-current=page]").textContent, "Primera", "no cambia la página abierta");
  assert.equal(e.d.activeElement, e.flecha("dos", 1), "al llegar al límite se enfoca la otra flecha");
  assert.match(e.$("[data-hw-organizar-estado]").textContent, /Segunda.*1 de 3/);
  assert.equal(e.indice.hasAttribute("aria-busy"), false);
});

test("el arrastre desde un asa permite subir y bajar por mitades; ni arrastres externos ni movimientos nulos escriben", async (t) => {
  const e = await entorno(t);
  assert.ok(e.modo, "falta el botón Organizar páginas");
  e.modo.click();
  const item = (slug) => e.$(`li:has(a[href$="?p=${slug}"])`);
  assert.ok(e.asa("uno"));
  assert.equal(arrastrar(e, item("uno").querySelector("a"), item("tres"), 90).over.defaultPrevented, false);
  assert.equal(arrastrar(e, e.asa("uno"), item("uno"), 90).drop.defaultPrevented, true);
  assert.equal(arrastrar(e, e.asa("uno"), item("dos"), 10).over.defaultPrevented, true);
  assert.deepEqual(e.posts, []);
  assert.equal(arrastrar(e, e.asa("uno"), item("tres"), 90).drop.defaultPrevented, true);
  await tick();
  assert.deepEqual(e.orden(), ["dos", "tres", "uno"]);
  assert.equal(e.d.activeElement, e.flecha("uno", -1));
  arrastrar(e, e.asa("uno"), item("dos"), 10);
  await tick();
  assert.deepEqual(e.orden(), inicial);
  assert.deepEqual(e.posts, [dto(["dos", "tres", "uno"]), dto(inicial)]);
  assert.equal(e.$("[data-hw-soltar]"), null);
});

test("un rechazo o una respuesta incompleta no desaparece páginas ni mueve el foco fuera del índice", async (t) => {
  for (const res of [
    { status: 403, json: async () => ({}) },
    responder(["uno", "tres"]),
  ]) {
    const e = await entorno(t, { post: async () => res });
    assert.ok(e.modo, "falta el botón Organizar páginas");
    e.modo.click();
    e.flecha("dos", 1).focus();
    e.flecha("dos", 1).click();
    await tick();
    assert.deepEqual(e.orden(), inicial);
    assert.equal(e.d.activeElement, e.flecha("dos", 1));
    const error = e.$("[data-hw-organizar-error]");
    assert.equal(error.getAttribute("role"), "alert");
    assert.match(error.textContent, /No se pudo guardar el orden/);
    assert.equal(e.indice.hasAttribute("aria-busy"), false);
  }
});

test("si se entra en vista de lector durante el guardado, el resultado no devuelve el foco a los controles", async (t) => {
  let resolver;
  const e = await entorno(t, { post: () => new Promise((r) => { resolver = r; }) });
  assert.ok(e.modo, "falta el botón Organizar páginas");
  e.modo.click();
  e.flecha("dos", -1).click();
  e.$("[data-hw-ver-lector]").click();
  resolver(responder(e.posts[0].orden));
  await tick();
  assert.deepEqual(e.orden(), ["dos", "uno", "tres"]);
  assert.equal(e.flecha("dos", 1), null);
  assert.equal(e.d.activeElement, e.$("[data-hw-salir-lector]"));
});


test("un título guardado mientras se confirma el orden no vuelve al anterior, y un GET ilegible no anula lo que confirmó el POST", async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../src/scripts/hardware-indice.ts", import.meta.url))],
    bundle: true, write: false, format: "iife", globalName: "modulo", platform: "browser",
  });
  // `tarde`: la respuesta del POST ya trae el primer título.
  for (const [legible, tarde] of [[true, false], [false, false], [false, true]]) {
    const w = new JSDOM(html, { url: ruta, runScripts: "outside-only" }).window;
    w.eval(outputFiles[0].text + ";window.modulo = modulo;");
    let paginas = catalogo;
    const titular = (titulo) => (paginas = paginas.map((p) => (p.slug === "uno" ? { ...p, titulo } : p)));
    const ordenadas = (lista) => ["dos", "uno", "tres"].map((slug) => lista.find((p) => p.slug === slug));
    const api = async (metodo) => {
      if (metodo === "POST") {
        if (tarde) titular("B");
        const json = { paginas: ordenadas(paginas) };
        titular("B"); // se guarda durante el POST
        return { status: 200, json };
      }
      const json = legible ? { paginas: ordenadas(paginas) } : null;
      titular("C"); // y otra vez durante el GET
      return { status: 200, json };
    };
    const { pintarIndice } = w.modulo.conectarIndice({
      proyecto: "uuv", disciplina: "electronica", senal: new w.AbortController().signal, zonaDescargar: null, api, msg: () => "",
      ed: { get indice() { return paginas; }, editable: true, pagina: null },
      puedeEscribir: () => true, esTablero: () => false, alReordenar: (p) => (paginas = p), mostrarEstado() {},
    });
    pintarIndice();
    w.document.querySelector("[data-hw-organizar]").click();
    w.document.querySelector('button.hw-mover-btn[data-slug="dos"][data-dir="-1"]').click();
    await tick();
    assert.equal(w.document.querySelector("[data-hw-organizar-error]").textContent, "", `GET legible: ${legible}`);
    assert.deepEqual(Array.from(paginas, (p) => p.titulo), ["Segunda", "C", "Tercera"], `GET legible: ${legible}`);
    w.close();
  }
});

test("Tab dentro del índice durante un guardado conserva el enlace enfocado", async (t) => {
  let resolver;
  const e = await entorno(t, { post: () => new Promise((r) => { resolver = r; }) });
  e.modo.click();
  e.flecha("dos", -1).click();
  const selector = '[data-hw-indice] a[href$="?p=tres"]';
  e.$(selector).focus();
  assert.equal(e.d.activeElement, e.$(selector));
  resolver(responder(e.posts[0].orden));
  await tick();
  assert.deepEqual(e.orden(), ["dos", "uno", "tres"]);
  assert.equal(e.d.activeElement, e.$(selector));
});
