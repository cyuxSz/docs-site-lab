// Revocación de tokens de subida: revocar el propio token por POST /auth/app/revocar, revocar todos los de un login
// cuando pierde el acceso y rutas de navegador con Bearer.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import {
  T0,
  ORIGIN,
  PAGINA,
  REVOCAR,
  FORM,
  API_REVOCAR,
  crearEnv,
  cargarCore,
  cargarWorker,
  pedir,
  insertarToken,
  esDenegada,
  sesion,
  sha256hex,
  tokenFalso,
  filasTokens,
  mockGitHub,
  callback,
  conConsola,
} from "./fixtures/subida.mjs";

const realFetch = globalThis.fetch;
beforeEach(() => {
  mock.timers.enable({ apis: ["Date"], now: T0 });
  globalThis.fetch = async (input) => {
    throw new Error(`fetch inesperado: ${typeof input === "string" ? input : input.url}`);
  };
});
afterEach(() => {
  mock.timers.reset();
  globalThis.fetch = realFetch;
});

const esJson = (res) => assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
const vivo = async (env, token) => (await pedir("/auth/me", { env, bearer: token })).status === 200;

// ---------- Core: revocar todos ----------

test("core: revocarTodos borra todos los tokens del login (sin distinguir mayúsculas) y ninguno ajeno", async () => {
  const { env } = crearEnv();
  const a1 = insertarToken(env, { login: "Ana", nombre: "PC de Ana" });
  const a2 = insertarToken(env, { login: "ana", nombre: "Portátil" });
  const b = insertarToken(env, { login: "beto", nombre: "PC de Beto" });
  const { revocarTodos, listarTokensSubida } = await cargarCore();
  assert.equal(typeof revocarTodos, "function", "lib/dispositivos-core.mjs debe exportar revocarTodos(db, login)");

  assert.equal(await revocarTodos(env.DB, "ANA"), 2, "devuelve cuántos borró");
  assert.equal(await vivo(env, a1.token), false);
  assert.equal(await vivo(env, a2.token), false);
  assert.equal(await vivo(env, b.token), true, "el token de otro login sigue vivo");
  assert.deepEqual(await listarTokensSubida(env.DB, "ana"), []);
  assert.equal((await listarTokensSubida(env.DB, "beto")).length, 1);

  assert.equal(await revocarTodos(env.DB, "ana"), 0, "repetirlo no borra nada");
  for (const malo of ["", undefined, null, 7, "%", "a%"]) assert.equal(await revocarTodos(env.DB, malo), 0, `login ${JSON.stringify(malo)}`);
  assert.equal(await vivo(env, b.token), true, "un login vacío o con comodines no borra nada");
});

test("api: /auth/app/revocar exige Bearer (401 JSON sin redirigir, también con cookie válida)", async () => {
  const { env, llamadas } = crearEnv();
  const { token } = insertarToken(env, { login: "ana" });
  for (const cookie of [undefined, sesion("ana")]) {
    const res = await pedir(API_REVOCAR, { env, method: "POST", cookie });
    assert.equal(res.status, 401, `POST ${API_REVOCAR} ${cookie ? "con cookie" : "sin credenciales"}`);
    esJson(res);
    assert.deepEqual(await res.json(), { error: "Token requerido" });
    assert.match(res.headers.get("www-authenticate") ?? "", /^Bearer/);
    assert.equal(res.headers.get("location"), null);
  }
  // Un token desconocido recibe el 401 genérico.
  const falso = await pedir(API_REVOCAR, { env, method: "POST", bearer: tokenFalso() });
  assert.equal(falso.status, 401);
  assert.deepEqual(await falso.json(), { error: "Token inválido" });
  assert.equal(await vivo(env, token), true, "nada de lo anterior revoca");
  assert.equal(llamadas.length, 0, "esta ruta no sirve un asset");
});

test("api: un GET (o cualquier método que no sea POST) a /auth/app/revocar no revoca: lo corta la puerta con 403 alcance", async () => {
  const { env } = crearEnv();
  const { token } = insertarToken(env, { login: "ana" });
  for (const method of ["GET", "PUT", "DELETE", "OPTIONS"]) {
    await esDenegada(await pedir(API_REVOCAR, { env, method, bearer: token }), `${method} ${API_REVOCAR}`);
  }
  assert.equal(await vivo(env, token), true, "un GET a /auth/app/revocar no revoca");
});

// ---------- POST /auth/app/revocar (Bearer) ----------

test("api: POST /auth/app/revocar borra solo el token de la petición; la siguiente petición con él da 401", async () => {
  const { env } = crearEnv();
  const a1 = insertarToken(env, { login: "ana", nombre: "PC de Ana" });
  const a2 = insertarToken(env, { login: "ana", nombre: "Portátil" });
  const b = insertarToken(env, { login: "beto" });
  const { listarTokensSubida } = await cargarCore();

  // El cuerpo se ignora: un id ajeno en el cuerpo o en la query no cambia qué se revoca.
  const idAjeno = b.id;
  const idHermano = a2.id;
  const res = await pedir(`${API_REVOCAR}?id=${idAjeno}`, { env, method: "POST", bearer: a1.token, headers: { "content-type": "application/json" }, body: JSON.stringify({ id: idHermano, login: "beto" }) });
  assert.equal(res.status, 200);
  esJson(res);
  assert.deepEqual(await res.json(), { ok: true });
  assert.match(res.headers.get("cache-control") ?? "", /no-store/);
  assert.equal(res.headers.get("set-cookie"), null);

  const despues = await pedir("/auth/me", { env, bearer: a1.token });
  assert.equal(despues.status, 401);
  assert.deepEqual(await despues.json(), { error: "Token inválido" });
  assert.equal(await vivo(env, a2.token), true, "otro token del mismo login sigue vivo");
  assert.equal(await vivo(env, b.token), true, "el de otro login también");
  assert.deepEqual((await listarTokensSubida(env.DB, "ana")).map((t) => t.nombre), ["Portátil"]);

  // Repetir con el token ya revocado: 401 genérico, sin distinguir «ya revocado» de «nunca existió».
  const otraVez = await pedir(API_REVOCAR, { env, method: "POST", bearer: a1.token });
  assert.equal(otraVez.status, 401);
  assert.deepEqual(await otraVez.json(), { error: "Token inválido" });
});

test("api: POST /auth/app/revocar no exige Origin, pero un Origin ajeno se rechaza (403) sin revocar", async () => {
  const { env } = crearEnv();
  const { token } = insertarToken(env, { login: "ana" });
  for (const origin of ["https://evil.example", "x-cliente://localhost", "null"]) {
    const res = await pedir(API_REVOCAR, { env, method: "POST", bearer: token, headers: { origin } });
    assert.equal(res.status, 403, origin);
    esJson(res);
  }
  assert.equal(await vivo(env, token), true);
  assert.equal((await pedir(API_REVOCAR, { env, method: "POST", bearer: token, headers: { origin: ORIGIN } })).status, 200, "con el Origin propio sí");
  assert.equal(await vivo(env, token), false);
});

test("api: sin binding DB o con D1 caído → 503 JSON sin detalles; el token no sale en logs ni en respuestas", async () => {
  const { env } = crearEnv();
  const { token } = insertarToken(env, { login: "ana" });
  const sinDb = await pedir(API_REVOCAR, { env: { ...env, DB: undefined }, method: "POST", bearer: token });
  assert.equal(sinDb.status, 503);
  esJson(sinDb);

  // D1 responde a la lectura del Bearer y falla después (al borrar).
  const real = env.DB;
  let n = 0;
  const roto = {
    prepare(sql) {
      if (n++ === 0) return real.prepare(sql);
      throw new Error("D1_ERROR: tabla secreta tokens");
    },
    batch() {
      throw new Error("D1_ERROR: tabla secreta tokens");
    },
  };
  const salida = await conConsola(async () => {
    n = 0;
    const res = await pedir(API_REVOCAR, { env: { ...env, DB: roto }, method: "POST", bearer: token });
    assert.equal(res.status, 503, `POST ${API_REVOCAR}`);
    esJson(res);
    const texto = await res.text();
    assert.ok(!/D1_ERROR|secreta/.test(texto), "sin el mensaje de D1");
    assert.ok(!texto.includes(token));
  });
  assert.ok(!salida.includes(token) && !salida.includes(sha256hex(token)), "ni el token ni su hash aparecen en console.*");
  assert.equal(await vivo(env, token), true, "si falló el borrado, el token sigue vivo y el cliente lo sabe por el 503");
});

// ---------- Revocar todos los tokens de un login que pierde el acceso ----------

test("callback: si GitHub confirma que el login ya no tiene acceso, se revocan todos sus tokens", async () => {
  const { env } = crearEnv();
  const a1 = insertarToken(env, { login: "ana", nombre: "PC de Ana" });
  const a2 = insertarToken(env, { login: "ana", nombre: "Portátil" });
  const b = insertarToken(env, { login: "beto" });

  mockGitHub({ login: "Ana", miembro: 404, publico: 404 });
  const res = await callback(env);
  assert.equal(res.status, 403, "la página de «Sin acceso» de siempre");
  assert.match(await res.text(), /github\.com\/orgs\/vanttec\/people/);
  assert.equal(res.headers.get("set-cookie"), null);

  globalThis.fetch = realFetch;
  assert.equal(await vivo(env, a1.token), false);
  assert.equal(await vivo(env, a2.token), false);
  assert.equal(await vivo(env, b.token), true, "los tokens de otro login no se tocan");
  assert.deepEqual(filasTokens(env).map((f) => f.login), ["beto"]);
});

test("callback: un fallo de GitHub (5xx) no revoca nada; un login con acceso tampoco", async () => {
  const { env } = crearEnv();
  const a = insertarToken(env, { login: "ana" });

  for (const estados of [
    { miembro: 500, publico: 500 },
    { miembro: 502, publico: 404 },
    { miembro: 404, publico: 503 },
  ]) {
    mockGitHub({ login: "ana", ...estados });
    const res = await callback(env);
    assert.equal(res.status, 403, "sin confirmación de acceso no se entra, como hoy");
    assert.equal(filasTokens(env).length, 1, `con ${JSON.stringify(estados)} no se sabe si perdió el acceso: no se revoca`);
  }

  mockGitHub({ login: "ana", miembro: 200 });
  assert.equal((await callback(env)).status, 302);
  const { env: envLista } = crearEnv({ ALLOWED_USERS: "ana", DB: env.DB });
  mockGitHub({ login: "ana", miembro: 404, publico: 404 });
  assert.equal((await callback(envLista)).status, 302, "ALLOWED_USERS deja pasar");
  globalThis.fetch = realFetch;
  assert.equal(await vivo(env, a.token), true);
});

test("callback: si la revocación falla (D1 caído o sin binding), la respuesta sigue siendo el 403 de siempre", async () => {
  const { env } = crearEnv();
  const roto = {
    prepare() {
      throw new Error("D1_ERROR: caído");
    },
    batch() {
      throw new Error("D1_ERROR: caído");
    },
  };
  for (const DB of [roto, undefined]) {
    mockGitHub({ login: "ana", miembro: 404, publico: 404 });
    const res = await callback({ ...env, DB });
    assert.equal(res.status, 403);
    const html = await res.text();
    assert.match(html, /@ana/);
    assert.ok(!html.includes("D1_ERROR"));
  }
});

// ---------- No revocar sin motivo ----------

test("callback: un 403 de la membresía es «incierto» — no revoca nada, y la página 403 de «Sin acceso» no cambia", async () => {
  const { env } = crearEnv();
  const a1 = insertarToken(env, { login: "ana", nombre: "PC de Ana" });
  const a2 = insertarToken(env, { login: "ana", nombre: "Portátil" });

  // GitHub responde 403 también por límite de tasa (primario o secundario) y cuando la org restringe la OAuth App:
  // con un 403 no se sabe si la persona perdió el acceso, responda lo que responda la consulta pública.
  for (const publico of [404, 403, 429, 500]) {
    mockGitHub({ login: "Ana", miembro: 403, publico });
    const res = await callback(env);
    assert.equal(res.status, 403, `membresía 403 + pública ${publico}: no se entra, como hoy`);
    const html = await res.text();
    assert.match(html, /@Ana/);
    assert.match(html, /github\.com\/orgs\/vanttec\/people/, "la misma página de «Sin acceso» de siempre");
    assert.equal(res.headers.get("set-cookie"), null, "sin cookie de sesión");
    assert.equal(filasTokens(env).length, 2, `membresía 403 + pública ${publico}: no se revoca ningún token`);
  }
  globalThis.fetch = realFetch;
  assert.equal(await vivo(env, a1.token), true);
  assert.equal(await vivo(env, a2.token), true);
});

test("callback: guarda — la negativa concluyente sigue revocando (membresía 404 o 200 no activa, y pública exactamente 404)", async () => {
  for (const caso of [
    { miembro: 404, publico: 404 },
    { miembro: 200, estado: "pending", publico: 404 },
  ]) {
    const { env } = crearEnv();
    insertarToken(env, { login: "ana" });
    insertarToken(env, { login: "beto" });
    mockGitHub({ login: "ana", ...caso });
    assert.equal((await callback(env)).status, 403, JSON.stringify(caso));
    assert.deepEqual(filasTokens(env).map((f) => f.login), ["beto"], `${JSON.stringify(caso)}: se revocan los tokens de ana y solo esos`);
  }
  // La consulta pública tiene que responder exactamente 404: cualquier otra cosa deja la pregunta sin contestar.
  for (const caso of [
    { miembro: 404, publico: 403 },
    { miembro: 404, publico: 429 },
    { miembro: 200, estado: "pending", publico: 403 },
    { miembro: 401, publico: 404 },
    { miembro: 429, publico: 404 },
  ]) {
    const { env } = crearEnv();
    insertarToken(env, { login: "ana" });
    mockGitHub({ login: "ana", ...caso });
    assert.equal((await callback(env)).status, 403, JSON.stringify(caso));
    assert.equal(filasTokens(env).length, 1, `${JSON.stringify(caso)}: no se revoca`);
  }
});

test("callback: sin ALLOWED_ORG, un login fuera de ALLOWED_USERS recibe el 403 de siempre y conserva sus tokens", async () => {
  for (const extra of [{ ALLOWED_ORG: "" }, { ALLOWED_ORG: undefined }, { ALLOWED_ORG: "", ALLOWED_USERS: "beto, carla" }]) {
    const { env } = crearEnv(extra);
    const a = insertarToken(env, { login: "ana" });
    const vistas = mockGitHub({ login: "ana", miembro: 404, publico: 404 });
    const res = await callback(env);
    assert.equal(res.status, 403, `${JSON.stringify(extra)}: el acceso se niega igual que hoy`);
    const html = await res.text();
    assert.match(html, /@ana no está en la lista de acceso/, "la misma página de siempre");
    assert.equal(res.headers.get("set-cookie"), null);
    assert.ok(!vistas.some((u) => u.includes("/memberships/") || u.includes("/public_members/")), "sin organización no se consulta ninguna membresía");
    // Un error de configuración del operador (quitar ALLOWED_ORG) no puede borrar tokens.
    assert.equal(filasTokens(env).length, 1, `${JSON.stringify(extra)}: sin organización configurada no se revoca nada`);
    globalThis.fetch = realFetch;
    assert.equal(await vivo(env, a.token), true);
  }
});

// Hace que la petición `req` deje de constar como identificada: el hash que el core guarda por petición (el WeakMap
// `validadas` de lib/dispositivos-core.mjs, Request → hash) deja de encontrarse, como pasaría si un refactor envolviera
// la petición con `new Request` entre resolverBearer y revocarPropio. No toca la caché del resultado de resolverBearer
// (su valor es una promesa, no un string), así que la credencial sigue resolviéndose como «ok».
async function sinIdentificar(req, fn) {
  const { get, has } = WeakMap.prototype;
  const esHash = (mapa, k) => k === req && typeof get.call(mapa, k) === "string";
  WeakMap.prototype.get = function (k) {
    return esHash(this, k) ? undefined : get.call(this, k);
  };
  WeakMap.prototype.has = function (k) {
    return esHash(this, k) ? false : has.call(this, k);
  };
  try {
    return await fn();
  } finally {
    WeakMap.prototype.get = get;
    WeakMap.prototype.has = has;
  }
}
const peticionRevocar = (token) => new Request(`${ORIGIN}${API_REVOCAR}`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
// D1 que pierde las filas de tokens justo antes del DELETE: la fila «ya no estaba» cuando llega la revocación.
const d1QueYaNoTieneLaFila = (real) => ({
  ...real,
  sqlite: real.sqlite,
  batch: (...a) => real.batch(...a),
  prepare(sql) {
    if (/^\s*DELETE\s+FROM\s+tokens\b/i.test(sql)) real.sqlite.prepare("DELETE FROM tokens").run();
    return real.prepare(sql);
  },
});

test("core: revocarPropio distingue «revocado», «ya-revocado» y «no-identificado»", async () => {
  const { resolverBearer, revocarPropio } = await cargarCore();

  // Petición identificada y fila presente.
  const { env } = crearEnv();
  const { token } = insertarToken(env, { login: "ana" });
  const req = peticionRevocar(token);
  assert.equal((await resolverBearer(req, env)).estado, "ok");
  assert.equal(await revocarPropio(req, env), "revocado");
  assert.equal(filasTokens(env).length, 0);
  // Misma petición otra vez: sigue identificada, pero la fila ya no existe.
  assert.equal(await revocarPropio(req, env), "ya-revocado");

  // Petición con un Bearer vivo que NO pasó por resolverBearer: no se sabe qué token es y no se toca D1.
  const { env: env2 } = crearEnv();
  const otro = insertarToken(env2, { login: "ana" });
  assert.equal(await revocarPropio(peticionRevocar(otro.token), env2), "no-identificado");
  assert.equal(filasTokens(env2).length, 1, "sin identificar el token no se borra nada");
  // Lo mismo si la petición pasó por resolverBearer pero dejó de constar como validada.
  const req2 = peticionRevocar(otro.token);
  assert.equal((await resolverBearer(req2, env2)).estado, "ok");
  assert.equal(await sinIdentificar(req2, () => revocarPropio(req2, env2)), "no-identificado");
  assert.equal(filasTokens(env2).length, 1);
});

test("api: POST /auth/app/revocar responde 503 JSON (nunca ok:true) si no pudo identificar el token de la petición", async () => {
  const { env } = crearEnv();
  const { token } = insertarToken(env, { login: "ana" });
  const worker = await cargarWorker();
  const enviar = async (req) => {
    let res;
    const salida = await conConsola(async () => {
      res = await sinIdentificar(req, () => worker.fetch(req, env, { waitUntil() {}, passThroughOnException() {} }));
    });
    return { res, salida };
  };

  // Sin Origin, la regla de Origin (que también mira si la petición se validó con Bearer) puede cortar antes con su
  // 403: vale cualquier error, pero nunca un 2xx ni ok:true.
  const sinOrigin = await enviar(peticionRevocar(token));
  assert.ok([403, 503].includes(sinOrigin.res.status), `sin Origin: 403 o 503, no ${sinOrigin.res.status}`);
  esJson(sinOrigin.res);
  assert.ok(!("ok" in (await sinOrigin.res.json())));

  // Con el Origin propio la regla de Origin no corta: es el caso que hoy responde ok:true con el token vivo.
  const req = peticionRevocar(token);
  req.headers.set("origin", ORIGIN);
  const { res, salida } = await enviar(req);
  assert.equal(filasTokens(env).length, 1, "condición del test: sin identificar el token no se borra nada");
  assert.equal(res.status, 503, "el token sigue vivo: el cliente no puede recibir ok:true");
  esJson(res);
  assert.match(res.headers.get("cache-control") ?? "", /no-store/);
  assert.equal(res.headers.get("set-cookie"), null);
  const texto = await res.text();
  const json = JSON.parse(texto);
  assert.deepEqual(Object.keys(json), ["error"], "solo un mensaje genérico, sin ok ni detalles");
  assert.equal(typeof json.error, "string");
  for (const secreto of [token, sha256hex(token), "validadas", "WeakMap", "hash"]) {
    assert.ok(!texto.includes(secreto) && !salida.includes(secreto), `sin «${secreto.slice(0, 12)}» en la respuesta ni en console.*`);
  }
  assert.equal(await vivo(env, token), true, "el token sigue vivo y el cliente lo sabe por el 503");
});

test("api: guarda — POST /auth/app/revocar sigue respondiendo ok:true si el token estaba identificado y la fila ya no existía", async () => {
  const { env } = crearEnv();
  const { token } = insertarToken(env, { login: "ana" });
  const res = await pedir(API_REVOCAR, { env: { ...env, DB: d1QueYaNoTieneLaFila(env.DB) }, method: "POST", bearer: token });
  assert.equal(res.status, 200, "revocar es idempotente: el token ya estaba fuera");
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(filasTokens(env).length, 0);
});

// ---------- Rutas de navegador con Bearer ----------

test("bearer: las rutas de navegador responden 403 alcance con un token válido (ni OAuth, ni cookies, ni HTML)", async () => {
  const { env, llamadas } = crearEnv();
  const { token, id } = insertarToken(env, { login: "ana" });
  const casos = [
    ["GET", "/auth/login"],
    ["GET", "/auth/login/?next=/uuv/"],
    ["GET", "/auth/callback?state=S&code=C"],
    ["GET", "/auth/logout"],
    ["GET", "/auth/signed-out"],
    ["GET", PAGINA],
    ["GET", `${PAGINA}/`],
    ["POST", REVOCAR],
  ];
  for (const [method, path] of casos) {
    const res = await pedir(path, { env, method, bearer: token, headers: method === "POST" ? FORM : {}, body: method === "POST" ? `id=${id}&csrf=x` : undefined });
    await esDenegada(res, `${method} ${path}`);
  }
  assert.equal(llamadas.length, 0);
  assert.equal(await vivo(env, token), true, "/auth/logout con Bearer no revoca ni finge cerrar sesión: para eso está /auth/app/revocar");
  assert.equal(filasTokens(env).length, 1);
});
