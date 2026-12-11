// Lote bajas-pwa: hallazgos de severidad baja pendientes de la PWA (lotes O1–O4c).
// 1. theme-color sigue al tema guardado antes del primer pintado (src/scripts/tema-inline.js, CSP por hash del archivo).
// 2. El chip «Sin conexión» a 375 px no sale por debajo de la cabecera.
// 3. Botón desactivado (.btn:disabled y .btn[aria-disabled="true"]): una sola regla general con tokens.
// 4. /leer-sin-conexion/: el repintado final (versión del sitio) no borra el aviso de borrado fallido.
// 5. public/sw.js navegar: si atenderVencidas falla, la copia se sirve igual (y sin copia, «Sin conexión»).
// 6. Salir con red y la base de borradores sin borrar: no navega a la primera; avisa y la persona decide.
// 7. /auth/signed-out respeta el tema claro del sistema y el párrafo de limpieza vacío no deja hueco.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import { escenario, clic, esperar, pausa } from "./fixtures/o4b-dobles.mjs";
import { DEMO } from "./fixtures/acceso-demo.mjs";

const raiz = new URL("../", import.meta.url);
const leer = (rel) => readFileSync(new URL(rel, raiz), "utf8").replace(/\r\n/g, "\n");
const turno = () => new Promise((r) => setTimeout(r, 0));

// Contenido de todos los @media con esa condición exacta (sin anidar), concatenado; "" si no hay ninguno.
function bloqueMedia(css, condicion) {
  const partes = [];
  let i = css.indexOf(`@media ${condicion} {`);
  while (i >= 0) {
    const abre = css.indexOf("{", i);
    let prof = 0;
    let j = abre;
    for (; j < css.length; j++) {
      if (css[j] === "{") prof++;
      else if (css[j] === "}" && --prof === 0) break;
    }
    partes.push(css.slice(abre + 1, j));
    i = css.indexOf(`@media ${condicion} {`, j);
  }
  return partes.join(" ");
}

// Reglas planas { sel, cuerpo } de un trozo de CSS sin @media (los @media se quitan antes con sinMedias).
const reglas = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), cuerpo: m[2] }));
const selectores = (r) => r.sel.split(",").map((s) => s.trim());
function sinMedias(css) {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const k = css.indexOf("@media", i);
    if (k < 0) return out + css.slice(i);
    out += css.slice(i, k);
    let prof = 0;
    let j = css.indexOf("{", k);
    for (; j < css.length; j++) {
      if (css[j] === "{") prof++;
      else if (css[j] === "}" && --prof === 0) break;
    }
    i = j + 1;
  }
  return out;
}

// ---------- 1. theme-color antes del primer pintado ----------

function ejecutarTemaInline(guardado) {
  const dom = new JSDOM('<!doctype html><html><head><meta name="theme-color" content="#020830"></head><body></body></html>');
  const doc = dom.window.document;
  const localStorage = { getItem: (k) => (k === "tema" ? guardado : null) };
  vm.runInNewContext(leer("src/scripts/tema-inline.js"), { localStorage, document: doc });
  return doc;
}

test("bajas-pwa 1 · tema-inline.js pone el theme-color del tema claro guardado antes de pintar; sin preferencia o en oscuro deja el oscuro", async () => {
  const { COLOR_TEMA } = await import("../src/lib/pwa.ts");
  const meta = (doc) => doc.querySelector('meta[name="theme-color"]').getAttribute("content").toLowerCase();
  const claro = ejecutarTemaInline("light");
  assert.equal(claro.documentElement.dataset.theme, "light");
  assert.equal(meta(claro), COLOR_TEMA.claro.toLowerCase(), "con tema claro guardado la barra ya es clara antes del script diferido");
  for (const g of [null, "dark", "otro"]) assert.equal(meta(ejecutarTemaInline(g)), COLOR_TEMA.oscuro.toLowerCase(), String(g));
});

test("bajas-pwa 1 · tema-inline.js sigue sin lanzar y aplica el tema aunque document no tenga querySelector o localStorage lance", () => {
  const codigo = leer("src/scripts/tema-inline.js");
  const dataset = {};
  assert.doesNotThrow(() => vm.runInNewContext(codigo, { localStorage: { getItem: (k) => (k === "tema" ? "light" : null) }, document: { documentElement: { dataset, setAttribute() {} } } }));
  assert.equal(dataset.theme, "light", "un fallo al buscar el meta no impide aplicar el tema");
  assert.doesNotThrow(() =>
    vm.runInNewContext(codigo, {
      localStorage: {
        getItem() {
          throw new Error("SecurityError");
        },
      },
      document: new JSDOM('<meta name="theme-color" content="#020830">').window.document,
    }),
  );
});

test("bajas-pwa 1 · sigue habiendo un solo script en línea y la CSP toma su hash del archivo (sin hashes a mano)", () => {
  const base = leer("src/layouts/Base.astro");
  assert.equal((base.match(/is:inline/g) ?? []).length, 1);
  const cfg = leer("astro.config.mjs");
  assert.match(cfg, /createHash\("sha256"\)\.update\(readFileSync\(new URL\("\.\/src\/scripts\/tema-inline\.js"/);
  assert.ok(!/sha256-[A-Za-z0-9+/]{43}=/.test(cfg), "sin hash literal en astro.config.mjs");
});

// ---------- 2. chip «Sin conexión» a 375 px ----------

test("bajas-pwa 2 · a ≤760 px el chip «Sin conexión» no se pinta debajo de la cabecera (sin top: 100%) y la cabecera le reserva sitio", () => {
  const css = leer("src/styles/global.css");
  const movil = bloqueMedia(css, "(max-width: 760px)");
  assert.ok(movil, "falta @media (max-width: 760px)");
  const chip = reglas(movil).filter((r) => selectores(r).includes(".badge-sin-conexion"));
  assert.ok(chip.length > 0, "el chip tiene su regla en móvil");
  for (const r of chip) assert.doesNotMatch(r.cuerpo, /top:\s*100%/, "el chip no cuelga por debajo de la cabecera tapando el contenido");
  const reserva = reglas(movil).filter(
    (r) => selectores(r).some((s) => /\.topbar\b/.test(s)) && (selectores(r).some((s) => /:has\(\s*\.badge-sin-conexion:not\(:empty\)\s*\)/.test(s)) || /flex-wrap:\s*wrap/.test(r.cuerpo)),
  );
  assert.ok(reserva.length > 0, "la cabecera crece para el chip (:has(.badge-sin-conexion:not(:empty)) o flex-wrap) en vez de taparlo");
});

// ---------- 3. botón desactivado general ----------

test("bajas-pwa 3 · .btn:disabled y .btn[aria-disabled=\"true\"]: una regla general (fuera de @media) con opacidad .6 y cursor normal", () => {
  const css = sinMedias(leer("src/styles/global.css"));
  const rs = reglas(css);
  const general = rs.find((r) => selectores(r).includes(".btn:disabled") && selectores(r).includes('.btn[aria-disabled="true"]'));
  assert.ok(general, 'falta la regla general «.btn:disabled, .btn[aria-disabled="true"]»');
  assert.match(general.cuerpo, /opacity:\s*\.6/);
  assert.match(general.cuerpo, /cursor:\s*default/);
  const hover = (sel) => rs.find((r) => selectores(r).includes(sel));
  for (const sel of ['.btn:disabled:hover', '.btn[aria-disabled="true"]:hover']) {
    assert.match(hover(sel)?.cuerpo ?? "", /border-color:\s*var\(--line\)/, `${sel}: el borde no cambia al pasar el ratón`);
  }
  for (const sel of ['.btn-primary:disabled:hover', '.btn-primary[aria-disabled="true"]:hover']) {
    assert.match(hover(sel)?.cuerpo ?? "", /border-color:\s*var\(--brand\)/, `${sel}: el primario conserva su borde`);
  }
});

test("bajas-pwa 3 · sin duplicados por sección del estilo del botón desactivado", () => {
  const css = leer("src/styles/global.css");
  for (const viejo of [
    ".lsc-acciones .btn:disabled",
    ".lsc-acciones .btn-primary:disabled",
    ".rutas-acciones .btn:disabled",
    '.auditoria-publicar .btn[aria-disabled="true"]',
  ]) {
    assert.ok(!css.includes(viejo), `sobra «${viejo}»: lo cubre la regla general`);
  }
});

// ---------- 4. /leer-sin-conexion/: el aviso de borrado fallido sobrevive al repintado final ----------

const NO_BORRO = "No se pudo borrar la descarga. Vuelve a intentarlo.";
const FIXTURE_LSC = `<main id="contenido" tabindex="-1"><section data-lsc>
  <h2>Descarga en este dispositivo</h2>
  <p><span class="badge" data-lsc-insignia></span></p>
  <p data-lsc-mensaje></p>
  <p data-lsc-version hidden></p>
  <div data-lsc-progreso role="progressbar" tabindex="-1" hidden><span class="lsc-barra"></span></div>
  <p data-lsc-avance hidden></p>
  <dl data-lsc-detalles hidden></dl>
  <button type="button" class="btn btn-primary" data-lsc-descargar hidden>Descargar</button>
  <button type="button" class="btn" data-lsc-borrar hidden>Borrar la descarga</button>
  <a class="btn" data-lsc-entrar href="/auth/login" hidden>Entrar de nuevo</a>
  <p class="sr-only" role="status" data-lsc-estado></p>
</section></main>`;
const META = { version: "0123456789abcdef", fecha: "2026-12-07T12:00:00.000Z", bytes: 1048576, guardadas: 10, paginas: 5, persistente: true };

function montarLsc({ borrado }) {
  const dom = new JSDOM(`<!doctype html><html lang="es"><body>${FIXTURE_LSC}</body></html>`);
  const doc = dom.window.document;
  const $ = (s) => doc.querySelector(`[data-lsc-${s}]`);
  let resolverVersion;
  const version = new Promise((r) => (resolverVersion = r));
  const estado = { meta: META, intentos: 0 };
  const acciones = {
    leerDescarga: async () => estado.meta,
    leerMarca: async () => Date.now(),
    consultarVersion: () => version,
    borrarDescarga: async () => {
      estado.intentos++;
      if (borrado(estado.intentos)) estado.meta = null;
    },
    descargar: async () => ({ estado: "fallo" }),
  };
  return { dom, doc, $, resolverVersion, estado, deps: { caches: {}, zona: "UTC", confirmar: () => true, acciones } };
}

test("bajas-pwa 4 · si «Borrar la descarga» falla antes de que llegue la versión del sitio, el repintado final no borra el aviso", async () => {
  const { conectarLeerSinConexion } = await import("../src/lib/leer-sin-conexion.ts");
  const m = montarLsc({ borrado: () => false });
  const hecho = conectarLeerSinConexion(m.doc, m.deps);
  await turno();
  await turno();
  assert.equal(m.$("insignia").textContent, "Lista", "primer pintado con la descarga");
  m.$("borrar").focus();
  m.$("borrar").click();
  await turno();
  await turno();
  assert.equal(m.$("mensaje").textContent, NO_BORRO, "el aviso se ve tras el fallo");
  m.resolverVersion("fedcba9876543210");
  await hecho;
  assert.equal(m.$("mensaje").textContent, NO_BORRO, "la versión del sitio llegó después y el aviso sigue a la vista");
  assert.equal(m.$("version").hidden, false, "el aviso de versión nueva se pinta igual");
  assert.equal(m.doc.activeElement, m.$("borrar"), "el foco sigue en «Borrar la descarga»");
  m.dom.window.close();
});

test("bajas-pwa 4 · el aviso de borrado fallido se va cuando el siguiente borrado sale bien", async () => {
  const { conectarLeerSinConexion } = await import("../src/lib/leer-sin-conexion.ts");
  const m = montarLsc({ borrado: (n) => n >= 2 });
  const hecho = conectarLeerSinConexion(m.doc, m.deps);
  await turno();
  await turno();
  m.$("borrar").click();
  await turno();
  await turno();
  assert.equal(m.$("mensaje").textContent, NO_BORRO);
  m.$("borrar").click();
  await turno();
  await turno();
  m.resolverVersion(null);
  await hecho;
  assert.equal(m.$("insignia").textContent, "Sin descargar");
  assert.notEqual(m.$("mensaje").textContent, NO_BORRO, "sin descarga ya no se dice que no se pudo borrar");
  m.dom.window.close();
});

// ---------- 5. public/sw.js navegar: atenderVencidas no impide servir ----------

const ORIGEN = "https://docs.ejemplo.dev";
const DIA = 864e5;
const AHORA = Date.UTC(2026, 11, 8, 12, 0, 0);
const DESCARGA = "vtdocs-descarga-0123456789abcdef-1796700000000";

function crearCaches() {
  const almacen = new Map();
  const urlDe = (r) => (typeof r === "string" ? new URL(r, ORIGEN).href : r.url);
  const abrir = (nombre) => {
    if (!almacen.has(nombre)) almacen.set(nombre, new Map());
    const mapa = almacen.get(nombre);
    return {
      async put(req, res) {
        mapa.set(urlDe(req), res);
      },
      async match(req) {
        const r = mapa.get(urlDe(req));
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
  const control = { fallarKeysDesde: Infinity, llamadasKeys: 0 };
  const api = {
    async open(nombre) {
      return abrir(nombre);
    },
    async has(nombre) {
      return almacen.has(nombre);
    },
    async keys() {
      if (++control.llamadasKeys >= control.fallarKeysDesde) throw new DOMException("fallo", "UnknownError");
      return [...almacen.keys()];
    },
    async delete(nombre) {
      return almacen.delete(nombre);
    },
    async match() {
      return undefined;
    },
  };
  return { api, control };
}

function cargarSW() {
  assert.ok(existsSync(new URL("public/sw.js", raiz)));
  const codigo = readFileSync(new URL("public/sw.js", raiz), "utf8");
  const manejadores = {};
  const caches = crearCaches();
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
  vm.runInContext(codigo, ctx, { filename: "sw.js" });
  return { leer: (n) => vm.runInContext(n, ctx), manejadores, caches };
}

const nav = (url) => ({ url: new URL(url, ORIGEN).href, method: "GET", mode: "navigate", headers: new Headers(), destination: "document" });

async function sembrar(sw, { marca, paginas = [], descarga = [] }) {
  const s = await sw.caches.api.open(sw.leer("CACHE_SESION"));
  await s.put(sw.leer("CLAVE_SESION"), new Response(JSON.stringify({ ms: marca }), { headers: { "content-type": "application/json" } }));
  const p = await sw.caches.api.open(sw.leer("CACHE_PAGINAS"));
  for (const r of paginas) await p.put(nav(r), new Response(`pagina ${r}`));
  const d = await sw.caches.api.open(DESCARGA);
  for (const r of descarga) await d.put(nav(r), new Response(`descarga ${r}`));
  const base = await sw.caches.api.open(sw.leer("CACHE_BASE"));
  await base.put(nav("/sin-conexion/"), new Response("<h1>Sin conexión</h1>"));
}

// Como el navegador: un respondWith rechazado es un error de red (Response.error()).
async function disparar(sw, req, { waitUntilLanza = false } = {}) {
  let prometida = null;
  const evento = {
    request: req,
    clientId: "",
    respondWith(p) {
      prometida = Promise.resolve(p);
    },
    waitUntil(p) {
      Promise.resolve(p).catch(() => {});
      if (waitUntilLanza) throw new DOMException("evento ya resuelto", "InvalidStateError");
    },
  };
  sw.manejadores.fetch(evento);
  return prometida ? prometida.catch(() => Response.error()) : null;
}

test("bajas-pwa 5 · navegar sin red: si borrar lo vencido falla (waitUntil o caches.keys lanzan), la copia vigente de la descarga se sirve igual", async () => {
  for (const fallo of ["waitUntil", "keys"]) {
    const sw = cargarSW();
    await sembrar(sw, { marca: AHORA - 8 * DIA, paginas: ["/uuv/"], descarga: ["/uuv/software/"] });
    // La 1.ª llamada a keys busca la copia en las descargas; la 2.ª es la de atenderVencidas.
    if (fallo === "keys") sw.caches.control.fallarKeysDesde = sw.caches.control.llamadasKeys + 2;
    const res = await disparar(sw, nav("/uuv/software/"), { waitUntilLanza: fallo === "waitUntil" });
    assert.notEqual(res.type, "error", `${fallo}: no es un error de red`);
    assert.equal(await res.text(), "descarga /uuv/software/", `${fallo}: se sirve la copia`);
  }
});

test("bajas-pwa 5 · navegar sin red y sin copia: si atenderVencidas falla, responde «Sin conexión» (nunca un error de red)", async () => {
  for (const fallo of ["waitUntil", "keys"]) {
    const sw = cargarSW();
    await sembrar(sw, { marca: AHORA - 8 * DIA, paginas: ["/uuv/"], descarga: [] });
    if (fallo === "keys") sw.caches.control.fallarKeysDesde = sw.caches.control.llamadasKeys + 2;
    const res = await disparar(sw, nav("/otra/"), { waitUntilLanza: fallo === "waitUntil" });
    assert.notEqual(res.type, "error", `${fallo}: no es un error de red`);
    const texto = await res.text();
    assert.match(texto, /Sin conexión/, fallo);
    assert.doesNotMatch(texto, /pagina \/uuv\//, `${fallo}: nunca la copia vencida`);
  }
});

// ---------- 6. Salir con red y la base de borradores sin borrar ----------

test("bajas-pwa 6 · con red y la base sin borrar: no navega a la primera, avisa, suelta el enlace y deja el login sin recordar", async () => {
  const { conectarSalir, AVISO_SALIR_INCOMPLETO } = await import("../src/lib/pwa.ts");
  assert.equal(
    AVISO_SALIR_INCOMPLETO,
    "No se pudo borrar todo lo guardado en este dispositivo. Pulsa Salir otra vez para salir de todos modos; se volverá a intentar al entrar.",
  );
  assert.ok(AVISO_SALIR_INCOMPLETO.split(/\s+/).length <= 30);
  const s = escenario({ idbOpts: { borrarBd: "error" } });
  s.deps.maxMs = 100;
  conectarSalir(s.d.doc, s.deps);
  s.d.enlace.focus();
  clic(s.d);
  await esperar(() => s.d.aviso.textContent === AVISO_SALIR_INCOMPLETO || s.destinos.length > 0);
  await pausa();
  assert.deepEqual(s.destinos, [], "no navega como si nada");
  assert.equal(s.d.aviso.textContent, AVISO_SALIR_INCOMPLETO);
  assert.notEqual(s.d.enlace.getAttribute("aria-disabled"), "true", "el enlace vuelve a funcionar");
  assert.equal(s.d.doc.activeElement, s.d.enlace, "el foco vuelve a «Salir»");
  assert.equal(s.almacen.getItem("vtdocs-usuario"), null, "el login no se recuerda: la próxima carga reintenta el borrado");
});

test("bajas-pwa 6 · tras el aviso, pulsar Salir otra vez reintenta y sale aunque la base siga sin borrarse", async () => {
  const { conectarSalir, AVISO_SALIR_INCOMPLETO } = await import("../src/lib/pwa.ts");
  const s = escenario({ idbOpts: { borrarBd: "error" } });
  s.deps.maxMs = 100;
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.aviso.textContent === AVISO_SALIR_INCOMPLETO || s.destinos.length > 0);
  assert.deepEqual(s.destinos, []);
  const intentosAntes = s.idb.borradas.length;
  assert.ok(intentosAntes >= 1);
  clic(s.d);
  await esperar(() => s.destinos.length === 1);
  assert.deepEqual(s.destinos, ["https://docs.ejemplo.dev/auth/logout"]);
  assert.ok(s.idb.borradas.length > intentosAntes, "el segundo clic vuelve a intentar el borrado antes de salir");
});

test("bajas-pwa 6 · con red y todo borrado sale a la primera, como siempre (sin el aviso nuevo)", async () => {
  const { conectarSalir, AVISO_SALIR_INCOMPLETO } = await import("../src/lib/pwa.ts");
  const s = escenario();
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.destinos.length === 1);
  assert.notEqual(s.d.aviso.textContent, AVISO_SALIR_INCOMPLETO);
});

// ---------- 7. /auth/signed-out en tema claro ----------

const SECRET = "o".repeat(40);
async function pedirWorker(path, headers = {}) {
  const worker = (await import("../worker/index.mjs")).crearWorker({ restringidos: DEMO });
  const ASSETS = { fetch: async () => new Response("<h1>asset</h1>", { headers: { "content-type": "text/html" } }) };
  const env = { GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "csecret", SESSION_SECRET: SECRET, ALLOWED_ORG: "vanttec", ALLOWED_USERS: "", ASSETS };
  return worker.fetch(new Request(`${ORIGEN}${path}`, { headers }), env, { waitUntil() {}, passThroughOnException() {} });
}
const estilo = (html) => html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";

test("bajas-pwa 7 · /auth/signed-out (las tres variantes) sigue el tema claro del sistema con los colores del tema claro del portal", async () => {
  for (const [clave, headers] of [
    ["con limpieza", { "sec-fetch-site": "same-origin" }],
    ["sin cabecera", {}],
    ["desde otro sitio", { "sec-fetch-site": "cross-site" }],
  ]) {
    const css = estilo(await (await pedirWorker("/auth/signed-out", headers)).text());
    assert.match(css, /color-scheme:\s*light dark/, `${clave}: color-scheme light dark`);
    const claro = bloqueMedia(css.replace(/\(prefers-color-scheme:\s*light\)/, "(prefers-color-scheme: light)"), "(prefers-color-scheme: light)");
    assert.ok(claro, `${clave}: falta @media (prefers-color-scheme: light)`);
    assert.match(claro, /#f6f8fa/i, `${clave}: fondo del tema claro (--bg)`);
    assert.match(claro, /#0f1b2a/i, `${clave}: texto del tema claro (--text)`);
    assert.match(claro, /\ba\s*\{[^}]*color:\s*#0b7a8a/i, `${clave}: enlaces con el acento del tema claro`);
  }
});

test("bajas-pwa 7 · /auth/signed-out: el párrafo de limpieza vacío no deja hueco (p[data-limpieza]:empty{margin:0})", async () => {
  const css = estilo(await (await pedirWorker("/auth/signed-out", { "sec-fetch-site": "same-origin" })).text());
  assert.match(css, /p\[data-limpieza\]:empty\s*\{\s*margin:\s*0;?\s*\}/);
});

test("bajas-pwa 7 · la confirmación de /auth/logout desde otro sitio no cambia (el tema claro es solo de /auth/signed-out)", async () => {
  const html = await (await pedirWorker("/auth/logout", { "sec-fetch-site": "cross-site" })).text();
  assert.match(html, /¿Cerrar la sesión\?/);
  assert.doesNotMatch(estilo(html), /prefers-color-scheme/);
});

// ================= Revisión 2 =================
import { BD, borrador, idbFalsa } from "./fixtures/o4b-dobles.mjs";

// ---------- r2-1. Segundo clic en Salir: se vuelve a contar y se pregunta si hay más que lo confirmado ----------

test("bajas-pwa r2-1 · 0 borradores al primer clic, luego aparecen cambios sin enviar: el segundo clic pregunta (y Cancelar no sale)", async () => {
  const { conectarSalir, AVISO_SALIR_INCOMPLETO, textoAvisoSalir } = await import("../src/lib/pwa.ts");
  const s = escenario({ idbOpts: { borrarBd: "error" } });
  s.deps.maxMs = 100;
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.aviso.textContent === AVISO_SALIR_INCOMPLETO || s.destinos.length > 0);
  assert.equal(s.d.aperturas(), 0, "primer clic sin cambios: no pregunta");
  // Otra pestaña (la que bloquea la base) guarda un cambio sin enviar.
  s.idb.sembrar(BD, [borrador("p1", "pendiente")]);
  clic(s.d);
  await esperar(() => s.d.dlg.open || s.destinos.length > 0);
  assert.deepEqual(s.destinos, [], "no sale sin preguntar");
  assert.equal(s.d.aperturas(), 1, "pregunta antes de borrar los cambios nuevos");
  assert.equal(s.d.texto.textContent, textoAvisoSalir(1));
  s.d.no.click();
  await pausa();
  assert.deepEqual(s.destinos, [], "Cancelar no sale");
});

test("bajas-pwa r2-1 · si ya se confirmó y el número no subió, el segundo clic no repite la pregunta y sale", async () => {
  const { conectarSalir, AVISO_SALIR_INCOMPLETO } = await import("../src/lib/pwa.ts");
  const s = escenario({ registros: [borrador("p1", "pendiente")], idbOpts: { borrarBd: "error" } });
  s.deps.maxMs = 100;
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.dlg.open);
  s.d.ok.click();
  await esperar(() => s.d.aviso.textContent === AVISO_SALIR_INCOMPLETO || s.destinos.length > 0);
  assert.deepEqual(s.destinos, []);
  clic(s.d);
  await esperar(() => s.destinos.length === 1 || s.d.dlg.open);
  assert.equal(s.d.aperturas(), 1, "misma cantidad ya confirmada: no se vuelve a preguntar");
  assert.deepEqual(s.destinos, ["https://docs.ejemplo.dev/auth/logout"]);
});

test("bajas-pwa r2-1 · si el número subió respecto a lo confirmado, el segundo clic vuelve a preguntar con el número nuevo", async () => {
  const { conectarSalir, AVISO_SALIR_INCOMPLETO, textoAvisoSalir } = await import("../src/lib/pwa.ts");
  const s = escenario({ registros: [borrador("p1", "pendiente")], idbOpts: { borrarBd: "error" } });
  s.deps.maxMs = 100;
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.dlg.open);
  s.d.ok.click();
  await esperar(() => s.d.aviso.textContent === AVISO_SALIR_INCOMPLETO || s.destinos.length > 0);
  s.idb.sembrar(BD, [borrador("p1", "pendiente"), borrador("p2", "conflicto")]);
  clic(s.d);
  await esperar(() => s.d.dlg.open || s.destinos.length > 0);
  assert.deepEqual(s.destinos, []);
  assert.equal(s.d.aperturas(), 2);
  assert.equal(s.d.texto.textContent, textoAvisoSalir(2));
});

test("bajas-pwa r2-1 · si en el segundo clic no se pueden contar (null), pregunta con el texto genérico", async () => {
  const { conectarSalir, AVISO_SALIR_INCOMPLETO, textoAvisoSalir } = await import("../src/lib/pwa.ts");
  const s = escenario({ idbOpts: { borrarBd: "error" } });
  let actual = s.idb;
  conectarSalir(s.d.doc, { ...s.deps, idb: () => actual, maxMs: 100 });
  clic(s.d);
  await esperar(() => s.d.aviso.textContent === AVISO_SALIR_INCOMPLETO || s.destinos.length > 0);
  assert.equal(s.d.aperturas(), 0);
  actual = idbFalsa({ abrir: "error", borrarBd: "error" });
  clic(s.d);
  await esperar(() => s.d.dlg.open || s.destinos.length > 0);
  assert.deepEqual(s.destinos, [], "sin poder contar no sale sin preguntar");
  assert.equal(s.d.texto.textContent, textoAvisoSalir(null));
});

// ---------- r2-2 y r2-3. Cabecera a ≤760 px sin disolver la nav; aviso de Salir como el chip ----------

test("bajas-pwa r2-2 · a ≤760 px la nav no se disuelve (sin display: contents) y la cabecera no parte línea (el crumb encoge)", () => {
  const css = leer("src/styles/global.css");
  const movil = reglas(bloqueMedia(css, "(max-width: 760px)"));
  for (const r of movil.filter((r) => selectores(r).some((s) => /(^|\s)\.topnav$/.test(s)))) {
    assert.doesNotMatch(r.cuerpo, /display:\s*contents/, "la nav «Principal» sigue siendo su propio elemento (landmark)");
  }
  for (const r of movil.filter((r) => selectores(r).includes(".topbar"))) {
    assert.doesNotMatch(r.cuerpo, /flex-wrap:\s*wrap/, "la cabecera no pasa a dos líneas");
  }
  const crumb = reglas(sinMedias(css)).find((r) => selectores(r).includes(".crumb"));
  assert.match(crumb?.cuerpo ?? "", /text-overflow:\s*ellipsis/);
  assert.match(crumb?.cuerpo ?? "", /min-width:\s*0/);
});

test("bajas-pwa r2-2 · a ≤760 px el aviso de Salir va como el chip: absolute, sin flex-basis 100% y con reserva solo cuando tiene texto", () => {
  const movil = reglas(bloqueMedia(leer("src/styles/global.css"), "(max-width: 760px)"));
  const aviso = movil.filter((r) => selectores(r).some((s) => /\.salir-aviso$/.test(s)));
  assert.ok(aviso.length > 0, "el aviso tiene su regla en móvil");
  assert.ok(aviso.some((r) => /position:\s*absolute/.test(r.cuerpo)), "sale del flujo");
  for (const r of aviso) assert.doesNotMatch(r.cuerpo, /flex-basis:\s*100%/, "no fuerza una segunda línea");
  const reserva = movil.filter((r) => selectores(r).some((s) => /:has\(\s*\.salir-aviso:not\(:empty\)\s*\)/.test(s) && /\.topbar\b/.test(s)));
  assert.ok(reserva.length > 0, "la cabecera reserva sitio con :has(.salir-aviso:not(:empty))");
  assert.ok(reserva.some((r) => /padding-bottom/.test(r.cuerpo)));
});

test("bajas-pwa r2-3 · la región role=status del aviso de Salir nunca se oculta con display: none (ni vacía)", () => {
  const css = leer("src/styles/global.css").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/\.salir-aviso/.test(m[1])) assert.doesNotMatch(m[2], /display:\s*none/, `${m[1].trim()}: sale del árbol de accesibilidad`);
  }
  const base = leer("src/layouts/Base.astro");
  assert.match(base, /<span class="salir-aviso" role="status" data-salir-aviso><\/span>/, "la región sigue en el HTML");
});

// ---------- r2-4. El mensaje de estado normal nunca llega a [data-lsc-mensaje] tras un borrado fallido ----------

test("bajas-pwa r2-4 · tras un borrado fallido, [data-lsc-mensaje] solo recibe el aviso (ni un instante el mensaje de «Lista»)", async () => {
  const { conectarLeerSinConexion, vistaPara } = await import("../src/lib/leer-sin-conexion.ts");
  const m = montarLsc({ borrado: () => false });
  const hecho = conectarLeerSinConexion(m.doc, m.deps);
  await turno();
  await turno();
  const el = m.$("mensaje");
  const escritos = [];
  const desc = Object.getOwnPropertyDescriptor(m.dom.window.Node.prototype, "textContent");
  Object.defineProperty(el, "textContent", {
    configurable: true,
    get() {
      return desc.get.call(this);
    },
    set(v) {
      escritos.push(v);
      desc.set.call(this, v);
    },
  });
  m.$("borrar").click();
  await turno();
  await turno();
  m.resolverVersion("fedcba9876543210");
  await hecho;
  const lista = vistaPara({ estado: "lista", meta: META }).mensaje;
  assert.ok(escritos.length > 0);
  assert.ok(!escritos.includes(lista), "el mensaje de «Lista» no se escribe ni de paso");
  assert.ok(escritos.every((t) => t === NO_BORRO), JSON.stringify(escritos));
  m.dom.window.close();
});
