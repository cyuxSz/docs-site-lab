// Cerrar las sesiones de una persona desde la administración: las cookies ya emitidas dejan de valer en todo el portal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sign } from "../lib/sesion.mjs";
import { crearWorker } from "../worker/index.mjs";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";

const SECRET = "w".repeat(40);
const ORIGIN = "https://docs.example";
const HORA = 36e5;

function montar() {
  const servidos = [];
  const env = {
    GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "cs", SESSION_SECRET: SECRET, ALLOWED_ORG: "org", ADMIN_USERS: "jefa", DB: crearD1(),
    ASSETS: { fetch: async (r) => (servidos.push(new URL(r.url).pathname), new Response("ok")) },
  };
  const worker = crearWorker({ restringidos: {} });
  const cookie = (login, iat = Date.now() - HORA) => sign({ login, exp: Date.now() + 24 * HORA, ...(iat !== null && { iat }) }, SECRET).then((t) => `docs_session=${t}`);
  const pedir = (path, c, init = {}) => worker.fetch(new Request(`${ORIGIN}${path}`, { redirect: "manual", ...init, headers: { cookie: c, ...init.headers } }), env, {});
  const cerrar = async (login, quien = "jefa") =>
    pedir("/api/admin/roles/", await cookie(quien), { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ accion: "cerrar-sesiones", login }) });
  return { env, cookie, pedir, cerrar, servidos };
}
const RUTAS = ["/uuv/", "/uuv/ros.json", "/api/hardware/?proyecto=uuv&disciplina=electronica", "/auth/me", "/auth/dispositivos", "/pagefind/pagefind.js"];

test("tras el corte, la cookie anterior no abre páginas, datos ni APIs; una nueva sí; las demás personas siguen", async () => {
  const { cookie, pedir, cerrar, servidos } = montar();
  const vieja = await cookie("Ana");
  const sinFecha = await cookie("ana", null);
  assert.equal((await pedir("/uuv/", vieja)).status, 200);
  assert.equal((await cerrar("ANA")).status, 200);
  servidos.length = 0;
  for (const c of [vieja, sinFecha]) {
    for (const ruta of RUTAS) {
      const r = await pedir(ruta, c);
      assert.ok(r.status === 401 || (r.status === 302 && r.headers.get("location").startsWith("/auth/login")), `${ruta} → ${r.status}`);
    }
  }
  assert.deepEqual(servidos, []);
  assert.equal((await pedir("/uuv/", await cookie("ana", Date.now() + 1000))).status, 200, "la sesión nueva vale");
  assert.equal((await pedir("/uuv/", await cookie("beto"))).status, 200);
});

test("borra también los tokens de subida de esa persona y solo los suyos", async () => {
  const { env, cerrar } = montar();
  const cols = (await env.DB.prepare("SELECT name, \"notnull\" AS nn, dflt_value AS d FROM pragma_table_info('tokens')").all()).results;
  const valores = { tipo: "subida", alcance: "subida" };
  for (const login of ["Ana", "beto"]) {
    const usadas = cols.filter((c) => c.nn && c.d === null || c.name === "login" || c.name in valores);
    await env.DB.prepare(`INSERT INTO tokens (${usadas.map((c) => c.name)}) VALUES (${usadas.map(() => "?")})`)
      .bind(...usadas.map((c) => (c.name === "login" ? login : valores[c.name] ?? (/creado|expira|caduca|exp/.test(c.name) ? Date.now() + HORA : `${login}-${c.name}`)))).run();
  }
  assert.equal((await cerrar("ana")).status, 200);
  assert.deepEqual((await env.DB.prepare("SELECT login FROM tokens").all()).results.map((f) => f.login), ["beto"]);
});

test("solo administradores y con un usuario válido", async () => {
  const { cookie, pedir, cerrar } = montar();
  assert.equal((await cerrar("beto", "ana")).status, 403);
  for (const malo of ["", "a b", null, "x".repeat(60)]) assert.equal((await cerrar(malo)).status, 400);
  assert.equal((await pedir("/uuv/", await cookie("beto"))).status, 200);
});

test("si D1 falla, las APIs se cortan y las páginas publicadas se siguen leyendo", async () => {
  const { env, cookie, pedir } = montar();
  env.DB = { prepare() { throw new Error("caído"); }, batch() { throw new Error("caído"); } };
  const c = await cookie("ana");
  assert.equal((await pedir("/uuv/", c)).status, 200);
  for (const ruta of ["/api/hardware/?proyecto=uuv&disciplina=electronica", "/%61pi/hardware/"]) assert.equal((await pedir(ruta, c)).status, 503, ruta);
});
