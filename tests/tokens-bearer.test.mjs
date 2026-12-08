// manejarLogin y exigirSesion aceptan `Authorization: Bearer <token de subida>` además de la cookie. Con Bearer nunca
// se redirige (401 JSON), no se exige Origin en escrituras, no hay CORS y los permisos (editores) se aplican con el
// login del token. El token solo pasa por la lista blanca de lib/alcance-subida.mjs: lo demás lo cubre subida-1-puerta.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { T0, DIA, TREINTA_DIAS, ORIGIN, SECRET, EDITOR, PAG, crearEnv, cargarCore, pedir, insertarToken, filaToken, sesion, tokenFalso } from "./fixtures/subida.mjs";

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

const API_COM = `/api/comentarios/?pagina=${encodeURIComponent(PAG)}`;
const JSON_CT = { "content-type": "application/json" };
const comentario = (extra = {}) => JSON.stringify({ pagina: PAG, tipo: "duda", texto: "¿Por qué el PID ignora x/y?", ...extra });
const ID = "3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a90";
const ID2 = "3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a91";
// Un token de subida solo sube drawio, svg y KiCad, y el contenido tiene que cuadrar con el tipo.
const DRAWIO = new TextEncoder().encode('<mxfile host="test"><diagram id="a"/></mxfile>');

async function revocar(env, login, id) {
  const { revocarDispositivo } = await cargarCore();
  return revocarDispositivo(env.DB, login, id);
}

// ---------- Bearer válido ----------

test("bearer: un token válido abre /auth/me sin cookie", async () => {
  const { env, llamadas } = crearEnv();
  const { token } = insertarToken(env, { login: "ana" });

  const me = await pedir("/auth/me", { env, bearer: token });
  assert.equal(me.status, 200);
  assert.deepEqual(await me.json(), { login: "ana" });
  assert.equal(llamadas.length, 0);
});

test("bearer: el esquema no distingue mayúsculas; otros esquemas se ignoran (sigue el flujo de cookie)", async () => {
  const { env } = crearEnv();
  const { token } = insertarToken(env, { login: "ana" });
  assert.equal((await pedir("/auth/me", { env, autorizacion: `bearer ${token}` })).status, 200);
  assert.equal((await pedir("/auth/me", { env, autorizacion: `BEARER ${token}` })).status, 200);
  // Basic no es una credencial del portal: sin cookie redirige como hoy y con cookie entra como hoy.
  const basic = await pedir("/uuv/", { env, autorizacion: "Basic YTpi" });
  assert.equal(basic.status, 302);
  assert.match(basic.headers.get("location"), /^\/auth\/login\?next=/);
  assert.equal((await pedir("/uuv/", { env, autorizacion: "Basic YTpi", cookie: sesion("ana") })).status, 200);
});

// ---------- Bearer inválido → 401 JSON, nunca redirección ----------

test("bearer: desconocido, mal formado, revocado o caducado → 401 JSON idéntico, sin redirigir ni tocar ASSETS", async () => {
  const { env, llamadas } = crearEnv();
  const revocado = insertarToken(env, { login: "ana", nombre: "Revocado" });
  assert.equal(await revocar(env, "ana", revocado.id), true);
  const caducado = insertarToken(env, { login: "ana", nombre: "Caducado" });
  mock.timers.setTime(T0 + TREINTA_DIAS + 1);
  const vivo = insertarToken(env, { login: "ana", nombre: "Vivo" });

  const malos = {
    desconocido: tokenFalso(),
    revocado: revocado.token,
    caducado: caducado.token,
    "sin prefijo": vivo.token.slice(4),
    "otro prefijo": `xyz_${vivo.token.slice(4)}`,
    truncado: vivo.token.slice(0, -1),
    "con cola": `${vivo.token}A`,
    "cookie como token": decodeURIComponent(sesion("ana").split("=")[1]),
    vacío: "",
  };
  for (const [path, method] of [["/uuv/grafo/?vista=plan", "GET"], [API_COM, "GET"], ["/auth/me", "GET"], ["/api/comentarios/", "POST"], ["/restringido-demo/", "GET"]]) {
    const cuerpos = new Set();
    for (const [que, bearer] of Object.entries(malos)) {
      const res = await pedir(path, { env, method, bearer, headers: method === "POST" ? JSON_CT : {}, body: method === "POST" ? comentario() : undefined });
      assert.equal(res.status, 401, `${que} en ${method} ${path}`);
      assert.equal(res.headers.get("location"), null, `${que}: con Bearer nunca se redirige`);
      assert.match(res.headers.get("content-type") ?? "", /application\/json/, que);
      assert.match(res.headers.get("cache-control") ?? "", /no-store/, que);
      assert.match(res.headers.get("www-authenticate") ?? "", /^Bearer/, que);
      assert.equal(res.headers.get("set-cookie"), null);
      const texto = await res.text();
      assert.equal(typeof JSON.parse(texto).error, "string", que);
      cuerpos.add(texto);
    }
    assert.equal(cuerpos.size, 1, `${path}: el 401 no revela por qué falló: ${[...cuerpos].join(" | ")}`);
  }
  assert.equal(llamadas.length, 0, "ningún asset se sirve con un token inválido");
  assert.equal((await pedir("/auth/me", { env, bearer: vivo.token })).status, 200, "el token vivo sigue funcionando");
});

test("bearer: un token mal formado se rechaza sin consultar D1", async () => {
  const { env } = crearEnv();
  insertarToken(env, { login: "ana" });
  const antes = env.DB.stats.sql.length;
  for (const bearer of ["abc", "vts_corto", `vts_${"*".repeat(43)}`, "x".repeat(5000)]) {
    assert.equal((await pedir("/uuv/", { env, bearer })).status, 401);
  }
  assert.equal(env.DB.stats.sql.length, antes, "ni una sentencia SQL para un token que no tiene forma de token");
});

test("bearer: sin binding DB o con D1 caído → 503 JSON (falla cerrado, sin redirigir)", async () => {
  const sinDb = crearEnv({ DB: undefined });
  const res = await pedir("/uuv/", { env: sinDb.env, bearer: tokenFalso() });
  assert.equal(res.status, 503);
  assert.match(res.headers.get("content-type") ?? "", /application\/json/);
  assert.equal(sinDb.llamadas.length, 0);

  const { env, llamadas } = crearEnv();
  const { token } = insertarToken(env, { login: "ana" });
  env.DB.batch = async () => {
    throw new Error("D1 caído");
  };
  env.DB.prepare = () => {
    throw new Error("D1 caído");
  };
  const caido = await pedir("/uuv/", { env, bearer: token });
  assert.equal(caido.status, 503);
  assert.match(caido.headers.get("content-type") ?? "", /application\/json/);
  assert.doesNotMatch(await caido.text(), /D1|SQL|caído/, "sin detalles del almacén");
  assert.equal(llamadas.length, 0);
});

// ---------- Caducidad absoluta, sin renovación ----------

test("bearer: caduca a los 30 días exactos aunque se use a diario (sin renovación)", async () => {
  const { env } = crearEnv();
  const { token, id } = insertarToken(env, { login: "ana" });
  for (let dia = 1; dia <= 29; dia++) {
    mock.timers.setTime(T0 + dia * DIA);
    assert.equal((await pedir("/auth/me", { env, bearer: token })).status, 200, `día ${dia}`);
  }
  assert.equal(Number(filaToken(env, id).expira), T0 + TREINTA_DIAS, "usarlo no mueve la caducidad");
  mock.timers.setTime(T0 + TREINTA_DIAS - 1000);
  assert.equal((await pedir("/auth/me", { env, bearer: token })).status, 200);
  mock.timers.setTime(T0 + TREINTA_DIAS);
  assert.equal((await pedir("/auth/me", { env, bearer: token })).status, 401, "en el instante de expira ya no vale");
  mock.timers.setTime(T0 + TREINTA_DIAS + DIA);
  assert.equal((await pedir("/uuv/", { env, bearer: token })).status, 401);
});

// ---------- Revocación ----------

test("revocar: solo el dueño puede; borra el registro y la siguiente petición da 401", async () => {
  const { env } = crearEnv();
  const { listarTokensSubida } = await cargarCore();
  const deAna = insertarToken(env, { login: "ana" });
  const deBeto = insertarToken(env, { login: "beto", nombre: "Mac de Beto" });
  const d = { id: deAna.id };

  assert.equal(await revocar(env, "beto", d.id), false, "beto no puede revocar un token de ana");
  assert.equal(await revocar(env, "ana", "no-existe"), false);
  assert.equal((await pedir("/auth/me", { env, bearer: deAna.token })).status, 200);

  assert.equal(await revocar(env, "ANA", d.id), true, "el login no distingue mayúsculas");
  assert.equal((await pedir("/auth/me", { env, bearer: deAna.token })).status, 401);
  assert.deepEqual(await listarTokensSubida(env.DB, "ana"), []);
  assert.equal(await revocar(env, "ana", d.id), false, "ya no existe");
  assert.equal((await pedir("/auth/me", { env, bearer: deBeto.token })).status, 200, "los demás tokens no se tocan");
});

// ---------- Escrituras con Bearer ----------

const QUERY = (id) => new URLSearchParams({ proyecto: "uuv", disciplina: "electronica", id, nombre: "placa.drawio" }).toString();
const CABECERAS_SUBIDA = { "content-type": "application/octet-stream", "content-length": String(DRAWIO.length) };

test("escritura con Bearer: no exige Origin, pero mantiene Content-Type y los permisos son los del login del token", async () => {
  const { env } = crearEnv();
  const editor = insertarToken(env, { login: EDITOR });
  const lectora = insertarToken(env, { login: "ana" });
  const sinOrigin = await pedir(`/api/archivos/?${QUERY(ID)}`, { env, bearer: editor.token, method: "POST", headers: CABECERAS_SUBIDA, body: DRAWIO });
  assert.equal(sinOrigin.status, 201);

  const sinCt = await pedir(`/api/archivos/?${QUERY(ID2)}`, { env, bearer: editor.token, method: "POST", headers: { ...CABECERAS_SUBIDA, "content-type": "text/plain" }, body: DRAWIO });
  assert.equal(sinCt.status, 415);

  const noEditor = await pedir(`/api/archivos/?${QUERY(ID2)}`, { env, bearer: lectora.token, method: "POST", headers: CABECERAS_SUBIDA, body: DRAWIO });
  assert.equal(noEditor.status, 403, "quien sube es el login del token, no otro");

  const mismoOrigen = await pedir(`/api/archivos/?${QUERY(ID2)}`, { env, bearer: editor.token, method: "POST", headers: { ...CABECERAS_SUBIDA, origin: ORIGIN }, body: DRAWIO });
  assert.equal(mismoOrigen.status, 201);
});

test("escritura con Bearer: un Origin de otro sitio se rechaza (403); con cookie todo sigue como hoy", async () => {
  const { env } = crearEnv();
  const { token } = insertarToken(env, { login: EDITOR });
  const ajeno = await pedir(`/api/archivos/?${QUERY(ID)}`, { env, bearer: token, method: "POST", headers: { ...CABECERAS_SUBIDA, origin: "https://otra.example" }, body: DRAWIO });
  assert.equal(ajeno.status, 403);

  const cookieSinOrigin = await pedir("/api/comentarios/", { env, cookie: sesion("ana"), method: "POST", headers: JSON_CT, body: comentario() });
  assert.equal(cookieSinOrigin.status, 403, "con cookie, Origin sigue siendo obligatorio");
  const cookieAjena = await pedir("/api/comentarios/", { env, cookie: sesion("ana"), method: "POST", headers: { ...JSON_CT, origin: "https://otra.example" }, body: comentario() });
  assert.equal(cookieAjena.status, 403);
  const cookieOk = await pedir("/api/comentarios/", { env, cookie: sesion("ana"), method: "POST", headers: { ...JSON_CT, origin: ORIGIN }, body: comentario() });
  assert.equal(cookieOk.status, 201);
});

test("archivos con Bearer: un editor sube sin Origin y cualquiera con permiso lee; quien no es editor recibe 403", async () => {
  const { env } = crearEnv();
  const editor = insertarToken(env, { login: EDITOR });
  const lectora = insertarToken(env, { login: "ana" });

  const no = await pedir(`/api/archivos/?${QUERY(ID)}`, { env, bearer: lectora.token, method: "POST", headers: CABECERAS_SUBIDA, body: DRAWIO });
  assert.equal(no.status, 403, "los permisos de editor se aplican con el login del token");

  const ajeno = await pedir(`/api/archivos/?${QUERY(ID)}`, { env, bearer: editor.token, method: "POST", headers: { ...CABECERAS_SUBIDA, origin: "https://otra.example" }, body: DRAWIO });
  assert.equal(ajeno.status, 403);
  const malCt = await pedir(`/api/archivos/?${QUERY(ID)}`, { env, bearer: editor.token, method: "POST", headers: { ...CABECERAS_SUBIDA, "content-type": "image/svg+xml" }, body: DRAWIO });
  assert.equal(malCt.status, 415);

  const sube = await pedir(`/api/archivos/?${QUERY(ID)}`, { env, bearer: editor.token, method: "POST", headers: CABECERAS_SUBIDA, body: DRAWIO });
  assert.equal(sube.status, 201);
  const baja = await pedir(`/api/archivos/?proyecto=uuv&id=${ID}`, { env, bearer: lectora.token });
  assert.equal(baja.status, 200);
  assert.deepEqual(new Uint8Array(await baja.arrayBuffer()), DRAWIO);
});

// ---------- Proyecto restringido con cookie ----------

test("canAccess con cookie: la página 403 HTML de siempre en un proyecto restringido", async () => {
  const { env } = crearEnv();
  const html = await pedir("/restringido-demo/", { env, cookie: sesion("otro") });
  assert.equal(html.status, 403);
  assert.match(await html.text(), /Este proyecto es privado/);
});

// ---------- Cookie y Bearer a la vez ----------

test("cookie + Bearer a la vez → 400 JSON, sean válidos o no; no se sirve ni se escribe nada", async () => {
  const { env, llamadas } = crearEnv();
  const { token } = insertarToken(env, { login: "ana" });
  const combinaciones = [
    ["ambos válidos, mismo login", sesion("ana"), token],
    ["ambos válidos, logins distintos", sesion("beto"), token],
    ["cookie válida, token desconocido", sesion("ana"), tokenFalso()],
    ["cookie inválida, token válido", "docs_session=a.b", token],
    ["cookie de otro secreto, token válido", sesion("ana", "x".repeat(40)), token],
  ];
  for (const [que, cookie, bearer] of combinaciones) {
    for (const [path, method] of [["/uuv/", "GET"], ["/auth/me", "GET"], [API_COM, "GET"], ["/api/comentarios/", "POST"]]) {
      const res = await pedir(path, { env, cookie, bearer, method, headers: method === "POST" ? { ...JSON_CT, origin: ORIGIN } : {}, body: method === "POST" ? comentario() : undefined });
      assert.equal(res.status, 400, `${que}: ${method} ${path}`);
      assert.match(res.headers.get("content-type") ?? "", /application\/json/, que);
      assert.deepEqual(await res.json(), { error: "Envía la cookie de sesión o el token, no ambos" }, que);
      assert.equal(res.headers.get("location"), null);
    }
  }
  assert.equal(llamadas.length, 0);
  const lista = await pedir(API_COM, { env, cookie: sesion("ana") });
  assert.deepEqual((await lista.json()).comentarios, [], "ninguna de las escrituras ambiguas se aplicó");
  // Otras cookies (p. ej. oauth_state) no cuentan como sesión.
  assert.equal((await pedir("/auth/me", { env, bearer: token, cookie: "oauth_state=x; tema=oscuro" })).status, 200);
});

// ---------- Sin CORS ----------

test("sin CORS: ninguna respuesta lleva Access-Control-*, tampoco el preflight con Bearer (403 de la puerta)", async () => {
  const { env } = crearEnv();
  const { token } = insertarToken(env, { login: "ana" });
  const preflight = { origin: "x-cliente://localhost", "access-control-request-method": "POST", "access-control-request-headers": "authorization, content-type" };
  // pedir() ya comprueba que ninguna respuesta lleve cabeceras Access-Control-*.
  for (const path of ["/api/comentarios/", "/api/hardware/", "/api/archivos/"]) {
    const res = await pedir(path, { env, method: "OPTIONS", bearer: token, headers: preflight });
    assert.equal(res.status, 403, path);
  }
  // Un preflight real no lleva credenciales: sin sesión sigue siendo 401, nunca 204.
  const sinCred = await pedir("/api/comentarios/", { env, method: "OPTIONS", headers: preflight });
  assert.equal(sinCred.status, 401);
  for (const [path, opciones] of [["/auth/me", { bearer: token, headers: { origin: "x-cliente://localhost" } }], ["/uuv/", { bearer: token, headers: { origin: "https://otra.example" } }], [API_COM, { bearer: tokenFalso(), headers: { origin: "x-cliente://localhost" } }]]) {
    const res = await pedir(path, { env, ...opciones });
    assert.equal(res.headers.get("vary")?.toLowerCase().includes("origin") ?? false, false, "tampoco se varía por Origin");
  }
});

// ---------- ultimoUso ----------

test("ultimoUso: se actualiza como mucho una vez por hora por token", async () => {
  const { env } = crearEnv();
  const { token, id } = insertarToken(env, { login: "ana" });
  const otro = insertarToken(env, { login: "ana", nombre: "Teléfono" });
  const uso = (idToken = id) => {
    const v = filaToken(env, idToken).ultimo_uso;
    return v === null ? null : Number(v);
  };
  assert.equal(uso(), null);

  mock.timers.setTime(T0 + 60_000);
  assert.equal((await pedir("/auth/me", { env, bearer: token })).status, 200);
  assert.equal(uso(), T0 + 60_000, "el primer uso se registra");

  mock.timers.setTime(T0 + 30 * 60_000);
  await pedir("/uuv/", { env, bearer: token });
  await pedir(API_COM, { env, bearer: token });
  assert.equal(uso(), T0 + 60_000, "dentro de la misma hora no se vuelve a escribir");

  mock.timers.setTime(T0 + 60_000 + 3_600_000 - 1);
  await pedir("/auth/me", { env, bearer: token });
  assert.equal(uso(), T0 + 60_000);

  mock.timers.setTime(T0 + 60_000 + 3_600_000);
  await pedir("/auth/me", { env, bearer: token });
  assert.equal(uso(), T0 + 60_000 + 3_600_000, "pasada una hora, sí");
  assert.equal(uso(otro.id), null, "cada token lleva su propio último uso");
  assert.equal((await pedir("/auth/me", { env, bearer: otro.token })).status, 200);
  assert.equal(uso(otro.id), T0 + 60_000 + 3_600_000);
});

test("ultimoUso: dentro de la hora, una petición con Bearer no escribe en la tabla de tokens", async () => {
  const { env } = crearEnv();
  const { token } = insertarToken(env, { login: "ana" });
  await pedir("/auth/me", { env, bearer: token });
  const antes = env.DB.stats.sql.length;
  mock.timers.setTime(T0 + 1000);
  await pedir("/auth/me", { env, bearer: token });
  const nuevas = env.DB.stats.sql.slice(antes);
  assert.ok(nuevas.length >= 1, "al menos la lectura del token");
  assert.ok(nuevas.every((s) => /^\s*SELECT\b/i.test(s)), `solo lecturas: ${nuevas.join(" ; ")}`);
  assert.equal(nuevas.length, 1, "una única lectura de D1 por petición autenticada con Bearer");
});

// ---------- exigirSesion y exigirEscritura (lib/api-comun.mjs) ----------

test("api-comun: exigirSesion devuelve el login del token; exigirEscritura solo exime de Origin a un Bearer ya validado", async () => {
  const { env } = crearEnv();
  const { token } = insertarToken(env, { login: "ana" });
  const { exigirSesion, exigirEscritura, exigirMismoOrigen, HttpError } = await import("../lib/api-comun.mjs");
  const { resolverBearer, marcarPuerta } = await cargarCore();
  const e = { SESSION_SECRET: SECRET, DB: env.DB };
  const peticion = (bearer, extra = {}) => new Request(`${ORIGIN}/api/comentarios/`, { method: "POST", headers: { ...JSON_CT, authorization: `Bearer ${bearer}`, ...extra }, body: "{}" });

  // La puerta de manejarLogin resuelve el token y marca la petición antes de que la API llame a exigirSesion.
  const pasaPuerta = async (req) => {
    await resolverBearer(req, e);
    marcarPuerta(req);
    return req;
  };

  const buena = await pasaPuerta(peticion(token));
  assert.equal(await exigirSesion(buena, e), "ana");
  assert.doesNotThrow(() => exigirEscritura(buena), "validada con Bearer: no se exige Origin");
  assert.doesNotThrow(() => exigirMismoOrigen(buena));

  // Falla cerrado: llevar la cabecera Authorization no basta si exigirSesion no validó esa misma petición.
  const sinValidar = peticion(token);
  assert.throws(() => exigirEscritura(sinValidar), (err) => err instanceof HttpError && err.status === 403);
  const falsa = peticion(tokenFalso());
  await assert.rejects(() => exigirSesion(falsa, e), (err) => err instanceof HttpError && err.status === 401);
  assert.throws(() => exigirEscritura(falsa), (err) => err instanceof HttpError && err.status === 403);

  const ajena = await pasaPuerta(peticion(token, { origin: "https://otra.example" }));
  assert.equal(await exigirSesion(ajena, e), "ana");
  assert.throws(() => exigirEscritura(ajena), (err) => err instanceof HttpError && err.status === 403);

  const ambas = peticion(token, { cookie: sesion("ana"), origin: ORIGIN });
  await assert.rejects(() => exigirSesion(ambas, e), (err) => err instanceof HttpError && err.status === 400);
  await assert.rejects(() => exigirSesion(peticion(token), { SESSION_SECRET: SECRET }), (err) => err instanceof HttpError && err.status === 503, "sin DB no se puede validar un token");
  await assert.rejects(() => exigirSesion(peticion(token), { SESSION_SECRET: "corto", DB: env.DB }), (err) => err instanceof HttpError && err.status === 503);
});
