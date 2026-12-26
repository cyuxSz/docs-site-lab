// Lote publicar-editores (lote 2 del editor global) · que los editores publiquen sin ser admin.
// Cubre: POST y GET /api/proyectos/publicar (solo cookie, mismo origen, orden de comprobaciones sin filtrar proyectos,
// canAccess, límite y despacho compartidos con /api/admin/proyectos/publicar), puedePublicar con los editores_docs del
// registro, la lógica pura del botón (src/lib/publicar.ts), el 403 de mensajeErrorProyectos en «publicar», la plantilla
// y el script de /<id>/auditoria/ y el README.
// Todo con el Worker real y D1 de prueba (node:sqlite + migrations/*.sql); GitHub siempre simulado.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { buildSync } from "esbuild";
import { T0, alta, crearEnv, darRol, pedir, sql, PROYECTOS_BASE } from "./fixtures/r8-borrado.mjs";
import { insertarToken } from "./fixtures/subida.mjs";
import { ID_DEMO } from "./fixtures/acceso-demo.mjs";

const leer = (rel) => {
  const url = new URL(`../${rel}`, import.meta.url);
  // Revisión 1: si el archivo falta, el test falla (antes devolvía "" y los doesNotMatch pasaban en falso).
  assert.ok(existsSync(url), `falta ${rel}`);
  return readFileSync(url, "utf8").replace(/\r\n/g, "\n");
};
// Más estricta que la de lotes anteriores: también `.innerHTML +=`, `outerHTML` e `insertAdjacentHTML`.
const SIN_HTML = /\.(inner|outer)HTML\b|insertAdjacentHTML|document\.write|\beval\(|new Function/;

const RUTA = "/api/proyectos/publicar";
const RUTA_ADMIN = "/api/admin/proyectos/publicar";
const SIN_PERMISO = "Solo los editores del proyecto pueden publicarlo";
const AVISO_DESPACHO = "Despliegue solicitado: GitHub Actions lo valida y lo publica en unos minutos";
const TOKEN_GH = "ghp_SECRETO_DISPATCH_PE";

const realFetch = globalThis.fetch;
let llamadas;
beforeEach(() => {
  mock.timers.enable({ apis: ["Date"], now: T0 });
  llamadas = [];
  // Solo se espera el despacho a GitHub; cualquier otra salida a la red es un fallo del test.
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

const darGlobal = (env, login) => darRol(env, login, { rol: "editor", proyecto: "", disciplina: "" });
const publicar = (env, login, proyecto, extra = {}) => pedir(env, RUTA, { login, method: "POST", body: { proyecto }, ...extra });
const consultar = (env, login, query) => pedir(env, `${RUTA}?${query}`, { login });

// Escenario común: p-uno activo (editores ana, beto, carla), p-dos en borrador (editora zoe), gina editora global,
// elena editora de una sola disciplina de p-uno y nadie sin roles.
async function escenario(extraEnv = {}) {
  const env = crearEnv(extraEnv);
  await alta(env);
  await alta(env, { id: "p-dos", estado: "borrador", editores: ["zoe"] });
  darGlobal(env, "gina");
  darRol(env, "elena", { proyecto: "p-uno", disciplina: "electronica" });
  return env;
}

// ---------- 1. La ruta: solo cookie, mismo origen y JSON ----------

test("1 · POST /api/proyectos/publicar: un editor del proyecto que no es admin publica con su cookie (también con barra final)", async () => {
  const env = await escenario();
  const r = await publicar(env, "ana", "p-uno");
  assert.equal(r.status, 200, "ana (editora de p-uno, no admin) publica");
  assert.deepEqual(await r.json(), { publicado: false, mensaje: "Se publicará en el próximo despliegue" });
  assert.equal((await pedir(env, `${RUTA}/`, { login: "gina", method: "POST", body: { proyecto: "p-uno" } })).status, 200, "con barra final");
  assert.match(r.headers.get("cache-control") ?? "", /no-store/);
  // La ruta de administración sigue igual: admins sí, editores que no son admin no.
  assert.equal((await pedir(env, RUTA_ADMIN, { login: "jefe", method: "POST", body: { proyecto: "p-uno" } })).status, 200);
  assert.equal((await pedir(env, RUTA_ADMIN, { login: "ana", method: "POST", body: { proyecto: "p-uno" } })).status, 403);
  assert.equal(llamadas.length, 0, "sin DEPLOY_DISPATCH_TOKEN no se llama a GitHub");
});

test("1 · POST /api/proyectos/publicar: sin sesión 401; método, Origin y Content-Type como cualquier escritura", async () => {
  const env = await escenario();
  const anon = await pedir(env, RUTA, { method: "POST", body: { proyecto: "p-uno" } });
  assert.equal(anon.status, 401);
  for (const metodo of ["PUT", "DELETE", "PATCH"]) {
    const r = await pedir(env, RUTA, { login: "ana", method: metodo, body: { proyecto: "p-uno" } });
    assert.equal(r.status, 405, metodo);
    assert.deepEqual((r.headers.get("allow") ?? "").split(/\s*,\s*/).sort(), ["GET", "POST"], `Allow en ${metodo}`);
  }
  assert.equal((await publicar(env, "ana", "p-uno", { origin: "https://evil.example" })).status, 403, "otro origen");
  assert.equal((await publicar(env, "ana", "p-uno", { origin: null })).status, 403, "sin Origin");
  assert.equal((await publicar(env, "ana", "p-uno", { ct: "text/plain" })).status, 415);
  assert.equal((await pedir(env, RUTA, { login: "ana", method: "POST", crudo: "{no json" })).status, 400);
  assert.equal((await publicar(env, "ana", "../malo")).status, 400);
  assert.equal(llamadas.length, 0);
});

test("1 · un token de subida (vts_) no publica ni consulta: la puerta de alcance lo para y la lista blanca no gana entradas", async () => {
  const env = await escenario({ DEPLOY_DISPATCH_TOKEN: TOKEN_GH });
  const { token } = insertarToken(env, { login: "ana" });
  for (const [metodo, ruta] of [["POST", RUTA], ["GET", `${RUTA}?proyecto=p-uno`]]) {
    const r = await pedir(env, ruta, { bearer: token, method: metodo, body: metodo === "POST" ? { proyecto: "p-uno" } : undefined });
    assert.equal(r.status, 403, `${metodo} con vts_`);
    assert.equal((await r.json()).codigo, "alcance");
  }
  // Cookie y token a la vez: 400, como en cualquier ruta.
  const ambos = await pedir(env, RUTA, { login: "ana", bearer: token, method: "POST", body: { proyecto: "p-uno" } });
  assert.equal(ambos.status, 400);
  assert.doesNotMatch(leer("lib/alcance-subida.mjs"), /publicar|\/api\/proyectos/, "la lista blanca del token de subida no cambia");
  assert.equal(llamadas.length, 0, "ningún despacho");
});

// ---------- 2. Orden de comprobaciones y canAccess ----------

test("2 · quien no puede publicar recibe el mismo 403 exista o no el proyecto, esté activo o en borrador", async () => {
  const env = await escenario({ DEPLOY_DISPATCH_TOKEN: TOKEN_GH });
  const cuerpos = [];
  for (const [login, proyecto] of [
    ["nadie", "p-uno"],
    ["nadie", "p-dos"],
    ["nadie", "no-existe"],
    ["nadie", "uuv"],
    ["ana", "p-dos"],
    ["ana", "no-existe"],
    ["elena", "p-uno"],
    ["zoe", "p-uno"],
  ]) {
    const r = await publicar(env, login, proyecto);
    assert.equal(r.status, 403, `${login} → ${proyecto}`);
    cuerpos.push(JSON.stringify(await r.json()));
  }
  assert.equal(new Set(cuerpos).size, 1, "el cuerpo no distingue existencia ni estado");
  assert.deepEqual(JSON.parse(cuerpos[0]), { error: SIN_PERMISO });
  assert.equal(llamadas.length, 0);

  // Quien sí puede publicar ve el 404 o el 409 de siempre.
  assert.equal((await publicar(env, "gina", "no-existe")).status, 404);
  assert.equal((await publicar(env, "gina", "p-dos")).status, 409);
  assert.equal((await publicar(env, "zoe", "p-dos")).status, 409, "editora de un borrador: 409, no 403");
  assert.equal(llamadas.length, 0);
});

test("2 · canAccess: un proyecto restringido responde 403 (nunca 404) aunque quien pide sea editor global", async () => {
  const env = await escenario({ DEPLOY_DISPATCH_TOKEN: TOKEN_GH });
  const r = await publicar(env, "gina", ID_DEMO);
  assert.equal(r.status, 403, "restringido y sin acceso: 403 antes de mirar si existe");
  const q = await consultar(env, "gina", `proyecto=${ID_DEMO}`);
  assert.equal(q.status, 200);
  assert.deepEqual(await q.json(), { puedePublicar: false });
  assert.equal(llamadas.length, 0);
});

// ---------- 3. Límite de frecuencia y despacho compartidos ----------

test("3 · despacho: mismos inputs (origen=portal, solicitante=<login de la sesión>), aviso y 502 sin filtrar el token", async () => {
  const env = await escenario({ DEPLOY_DISPATCH_TOKEN: TOKEN_GH });
  const r = await publicar(env, "ana", "p-uno");
  assert.equal(r.status, 200);
  {
    const { desde: _d, ejecuciones: _e, ...resto } = await r.json(); // los comprueba ola7-publicar-estado
    assert.deepEqual(resto, { publicado: false, despachado: true, mensaje: AVISO_DESPACHO });
  }
  assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0].url, "https://api.github.com/repos/cyuxSz/docs-site-lab/actions/workflows/deploy-cloudflare.yml/dispatches");
  assert.deepEqual(JSON.parse(llamadas[0].init.body), { ref: "main", inputs: { proyecto: "p-uno", origen: "portal", solicitante: "ana" } });

  // Queda anotado cuándo se pidió: hasta que llegue ese despliegue no se borran archivos «sin usar».
  const anotada = await env.DB.prepare("SELECT v FROM claves WHERE k = 'publicacion:pedida'").first();
  assert.ok(Math.abs(Date.parse(anotada.v) - Date.now()) < 60_000);

  // El solicitante sale de la sesión: un campo del cuerpo no lo cambia.
  await pedir(env, RUTA, { login: "gina", method: "POST", body: { proyecto: "p-uno", solicitante: "otra" } });
  const ultimo = JSON.parse(llamadas.at(-1).init.body);
  assert.equal(ultimo.inputs.solicitante, "gina");

  globalThis.fetch = async () => new Response(`token ${TOKEN_GH}`, { status: 403 });
  const f = await publicar(env, "ana", "p-uno");
  assert.equal(f.status, 502);
  const texto = await f.text();
  assert.ok(!texto.includes(TOKEN_GH), "no filtra el token");
  assert.doesNotMatch(texto, /"(publicado|despachado)":\s*true/);
});

test("3 · límite: el mismo contador «publicar» para las dos rutas, y quien no puede publicar no lo gasta", async () => {
  const env = await escenario();
  // 12 intentos sin permiso: todos 403, ninguno 429 (el límite va después de la autorización).
  for (let i = 0; i < 12; i++) assert.equal((await publicar(env, "nadie", "p-uno")).status, 403, `intento ${i + 1}`);

  // jefe: 5 por la ruta de admin + 5 por la nueva = 10 permitidas; la 11.ª, por cualquiera de las dos, da 429.
  for (let i = 0; i < 5; i++) assert.equal((await pedir(env, RUTA_ADMIN, { login: "jefe", method: "POST", body: { proyecto: "p-uno" } })).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await publicar(env, "jefe", "p-uno")).status, 200);
  const r = await publicar(env, "jefe", "p-uno");
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get("retry-after")) > 0, "Retry-After");
  assert.equal((await pedir(env, RUTA_ADMIN, { login: "jefe", method: "POST", body: { proyecto: "p-uno" } })).status, 429);
  // Cada login tiene su propio contador.
  assert.equal((await publicar(env, "ana", "p-uno")).status, 200);
});

// ---------- 4. puedePublicar con los editores_docs del registro ----------

test("4 · puedePublicar: cuenta los editores_docs de los proyectos activos del registro en D1 (no los de un borrador)", async () => {
  const { puedePublicar } = await import("../lib/proyectos-core.mjs");
  const env = await escenario();
  // beto queda solo en proyectos_registro.editores_docs (sin fila en roles).
  sql(env).prepare("DELETE FROM roles WHERE lower(login) = 'beto'").run();
  sql(env).prepare("DELETE FROM roles WHERE lower(login) = 'zoe'").run();
  const op = { env: {}, db: env.DB, proyectos: PROYECTOS_BASE };
  assert.equal(await puedePublicar("beto", "p-uno", op), true, "editores_docs de un proyecto activo del registro");
  assert.equal(await puedePublicar("BETO", "p-uno", op), true, "sin distinguir mayúsculas");
  assert.equal(await puedePublicar("beto", "p-dos", op), false, "no es editor de p-dos");
  assert.equal(await puedePublicar("zoe", "p-dos", op), false, "p-dos está en borrador: sus editores_docs no cuentan");
  assert.equal(await puedePublicar("beto", "uuv", op), false);

  // Lo mismo por HTTP: beto publica p-uno sin fila en roles.
  assert.equal((await publicar(env, "beto", "p-uno")).status, 200);
  assert.equal((await publicar(env, "zoe", "p-dos")).status, 403, "borrador + sin rol: 403 (no se revela el estado)");

  // Un proyecto activo que pasa a borrador deja de contar.
  sql(env).prepare("UPDATE proyectos_registro SET estado = 'borrador' WHERE id = 'p-uno'").run();
  assert.equal(await puedePublicar("beto", "p-uno", op), false);

  // editores_docs mal formado: falla cerrado sin lanzar.
  sql(env).prepare("UPDATE proyectos_registro SET estado = 'activo', editores_docs = '{roto' WHERE id = 'p-uno'").run();
  assert.equal(await puedePublicar("beto", "p-uno", op), false);
});

test("4 · puedePublicar: con D1 caído falla cerrado (salvo ADMIN_USERS, que no depende de D1)", async () => {
  const { puedePublicar } = await import("../lib/proyectos-core.mjs");
  const roto = { prepare() { throw new Error("D1_ERROR"); }, batch() { throw new Error("D1_ERROR"); } };
  assert.equal(await puedePublicar("beto", "p-uno", { env: {}, db: roto, proyectos: PROYECTOS_BASE }), false);
  assert.equal(await puedePublicar("jefe", "p-uno", { env: { ADMIN_USERS: "jefe" }, db: roto, proyectos: PROYECTOS_BASE }), true);
  assert.equal(await puedePublicar("cyuxSz", "uuv", { env: {}, db: roto, proyectos: PROYECTOS_BASE }), true, "editoresDocs de projects.json");
});

// ---------- 5. GET /api/proyectos/publicar?proyecto= (decide el botón) ----------

test("5 · GET: { puedePublicar } decidido en el servidor; sin filtrar existencia; validación de la consulta", async () => {
  const env = await escenario();
  const ver = async (login, proyecto) => {
    const r = await consultar(env, login, `proyecto=${encodeURIComponent(proyecto)}`);
    assert.equal(r.status, 200, `${login} → ${proyecto}`);
    assert.match(r.headers.get("cache-control") ?? "", /no-store/);
    return (await r.json()).puedePublicar;
  };
  for (const [login, proyecto] of [["ana", "p-uno"], ["gina", "p-uno"], ["gina", "uuv"], ["jefe", "p-uno"], ["cyuxSz", "uuv"]]) {
    assert.equal(await ver(login, proyecto), true, `${login} → ${proyecto}`);
  }
  for (const [login, proyecto] of [["nadie", "p-uno"], ["nadie", "no-existe"], ["elena", "p-uno"], ["ana", "uuv"]]) {
    assert.equal(await ver(login, proyecto), false, `${login} → ${proyecto}`);
  }
  const a = await (await consultar(env, "nadie", "proyecto=p-uno")).json();
  const b = await (await consultar(env, "nadie", "proyecto=no-existe")).json();
  assert.deepEqual(a, { puedePublicar: false });
  assert.deepEqual(b, a, "mismo cuerpo exista o no");

  assert.equal((await consultar(env, "ana", "proyecto=..%2Fmalo")).status, 400);
  assert.equal((await consultar(env, "ana", "")).status, 400, "sin proyecto");
  assert.equal((await consultar(env, "ana", "proyecto=p-uno&proyecto=p-dos")).status, 400, "proyecto repetido");
  assert.equal((await pedir(env, `${RUTA}?proyecto=p-uno`, {})).status, 401, "sin sesión");
  assert.equal(llamadas.length, 0, "consultar no despacha");
});

// ---------- 6. Lógica pura del botón: src/lib/publicar.ts ----------

const PUB = await import("../src/lib/publicar.ts").catch(() => ({}));
const pub = (nombre) => (...args) => {
  assert.equal(typeof PUB[nombre], "function", `falta src/lib/publicar.ts → ${nombre}`);
  return PUB[nombre](...args);
};

test("6 · publicar.ts: rutas y cuerpo de la ruta de editores (no la de /api/admin)", () => {
  assert.equal(PUB.URL_PUBLICAR, "/api/proyectos/publicar");
  assert.equal(pub("urlPuedePublicar")("p-uno"), "/api/proyectos/publicar?proyecto=p-uno");
  assert.equal(pub("urlPuedePublicar")("a b&c"), "/api/proyectos/publicar?proyecto=a+b%26c");
  assert.deepEqual(pub("cuerpoPublicar")("p-uno"), { proyecto: "p-uno" });
  const src = leer("src/lib/publicar.ts");
  assert.doesNotMatch(src, /\/api\/admin/, "los editores no usan la ruta de administración");
  assert.doesNotMatch(src, /\bdocument\.|\bwindow\./, "lógica pura, sin DOM");
});

test("6 · publicar.ts: puedeMostrarPublicar solo con 200 y puedePublicar === true", () => {
  const ver = pub("puedeMostrarPublicar");
  assert.equal(ver(200, { puedePublicar: true }), true);
  for (const [s, j] of [
    [200, { puedePublicar: false }],
    [200, { puedePublicar: "true" }],
    [200, null],
    [200, {}],
    [403, { puedePublicar: true }],
    [401, null],
    [0, null],
    [500, { puedePublicar: true }],
  ]) {
    assert.equal(ver(s, j), false, `${s} ${JSON.stringify(j)}`);
  }
});

test("6 · publicar.ts: resultadoPublicar distingue aviso (despacho), éxito y error con el texto del servidor", () => {
  const res = pub("resultadoPublicar");
  assert.deepEqual(res(200, { publicado: false, despachado: true, mensaje: AVISO_DESPACHO }), { tipo: "aviso", texto: AVISO_DESPACHO });
  assert.deepEqual(res(200, { publicado: false, mensaje: "Se publicará en el próximo despliegue" }), { tipo: "aviso", texto: "Se publicará en el próximo despliegue" });
  assert.equal(res(200, { publicado: false }).tipo, "aviso");
  assert.ok(res(200, { publicado: false }).texto.length > 0);
  assert.equal(res(200, { publicado: true }).tipo, "exito");
  assert.deepEqual(res(403, { error: SIN_PERMISO }), { tipo: "error", texto: SIN_PERMISO }, "el 403 muestra el texto del servidor");
  assert.equal(res(409, { error: "Activa el proyecto antes de publicar" }).texto, "Activa el proyecto antes de publicar");
  assert.equal(res(429, null, "30").tipo, "error");
  assert.match(res(429, null, "30").texto, /30 s/);
  assert.equal(res(502, null).tipo, "error");
  assert.equal(res("red", null).tipo, "error");
  assert.match(res("red", null).texto, /conexión/i);
});

test("6 · mensajeErrorProyectos: en «publicar» el 403 usa el texto del servidor; en el resto de contextos no cambia", async () => {
  const { mensajeErrorProyectos } = await import("../src/lib/admin-proyectos.ts");
  assert.equal(mensajeErrorProyectos(403, { contexto: "publicar", servidor: SIN_PERMISO }), SIN_PERMISO);
  assert.match(mensajeErrorProyectos(403, { contexto: "publicar" }), /editores del proyecto/i, "sin texto del servidor: uno propio de publicar");
  assert.doesNotMatch(mensajeErrorProyectos(403, { contexto: "publicar" }), /administran/);
  for (const contexto of ["cargar", "guardar", "estado", "borrar"]) {
    assert.equal(mensajeErrorProyectos(403, { contexto, servidor: "otro" }), "Solo quienes administran el portal pueden gestionar proyectos.", contexto);
  }
});

// ---------- 7. Botón en /<id>/auditoria/ ----------

test("7 · auditoria.astro: bloque «Publicar» oculto de inicio, botón con las clases de /admin y avisos accesibles", () => {
  const src = leer("src/pages/[project]/auditoria.astro");
  const bloque = /<[a-z]+[^>]*\bdata-auditoria-publicar\b[^>]*>/.exec(src)?.[0] ?? "";
  assert.ok(bloque, "contenedor data-auditoria-publicar");
  assert.match(bloque, /\bhidden\b/, "oculto hasta que el servidor diga que puede publicar");
  const boton = /<button[^>]*\bdata-publicar-btn\b[^>]*>([^<]*)<\/button>/.exec(src);
  assert.ok(boton, "botón data-publicar-btn");
  assert.match(boton[0], /type="button"/);
  assert.match(boton[0], /class="btn btn-primary"/, "mismo estilo que «Publicar» en /admin/proyectos/");
  assert.equal(boton[1].trim(), "Publicar");
  assert.match(src, /<p class="admin-aviso"[^>]*data-publicar-aviso[^>]*role="status"[^>]*aria-live="polite"[^>]*hidden/);
  assert.match(src, /<p class="admin-exito"[^>]*data-publicar-exito[^>]*role="status"[^>]*aria-live="polite"[^>]*hidden/);
  assert.match(src, /<p class="admin-error"[^>]*data-publicar-error[^>]*role="alert"[^>]*hidden/);
  assert.doesNotMatch(src, /\/api\/admin/);
  assert.doesNotMatch(src, /is:inline|set:html/);
});

test("7 · scripts/auditoria.ts: pregunta al servidor, muestra el botón solo si puede, estado ocupado y DOM seguro", () => {
  const src = leer("src/scripts/auditoria.ts");
  assert.match(src, /from\s+["']\.\.\/lib\/publicar(\.ts)?["']/);
  for (const f of ["urlPuedePublicar", "puedeMostrarPublicar", "cuerpoPublicar", "resultadoPublicar", "URL_PUBLICAR"]) {
    assert.match(src, new RegExp(`\\b${f}\\b`), f);
  }
  assert.match(src, /data-auditoria-publicar/);
  assert.match(src, /data-publicar-btn/);
  assert.match(src, /aria-busy/, "estado ocupado accesible");
  // Revisión 1: el estado ocupado usa aria-disabled, no disabled (Chromium quita el foco a un botón deshabilitado).
  assert.match(src, /aria-disabled/);
  assert.doesNotMatch(src, /\.disabled\s*=\s*true/, "sin disabled: el botón no pierde el foco");
  assert.match(src, /Publicando…/);
  assert.match(src, /["']Content-Type["']\s*:\s*["']application\/json["']/i);
  assert.match(src, /method:\s*["']POST["']/);
  assert.match(src, /Retry-After/i);
  assert.doesNotMatch(src, /\/api\/admin/);
  assert.doesNotMatch(src, /fetch\(\s*["'`]https?:/, "solo same-origin");
  assert.doesNotMatch(src, SIN_HTML);
});

// ---------- 8. README ----------

test("8 · README: documenta POST /api/proyectos/publicar, quién publica (también editores_docs del registro) y el botón de auditoría", () => {
  const r = leer("README.md");
  assert.match(r, /POST \/api\/proyectos\/publicar/);
  assert.match(r, /GET \/api\/proyectos\/publicar\?proyecto=/);
  assert.match(r, /\/<id>\/auditoria\//);
  assert.match(r, /editores_docs/);
  assert.doesNotMatch(r, /hoy además hace falta ser admin/, "ya no hace falta ser admin para publicar");
});

// ---------- Revisión 1 ----------

// src/scripts/auditoria.ts empaquetado con esbuild y ejecutado sobre jsdom con el bloque real de auditoria.astro.
let guionAuditoria;
async function montarAuditoria({ publicar }) {
  guionAuditoria ??= buildSync({
    entryPoints: [fileURLToPath(new URL("../src/scripts/auditoria.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    platform: "neutral",
  }).outputFiles[0].text;
  const pagina = leer("src/pages/[project]/auditoria.astro");
  const bloque = /<div class="auditoria-publicar"[^]*?<\/div>/.exec(pagina)?.[0];
  assert.ok(bloque, "bloque .auditoria-publicar en auditoria.astro");
  const marcado = `<section data-auditoria data-proyecto="p-uno" data-disciplinas="[]">${bloque}
    <p data-auditoria-estado aria-live="polite">Cargando…</p><p data-auditoria-error role="alert" hidden></p>
    <p class="admin-aviso" data-auditoria-borrado role="status" hidden></p>
    <ul data-auditoria-lista="sin-auditar"></ul><p data-auditoria-vacio="sin-auditar" hidden></p>
    <ul data-auditoria-lista="en-revision"></ul><p data-auditoria-vacio="en-revision" hidden></p>
    <ul data-auditoria-lista="revisiones"></ul><p data-auditoria-vacio="revisiones" hidden></p></section>`;
  const dom = new JSDOM(`<!doctype html><html><body>${marcado}</body></html>`, { url: "https://docs.example/p-uno/auditoria/" });
  const w = dom.window;
  const doc = w.document;
  const posts = [];
  const fetch = async (url, init = {}) => {
    const u = String(url);
    if (init.method === "POST") {
      posts.push(u);
      return publicar();
    }
    if (u.startsWith("/api/proyectos/publicar?")) return respuestaJson(200, { puedePublicar: true });
    if (u.startsWith("/api/comentarios")) return respuestaJson(200, { paginas: [] });
    return respuestaJson(403, { error: "no" });
  };
  new Function("window", "document", "location", "fetch", guionAuditoria)(w, doc, w.location, fetch);
  const esperar = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  };
  await esperar();
  const btn = doc.querySelector("[data-publicar-btn]");
  return { doc, btn, posts, esperar };
}

const respuestaJson = (status, cuerpo) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => cuerpo });
const XSS = '<img src=x onerror="globalThis.__xss=1">';

test("R1 · auditoría (jsdom): un error o un mensaje del servidor con HTML se pinta como texto", async () => {
  for (const [status, cuerpo, sel] of [
    [403, { error: XSS }, "[data-publicar-error]"],
    [200, { publicado: false, mensaje: XSS }, "[data-publicar-aviso]"],
  ]) {
    const { doc, btn, esperar } = await montarAuditoria({ publicar: async () => respuestaJson(status, cuerpo) });
    assert.equal(doc.querySelector("[data-auditoria-publicar]").hidden, false, "el servidor dijo puedePublicar: true");
    btn.click();
    await esperar();
    const p = doc.querySelector(sel);
    assert.equal(p.hidden, false, `${status}: se muestra ${sel}`);
    assert.equal(p.textContent, XSS, `${status}: el texto llega tal cual`);
    assert.equal(doc.querySelectorAll("img").length, 0, `${status}: no se crea ningún elemento`);
    assert.equal(p.children.length, 0);
  }
  // La lógica pura tampoco transforma el texto.
  assert.equal(PUB.resultadoPublicar?.(403, { error: XSS })?.texto, XSS);
});

test("R1 · auditoría (jsdom): durante la petición el botón conserva el foco (aria-disabled, sin disabled) y no se reenvía", async () => {
  let soltar;
  const pendiente = new Promise((r) => (soltar = r));
  const { doc, btn, posts, esperar } = await montarAuditoria({ publicar: () => pendiente });
  btn.focus();
  assert.equal(doc.activeElement, btn);
  btn.click();
  await esperar();
  assert.equal(btn.getAttribute("aria-disabled"), "true", "ocupado: aria-disabled=true");
  assert.equal(btn.hasAttribute("disabled"), false, "ocupado: sin disabled (Chromium le quitaría el foco)");
  assert.equal(btn.getAttribute("aria-busy"), "true");
  assert.equal(btn.textContent.trim(), "Publicando…");
  assert.equal(doc.activeElement, btn, "el foco sigue en el botón");
  btn.click();
  await esperar();
  assert.equal(posts.length, 1, "no se puede reenviar mientras está ocupado");

  soltar(respuestaJson(200, { publicado: false, despachado: true, mensaje: AVISO_DESPACHO }));
  await esperar();
  assert.notEqual(btn.getAttribute("aria-disabled"), "true", "al terminar ya no está ocupado");
  assert.equal(btn.hasAttribute("aria-busy"), false);
  assert.equal(btn.textContent.trim(), "Publicar");
  assert.equal(doc.activeElement, btn, "al terminar el foco sigue en el botón");
  btn.click();
  await esperar();
  assert.equal(posts.length, 2, "después sí se puede volver a pulsar");
});

test("R1 · la ruta de admin no aplica canAccess a un admin; la ruta de editores sí", async () => {
  const env = crearEnv();
  await alta(env, { id: ID_DEMO, editores: ["ana"] });
  // jefe es admin (ADMIN_USERS) pero no está en la lista de acceso de ID_DEMO.
  const admin = await pedir(env, RUTA_ADMIN, { login: "jefe", method: "POST", body: { proyecto: ID_DEMO } });
  assert.equal(admin.status, 200, "un admin publica un proyecto restringido por /api/admin/proyectos/publicar, como antes");
  assert.equal((await publicar(env, "jefe", ID_DEMO)).status, 403, "por la ruta de editores, canAccess manda");
  assert.equal((await publicar(env, "ana", ID_DEMO)).status, 403, "un editor sin acceso tampoco");
});

test("R1 · puedePublicar: para un id de projects.json no cuentan los editores_docs de una fila del registro con ese id", async () => {
  const { puedePublicar } = await import("../lib/proyectos-core.mjs");
  const env = crearEnv();
  sql(env)
    .prepare("INSERT INTO proyectos_registro (id, nombre, resumen, editores_docs, estado, creado_por, creado, actualizado) VALUES ('uuv', 'Sombra', 'x', ?, 'activo', 'jefe', ?, ?)")
    .run(JSON.stringify(["intruso"]), T0, T0);
  const op = { env: {}, db: env.DB, proyectos: PROYECTOS_BASE };
  assert.equal(await puedePublicar("intruso", "uuv", op), false, "uuv está en projects.json: manda su editoresDocs");
  assert.equal(await puedePublicar("cyuxSz", "uuv", op), true);
  assert.equal((await publicar(env, "intruso", "uuv")).status, 403);
  assert.deepEqual(await (await consultar(env, "intruso", "proyecto=uuv")).json(), { puedePublicar: false });
  assert.equal(llamadas.length, 0);
});

// Ajuste (lote bajas-pwa): la regla pasa a ser la general .btn[aria-disabled="true"] (sin duplicado por sección).
test("R1 · CSS: el botón ocupado se ve apagado, como el resto de botones deshabilitados", () => {
  const css = leer("src/styles/global.css");
  const regla = /(?:^|[},])\s*\.btn\[aria-disabled="true"\][^{]*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.ok(regla, 'falta .btn[aria-disabled="true"]');
  assert.match(regla, /opacity:\s*0?\.[4-6]\b/, "opacidad reducida como .btn:disabled (.4 a .6)");
  assert.match(regla, /cursor:\s*default/);
});

test("R1 · auditoria.astro: la ayuda del botón sin jerga", () => {
  const src = leer("src/pages/[project]/auditoria.astro");
  assert.match(src, /Vuelve a publicar la web de este proyecto con los últimos cambios; tarda unos minutos\./);
  assert.doesNotMatch(src, /GitHub Actions|desplegar/, "sin jerga en la ayuda");
});
