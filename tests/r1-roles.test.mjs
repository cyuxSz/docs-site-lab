// Lote R1 · Roles y panel de editores (backend): migración 0003_roles.sql, lib/roles-core.mjs,
// API /api/admin/roles, puertas /admin/* en login-core.mjs e integración en hardware, archivos y tokens de subida.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { crearD1, archivosMigracion } from "./fixtures/d1-sqlite.mjs";
import { almacenMemoria as fakeRedis } from "./fixtures/almacen-memoria.mjs";
import { DEMO } from "./fixtures/acceso-demo.mjs";
import PROYECTOS_REALES from "../projects.json" with { type: "json" };

const ROOT = new URL("../", import.meta.url);
const leer = (rel) => readFileSync(new URL(rel, ROOT), "utf8");

const SECRET = "r".repeat(40);
const ORIGIN = "https://docs-site-lab.ejemplo.workers.dev";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const UUID = "3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a90";
const UUID2 = "7a1c2d3e-4f50-4a61-9b72-8c9d0e1f2a3b";

const PROYECTOS = [
  {
    id: "uuv",
    name: "UUV",
    editoresDocs: ["docuser"],
    disciplinas: {
      electronica: { plantilla: "electronica", editores: ["elecedit"] },
      mecanica: { plantilla: "mecanica", editores: ["mecaedit"] },
    },
  },
  { id: "usv", name: "USV" },
  {
    id: "restringido-demo",
    name: "Restringido",
    disciplinas: { electronica: { plantilla: "electronica", editores: ["cyuxSz", "ana"] } },
  },
];

const PLANTILLAS = {
  electronica: [{ slug: "arquitectura", titulo: "Arquitectura", md: "# Arquitectura\n" }],
  mecanica: [{ slug: "ensamble", titulo: "Ensamble", md: "# Ensamble\n" }],
};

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

function sesion(login, { iat = Date.now(), exp = Date.now() + 864e5, secret = SECRET } = {}) {
  const body = Buffer.from(JSON.stringify({ login, exp, iat })).toString("base64url");
  const mac = createHmac("sha256", secret).update(body).digest("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${mac}`)}`;
}

function fakeR2() {
  const objetos = new Map();
  return {
    objetos,
    async put(key, value, opts = {}) {
      const bytes = new Uint8Array(await new Response(value).arrayBuffer());
      objetos.set(key, { bytes, httpMetadata: { ...(opts.httpMetadata ?? {}) } });
      return { key, size: bytes.length };
    },
    async get(key) {
      const o = objetos.get(key);
      if (!o) return null;
      return { key, size: o.bytes.length, httpMetadata: o.httpMetadata, body: new Response(o.bytes).body };
    },
    async delete(key) {
      objetos.delete(key);
    },
  };
}

function crearEnv(extra = {}) {
  const llamadas = [];
  const ASSETS = {
    async fetch(req) {
      llamadas.push(req);
      return new Response("<h1>asset</h1>", { headers: { "content-type": "text/html; charset=utf-8" } });
    },
  };
  const DB = crearD1();
  const ARCHIVOS = fakeR2();
  return {
    llamadas,
    env: {
      GITHUB_CLIENT_ID: "cid",
      GITHUB_CLIENT_SECRET: "csecret",
      SESSION_SECRET: SECRET,
      ALLOWED_ORG: "vanttec",
      ALLOWED_USERS: "",
      ADMIN_USERS: "",
      DB,
      ASSETS,
      ARCHIVOS,
      ...extra,
    },
  };
}

function d1Roto() {
  const err = () => {
    throw new Error("D1_ERROR: base de datos caída");
  };
  return { prepare: err, batch: err, exec: err };
}

function insertarRol(db, { login, rol, proyecto = "", disciplina = "", nombre = "", avatar = "", otorgado_por = "sistema", creado = T0 }) {
  db.sqlite
    .prepare("INSERT INTO roles (login, rol, proyecto, disciplina, nombre, avatar, otorgado_por, creado) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(login, rol, proyecto, disciplina, nombre, avatar, otorgado_por, creado);
}

async function pedirWorker(path, { env, login, cookie, bearer, method = "GET", headers = {}, body, origin = ORIGIN, workerOpts } = {}) {
  const { crearWorker } = await import("../worker/index.mjs");
  const w = crearWorker(workerOpts ?? { restringidos: DEMO, proyectos: PROYECTOS });
  const h = { ...headers };
  if (cookie) h.cookie = cookie;
  else if (login) h.cookie = sesion(login);
  if (bearer) h.authorization = `Bearer ${bearer}`;
  if (method !== "GET" && method !== "HEAD" && origin && !("origin" in h)) h.origin = origin;
  return w.fetch(new Request(`${ORIGIN}${path}`, { method, headers: h, body }), env, { waitUntil() {}, passThroughOnException() {} });
}

function mockGithubUsuario({ status = 200, login = "octocat", name = "Octo Cat", avatar_url = "https://avatars.githubusercontent.com/u/583231?v=4", avatarStatus = 200, avatarCt = "image/png", avatarBytes = PNG } = {}) {
  const vistas = [];
  const fn = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    vistas.push({ url, headers: init.headers ?? {} });
    if (url.startsWith("https://api.github.com/users/")) {
      if (status === 404) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
      if (status >= 400) return new Response(JSON.stringify({ message: "Upstream error" }), { status });
      return Response.json({ login, name, avatar_url });
    }
    if (url.startsWith("https://github.com/")) {
      if (avatarStatus !== 200) return new Response("err", { status: avatarStatus, headers: { "content-type": avatarCt } });
      return new Response(avatarBytes, { status: 200, headers: { "content-type": avatarCt } });
    }
    throw new Error(`URL inesperada en mockGithubUsuario: ${url}`);
  };
  return { fn, vistas };
}

// ---------- 1. Migración 0003_roles.sql ----------

test("migración 0003_roles.sql: sin BEGIN/COMMIT/DROP TABLE, se aplica limpia y tiene tabla + índice único", () => {
  const archivos = archivosMigracion();
  assert.ok(archivos.includes("0003_roles.sql"), "debe existir migrations/0003_roles.sql");
  const sql = leer("migrations/0003_roles.sql");
  assert.doesNotMatch(sql, /\bBEGIN\b|\bCOMMIT\b|\bDROP\s+TABLE\b/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS roles\b/i);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS roles_unico\b/i);

  const db = crearD1();
  try {
    const cols = db.sqlite.prepare("PRAGMA table_info(roles)").all().map((c) => c.name);
    assert.deepEqual(cols, ["id", "login", "rol", "proyecto", "disciplina", "nombre", "avatar", "otorgado_por", "creado"]);

    const idxs = db.sqlite.prepare("PRAGMA index_list(roles)").all();
    const unico = idxs.find((i) => i.name === "roles_unico");
    assert.ok(unico && unico.unique === 1, "roles_unico debe ser índice único");

    insertarRol(db, { login: "Ana", rol: "editor", proyecto: "uuv", disciplina: "electronica" });
    assert.throws(
      () => insertarRol(db, { login: "ana", rol: "editor", proyecto: "uuv", disciplina: "electronica" }),
      /UNIQUE constraint failed/,
      "unicidad case-insensitive en login",
    );
    assert.throws(
      () => insertarRol(db, { login: "ana", rol: "superadmin" }),
      /CHECK constraint failed/,
      "solo admite rol admin o editor",
    );
  } finally {
    db.cerrar();
  }
});

// ---------- 2. lib/roles-core.mjs ----------

test("roles-core: sin process.env, sin vercel/upstash y sin imports prohibidos de node:*", () => {
  const src = leer("lib/roles-core.mjs");
  assert.doesNotMatch(src, /process\.env/);
  assert.doesNotMatch(src, /vercel|upstash/i);
  assert.doesNotMatch(src, /from\s+["']node:(?!crypto|buffer)/);
});

test("roles-core: RE_LOGIN y loginValido", async () => {
  const { RE_LOGIN, loginValido } = await import("../lib/roles-core.mjs");
  assert.ok(RE_LOGIN instanceof RegExp);
  assert.equal(RE_LOGIN.source, "^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$");
  for (const ok of ["a", "1", "cyuxSz", "user-1", "a-b-c", "a".repeat(39)]) {
    assert.equal(loginValido(ok), true, `válido: ${ok}`);
  }
  for (const malo of ["", "-a", "a_b", "a b", "a.b", "../x", "a/b", "a".repeat(40), null, undefined, 42, {}]) {
    assert.equal(loginValido(malo), false, `inválido: ${String(malo)}`);
  }
});

test("roles-core: esAdmin con ADMIN_USERS (espacios, case-insensitive) + D1 + fail-closed", async () => {
  const { adminsDeEnv, esAdmin } = await import("../lib/roles-core.mjs");
  const db = crearD1();
  try {
    insertarRol(db, { login: "D1Admin", rol: "admin" });
    insertarRol(db, { login: "soloEditor", rol: "editor", proyecto: "uuv", disciplina: "" });

    const env = { ADMIN_USERS: "  Alice , Bob , alice, -invalido,  " };
    assert.deepEqual(adminsDeEnv(env), ["alice", "bob"]);

    assert.equal(await esAdmin("ALICE", { env, db }), true);
    assert.equal(await esAdmin("bob", { env, db }), true);
    assert.equal(await esAdmin("d1admin", { env, db }), true);
    assert.equal(await esAdmin("soloEditor", { env, db }), false);
    assert.equal(await esAdmin("nadie", { env, db }), false);

    // Valores inválidos -> fail-closed
    for (const bad of ["", "-bad", "a b", "../admin", null, undefined, 123]) {
      assert.equal(await esAdmin(bad, { env, db }), false, `login inválido ${String(bad)}`);
    }

    // D1 roto o sin tabla roles -> fail-closed en D1 pero respeta ADMIN_USERS
    const sinTabla = crearD1({ migrar: false });
    try {
      assert.equal(await esAdmin("d1admin", { env: {}, db: d1Roto() }), false);
      assert.equal(await esAdmin("d1admin", { env: {}, db: sinTabla }), false);
      assert.equal(await esAdmin("d1admin", { env: {}, db: null }), false);
      assert.equal(await esAdmin("alice", { env, db: d1Roto() }), true);
      assert.equal(await esAdmin("alice", { env, db: sinTabla }), true);
    } finally {
      sinTabla.cerrar();
    }
  } finally {
    db.cerrar();
  }
});

test("roles-core: esEditor (admin, D1 proyecto entero vs disciplina, respaldo projects.json, case-insensitive)", async () => {
  const { esEditor } = await import("../lib/roles-core.mjs");
  const db = crearD1();
  try {
    insertarRol(db, { login: "AdminD1", rol: "admin" });
    insertarRol(db, { login: "ProyEd", rol: "editor", proyecto: "uuv", disciplina: "" });
    insertarRol(db, { login: "ElecEd", rol: "editor", proyecto: "uuv", disciplina: "electronica" });
    const env = { ADMIN_USERS: "EnvAdmin" };

    // Admins pueden todo
    for (const adm of ["envadmin", "admind1"]) {
      assert.equal(await esEditor(adm, "uuv", "", { env, db, proyectos: PROYECTOS }), true);
      assert.equal(await esEditor(adm, "uuv", "electronica", { env, db, proyectos: PROYECTOS }), true);
      assert.equal(await esEditor(adm, "usv", null, { env, db, proyectos: PROYECTOS }), true);
    }

    // Editor de proyecto completo en D1 (disciplina='')
    assert.equal(await esEditor("proyed", "uuv", "", { env, db, proyectos: PROYECTOS }), true);
    assert.equal(await esEditor("PROYED", "uuv", null, { env, db, proyectos: PROYECTOS }), true);
    assert.equal(await esEditor("proyed", "uuv", "electronica", { env, db, proyectos: PROYECTOS }), true);
    assert.equal(await esEditor("proyed", "uuv", "mecanica", { env, db, proyectos: PROYECTOS }), true);
    assert.equal(await esEditor("proyed", "usv", "", { env, db, proyectos: PROYECTOS }), false);

    // Editor de disciplina específica en D1
    assert.equal(await esEditor("eleced", "uuv", "electronica", { env, db, proyectos: PROYECTOS }), true);
    assert.equal(await esEditor("eleced", "uuv", "mecanica", { env, db, proyectos: PROYECTOS }), false);
    assert.equal(await esEditor("eleced", "uuv", "", { env, db, proyectos: PROYECTOS }), false);
    assert.equal(await esEditor("eleced", "uuv", null, { env, db, proyectos: PROYECTOS }), false);

    // Respaldo projects.json: editoresDocs solo cuando !disciplina; disciplinas[d].editores solo cuando hay disciplina
    assert.equal(await esEditor("DOCUSER", "uuv", "", { env, db, proyectos: PROYECTOS }), true);
    assert.equal(await esEditor("docuser", "uuv", undefined, { env, db, proyectos: PROYECTOS }), true);
    assert.equal(await esEditor("docuser", "uuv", "electronica", { env, db, proyectos: PROYECTOS }), false);
    assert.equal(await esEditor("ELECEDIT", "uuv", "electronica", { env, db, proyectos: PROYECTOS }), true);
    assert.equal(await esEditor("elecedit", "uuv", "mecanica", { env, db, proyectos: PROYECTOS }), false);
    assert.equal(await esEditor("elecedit", "uuv", "", { env, db, proyectos: PROYECTOS }), false);

    // Fallo de DB no rompe respaldo ni ADMIN_USERS, y deniega editores D1
    assert.equal(await esEditor("elecedit", "uuv", "electronica", { env, db: d1Roto(), proyectos: PROYECTOS }), true);
    assert.equal(await esEditor("eleced", "uuv", "electronica", { env, db: d1Roto(), proyectos: PROYECTOS }), false);
    assert.equal(await esEditor("envadmin", "uuv", "mecanica", { env, db: d1Roto(), proyectos: PROYECTOS }), true);

    // Entradas inválidas
    assert.equal(await esEditor("", "uuv", "electronica", { env, db, proyectos: PROYECTOS }), false);
    assert.equal(await esEditor("envadmin", "", "electronica", { env, db, proyectos: PROYECTOS }), false);
    assert.equal(await esEditor("envadmin", null, "electronica", { env, db, proyectos: PROYECTOS }), false);
  } finally {
    db.cerrar();
  }
});

test("roles-core: esEditorDeAlgunHardware respeta canAccess, D1, ADMIN_USERS, projects.json y proyectos sin disciplinas", async () => {
  const { esEditorDeAlgunHardware } = await import("../lib/roles-core.mjs");
  const db = crearD1();
  try {
    insertarRol(db, { login: "d1admin", rol: "admin" });
    insertarRol(db, { login: "soloUsv", rol: "editor", proyecto: "usv", disciplina: "" });
    insertarRol(db, { login: "soloRest", rol: "editor", proyecto: "restringido-demo", disciplina: "electronica" });
    insertarRol(db, { login: "uuvDisc", rol: "editor", proyecto: "uuv", disciplina: "mecanica" });
    insertarRol(db, { login: "uuvProy", rol: "editor", proyecto: "uuv", disciplina: "" });
    insertarRol(db, { login: "discFantasma", rol: "editor", proyecto: "uuv", disciplina: "quimica" });

    const env = { ADMIN_USERS: "envadmin" };

    // Con proyectos accesibles con disciplinas
    assert.equal(await esEditorDeAlgunHardware("envadmin", { env, db, proyectos: PROYECTOS, restringidos: DEMO }), true);
    assert.equal(await esEditorDeAlgunHardware("d1admin", { env, db, proyectos: PROYECTOS, restringidos: DEMO }), true);
    assert.equal(await esEditorDeAlgunHardware("uuvdisc", { env, db, proyectos: PROYECTOS, restringidos: DEMO }), true);
    assert.equal(await esEditorDeAlgunHardware("uuvproy", { env, db, proyectos: PROYECTOS, restringidos: DEMO }), true);
    assert.equal(await esEditorDeAlgunHardware("elecedit", { env, db, proyectos: PROYECTOS, restringidos: DEMO }), true);
    assert.equal(await esEditorDeAlgunHardware("cyuxSz", { env, db, proyectos: PROYECTOS, restringidos: DEMO }), true);

    // editoresDocs sin disciplina de hardware no basta; proyecto sin disciplinas (usv) no basta; restringido sin acceso no basta
    assert.equal(await esEditorDeAlgunHardware("docuser", { env, db, proyectos: PROYECTOS, restringidos: DEMO }), false);
    assert.equal(await esEditorDeAlgunHardware("soloUsv", { env, db, proyectos: PROYECTOS, restringidos: DEMO }), false);
    assert.equal(await esEditorDeAlgunHardware("soloRest", { env, db, proyectos: PROYECTOS, restringidos: DEMO }), false);
    assert.equal(await esEditorDeAlgunHardware("ana", { env, db, proyectos: PROYECTOS, restringidos: DEMO }), false);
    assert.equal(await esEditorDeAlgunHardware("discFantasma", { env, db, proyectos: PROYECTOS, restringidos: DEMO }), false);

    // Sin proyectos con disciplinas accesibles → false incluso para admin y editor D1
    const sinDisciplinas = PROYECTOS.map(({ disciplinas, ...p }) => p);
    assert.equal(await esEditorDeAlgunHardware("envadmin", { env, db, proyectos: sinDisciplinas, restringidos: DEMO }), false);
    assert.equal(await esEditorDeAlgunHardware("d1admin", { env, db, proyectos: [], restringidos: DEMO }), false);
    const todoRestringido = Object.fromEntries(PROYECTOS.map((p) => [p.id, ["nadie-mas"]]));
    assert.equal(await esEditorDeAlgunHardware("envadmin", { env, db, proyectos: PROYECTOS, restringidos: todoRestringido }), false);
  } finally {
    db.cerrar();
  }
});

// ---------- 3. Puertas del Worker (/admin/* y /api/admin/roles) ----------

test("puertas /admin/* y /api/admin/roles: sin sesión, no admin, vts_, vtd_ y /auth/me intacto", async () => {
  const { env, llamadas } = crearEnv({ ADMIN_USERS: "jefe" });
  insertarRol(env.DB, { login: "adminD1", rol: "admin" });

  // Sin sesión
  for (const path of ["/admin", "/admin/", "/admin/proyectos/"]) {
    const res = await pedirWorker(path, { env });
    assert.equal(res.status, 302, path);
    assert.equal(res.headers.get("location"), `/auth/login?next=${encodeURIComponent(path)}`, path);
  }
  for (const path of ["/api/admin/roles", "/api/admin/roles/"]) {
    const res = await pedirWorker(path, { env });
    assert.equal(res.status, 401, path);
    assert.match(res.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await res.json(), { error: "Sesión requerida" });
  }

  // Sesión no admin
  for (const path of ["/admin", "/admin/", "/ADMIN/", "/%61dmin/", "/admin/proyectos/", "/%61dmin/..%2fadmin/"]) {
    const res = await pedirWorker(path, { env, login: "ana" });
    assert.equal(res.status, 403, path);
    assert.match(res.headers.get("content-type") ?? "", /^text\/html/, path);
    assert.match(res.headers.get("cache-control") ?? "", /no-store/);
  }
  // Login malicioso escapado en 403 HTML de /admin/
  const xss = await pedirWorker("/admin/", { env, login: '<img src=x onerror="1">' });
  assert.equal(xss.status, 403);
  assert.ok(!(await xss.text()).includes("<img src=x"));

  for (const path of ["/api/admin/roles", "/api/admin/roles/", "/API/admin/roles"]) {
    const res = await pedirWorker(path, { env, login: "ana" });
    assert.equal(res.status, 403, path);
    assert.match(res.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await res.json(), { error: "Se requiere permiso de administrador" });
  }

  // Token de subida vts_ incluso si pertenece a un admin -> 403 { codigo: "alcance" }
  const { insertarToken } = await import("./fixtures/subida.mjs");
  const { token: vts } = insertarToken(env, { login: "jefe" });
  for (const path of ["/api/admin/roles", "/api/admin/roles/", "/admin", "/admin/"]) {
    const res = await pedirWorker(path, { env, bearer: vts });
    assert.equal(res.status, 403, `vts_ en ${path}`);
    assert.equal((await res.json()).codigo, "alcance");
  }

  // Token de dispositivo vtd_: no admin -> 403 JSON; admin -> entra
  const { emitir } = await import("./fixtures/tokens-app.mjs");
  const { token: vtdAna } = await emitir(env, { login: "ana" });
  const { token: vtdAdmin } = await emitir(env, { login: "adminD1" });
  assert.equal((await pedirWorker("/admin/", { env, bearer: vtdAna })).status, 403);
  assert.equal((await pedirWorker("/api/admin/roles", { env, bearer: vtdAna })).status, 403);
  assert.equal((await pedirWorker("/api/admin/roles", { env, bearer: vtdAdmin })).status, 200);

  // Admin sí entra a /admin/ y /admin/proyectos/ (ASSETS), pero /%61dmin/..%2fadmin/ sigue bloqueado (403)
  assert.equal(llamadas.length, 0);
  assert.equal((await pedirWorker("/admin/", { env, login: "JEFE" })).status, 200);
  assert.equal((await pedirWorker("/admin/proyectos/", { env, login: "admind1" })).status, 200);
  assert.equal(llamadas.length, 2);
  assert.equal((await pedirWorker("/%61dmin/..%2fadmin/", { env, login: "jefe" })).status, 403);
  assert.equal(llamadas.length, 2);

  // /auth/me intacto
  const me = await pedirWorker("/auth/me", { env, login: "jefe" });
  assert.equal(me.status, 200);
  assert.deepEqual(await me.json(), { login: "jefe" });
});

// ---------- 4. API /api/admin/roles: GET, buscar, avatar, POST, DELETE ----------

test("API /api/admin/roles: GET principal devuelve { yo, adminsEnv, roles, respaldo, proyectos } y 503 sin DB / SQL roto", async () => {
  const { env } = crearEnv({ ADMIN_USERS: "Jefe, otro-admin" });
  insertarRol(env.DB, {
    login: "ana",
    rol: "editor",
    proyecto: "uuv",
    disciplina: "electronica",
    nombre: "Ana",
    avatar: "https://avatars.githubusercontent.com/u/1",
    otorgado_por: "Jefe",
    creado: T0 - 1000,
  });

  const res = await pedirWorker("/api/admin/roles", { env, login: "Jefe" });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.yo, "Jefe");
  assert.deepEqual(data.adminsEnv, ["jefe", "otro-admin"]);
  assert.equal(data.roles.length, 1);
  assert.equal(data.roles[0].login, "ana");
  assert.equal(data.roles[0].rol, "editor");
  assert.equal(data.roles[0].proyecto, "uuv");
  assert.equal(data.roles[0].disciplina, "electronica");
  assert.equal(data.roles[0].nombre, "Ana");
  assert.equal(data.roles[0].avatar, "https://avatars.githubusercontent.com/u/1");
  assert.equal(data.roles[0].avatarLocal, "/api/admin/roles?avatar=ana");
  assert.equal(data.roles[0].otorgadoPor, "Jefe");
  assert.equal(data.roles[0].creado, T0 - 1000);
  assert.ok(Array.isArray(data.proyectos) && data.proyectos.some((p) => p.id === "uuv" && p.disciplinas.includes("electronica")));
  assert.ok(Array.isArray(data.respaldo));
  assert.ok(data.respaldo.some((r) => r.login === "docuser" && r.proyecto === "uuv" && r.disciplina === ""));
  assert.ok(data.respaldo.some((r) => r.login === "elecedit" && r.proyecto === "uuv" && r.disciplina === "electronica"));

  // Sin DB o con SQL roto -> 503 en /api/admin/roles
  assert.equal((await pedirWorker("/api/admin/roles", { env: { ...env, DB: undefined }, login: "Jefe" })).status, 503);
  assert.equal((await pedirWorker("/api/admin/roles", { env: { ...env, DB: d1Roto() }, login: "Jefe" })).status, 503);
  const { crearHandler } = await import("../lib/roles-core.mjs");
  const hSinTabla = crearHandler({ env: { SESSION_SECRET: SECRET, DB: crearD1({ migrar: false }) }, proyectos: () => PROYECTOS });
  assert.equal((await hSinTabla(new Request(`${ORIGIN}/api/admin/roles`, { headers: { cookie: sesion("ana") } }))).status, 503);

  // Soporta proyectos como función síncrona o asíncrona
  const hAsync = crearHandler({ env: { SESSION_SECRET: SECRET, ADMIN_USERS: "Jefe", DB: env.DB }, proyectos: async () => [{ id: "usv", name: "USV" }] });
  const rAsync = await hAsync(new Request(`${ORIGIN}/api/admin/roles`, { headers: { cookie: sesion("Jefe") } }));
  assert.equal(rAsync.status, 200);
  assert.deepEqual((await rAsync.json()).proyectos, [{ id: "usv", nombre: "USV", disciplinas: [] }]);
});

test("API /api/admin/roles?buscar=<login>: valida RE_LOGIN, consulta GitHub sin filtrar token y maneja 404/502", async () => {
  const { env } = crearEnv({ ADMIN_USERS: "jefe", GITHUB_API_TOKEN: "ghp_SECRETO_NO_FILTRAR" });
  const { fn, vistas } = mockGithubUsuario({ login: "OctoCat", name: "The Octocat", avatar_url: "https://avatars.githubusercontent.com/u/583231?v=4" });
  globalThis.fetch = fn;

  // Inválido -> 400 sin llamar a GitHub
  for (const malo of ["", "-malo", "a b", "../x", "a".repeat(40)]) {
    const r = await pedirWorker(`/api/admin/roles?buscar=${encodeURIComponent(malo)}`, { env, login: "jefe" });
    assert.equal(r.status, 400, malo);
  }
  assert.equal(vistas.length, 0);

  // Válido con token configurado
  const ok = await pedirWorker("/api/admin/roles?buscar=octocat", { env, login: "jefe" });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), {
    usuario: {
      login: "OctoCat",
      nombre: "The Octocat",
      avatar: "https://avatars.githubusercontent.com/u/583231?v=4",
      avatarLocal: "/api/admin/roles?avatar=OctoCat",
    },
  });
  assert.equal(vistas.length, 1);
  assert.equal(vistas[0].url, "https://api.github.com/users/octocat");
  assert.equal(vistas[0].headers["User-Agent"] ?? vistas[0].headers["user-agent"], "docs-site-lab");
  assert.equal(vistas[0].headers.Authorization ?? vistas[0].headers.authorization, "Bearer ghp_SECRETO_NO_FILTRAR");

  // Sin GITHUB_API_TOKEN -> sin Authorization
  const sinTok = mockGithubUsuario({ login: "ana", name: null, avatar_url: "https://avatars.githubusercontent.com/u/2" });
  globalThis.fetch = sinTok.fn;
  const r2 = await pedirWorker("/api/admin/roles?buscar=ana", { env: { ...env, GITHUB_API_TOKEN: "" }, login: "jefe" });
  assert.equal(r2.status, 200);
  assert.equal((await r2.json()).usuario.nombre, "");
  assert.equal(sinTok.vistas[0].headers.Authorization, undefined);
  assert.equal(sinTok.vistas[0].headers.authorization, undefined);

  // 404 de GitHub -> 404
  globalThis.fetch = mockGithubUsuario({ status: 404 }).fn;
  const r404 = await pedirWorker("/api/admin/roles?buscar=no-existe", { env, login: "jefe" });
  assert.equal(r404.status, 404);

  // Error upstream -> 502 sin filtrar el token
  globalThis.fetch = mockGithubUsuario({ status: 403 }).fn;
  const rErr = await pedirWorker("/api/admin/roles?buscar=octocat", { env, login: "jefe" });
  assert.equal(rErr.status, 502);
  assert.ok(!(await rErr.text()).includes("ghp_SECRETO_NO_FILTRAR"));

  // Fallo de red al consultar GitHub -> 502 sin filtrar el token
  globalThis.fetch = async () => {
    throw new Error("fallo de red con ghp_SECRETO_NO_FILTRAR");
  };
  const rRed = await pedirWorker("/api/admin/roles?buscar=octocat", { env, login: "jefe" });
  assert.equal(rRed.status, 502);
  assert.ok(!(await rRed.text()).includes("ghp_SECRETO_NO_FILTRAR"));
});

test("API /api/admin/roles?avatar=<login>: valida RE_LOGIN, descarga github.com/<login>.png?size=64, verifica image/* y nosniff", async () => {
  const { env } = crearEnv({ ADMIN_USERS: "jefe", GITHUB_API_TOKEN: "ghp_SECRETO_NO_FILTRAR" });
  const { fn, vistas } = mockGithubUsuario({ avatarCt: "image/png", avatarBytes: PNG });
  globalThis.fetch = fn;

  assert.equal((await pedirWorker("/api/admin/roles?avatar=-malo", { env, login: "jefe" })).status, 400);
  assert.equal(vistas.length, 0);

  const res = await pedirWorker("/api/admin/roles?avatar=octocat", { env, login: "jefe" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), PNG);
  assert.equal(vistas[0].url, "https://github.com/octocat.png?size=64");
  assert.equal(vistas[0].headers.Authorization, undefined, "no envía token de API a github.com");

  // Content-Type que no es image/* -> rechazado
  globalThis.fetch = mockGithubUsuario({ avatarCt: "text/html", avatarBytes: new TextEncoder().encode("<script>1</script>") }).fn;
  const malo = await pedirWorker("/api/admin/roles?avatar=octocat", { env, login: "jefe" });
  assert.equal(malo.status, 502);

  // 404 de GitHub -> 404
  globalThis.fetch = mockGithubUsuario({ avatarStatus: 404, avatarCt: "text/plain" }).fn;
  assert.equal((await pedirWorker("/api/admin/roles?avatar=octocat", { env, login: "jefe" })).status, 404);
});

test("API /api/admin/roles: POST valida JSON, origen, campos, GitHub, guarda en D1 (201), 409 duplicado y rate limit (429)", async () => {
  const { env } = crearEnv({ ADMIN_USERS: "jefe" });
  globalThis.fetch = mockGithubUsuario({ login: "Ana", name: "Ana López", avatar_url: "https://avatars.githubusercontent.com/u/10" }).fn;

  const post = (body, extra = {}) =>
    pedirWorker("/api/admin/roles", {
      env,
      login: "jefe",
      method: "POST",
      headers: { "content-type": "application/json", ...extra.headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
      ...extra,
    });

  // Método no permitido -> 405
  const m405 = await pedirWorker("/api/admin/roles", { env, login: "jefe", method: "PUT", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(m405.status, 405);
  assert.match(m405.headers.get("allow") ?? "", /POST/);

  // 415 y 403 mismo origen
  assert.equal((await post({ login: "ana", rol: "admin" }, { headers: { "content-type": "text/plain" } })).status, 415);
  assert.equal((await post({ login: "ana", rol: "admin" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post({ login: "ana", rol: "admin" }, { origin: null })).status, 403);

  // Validaciones 400
  for (const malo of [
    { login: "-bad", rol: "admin" },
    { login: "ana", rol: "super" },
    { login: "ana", rol: "admin", proyecto: "uuv" },
    { login: "ana", rol: "editor", proyecto: "" },
    { login: "ana", rol: "editor", proyecto: "no-existe" },
    { login: "ana", rol: "editor", proyecto: "uuv", disciplina: "quimica" },
    { login: "ana", rol: "editor", proyecto: "usv", disciplina: "electronica" },
  ]) {
    assert.equal((await post(malo)).status, 400, JSON.stringify(malo));
  }

  // Usuario inexistente en GitHub -> 404 sin escribir en D1
  globalThis.fetch = mockGithubUsuario({ status: 404 }).fn;
  assert.equal((await post({ login: "fantasma", rol: "editor", proyecto: "uuv", disciplina: "electronica" })).status, 404);
  assert.equal(env.DB.sqlite.prepare("SELECT count(*) AS n FROM roles").get().n, 0);

  // Alta correcta -> 201 y guardado en D1
  globalThis.fetch = mockGithubUsuario({ login: "Ana", name: "Ana López", avatar_url: "https://avatars.githubusercontent.com/u/10" }).fn;
  const r201 = await post({ login: "ana", rol: "editor", proyecto: "uuv", disciplina: "electronica" });
  assert.equal(r201.status, 201);
  const j201 = await r201.json();
  assert.equal(j201.rol.login, "Ana");
  assert.equal(j201.rol.nombre, "Ana López");
  assert.equal(j201.rol.avatar, "https://avatars.githubusercontent.com/u/10");
  assert.equal(j201.rol.otorgadoPor, "jefe");
  assert.equal(j201.rol.creado, T0);
  const fila = env.DB.sqlite.prepare("SELECT * FROM roles WHERE id = ?").get(j201.rol.id);
  assert.equal(fila.otorgado_por, "jefe");
  assert.equal(fila.creado, T0);

  // Duplicado (case-insensitive) -> 409
  assert.equal((await post({ login: "ANA", rol: "editor", proyecto: "uuv", disciplina: "electronica" })).status, 409);

  // Rate limit: llevamos 2 escrituras válidas (el 404 y el 201 + el 409 = 3? Depende si 404 contó: contó si limitar va antes de GitHub!)
  // Limpiamos contador de rate limit para probar exactamente 10 escrituras y la 11.ª -> 429
  env.DB.sqlite.prepare("DELETE FROM claves WHERE k LIKE 'roles:rl:%'").run();
  for (let i = 0; i < 10; i++) {
    const login = `user${i}`;
    globalThis.fetch = mockGithubUsuario({ login, name: `User ${i}`, avatar_url: `https://avatars.githubusercontent.com/u/${i + 1}` }).fn;
    const r = await post({ login, rol: "editor", proyecto: "uuv", disciplina: "mecanica" });
    assert.equal(r.status, 201, `escritura ${i + 1}`);
  }
  globalThis.fetch = mockGithubUsuario({ login: "user10" }).fn;
  const r429 = await post({ login: "user10", rol: "editor", proyecto: "uuv", disciplina: "mecanica" });
  assert.equal(r429.status, 429);
  assert.ok(Number(r429.headers.get("retry-after")) > 0);
});

test("API /api/admin/roles: DELETE exige JSON/origen/rate limit, valida id, 404 si no existe e impide auto-eliminación de admin D1", async () => {
  const { env } = crearEnv({ ADMIN_USERS: "EnvAdmin" });
  insertarRol(env.DB, { login: "D1Admin", rol: "admin" });
  insertarRol(env.DB, { login: "OtroAdmin", rol: "admin" });
  insertarRol(env.DB, { login: "D1Admin", rol: "editor", proyecto: "uuv", disciplina: "electronica" });
  insertarRol(env.DB, { login: "EnvAdmin", rol: "admin" });

  const idPropioAdmin = env.DB.sqlite.prepare("SELECT id FROM roles WHERE login='D1Admin' AND rol='admin'").get().id;
  const idPropioEditor = env.DB.sqlite.prepare("SELECT id FROM roles WHERE login='D1Admin' AND rol='editor'").get().id;
  const idOtroAdmin = env.DB.sqlite.prepare("SELECT id FROM roles WHERE login='OtroAdmin' AND rol='admin'").get().id;
  const idEnvAdminD1 = env.DB.sqlite.prepare("SELECT id FROM roles WHERE login='EnvAdmin' AND rol='admin'").get().id;

  const del = (body, { login = "d1admin", headers = {}, origin = ORIGIN } = {}) =>
    pedirWorker("/api/admin/roles", {
      env,
      login,
      method: "DELETE",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      origin,
    });

  // 415 y 403
  assert.equal((await del({ id: idOtroAdmin }, { headers: { "content-type": "text/plain" } })).status, 415);
  assert.equal((await del({ id: idOtroAdmin }, { origin: "https://evil.example" })).status, 403);

  // id inválido -> 400
  for (const id of [undefined, null, 0, -1, 1.5, "1", true]) {
    assert.equal((await del({ id })).status, 400, String(id));
  }

  // Inexistente -> 404
  assert.equal((await del({ id: 999999 })).status, 404);

  // Admin D1 (no en ADMIN_USERS) no puede quitarse su propio rol admin -> 400 (case-insensitive)
  assert.equal((await del({ id: idPropioAdmin }, { login: "D1ADMIN" })).status, 400);
  assert.ok(env.DB.sqlite.prepare("SELECT id FROM roles WHERE id = ?").get(idPropioAdmin), "la fila sigue existiendo");

  // Sí puede quitarse su propio rol editor, quitar a otro admin, o quitar su fila D1 si está en ADMIN_USERS
  assert.equal((await del({ id: idPropioEditor })).status, 200);
  assert.equal((await del({ id: idOtroAdmin })).status, 200);
  assert.equal((await del({ id: idEnvAdminD1 }, { login: "envadmin" })).status, 200);

  // Rate limit en DELETE
  env.DB.sqlite.prepare("DELETE FROM claves WHERE k LIKE 'roles:rl:%'").run();
  for (let i = 0; i < 10; i++) {
    assert.equal((await del({ id: 999999 })).status, 404);
  }
  assert.equal((await del({ id: 999999 })).status, 429);
});

// ---------- 5. Integración en hardware, archivos y tokens de subida ----------

test("integración: editor D1 y admin ADMIN_USERS pueden editar hardware, subir/borrar archivos y emitir tokens vts_", async () => {
  const { env } = crearEnv({ ADMIN_USERS: "SuperAdmin" });
  insertarRol(env.DB, { login: "d1elec", rol: "editor", proyecto: "uuv", disciplina: "electronica" });
  insertarRol(env.DB, { login: "d1proy", rol: "editor", proyecto: "uuv", disciplina: "" });

  const opts = { restringidos: DEMO, proyectos: PROYECTOS };
  const hwUrl = "/api/hardware/?proyecto=uuv&disciplina=electronica";

  // 1) Sin rol ni respaldo -> 403 en hardware, archivos y emisión de token; sin formulario en /auth/dispositivos
  assert.equal((await (await pedirWorker(hwUrl, { env, login: "sinrol", workerOpts: opts })).json()).editable, false);
  assert.equal((await pedirWorker("/api/hardware/", { env, login: "sinrol", method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ proyecto: "uuv", disciplina: "electronica", accion: "inicializar" }), workerOpts: opts })).status, 403);
  assert.equal((await pedirWorker(`/api/archivos/?proyecto=uuv&disciplina=electronica&id=${UUID}&nombre=a.png`, { env, login: "sinrol", method: "POST", headers: { "content-type": "application/octet-stream", "content-length": String(PNG.length) }, body: PNG, workerOpts: opts })).status, 403);
  const dispSin = await (await pedirWorker("/auth/dispositivos", { env, login: "sinrol", workerOpts: opts })).text();
  assert.ok(!dispSin.includes('action="/auth/dispositivos/token"'));

  // 2) Editor D1 solo para electronica -> edita electronica, 403 en mecanica
  const iniElec = await pedirWorker("/api/hardware/", { env, login: "d1elec", method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ proyecto: "uuv", disciplina: "electronica", accion: "inicializar" }), workerOpts: opts });
  assert.equal(iniElec.status, 201);
  const crearElec = await pedirWorker("/api/hardware/", { env, login: "d1elec", method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ proyecto: "uuv", disciplina: "electronica", accion: "crear", pagina: "nueva-d1", titulo: "Nueva D1" }), workerOpts: opts });
  assert.equal(crearElec.status, 201);
  assert.equal((await pedirWorker("/api/hardware/", { env, login: "d1elec", method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ proyecto: "uuv", disciplina: "electronica", pagina: "nueva-d1", md: "# Editada\n", version: 1 }), workerOpts: opts })).status, 200);
  assert.equal((await pedirWorker("/api/hardware/", { env, login: "d1elec", method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ proyecto: "uuv", disciplina: "mecanica", accion: "crear", pagina: "no", titulo: "No" }), workerOpts: opts })).status, 403);

  // Subir y borrar archivos: electronica ok, mecanica 403
  assert.equal((await pedirWorker(`/api/archivos/?proyecto=uuv&disciplina=electronica&id=${UUID}&nombre=placa.png`, { env, login: "d1elec", method: "POST", headers: { "content-type": "application/octet-stream", "content-length": String(PNG.length) }, body: PNG, workerOpts: opts })).status, 201);
  assert.equal((await pedirWorker(`/api/archivos/?proyecto=uuv&disciplina=mecanica&id=${UUID2}&nombre=placa.png`, { env, login: "d1elec", method: "POST", headers: { "content-type": "application/octet-stream", "content-length": String(PNG.length) }, body: PNG, workerOpts: opts })).status, 403);
  assert.equal((await pedirWorker("/api/archivos/", { env, login: "d1elec", method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ proyecto: "uuv", id: UUID }), workerOpts: opts })).status, 200);

  // 3) Admin de ADMIN_USERS puede editar mecanica y borrar/crear
  assert.equal((await pedirWorker("/api/hardware/", { env, login: "superadmin", method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ proyecto: "uuv", disciplina: "mecanica", accion: "crear", pagina: "adm", titulo: "Admin" }), workerOpts: opts })).status, 201);
  assert.equal((await pedirWorker("/api/hardware/", { env, login: "superadmin", method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ proyecto: "uuv", disciplina: "mecanica", pagina: "adm", version: 1 }), workerOpts: opts })).status, 200);
  assert.equal((await pedirWorker(`/api/archivos/?proyecto=uuv&disciplina=mecanica&id=${UUID2}&nombre=cad.png`, { env, login: "superadmin", method: "POST", headers: { "content-type": "application/octet-stream", "content-length": String(PNG.length) }, body: PNG, workerOpts: opts })).status, 201);

  // 4) /auth/dispositivos y emisión de token vts_ para editor D1 y admin
  for (const quien of ["d1elec", "d1proy", "superadmin"]) {
    const c = sesion(quien);
    const pagRes = await pedirWorker("/auth/dispositivos", { env, cookie: c, workerOpts: opts });
    assert.equal(pagRes.status, 200, quien);
    const pagHtml = await pagRes.text();
    assert.ok(pagHtml.includes('action="/auth/dispositivos/token"'), `${quien} ve formulario de token`);
    const idM = /name="id"\s+value="([^"]+)"/.exec(pagHtml);
    const csrfM = /action="\/auth\/dispositivos\/token"[\s\S]*?name="csrf"\s+value="([^"]+)"/.exec(pagHtml);
    assert.ok(idM && csrfM, quien);
    const emitRes = await pedirWorker("/auth/dispositivos/token", {
      env,
      cookie: c,
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ id: idM[1], csrf: csrfM[1], nombre: `CLI ${quien}` }).toString(),
      workerOpts: opts,
    });
    assert.equal(emitRes.status, 200, `crear token para ${quien}`);
    const emitHtml = await emitRes.text();
    const vtsMatch = /vts_[A-Za-z0-9_-]{43}/.exec(emitHtml);
    assert.ok(vtsMatch, `emite token vts_ para ${quien}`);

    // El token vts_ emitido para editor D1 sube un .drawio en electronica, y el de d1elec no sube en mecanica
    if (quien === "d1elec") {
      const drawio = new TextEncoder().encode('<mxfile host="test"><diagram id="a"/></mxfile>');
      const upOk = await pedirWorker(`/api/archivos/?proyecto=uuv&disciplina=electronica&id=00000000-0000-4000-8000-000000000010&nombre=esquema.drawio`, {
        env,
        bearer: vtsMatch[0],
        method: "POST",
        headers: { "content-type": "application/octet-stream", "content-length": String(drawio.length) },
        body: drawio,
        workerOpts: opts,
      });
      assert.equal(upOk.status, 201);
      const upNo = await pedirWorker(`/api/archivos/?proyecto=uuv&disciplina=mecanica&id=00000000-0000-4000-8000-000000000011&nombre=esquema.drawio`, {
        env,
        bearer: vtsMatch[0],
        method: "POST",
        headers: { "content-type": "application/octet-stream", "content-length": String(drawio.length) },
        body: drawio,
        workerOpts: opts,
      });
      assert.equal(upNo.status, 403);
    }
  }
});

test(".dev.vars.example incluye ADMIN_USERS= y GITHUB_API_TOKEN= sin valores", () => {
  const lineas = leer(".dev.vars.example").split(/\r?\n/).map((l) => l.trim());
  assert.ok(lineas.includes("ADMIN_USERS="), "falta ADMIN_USERS=");
  assert.ok(lineas.includes("GITHUB_API_TOKEN="), "falta GITHUB_API_TOKEN=");
});

test("integración: hardware-core y archivos-core siguen funcionando con fakeRedis() sin env.DB", async () => {
  const { crearHandler: crearHw } = await import("../lib/hardware-core.mjs");
  const { crearHandler: crearArch } = await import("../lib/archivos-core.mjs");
  const redis = fakeRedis();
  const hw = crearHw({ env: { SESSION_SECRET: SECRET }, redis, proyectos: PROYECTOS, plantillas: PLANTILLAS, restringidos: DEMO, ahora: () => T0 });
  const arch = crearArch({
    env: { SESSION_SECRET: SECRET },
    redis,
    blob: {
      objetos: new Map(),
      async subir(k, s) { this.objetos.set(k, new Uint8Array(await new Response(s).arrayBuffer())); },
      async leer(k) { const o = this.objetos.get(k); return o ? { stream: new Response(o).body, size: o.length } : null; },
      async borrar(k) { this.objetos.delete(k); },
    },
    proyectos: PROYECTOS,
    restringidos: DEMO,
    ahora: () => T0,
  });

  const ini = await hw(new Request(`${ORIGIN}/api/hardware/`, { method: "POST", headers: { cookie: sesion("elecedit"), origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ proyecto: "uuv", disciplina: "electronica", accion: "inicializar" }) }));
  assert.equal(ini.status, 201);
  assert.equal((await hw(new Request(`${ORIGIN}/api/hardware/`, { method: "POST", headers: { cookie: sesion("ana"), origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ proyecto: "uuv", disciplina: "mecanica", accion: "inicializar" }) }))).status, 403);

  const sub = await arch(new Request(`${ORIGIN}/api/archivos/?proyecto=uuv&disciplina=electronica&id=${UUID}&nombre=p.png`, { method: "POST", headers: { cookie: sesion("elecedit"), origin: ORIGIN, "content-type": "application/octet-stream", "content-length": String(PNG.length) }, body: PNG }));
  assert.equal(sub.status, 201);
  assert.equal((await arch(new Request(`${ORIGIN}/api/archivos/?proyecto=uuv&disciplina=mecanica&id=${UUID2}&nombre=p.png`, { method: "POST", headers: { cookie: sesion("elecedit"), origin: ORIGIN, "content-type": "application/octet-stream", "content-length": String(PNG.length) }, body: PNG }))).status, 403);
});
