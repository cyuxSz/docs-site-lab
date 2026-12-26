// Lote admin-enlace (2b del editor global) · enlace «Administración» en la cabecera y bajas pendientes.
// Cubre: GET /auth/me con `admin` solo con la cookie (con Bearer vts_ la respuesta no cambia), el enlace oculto en el
// marcado de Base.astro que muestra src/lib/enlace-admin.ts (jsdom), que se oculta al cerrar sesión o cambiar de
// usuario (storage, pageshow), que el service worker no guarda /auth/*, y las bajas: github-actions[bot] en
// PORTAL_SERVICE_LOGIN, el nombre «Editor global (todo el portal)», la ayuda de «Editores globales», puedePublicar con
// `proyectos` como función y la ruta de admin que sigue llamando a puedePublicar.
// Worker real con D1 de prueba (node:sqlite + migrations/*.sql); GitHub siempre simulado.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import { T0, alta, crearEnv, darRol, pedir, sql, PROYECTOS_BASE } from "./fixtures/r8-borrado.mjs";
import { insertarToken } from "./fixtures/subida.mjs";

const leer = (rel) => {
  const url = new URL(`../${rel}`, import.meta.url);
  assert.ok(existsSync(url), `falta ${rel}`);
  return readFileSync(url, "utf8").replace(/\r\n/g, "\n");
};
const SIN_HTML = /\.(inner|outer)HTML\b|insertAdjacentHTML|document\.write|\beval\(|new Function/;
const SIN_PERMISO = "Solo los editores del proyecto pueden publicarlo";
const TOKEN_GH = "ghp_SECRETO_DISPATCH_AE";
const NOMBRE_GLOBAL = "Editor global (todo el portal)";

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

const me = (env, opciones) => pedir(env, "/auth/me", opciones);
const consultasAdmin = (env) => env.DB.stats.sql.filter((q) => /rol = 'admin'/.test(q)).length;

// ---------- 1. GET /auth/me: `admin` solo con cookie ----------

test("1 · /auth/me con cookie devuelve admin: true para ADMIN_USERS y para el rol admin de D1 (sin distinguir mayúsculas)", async () => {
  const env = crearEnv();
  darRol(env, "dina", { rol: "admin" });
  for (const [login, esperado] of [["jefe", "jefe"], ["JEFE", "JEFE"], ["dina", "dina"]]) {
    const r = await me(env, { login });
    assert.equal(r.status, 200, login);
    assert.match(r.headers.get("cache-control") ?? "", /no-store/, `${login}: sin caché`);
    assert.deepEqual(await r.json(), { login: esperado, admin: true }, login);
  }
});

test("1 · /auth/me con cookie devuelve admin: false a editores (de proyecto, de disciplina y globales) y a quien no tiene rol", async () => {
  const env = crearEnv();
  await alta(env);
  darRol(env, "gina", { rol: "editor", proyecto: "", disciplina: "" });
  darRol(env, "elena", { proyecto: "p-uno", disciplina: "electronica" });
  for (const login of ["ana", "gina", "elena", "nadie", "cyuxSz"]) {
    const r = await me(env, { login });
    assert.equal(r.status, 200, login);
    assert.deepEqual(await r.json(), { login, admin: false }, login);
  }
});

test("1 · /auth/me falla cerrado: con D1 caído responde 503 sin decir de quién es; si solo fallan los roles o no hay D1, 200 con admin: false", async () => {
  const caido = crearEnv({ ADMIN_USERS: "" });
  caido.DB = { prepare() { throw new Error("D1 caído"); } };
  const r = await me(caido, { login: "dina" });
  assert.equal(r.status, 503, "no se sabe si un administrador cerró esta sesión");
  assert.deepEqual(await r.json(), { error: "No se pudo comprobar la sesión" });
  const sinRoles = crearEnv({ ADMIN_USERS: "" });
  const { DB } = sinRoles;
  sinRoles.DB = { prepare(sql) { if (/\broles\b/.test(sql)) throw new Error("D1 caído"); return DB.prepare(sql); } };
  const r1 = await me(sinRoles, { login: "dina" });
  assert.equal(r1.status, 200);
  assert.deepEqual(await r1.json(), { login: "dina", admin: false });
  const sinDb = crearEnv({ ADMIN_USERS: "" });
  delete sinDb.DB;
  const r2 = await me(sinDb, { login: "dina" });
  assert.equal(r2.status, 200);
  assert.deepEqual(await r2.json(), { login: "dina", admin: false });
});

test("1 · /auth/me sin sesión sigue igual: 401 { login: null }, sin campo admin", async () => {
  const env = crearEnv();
  const r = await me(env, {});
  assert.equal(r.status, 401);
  assert.deepEqual(await r.json(), { login: null });
});

test("1 · /auth/me con Bearer vts_ no cambia: { login } sin admin, aunque el dueño sea admin, y sin consultar roles", async () => {
  const env = crearEnv();
  darRol(env, "dina", { rol: "admin" });
  for (const login of ["dina", "jefe"]) {
    const { token } = insertarToken(env, { login });
    const antes = consultasAdmin(env);
    const r = await me(env, { bearer: token });
    assert.equal(r.status, 200, login);
    assert.deepEqual(await r.json(), { login }, `${login}: la respuesta del token no gana campos`);
    assert.equal(consultasAdmin(env), antes, `${login}: con Bearer no se consulta si es admin`);
  }
  // Cookie y token a la vez: 400, como siempre.
  const { token } = insertarToken(env, { login: "dina" });
  assert.equal((await me(env, { login: "dina", bearer: token })).status, 400);
});

test("1 · /admin* y /api/admin* siguen exigiendo admin: el campo de /auth/me no abre nada (guarda)", async () => {
  const env = crearEnv();
  await alta(env);
  assert.equal((await pedir(env, "/admin/", { login: "ana" })).status, 403);
  assert.equal((await pedir(env, "/api/admin/roles", { login: "ana" })).status, 403);
  const { token } = insertarToken(env, { login: "jefe" });
  assert.equal((await pedir(env, "/admin/", { bearer: token })).status, 403, "ni con el token de un admin");
  assert.equal((await pedir(env, "/admin/", { login: "jefe" })).status, 200);
});

// ---------- 2. El service worker no guarda /auth/* ni /admin* (guarda) ----------

function cargarSW() {
  const codigo = leer("public/sw.js");
  const ctx = {
    console, URL, Request, Response, Headers, setTimeout, clearTimeout,
    location: new URL("https://docs.ejemplo/sw.js"),
    caches: { open: async () => ({}), keys: async () => [], match: async () => undefined, delete: async () => true },
    fetch: async () => { throw new Error("sin red en el test"); },
    addEventListener() {},
    skipWaiting() {},
    clients: { async claim() {}, async matchAll() { return []; } },
    registration: { scope: "https://docs.ejemplo/" },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(codigo, ctx, { filename: "sw.js" });
  return (nombre) => vm.runInContext(nombre, ctx);
}

test("2 · sw.js: /auth/me (también con barra, consulta o codificado) y /admin/ van siempre a la red, nunca a la caché", () => {
  const estrategiaPara = cargarSW()("estrategiaPara");
  const ORIGEN = "https://docs.ejemplo";
  const pet = (url, mode = "cors") => ({ url: new URL(url, ORIGEN).href, method: "GET", mode, headers: new Headers(), destination: "" });
  for (const [url, mode] of [["/auth/me"], ["/auth/me/"], ["/auth/me?x=1"], ["/%61uth/me"], ["/admin/", "navigate"], ["/admin/proyectos/", "navigate"]]) {
    assert.equal(estrategiaPara(pet(url, mode), ORIGEN), "red", url);
  }
});

// ---------- 3. Marcado del enlace en Base.astro ----------

const BASE = () => leer("src/layouts/Base.astro");
const NAV = () => {
  const b = BASE();
  const i = b.indexOf('<nav class="topnav"');
  assert.ok(i >= 0, "falta <nav class=topnav>");
  return b.slice(i, b.indexOf("</nav>", i) + "</nav>".length);
};
const etiquetaEnlace = (html) => html.match(/<a\b[^>]*\bdata-admin-enlace\b[^>]*>/g) ?? [];

test("3 · Base.astro: un solo enlace «Administración» a /admin/ en la cabecera, oculto en el marcado y antes de «Salir»", () => {
  const nav = NAV();
  const enlaces = etiquetaEnlace(BASE());
  assert.equal(enlaces.length, 1, "un único a[data-admin-enlace] en el layout");
  assert.equal(etiquetaEnlace(nav).length, 1, "va dentro de <nav class=topnav>");
  const a = enlaces[0];
  assert.match(a, /\bhref="\/admin\/"/);
  assert.match(a, /\shidden(\s|>|=)/, "oculto en el marcado: sin JS o sin ser admin no se ve");
  assert.doesNotMatch(a, /aria-hidden|tabindex="-1"/, "cuando se muestra se puede enfocar y leer");
  const bloque = nav.slice(nav.indexOf(a), nav.indexOf("</a>", nav.indexOf(a)));
  assert.match(bloque, /Administración/, "el texto «Administración» está en el enlace (nombre accesible)");
  assert.ok(nav.indexOf(a) < nav.indexOf("data-salir>"), "va antes de «Salir»");
});

test("3 · Base.astro: el enlace lo conecta src/lib/enlace-admin.ts y /auth/me se pide una sola vez por carga", () => {
  const b = BASE();
  assert.match(b, /import\s*\{[^}]*\bconectarEnlaceAdmin\b[^}]*\}\s*from\s*["']\.\.\/lib\/enlace-admin(\.ts)?["']/);
  assert.match(b, /conectarEnlaceAdmin\(\s*document\s*,\s*window\b/);
  assert.match(b, /alCargarUsuario\s*\(/, "alCargarUsuario sigue recibiendo la respuesta de /auth/me");
  assert.doesNotMatch(b, /fetch\(\s*["']\/auth\/me/, "el layout ya no pide /auth/me por su cuenta (una sola petición)");
  assert.doesNotMatch(leer("src/lib/enlace-admin.ts"), SIN_HTML, "sin HTML crudo");
});

test("3 · CSS: en pantallas estrechas el texto del enlace no se quita del árbol de accesibilidad (sin display: none)", () => {
  const css = leer("src/styles/global.css");
  assert.match(css, /\.topnav-admin\b/, "el enlace tiene su clase .topnav-admin");
  const reglas = [...css.matchAll(/([^{}]*\.topnav-admin[^{}]*)\{([^}]*)\}/g)];
  for (const [, sel, cuerpo] of reglas) {
    if (/display:\s*none/.test(cuerpo)) assert.doesNotMatch(sel, /topnav-admin(-texto)?\s*(,|$)/m, `${sel.trim()}: el texto no puede ser display:none`);
  }
  const nav = NAV();
  const a = etiquetaEnlace(nav)[0] ?? "";
  assert.match(a, /\bclass="[^"]*\btopnav-admin\b/, "el enlace lleva .topnav-admin");
  const bloque = nav.slice(nav.indexOf(a), nav.indexOf("</a>", nav.indexOf(a)));
  assert.doesNotMatch(bloque, /\bhide-sm\b/, "ni el enlace ni su texto usan .hide-sm (display:none en móvil)");
});

// ---------- 4. Comportamiento en jsdom (src/lib/enlace-admin.ts) ----------

const MOD = await import("../src/lib/enlace-admin.ts").catch(() => ({}));
const fn = (nombre) => {
  assert.equal(typeof MOD[nombre], "function", `src/lib/enlace-admin.ts exporta ${nombre}`);
  return MOD[nombre];
};
const PWA = await import("../src/lib/pwa.ts");

function montar(ruta = "/uuv/") {
  const dom = new JSDOM(`<!doctype html><html><body><header class="topbar">${NAV()}</header></body></html>`, { url: `https://docs.ejemplo${ruta}` });
  const doc = dom.window.document;
  return { win: dom.window, doc, enlace: () => doc.querySelector("[data-admin-enlace]") };
}
const resp = (status, cuerpo) => ({ ok: status >= 200 && status < 300, status, json: async () => cuerpo });
function diferido() {
  let resolver;
  const promesa = new Promise((r) => (resolver = r));
  return { promesa, resolver };
}
const esperar = () => new Promise((r) => setTimeout(r, 0));
function evento(win, tipo, props) {
  const e = new win.Event(tipo);
  for (const [k, v] of Object.entries(props)) Object.defineProperty(e, k, { value: v });
  return e;
}

test("4 · esAdminSesion: true solo con login no vacío y admin === true", () => {
  const esAdminSesion = fn("esAdminSesion");
  assert.equal(esAdminSesion({ login: "jefe", admin: true }), true);
  for (const m of [null, undefined, "x", {}, { login: "jefe" }, { login: "jefe", admin: false }, { login: "jefe", admin: "true" }, { login: "jefe", admin: 1 }, { login: "", admin: true }, { login: null, admin: true }, { admin: true }]) {
    assert.equal(esAdminSesion(m), false, JSON.stringify(m));
  }
});

test("4 · conectarEnlaceAdmin: pide /auth/me una vez (mismo origen, sin caché) y muestra el enlace solo a un admin", async () => {
  const conectar = fn("conectarEnlaceAdmin");
  const { win, doc, enlace } = montar();
  const pedidas = [];
  const yo = await conectar(doc, win, { pedir: async (url, init) => (pedidas.push({ url, init }), resp(200, { login: "jefe", admin: true })) });
  assert.deepEqual(yo, { login: "jefe", admin: true }, "devuelve la respuesta para alCargarUsuario");
  assert.equal(pedidas.length, 1);
  assert.equal(pedidas[0].url, "/auth/me");
  assert.equal(pedidas[0].init?.credentials, "same-origin");
  assert.equal(pedidas[0].init?.cache, "no-store");
  assert.equal(enlace().hidden, false, "admin: se ve");
  assert.equal(enlace().getAttribute("href"), "/admin/");
  assert.equal(enlace().textContent.replace(/\s+/g, " ").trim(), "Administración", "el texto no cambia");
});

test("4 · conectarEnlaceAdmin: oculto para quien no es admin, sin sesión, sin red o con JSON roto; nunca lanza", async () => {
  const conectar = fn("conectarEnlaceAdmin");
  const casos = [
    ["no admin", async () => resp(200, { login: "ana", admin: false }), { login: "ana", admin: false }],
    ["admin como texto", async () => resp(200, { login: "ana", admin: "true" }), { login: "ana", admin: "true" }],
    ["sin campo admin", async () => resp(200, { login: "ana" }), { login: "ana" }],
    ["401", async () => resp(401, { login: null }), null],
    ["sin red", async () => { throw new TypeError("Failed to fetch"); }, null],
    ["JSON roto", async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("x"); } }), null],
  ];
  for (const [nombre, pedir, esperado] of casos) {
    const { win, doc, enlace } = montar();
    enlace().hidden = false; // aunque alguien lo hubiera mostrado antes, se oculta
    const yo = await conectar(doc, win, { pedir });
    assert.deepEqual(yo, esperado, nombre);
    assert.equal(enlace().hidden, true, `${nombre}: oculto`);
  }
  // Sin enlace en la página (otro layout): no lanza y sigue devolviendo la respuesta.
  const dom = new JSDOM("<!doctype html><body></body>", { url: "https://docs.ejemplo/" });
  assert.deepEqual(await conectar(dom.window.document, dom.window, { pedir: async () => resp(200, { login: "jefe", admin: true }) }), { login: "jefe", admin: true });
});

test("4 · un login con HTML no crea elementos: el enlace solo cambia hidden y aria-current", async () => {
  const conectar = fn("conectarEnlaceAdmin");
  const { win, doc, enlace } = montar();
  await conectar(doc, win, { pedir: async () => resp(200, { login: '<img src=x onerror="globalThis.__xss=1">', admin: true }) });
  assert.equal(doc.querySelectorAll("img").length, 0);
  assert.equal(enlace().textContent.replace(/\s+/g, " ").trim(), "Administración");
  assert.equal(globalThis.__xss, undefined);
});

test("4 · en /admin* el enlace visible lleva aria-current=page; en el resto del portal no", async () => {
  const conectar = fn("conectarEnlaceAdmin");
  for (const [ruta, actual] of [["/admin/", "page"], ["/admin/proyectos/", "page"], ["/uuv/", null], ["/administrar-algo/", null]]) {
    const { win, doc, enlace } = montar(ruta);
    await conectar(doc, win, { pedir: async () => resp(200, { login: "jefe", admin: true }) });
    assert.equal(enlace().getAttribute("aria-current"), actual, ruta);
  }
});

test("4 · al cambiar el usuario guardado en otra pestaña (salir o entrar con otro) se oculta al momento y vuelve a preguntar", async () => {
  const conectar = fn("conectarEnlaceAdmin");
  const { win, doc, enlace } = montar();
  const cola = [];
  const pedir = () => {
    const d = diferido();
    cola.push(d);
    return d.promesa;
  };
  const primera = conectar(doc, win, { pedir });
  cola[0].resolver(resp(200, { login: "jefe", admin: true }));
  await primera;
  assert.equal(enlace().hidden, false);

  // Otra clave (el tema): no hace nada.
  win.dispatchEvent(evento(win, "storage", { key: "tema" }));
  assert.equal(cola.length, 1, "otra clave no vuelve a preguntar");
  assert.equal(enlace().hidden, false);

  // «Salir» en otra pestaña borra vtdocs-usuario: se oculta antes de que llegue la respuesta.
  win.dispatchEvent(evento(win, "storage", { key: PWA.CLAVE_USUARIO }));
  assert.equal(enlace().hidden, true, "se oculta sin esperar a la red");
  assert.equal(cola.length, 2, "vuelve a preguntar a /auth/me");
  cola[1].resolver(resp(401, { login: null }));
  await esperar();
  assert.equal(enlace().hidden, true);

  // localStorage.clear() (key null): también.
  win.dispatchEvent(evento(win, "storage", { key: null }));
  assert.equal(cola.length, 3);
  cola[2].resolver(resp(200, { login: "jefe", admin: true }));
  await esperar();
  assert.equal(enlace().hidden, false, "si sigue siendo admin, vuelve a verse");
});

test("4 · volver con «Atrás» a una página guardada (pageshow persisted) oculta y vuelve a preguntar; sin persisted no", async () => {
  const conectar = fn("conectarEnlaceAdmin");
  const { win, doc, enlace } = montar();
  const respuestas = [resp(200, { login: "jefe", admin: true }), resp(401, { login: null })];
  let n = 0;
  await conectar(doc, win, { pedir: async () => respuestas[n++] });
  assert.equal(enlace().hidden, false);
  win.dispatchEvent(evento(win, "pageshow", { persisted: false }));
  assert.equal(n, 1, "una carga normal no repite la consulta");
  win.dispatchEvent(evento(win, "pageshow", { persisted: true }));
  assert.equal(enlace().hidden, true, "se oculta al momento");
  await esperar();
  assert.equal(n, 2);
  assert.equal(enlace().hidden, true, "tras cerrar sesión sigue oculto");
});

test("4 · solo cuenta la última respuesta: una respuesta vieja de admin no vuelve a mostrar el enlace", async () => {
  const conectar = fn("conectarEnlaceAdmin");
  const { win, doc, enlace } = montar();
  const cola = [];
  const pedir = () => {
    const d = diferido();
    cola.push(d);
    return d.promesa;
  };
  const primera = conectar(doc, win, { pedir });
  win.dispatchEvent(evento(win, "storage", { key: PWA.CLAVE_USUARIO }));
  assert.equal(cola.length, 2);
  cola[1].resolver(resp(200, { login: "beto", admin: false }));
  await esperar();
  cola[0].resolver(resp(200, { login: "jefe", admin: true }));
  await primera;
  await esperar();
  assert.equal(enlace().hidden, true, "la respuesta de antes del cambio de usuario se descarta");
});

// ---------- 5. github-actions[bot] no puede ser la cuenta de servicio ----------

const LISTA = [{ id: "uuv", editoresDocs: ["cyuxSz"] }];

test("5 · esServicioPortal rechaza github-actions[bot] (y github-actions) en PORTAL_SERVICE_LOGIN: falla cerrado", async () => {
  const { esServicioPortal, validarDisparo } = await import("../tools/proyecto-valido.mjs");
  for (const s of ["github-actions[bot]", "GitHub-Actions[bot]", "GITHUB-ACTIONS[BOT]", "github-actions"]) {
    assert.equal(esServicioPortal(s, "portal", s), false, s);
    assert.equal(validarDisparo({ proyecto: "uuv", sha: "", remitente: s, origen: "portal", servicio: s }, LISTA).ok, false, `${s}: no publica`);
  }
  // Una cuenta de servicio propia (persona o GitHub App) sigue valiendo.
  for (const s of ["vanttec-docs", "vanttec-docs[bot]"]) {
    assert.equal(esServicioPortal(s, "portal", s), true, s);
    assert.equal(validarDisparo({ proyecto: "uuv", sha: "", remitente: s, origen: "portal", servicio: s }, LISTA).ok, true, s);
  }
  // Un editor de editoresDocs sigue pudiendo, aunque la variable sea github-actions[bot].
  assert.equal(validarDisparo({ proyecto: "uuv", sha: "", remitente: "cyuxSz", origen: "", servicio: "github-actions[bot]" }, LISTA).ok, true);
});

test("5 · README avisa de que github-actions[bot] no sirve como PORTAL_SERVICE_LOGIN", () => {
  const r = leer("README.md");
  const i = r.indexOf("PORTAL_SERVICE_LOGIN");
  assert.ok(i >= 0);
  assert.match(r, /github-actions\[bot\]/, "nombra github-actions[bot]");
  const parrafo = r.split(/\n\n/).find((p) => /PORTAL_SERVICE_LOGIN/.test(p) && /github-actions\[bot\]/.test(p));
  assert.ok(parrafo, "el aviso va junto a PORTAL_SERVICE_LOGIN");
  assert.match(parrafo, /rechaza|no (vale|sirve|se acepta)|nadie queda exento/i);
});

// ---------- 6. Nombre del rol y ayuda de «Editores globales» ----------

test("6 · el rol se llama igual en el selector, la tarjeta, el diálogo de quitar y el título de la sección", async () => {
  const lib = await import("../src/lib/admin-roles.ts");
  assert.equal(lib.ALCANCE_EDITOR_GLOBAL, NOMBRE_GLOBAL);
  assert.equal(lib.etiquetaAlcance({ rol: "editor-global", proyecto: "", disciplina: "" }), NOMBRE_GLOBAL, "tarjeta y diálogo usan etiquetaAlcance");
  const page = leer("src/pages/admin/index.astro");
  assert.match(page, /<option value="editor-global">Editor global \(todo el portal\)<\/option>/);
  assert.match(page, /<h2 id="admin-globales-titulo">Editores globales \(todo el portal\)<\/h2>/);
  for (const rel of ["src/pages/admin/index.astro", "src/lib/admin-roles.ts", "src/scripts/admin-roles.ts"]) {
    assert.doesNotMatch(leer(rel), /Editor de todo el portal/, `${rel}: sin el nombre viejo`);
  }
});

test("6 · /admin en jsdom: la tarjeta, el botón Quitar y el diálogo de un editor global dicen «Editor global (todo el portal)»", async () => {
  const astro = leer("src/pages/admin/index.astro").replace(/^---[^]*?---/, "");
  const marcado = astro.match(/<main[\s\S]*<\/dialog>/);
  assert.ok(marcado, "se extrae el marcado de admin/index.astro");
  const dom = new JSDOM(`<!doctype html><html lang="es"><body>${marcado[0]}</body></html>`, { url: "https://docs.ejemplo/admin/" });
  const w = dom.window;
  const doc = w.document;
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const root = doc.querySelector("[data-admin-roles]");
  assert.ok(root, "falta [data-admin-roles]");
  const proyectos = [{ id: "uuv", name: "UUV · uuv_software", disciplinas: {} }];
  root.dataset.proyectos = JSON.stringify(proyectos);
  const roles = [
    { id: null, login: "cyuxSz", rol: "admin", origen: "env" },
    { id: 20, login: "gina", nombre: "Gina", rol: "editor-global", proyecto: "", disciplina: "", origen: "d1", otorgadoPor: "cyuxSz", creado: "2026-12-01T12:00:00Z" },
  ];
  const fetchFn = async (url, init = {}) =>
    String(url) === "/api/admin/roles" && (!init.method || init.method === "GET")
      ? new Response(JSON.stringify({ yo: "cyuxSz", roles, proyectos }), { status: 200, headers: { "content-type": "application/json" } })
      : new Response(JSON.stringify({ error: "No encontrado" }), { status: 404, headers: { "content-type": "application/json" } });
  const { iniciarAdminRoles } = await import("../src/scripts/admin-roles.ts");
  await iniciarAdminRoles(root, { fetchFn });

  const tarjeta = doc.querySelector("[data-admin-lista-globales] > li");
  assert.ok(tarjeta, "gina aparece en «Editores globales»");
  assert.match(tarjeta.textContent, /@gina/);
  assert.ok(tarjeta.textContent.includes(NOMBRE_GLOBAL), "la tarjeta usa el nombre unificado");
  const quitar = tarjeta.querySelector("[data-admin-quitar-btn]");
  assert.ok(quitar, "rol de D1: tiene «Quitar»");
  assert.equal(quitar.getAttribute("aria-label"), `Quitar permiso de ${NOMBRE_GLOBAL} a @gina`);
  quitar.click();
  assert.equal(doc.querySelector("#admin-confirmar-quitar").open, true);
  assert.equal(doc.querySelector("[data-admin-quitar-texto]").textContent, `¿Quitar a @gina el permiso de ${NOMBRE_GLOBAL}?`);
  assert.doesNotMatch(doc.body.textContent, /Editor de todo el portal/, "el nombre viejo no sale en ningún sitio");
});

test("6 · la ayuda de «Editores globales» dice que también aprueban envíos a la papelera y pueden publicar", () => {
  const page = leer("src/pages/admin/index.astro");
  const i = page.indexOf('id="admin-globales-titulo"');
  assert.ok(i >= 0);
  const ayuda = page.slice(i, page.indexOf("</p>", i));
  assert.match(ayuda, /papelera/i);
  assert.match(ayuda, /publicar/i);
  assert.match(ayuda, /no gestionan permisos ni entran a este panel/, "se conserva lo que no pueden hacer");
});

// ---------- 7. puedePublicar y la ruta de admin ----------

test("7 · puedePublicar resuelve `proyectos` como resolverProyectos: con una función, projects.json sigue mandando", async () => {
  const { puedePublicar } = await import("../lib/proyectos-core.mjs");
  const env = crearEnv();
  sql(env)
    .prepare("INSERT INTO proyectos_registro (id, nombre, resumen, editores_docs, estado, creado_por, creado, actualizado) VALUES ('uuv', 'Sombra', 'x', ?, 'activo', 'jefe', ?, ?)")
    .run(JSON.stringify(["intruso"]), T0, T0);
  for (const [nombre, proyectos] of [["función", () => PROYECTOS_BASE], ["función async", async () => PROYECTOS_BASE]]) {
    const op = { env: {}, db: env.DB, proyectos };
    assert.equal(await puedePublicar("intruso", "uuv", op), false, `${nombre}: uuv está en projects.json, no cuenta la fila sombra`);
    assert.equal(await puedePublicar("cyuxSz", "uuv", op), true, `${nombre}: su editoresDocs sí`);
  }
  // Un proyecto que solo está en el registro sigue contando sus editores_docs con `proyectos` como función.
  await alta(env, { id: "p-reg", editores: ["rita"] });
  sql(env).prepare("DELETE FROM roles WHERE lower(login) = 'rita'").run();
  assert.equal(await puedePublicar("rita", "p-reg", { env: {}, db: env.DB, proyectos: async () => PROYECTOS_BASE }), true);
});

test("7 · /api/admin/proyectos/publicar sigue llamando a puedePublicar (solo se salta canAccess)", async () => {
  const env = crearEnv({ ADMIN_USERS: "jefe", DEPLOY_DISPATCH_TOKEN: TOKEN_GH });
  await alta(env);
  darRol(env, "dina", { rol: "admin" });
  // Antes de nada: dina (admin por D1) publica por la ruta de admin.
  const ok = await pedir(env, "/api/admin/proyectos/publicar", { login: "dina", method: "POST", body: { proyecto: "p-uno" } });
  assert.equal(ok.status, 200);
  assert.equal(llamadas.length, 1);
  // Si puedePublicar dice que no (p. ej. el rol cambió entre una comprobación y otra), la ruta de admin no despacha.
  const real = env.DB;
  const envuelta = Object.create(real);
  envuelta.prepare = (q) =>
    /AND disciplina = ''\)\) LIMIT 1$/.test(q) && /proyecto = \?/.test(q)
      ? { bind: () => ({ first: async () => null, all: async () => ({ results: [] }) }) }
      : real.prepare(q);
  env.DB = envuelta;
  const no = await pedir(env, "/api/admin/proyectos/publicar", { login: "dina", method: "POST", body: { proyecto: "p-uno" } });
  assert.equal(no.status, 403, "la segunda barrera (puedePublicar) sigue en la ruta de admin");
  assert.deepEqual(await no.json(), { error: SIN_PERMISO });
  assert.equal(llamadas.length, 1, "sin despacho");
});

// ---------- 8. README ----------

test("8 · README: /auth/me devuelve admin solo con cookie y la cabecera enlaza a «Administración» solo para admins", () => {
  const r = leer("README.md");
  assert.match(r, /`admin`/);
  const p = r.split(/\n\n/).find((x) => /\/auth\/me/.test(x) && /`admin`/.test(x));
  assert.ok(p, "un párrafo explica el campo admin de /auth/me");
  assert.match(p, /cookie/i);
  assert.match(p, /Bearer|vts_/);
  assert.match(r, /«Administración»/);
});
