import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM, VirtualConsole } from "jsdom";

const ruta = (p) => fileURLToPath(new URL("../" + p, import.meta.url));
const fuente = (p) => readFileSync(ruta(p), "utf8");
const catalogo = [{ slug: "pcb", titulo: "PCB actual" }, { slug: "otra", titulo: "<img src=x onerror=alert(1)>" }];
const datos = (slug) => ({ slug, titulo: "Documento", md: "# Documento", version: 1, autor: "autor", actualizado: "2026-01-01T00:00:00Z" });
const tick = () => new Promise((resuelve) => setImmediate(resuelve));
const respuesta = (status, json) => ({ status, ok: status < 400, json: async () => json });

let compilacion;
function cliente() {
  return compilacion ??= build({
    entryPoints: [ruta("src/scripts/hardware-editor.ts"), ruta("src/lib/enlace-admin.ts")],
    bundle: true, write: false, outdir: "test-output", format: "iife", globalName: "PORTAL",
    plugins: [{
      name: "aislar-editores-y-comentarios",
      setup(b) {
        b.onResolve({ filter: /^(\.\/editor-visual|\.\/diagramas|\.\/mermaid|\.\.\/lib\/hardware-md|\.\/comentarios)$/ }, ({ path }) => ({ path, namespace: "fixture" }));
        b.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: ({
          "./mermaid": "export function dibujarMermaidEn() {}",
          "../lib/hardware-md": `export function crearRenderizador(w) {return { fragmento() { return w.document.createDocumentFragment(); } }; }
            export function montarVisores() {} export function anclarEncabezados() {} export function diagramasDe() { return []; }`,
          "./editor-visual": `export async function montarCrepe() { document.body.dataset.visualMontado = "1"; throw Error("solo prueba"); }`,
        })[path] ?? "" }));
      },
    }],
  }).then(({ outputFiles }) => outputFiles);
}

async function entorno(t, {
  disciplina = "electronica", paginas = catalogo, indexStatus = 200, admin = false,
  editable = false, paginaEditable = editable, query = "", postStatus = 403, proyecto = "uuv", paginaStatus = 200, piezas,
} = {}) {
  const etiqueta = disciplina === "electronica" ? "Electrónica" : "Mecánica";
  const html = fuente("src/pages/[project]/[disciplina].astro")
    .replace(/^---[\s\S]*?\n---\r?\n/, "")
    .replace("data-hw-proyecto={p.id}", 'data-hw-proyecto="' + proyecto + '"')
    .replace("data-hw-disciplina={disciplina}", 'data-hw-disciplina="' + disciplina + '"')
    .replace("data-hw-etiqueta={etiqueta}", 'data-hw-etiqueta="' + etiqueta + '"')
    .replace('data-hw-usado-por={JSON.stringify(usado)}', 'data-hw-usado-por="{}"')
    .replaceAll('href={urlTablero}', 'href="/' + proyecto + '/' + disciplina + '/"')
    .replaceAll('{etiqueta}', etiqueta);
  const consola = new VirtualConsole();
  const errores = [];
  consola.on("jsdomError", (error) => {
    if (!error.message.includes("Not implemented: navigation")) errores.push(error);
  });
  const w = new JSDOM('<html data-cuenta-lectura="sesion"><a href="/admin/" data-admin-enlace hidden>Administración</a>' + html, {
    url: 'https://docs.example/' + proyecto + '/' + disciplina + '/' + query,
    runScripts: "outside-only", virtualConsole: consola, pretendToBeVisual: true,
  }).window;
  const d = w.document;
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new w.Event("close")); };
  w.matchMedia = () => new w.EventTarget();
  const peticiones = [];
  w.fetch = async (url, init) => {
    const req = new URL(url, w.location.href);
    const method = init?.method ?? "GET";
    const body = init?.body && JSON.parse(init.body);
    peticiones.push({ req, method, body });
    if (req.pathname === "/auth/me") return respuesta(200, { login: "sesion", admin });
    assert.equal(req.pathname, "/api/hardware/");
    if (method !== "GET") return respuesta(postStatus, {});
    if (req.searchParams.get("piezas")) return piezas ? respuesta(200, { piezas }) : respuesta(503, {});
    const slug = req.searchParams.get("pagina");
    return slug
      ? respuesta(paginaStatus, paginaStatus === 200 ? { editable: paginaEditable, pagina: datos(slug) } : {})
      : respuesta(indexStatus, indexStatus === 200 ? { editable, paginas } : {});
  };
  t.after(() => { w.close(); assert.deepEqual(errores, []); });
  const archivos = await cliente();
  w.eval(archivos.find((a) => a.path.endsWith("hardware-editor.js")).text);
  w.eval(archivos.find((a) => a.path.endsWith("enlace-admin.js")).text + "\n;window.enlaceAdmin = PORTAL.conectarEnlaceAdmin;");
  await w.enlaceAdmin(d, w, { pedir: w.fetch });
  await tick();
  const $ = (sel) => d.querySelector(sel);
  return {
    w, d, $, peticiones,
    visible: (sel) => !!$(sel) && !$(sel).closest("[hidden]"),
    links: () => [...d.querySelectorAll("[data-hw-panel-grupos] a[href]")],
    posts: () => peticiones.filter((r) => r.method !== "GET").map((r) => r.body),
  };
}

test("anillos llevan a ambas áreas; sin p el lector ve catálogo real, no se pide ni se selecciona la primera página", async (t) => {
  const caratula = fuente("src/pages/[project]/index.astro");
  assert.match(caratula, /href=\{t\.href\}/);
  for (const [disciplina, pagina, grupo] of [["electronica", "pcb", /Circuitos/], ["mecanica", "ensamble", /Estructura/]]) {
    const f = await entorno(t, { disciplina, paginas: [{ slug: pagina, titulo: "Documento del área" }, catalogo[1]] });
    assert.equal(f.visible("[data-hw-panel]"), true);
    assert.equal(f.visible("[data-hw-pagina]"), false);
    assert.equal(f.visible("[data-hw-panel-nueva]"), false);
    assert.equal(f.visible("[data-hw-volver-panel]"), false);
    assert.equal(f.links().length, 2);
    assert.equal(f.links()[0].getAttribute("href"), "/uuv/" + disciplina + "/?p=" + pagina);
    assert.match(f.links()[0].closest("section").querySelector("h2").textContent, grupo);
    assert.equal(f.links()[1].textContent.trim(), catalogo[1].titulo);
    assert.equal(f.links()[1].querySelector("img"), null);
    assert.equal(f.$("[data-hw-indice] a[aria-current=page]"), null);
    assert.ok(f.peticiones.filter((r) => r.req.pathname === "/api/hardware/").every((r) => !r.req.searchParams.has("pagina")));
    assert.deepEqual(f.posts(), []);
  }
});

test("vacío confirmado y sin API son estados diferentes; no hay acciones ni falsos enlaces de lector", async (t) => {
  for (const opciones of [{ paginas: [] }, { indexStatus: 401 }, { indexStatus: 404 }]) {
    const f = await entorno(t, opciones);
    assert.equal(f.visible("[data-hw-panel]"), true);
    assert.equal(f.links().length, 0);
    assert.equal(f.visible("[data-hw-panel-nueva]"), false);
    assert.equal(f.visible("[data-hw-panel] [data-hw-importar]"), false);
    assert.equal(f.visible("[data-hw-panel-inicializar]"), false);
    assert.match(f.$("[data-hw-panel-aviso]").textContent, opciones.indexStatus ? /No se pudieron cargar/i : /Todavía no hay páginas/);
    assert.ok(f.$("[data-hw-panel-grupos] h2"));
    assert.deepEqual(f.posts(), []);
  }
});

test("editor y admin siguen el editable de hardware; el acceso a roles sigue el admin de sesión", async (t) => {
  for (const [editable, admin] of [[true, false], [true, true], [false, true], [false, false]]) {
    const f = await entorno(t, { editable, admin });
    assert.equal(f.visible("[data-hw-panel-nueva]"), editable);
    assert.equal(f.visible("[data-hw-panel] [data-hw-importar]"), editable);
    assert.equal(f.visible("[data-hw-panel-organizar]"), editable);
    assert.equal(f.visible("[data-hw-organizar]"), false, "en el tablero, un solo «Organizar páginas»");
    if (editable) {
      f.$("[data-hw-panel-organizar]").click();
      assert.deepEqual([f.visible("[data-hw-organizar]"), f.visible("[data-hw-panel-organizar]")], [true, false], "se termina junto a la lista");
      f.$("[data-hw-organizar]").click();
      assert.deepEqual([f.visible("[data-hw-organizar]"), f.visible("[data-hw-panel-organizar]")], [false, true]);
      assert.ok(f.$("[data-hw-indice]").contains(f.w.document.activeElement), "el foco no se pierde");
    }
    assert.equal(f.visible("[data-admin-enlace]"), admin);
    f.$("[data-hw-panel-nueva]").click();
    assert.equal(f.$("#hw-nueva").open, editable);
    if (editable) {
      f.$("#hw-nueva-nombre").value = "Plan de pruebas";
      f.$("[data-hw-nueva-form]").dispatchEvent(new f.w.Event("submit", { bubbles: true, cancelable: true }));
      await tick();
      assert.deepEqual(f.posts(), [{ proyecto: "uuv", disciplina: "electronica", accion: "crear", pagina: "plan-de-pruebas", titulo: "Plan de pruebas" }]);
      assert.match(f.$("[data-hw-nueva-error]").textContent, /Solo los editores/);
    } else {
      f.$("[data-hw-nueva-form]").dispatchEvent(new f.w.Event("submit", { bubbles: true, cancelable: true }));
      await tick();
      assert.deepEqual(f.posts(), []);
    }
  }
  const vacio = await entorno(t, { editable: true, paginas: [] });
  assert.equal(vacio.visible("[data-hw-panel-nueva]"), true);
  assert.equal(vacio.visible("[data-hw-panel-inicializar]"), true);
  assert.equal(vacio.visible("[data-hw-panel-organizar]"), false);
  assert.deepEqual(vacio.posts(), []);
});

test("enlace profundo intacto; volver abre tablero y el editor de creación pide permiso de la página", async (t) => {
  for (const paginaEditable of [true, false]) {
    const f = await entorno(t, { query: "?p=pcb&editar=1", editable: true, paginaEditable });
    assert.equal(f.visible("[data-hw-panel]"), false);
    assert.equal(f.visible("[data-hw-pagina]"), true);
    assert.equal(f.visible("[data-hw-editor]"), paginaEditable);
    assert.equal(f.visible("[data-hw-volver-panel]"), true);
    assert.equal(f.$("[data-hw-volver-panel]").getAttribute("href"), "/uuv/electronica/");
    assert.equal(f.$("[data-hw-volver-panel]").textContent.trim(), "Volver al tablero");
  }
});

// Ola 7: el tablero depende de tener Electrónica o Mecánica, no de llamarse uuv.
test("cualquier proyecto con Electrónica o Mecánica abre en el tablero, con sus propios enlaces", async (t) => {
  for (const disciplina of ["electronica", "mecanica"]) {
    const f = await entorno(t, { proyecto: "otro", disciplina });
    assert.equal(f.visible("[data-hw-panel]"), true, disciplina);
    assert.equal(f.visible("[data-hw-pagina]"), false);
    assert.equal(f.links()[0].getAttribute("href"), "/otro/" + disciplina + "/?p=pcb");
    assert.ok(f.peticiones.every((r) => !r.req.searchParams.has("pagina")));
  }
  const pagina = await entorno(t, { proyecto: "otro", query: "?p=pcb&editar=1", editable: true });
  assert.equal(pagina.visible("[data-hw-editor]"), true, "al crear una página se abre el editor");
  assert.equal(pagina.visible("[data-hw-volver-panel]"), true);
  const lector = await entorno(t, { proyecto: "otro", query: "?p=pcb&editar=1" });
  assert.equal(lector.visible("[data-hw-editor]"), false, "la dirección no da permiso");
});

test("un proyecto sin páginas ve un vacío claro; quien edita puede empezar y quien lee no ve botones", async (t) => {
  for (const editable of [true, false]) {
    const f = await entorno(t, { proyecto: "otro", disciplina: "mecanica", paginas: [], editable });
    assert.equal(f.visible("[data-hw-panel]"), true);
    assert.match(f.$("[data-hw-panel-aviso]").textContent, /Todavía no hay páginas/);
    assert.equal(f.visible("[data-hw-panel-aviso]"), true);
    assert.equal(f.links().length, 0);
    assert.equal(f.visible("[data-hw-panel-nueva]"), editable);
    assert.equal(f.visible("[data-hw-panel-inicializar]"), editable);
    assert.equal(f.visible("[data-hw-error]"), false);
  }
});

test("una página de hardware cuenta como leída solo cuando el documento se pinta", async (t) => {
  const leidas = (f) => JSON.parse(f.w.localStorage.getItem("cuenta:sesion:lectura:uuv:leidas") ?? "[]");
  assert.deepEqual(leidas(await entorno(t, { query: "?p=pcb" })), ["/uuv/electronica/?p=pcb"]);
  assert.deepEqual(leidas(await entorno(t, { query: "?p=pcb", paginaStatus: 401 })), [], "sesión caducada o sin copia");
  assert.deepEqual(leidas(await entorno(t, { query: "?p=no-existe" })), []);
  assert.deepEqual(leidas(await entorno(t)), [], "el tablero no es una página");

  // El script común no se adelanta: solo marca páginas de la wiki.
  const { outputFiles } = await build({ entryPoints: [ruta("src/scripts/marcar-leida.ts")], bundle: true, write: false, format: "iife" });
  for (const [url, esperado] of [["/uuv/electronica/?p=pcb", []], ["/uuv/quickstart/", ["/uuv/quickstart/"]]]) {
    const w = new JSDOM('<html data-cuenta-lectura="sesion">', { url: "https://docs.example" + url, runScripts: "outside-only" }).window;
    w.eval(outputFiles[0].text);
    assert.deepEqual(leidas({ w }), esperado, url);
    w.close();
  }
});

test("tablero: las placas y piezas salen con su estado, lo roto primero, y sin datos no hay sección", async (t) => {
  const piezas = [
    { slug: "pcb", pagina: "PCB actual", titulo: "Placa de potencia", tipo: "kicad", estado: "en uso", revision: "B2" },
    { slug: "otra", pagina: "Otra", titulo: "<img src=x onerror=alert(1)>", tipo: "modelo", estado: "rota", revision: "" },
    { slug: "otra", pagina: "Otra", titulo: "", tipo: "modelo", estado: "", revision: "C" },
  ];
  const f = await entorno(t, { piezas });
  assert.equal(f.visible("[data-hw-panel-piezas]"), true);
  assert.equal(f.$("[data-hw-panel-piezas-resumen]").textContent, "En uso: 1 · Rota: 1");
  assert.deepEqual([...f.d.querySelectorAll("[data-hw-panel-piezas-lista] li")].map((li) => [li.querySelector("a").textContent, li.querySelector("a").getAttribute("href"), li.querySelector("span").textContent]), [
    ["<img src=x onerror=alert(1)>", "/uuv/electronica/?p=otra", "Rota · Página «Otra»"],
    ["Placa de potencia", "/uuv/electronica/?p=pcb", "En uso · Revisión B2 · Página «PCB actual»"],
    ["Modelo 3D", "/uuv/electronica/?p=otra", "Revisión C · Página «Otra»"],
  ]);
  for (const opciones of [{ piezas: [] }, {}]) assert.equal((await entorno(t, opciones)).visible("[data-hw-panel-piezas]"), false);
});
