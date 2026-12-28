// Lote f1a: lectura sin conexión de las páginas de hardware (?p=), «Usar la mía» que deja el editor sobre la versión
// recién publicada, aviso al volver la conexión con cambios sin subir y la decisión D4 (Salir no borra preferencias).
// A8. public/sw.js: sin red, /<p>/<d>/?p=<slug> sin copia exacta sirve la página de la disciplina (/<p>/<d>/) guardada
//     (descarga o visitada). La descarga guarda la página una vez sin ?p= y las lecturas de /api/hardware/ aparte.
// A9. src/lib/borradores-ui.ts (trasUsarMia) y src/scripts/hardware-editor.ts: tras publicar con «Usar la mía» desde la
//     oferta, si la página es la abierta y el editor no tiene cambios, el editor pasa a la versión nueva.
// F6. src/lib/borradores-ui.ts (avisoAlReconectar) y el editor: al volver la red con cambios sin subir, un aviso.
// A11. src/lib/pwa.ts, lib/salida-limpieza.mjs y lib/login-core.mjs: «Salir» no borra personal:* ni vt:kicad-fondo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { sinComentarios } from "./fixtures/sin-comentarios.mjs";

const ORIGEN = "https://docs.ejemplo.dev";
const VERSION = "0123456789abcdef";
const AHORA = Date.UTC(2026, 11, 14, 12, 0, 0);
const DIA = 864e5;
const abs = (u) => new URL(u, ORIGEN).href;
const leer = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const ui = () => import("../src/lib/borradores-ui.ts");

// ---------------------------------------------------------------------------------------------------------------------
// A8 · service worker
// ---------------------------------------------------------------------------------------------------------------------

const RUTA_SW = new URL("../public/sw.js", import.meta.url);
const DESCARGA_MS = AHORA - DIA;
const DESCARGA_SW = `vtdocs-descarga-${VERSION}-${DESCARGA_MS}`;

// Cache API en memoria con la semántica real de match: la clave es la URL completa (con la consulta).
function crearCachesSW() {
  const almacen = new Map();
  const urlDe = (r) => (typeof r === "string" ? new URL(r, ORIGEN).href : r.url);
  const abrir = (nombre) => {
    if (!almacen.has(nombre)) almacen.set(nombre, new Map());
    const mapa = almacen.get(nombre);
    return {
      async put(req, res) {
        mapa.set(urlDe(req), res);
      },
      async match(req, opciones) {
        const buscada = urlDe(req);
        if (opciones && opciones.ignoreSearch) {
          const sin = (u) => {
            const x = new URL(u);
            return x.origin + x.pathname;
          };
          for (const [k, v] of mapa) if (sin(k) === sin(buscada)) return v.clone();
          return undefined;
        }
        const r = mapa.get(buscada);
        return r ? r.clone() : undefined;
      },
      async delete(req) {
        return mapa.delete(urlDe(req));
      },
      async keys() {
        return [...mapa.keys()].map((url) => ({ url }));
      },
    };
  };
  return {
    almacen,
    api: {
      open: async (n) => abrir(n),
      has: async (n) => almacen.has(n),
      keys: async () => [...almacen.keys()],
      delete: async (n) => almacen.delete(n),
    },
  };
}

function cargarSW() {
  const caches = crearCachesSW();
  const manejadores = {};
  class DateFalso extends Date {
    static now() {
      return AHORA;
    }
  }
  const ctx = {
    console,
    URL,
    Date: DateFalso,
    Request,
    Response,
    Headers,
    setTimeout,
    clearTimeout,
    location: new URL(`${ORIGEN}/sw.js`),
    caches: caches.api,
    fetch: async () => {
      throw new TypeError("Failed to fetch");
    },
    addEventListener(tipo, fn) {
      manejadores[tipo] = fn;
    },
    skipWaiting() {},
    clients: { async claim() {}, async matchAll() { return []; } },
    registration: { scope: `${ORIGEN}/` },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(RUTA_SW, "utf8"), ctx, { filename: "sw.js" });
  return { leer: (n) => vm.runInContext(n, ctx), manejadores, caches };
}

async function pedirSinRed(sw, url, mode = "navigate") {
  let prometida = null;
  const pendientes = [];
  sw.manejadores.fetch({
    request: { url: abs(url), method: "GET", mode, headers: new Headers(), destination: mode === "navigate" ? "document" : "" },
    clientId: "",
    respondWith: (p) => void (prometida = Promise.resolve(p)),
    waitUntil: (p) => void pendientes.push(Promise.resolve(p).catch(() => {})),
  });
  if (!prometida) return { status: "red", texto: null };
  const res = await prometida;
  await Promise.all(pendientes);
  return { status: res.status, texto: res.type === "error" ? null : await res.text() };
}

const html = (texto) => new Response(texto, { status: 200, headers: { "content-type": "text/html; charset=utf-8", date: new Date(DESCARGA_MS).toUTCString() } });

// Marca de sesión hace `diasMarca` días; la descarga y lo visitado según se pidan.
async function sembrar(sw, { descarga = {}, visitadas = {}, diasMarca = 1 } = {}) {
  const s = await sw.caches.api.open("vtdocs-sesion");
  await s.put(abs("/__vtdocs/sesion"), new Response(JSON.stringify({ ms: AHORA - diasMarca * DIA }), { headers: { "content-type": "application/json" } }));
  if (Object.keys(descarga).length) {
    const c = await sw.caches.api.open(DESCARGA_SW);
    for (const [u, t] of Object.entries(descarga)) await c.put(abs(u), typeof t === "string" ? html(t) : t);
  }
  if (Object.keys(visitadas).length) {
    const c = await sw.caches.api.open(sw.leer("CACHE_PAGINAS"));
    for (const [u, t] of Object.entries(visitadas)) await c.put(abs(u), html(t));
  }
}

test("f1a · A8 · reproducción: la lista de descarga guarda la página de la disciplina una vez, sin ?p= (la consulta la resuelve el service worker)", async () => {
  const { generarLista } = await import("../tools/lista-descarga.mjs");
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "f1a-dist-"));
  try {
    mkdirSync(join(dir, "uuv", "electronica"), { recursive: true });
    writeFileSync(join(dir, "uuv", "electronica", "index.html"), '<section data-hw-proyecto="uuv" data-hw-disciplina="electronica"></section>');
    const l = generarLista(dir, { restringidos: [] });
    assert.ok(l.urls.includes("/uuv/electronica/"), "la página de la disciplina está en la lista");
    assert.equal(l.urls.filter((u) => u.includes("?")).length, 0, "ninguna URL con consulta (como en el build de referencia: 0 de 499)");
    assert.deepEqual(l.hardware, [{ proyecto: "uuv", disciplina: "electronica" }], "las páginas de hardware se guardan por /api/hardware/");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("f1a · A8 · sin red, /uuv/electronica/?p=pcb sin visitar sirve la página de la disciplina guardada en la descarga (no «Sin conexión»)", async () => {
  const sw = cargarSW();
  await sembrar(sw, { descarga: { "/uuv/electronica/": "shell-descarga" } });
  const r = await pedirSinRed(sw, "/uuv/electronica/?p=pcb");
  assert.equal(r.texto, "shell-descarga");
  assert.equal(r.status, 200);
});

test("f1a · A8 · sin red, /uuv/mecanica/?p=chasis-2 sirve la página de la disciplina visitada (sin descarga)", async () => {
  const sw = cargarSW();
  await sembrar(sw, { visitadas: { "/uuv/mecanica/": "shell-visitada" } });
  const r = await pedirSinRed(sw, "/uuv/mecanica/?p=chasis-2");
  assert.equal(r.texto, "shell-visitada");
});

test("f1a · A8 · la copia exacta de la URL con ?p= sigue teniendo prioridad sobre la página de la disciplina", async () => {
  const sw = cargarSW();
  await sembrar(sw, { descarga: { "/uuv/electronica/": "shell-descarga" }, visitadas: { "/uuv/electronica/?p=pcb": "exacta" } });
  assert.equal((await pedirSinRed(sw, "/uuv/electronica/?p=pcb")).texto, "exacta");
});

test("f1a · A8 · solo una consulta exacta ?p=<slug válido> cae en la página sin consulta; lo demás sigue sin copia", async () => {
  for (const url of [
    "/uuv/electronica/?p=PCB",
    "/uuv/electronica/?p=",
    "/uuv/electronica/?p=..%2Fadmin",
    "/uuv/electronica/?p=pcb&x=1",
    "/uuv/electronica/?x=1&p=pcb",
    "/uuv/electronica/?x=1",
    "/uuv/electronica/?p=pcb&p=otra",
    `/uuv/electronica/?p=${"a".repeat(61)}`,
  ]) {
    const sw = cargarSW();
    await sembrar(sw, { descarga: { "/uuv/electronica/": "shell-descarga" } });
    const r = await pedirSinRed(sw, url);
    assert.notEqual(r.texto, "shell-descarga", `${url} no debe servir la página sin consulta`);
    assert.equal(r.status, 503, `${url} sigue en «Sin conexión»`);
  }
});

test("f1a · A8 · la caducidad no cambia: con la descarga vencida, ?p= da «lo guardado venció», no la página", async () => {
  const sw = cargarSW();
  await sembrar(sw, { descarga: { "/uuv/electronica/": "shell-descarga" }, diasMarca: 31 });
  const r = await pedirSinRed(sw, "/uuv/electronica/?p=pcb");
  assert.notEqual(r.texto, "shell-descarga");
  assert.match(r.texto, /venci/);
});

test("u4b · sin red, la URL con ?rama=main sirve la página guardada", async () => {
  const sw = cargarSW();
  const pagina = "/uuv/packages/uuv_control/";
  await sembrar(sw, { visitadas: { [pagina]: "página visitada" } });
  assert.deepEqual(await pedirSinRed(sw, `${pagina}?rama=main`), { status: 200, texto: "página visitada" });
});

test("u4b · sin red, la copia exacta prevalece y el respaldo de rama conserva el resto de la consulta", async () => {
  const sw = cargarSW();
  const pagina = "/uuv/packages/uuv_control/";
  await sembrar(sw, {
    visitadas: {
      [pagina]: "sin consulta",
      [`${pagina}?filtro=a%20b&filtro=c&orden=%7e`]: "con filtros",
      [`${pagina}?rama=main`]: "exacta",
    },
  });
  assert.equal((await pedirSinRed(sw, `${pagina}?rama=main`)).texto, "exacta");
  assert.equal((await pedirSinRed(sw, `${pagina}?filtro=a%20b&rama=main&filtro=c&orden=%7e`)).texto, "con filtros");
  assert.equal((await pedirSinRed(sw, `${pagina}?rama=main&filtro=otro`)).status, 503);
  assert.equal((await pedirSinRed(sw, `${pagina}?rama=main&p=pcb`)).status, 503);
});

test("u4b · el respaldo de rama respeta la caducidad y las rutas privadas", async () => {
  const sw = cargarSW();
  await sembrar(sw, {
    visitadas: { "/uuv/packages/uuv_control/": "página vencida", "/admin/": "página privada" },
    diasMarca: 31,
  });
  assert.equal((await pedirSinRed(sw, "/admin/?rama=main")).status, "red");
  assert.match((await pedirSinRed(sw, "/uuv/packages/uuv_control/?rama=main")).texto, /venci/);
});

test("f1a · A8 · sin red, la lectura de la página de hardware (&pagina=) sale de la descarga (guarda)", async () => {
  const sw = cargarSW();
  const url = "/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=pcb";
  await sembrar(sw, { descarga: { [url]: new Response('{"pagina":{"slug":"pcb"}}', { status: 200, headers: { "content-type": "application/json" } }) } });
  const r = await pedirSinRed(sw, url, "cors");
  assert.equal(r.texto, '{"pagina":{"slug":"pcb"}}');
});

// ---------------------------------------------------------------------------------------------------------------------
// A9 · «Usar la mía»
// ---------------------------------------------------------------------------------------------------------------------

const NUEVA = { slug: "pcb", titulo: "PCB", md: "# PCB\nla mía publicada", version: 4 };
const enviado = (pagina = NUEVA) => ({ tipo: "enviado", version: 4, pagina });
const quieto = { terminar: "nada", cerrarDialogo: true, cerrarEditor: false };
const deSesion = { terminar: "borrar", cerrarDialogo: true, cerrarEditor: true };

test("f1a · A9 · trasUsarMia: publicado desde la oferta sobre la página abierta y sin cambios, el editor pasa a la versión nueva", async () => {
  const { trasUsarMia } = await ui();
  assert.equal(typeof trasUsarMia, "function", "borradores-ui exporta trasUsarMia");
  assert.equal(trasUsarMia({ efecto: quieto, resultado: enviado(), slugActual: "pcb", editando: true, hayCambios: false }), "rebasar");
});

test("f1a · A9 · trasUsarMia: sin el editor abierto se repinta la lectura; con cambios o en otra página no se toca nada", async () => {
  const { trasUsarMia } = await ui();
  assert.equal(trasUsarMia({ efecto: quieto, resultado: enviado(), slugActual: "pcb", editando: false, hayCambios: false }), "repintar");
  assert.equal(trasUsarMia({ efecto: quieto, resultado: enviado(), slugActual: "pcb", editando: true, hayCambios: true }), "nada", "con cambios: el próximo guardado compara");
  assert.equal(trasUsarMia({ efecto: quieto, resultado: enviado(), slugActual: "otra", editando: true, hayCambios: false }), "nada", "otra página");
  assert.equal(trasUsarMia({ efecto: deSesion, resultado: enviado(), slugActual: "pcb", editando: true, hayCambios: false }), "repintar", "conflicto de la sesión: se cierra el editor y se repinta, como antes");
});

test("f1a · A9 · trasUsarMia: sin publicar o con una página rara, «nada»; nunca lanza", async () => {
  const { trasUsarMia } = await ui();
  const base = { efecto: quieto, slugActual: "pcb", editando: true, hayCambios: false };
  for (const resultado of [{ tipo: "en-cola" }, { tipo: "conflicto" }, { tipo: "sesion" }, enviado(null), enviado({ ...NUEVA, md: 3 }), enviado({ ...NUEVA, version: 0 }), enviado({ ...NUEVA, version: 1.5 }), enviado({ ...NUEVA, slug: 7 })]) {
    assert.equal(trasUsarMia({ ...base, resultado }), "nada", JSON.stringify(resultado));
  }
  for (const raro of [undefined, null, 1, "x", [], { resultado: enviado() }]) assert.equal(trasUsarMia(raro), "nada");
});

test("f1a · A9 · el editor aplica trasUsarMia: al «rebasar» repinta la página, pone su texto y reinicia la sesión de borradores con la versión nueva", async () => {
  const { MENSAJE_BORRADOR_PUBLICADO_EDITOR } = await ui();
  assert.equal(typeof MENSAJE_BORRADOR_PUBLICADO_EDITOR, "string");
  assert.ok(MENSAJE_BORRADOR_PUBLICADO_EDITOR.length > 0);
  const src = sinComentarios(`${leer("../src/scripts/hardware-editor.ts")}\n${leer("../src/scripts/hardware-conflicto.ts")}`);
  const i = src.indexOf("escuchar(btnUsarMia");
  const j = src.indexOf("escuchar(btnUsarServidor", i);
  assert.ok(i >= 0 && j > i);
  const h = src.slice(i, j);
  assert.match(h, /\btrasUsarMia\(/, "«Usar la mía» decide con trasUsarMia");
  assert.match(h, /"rebasar"/, "tiene la rama «rebasar»");
  assert.match(h, /MENSAJE_BORRADOR_PUBLICADO_EDITOR/, "avisa de que el editor ya tiene la versión nueva");
  const k = src.indexOf("function rebasarEditor");
  assert.ok(k >= 0, "hay una función rebasarEditor");
  const r = src.slice(k, src.indexOf("\n  }", k));
  assert.match(r, /\bpintarPagina\(/, "repinta la página (pagina.version pasa a la nueva)");
  assert.match(r, /\bbaseMd\s*=/, "la base del editor es el texto publicado");
  assert.match(r, /borradores\.iniciar\(nueva\)/, "la sesión de borradores empieza sobre la versión nueva");
  assert.match(sinComentarios(leer("../src/scripts/hardware-borradores.ts")), /function iniciarBorrador\(p[^]{0,120}auto\.iniciar\(\{ pagina: p\.slug, version: p\.version, base: p\.md/);
  assert.match(h, /\brebasarEditor\(/, "la rama «rebasar» la usa");
});

test("f1a · A9 · trasUsarMia en «repintar» con el editor cerrado usa MENSAJE_BORRADOR_PUBLICADO_LECTURA", async () => {
  const { MENSAJE_BORRADOR_PUBLICADO_LECTURA } = await ui();
  assert.equal(MENSAJE_BORRADOR_PUBLICADO_LECTURA, "Se publicó tu versión.");
  const src = sinComentarios(leer("../src/scripts/hardware-conflicto.ts"));
  const i = src.indexOf("escuchar(btnUsarMia");
  const j = src.indexOf("escuchar(btnUsarServidor", i);
  assert.ok(i >= 0 && j > i);
  const h = src.slice(i, j);
  const repintar = /accion === "repintar"[\s\S]{0,300}?\n      \} else \{/.exec(h);
  assert.ok(repintar, "tiene la rama «repintar»");
  assert.match(repintar[0], /\bMENSAJE_BORRADOR_PUBLICADO_LECTURA\b/);
  assert.doesNotMatch(repintar[0], /\bMENSAJE_BORRADOR_PUBLICADO\b/);
});

// ---------------------------------------------------------------------------------------------------------------------
// F6 · aviso al reconectar
// ---------------------------------------------------------------------------------------------------------------------

test("f1a · F6 · avisoAlReconectar: con el editor abierto y cambios sin guardar, o algo de la sesión en cola, avisa", async () => {
  const { avisoAlReconectar, MENSAJE_RECONECTADO } = await ui();
  assert.equal(MENSAJE_RECONECTADO, "Ya hay conexión: guarda para subir tus cambios.");
  assert.equal(avisoAlReconectar({ editando: true, hayCambios: true, congelados: [] }), MENSAJE_RECONECTADO);
  assert.equal(avisoAlReconectar({ editando: true, hayCambios: false, congelados: [{ id: "a", estado: "pendiente" }] }), MENSAJE_RECONECTADO);
});

test("f1a · F6 · avisoAlReconectar: sin editor, sin cambios ni pendientes, o solo con conflictos, no avisa; nunca lanza", async () => {
  const { avisoAlReconectar } = await ui();
  assert.equal(avisoAlReconectar({ editando: false, hayCambios: true, congelados: [{ id: "a", estado: "pendiente" }] }), "", "sin editor la cola sube sola");
  assert.equal(avisoAlReconectar({ editando: true, hayCambios: false, congelados: [] }), "");
  assert.equal(avisoAlReconectar({ editando: true, hayCambios: false, congelados: [{ id: "a", estado: "conflicto" }] }), "", "un conflicto se resuelve comparando, no guardando");
  for (const raro of [undefined, null, 1, "x", [], { editando: "sí", hayCambios: true }, { editando: true, hayCambios: false, congelados: "x" }]) assert.equal(avisoAlReconectar(raro), "");
});

test("f1a · F6 · el editor escucha «online» y pinta el aviso con avisoAlReconectar (solo texto)", () => {
  const src = sinComentarios(leer("../src/scripts/hardware-editor.ts"));
  const m = /escuchar\(window,\s*"online",[\s\S]{0,400}?\bavisoAlReconectar\([\s\S]{0,200}?\bavisar\(/.exec(src);
  assert.ok(m, "escuchar(window, \"online\", …) llama a avisoAlReconectar y pinta con avisar(");
  assert.doesNotMatch(m[0], /innerHTML/);
});

test("f1a · F6 · al perder la red («offline»), si el aviso es MENSAJE_RECONECTADO se borra", () => {
  const src = sinComentarios(leer("../src/scripts/hardware-borradores.ts"));
  const offline = /escuchar\(globalThis,\s*"offline",[\s\S]{0,300}?\n  \}\);/.exec(src);
  assert.ok(offline, "hay oyente globalThis «offline»");
  const helper = /const limpiarAvisoReconexion\s*=\s*\(\)\s*=>\s*\{[\s\S]{0,200}?\n  \};/.exec(src);
  assert.ok(helper, "hay limpiarAvisoReconexion");
  assert.match(helper[0], /avisoBorradores\.textContent\s*===\s*MENSAJE_RECONECTADO/);
  assert.match(helper[0], /avisar\(""\)/);
  assert.match(offline[0], /\blimpiarAvisoReconexion\(\)/);
});

// ---------------------------------------------------------------------------------------------------------------------
// A11 · D4: «Salir» no borra preferencias
// ---------------------------------------------------------------------------------------------------------------------

function localStorageFalso(inicial) {
  const m = new Map(Object.entries(inicial));
  return {
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
}

const PREFERENCIAS = { "personal:uuv:favoritos": '["/uuv/quickstart/"]', "personal:recientes": "[]", "vt:kicad-fondo": "claro" };

test("f1a · A11 · D4: limpiarAlSalir borra el login recordado y deja personal:* y vt:kicad-fondo", async () => {
  const { limpiarAlSalir } = await import("../src/lib/pwa.ts");
  const almacen = localStorageFalso({ ...PREFERENCIAS, "vtdocs-usuario": "edi" });
  await limpiarAlSalir({ caches: { keys: async () => [], delete: async () => true }, almacen, nav: {}, idb: null, maxMs: 50 });
  assert.equal(almacen.getItem("vtdocs-usuario"), null);
  for (const [k, v] of Object.entries(PREFERENCIAS)) assert.equal(almacen.getItem(k), v, k);
});

test("f1a · A11 · D4: la limpieza de /auth/signed-out deja personal:* y vt:kicad-fondo, y Clear-Site-Data no borra el almacenamiento", async () => {
  const { SCRIPT_LIMPIEZA } = await import("../lib/salida-limpieza.mjs");
  const almacen = localStorageFalso({ ...PREFERENCIAS, "vtdocs-usuario": "edi" });
  const ventana = { localStorage: almacen, navigator: {}, caches: undefined, indexedDB: undefined };
  const ctx = { window: ventana, document: { querySelector: () => null }, setTimeout, clearTimeout, Promise, Array };
  vm.createContext(ctx);
  vm.runInContext(SCRIPT_LIMPIEZA, ctx);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(almacen.getItem("vtdocs-usuario"), null);
  for (const [k, v] of Object.entries(PREFERENCIAS)) assert.equal(almacen.getItem(k), v, k);
  const login = leer("../lib/login-core.mjs");
  const matches = [...login.matchAll(/"Clear-Site-Data":\s*'([^']*)'/g)];
  assert.ok(matches.length > 0, "hay al menos una cabecera Clear-Site-Data");
  for (const m of matches) assert.doesNotMatch(m[1], /storage|\*/, "Clear-Site-Data no incluye storage ni *");
});

test("f1a · A8 · tras actualizar la descarga, ?p= usa la página de la disciplina nueva y no la visitada antes, que pide archivos ya borrados", async () => {
  const sw = cargarSW();
  const antes = new Response("exacta vieja", { status: 200, headers: { "content-type": "text/html; charset=utf-8", date: new Date(DESCARGA_MS - DIA).toUTCString() } });
  await sembrar(sw, { descarga: { "/uuv/electronica/": "shell-nueva" } });
  await (await sw.caches.api.open(sw.leer("CACHE_PAGINAS"))).put(abs("/uuv/electronica/?p=pcb"), antes);
  assert.equal((await pedirSinRed(sw, "/uuv/electronica/?p=pcb")).texto, "shell-nueva");
});
