// Lote editor-global · rol «editor» para todo el portal (hilo 3 de CodeRabbit en el PR 83).
// Cubre: migración 0008, esEditorGlobal/esEditor, alta y baja desde /api/admin/roles, panel /admin (lógica pura y
// plantilla), borrado con aprobaciones, «Publicar» (comprobación en el servidor, inputs origen/solicitante y estado real),
// tools/proyecto-valido.mjs con PORTAL_SERVICE_LOGIN, deploy-cloudflare.yml y README.
// Todo con D1 de prueba (node:sqlite + migrations/*.sql) y el Worker real; GitHub siempre simulado.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { crearD1, archivosMigracion } from "./fixtures/d1-sqlite.mjs";
import {
  T0,
  alta,
  aprobar,
  crearEnv,
  darRol,
  enPapelera,
  pedir,
  solicitar,
  sql,
} from "./fixtures/r8-borrado.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const leer = (rel) => {
  const url = new URL(`../${rel}`, import.meta.url);
  return existsSync(url) ? readFileSync(url, "utf8").replace(/\r\n/g, "\n") : "";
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

// Fila de editor global tal como la define la spec: rol='editor', proyecto='' y disciplina=''.
const darGlobal = (env, login) => darRol(env, login, { rol: "editor", proyecto: "", disciplina: "" });

function d1Roto() {
  const err = () => {
    throw new Error("D1_ERROR: base de datos caída");
  };
  return { prepare: err, batch: err, exec: err };
}

function mockGithubUsuario(login, name = "") {
  return async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://api.github.com/users/")) return Response.json({ login, name, avatar_url: "https://avatars.githubusercontent.com/u/7" });
    throw new Error(`URL inesperada: ${url}`);
  };
}

const PROYECTOS = [
  { id: "uuv", name: "UUV", editoresDocs: ["docuser"], disciplinas: { electronica: { plantilla: "electronica", editores: ["elecedit"] } } },
  { id: "solo-hw", name: "Solo hardware", editoresDocs: [], disciplinas: { mecanica: { plantilla: "mecanica", editores: [] } } },
];

// ---------- 1. Migración 0008 ----------

test("1 · migración 0008: existe, es idempotente, no borra datos y crea el índice de editores globales", () => {
  const archivos = archivosMigracion();
  const m = archivos.find((f) => /^0008_[\w-]+\.sql$/.test(f));
  assert.ok(m, "debe existir migrations/0008_*.sql");
  const src = leer(`migrations/${m}`);
  assert.doesNotMatch(src, /\bBEGIN\b|\bCOMMIT\b|\bDROP\b|\bDELETE\b|\bUPDATE\b|\bALTER\s+TABLE\b/i, "solo añade: nada que borre, cambie o reescriba filas");
  assert.match(src, /CREATE\s+(UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+roles_editor_global\b/i);

  const db = crearD1();
  try {
    db.sqlite.prepare("INSERT INTO roles (login, rol, proyecto, disciplina, otorgado_por, creado) VALUES ('Gina', 'editor', '', '', 'jefe', ?)").run(T0);
    db.sqlite.prepare("INSERT INTO roles (login, rol, proyecto, disciplina, otorgado_por, creado) VALUES ('ana', 'editor', 'uuv', '', 'jefe', ?)").run(T0);
    const antes = db.sqlite.prepare("SELECT * FROM roles ORDER BY id").all();
    db.sqlite.exec(src); // aplicarla otra vez no falla ni toca filas
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM roles ORDER BY id").all(), antes);
    const idx = db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'roles_editor_global'").get();
    assert.ok(idx, "índice roles_editor_global creado");
  } finally {
    db.cerrar();
  }
});

// ---------- 2. roles-core: esEditorGlobal y esEditor ----------

test("2 · esEditorGlobal: admins (env o D1) y filas editor/''/'' cuentan; editores de proyecto no; D1 caído cierra", async () => {
  const mod = await import("../lib/roles-core.mjs");
  assert.equal(typeof mod.esEditorGlobal, "function", "roles-core exporta esEditorGlobal");
  const db = crearD1();
  try {
    const ins = db.sqlite.prepare("INSERT INTO roles (login, rol, proyecto, disciplina, otorgado_por, creado) VALUES (?, ?, ?, ?, 'jefe', ?)");
    ins.run("Gina", "editor", "", "", T0);
    ins.run("AdminD1", "admin", "", "", T0);
    ins.run("ProyEd", "editor", "uuv", "", T0);
    ins.run("ElecEd", "editor", "uuv", "electronica", T0);
    const env = { ADMIN_USERS: "EnvAdmin" };
    for (const l of ["gina", "GINA", "admind1", "envadmin"]) assert.equal(await mod.esEditorGlobal(l, { env, db }), true, l);
    for (const l of ["proyed", "eleced", "nadie", "", null, "-malo"]) assert.equal(await mod.esEditorGlobal(l, { env, db }), false, String(l));
    assert.equal(await mod.esEditorGlobal("gina", { env, db: d1Roto() }), false, "D1 caído: cerrado");
    assert.equal(await mod.esEditorGlobal("envadmin", { env, db: d1Roto() }), true, "ADMIN_USERS no depende de D1");
  } finally {
    db.cerrar();
  }
});

test("2 · esEditor: un editor global vale en cualquier proyecto y disciplina; editoresDocs y editores de proyecto siguen igual", async () => {
  const { esEditor } = await import("../lib/roles-core.mjs");
  const db = crearD1();
  try {
    const ins = db.sqlite.prepare("INSERT INTO roles (login, rol, proyecto, disciplina, otorgado_por, creado) VALUES (?, ?, ?, ?, 'jefe', ?)");
    ins.run("Gina", "editor", "", "", T0);
    ins.run("ProyEd", "editor", "uuv", "", T0);
    const op = { env: {}, db, proyectos: PROYECTOS };
    for (const [p, d] of [["uuv", ""], ["uuv", "electronica"], ["solo-hw", ""], ["solo-hw", "mecanica"], ["registro-d1", ""]]) {
      assert.equal(await esEditor("gina", p, d, op), true, `gina en ${p}/${d}`);
    }
    assert.equal(await esEditor("proyed", "solo-hw", "", op), false, "editor de uuv no se vuelve global");
    assert.equal(await esEditor("docuser", "uuv", "", op), true, "editoresDocs sigue valiendo");
    assert.equal(await esEditor("docuser", "solo-hw", "", op), false);
    assert.equal(await esEditor("gina", "uuv", "", { ...op, db: d1Roto() }), false, "D1 caído: cerrado");
    assert.equal(await esEditor("gina", "", "", op), false, "sin proyecto no hay permiso");
  } finally {
    db.cerrar();
  }
});

// ---------- 3. API /api/admin/roles con rol «editor-global» ----------

test("3 · /api/admin/roles: alta, listado y baja de un editor global; validaciones, mismo origen y solo admins", async () => {
  const env = crearEnv();
  const post = (body, extra = {}) => pedir(env, "/api/admin/roles", { login: "jefe", method: "POST", body, ...extra });

  globalThis.fetch = mockGithubUsuario("Gina", "Gina <b>Ruiz</b>");
  // Validaciones: el alcance global no admite proyecto ni disciplina; «editor» con proyecto vacío sigue siendo 400.
  for (const malo of [
    { login: "gina", rol: "editor-global", proyecto: "uuv" },
    { login: "gina", rol: "editor-global", disciplina: "electronica" },
    { login: "-mal", rol: "editor-global" },
    { login: "gina", rol: "editor", proyecto: "" },
  ]) {
    assert.equal((await post(malo)).status, 400, JSON.stringify(malo));
  }
  assert.equal((await post({ login: "gina", rol: "editor-global" }, { origin: "https://evil.example" })).status, 403, "mismo origen");
  assert.equal((await pedir(env, "/api/admin/roles", { login: "ana", method: "POST", body: { login: "gina", rol: "editor-global" } })).status, 403, "solo admins");
  assert.equal(sql(env).prepare("SELECT count(*) AS n FROM roles").get().n, 0, "nada escrito todavía");

  const r = await post({ login: "gina", rol: "editor-global" });
  assert.equal(r.status, 201);
  const j = await r.json();
  assert.equal(j.rol.rol, "editor-global");
  assert.equal(j.rol.proyecto, "");
  assert.equal(j.rol.disciplina, "");
  const fila = sql(env).prepare("SELECT login, rol, proyecto, disciplina, otorgado_por FROM roles WHERE id = ?").get(j.rol.id);
  assert.deepEqual({ ...fila }, { login: "Gina", rol: "editor", proyecto: "", disciplina: "", otorgado_por: "jefe" });
  assert.equal((await post({ login: "GINA", rol: "editor-global" })).status, 409, "duplicado sin distinguir mayúsculas");

  const lista = await (await pedir(env, "/api/admin/roles", { login: "jefe" })).json();
  const item = lista.roles.find((x) => x.id === j.rol.id);
  assert.equal(item?.rol, "editor-global", "GET distingue al editor global");

  assert.equal((await pedir(env, "/api/admin/roles", { login: "jefe", method: "DELETE", body: { id: j.rol.id } })).status, 200);
  assert.equal(sql(env).prepare("SELECT count(*) AS n FROM roles").get().n, 0);
});

test("3 · un editor global no entra a /admin ni a /api/admin* (siguen exigiendo admin)", async () => {
  const env = crearEnv();
  await alta(env);
  darGlobal(env, "gina");
  for (const path of ["/admin/", "/admin/proyectos/"]) {
    assert.equal((await pedir(env, path, { login: "gina" })).status, 403, path);
  }
  assert.equal((await pedir(env, "/api/admin/roles", { login: "gina" })).status, 403);
  assert.equal((await pedir(env, "/api/admin/proyectos", { login: "gina" })).status, 403);
  assert.equal((await pedir(env, "/api/admin/proyectos/publicar", { login: "gina", method: "POST", body: { proyecto: "p-uno" } })).status, 403);
});

// ---------- 4. Integración: hardware, borrado y tokens de subida ----------

test("4 · hardware: un editor global edita cualquier disciplina (editable y escritura); no recibe formulario de tokens vts_ en este lote", async () => {
  const env = crearEnv();
  darGlobal(env, "gina");
  const url = "/api/hardware/?proyecto=uuv&disciplina=electronica";
  assert.equal((await (await pedir(env, url, { login: "nadie" })).json()).editable, false);
  assert.equal((await (await pedir(env, url, { login: "gina" })).json()).editable, true);
  const ini = await pedir(env, "/api/hardware/", { login: "gina", method: "POST", body: { proyecto: "uuv", disciplina: "mecanica", accion: "inicializar" } });
  assert.equal(ini.status, 201);
  // Fuera de alcance: esEditorDeAlgunHardware no cambia (no se tocan los tokens vts_ ni /auth/dispositivos).
  const html = await (await pedir(env, "/auth/dispositivos", { login: "gina" })).text();
  assert.ok(!html.includes('action="/auth/dispositivos/token"'));
});

test("4 · borrado: la aprobación de un editor global cuenta y deja de contar si pierde el rol", async () => {
  const env = crearEnv();
  await alta(env);
  darGlobal(env, "gina");
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201);
  mock.timers.setTime(T0 + 60_000);
  const a = await aprobar(env, "gina", "p-uno");
  assert.equal(a.status, 200, "un editor global aprueba");
  assert.equal((await a.json()).solicitud.validas, 2);
  mock.timers.setTime(T0 + 120_000);
  const b = await aprobar(env, "ana", "p-uno");
  assert.equal(b.status, 200);
  assert.equal((await b.json()).papelera, true, "jefe + gina + ana = 3 aprobaciones vigentes");
  assert.equal(enPapelera(env, "p-uno"), true);

  const env2 = crearEnv();
  await alta(env2);
  darGlobal(env2, "gina");
  assert.equal((await solicitar(env2, "jefe", "p-uno")).status, 201);
  assert.equal((await aprobar(env2, "gina", "p-uno")).status, 200);
  sql(env2).prepare("DELETE FROM roles WHERE lower(login) = 'gina'").run();
  const c = await aprobar(env2, "ana", "p-uno");
  assert.equal(c.status, 200);
  const jc = await c.json();
  assert.equal(jc.papelera, false, "la aprobación de gina ya no está vigente");
  assert.equal(jc.solicitud.validas, 2);
});

// ---------- 5. Publicar ----------

test("5 · puedePublicar: admin, editor global, editor D1 del proyecto o editoresDocs; nadie más; D1 caído cierra", async () => {
  const mod = await import("../lib/proyectos-core.mjs");
  assert.equal(typeof mod.puedePublicar, "function", "proyectos-core exporta puedePublicar");
  const db = crearD1();
  try {
    const ins = db.sqlite.prepare("INSERT INTO roles (login, rol, proyecto, disciplina, otorgado_por, creado) VALUES (?, ?, ?, ?, 'jefe', ?)");
    ins.run("Gina", "editor", "", "", T0);
    ins.run("ana", "editor", "p-uno", "", T0);
    ins.run("elena", "editor", "p-uno", "electronica", T0);
    const op = { env: { ADMIN_USERS: "jefe" }, db, proyectos: PROYECTOS };
    assert.equal(await mod.puedePublicar("jefe", "solo-hw", op), true);
    assert.equal(await mod.puedePublicar("gina", "solo-hw", op), true, "editor global con editoresDocs vacío");
    assert.equal(await mod.puedePublicar("ana", "p-uno", op), true);
    assert.equal(await mod.puedePublicar("docuser", "uuv", op), true);
    assert.equal(await mod.puedePublicar("ana", "uuv", op), false);
    assert.equal(await mod.puedePublicar("elena", "p-uno", op), false, "editor de una sola disciplina no publica");
    assert.equal(await mod.puedePublicar("nadie", "uuv", op), false);
    assert.equal(await mod.puedePublicar("gina", "uuv", { ...op, db: d1Roto() }), false);
  } finally {
    db.cerrar();
  }
});

test("5 · publicar: despacha con origen=portal y solicitante=<login>, y no dice publicado: true", async () => {
  const env = { ...crearEnv(), DEPLOY_DISPATCH_TOKEN: "ghp_SECRETO_DISPATCH_1" };
  await alta(env);
  const llamadas = [];
  globalThis.fetch = async (url, init = {}) => {
    llamadas.push({ url: String(url), init });
    return new Response(null, { status: 204 });
  };
  const r = await pedir(env, "/api/admin/proyectos/publicar", { login: "jefe", method: "POST", body: { proyecto: "p-uno" } });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.notEqual(j.publicado, true, "un despacho aceptado no es un proyecto publicado");
  assert.equal(j.despachado, true);
  assert.equal(typeof j.mensaje, "string");
  assert.ok(j.mensaje.length > 0);
  assert.equal(llamadas.length, 1);
  assert.deepEqual(JSON.parse(llamadas[0].init.body), { ref: "main", inputs: { proyecto: "p-uno", origen: "portal", solicitante: "jefe" } });

  // Fallo del despacho: 502 y en ningún caso publicado: true.
  globalThis.fetch = async () => new Response(JSON.stringify({ message: "Unexpected inputs" }), { status: 422 });
  const f = await pedir(env, "/api/admin/proyectos/publicar", { login: "jefe", method: "POST", body: { proyecto: "p-uno" } });
  assert.equal(f.status, 502);
  const jf = await f.json();
  assert.notEqual(jf.publicado, true);
  assert.notEqual(jf.despachado, true);
});

// ---------- 6. tools/proyecto-valido.mjs ----------

const SHA = "0123456789abcdef0123456789abcdef01234567";
const LISTA = [
  { id: "uuv", editoresDocs: ["cyuxSz"] },
  { id: "solo-hw", editoresDocs: [] },
  { id: "sin-lista" },
];

test("6 · validarDisparo: la cuenta de servicio del portal pasa solo con PORTAL_SERVICE_LOGIN y origen=portal", async () => {
  const { validarDisparo } = await import("../tools/proyecto-valido.mjs");
  const ok = (c) => validarDisparo(c, LISTA).ok;
  const base = { sha: "", remitente: "svc-portal", origen: "portal", servicio: "svc-portal" };
  for (const p of ["uuv", "solo-hw", "sin-lista"]) assert.equal(ok({ ...base, proyecto: p }), true, `servicio en ${p}`);
  assert.equal(ok({ ...base, proyecto: "solo-hw", remitente: "SVC-Portal" }), true, "sin distinguir mayúsculas");
  assert.equal(ok({ ...base, proyecto: "solo-hw", remitente: "portal-app[bot]", servicio: "portal-app[bot]" }), true, "admite cuentas [bot] de una GitHub App");

  // Falla cerrado.
  assert.equal(ok({ ...base, proyecto: "solo-hw", servicio: "" }), false, "variable vacía no exime");
  assert.equal(ok({ ...base, proyecto: "solo-hw", servicio: undefined }), false);
  assert.equal(ok({ ...base, proyecto: "solo-hw", remitente: "", servicio: "" }), false, "remitente y variable vacíos no coinciden");
  for (const raro of ["*", "svc-portal,otro", " svc-portal", "svc portal", "-svc"]) {
    assert.equal(ok({ ...base, proyecto: "solo-hw", servicio: raro, remitente: raro }), false, `servicio inválido ${JSON.stringify(raro)}`);
  }
  assert.equal(ok({ ...base, proyecto: "solo-hw", origen: "" }), false, "sin origen=portal no exime");
  assert.equal(ok({ ...base, proyecto: "solo-hw", origen: "otro" }), false);
  assert.equal(ok({ ...base, proyecto: "solo-hw", remitente: "intruso" }), false, "otro remitente con origen=portal no pasa");
  assert.equal(ok({ ...base, proyecto: "no-existe" }), false, "el proyecto se sigue validando");
  assert.equal(ok({ ...base, proyecto: "uuv", sha: "malo" }), false, "el sha se sigue validando");

  // editoresDocs sigue valiendo, con o sin variable; solicitante nunca autoriza.
  assert.equal(ok({ proyecto: "uuv", sha: SHA, remitente: "cyuxSz" }), true);
  assert.equal(ok({ proyecto: "uuv", sha: SHA, remitente: "cyuxSz", servicio: "svc-portal", origen: "" }), true);
  assert.equal(ok({ proyecto: "uuv", sha: "", remitente: "intruso", origen: "portal", servicio: "svc-portal", solicitante: "cyuxSz" }), false);
});

test("6 · lineaSolicitante: registra un login válido y nunca repite una entrada inválida", async () => {
  const { lineaSolicitante } = await import("../tools/proyecto-valido.mjs");
  assert.equal(typeof lineaSolicitante, "function", "proyecto-valido exporta lineaSolicitante");
  assert.match(lineaSolicitante("Ana-Lopez"), /@Ana-Lopez\b/);
  assert.equal(lineaSolicitante(""), "");
  assert.equal(lineaSolicitante(undefined), "");
  for (const malo of ["x\n::error::inyectado", "$(id)", "a b", "-ana"]) {
    const l = lineaSolicitante(malo);
    assert.equal(typeof l, "string");
    assert.doesNotMatch(l, /::error::|\$\(id\)|a b|-ana/);
  }
});

const CLI = fileURLToPath(new URL("../tools/proyecto-valido.mjs", import.meta.url));
const correr = (args, extraEnv = {}) => {
  const env = { ...process.env };
  for (const k of ["PORTAL_SERVICE_LOGIN", "ORIGEN", "SOLICITANTE"]) delete env[k];
  return spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: { ...env, ...extraEnv } });
};

test("6 · CLI: lee PORTAL_SERVICE_LOGIN, ORIGEN y SOLICITANTE del entorno; falla cerrado y no repite entradas", () => {
  const conServicio = { PORTAL_SERVICE_LOGIN: "svc-portal", ORIGEN: "portal", SOLICITANTE: "ana" };
  const r = correr(["uuv", "", "svc-portal"], conServicio);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /@ana\b/, "registra al solicitante en el log");
  assert.equal(correr(["uuv", "", "svc-portal"], { ...conServicio, PORTAL_SERVICE_LOGIN: "" }).status, 1, "variable vacía: falla");
  assert.equal(correr(["uuv", "", "svc-portal"], { ...conServicio, ORIGEN: "" }).status, 1, "sin origen=portal: falla");
  assert.equal(correr(["uuv", "", "svc-portal"]).status, 1, "sin variables: falla");
  const iny = correr(["uuv", "", "svc-portal"], { ...conServicio, SOLICITANTE: "x\n::error::inyectado" });
  assert.equal(iny.status, 0, "el solicitante no autoriza ni bloquea");
  assert.doesNotMatch(iny.stdout + iny.stderr, /::error::inyectado/);
});

// ---------- 7. deploy-cloudflare.yml ----------

test("7 · deploy-cloudflare: declara origen y solicitante, y pasa vars.PORTAL_SERVICE_LOGIN por env al validar", () => {
  const y = leer(".github/workflows/deploy-cloudflare.yml")
    .split("\n")
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");
  const disp = y.split(/\n\s+repository_dispatch:/)[0];
  for (const input of ["origen", "solicitante"]) {
    assert.match(disp, new RegExp(`\\n(\\s+)${input}:\\s*\\n(?:\\1\\s+.*\\n)*?\\1\\s+required:\\s*false\\b`), `inputs.${input} opcional`);
  }
  assert.match(y, /PORTAL_SERVICE_LOGIN:\s*\$\{\{\s*vars\.PORTAL_SERVICE_LOGIN\s*\}\}/);
  assert.match(y, /ORIGEN:\s*\$\{\{\s*inputs\.origen\s*\}\}/, "origen solo de workflow_dispatch, nunca de client_payload");
  assert.match(y, /SOLICITANTE:\s*\$\{\{\s*inputs\.solicitante\s*\}\}/);
  assert.doesNotMatch(y, /client_payload\.(origen|solicitante)/);
  assert.match(y, /node tools\/proyecto-valido\.mjs "\$PROYECTO" "\$SHA" "\$REMITENTE"/, "la llamada no cambia");
  assert.doesNotMatch(y, /run:[^\n]*\$\{\{[^}]*(solicitante|origen|PORTAL_SERVICE_LOGIN)/i, "nada de interpolar en run:");
});

// ---------- 8. Panel /admin (lógica pura y plantilla) ----------

test("8 · admin-roles: cuerpo, etiqueta, normalización y agrupación del editor global", async () => {
  const lib = await import("../src/lib/admin-roles.ts");
  assert.deepEqual(lib.cuerpoCrearRol({ login: " @gina ", rol: "editor-global", proyecto: "uuv", disciplina: "electronica" }), { login: "gina", rol: "editor-global" });
  assert.match(lib.etiquetaAlcance({ rol: "editor-global", proyecto: "", disciplina: "" }), /todo el portal/i);
  const resp = lib.normalizarRespuestaRoles({ roles: [{ id: 3, login: "gina", rol: "editor-global", proyecto: "", disciplina: "" }, { id: 4, login: "ana", rol: "editor", proyecto: "uuv", disciplina: "" }] });
  assert.equal(resp.roles.find((x) => x.login === "gina")?.rol, "editor-global");
  const g = lib.agruparRolesPorProyecto(resp.roles, [{ id: "uuv", nombre: "UUV", disciplinas: [] }]);
  assert.deepEqual(g.editoresGlobales.map((x) => x.login), ["gina"]);
  assert.ok(!g.proyectos.some((p) => p.editores.some((e) => e.login === "gina")), "no aparece como «Sin proyecto»");
});

test("8 · /admin: la plantilla ofrece «Editor global» y el script lo pinta sin innerHTML", () => {
  const page = leer("src/pages/admin/index.astro");
  assert.match(page, /<option value="editor-global">[^<]*global[^<]*<\/option>/i);
  const script = leer("src/scripts/admin-roles.ts");
  assert.match(script, /editor-global/);
  assert.match(script, /editoresGlobales/);
  // Lote admin-enlace: regex ampliada (también `.innerHTML +=`, `outerHTML` y lecturas de innerHTML).
  assert.doesNotMatch(script, /\.(inner|outer)HTML\b|insertAdjacentHTML/, "datos del usuario solo por textContent");
});

// ---------- 9. README ----------

test("9 · README: documenta el editor global, PORTAL_SERVICE_LOGIN y la migración 0008 en remoto", () => {
  const r = leer("README.md");
  assert.match(r, /PORTAL_SERVICE_LOGIN/);
  assert.match(r, /0008_/);
  assert.match(r, /d1 migrations apply docs-site --remote/);
  assert.match(r, /editor global/i);
  assert.match(r, /solicitante/);
});
