// La sesión registra cuándo pasó por el login. La cookie de sesión dura 7 días y el acceso solo se comprueba en
// /auth/callback. Sin `iat` (ms, el instante en que pasó `comprobarAcceso`), quien pierde el acceso pero conserva la
// cookie podría convertirla en tokens de 30 días: crear un token de subida exige que tenga como mucho 10 minutos
// (subida-2-emitir y subida-2-pagina lo cubren). El resto del portal no mira `iat`.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import {
  T0,
  DIA,
  PAG,
  crearEnv,
  pedir,
  insertarToken,
  sesion,
  sesionSinIat,
  sesionCon,
  sesionDeRespuesta,
  pasarPorLogin,
  enviarRevocar,
  paginaCon,
  filasTokens,
} from "./fixtures/tokens-1b2.mjs";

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

const MIEMBRO = { miembro: 200, publico: 404 };
const NO_MIEMBRO = { miembro: 404, publico: 404 };

// ---------- La sesión registra cuándo pasó por el login ----------

test("callback: la sesión nueva lleva iat (ms) = el instante del login, con el login, el exp de 7 días y el formato de siempre", async () => {
  const { env } = crearEnv();
  const res = await pasarPorLogin(env, "/auth/login?next=%2Fuuv%2F", { login: "ana", ...MIEMBRO });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/uuv/");
  const nueva = sesionDeRespuesta(res);
  assert.ok(nueva, "el callback pone docs_session");
  assert.deepEqual(nueva.carga, { login: "ana", exp: T0 + 7 * DIA, iat: T0 }, "la carga es { login, exp, iat }: exp no se acorta e iat es Date.now() en milisegundos");
  assert.match(nueva.linea, /; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800$/, "los atributos y la vida de la cookie no cambian");

  // iat es el momento de ese login, no una constante: otro login más tarde lleva otro.
  mock.timers.tick(90_000);
  const otra = sesionDeRespuesta(await pasarPorLogin(env, "/auth/login", { login: "ana", ...MIEMBRO }));
  assert.deepEqual(otra.carga, { login: "ana", exp: T0 + 90_000 + 7 * DIA, iat: T0 + 90_000 });

  // Entrar por ALLOWED_USERS también es pasar comprobarAcceso.
  const lista = crearEnv({ ALLOWED_ORG: "", ALLOWED_USERS: "beto" });
  const deLista = sesionDeRespuesta(await pasarPorLogin(lista.env, "/auth/login", { login: "beto", ...NO_MIEMBRO }));
  assert.equal(deLista.carga.iat, T0 + 90_000);
});

test("quien perdió el acceso no alarga nada: GitHub lo niega en el login → 403, sin sesión nueva y con sus tokens borrados", async () => {
  const { env } = crearEnv();
  insertarToken(env, { login: "ana" });
  assert.equal(filasTokens(env).length, 1);
  // Conserva la cookie de cuando su login era reciente; después pierde el acceso.
  const vieja = sesion("ana");
  mock.timers.tick(DIA / 2);

  const cb = await pasarPorLogin(env, "/auth/login", { login: "ana", ...NO_MIEMBRO }, vieja);
  globalThis.fetch = sinRed;
  assert.equal(cb.status, 403);
  assert.equal(sesionDeRespuesta(cb), null, "sin acceso no hay sesión nueva");
  assert.equal(cb.headers.get("location"), null);
  assert.equal(filasTokens(env).length, 0, "la negativa concluyente revoca sus tokens");
});

// ---------- El resto del portal no cambia ----------

test("el resto del portal no mira iat: una cookie sin iat o con iat antiguo sigue valiendo para páginas, /auth/me, la página de tokens y revocar", async () => {
  const { env, llamadas } = crearEnv();
  insertarToken(env, { login: "ana" });
  insertarToken(env, { login: "ana", nombre: "Otro PC" });
  const cookies = [sesionSinIat("ana"), sesionCon("ana", { iat: Date.now() - 6 * DIA }), sesionCon("ana", { iat: "x" })];
  for (const cookie of cookies) {
    const antes = llamadas.length;
    const pag = await pedir(PAG, { env, cookie });
    assert.equal(pag.status, 200);
    assert.equal(llamadas.length, antes + 1, "el contenido se sirve");
    assert.equal(pag.headers.get("set-cookie"), null);
    const me = await pedir("/auth/me", { env, cookie });
    assert.equal(me.status, 200);
    // Lote admin-enlace: con la cookie, /auth/me añade `admin` (ana no es admin).
    assert.deepEqual(await me.json(), { login: "ana", admin: false });
    assert.equal((await pedir("/api/comentarios?ruta=/uuv/arquitectura/", { env, cookie })).status !== 401, true, "las APIs siguen aceptando la sesión");
  }
  // La página de tokens y su revocación tampoco exigen login reciente.
  const p = await paginaCon(env, cookies[0], 2);
  const rev = await enviarRevocar(env, { cookie: cookies[0], campos: { id: p.filas[0].id, csrf: p.filas[0].csrf } });
  assert.equal(rev.status, 303);
  assert.equal(filasTokens(env).length, 1);
  // La vida de la sesión no se acorta: una sesión de hace 6 días y 23 horas sigue entrando al portal.
  const res = await pasarPorLogin(env, "/auth/login", { login: "ana", ...MIEMBRO });
  globalThis.fetch = sinRed;
  const { cookie } = sesionDeRespuesta(res);
  mock.timers.tick(7 * DIA - 3_600_000);
  assert.equal((await pedir(PAG, { env, cookie })).status, 200);
  mock.timers.tick(3_600_000);
  assert.equal((await pedir(PAG, { env, cookie })).status, 302, "y caduca a los 7 días, como siempre");
});
