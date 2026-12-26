// Lote O4c, revisión 1:
// 1. /auth/signed-out solo trae el script de limpieza con Sec-Fetch-Site presente y same-origin o none. Sin la cabecera,
//    un sitio externo podría encadenar /auth/logout → /auth/signed-out y borrar borradores: se ofrece un enlace.
// 2. comprobarUsuario distingue «no se pudo leer el usuario guardado» de «no hay»: si leer lanza, no toca la base.
// 3. «Salir» sin red vuelve a recordar el login si todo se borró (la sesión sigue viva).
// 4. El editor avisa cuando otra pestaña borra la base de borradores (no la reabre: sería guardar datos tras salir).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { DEMO } from "./fixtures/acceso-demo.mjs";
import { BD, TODAS, borrador, cachesFalsas, almacenFalso, idbFalsa, escenario, clic, esperar } from "./fixtures/o4b-dobles.mjs";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const cargar = () => import("../src/lib/pwa.ts");

// ---------- 1. Sec-Fetch-Site ausente ----------

const SECRET = "o".repeat(40);
const ORIGIN = "https://docs.ejemplo.dev";
const CSP_PAGINA = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'";
const ENLACE_BORRAR = '<a href="/auth/signed-out">Borrar lo guardado en este dispositivo</a>';

function sesion(login) {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
  const mac = createHmac("sha256", SECRET).update(body).digest("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${mac}`)}`;
}

async function pedir(path, { cookie, headers = {} } = {}) {
  const worker = (await import("../worker/index.mjs")).crearWorker({ restringidos: DEMO });
  const env = {
    GITHUB_CLIENT_ID: "cid",
    GITHUB_CLIENT_SECRET: "csecret",
    SESSION_SECRET: SECRET,
    ALLOWED_ORG: "vanttec",
    ALLOWED_USERS: "",
    ASSETS: { fetch: async () => new Response("<h1>asset</h1>") },
  };
  const req = new Request(`${ORIGIN}${path}`, { headers: { ...headers, ...(cookie ? { cookie } : {}) } });
  return worker.fetch(req, env, { waitUntil() {}, passThroughOnException() {} });
}

test("o4c r1-1 · sin Sec-Fetch-Site y sin sesión: página sin script, CSP de siempre y enlace para borrar a mano", async () => {
  for (const path of ["/auth/signed-out", "/auth/signed-out/"]) {
    const res = await pedir(path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get("content-security-policy"), CSP_PAGINA, path);
    assert.equal(res.headers.get("clear-site-data"), null, path);
    assert.deepEqual(res.headers.getSetCookie(), [], path);
    const html = await res.text();
    assert.ok(!/<script\b/i.test(html), `${path}: sin script`);
    assert.ok(!/\son[a-z]+\s*=|<form\b/i.test(html), path);
    assert.ok(html.includes(ENLACE_BORRAR), `${path}: enlace a la misma ruta para borrar`);
    assert.match(html, /<a href="\/auth\/login">Entrar de nuevo<\/a>/, path);
  }
});

test("o4c r1-1 · el chain logout → signed-out sin la cabecera no limpia (lo que haría un sitio externo en esos navegadores)", async () => {
  const salir = await pedir("/auth/logout", { cookie: sesion("ana") });
  assert.equal(salir.status, 302);
  const res = await pedir(salir.headers.get("location"));
  assert.ok(!/<script\b/i.test(await res.text()));
});

test("o4c r1-1 · con sesión válida y sin la cabecera: la página de siempre, sin script ni enlace para borrar", async () => {
  const res = await pedir("/auth/signed-out", { cookie: sesion("ana") });
  const html = await res.text();
  assert.equal(res.headers.get("content-security-policy"), CSP_PAGINA);
  assert.ok(!/<script\b/i.test(html));
  assert.ok(!html.includes(ENLACE_BORRAR));
});

test("o4c r1-1 · desde otro sitio: sin script ni enlace; con same-origin o none: script y sin enlace", async () => {
  for (const sfs of ["cross-site", "same-site"]) {
    const html = await (await pedir("/auth/signed-out", { headers: { "sec-fetch-site": sfs } })).text();
    assert.ok(!/<script\b/i.test(html), sfs);
    assert.ok(!html.includes(ENLACE_BORRAR), sfs);
  }
  for (const sfs of ["same-origin", "none"]) {
    const html = await (await pedir("/auth/signed-out", { headers: { "sec-fetch-site": sfs } })).text();
    assert.equal((html.match(/<script\b/gi) ?? []).length, 1, sfs);
    assert.ok(!html.includes(ENLACE_BORRAR), sfs);
  }
});

// ---------- 2. comprobarUsuario con localStorage que no se puede leer ----------

function idbConPendientes() {
  const idb = idbFalsa();
  idb.sembrar(BD, [borrador("p1", "pendiente"), borrador("c1", "conflicto")]);
  return idb;
}

const almacenQueLanza = () => {
  const lanza = () => {
    throw new DOMException("bloqueado", "SecurityError");
  };
  return { getItem: lanza, setItem: lanza, removeItem: lanza };
};

test("o4c r1-2 · si leer el usuario guardado lanza, comprobarUsuario no toca la base (sí las cachés) y devuelve false", async () => {
  const { comprobarUsuario } = await cargar();
  const casos = [
    ["getItem lanza", almacenQueLanza()],
    ["la función del almacén lanza", () => { throw new DOMException("bloqueado", "SecurityError"); }],
  ];
  for (const [que, almacen] of casos) {
    // Varias cargas seguidas: nunca se borra la base.
    const idb = idbConPendientes();
    for (let i = 0; i < 3; i++) {
      const caches = cachesFalsas(TODAS);
      assert.equal(await comprobarUsuario("edi", { caches, almacen, idb }), false, que);
      assert.ok(!caches.vivas.has("vtdocs-paginas-4"), `${que}: las copias de páginas se borran (se pueden volver a bajar)`);
    }
    assert.deepEqual(idb.borradas, [], `${que}: la base no se toca`);
    assert.deepEqual(idb.ids(), ["c1", "p1"], que);
  }
});

test("o4c r1-2 · alCargarUsuario con localStorage bloqueado tampoco borra la base", async () => {
  const { alCargarUsuario } = await cargar();
  const idb = idbConPendientes();
  const doc = { getElementById: () => ({ textContent: "" }) };
  await alCargarUsuario({ login: "edi" }, { doc, caches: cachesFalsas(TODAS), almacen: almacenQueLanza(), idb });
  assert.deepEqual(idb.borradas, []);
});

test("o4c r1-2 · guarda: sin usuario guardado (getItem da null) sí se borra la base", async () => {
  const { comprobarUsuario } = await cargar();
  const idb = idbConPendientes();
  assert.equal(await comprobarUsuario("edi", { caches: cachesFalsas(TODAS), almacen: almacenFalso({}), idb }), true);
  assert.deepEqual(idb.borradas, [BD]);
});

// ---------- 3. «Salir» sin red ----------

test("o4c r1-3 · sin red y todo borrado: se vuelve a recordar el login; lo que se guarde después sobrevive a la siguiente carga", async () => {
  const { conectarSalir, comprobarUsuario, AVISO_SIN_RED } = await cargar();
  const s = escenario({ onLine: false });
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.aviso.textContent === AVISO_SIN_RED);
  assert.deepEqual(s.destinos, []);
  assert.equal(s.idb.bases.has(BD), false, "la base se borró");
  assert.equal(s.almacen.getItem("vtdocs-usuario"), "edi", "la sesión sigue viva: se recuerda el login");
  assert.equal(s.almacen.getItem("tema"), "light");
  // Después, aún sin poder salir, el usuario guarda un borrador; la siguiente carga con red es del mismo usuario.
  s.idb.sembrar(BD, [borrador("n1", "pendiente")]);
  assert.equal(await comprobarUsuario("edi", { caches: cachesFalsas(TODAS), almacen: s.almacen, idb: s.idb }), false);
  assert.deepEqual(s.idb.ids(), ["n1"], "no se borra");
});

test("o4c r1-3 · sin red y la base sin borrar: el login no se recuerda (la próxima carga la borra, como dice el aviso)", async () => {
  const { conectarSalir, AVISO_SIN_RED_INCOMPLETO } = await cargar();
  const s = escenario({ onLine: false, idbOpts: { borrarBd: "error" } });
  s.deps.maxMs = 100;
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.aviso.textContent === AVISO_SIN_RED_INCOMPLETO);
  assert.equal(s.almacen.getItem("vtdocs-usuario"), null);
});

test("o4c r1-3 · sin red y sin login guardado antes: no se inventa uno", async () => {
  const { conectarSalir, AVISO_SIN_RED } = await cargar();
  const s = escenario({ onLine: false });
  s.almacen.removeItem("vtdocs-usuario");
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.aviso.textContent === AVISO_SIN_RED);
  assert.equal(s.almacen.getItem("vtdocs-usuario"), null);
});

test("o4c r1-3 · con red: el login se olvida y navega, como antes", async () => {
  const { conectarSalir } = await cargar();
  const s = escenario();
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.destinos.length === 1);
  assert.equal(s.almacen.getItem("vtdocs-usuario"), null);
});

// ---------- 4. El editor avisa si borran la base ----------

test("o4c r1-4 · mensajeCierreAlmacen: texto para base borrada y para base cerrada", async () => {
  const ui = await import("../src/lib/borradores-ui.ts");
  assert.equal(
    ui.MENSAJE_ALMACEN_BORRADO,
    "Los borradores de este dispositivo se borraron desde otra pestaña o al cambiar de usuario. Recarga la página para seguir guardándolos.",
  );
  assert.ok(ui.MENSAJE_ALMACEN_BORRADO.split(/\s+/).length <= 30);
  assert.equal(ui.mensajeCierreAlmacen({ borrada: true }), ui.MENSAJE_ALMACEN_BORRADO);
  assert.equal(ui.mensajeCierreAlmacen({ borrada: false }), ui.MENSAJE_ALMACEN_CERRADO);
  for (const raro of [undefined, null, {}, { borrada: "si" }]) assert.equal(ui.mensajeCierreAlmacen(raro), ui.MENSAJE_ALMACEN_CERRADO, JSON.stringify(raro));
});

test("o4c r1-4 · el editor avisa siempre al cerrarse el almacén, con mensajeCierreAlmacen, y no lo reabre", () => {
  const src = leer("src/scripts/hardware-editor.ts");
  const i = src.indexOf("function alCerrarAlmacen");
  assert.ok(i > 0, "falta alCerrarAlmacen");
  const cuerpo = src.slice(i, src.indexOf("\n  }\n", i) + 4);
  assert.match(cuerpo, /avisar\(avisoBorradores,\s*mensajeCierreAlmacen\(/, "avisa en los dos casos");
  assert.doesNotMatch(cuerpo, /if\s*\(\s*!?\s*borrada\s*\)\s*avisar/, "sin condición sobre borrada");
  assert.doesNotMatch(cuerpo, /abrirAlmacen|prepararBorradores/, "no reabre: tras salir en otra pestaña no se guarda nada");
});
