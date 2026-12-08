// Lote R5 · Comentario de tipo «revision» (lib/comentarios-core.mjs): solo los editores del proyecto lo crean y lo
// resuelven o reabren. Editor del proyecto = admin, editor de la wiki (editoresDocs o rol de proyecto en D1) o editor
// de cualquiera de sus disciplinas. Los cuatro tipos de siempre no cambian. El cliente pregunta si es editor con
// GET /api/comentarios/?permisos=<proyecto> (las respuestas de ?pagina= y ?proyecto= conservan su forma).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";
import { almacenMemoria as fakeRedis } from "./fixtures/almacen-memoria.mjs";
import { DEMO } from "./fixtures/acceso-demo.mjs";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

const SECRET = "s".repeat(40);
const ORIGIN = "https://docs.example";
const URL_API = `${ORIGIN}/api/comentarios/`;
const T0 = Date.parse("2026-12-03T12:00:00Z");
const PAG = "/uuv/arquitectura/";
const PAG_HW = "/uuv/electronica/pcb/";
const PROYECTOS = [
  {
    id: "uuv",
    editoresDocs: ["docuser"],
    disciplinas: { electronica: { plantilla: "electronica", editores: ["elecedit"] }, mecanica: { plantilla: "mecanica", editores: ["mecaedit"] } },
  },
  { id: "usv", editoresDocs: ["usvdocs"] },
  { id: "restringido-demo", editoresDocs: ["cyuxSz"] },
];

beforeEach(() => {
  process.env.SESSION_SECRET = SECRET;
});

function cookieDe(login) {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`)}`;
}

function insertarRol(db, { login, rol, proyecto = "", disciplina = "" }) {
  db.sqlite
    .prepare("INSERT INTO roles (login, rol, proyecto, disciplina, nombre, avatar, otorgado_por, creado) VALUES (?, ?, ?, ?, '', '', 'sistema', ?)")
    .run(login, rol, proyecto, disciplina, T0);
}

function d1Roto() {
  const err = () => {
    throw new Error("D1_ERROR: base de datos caída");
  };
  return { prepare: err, batch: err, exec: err };
}

let n = 0;
async function montar({ db = crearD1(), env = {}, proyectos = PROYECTOS } = {}) {
  const { crearHandler } = await import("../lib/comentarios-core.mjs");
  const redis = fakeRedis();
  const handler = crearHandler({
    env: { SESSION_SECRET: SECRET, DB: db, ...env },
    redis,
    proyectos,
    restringidos: DEMO,
    ahora: () => T0,
    uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  });
  return { handler, redis, db };
}

function req(method, { login, body, qs, origin = ORIGIN, ct = "application/json" } = {}) {
  const headers = {};
  if (login) headers.cookie = cookieDe(login);
  if (method !== "GET") {
    if (ct) headers["content-type"] = ct;
    if (origin) headers.origin = origin;
  }
  return new Request(qs ? `${URL_API}?${qs}` : URL_API, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function crear(h, login, extra = {}) {
  const res = await h(req("POST", { login, body: { pagina: PAG, tipo: "revision", texto: "Revisar la tabla de pines contra el esquemático", ...extra } }));
  return { res, json: await res.json() };
}
const listar = async (h, pagina = PAG, login = "ana") => (await (await h(req("GET", { login, qs: `pagina=${encodeURIComponent(pagina)}` }))).json()).comentarios;
const resolver = (h, login, id, resuelto, pagina = PAG) => h(req("PATCH", { login, body: { pagina, id, resuelto } }));
const permisos = async (h, login, proyecto = "uuv", extra = "") => {
  const res = await h(req("GET", { login, qs: `permisos=${encodeURIComponent(proyecto)}${extra}` }));
  return { res, json: await res.json() };
};

// ---------- 1. Tipos ----------

test("TIPOS conserva los cuatro tipos abiertos; «revision» va aparte en TIPOS_EDITOR", async () => {
  const core = await import("../lib/comentarios-core.mjs");
  assert.deepEqual([...core.TIPOS], ["duda", "aclaracion", "sugerencia", "bug"]);
  assert.deepEqual([...(core.TIPOS_EDITOR ?? [])], ["revision"]);
});

// ---------- 2. Crear ----------

test("crear «revision»: un lector con acceso recibe 403 y no se guarda nada (ni comentario ni índice)", async () => {
  const { handler, redis } = await montar();
  const { res, json } = await crear(handler, "ana");
  assert.equal(res.status, 403);
  assert.equal(typeof json.error, "string");
  assert.deepEqual(await listar(handler), []);
  assert.equal(redis.data.has(`com:${PAG}`), false);
  assert.equal(redis.data.has("com:idx:uuv"), false);
});

test("crear «revision»: lo crean el editor de la wiki, los editores de cualquier disciplina y el admin, en cualquier página del proyecto", async () => {
  const { handler } = await montar({ env: { ADMIN_USERS: "jefe" } });
  for (const login of ["docuser", "DocUser", "elecedit", "mecaedit", "jefe"]) {
    for (const pagina of [PAG, PAG_HW]) {
      const { res, json } = await crear(handler, login, { pagina });
      assert.equal(res.status, 201, `${login} en ${pagina}`);
      assert.equal(json.comentario.tipo, "revision");
      assert.equal(json.comentario.autor, login);
      assert.equal(json.comentario.resuelto, false);
    }
  }
});

test("crear «revision»: los roles de D1 cuentan (admin, editor del proyecto, editor de una disciplina); los de otro proyecto no", async () => {
  const db = crearD1();
  insertarRol(db, { login: "admind1", rol: "admin" });
  insertarRol(db, { login: "edproyecto", rol: "editor", proyecto: "uuv" });
  insertarRol(db, { login: "edmeca", rol: "editor", proyecto: "uuv", disciplina: "mecanica" });
  insertarRol(db, { login: "edusv", rol: "editor", proyecto: "usv" });
  const { handler } = await montar({ db });
  for (const login of ["admind1", "edproyecto", "edmeca"]) assert.equal((await crear(handler, login)).res.status, 201, login);
  for (const login of ["edusv", "usvdocs"]) assert.equal((await crear(handler, login)).res.status, 403, `${login} es editor de otro proyecto`);
});

test("crear «revision»: si D1 falla, quien dependía de un rol en D1 recibe 403 (cerrado); projects.json y ADMIN_USERS siguen valiendo", async () => {
  const { handler } = await montar({ db: d1Roto(), env: { ADMIN_USERS: "jefe" } });
  assert.equal((await crear(handler, "edproyecto")).res.status, 403);
  assert.equal((await crear(handler, "docuser")).res.status, 201);
  assert.equal((await crear(handler, "jefe")).res.status, 201);
});

test("crear «revision» en un proyecto sin disciplinas: solo su editor de la wiki o un admin", async () => {
  const { handler } = await montar({ env: { ADMIN_USERS: "jefe" } });
  const pagina = "/usv/quickstart/";
  assert.equal((await crear(handler, "usvdocs", { pagina })).res.status, 201);
  assert.equal((await crear(handler, "jefe", { pagina })).res.status, 201);
  for (const login of ["docuser", "elecedit", "ana"]) assert.equal((await crear(handler, login, { pagina })).res.status, 403, login);
});

test("crear «revision»: las defensas de escritura son las de siempre (Origin, JSON, texto, proyecto restringido)", async () => {
  const { handler } = await montar();
  const body = { pagina: PAG, tipo: "revision", texto: "x" };
  assert.equal((await handler(req("POST", { login: "docuser", body, origin: "https://evil.example" }))).status, 403);
  assert.equal((await handler(req("POST", { login: "docuser", body, ct: "text/plain" }))).status, 415);
  assert.equal((await crear(handler, "docuser", { texto: "" })).res.status, 400);
  assert.equal((await handler(req("POST", { body }))).status, 401);
  assert.equal((await crear(handler, "docuser", { pagina: "/restringido-demo/x/" })).res.status, 403, "sin acceso al proyecto");
  for (const tipo of ["Revision", "revisión", "revision ", "__proto__"]) assert.equal((await crear(handler, "docuser", { tipo })).res.status, 400, tipo);
});

test("los cuatro tipos abiertos siguen igual: cualquiera con acceso los crea", async () => {
  const { handler } = await montar();
  let u = 0;
  for (const tipo of ["duda", "aclaracion", "sugerencia", "bug"]) assert.equal((await crear(handler, `lector${++u}`, { tipo })).res.status, 201, tipo);
});

// ---------- 3. Resolver y reabrir ----------

test("resolver «revision»: solo un editor del proyecto; un lector recibe 403 y el hilo no cambia", async () => {
  const { handler } = await montar();
  const id = (await crear(handler, "docuser")).json.comentario.id;
  const r = await resolver(handler, "ana", id, true);
  assert.equal(r.status, 403);
  assert.equal(typeof (await r.json()).error, "string");
  let [c] = await listar(handler);
  assert.equal(c.resuelto, false);
  assert.equal(c.resueltoPor, null);

  const ok = await resolver(handler, "mecaedit", id, true);
  assert.equal(ok.status, 200, "lo resuelve otro editor del proyecto, no solo quien lo abrió");
  [c] = await listar(handler);
  assert.equal(c.resuelto, true);
  assert.equal(c.resueltoPor, "mecaedit");
});

test("reabrir «revision»: también es solo de editores", async () => {
  const { handler } = await montar();
  const id = (await crear(handler, "docuser")).json.comentario.id;
  assert.equal((await resolver(handler, "docuser", id, true)).status, 200);
  assert.equal((await resolver(handler, "ana", id, false)).status, 403);
  assert.equal((await listar(handler))[0].resuelto, true, "sigue resuelto");
  assert.equal((await resolver(handler, "elecedit", id, false)).status, 200);
  const [c] = await listar(handler);
  assert.equal(c.resuelto, false);
  assert.equal(c.resueltoPor, null);
});

test("resolver «revision»: quien abrió el hilo y ya no es editor tampoco lo resuelve (cuenta el permiso de hoy, no la autoría)", async () => {
  const db = crearD1();
  insertarRol(db, { login: "temporal", rol: "editor", proyecto: "uuv" });
  const { handler } = await montar({ db });
  const id = (await crear(handler, "temporal")).json.comentario.id;
  db.sqlite.prepare("DELETE FROM roles WHERE login = 'temporal'").run();
  assert.equal((await resolver(handler, "temporal", id, true)).status, 403);
  assert.equal((await handler(req("PATCH", { login: "temporal", body: { pagina: PAG, id, texto: "Texto corregido" } }))).status, 200, "editar su propio texto sigue siendo del autor");
});

test("los otros tipos no cambian: cualquiera con acceso resuelve y reabre un hilo que no es «revision»", async () => {
  const { handler } = await montar();
  const id = (await crear(handler, "ana", { tipo: "duda" })).json.comentario.id;
  assert.equal((await resolver(handler, "beto", id, true)).status, 200);
  assert.equal((await listar(handler))[0].resueltoPor, "beto");
  assert.equal((await resolver(handler, "carol", id, false)).status, 200);
});

test("el tipo de un hilo no se puede cambiar: PATCH ignora `tipo` y no admite convertir una duda en «revision»", async () => {
  const { handler } = await montar();
  const id = (await crear(handler, "ana", { tipo: "duda" })).json.comentario.id;
  const r = await handler(req("PATCH", { login: "ana", body: { pagina: PAG, id, texto: "editado", tipo: "revision" } }));
  assert.equal(r.status, 200);
  assert.equal((await listar(handler))[0].tipo, "duda");
});

// ---------- 4. Respuestas ----------

test("responder a un hilo «revision»: cualquiera con acceso responde; la respuesta toma el tipo del hilo", async () => {
  const { handler } = await montar();
  const padre = (await crear(handler, "docuser")).json.comentario.id;
  for (const tipo of ["revision", "duda"]) {
    const { res, json } = await crear(handler, "ana", { padre, tipo, texto: "Ya corregí la tabla" });
    assert.equal(res.status, 201, `respuesta enviada como ${tipo}`);
    assert.equal(json.comentario.padre, padre);
    assert.equal(json.comentario.tipo, "revision");
  }
});

test("responder con tipo «revision» a un hilo que no lo es no lo eleva: la respuesta queda con el tipo del hilo", async () => {
  const { handler } = await montar();
  const padre = (await crear(handler, "ana", { tipo: "duda" })).json.comentario.id;
  const { res, json } = await crear(handler, "beto", { padre, tipo: "revision", texto: "respuesta" });
  assert.equal(res.status, 201);
  assert.equal(json.comentario.tipo, "duda");
  const todos = await listar(handler);
  assert.deepEqual(todos.map((c) => c.tipo), ["duda", "duda"]);
});

test("una respuesta sigue exigiendo un tipo conocido", async () => {
  const { handler } = await montar();
  const padre = (await crear(handler, "docuser")).json.comentario.id;
  assert.equal((await crear(handler, "ana", { padre, tipo: "otro" })).res.status, 400);
});

// ---------- 5. Listado del proyecto y permisos ----------

test("GET ?proyecto=: los hilos «revision» abiertos salen con su tipo y la forma de la respuesta no cambia", async () => {
  const { handler } = await montar();
  const abierta = (await crear(handler, "docuser", { pagina: PAG_HW, texto: "Revisar PCB" })).json.comentario.id;
  const cerrada = (await crear(handler, "docuser", { texto: "Ya revisada" })).json.comentario.id;
  assert.equal((await resolver(handler, "docuser", cerrada, true)).status, 200);
  await crear(handler, "ana", { tipo: "duda", texto: "una duda" });
  const res = await handler(req("GET", { login: "ana", qs: "proyecto=uuv" }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(Object.keys(body).sort(), ["paginas", "proyecto", "truncado", "yo"]);
  const hilos = body.paginas.flatMap((p) => p.hilos.map((h) => [p.pagina, h.id, h.tipo]));
  assert.deepEqual(hilos.filter(([, , t]) => t === "revision"), [[PAG_HW, abierta, "revision"]]);
  assert.equal(hilos.filter(([, , t]) => t === "duda").length, 1);
});

test("GET ?pagina= conserva su forma {yo, comentarios}", async () => {
  const { handler } = await montar();
  const res = await handler(req("GET", { login: "docuser", qs: `pagina=${encodeURIComponent(PAG)}` }));
  assert.deepEqual(Object.keys(await res.json()).sort(), ["comentarios", "yo"]);
});

test("GET ?permisos=<proyecto>: { yo, proyecto, editor } con la misma regla que crear y resolver", async () => {
  const db = crearD1();
  insertarRol(db, { login: "edmeca", rol: "editor", proyecto: "uuv", disciplina: "mecanica" });
  insertarRol(db, { login: "edusv", rol: "editor", proyecto: "usv" });
  const { handler } = await montar({ db, env: { ADMIN_USERS: "jefe" } });
  const { res, json } = await permisos(handler, "docuser");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(json, { yo: "docuser", proyecto: "uuv", editor: true });
  for (const login of ["elecedit", "mecaedit", "jefe", "edmeca"]) assert.equal((await permisos(handler, login)).json.editor, true, login);
  for (const login of ["ana", "edusv", "usvdocs"]) assert.deepEqual((await permisos(handler, login)).json, { yo: login, proyecto: "uuv", editor: false }, login);
  assert.equal((await permisos(handler, "usvdocs", "usv")).json.editor, true);
});

test("GET ?permisos=: 401 sin sesión, 400 con proyecto inválido o mezclado con otras claves, 403 en un proyecto restringido", async () => {
  const { handler } = await montar();
  assert.equal((await handler(req("GET", { qs: "permisos=uuv" }))).status, 401);
  for (const [proyecto, extra] of [["no-existe", ""], ["", ""], ["../uuv", ""], ["uuv", "&proyecto=uuv"], ["uuv", `&pagina=${encodeURIComponent(PAG)}`]]) {
    assert.equal((await permisos(handler, "ana", proyecto, extra)).res.status, 400, `${proyecto}${extra}`);
  }
  assert.equal((await permisos(handler, "ana", "restringido-demo")).res.status, 403);
  assert.deepEqual((await permisos(handler, "cyuxSz", "restringido-demo")).json, { yo: "cyuxSz", proyecto: "restringido-demo", editor: true });
});

test("GET ?permisos= no escribe ni gasta el límite de escrituras", async () => {
  const { handler, redis } = await montar();
  for (let i = 0; i < 15; i++) assert.equal((await permisos(handler, "docuser")).res.status, 200);
  assert.deepEqual([...redis.data.keys()], []);
});

// ---------- 6. Código y Worker ----------

test("comentarios-core.mjs: usa esEditor de roles-core y conserva la nota de que los demás tipos los resuelve cualquiera", () => {
  const src = leer("lib/comentarios-core.mjs");
  assert.match(src, /import\s*\{[^}]*\besEditor\b[^}]*\}\s*from\s*["']\.\/roles-core\.mjs["']/);
  const i = src.indexOf("actual.resuelto = resuelto;");
  assert.ok(i > 0, "la asignación de resuelto sigue en su sitio");
  assert.match(src.slice(Math.max(0, i - 600), i), /\/\/[^\n]*(cualquier usuario|cualquiera)[^\n]*/i);
});

test("por el Worker: un rol de editor dado de alta en D1 basta para abrir una revisión; un lector recibe 403", async () => {
  const F = await import("./fixtures/tokens-app.mjs");
  const { env } = F.crearEnv();
  env.DB.sqlite
    .prepare("INSERT INTO roles (login, rol, proyecto, disciplina, nombre, avatar, otorgado_por, creado) VALUES ('nuevoeditor', 'editor', 'uuv', '', '', '', 'sistema', ?)")
    .run(T0);
  const cab = { "content-type": "application/json", origin: F.ORIGIN };
  const cuerpo = JSON.stringify({ pagina: PAG, tipo: "revision", texto: "Revisar" });
  const lector = await F.pedir("/api/comentarios/", { env, cookie: F.sesion("ana"), method: "POST", headers: cab, body: cuerpo });
  assert.equal(lector.status, 403);
  const editor = await F.pedir("/api/comentarios/", { env, cookie: F.sesion("nuevoeditor"), method: "POST", headers: cab, body: cuerpo });
  assert.equal(editor.status, 201);
  const p = await F.pedir("/api/comentarios/?permisos=uuv", { env, cookie: F.sesion("nuevoeditor") });
  assert.deepEqual(await p.json(), { yo: "nuevoeditor", proyecto: "uuv", editor: true });
});
