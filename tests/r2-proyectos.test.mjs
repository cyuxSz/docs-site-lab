// Lote R2 · Alta visual de proyectos y build combinado:
// migración 0004_proyectos.sql, lib/proyectos-core.mjs, APIs /api/admin/proyectos y /api/admin/proyectos/publicar,
// integración runtime en Worker/cores, tools/registro-proyectos.mjs, tools/proyecto-valido.mjs, tools/fetch.mjs y deploy-cloudflare.yml.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crearD1, archivosMigracion } from "./fixtures/d1-sqlite.mjs";
import { DEMO } from "./fixtures/acceso-demo.mjs";
import { insertarToken } from "./fixtures/subida.mjs";
import PROYECTOS_REALES from "../projects.json" with { type: "json" };

const ROOT = new URL("../", import.meta.url);
const RAIZ = fileURLToPath(ROOT);
const leer = (rel) => readFileSync(new URL(rel, ROOT), "utf8");

const SECRET = "p".repeat(40);
const ORIGIN = "https://docs-site-lab.ejemplo.workers.dev";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const UUID = "3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a90";

const PROYECTOS_BASE = [
  {
    id: "uuv",
    name: "UUV · uuv_software",
    summary: "Submarino autónomo.",
    repo: "cyuxSz/uuv-docs-lab",
    branch: "main",
    editoresDocs: ["cyuxSz"],
    disciplinas: {
      electronica: { plantilla: "electronica", editores: ["cyuxSz"] },
      mecanica: { plantilla: "mecanica", editores: ["cyuxSz"] },
    },
  },
];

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
  return {
    llamadas,
    env: {
      GITHUB_CLIENT_ID: "cid",
      GITHUB_CLIENT_SECRET: "csecret",
      SESSION_SECRET: SECRET,
      ALLOWED_ORG: "vanttec",
      ALLOWED_USERS: "",
      ADMIN_USERS: "jefe",
      DB: crearD1(),
      ASSETS,
      ARCHIVOS: fakeR2(),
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

async function pedirWorker(path, { env, login, cookie, bearer, method = "GET", headers = {}, body, origin = ORIGIN, workerOpts } = {}) {
  const { crearWorker } = await import("../worker/index.mjs");
  const w = crearWorker(workerOpts ?? { restringidos: DEMO, proyectos: PROYECTOS_BASE });
  const h = { ...headers };
  if (cookie) h.cookie = cookie;
  else if (login) h.cookie = sesion(login);
  if (bearer) h.authorization = `Bearer ${bearer}`;
  if (method !== "GET" && method !== "HEAD" && origin && !("origin" in h)) h.origin = origin;
  return w.fetch(new Request(`${ORIGIN}${path}`, { method, headers: h, body }), env, { waitUntil() {}, passThroughOnException() {} });
}

const proyectoBase = (extra = {}) => ({
  id: "asv-2026",
  nombre: "ASV · Navegación",
  resumen: "Vehículo de superficie autónomo para competencias.",
  repo: "vanttec/asv_software",
  rama: "main",
  kind: "superficie",
  tagline: "Vehículo de superficie",
  theme: { accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" },
  disciplinas: ["electronica", "mecanica"],
  editores: ["ana", "beto"],
  estado: "borrador",
  ...extra,
});

// ---------- 1. Migración 0004_proyectos.sql ----------

test("migración 0004_proyectos.sql: sin BEGIN/COMMIT/DROP TABLE, se aplica limpia con crearD1() y valida estado", () => {
  const archivos = archivosMigracion();
  assert.ok(archivos.includes("0004_proyectos.sql"), "debe existir migrations/0004_proyectos.sql");
  const sql = leer("migrations/0004_proyectos.sql");
  assert.doesNotMatch(sql, /\bBEGIN\b|\bCOMMIT\b|\bDROP\s+TABLE\b/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS proyectos_registro\b/i);

  const db = crearD1();
  try {
    const cols = db.sqlite.prepare("PRAGMA table_info(proyectos_registro)").all().map((c) => c.name);
    assert.deepEqual(cols, [
      "id",
      "nombre",
      "resumen",
      "repo",
      "rama",
      "kind",
      "tagline",
      "theme_accent",
      "theme_deep",
      "theme_warm",
      "disciplinas",
      "editores_docs",
      "estado",
      "creado_por",
      "creado",
      "actualizado",
    ]);

    db.sqlite
      .prepare("INSERT INTO proyectos_registro (id, nombre, resumen, estado, creado_por, creado, actualizado) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("usv-test", "USV Test", "Resumen", "borrador", "jefe", T0, T0);
    db.sqlite
      .prepare("INSERT INTO proyectos_registro (id, nombre, resumen, estado, creado_por, creado, actualizado) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("uuv-test", "UUV Test", "Resumen", "activo", "jefe", T0, T0);

    assert.throws(
      () =>
        db.sqlite
          .prepare("INSERT INTO proyectos_registro (id, nombre, resumen, estado, creado_por, creado, actualizado) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run("malo", "Malo", "Resumen", "publicado", "jefe", T0, T0),
      /CHECK constraint failed/,
      "solo admite estado borrador o activo",
    );
  } finally {
    db.cerrar();
  }
});

// ---------- 2. lib/proyectos-core.mjs: reglas estáticas y helpers ----------

test("proyectos-core: sin process.env, sin vercel/upstash y sin imports prohibidos de node:*", () => {
  const src = leer("lib/proyectos-core.mjs");
  assert.doesNotMatch(src, /process\.env/);
  assert.doesNotMatch(src, /vercel|upstash/i);
  assert.doesNotMatch(src, /from\s+["']node:(?!crypto|buffer)/);
});

test("proyectos-core: exporta constantes, normalizarDisciplinas y checklistProyecto", async () => {
  const mod = await import("../lib/proyectos-core.mjs");
  assert.ok(mod.RE_ID_PROYECTO instanceof RegExp);
  assert.ok(mod.RE_REPO instanceof RegExp);
  assert.ok(mod.RE_RAMA instanceof RegExp);
  assert.ok(mod.RE_HEX instanceof RegExp);
  assert.ok(Array.isArray(mod.IDS_RESERVADOS) || mod.IDS_RESERVADOS instanceof Set);
  const reservados = [...mod.IDS_RESERVADOS];
  for (const r of ["admin", "acerca", "guia", "auth", "api", "pagefind", "_astro", "vendor", "excalidraw", "404"]) {
    assert.ok(reservados.includes(r), `IDS_RESERVADOS debe incluir ${r}`);
  }
  assert.deepEqual([...mod.PLANTILLAS_VALIDAS], ["electronica", "mecanica"]);

  assert.deepEqual(mod.normalizarDisciplinas(["electronica"]), {
    electronica: { plantilla: "electronica", editores: [] },
  });
  assert.deepEqual(
    mod.normalizarDisciplinas({ mecanica: { plantilla: "mecanica", editores: ["ana"] }, electronica: true }),
    {
      electronica: { plantilla: "electronica", editores: [] },
      mecanica: { plantilla: "mecanica", editores: ["ana"] },
    },
  );
  assert.deepEqual(mod.normalizarDisciplinas(null), {});
  assert.throws(() => mod.normalizarDisciplinas(["quimica"]));
  assert.throws(() => mod.normalizarDisciplinas({ electronica: { plantilla: "otra" } }));

  const pasosRepo = mod.checklistProyecto({
    id: "asv-2026",
    repo: "vanttec/asv_software",
    disciplinas: { electronica: { plantilla: "electronica", editores: [] } },
  });
  const txtRepo = JSON.stringify(pasosRepo);
  assert.ok(txtRepo.includes("node tools/kit-proyecto.mjs vanttec/asv_software --id asv-2026"));
  assert.ok(txtRepo.includes("PROMPT-WIKI.md") && txtRepo.includes("/generar-wiki"));
  assert.ok(txtRepo.includes("/asv-2026/auditoria/"));
  assert.ok(txtRepo.includes("tools/importar-notion.mjs"));
  assert.ok(txtRepo.includes("/admin/"));

  const pasosHw = mod.checklistProyecto({
    id: "banco-hw",
    repo: "",
    disciplinas: { electronica: { plantilla: "electronica", editores: [] } },
  });
  const txtHw = JSON.stringify(pasosHw);
  assert.ok(!txtHw.includes("kit-proyecto.mjs"), "solo-hardware no pide kit de repo");
  assert.ok(txtHw.includes("/banco-hw/auditoria/"));
  assert.ok(txtHw.includes("tools/importar-notion.mjs"));
  assert.ok(txtHw.includes("/admin/"));
});

// ---------- 3. Puertas y API /api/admin/proyectos ----------

test("puertas /api/admin/proyectos y /publicar: 401 sin sesión, 403 no admin, 403 alcance con vts_", async () => {
  const { env } = crearEnv();
  const { token: vts } = insertarToken(env, { login: "jefe" });

  for (const ruta of ["/api/admin/proyectos", "/api/admin/proyectos/", "/api/admin/proyectos/publicar", "/api/admin/proyectos/publicar/"]) {
    assert.equal((await pedirWorker(ruta, { env })).status, 401, `sin sesión ${ruta}`);
    assert.equal((await pedirWorker(ruta, { env, login: "ana" })).status, 403, `no admin ${ruta}`);
    const rVts = await pedirWorker(ruta, { env, bearer: vts });
    assert.equal(rVts.status, 403, `vts_ ${ruta}`);
    assert.equal((await rVts.json()).codigo, "alcance");
  }
});

test("API /api/admin/proyectos: GET devuelve estructura completa y 503 sin DB", async () => {
  const { env } = crearEnv();
  const res = await pedirWorker("/api/admin/proyectos", { env, login: "jefe" });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.yo, "jefe");
  assert.deepEqual(data.proyectosRegistro, []);
  assert.ok(Array.isArray(data.proyectosEstaticos) && data.proyectosEstaticos.some((p) => p.id === "uuv"));
  assert.equal(data.tieneDispatchToken, false);

  const envConToken = crearEnv({ DEPLOY_DISPATCH_TOKEN: "ghp_secreto_dispatch" }).env;
  const resTok = await pedirWorker("/api/admin/proyectos", { env: envConToken, login: "jefe" });
  assert.equal(resTok.status, 200);
  const jTok = await resTok.json();
  assert.equal(jTok.tieneDispatchToken, true);
  assert.ok(!JSON.stringify(jTok).includes("ghp_secreto_dispatch"), "no filtra el token");

  assert.equal((await pedirWorker("/api/admin/proyectos", { env: { ...env, DB: undefined }, login: "jefe" })).status, 503);
  assert.equal((await pedirWorker("/api/admin/proyectos", { env: { ...env, DB: d1Roto() }, login: "jefe" })).status, 503);
});

test("API /api/admin/proyectos: POST valida todos los campos, duplicados (409), JSON, mismo origen y rate limit", async () => {
  const { env } = crearEnv();
  const post = (body, extra = {}) =>
    pedirWorker("/api/admin/proyectos", {
      env,
      login: "jefe",
      method: "POST",
      headers: { "content-type": "application/json", ...extra.headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
      ...extra,
    });

  // 405, 415, 403 origin
  const m405 = await pedirWorker("/api/admin/proyectos", { env, login: "jefe", method: "PUT", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(m405.status, 405);
  assert.equal((await post(proyectoBase(), { headers: { "content-type": "text/plain" } })).status, 415);
  assert.equal((await post(proyectoBase(), { origin: "https://evil.example" })).status, 403);
  assert.equal((await post(proyectoBase(), { origin: null })).status, 403);

  // Validaciones 400
  const invalidos = [
    ["id vacío", proyectoBase({ id: "" })],
    ["id mayúsculas", proyectoBase({ id: "ASV" })],
    ["id empieza por guion", proyectoBase({ id: "-asv" })],
    ["id muy largo", proyectoBase({ id: "a".repeat(65) })],
    ["id reservado admin", proyectoBase({ id: "admin" })],
    ["id reservado acerca", proyectoBase({ id: "acerca" })],
    ["id reservado guia", proyectoBase({ id: "guia" })],
    ["id reservado auth", proyectoBase({ id: "auth" })],
    ["id reservado api", proyectoBase({ id: "api" })],
    ["id reservado pagefind", proyectoBase({ id: "pagefind" })],
    ["id reservado _astro", proyectoBase({ id: "_astro" })],
    ["id reservado vendor", proyectoBase({ id: "vendor" })],
    ["id reservado excalidraw", proyectoBase({ id: "excalidraw" })],
    ["id reservado 404", proyectoBase({ id: "404" })],
    ["nombre vacío", proyectoBase({ nombre: "   " })],
    ["nombre >100", proyectoBase({ nombre: "a".repeat(101) })],
    ["nombre con control", proyectoBase({ nombre: "ASV\nmalo" })],
    ["resumen vacío", proyectoBase({ resumen: "" })],
    ["resumen >300", proyectoBase({ resumen: "r".repeat(301) })],
    ["resumen con control", proyectoBase({ resumen: "ok\u0000" })],
    ["repo sin owner/name", proyectoBase({ repo: "solo-repo" })],
    ["repo con ..", proyectoBase({ repo: "vanttec/..evil" })],
    ["repo con espacios", proyectoBase({ repo: "vanttec/a b" })],
    ["rama con ..", proyectoBase({ rama: "feat/../main" })],
    ["rama con //", proyectoBase({ rama: "feat//x" })],
    ["rama / inicial", proyectoBase({ rama: "/main" })],
    ["rama / final", proyectoBase({ rama: "main/" })],
    ["rama >100", proyectoBase({ rama: "a".repeat(101) })],
    ["kind inválido", proyectoBase({ kind: "SubMarino!" })],
    ["tagline >100", proyectoBase({ tagline: "t".repeat(101) })],
    ["tagline con control", proyectoBase({ tagline: "sub\ntitulo" })],
    ["theme hex malo", proyectoBase({ theme: { accent: "azul", deep: "#0491AD", warm: "#F0900D" } })],
    ["theme incompleto", proyectoBase({ theme: { accent: "#49C1D2" } })],
    ["disciplinas inválidas", proyectoBase({ disciplinas: ["quimica"] })],
    ["sin repo ni disciplinas", proyectoBase({ repo: "", disciplinas: [] })],
    ["repo null sin disciplinas", proyectoBase({ repo: null, disciplinas: {} })],
    ["editores no array", proyectoBase({ editores: "ana" })],
    ["editor inválido", proyectoBase({ editores: ["ana", "-malo"] })],
    ["estado inválido", proyectoBase({ estado: "publicado" })],
  ];
  for (const [desc, payload] of invalidos) {
    const r = await post(payload);
    assert.equal(r.status, 400, `${desc} debe responder 400`);
  }

  // Duplicado contra projects.json -> 409
  assert.equal((await post(proyectoBase({ id: "uuv" }))).status, 409, "duplicado en projects.json");

  // Alta correcta con repo y rama default ("main") -> 201 + siembra roles en mismo batch
  const r201 = await post(proyectoBase({ rama: undefined, kind: undefined, editores: ["ana", "ANA", "beto"] }));
  assert.equal(r201.status, 201);
  const j201 = await r201.json();
  assert.equal(j201.proyecto.id, "asv-2026");
  assert.equal(j201.proyecto.rama, "main");
  assert.equal(j201.proyecto.kind, "generico");
  assert.equal(j201.proyecto.estado, "borrador");
  assert.deepEqual(j201.proyecto.editores, ["ana", "beto"]);
  assert.ok(Array.isArray(j201.checklist) && j201.checklist.length >= 4);

  const rolesSembrados = env.DB.sqlite.prepare("SELECT login, rol, proyecto, disciplina, otorgado_por FROM roles WHERE proyecto = 'asv-2026' ORDER BY login").all().map((r) => ({ ...r }));
  assert.deepEqual(rolesSembrados, [
    { login: "ana", rol: "editor", proyecto: "asv-2026", disciplina: "", otorgado_por: "jefe" },
    { login: "beto", rol: "editor", proyecto: "asv-2026", disciplina: "", otorgado_por: "jefe" },
  ]);

  // Duplicado contra D1 -> 409 y no modifica roles
  assert.equal((await post(proyectoBase({ editores: ["carla"] }))).status, 409, "duplicado en D1");
  assert.equal(env.DB.sqlite.prepare("SELECT count(*) AS n FROM roles WHERE login = 'carla'").get().n, 0);

  // Alta solo-hardware (repo null, una disciplina) -> 201
  const hw201 = await post(proyectoBase({ id: "banco-hw", nombre: "Banco HW", repo: null, rama: "", disciplinas: ["electronica"], editores: ["carla"], estado: "activo" }));
  assert.equal(hw201.status, 201);
  const jHw = await hw201.json();
  assert.equal(jHw.proyecto.repo, "");
  assert.equal(jHw.proyecto.rama, "");
  assert.equal(jHw.proyecto.estado, "activo");
  assert.ok(jHw.proyecto.disciplinas.electronica);

  // Rate limit: limpiar y enviar 10 seguidas -> 11.ª da 429
  env.DB.sqlite.prepare("DELETE FROM claves WHERE k LIKE 'proyectos:rl:%'").run();
  for (let i = 0; i < 10; i++) {
    const r = await post(proyectoBase({ id: `rl-${i}`, editores: [] }));
    assert.equal(r.status, 201, `escritura ${i + 1}`);
  }
  const r429 = await post(proyectoBase({ id: "rl-10", editores: [] }));
  assert.equal(r429.status, 429);
  assert.ok(Number(r429.headers.get("retry-after")) > 0);
});

test("API /api/admin/proyectos: PATCH actualiza estado y campos (404 si no existe) y DELETE ya no borra nada (405, proyecto y roles intactos)", async () => {
  const { env } = crearEnv();
  const llamar = (method, body) =>
    pedirWorker("/api/admin/proyectos", {
      env,
      login: "jefe",
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  // PATCH inexistente o estático -> 404
  assert.equal((await llamar("PATCH", { id: "no-existe", estado: "activo" })).status, 404);
  assert.equal((await llamar("PATCH", { id: "uuv", estado: "borrador" })).status, 404);

  // Crear dos proyectos: uno borrador y uno con repo
  assert.equal((await llamar("POST", proyectoBase({ id: "p-borrador", editores: ["ana"] }))).status, 201);
  assert.equal((await llamar("POST", proyectoBase({ id: "p-otro", editores: ["ana"] }))).status, 201);

  // PATCH borrador -> activo y cambio de campos
  const pActivo = await llamar("PATCH", { id: "p-borrador", estado: "activo", nombre: "ASV Actualizado", rama: "docs/nueva" });
  assert.equal(pActivo.status, 200);
  const jAct = await pActivo.json();
  assert.equal(jAct.proyecto.estado, "activo");
  assert.equal(jAct.proyecto.nombre, "ASV Actualizado");
  assert.equal(jAct.proyecto.rama, "docs/nueva");

  // PATCH inválido: quitar repo dejando disciplinas vacías -> 400
  assert.equal((await llamar("PATCH", { id: "p-borrador", repo: "", disciplinas: [] })).status, 400);

  // R8a: desde la web ya nada se borra de verdad. DELETE responde 405 (sin DELETE en Allow) y no toca nada,
  // ni en estado activo ni en borrador; mandar a la papelera va por /api/borrado.
  const filaDe = (id) => ({ ...env.DB.sqlite.prepare("SELECT * FROM proyectos_registro WHERE id = ?").get(id) });
  const rolesDe = (id) => env.DB.sqlite.prepare("SELECT login, rol, disciplina FROM roles WHERE proyecto = ? ORDER BY id").all(id).map((f) => ({ ...f }));
  const intentarBorrar = async (id) => {
    const r = await llamar("DELETE", { id });
    assert.equal(r.status, 405, `DELETE ${id}`);
    assert.equal(r.headers.get("allow"), "GET, POST, PATCH");
    assert.notDeepEqual(await r.json(), { ok: true });
  };

  // DELETE en estado activo -> 405 y conserva proyecto + roles
  const activoAntes = filaDe("p-borrador");
  assert.equal(activoAntes.estado, "activo");
  await intentarBorrar("p-borrador");
  assert.deepEqual(filaDe("p-borrador"), activoAntes);
  assert.deepEqual(rolesDe("p-borrador"), [{ login: "ana", rol: "editor", disciplina: "" }]);

  // PATCH activo -> borrador y luego DELETE -> 405: el borrador sigue ahí con sus roles, igual que p-otro
  assert.equal((await llamar("PATCH", { id: "p-borrador", estado: "borrador" })).status, 200);
  const borradorAntes = filaDe("p-borrador");
  assert.equal(borradorAntes.estado, "borrador");
  await intentarBorrar("p-borrador");
  assert.deepEqual(filaDe("p-borrador"), borradorAntes);
  assert.deepEqual(rolesDe("p-borrador"), [{ login: "ana", rol: "editor", disciplina: "" }]);
  assert.equal(env.DB.sqlite.prepare("SELECT count(*) AS n FROM roles WHERE proyecto = 'p-otro'").get().n, 1);
  assert.equal(env.DB.sqlite.prepare("SELECT count(*) AS n FROM proyectos_registro").get().n, 2);

  // DELETE inexistente -> 405 también (no revela si el proyecto existe) y el borrador se sigue pudiendo editar
  await intentarBorrar("no-existe");
  assert.equal((await llamar("PATCH", { id: "p-borrador", estado: "activo" })).status, 200);
});

// ---------- 4. API /api/admin/proyectos/publicar ----------

test("API /api/admin/proyectos/publicar: sin token, con token (204/2xx) y fallo upstream sin filtrar token", async () => {
  const { env } = crearEnv();
  // Crear proyecto activo en D1 y uno borrador
  await pedirWorker("/api/admin/proyectos", {
    env,
    login: "jefe",
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(proyectoBase({ id: "asv-pub", estado: "activo" })),
  });
  await pedirWorker("/api/admin/proyectos", {
    env,
    login: "jefe",
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(proyectoBase({ id: "asv-borrador", estado: "borrador" })),
  });

  const publicar = (body, customEnv = env, extra = {}) =>
    pedirWorker("/api/admin/proyectos/publicar", {
      env: customEnv,
      login: "jefe",
      method: "POST",
      headers: { "content-type": "application/json", ...extra.headers },
      body: JSON.stringify(body),
      ...extra,
    });

  // Método no permitido, 415, 403 origin
  const g405 = await pedirWorker("/api/admin/proyectos/publicar", { env, login: "jefe" });
  assert.equal(g405.status, 405);
  assert.equal(g405.headers.get("allow"), "POST");
  assert.equal((await publicar({ proyecto: "asv-pub" }, env, { headers: { "content-type": "text/plain" } })).status, 415);
  assert.equal((await publicar({ proyecto: "asv-pub" }, env, { origin: "https://evil.example" })).status, 403);

  // Validaciones de proyecto
  assert.equal((await publicar({ proyecto: "../malo" })).status, 400);
  assert.equal((await publicar({ proyecto: "no-existe" })).status, 404);
  assert.equal((await publicar({ proyecto: "asv-borrador" })).status, 409);

  // Sin DEPLOY_DISPATCH_TOKEN -> 200 publicado: false sin llamar fetch
  const sinTok = await publicar({ proyecto: "asv-pub" });
  assert.equal(sinTok.status, 200);
  assert.deepEqual(await sinTok.json(), { publicado: false, mensaje: "Se publicará en el próximo despliegue" });

  // Con DEPLOY_DISPATCH_TOKEN -> llama GitHub workflow_dispatch y responde 200 despachado: true.
  // Lote editor-global: antes respondía publicado: true; un despacho aceptado aún no es un despliegue hecho (el workflow
  // puede fallar después), y los inputs llevan origen y solicitante (hilo 3 de CodeRabbit, PR 83).
  const llamadasGh = [];
  globalThis.fetch = async (url, init = {}) => {
    llamadasGh.push({ url: String(url), init });
    return new Response(null, { status: 204 });
  };
  const envTok = { ...env, DEPLOY_DISPATCH_TOKEN: "ghp_SECRETO_DISPATCH_999" };
  const conTok = await publicar({ proyecto: "asv-pub" }, envTok);
  assert.equal(conTok.status, 200);
  const { desde: _d, ejecuciones: _e, ...resto } = await conTok.json(); // los comprueba ola7-publicar-estado
  assert.deepEqual(resto, { publicado: false, despachado: true, mensaje: "Despliegue solicitado: GitHub Actions lo valida y lo publica en unos minutos" });
  assert.equal(llamadasGh.length, 1);
  assert.equal(llamadasGh[0].url, "https://api.github.com/repos/cyuxSz/docs-site-lab/actions/workflows/deploy-cloudflare.yml/dispatches");
  assert.equal(llamadasGh[0].init.method, "POST");
  assert.equal(llamadasGh[0].init.headers["User-Agent"] ?? llamadasGh[0].init.headers["user-agent"], "docs-site-lab");
  assert.equal(llamadasGh[0].init.headers.Authorization ?? llamadasGh[0].init.headers.authorization, "Bearer ghp_SECRETO_DISPATCH_999");
  assert.deepEqual(JSON.parse(llamadasGh[0].init.body), { ref: "main", inputs: { proyecto: "asv-pub", origen: "portal", solicitante: "jefe" } });

  // Respeta DEPLOY_REPO y DEPLOY_REF
  const envCustom = { ...env, DEPLOY_DISPATCH_TOKEN: "ghp_SECRETO_DISPATCH_999", DEPLOY_REPO: "vanttec/portal", DEPLOY_REF: "produccion" };
  assert.equal((await publicar({ proyecto: "uuv" }, envCustom)).status, 200);
  assert.equal(llamadasGh[1].url, "https://api.github.com/repos/vanttec/portal/actions/workflows/deploy-cloudflare.yml/dispatches");
  assert.deepEqual(JSON.parse(llamadasGh[1].init.body), { ref: "produccion", inputs: { proyecto: "uuv", origen: "portal", solicitante: "jefe" } });

  // GitHub falla (403 o error de red) -> 502 sin filtrar token
  globalThis.fetch = async () => new Response("bad token ghp_SECRETO_DISPATCH_999", { status: 403 });
  const r502 = await publicar({ proyecto: "asv-pub" }, envTok);
  assert.equal(r502.status, 502);
  assert.ok(!(await r502.text()).includes("ghp_SECRETO_DISPATCH_999"));

  // La marca de «publicación pedida» vuelve a la de antes si GitHub la rechazó; con un 5xx se queda, y no pisa una posterior.
  const marca = () => env.DB.sqlite.prepare("SELECT v FROM claves WHERE k = 'publicacion:pedida'").get()?.v;
  const poner = (v) => env.DB.sqlite.prepare("UPDATE claves SET v = ? WHERE k = 'publicacion:pedida'").run(v);
  const ANTES = "2026-01-01T00:00:00.000Z";
  const OTRA = "2099-01-01T00:00:00.000Z";
  poner(ANTES);
  await publicar({ proyecto: "asv-pub" }, envTok);
  assert.equal(marca(), ANTES);
  const ajena = "UPDATE claves SET v = 'otra' WHERE k = 'publicacion:peticion'";
  globalThis.fetch = async () => (poner(OTRA), env.DB.sqlite.exec(ajena), new Response(null, { status: 403 }));
  await publicar({ proyecto: "asv-pub" }, envTok);
  assert.equal(marca(), OTRA);
  // Otra petición en el mismo milisegundo: la fecha es igual, pero ya no es la mía.
  poner(ANTES);
  globalThis.fetch = async () => (env.DB.sqlite.exec(ajena), new Response(null, { status: 403 }));
  await publicar({ proyecto: "asv-pub" }, envTok);
  assert.ok(marca() > ANTES);
  // Dos a la vez y las dos rechazadas, primero la segunda: no queda ninguna marca.
  env.DB.sqlite.exec("DELETE FROM claves WHERE k LIKE 'publicar:rl:%'");
  poner(ANTES);
  let segunda;
  globalThis.fetch = async () => {
    globalThis.fetch = async () => new Response(null, { status: 403 });
    segunda = await publicar({ proyecto: "asv-pub" }, envTok);
    return new Response(null, { status: 403 });
  };
  await publicar({ proyecto: "asv-pub" }, envTok);
  assert.equal(segunda.status, 502);
  assert.equal(marca(), ANTES);
  // Y si se rechaza primero la primera, tampoco.
  const rechazo = () => new Response(null, { status: 403 });
  let soltarSegunda;
  let otra;
  globalThis.fetch = async () => {
    await new Promise((enviada) => {
      globalThis.fetch = () => new Promise((r) => { soltarSegunda = () => r(rechazo()); enviada(); });
      otra = publicar({ proyecto: "asv-pub" }, envTok);
    });
    return rechazo();
  };
  await publicar({ proyecto: "asv-pub" }, envTok);
  soltarSegunda();
  assert.equal((await otra).status, 502);
  assert.equal(marca(), ANTES);
  const rechazadas = () => env.DB.sqlite.prepare("SELECT count(*) AS n FROM claves WHERE k LIKE 'publicacion:rechazada:%'").get().n;
  assert.ok(rechazadas() > 1);
  env.DB.sqlite.exec("UPDATE claves SET exp = 1 WHERE k LIKE 'publicacion:rechazada:%'");
  globalThis.fetch = async () => rechazo();
  await publicar({ proyecto: "asv-pub" }, envTok);
  assert.equal(rechazadas(), 1, "las caducadas se borran");
  env.DB.sqlite.exec("DELETE FROM claves WHERE k = 'publicacion:pedida'");
  globalThis.fetch = async () => new Response(null, { status: 422 });
  await publicar({ proyecto: "asv-pub" }, envTok);
  assert.equal(marca(), undefined);
  globalThis.fetch = async () => new Response(null, { status: 503 });
  assert.equal((await publicar({ proyecto: "asv-pub" }, envTok)).status, 502);
  assert.ok(marca() > ANTES);
  env.DB.sqlite.prepare("DELETE FROM claves WHERE k LIKE 'publicar:rl:%'").run();

  globalThis.fetch = async () => {
    throw new Error("fallo con ghp_SECRETO_DISPATCH_999");
  };
  const rRed = await publicar({ proyecto: "asv-pub" }, envTok);
  assert.equal(rRed.status, 502);
  assert.ok(!(await rRed.text()).includes("ghp_SECRETO_DISPATCH_999"));

  // Rate limit en publicar -> 429
  env.DB.sqlite.prepare("DELETE FROM claves WHERE k LIKE 'publicar:rl:%'").run();
  for (let i = 0; i < 10; i++) {
    assert.equal((await publicar({ proyecto: "asv-pub" })).status, 200, `publicar ${i + 1}`);
  }
  const pub429 = await publicar({ proyecto: "asv-pub" });
  assert.equal(pub429.status, 429);
  assert.ok(Number(pub429.headers.get("retry-after")) > 0);
});

// ---------- 5. cargarProyectosRuntime e integración al vuelo en el Worker ----------

test("cargarProyectosRuntime: combina projects.json + D1 (soloActivos true/false) y es fail-safe sin tabla o db", async () => {
  const { cargarProyectosRuntime } = await import("../lib/proyectos-core.mjs");
  const { env } = crearEnv();

  await pedirWorker("/api/admin/proyectos", {
    env,
    login: "jefe",
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(proyectoBase({ id: "nuevo-activo", estado: "activo", editores: ["ana"] })),
  });
  await pedirWorker("/api/admin/proyectos", {
    env,
    login: "jefe",
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(proyectoBase({ id: "nuevo-borrador", estado: "borrador", editores: ["ana"] })),
  });

  const activos = await cargarProyectosRuntime(PROYECTOS_BASE, env.DB, { soloActivos: true });
  assert.deepEqual(activos.map((p) => p.id), ["uuv", "nuevo-activo"]);

  const todos = await cargarProyectosRuntime(PROYECTOS_BASE, env.DB, { soloActivos: false });
  assert.deepEqual(todos.map((p) => p.id), ["uuv", "nuevo-activo", "nuevo-borrador"]);

  // Fail-safe
  assert.equal(await cargarProyectosRuntime(PROYECTOS_BASE, null), PROYECTOS_BASE);
  assert.equal(await cargarProyectosRuntime(PROYECTOS_BASE, d1Roto()), PROYECTOS_BASE);
  const sinTabla = crearD1({ migrar: false });
  try {
    assert.equal(await cargarProyectosRuntime(PROYECTOS_BASE, sinTabla), PROYECTOS_BASE);
  } finally {
    sinTabla.cerrar();
  }
});

test("Worker runtime: proyecto creado en D1 funciona al vuelo en hardware, archivos, comentarios, roles y tokens de subida", async () => {
  const { env } = crearEnv();
  // Crear proyecto activo con editor 'ana' y un borrador 'borr-hw'
  assert.equal(
    (
      await pedirWorker("/api/admin/proyectos", {
        env,
        login: "jefe",
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(proyectoBase({ id: "d1-rover", repo: "", disciplinas: ["electronica"], editores: ["ana"], estado: "activo" })),
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await pedirWorker("/api/admin/proyectos", {
        env,
        login: "jefe",
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(proyectoBase({ id: "d1-borrador", repo: "", disciplinas: ["mecanica"], editores: [], estado: "borrador" })),
      })
    ).status,
    201,
  );

  // roles: ve activo y borrador (permite asignar editores a borradores)
  const rolesRes = await (await pedirWorker("/api/admin/roles", { env, login: "jefe" })).json();
  assert.ok(rolesRes.proyectos.some((p) => p.id === "d1-rover"));
  assert.ok(rolesRes.proyectos.some((p) => p.id === "d1-borrador"));

  // hardware: activo funciona, borrador da 404
  const hwIni = await pedirWorker("/api/hardware/", {
    env,
    login: "ana",
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ proyecto: "d1-rover", disciplina: "electronica", accion: "inicializar" }),
  });
  assert.equal(hwIni.status, 201);
  assert.equal((await pedirWorker("/api/hardware/?proyecto=d1-borrador&disciplina=mecanica", { env, login: "jefe" })).status, 404);

  // archivos: editor ana puede subir en d1-rover
  const up = await pedirWorker(`/api/archivos/?proyecto=d1-rover&disciplina=electronica&id=${UUID}&nombre=placa.png`, {
    env,
    login: "ana",
    method: "POST",
    headers: { "content-type": "application/octet-stream", "content-length": String(PNG.length) },
    body: PNG,
  });
  assert.equal(up.status, 201);

  // comentarios: funciona en d1-rover
  const com = await pedirWorker("/api/comentarios/", {
    env,
    login: "ana",
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pagina: "/d1-rover/electronica/", tipo: "duda", texto: "Todo en orden" }),
  });
  assert.equal(com.status, 201);

  // /auth/dispositivos: ana (que no es editora de uuv en PROYECTOS_BASE) SÍ ve el formulario por ser editora de d1-rover
  const disp = await (await pedirWorker("/auth/dispositivos", { env, login: "ana" })).text();
  assert.ok(disp.includes('action="/auth/dispositivos/token"'), "ana puede emitir token de subida para proyecto D1");
});

// ---------- 6. tools/registro-proyectos.mjs y tools/proyecto-valido.mjs ----------

test("tools/registro-proyectos.mjs: parsea salida wrangler D1, array plano, JSON roto y valida entradas", async () => {
  const mod = await import("../tools/registro-proyectos.mjs");
  const filaValida = {
    id: "rov-2026",
    nombre: "ROV 2026",
    resumen: "Vehículo operado remotamente.",
    repo: "vanttec/rov",
    rama: "main",
    kind: "submarino",
    tagline: "ROV",
    theme_accent: "#49C1D2",
    theme_deep: "#0491AD",
    theme_warm: "#F0900D",
    disciplinas: JSON.stringify({ electronica: { plantilla: "electronica", editores: [] } }),
    editores_docs: JSON.stringify(["cyuxSz", "ana"]),
    estado: "activo",
  };
  const filaSoloHw = {
    id: "banco-d1",
    nombre: "Banco D1",
    resumen: "Banco de pruebas.",
    repo: "",
    rama: "",
    kind: "generico",
    tagline: "",
    theme_accent: "#112233",
    theme_deep: "#223344",
    theme_warm: "#334455",
    disciplinas: JSON.stringify({ mecanica: { plantilla: "mecanica", editores: [] } }),
    editores_docs: JSON.stringify(["ana"]),
    estado: "activo",
  };

  assert.equal(mod.parsearRegistroD1(JSON.stringify([{ results: [filaValida], success: true }])).length, 1);
  assert.equal(mod.parsearRegistroD1(JSON.stringify([filaValida])).length, 1);
  assert.deepEqual(mod.parsearRegistroD1(""), []);
  assert.deepEqual(mod.parsearRegistroD1("{roto"), []);

  // Inválidas y duplicadas se descartan
  const avisos = [];
  const combinados = mod.combinarProyectos(
    PROYECTOS_BASE,
    [
      filaValida,
      filaSoloHw,
      { ...filaValida, id: "uuv" }, // duplicado contra static
      { ...filaValida, id: "rov-2026" }, // duplicado dentro de D1
      { ...filaValida, id: "admin" }, // id reservado
      { ...filaValida, id: "bad-login", editores_docs: '["bad login"]' },
      { ...filaValida, id: "bad-repo", repo: "vanttec/../evil" },
      { ...filaValida, id: "bad-rama", rama: "main//x" },
      { ...filaValida, id: "sin-disc", repo: "", disciplinas: "{}" },
      { ...filaValida, id: "borrador-x", estado: "borrador" },
    ],
    { avisar: (m) => avisos.push(m) },
  );
  assert.deepEqual(combinados.map((p) => p.id), ["uuv", "rov-2026", "banco-d1"]);
  assert.equal(combinados[1].branch, "main");
  assert.deepEqual(combinados[1].editoresDocs, ["cyuxSz", "ana"]);
  assert.equal(combinados[2].repo, "");
  assert.ok(avisos.length >= 6);
});

test("tools/proyecto-valido.mjs CLI: acepta proyecto válido de .registro-d1.json y rechaza remitente no autorizado", () => {
  const tmp = mkdtempSync(join(tmpdir(), "r2-cli-"));
  try {
    cpSync(join(RAIZ, "tools"), join(tmp, "tools"), { recursive: true });
    writeFileSync(join(tmp, "package.json"), JSON.stringify({ type: "module", private: true }));
    writeFileSync(join(tmp, "projects.json"), JSON.stringify(PROYECTOS_BASE));
    writeFileSync(
      join(tmp, ".registro-d1.json"),
      JSON.stringify([
        {
          results: [
            {
              id: "d1-cli",
              nombre: "D1 CLI",
              resumen: "Prueba CLI.",
              repo: "vanttec/d1_cli",
              rama: "main",
              kind: "generico",
              tagline: "",
              theme_accent: "#49C1D2",
              theme_deep: "#0491AD",
              theme_warm: "#F0900D",
              disciplinas: "{}",
              editores_docs: JSON.stringify(["Ana-D1"]),
              estado: "activo",
            },
          ],
        },
      ]),
    );
    const cli = join(tmp, "tools", "proyecto-valido.mjs");
    const ok = spawnSync(process.execPath, [cli, "d1-cli", "", "ana-d1"], { cwd: tmp, encoding: "utf8" });
    assert.equal(ok.status, 0, ok.stderr);
    const mal = spawnSync(process.execPath, [cli, "d1-cli", "", "intruso"], { cwd: tmp, encoding: "utf8" });
    assert.equal(mal.status, 1);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------- 7. tools/fetch.mjs combinado y solo-hardware ----------

test("tools/fetch.mjs: combina projects.json + .registro-d1.json (git local + solo-hardware) y tolera registro roto", () => {
  const T = mkdtempSync(join(tmpdir(), "r2-fetch-"));
  const sitio = join(T, "sitio");
  const repoLocal = join(T, "repo-d1");
  try {
    mkdirSync(sitio, { recursive: true });
    mkdirSync(repoLocal, { recursive: true });
    cpSync(join(RAIZ, "tools"), join(sitio, "tools"), { recursive: true });
    symlinkSync(join(RAIZ, "node_modules"), join(sitio, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    writeFileSync(join(sitio, "package.json"), JSON.stringify({ type: "module", private: true }));

    // Crear repo local para proyecto estático 'a' y proyecto D1 'd1-sw'
    const repoA = join(T, "repo-a");
    for (const [dir, titulo] of [
      [repoA, "A"],
      [repoLocal, "D1 SW"],
    ]) {
      mkdirSync(join(dir, "openwiki"), { recursive: true });
      writeFileSync(join(dir, "openwiki", "index.md"), `# ${titulo}\n\nContenido inicial.\n`);
      const git = (...args) =>
        spawnSync("git", ["-C", dir, "-c", "user.name=Prueba", "-c", "user.email=prueba@example.com", "-c", "commit.gpgsign=false", ...args], {
          encoding: "utf8",
        });
      assert.equal(spawnSync("git", ["init", "--quiet", "-b", "main", dir], { encoding: "utf8" }).status, 0);
      assert.equal(git("add", "-A").status, 0);
      assert.equal(git("commit", "--quiet", "-m", "inicio").status, 0);
    }

    writeFileSync(join(sitio, "projects.json"), JSON.stringify([{ id: "a", name: "A", summary: "A", repo: "local/a", branch: "main", editoresDocs: ["cyuxSz"] }]));
    writeFileSync(
      join(sitio, ".registro-d1.json"),
      JSON.stringify([
        {
          results: [
            {
              id: "d1-sw",
              nombre: "D1 SW",
              resumen: "Proyecto D1 con repo.",
              repo: "local/d1-sw",
              rama: "main",
              kind: "submarino",
              tagline: "Sub",
              theme_accent: "#49C1D2",
              theme_deep: "#0491AD",
              theme_warm: "#F0900D",
              disciplinas: "{}",
              editores_docs: JSON.stringify(["cyuxSz"]),
              estado: "activo",
            },
            {
              id: "d1-hw",
              nombre: "D1 Solo HW",
              resumen: "Solo hardware.",
              repo: "",
              rama: "",
              kind: "generico",
              tagline: "HW",
              theme_accent: "#112233",
              theme_deep: "#223344",
              theme_warm: "#334455",
              disciplinas: JSON.stringify({ electronica: { plantilla: "electronica", editores: [] } }),
              editores_docs: JSON.stringify(["ana"]),
              estado: "activo",
            },
          ],
        },
      ]),
    );

    const env = { ...process.env, DOCS_LOCAL_REPOS: `a=${repoA},d1-sw=${repoLocal}` };
    delete env.DOCS_GITHUB_TOKEN;
    delete env.DOCS_STRICT;
    delete env.DOCS_SOLO_PROYECTO;

    const r = spawnSync(process.execPath, [join(sitio, "tools", "fetch.mjs")], { cwd: sitio, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);

    const outProjects = JSON.parse(readFileSync(join(sitio, ".content", "projects.json"), "utf8"));
    assert.deepEqual(outProjects.projects.map((p) => p.id), ["a", "d1-sw", "d1-hw"]);
    const hwSummary = outProjects.projects.find((p) => p.id === "d1-hw");
    assert.equal(hwSummary.soloHardware, true);
    assert.equal(hwSummary.empty, undefined);
    assert.equal(hwSummary.pages, 0);

    const hwData = JSON.parse(readFileSync(join(sitio, ".content", "data", "d1-hw.json"), "utf8"));
    assert.equal(hwData.soloHardware, true);
    assert.deepEqual(hwData.pageList, []);
    assert.deepEqual(hwData.diagramList, []);
    assert.deepEqual(hwData.links, []);
    assert.equal(hwData.ros, null);
    assert.deepEqual(hwData.citas, {});
    assert.ok(existsSync(join(sitio, ".content", "data", "d1-sw.json")));
    assert.ok(!JSON.stringify(outProjects).includes("editoresDocs"));

    // Con DOCS_SOLO_PROYECTO=d1-sw conserva 'a' desde caché y reconstruye d1-hw (solo-hardware) sin fallar en conservable()
    const rSolo = spawnSync(process.execPath, [join(sitio, "tools", "fetch.mjs")], {
      cwd: sitio,
      env: { ...env, DOCS_SOLO_PROYECTO: "d1-sw" },
      encoding: "utf8",
    });
    assert.equal(rSolo.status, 0, rSolo.stderr);
    assert.match(rSolo.stdout, /a: desde caché/);
    assert.match(rSolo.stdout, /d1-hw: solo hardware/);

    // Si .registro-d1.json está roto, sigue solo con projects.json sin fallar
    writeFileSync(join(sitio, ".registro-d1.json"), "{json-roto");
    const rRoto = spawnSync(process.execPath, [join(sitio, "tools", "fetch.mjs")], { cwd: sitio, env, encoding: "utf8" });
    assert.equal(rRoto.status, 0, rRoto.stderr);
    const soloEstaticos = JSON.parse(readFileSync(join(sitio, ".content", "projects.json"), "utf8"));
    assert.deepEqual(soloEstaticos.projects.map((p) => p.id), ["a"]);
  } finally {
    try { unlinkSync(join(sitio, "node_modules")); } catch {}
    rmSync(T, { recursive: true, force: true });
  }
});

// ---------- 8. Workflow deploy-cloudflare.yml ----------

test("deploy-cloudflare.yml: comprueba cf antes de npm ci y exporta D1 antes de validar/caché/build", () => {
  const y = leer(".github/workflows/deploy-cloudflare.yml").replace(/\r\n/g, "\n");
  const idxCf = y.indexOf("id: cf");
  const idxCi = y.indexOf("npm ci");
  const idxExp = y.indexOf("Exportar registro de D1");
  const idxVal = y.indexOf('node tools/proyecto-valido.mjs "$PROYECTO"');
  const idxCache = y.indexOf("actions/cache@");
  const idxBuild = y.indexOf("npm run build");
  assert.ok(idxCf > 0 && idxCi > idxCf, "comprobación cf antes de npm ci");
  assert.ok(idxExp > idxCi && idxVal > idxExp && idxCache > idxExp && idxBuild > idxExp, "exportación D1 tras npm ci y antes de validar/caché/build");
  assert.match(y, /wrangler d1 execute docs-site --remote --json --command/);
  assert.match(y, /\.registro-d1\.json/);
  // Una base sin la tabla no corta el despliegue antes de las migraciones que la crean.
  const idxTabla = y.indexOf("name = 'proyectos_registro'");
  assert.ok(idxTabla > idxExp && idxTabla < idxCache && y.indexOf("d1 migrations apply") > idxBuild);
  assert.ok(PROYECTOS_REALES.length >= 1);
});
