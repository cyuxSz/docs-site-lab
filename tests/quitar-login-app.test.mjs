// Lote quitar-login-app (b1): el Worker deja de emitir y de aceptar el token de acceso completo y retira las rutas que
// lo emitían. Se conservan el token de subida (`vts_`, CLI de dibujo) con su lista blanca, POST /auth/app/revocar,
// /auth/dispositivos (solo tokens de subida) y la cookie de sesión. Ver .factory/spec.md, criterios 1 a 12.
//
// Este archivo nombra a propósito lo que se retira (prefijo, rutas, módulos) para comprobar que ya no existe: es la
// prueba de la retirada, igual que tests/quitar-app-rust.test.mjs.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  T0,
  DIA,
  ORIGIN,
  SECRET,
  EDITOR,
  crearEnv,
  pedir,
  sesion,
  insertarToken,
  crearToken,
  paginaSubida,
  esDenegada,
  filaToken,
  enviarRevocar,
  mockGitHub,
  pasarPorLogin,
  sesionDeRespuesta,
} from "./fixtures/subida-2.mjs";
import { crearD1, archivosMigracion } from "./fixtures/d1-sqlite.mjs";

const raiz = fileURLToPath(new URL("../", import.meta.url));
const leer = (rel) => readFileSync(join(raiz, rel), "utf8").replace(/\r\n/g, "\n");
const existe = (rel) => existsSync(join(raiz, rel));

const realFetch = globalThis.fetch;
const sinRed = async (input) => {
  throw new Error(`fetch inesperado: ${typeof input === "string" ? input : input.url}`);
};
beforeEach(() => {
  mock.timers.enable({ apis: ["Date"], now: T0 });
  globalThis.fetch = sinRed;
});
afterEach(() => {
  mock.timers.reset();
  globalThis.fetch = realFetch;
});

// Lo que se retira.
const PREFIJO_RETIRADO = "vtd_";
const RUTAS_RETIRADAS = ["/auth/app/iniciar", "/auth/app/autorizar", "/auth/app/canje", "/auth/app/dispositivos"];
// Lo que se conserva.
const REVOCAR_PROPIO = "/auth/app/revocar";
const PAGINA = "/auth/dispositivos";
// Ruta que nunca existió bajo el mismo prefijo: la referencia de «responde como una ruta inexistente».
const INEXISTENTE = "/auth/app/nueva";

const JSON_CT = { "content-type": "application/json" };
const MIEMBRO = { miembro: 200, estado: "active" };
const tokenSubidaDesconocido = () => `vts_${randomBytes(32).toString("base64url")}`;
// Una fila viva como las que emitía el flujo retirado: tipo `dispositivo`, alcance `completo`.
const filaRetirada = (env, login = "ana", nombre = "PC de Ana") =>
  insertarToken(env, { login, prefijo: PREFIJO_RETIRADO, tipo: "dispositivo", alcance: "completo", plataforma: "windows", nombre });

// ---------- Criterio 1: las cuatro rutas responden como una ruta inexistente ----------

test("c1 · las rutas retiradas responden como una ruta inexistente: con sesión se sirve el asset, sin sesión 302 al login", async () => {
  const query = "?challenge=" + "A".repeat(43) + "&state=" + "B".repeat(22) + "&nombre=PC&plataforma=windows";
  for (const ruta of RUTAS_RETIRADAS) {
    for (const path of [ruta, `${ruta}/`, `${ruta}${query}`]) {
      for (const method of ["GET", "POST"]) {
        const cuerpo = method === "POST" ? { headers: { ...JSON_CT, origin: ORIGIN }, body: JSON.stringify({ code: "x", verifier: "y" }) } : {};
        const que = `${method} ${path}`;

        // Sin sesión: lo mismo que la ruta inexistente (302 al login con next = la ruta pedida).
        const { env } = crearEnv();
        const ref = await pedir(INEXISTENTE, { env, method, ...cuerpo });
        const sin = await pedir(path, { env, method, ...cuerpo });
        assert.equal(sin.status, ref.status, `${que} sin sesión: mismo estado que ${INEXISTENTE}`);
        assert.equal(sin.status, 302, `${que} sin sesión`);
        assert.equal(sin.headers.get("location"), `/auth/login?next=${encodeURIComponent(path)}`, `${que}: al login y de vuelta a la misma ruta`);

        // Con sesión: pasa al contenido (ASSETS), como cualquier ruta que el Worker no maneja.
        const conSesion = crearEnv();
        const res = await pedir(path, { env: conSesion.env, method, cookie: sesion("ana"), ...cuerpo });
        assert.equal(res.status, 200, `${que} con sesión`);
        assert.equal(conSesion.llamadas.length, 1, `${que} con sesión: lo sirve ASSETS, no una página del Worker`);
        assert.equal(await res.text(), "<h1>asset</h1>");
      }
    }
  }
});

test("c1 · con un token de subida, las rutas retiradas dan el 403 de la puerta, como cualquier ruta fuera de la lista blanca", async () => {
  const { env, llamadas } = crearEnv();
  const { token } = insertarToken(env, { login: EDITOR });
  await esDenegada(await pedir(INEXISTENTE, { env, bearer: token }), `referencia ${INEXISTENTE}`);
  for (const ruta of RUTAS_RETIRADAS) {
    for (const method of ["GET", "POST"]) {
      const cuerpo = method === "POST" ? { headers: JSON_CT, body: JSON.stringify({ code: "x", verifier: "y" }) } : {};
      await esDenegada(await pedir(ruta, { env, method, bearer: token, ...cuerpo }), `${method} ${ruta} con vts_`);
    }
  }
  assert.equal(llamadas.length, 0);
  assert.equal((await pedir("/auth/me", { env, bearer: token })).status, 200, "el token sigue vivo");
});

// ---------- Criterio 2: el prefijo retirado no autentica en ninguna ruta ----------

test("c2 · un token del prefijo retirado con fila viva da 401 en lectura, escritura, /auth/me y /api/admin*, sin tocar D1", async () => {
  const { env, llamadas } = crearEnv({ ADMIN_USERS: "jefe" });
  const viejo = filaRetirada(env, "jefe", "PC de Jefe");
  const referencia = tokenSubidaDesconocido();
  const q = new URLSearchParams({ proyecto: "uuv", disciplina: "electronica", id: "3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a90", nombre: "placa.png" }).toString();
  const casos = [
    ["GET", "/auth/me", {}],
    ["GET", "/uuv/", {}],
    ["GET", "/api/hardware/?proyecto=uuv&disciplina=electronica", {}],
    ["GET", `/api/comentarios/?pagina=${encodeURIComponent("/uuv/arquitectura/")}`, {}],
    ["POST", "/api/comentarios/", { headers: JSON_CT, body: JSON.stringify({ pagina: "/uuv/arquitectura/", tipo: "duda", texto: "hola" }) }],
    ["POST", `/api/archivos/?${q}`, { headers: { "content-type": "application/octet-stream" }, body: new Uint8Array([1, 2, 3]) }],
    ["GET", "/api/admin/roles", {}],
    ["GET", "/api/admin/proyectos", {}],
    ["GET", "/admin/", {}],
    ["POST", REVOCAR_PROPIO, {}],
  ];
  for (const [method, path, extra] of casos) {
    const antes = env.DB.stats.sql.length;
    const res = await pedir(path, { env, method, bearer: viejo.token, ...extra });
    assert.equal(res.status, 401, `${method} ${path}: el prefijo retirado ya no es un token`);
    assert.equal(env.DB.stats.sql.length, antes, `${method} ${path}: sin forma de token no se consulta D1`);
    assert.match(res.headers.get("www-authenticate") ?? "", /^Bearer/);
    assert.equal(res.headers.get("location"), null);
    const ref = await pedir(path, { env, method, bearer: referencia, ...extra });
    assert.equal(await res.text(), await ref.text(), `${method} ${path}: el mismo 401 que un token desconocido`);
  }
  assert.equal(llamadas.length, 0, "ningún asset se sirve");
  assert.ok(filaToken(env, viejo.id), "rechazarlo no borra la fila: eso lo hace la migración");

  // Sin binding DB, un token con esa forma tampoco es un token: 401, no el 503 de «no se pudo comprobar».
  const sinDb = crearEnv({ DB: undefined });
  assert.equal((await pedir("/auth/me", { env: sinDb.env, bearer: viejo.token })).status, 401);
});

test("c2 · resolverBearer y exigirSesion: el prefijo retirado es inválido; un vts_ sin pasar por la puerta no abre ninguna API", async () => {
  const { env } = crearEnv();
  const viejo = filaRetirada(env);
  const subida = insertarToken(env, { login: "ana" });
  const { resolverBearer } = await import("../lib/dispositivos-core.mjs");
  const { exigirSesion, HttpError } = await import("../lib/api-comun.mjs");
  const peticion = (token, path = "/api/nueva") => new Request(`${ORIGIN}${path}`, { headers: { authorization: `Bearer ${token}` } });

  assert.deepEqual(await resolverBearer(peticion(viejo.token), env), { estado: "invalido" });
  await assert.rejects(() => exigirSesion(peticion(viejo.token), { SESSION_SECRET: SECRET, DB: env.DB }), (e) => e instanceof HttpError && e.status === 401);
  // Todo Bearer válido pasa por la puerta: llamado directo, sin la marca de manejarLogin, 403 de alcance.
  await assert.rejects(
    () => exigirSesion(peticion(subida.token, "/api/comentarios/"), { SESSION_SECRET: SECRET, DB: env.DB }),
    (e) => e instanceof HttpError && e.status === 403 && e.extra?.codigo === "alcance",
  );
});

// ---------- Criterio 3: módulos y funciones retirados ----------

test("c3 · no existen lib/app-paginas.mjs ni lib/limite-canje.mjs", () => {
  for (const p of ["lib/app-paginas.mjs", "lib/limite-canje.mjs"]) assert.ok(!existe(p), `${p} debe borrarse`);
});

test("c3 · dispositivos-core solo exporta lo del token de subida y lo compartido", async () => {
  const core = await import("../lib/dispositivos-core.mjs");
  for (const nombre of ["crearCodigo", "canjear", "contarCodigosVivos", "listarDispositivos", "PLATAFORMAS", "plataformaValida", "codigoBienFormado", "verifierBienFormado", "challengeBienFormado", "stateBienFormado"]) {
    assert.ok(!(nombre in core), `dispositivos-core no debe exportar ${nombre}`);
  }
  for (const nombre of ["resolverBearer", "validadaConBearer", "marcarPuerta", "pasoPuerta", "revocarPropio", "revocarDispositivo", "revocarTodos", "crearTokenSubida", "listarTokensSubida", "nombreValido", "MAX_TOKENS_SUBIDA"]) {
    assert.ok(nombre in core, `dispositivos-core conserva ${nombre}`);
  }
  const paginas = await import("../lib/dispositivos-paginas.mjs");
  for (const nombre of ["ETIQUETAS", "TEXTO_VACIO"]) assert.ok(!(nombre in paginas), `dispositivos-paginas no debe exportar ${nombre}`);
});

test("c3 · el código del Worker no nombra el prefijo, el esquema, las rutas ni la tabla de códigos retirados", () => {
  const RETIRADO = /vtd_|vanttec-docs:|codigos_app|canje|pkce|verifier|\/auth\/app\/(?:iniciar|autorizar|canje|dispositivos)\b/i;
  const fuentes = [
    ...readdirSync(join(raiz, "lib")).filter((f) => f.endsWith(".mjs")).map((f) => `lib/${f}`),
    ...readdirSync(join(raiz, "worker")).filter((f) => f.endsWith(".mjs")).map((f) => `worker/${f}`),
  ];
  const hallados = fuentes.filter((f) => RETIRADO.test(leer(f))).map((f) => `${f}: ${leer(f).match(RETIRADO)[0]}`);
  assert.deepEqual(hallados, []);
});

// ---------- Criterios 4 y 5: /auth/dispositivos solo con tokens de subida ----------

test("c4 · /auth/dispositivos ya no lista filas del flujo retirado ni habla de la app; quien no tiene tokens ve a quién van dirigidos", async () => {
  const { env, llamadas } = crearEnv();
  filaRetirada(env, "ana", "PC de Ana");
  const { res, html, doc, seccion, tokens, fuera } = await paginaSubida(env, sesion("ana"));
  assert.equal(res.status, 200);
  assert.equal(llamadas.length, 0);
  assert.ok(!html.includes("PC de Ana"), "una fila de tipo dispositivo no se pinta");
  assert.equal(fuera.length + tokens.length, 0, "ningún formulario de revocación");
  assert.equal(seccion, null, "ana no es editora ni tiene tokens de subida: sin la sección");
  const texto = doc.querySelector("main").textContent.replace(/\s+/g, " ");
  assert.doesNotMatch(texto, /\bapp\b|desde la app|Ningún dispositivo/i, "ningún texto de la app retirada");
  assert.match(texto, /tokens de subida/i, "explica qué hay en esta página");
  assert.match(texto, /editores de hardware/i, "y para quién son");
  assert.ok(!html.includes("vanttec-docs:"));
});

test("c4 · a un editor con una fila retirada y un token de subida, la página solo le ofrece revocar el token de subida", async () => {
  const { env } = crearEnv();
  const viejo = filaRetirada(env, EDITOR, "PC de casa");
  const subida = insertarToken(env, { login: EDITOR, nombre: "CLI del taller" });
  const { html, seccion, tokens, fuera } = await paginaSubida(env, sesion(EDITOR));
  assert.ok(seccion, "sigue la sección «Tokens de subida»");
  assert.deepEqual(tokens.map((t) => t.id), [subida.id]);
  assert.equal(fuera.length, 0, "fuera de la sección no hay ninguna lista");
  assert.ok(!html.includes("PC de casa") && !html.includes(viejo.id));
});

test("c4 · htmlDispositivos(csrf, subida): ya no recibe una lista de dispositivos", async () => {
  const { htmlDispositivos } = await import("../lib/dispositivos-paginas.mjs");
  const html = htmlDispositivos("c", { tokens: [{ id: "a".repeat(16), nombre: "CLI", creado: T0, ultimoUso: null, expira: T0 + 30 * DIA }], crear: null });
  assert.match(html, /Tokens de subida/);
  assert.match(html, /CLI/);
  assert.match(html, /href="\/"/, "con el enlace de vuelta al portal");
});

// ---------- Criterio 6: el ciclo del token de subida que usa la CLI no cambia (conservación) ----------

test("c6 · ciclo de la CLI: crear en /auth/dispositivos, usar en /auth/me y /api/archivos, revocar por POST /auth/app/revocar y por formulario", async () => {
  const { env } = crearEnv();
  const cookie = sesion(EDITOR);
  const { token } = await crearToken(env, cookie, "CLI del taller");
  assert.match(token, /^vts_[A-Za-z0-9_-]{43}$/);

  const me = await pedir("/auth/me", { env, bearer: token });
  assert.equal(me.status, 200);
  assert.deepEqual(await me.json(), { login: EDITOR });
  const cap = await pedir("/api/archivos/?capacidades=1", { env, bearer: token });
  assert.equal(cap.status, 200);
  assert.deepEqual(await cap.json(), { subida: "directa" });

  // Fuera de la lista blanca: el 403 de la puerta.
  await esDenegada(await pedir("/uuv/", { env, bearer: token }), "página del portal con vts_");
  await esDenegada(await pedir(`/api/comentarios/?pagina=${encodeURIComponent("/uuv/arquitectura/")}`, { env, bearer: token }), "comentarios con vts_");
  await esDenegada(await pedir(REVOCAR_PROPIO, { env, bearer: token }), "GET /auth/app/revocar con vts_");

  // Revocación como la hace la CLI: sin Origin, sin cuerpo, sin Content-Type.
  const rev = await pedir(REVOCAR_PROPIO, { env, method: "POST", bearer: token });
  assert.equal(rev.status, 200);
  assert.deepEqual(await rev.json(), { ok: true });
  assert.equal((await pedir("/auth/me", { env, bearer: token })).status, 401, "revocado al momento");

  // Y por formulario desde la página.
  const otro = await crearToken(env, cookie, "CLI del portátil");
  const { tokens } = await paginaSubida(env, cookie);
  assert.equal(tokens.length, 1);
  const form = await enviarRevocar(env, { cookie, campos: { id: tokens[0].id, csrf: tokens[0].csrf } });
  assert.equal(form.status, 303);
  assert.equal(form.headers.get("location"), PAGINA);
  assert.equal((await pedir("/auth/me", { env, bearer: otro.token })).status, 401);
});

test("c6 · POST /auth/app/revocar sin Bearer: 401 JSON «Token requerido», también con una cookie válida", async () => {
  const { env } = crearEnv();
  for (const cookie of [undefined, sesion("ana")]) {
    const res = await pedir(REVOCAR_PROPIO, { env, method: "POST", cookie });
    assert.equal(res.status, 401);
    assert.match(res.headers.get("content-type") ?? "", /application\/json/);
    assert.match(res.headers.get("www-authenticate") ?? "", /^Bearer/);
    assert.equal(res.headers.get("location"), null);
    assert.deepEqual(await res.json(), { error: "Token requerido" });
  }
});

// ---------- Criterio 7: ningún Bearer entra en /admin* ni /api/admin* ----------

test("c7 · un token de subida de un admin no entra en /admin* ni /api/admin*: 403 de la puerta, sin asset", async () => {
  const { env, llamadas } = crearEnv({ ADMIN_USERS: "jefe" });
  const { token } = insertarToken(env, { login: "jefe" });
  for (const path of ["/admin", "/admin/", "/admin/proyectos/", "/api/admin/roles", "/api/admin/proyectos", "/api/admin/proyectos/publicar", "/API/Admin/roles"]) {
    await esDenegada(await pedir(path, { env, bearer: token }), `${path} con vts_ de admin`);
  }
  assert.equal(llamadas.length, 0);
  // Con su cookie, el admin sí entra (la regla de /admin* no cambia).
  assert.equal((await pedir("/api/admin/roles", { env, cookie: sesion("jefe") })).status, 200);
});

// ---------- Criterio 8: la cookie de sesión no cambia ----------

test("c8 · cookie docs_session: nombre, atributos, vida, carga e iat iguales; logout la borra con los mismos atributos", async () => {
  const { env } = crearEnv();
  const login = await pedir("/auth/login?next=%2Fuuv%2F", { env });
  assert.equal(login.status, 302);
  const estado = login.headers.getSetCookie().find((c) => c.startsWith("oauth_state="));
  assert.match(estado ?? "", /^oauth_state=[^;]+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=600$/);

  const res = await pasarPorLogin(env, "/auth/login?next=%2Fuuv%2F", { login: "ana", ...MIEMBRO });
  globalThis.fetch = sinRed;
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/uuv/");
  const lineas = res.headers.getSetCookie();
  assert.equal(lineas.length, 2, "la sesión y el borrado de oauth_state");
  assert.match(lineas.find((c) => c.startsWith("docs_session=")) ?? "", /^docs_session=[A-Za-z0-9_%-]+\.[A-Za-z0-9_-]+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800$/);
  assert.ok(lineas.includes("oauth_state=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0"));
  const nueva = sesionDeRespuesta(res);
  assert.deepEqual(nueva.carga, { login: "ana", exp: T0 + 7 * DIA, iat: T0 });

  const { COOKIE, verify } = await import("../lib/sesion.mjs");
  assert.equal(COOKIE, "docs_session");
  const valor = decodeURIComponent(nueva.cookie.slice("docs_session=".length));
  assert.deepEqual(await verify(valor, SECRET), { login: "ana", exp: T0 + 7 * DIA, iat: T0 });
  assert.equal((await pedir("/auth/me", { env, cookie: nueva.cookie })).status, 200);

  const salir = await pedir("/auth/logout", { env, cookie: nueva.cookie });
  assert.equal(salir.status, 302);
  assert.equal(salir.headers.get("location"), "/auth/signed-out");
  assert.deepEqual(salir.headers.getSetCookie(), ["docs_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0"]);
});

// ---------- Criterio 9: límite de escrituras de siempre (sin el del flujo retirado) ----------

test("c9 · limitar (com, hw) cuenta por <prefijo>:rl:<login> y no toca claves ajenas", async () => {
  const { clienteD1 } = await import("../lib/almacen-d1.mjs");
  const { limitar, HttpError } = await import("../lib/api-comun.mjs");
  const db = crearD1();
  db.sqlite.prepare("INSERT INTO claves (k, tipo, v, exp) VALUES ('com:rl:otro', 'string', '3', ?)").run(T0 - 1);
  const almacen = clienteD1(db);
  for (const prefijo of ["com", "hw"]) {
    for (let i = 0; i < 10; i++) await limitar(almacen, prefijo, "Ana");
    await assert.rejects(() => limitar(almacen, prefijo, "Ana"), (e) => e instanceof HttpError && e.status === 429 && Number(e.headers["retry-after"]) === 60);
    const fila = db.sqlite.prepare("SELECT v, exp FROM claves WHERE k = ?").get(`${prefijo}:rl:ana`);
    assert.equal(Number(fila.v), 11);
    assert.equal(Number(fila.exp), T0 + 60_000);
  }
  assert.deepEqual(db.sqlite.prepare("SELECT k FROM claves ORDER BY k").all().map((f) => f.k), ["com:rl:ana", "com:rl:otro", "hw:rl:ana"]);
});

// ---------- Criterios 10 a 12: migración 0007 ----------

const HUELLAS = {
  "0001_almacen.sql": "de3c0e00b1d2f116c29c6e999624be4c9dafe359d3d69c5d105eb205c8496d5b",
  "0002_tokens.sql": "1f8efca2eabb7351f97fccfe069a313193b8873a63643c348211d9b17c6f8d06",
  "0003_roles.sql": "4df2d2660d0921e450114a1a8dd59947fcd4000da16a931e2b52308fb4c175c7",
  "0004_proyectos.sql": "5c39649f45680e4122b5274ec67b4c0b3e7263bac7b907b34c791dcfa9297076",
  "0005_auditoria.sql": "38e6fe3412d8a0a5875c7e9b41c0c4e6b5b2fc64bf72147e56bca1c27fa653b6",
  "0006_borrado.sql": "7acf34fc804d804b238e07b16da5a049efbfa034b8f3d56bb74557936a45b945",
};
// Huella de 0007 tal como se publicó (aparte de HUELLAS porque c11 aplica a mano solo las seis anteriores).
const HUELLA_0007 = "88aae292a4f856f8c431cae533760a39687bbd97047910a0e6f0369cf3c7f549";
const migracion0007 = () => archivosMigracion().filter((f) => f.startsWith("0007_"));

test("c10 · hay una sola migración 0007, sin DROP ni control de transacción, y las seis anteriores no cambian", () => {
  const nuevas = migracion0007();
  assert.equal(nuevas.length, 1, "falta migrations/0007_*.sql (una sola)");
  // Lote editor-global: después de 0007 solo puede venir 0008_editor_global.sql (índice de editores globales), y 0007
  // queda fijada por su huella para que añadir 0008 no permita reescribirla.
  assert.deepEqual(archivosMigracion(), [...Object.keys(HUELLAS), nuevas[0], "0008_editor_global.sql"], "0007 va justo antes de 0008_editor_global.sql, que es la última");
  assert.equal(nuevas[0], "0007_quitar_tokens_completos.sql");
  assert.equal(createHash("sha256").update(leer(`migrations/${nuevas[0]}`)).digest("hex"), HUELLA_0007, "migrations/0007 no se toca");
  const sql = leer(`migrations/${nuevas[0]}`);
  assert.doesNotMatch(sql, /\bDROP\b/i, "solo borra filas: las tablas se quedan");
  assert.doesNotMatch(sql, /\bBEGIN\b|\bCOMMIT\b|\bROLLBACK\b/i, "wrangler ya envuelve cada migración en una transacción");
  assert.doesNotMatch(sql, /vtd_|vanttec-docs:|\/auth\/app\//i, "sin rastros de lo retirado ni en los comentarios");
  for (const [f, huella] of Object.entries(HUELLAS)) {
    assert.equal(createHash("sha256").update(leer(`migrations/${f}`)).digest("hex"), huella, `migrations/${f} no se toca`);
  }
});

test("c11 · la migración borra los tokens de acceso completo, los códigos pendientes y los contadores del canje; los vts_ siguen funcionando", async () => {
  const [nueva] = migracion0007();
  assert.ok(nueva, "falta migrations/0007_*.sql");
  const db = crearD1({ migrar: false });
  for (const f of Object.keys(HUELLAS)) db.sqlite.exec(leer(`migrations/${f}`));
  const { env } = crearEnv({ DB: db });

  const viejoAna = filaRetirada(env, "ana", "PC de Ana");
  const viejoEditor = filaRetirada(env, EDITOR, "PC de casa");
  const raro = insertarToken(env, { login: "ana", prefijo: "vts_", tipo: "dispositivo", alcance: "subida" });
  const subidaAna = insertarToken(env, { login: "ana", nombre: "CLI de Ana" });
  const subidaEditor = insertarToken(env, { login: EDITOR, nombre: "CLI del taller" });
  const insertarCodigo = (hash, login) =>
    db.sqlite.prepare("INSERT INTO codigos_app (hash, login, challenge, nombre, plataforma, expira) VALUES (?, ?, ?, 'PC', 'windows', ?)").run(hash, login, "C".repeat(43), T0 + 60_000);
  insertarCodigo("a".repeat(64), "ana");
  insertarCodigo("b".repeat(64), EDITOR);
  const clave = (k, exp) => db.sqlite.prepare("INSERT INTO claves (k, tipo, v, exp) VALUES (?, 'string', '3', ?)").run(k, exp);
  clave("canje:rl:198.51.100.7", T0 + 60_000);
  clave("canje:rl:2001:db8:0:0::/64", T0 - 1);
  clave("com:rl:ana", T0 + 60_000);
  clave("hw:rl:cyuxsz", T0 + 60_000);
  const n = (sql) => Number(db.sqlite.prepare(sql).get().n);

  db.sqlite.exec(leer(`migrations/${nueva}`));

  for (const f of [viejoAna, viejoEditor, raro]) assert.equal(filaToken(env, f.id), undefined, "ninguna fila de tipo dispositivo o alcance completo queda");
  assert.equal(n("SELECT count(*) AS n FROM tokens WHERE tipo = 'dispositivo' OR alcance = 'completo'"), 0);
  assert.equal(n("SELECT count(*) AS n FROM codigos_app"), 0, "sin códigos pendientes");
  assert.equal(n("SELECT count(*) AS n FROM claves WHERE k LIKE 'canje:rl:%'"), 0, "sin contadores del canje");
  assert.deepEqual(db.sqlite.prepare("SELECT k FROM claves ORDER BY k").all().map((f) => f.k), ["com:rl:ana", "hw:rl:cyuxsz"], "las demás claves se quedan");
  assert.equal(n("SELECT count(*) AS n FROM tokens"), 2, "los dos tokens de subida se quedan");

  for (const [s, login] of [[subidaAna, "ana"], [subidaEditor, EDITOR]]) {
    const me = await pedir("/auth/me", { env, bearer: s.token });
    assert.equal(me.status, 200, `el vts_ de ${login} sigue autenticando`);
    assert.deepEqual(await me.json(), { login });
  }
  assert.equal((await pedir("/auth/me", { env, bearer: viejoAna.token })).status, 401);
  const { tokens } = await paginaSubida(env, sesion(EDITOR));
  assert.deepEqual(tokens.map((t) => t.id), [subidaEditor.id], "la página sigue listando el token de subida");
});

test("c12 · la migración es idempotente: dos veces seguidas, sobre una base con datos o vacía, no falla", () => {
  const [nueva] = migracion0007();
  assert.ok(nueva, "falta migrations/0007_*.sql");
  const sql = leer(`migrations/${nueva}`);
  // Base vacía con todas las migraciones (incluida la 0007): aplicarla otra vez no falla ni cambia nada.
  const vacia = crearD1();
  assert.doesNotThrow(() => vacia.sqlite.exec(sql));
  assert.doesNotThrow(() => vacia.sqlite.exec(sql));
  // Con un token de subida: dos pasadas lo dejan igual.
  const db = crearD1();
  db.sqlite
    .prepare("INSERT INTO tokens (hash, id, login, nombre, plataforma, tipo, alcance, creado, ultimo_uso, expira) VALUES (?, ?, 'ana', 'CLI', 'cli', 'subida', 'subida', ?, NULL, ?)")
    .run("f".repeat(64), "i".repeat(16), T0, T0 + 30 * DIA);
  db.sqlite.exec(sql);
  db.sqlite.exec(sql);
  assert.equal(Number(db.sqlite.prepare("SELECT count(*) AS n FROM tokens").get().n), 1);
});
