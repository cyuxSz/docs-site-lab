// Lote bajas-web · hallazgos BAJA pendientes de admin-enlace y publicar-editores.
// Cubre: el foco del enlace «Administración» (src/lib/enlace-admin.ts, jsdom con la .topnav real de Base.astro),
// 503 en /api/admin/proyectos/publicar si D1 falla al comprobar puedePublicar (la ruta de editores sigue fallando
// cerrado) y quitar `condRoles`, que no se usa.
// Worker real con D1 de prueba (node:sqlite + migrations/*.sql); GitHub siempre simulado.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { JSDOM } from "jsdom";
import { T0, alta, crearEnv, darRol, pedir } from "./fixtures/r8-borrado.mjs";

const leer = (rel) => {
  const url = new URL(`../${rel}`, import.meta.url);
  assert.ok(existsSync(url), `falta ${rel}`);
  return readFileSync(url, "utf8").replace(/\r\n/g, "\n");
};
const SIN_PERMISO = "Solo los editores del proyecto pueden publicarlo";
const TOKEN_GH = "ghp_SECRETO_DISPATCH_BW";

const realFetch = globalThis.fetch;
let llamadas;
beforeEach(() => {
  mock.timers.enable({ apis: ["Date"], now: T0 });
  llamadas = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/actions/workflows/deploy-cloudflare.yml/dispatches")) {
      llamadas.push({ url, init });
      return new Response(null, { status: 204 });
    }
    throw new Error(`fetch inesperado: ${url}`);
  };
});
afterEach(() => {
  mock.timers.reset();
  globalThis.fetch = realFetch;
});

// ---------- 1. Foco del enlace «Administración» (jsdom con la .topnav real) ----------

const MOD = await import("../src/lib/enlace-admin.ts");
const PWA = await import("../src/lib/pwa.ts");

const NAV = () => {
  const b = leer("src/layouts/Base.astro");
  const i = b.indexOf('<nav class="topnav"');
  assert.ok(i >= 0, "falta <nav class=topnav>");
  return b.slice(i, b.indexOf("</nav>", i) + "</nav>".length);
};
function montar(ruta = "/uuv/") {
  // En jsdom `[popover]` lleva `display: none` del navegador (y no existe showPopover); lo mostramos para simular el panel abierto al probar el foco.
  const dom = new JSDOM(`<!doctype html><html><body><style>.topnav{display:flex}</style><header class="topbar">${NAV()}</header></body></html>`, { url: `https://docs.ejemplo${ruta}` });
  const doc = dom.window.document;
  return {
    win: dom.window,
    doc,
    enlace: () => doc.querySelector("[data-admin-enlace]"),
    tema: () => doc.querySelector(".topnav #tema"),
    // U1a: «Buscar» pasó al riel; dentro de la .topnav (panel de Ajustes) el otro control enfocable es «Cerrar sesión».
    buscar: () => doc.querySelector(".topnav a[data-salir]"),
  };
}
const resp = (status, cuerpo) => ({ ok: status >= 200 && status < 300, status, json: async () => cuerpo });
const ADMIN = () => resp(200, { login: "jefe", admin: true });
const esperar = () => new Promise((r) => setTimeout(r, 0));
function evento(win, tipo, props) {
  const e = new win.Event(tipo);
  for (const [k, v] of Object.entries(props)) Object.defineProperty(e, k, { value: v });
  return e;
}
// pedir controlado: cada llamada queda en `cola` hasta que el test la resuelve.
function pedidor() {
  const cola = [];
  const pedir = () =>
    new Promise((resolver) => {
      cola.push(resolver);
    });
  return { cola, pedir };
}
async function conectarComoAdmin(m) {
  const { cola, pedir } = pedidor();
  const primera = MOD.conectarEnlaceAdmin(m.doc, m.win, { pedir });
  cola[0](ADMIN());
  await primera;
  assert.equal(m.enlace().hidden, false, "admin: el enlace se ve");
  m.enlace().focus();
  assert.ok(m.doc.activeElement === m.enlace(), "el foco está en el enlace");
  return cola;
}

test("1 · la .topnav real tiene #tema y el enlace se puede enfocar (precondición de los tests de foco)", () => {
  const m = montar();
  assert.ok(m.tema(), "Base.astro tiene .topnav #tema");
  assert.ok(m.enlace(), "Base.astro tiene [data-admin-enlace]");
});

test("1 · al ocultar el enlace con el foco puesto (cambio de usuario en otra pestaña), el foco pasa a #tema", async () => {
  const m = montar();
  const cola = await conectarComoAdmin(m);
  m.win.dispatchEvent(evento(m.win, "storage", { key: PWA.CLAVE_USUARIO }));
  assert.equal(m.enlace().hidden, true, "se oculta al momento");
  assert.ok(m.doc.activeElement === m.tema(), "el foco no se pierde en <body>: pasa al botón de tema");
  cola[1](resp(401, { login: null }));
  await esperar();
  assert.equal(m.enlace().hidden, true);
  assert.ok(m.doc.activeElement === m.tema(), "sin sesión, el foco se queda en #tema");
});

test("1 · si la nueva respuesta sigue siendo de admin (storage), el enlace recupera el foco que tenía", async () => {
  const m = montar();
  const cola = await conectarComoAdmin(m);
  m.win.dispatchEvent(evento(m.win, "storage", { key: null }));
  assert.ok(m.doc.activeElement === m.tema());
  cola[1](ADMIN());
  await esperar();
  assert.equal(m.enlace().hidden, false, "vuelve a verse");
  assert.ok(m.doc.activeElement === m.enlace(), "el foco vuelve al enlace");
});

test("1 · pageshow persistido con respuesta de admin: el enlace recupera el foco", async () => {
  const m = montar();
  const cola = await conectarComoAdmin(m);
  m.win.dispatchEvent(evento(m.win, "pageshow", { persisted: true }));
  assert.equal(m.enlace().hidden, true);
  assert.ok(m.doc.activeElement === m.tema());
  cola[1](ADMIN());
  await esperar();
  assert.ok(m.doc.activeElement === m.enlace());
});

test("1 · no roba el foco: si la persona lo movió a otro sitio mientras esperaba, o el enlace no lo tenía, se queda donde está", async () => {
  // La persona mueve el foco (p. ej. a «Buscar») antes de que llegue la respuesta.
  const m = montar();
  const cola = await conectarComoAdmin(m);
  m.win.dispatchEvent(evento(m.win, "storage", { key: PWA.CLAVE_USUARIO }));
  m.buscar().focus();
  cola[1](ADMIN());
  await esperar();
  assert.equal(m.enlace().hidden, false);
  assert.ok(m.doc.activeElement === m.buscar(), "no se le quita el foco a «Buscar»");

  // El enlace no tenía el foco al ocultarse (estaba en #tema por el propio usuario): no se lo lleva.
  const m2 = montar();
  const { cola: cola2, pedir } = pedidor();
  const primera = MOD.conectarEnlaceAdmin(m2.doc, m2.win, { pedir });
  cola2[0](ADMIN());
  await primera;
  m2.tema().focus();
  m2.win.dispatchEvent(evento(m2.win, "storage", { key: PWA.CLAVE_USUARIO }));
  cola2[1](ADMIN());
  await esperar();
  assert.ok(m2.doc.activeElement === m2.tema(), "el foco ya estaba en #tema por decisión propia");

  // Primera carga: nunca se enfoca solo.
  const m3 = montar();
  await MOD.conectarEnlaceAdmin(m3.doc, m3.win, { pedir: async () => ADMIN() });
  assert.notEqual(m3.doc.activeElement, m3.enlace(), "al cargar la página el enlace no toma el foco");
});

test("1 · una respuesta vieja de admin no devuelve el foco: solo cuenta la última", async () => {
  const m = montar();
  const cola = await conectarComoAdmin(m);
  m.win.dispatchEvent(evento(m.win, "storage", { key: PWA.CLAVE_USUARIO })); // cola[1]
  m.win.dispatchEvent(evento(m.win, "storage", { key: PWA.CLAVE_USUARIO })); // cola[2]
  cola[2](resp(200, { login: "beto", admin: false }));
  await esperar();
  cola[1](ADMIN());
  await esperar();
  assert.equal(m.enlace().hidden, true);
  assert.ok(m.doc.activeElement === m.tema());
});

// ---------- 2. /api/admin/proyectos/publicar: D1 caído al comprobar puedePublicar → 503 ----------

const RE_ES_EDITOR = /\(rol = 'editor' AND proyecto = \? AND disciplina = ''\)\) LIMIT 1$/;
const RE_EDITORES_DOCS = /^SELECT editores_docs FROM proyectos_registro WHERE id = \? AND estado = 'activo'$/;
const caida = () => {
  const fallar = async () => {
    throw new Error("D1_ERROR: caído");
  };
  return { bind: () => ({ first: fallar, all: fallar, run: fallar }) };
};
const vacia = () => ({ bind: () => ({ first: async () => null, all: async () => ({ results: [] }) }) });
// Sustituye solo las consultas de puedePublicar; exigirAdmin y la puerta de /api/admin* siguen yendo a D1 real.
function envolver(env, { esEditor, editoresDocs }) {
  const real = env.DB;
  const envuelta = Object.create(real);
  envuelta.prepare = (q) => {
    if (RE_ES_EDITOR.test(q) && esEditor) return esEditor();
    if (RE_EDITORES_DOCS.test(q) && editoresDocs) return editoresDocs();
    return real.prepare(q);
  };
  env.DB = envuelta;
  return () => (env.DB = real);
}
async function envAdminD1() {
  const env = crearEnv({ ADMIN_USERS: "jefe", DEPLOY_DISPATCH_TOKEN: TOKEN_GH });
  await alta(env);
  darRol(env, "dina", { rol: "admin" });
  return env;
}
const publicarAdmin = (env, login = "dina") => pedir(env, "/api/admin/proyectos/publicar", { login, method: "POST", body: { proyecto: "p-uno" } });

test("2 · ruta de admin: si D1 falla al comprobar el rol de editor en puedePublicar, 503 (no 403) y sin despacho", async () => {
  const env = await envAdminD1();
  envolver(env, { esEditor: caida });
  const r = await publicarAdmin(env);
  assert.equal(r.status, 503, "un fallo de D1 no se disfraza de «sin permiso»");
  const cuerpo = await r.json();
  assert.equal(typeof cuerpo.error, "string");
  assert.notEqual(cuerpo.error, SIN_PERMISO);
  assert.doesNotMatch(cuerpo.error, /D1_ERROR|caído/, "no filtra el error interno");
  assert.equal(llamadas.length, 0, "sin despacho");
});

test("2 · ruta de admin: si D1 falla al leer editores_docs del registro, 503 y sin despacho", async () => {
  const env = await envAdminD1();
  envolver(env, { esEditor: vacia, editoresDocs: caida });
  const r = await publicarAdmin(env);
  assert.equal(r.status, 503);
  assert.notEqual((await r.json()).error, SIN_PERMISO);
  assert.equal(llamadas.length, 0);
});

test("2 · ruta de admin: un false real de puedePublicar sigue dando 403 «Solo los editores…»", async () => {
  const env = await envAdminD1();
  envolver(env, { esEditor: vacia, editoresDocs: vacia });
  const r = await publicarAdmin(env);
  assert.equal(r.status, 403);
  assert.deepEqual(await r.json(), { error: SIN_PERMISO });
  assert.equal(llamadas.length, 0);
});

test("2 · ruta de admin sin fallos: un admin por D1 publica (200 y un despacho)", async () => {
  const env = await envAdminD1();
  const r = await publicarAdmin(env);
  assert.equal(r.status, 200);
  assert.equal(llamadas.length, 1);
});

test("2 · ruta de editores: con D1 caído en puedePublicar sigue fallando cerrado (403 en POST, puedePublicar: false en GET)", async () => {
  for (const fallo of [{ esEditor: caida, editoresDocs: caida }, { esEditor: vacia, editoresDocs: caida }]) {
    const env = await envAdminD1();
    envolver(env, fallo);
    const post = await pedir(env, "/api/proyectos/publicar", { login: "ana", method: "POST", body: { proyecto: "p-uno" } });
    assert.equal(post.status, 403);
    assert.deepEqual(await post.json(), { error: SIN_PERMISO });
    const get = await pedir(env, "/api/proyectos/publicar?proyecto=p-uno", { login: "ana" });
    assert.equal(get.status, 200);
    assert.deepEqual(await get.json(), { puedePublicar: false });
    assert.equal(llamadas.length, 0);
  }
});

test("2 · puedePublicar exportado sigue fallando cerrado: con D1 caído devuelve false, no lanza", async () => {
  const { puedePublicar } = await import("../lib/proyectos-core.mjs");
  const db = { prepare: () => caida() };
  assert.equal(await puedePublicar("ana", "p-uno", { env: {}, db, proyectos: [] }), false);
});

// ---------- 4. condRoles sin usar ----------

test("4 · lib/proyectos-core.mjs no deja código muerto: condRoles no existe", () => {
  assert.equal(/\bcondRoles\b/.test(leer("lib/proyectos-core.mjs")), false, "condRoles se declara pero no se usa: quitarlo");
});
