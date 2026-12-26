// Arreglos de la revisión del lote «alta de proyectos»:
//  1. revocación de editores sincronizada entre proyectos_registro.editores_docs y roles (en los dos sentidos, un solo batch);
//  2. borrar un proyecto del registro limpia sus filas de auditoria_paginas;
//  3. ramas y repos que empiezan por «-» se rechazan (worker, build y copia cliente);
//  4. el aviso de token como argumento de importar-notion no depende de lastIndex;
//  5-7. textos, nombre accesible de la insignia y estilos (comprobaciones estáticas).
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";
import { DEMO } from "./fixtures/acceso-demo.mjs";
import { esEditor } from "../lib/roles-core.mjs";
import { cargarProyectosRuntime } from "../lib/proyectos-core.mjs";
import { normalizarEntradaRegistro, combinarProyectos } from "../tools/registro-proyectos.mjs";
import { puedeDisparar } from "../tools/proyecto-valido.mjs";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

const SECRET = "p".repeat(40);
const ORIGIN = "https://docs-site-lab.ejemplo.workers.dev";
const T0 = Date.parse("2026-12-01T12:00:00Z");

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

function sesion(login) {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5, iat: Date.now() })).toString("base64url");
  const mac = createHmac("sha256", SECRET).update(body).digest("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${mac}`)}`;
}

function crearEnv() {
  return {
    GITHUB_CLIENT_ID: "cid",
    GITHUB_CLIENT_SECRET: "csecret",
    SESSION_SECRET: SECRET,
    ALLOWED_ORG: "vanttec",
    ALLOWED_USERS: "",
    ADMIN_USERS: "jefe",
    DB: crearD1(),
    ASSETS: { fetch: async () => new Response("<h1>asset</h1>", { headers: { "content-type": "text/html; charset=utf-8" } }) },
  };
}

async function llamar(env, path, method, body) {
  const { crearWorker } = await import("../worker/index.mjs");
  const w = crearWorker({ restringidos: DEMO, proyectos: PROYECTOS_BASE });
  return w.fetch(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers: { cookie: sesion("jefe"), origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    env,
    { waitUntil() {}, passThroughOnException() {} },
  );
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
  editores: ["Ana", "beto"],
  estado: "activo",
  ...extra,
});

const sql = (env) => env.DB.sqlite;
const editoresDocs = (env, id) => JSON.parse(sql(env).prepare("SELECT editores_docs FROM proyectos_registro WHERE id = ?").get(id).editores_docs);
const rolesDe = (env, id) =>
  sql(env)
    .prepare("SELECT login, disciplina FROM roles WHERE rol = 'editor' AND proyecto = ? ORDER BY lower(login), disciplina")
    .all(id)
    .map((f) => `${f.login}:${f.disciplina}`);

// Registra el SQL de cada batch para comprobar que las escrituras relacionadas viajan juntas.
function espiarBatches(env) {
  const lotes = [];
  const original = env.DB.batch;
  env.DB.batch = async (sentencias) => {
    lotes.push(sentencias.map((x) => x.sql));
    return original.call(env.DB, sentencias);
  };
  return lotes;
}
const loteCon = (lotes, ...patrones) => lotes.filter((l) => patrones.every((p) => l.some((q) => p.test(q)))).length;

// Como en producción: el runtime ve projects.json + D1; el deploy ve projects.json + la exportación de proyectos_registro.
async function puedeEditar(env, login, id) {
  const proyectos = await cargarProyectosRuntime(PROYECTOS_BASE, env.DB, { soloActivos: false });
  return esEditor(login, id, "", { env, db: env.DB, proyectos });
}
function puedeDesplegar(env, login, id) {
  const filas = sql(env).prepare("SELECT * FROM proyectos_registro WHERE estado = 'activo'").all().map((f) => ({ ...f }));
  return puedeDisparar(login, id, combinarProyectos(PROYECTOS_BASE, filas));
}

// ---------- 1. Revocación de editores en los dos sentidos ----------

test("PATCH /api/admin/proyectos: quitar un login de `editores` borra su rol de editor del proyecto (sin distinguir mayúsculas)", async () => {
  const env = crearEnv();
  assert.equal((await llamar(env, "/api/admin/proyectos", "POST", proyectoBase())).status, 201);
  assert.equal((await llamar(env, "/api/admin/proyectos", "POST", proyectoBase({ id: "otro", editores: ["Ana"] }))).status, 201);
  // Un rol de disciplina y un rol de admin del mismo login no dependen de la lista de editores del proyecto.
  sql(env).prepare("INSERT INTO roles (login, rol, proyecto, disciplina, otorgado_por, creado) VALUES ('Ana', 'editor', 'asv-2026', 'mecanica', 'jefe', ?)").run(T0);
  assert.equal(await puedeEditar(env, "ana", "asv-2026"), true);
  assert.equal(puedeDesplegar(env, "ana", "asv-2026"), true);

  const lotes = espiarBatches(env);
  // La lista nueva escribe «BETO» con otras mayúsculas: sigue siendo el mismo editor y no se toca su rol.
  const r = await llamar(env, "/api/admin/proyectos", "PATCH", { id: "asv-2026", editores: ["BETO", "caro"] });
  assert.equal(r.status, 200);
  assert.equal(loteCon(lotes, /^UPDATE proyectos_registro/, /^DELETE FROM roles/, /^INSERT INTO roles/), 1, "todo el cambio va en un solo batch");
  assert.equal(loteCon(lotes, /roles|proyectos_registro/), 1, "y no hay otro batch que toque esas tablas");

  assert.deepEqual(editoresDocs(env, "asv-2026"), ["BETO", "caro"]);
  assert.deepEqual(rolesDe(env, "asv-2026"), ["Ana:mecanica", "beto:", "caro:"]);
  assert.equal(await puedeEditar(env, "ana", "asv-2026"), false);
  assert.equal(await puedeEditar(env, "Ana", "asv-2026"), false);
  assert.equal(puedeDesplegar(env, "ana", "asv-2026"), false);
  assert.equal(await puedeEditar(env, "beto", "asv-2026"), true);
  assert.equal(await puedeEditar(env, "caro", "asv-2026"), true);
  // El otro proyecto no se toca.
  assert.deepEqual(rolesDe(env, "otro"), ["Ana:"]);
  assert.equal(await puedeEditar(env, "ana", "otro"), true);
});

test("PATCH /api/admin/proyectos: sin el campo `editores` no se revoca a nadie", async () => {
  const env = crearEnv();
  assert.equal((await llamar(env, "/api/admin/proyectos", "POST", proyectoBase())).status, 201);
  assert.equal((await llamar(env, "/api/admin/proyectos", "PATCH", { id: "asv-2026", nombre: "Otro nombre" })).status, 200);
  assert.deepEqual(editoresDocs(env, "asv-2026"), ["Ana", "beto"]);
  assert.deepEqual(rolesDe(env, "asv-2026"), ["Ana:", "beto:"]);
});

test("PATCH /api/admin/proyectos: si D1 falla al borrar el rol, editores_docs no cambia (un solo batch)", async () => {
  const env = crearEnv();
  assert.equal((await llamar(env, "/api/admin/proyectos", "POST", proyectoBase())).status, 201);
  sql(env).exec("CREATE TRIGGER roles_no_borrar BEFORE DELETE ON roles BEGIN SELECT RAISE(ABORT, 'fallo simulado'); END;");

  const r = await llamar(env, "/api/admin/proyectos", "PATCH", { id: "asv-2026", editores: ["beto"], nombre: "Cambiado" });
  assert.equal(r.status, 503);
  assert.deepEqual(editoresDocs(env, "asv-2026"), ["Ana", "beto"], "editores_docs sigue como estaba");
  assert.equal(sql(env).prepare("SELECT nombre FROM proyectos_registro WHERE id = 'asv-2026'").get().nombre, "ASV · Navegación");
  assert.deepEqual(rolesDe(env, "asv-2026"), ["Ana:", "beto:"]);
});

test("DELETE /api/admin/roles: quitar un rol de editor de proyecto lo saca también de editores_docs y actualiza `actualizado`", async () => {
  const env = crearEnv();
  assert.equal((await llamar(env, "/api/admin/proyectos", "POST", proyectoBase())).status, 201);
  assert.equal((await llamar(env, "/api/admin/proyectos", "POST", proyectoBase({ id: "otro", editores: ["Ana"] }))).status, 201);
  // La fila de roles y la lista del registro pueden diferir en mayúsculas.
  sql(env).prepare("UPDATE proyectos_registro SET editores_docs = ? WHERE id = 'asv-2026'").run(JSON.stringify(["ANA", "beto"]));
  const idRol = sql(env).prepare("SELECT id FROM roles WHERE login = 'Ana' AND proyecto = 'asv-2026' AND disciplina = ''").get().id;

  mock.timers.setTime(T0 + 5000);
  const lotes = espiarBatches(env);
  const r = await llamar(env, "/api/admin/roles", "DELETE", { id: idRol });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
  assert.equal(loteCon(lotes, /^UPDATE proyectos_registro/, /^DELETE FROM roles/), 1, "borrado y sincronización en un solo batch");

  assert.deepEqual(editoresDocs(env, "asv-2026"), ["beto"]);
  assert.deepEqual(rolesDe(env, "asv-2026"), ["beto:"]);
  assert.equal(sql(env).prepare("SELECT actualizado FROM proyectos_registro WHERE id = 'asv-2026'").get().actualizado, T0 + 5000);
  assert.equal(await puedeEditar(env, "ana", "asv-2026"), false);
  assert.equal(puedeDesplegar(env, "ana", "asv-2026"), false);
  assert.equal(puedeDesplegar(env, "beto", "asv-2026"), true);
  // El otro proyecto conserva a Ana y su fecha.
  assert.deepEqual(editoresDocs(env, "otro"), ["Ana"]);
  assert.equal(sql(env).prepare("SELECT actualizado FROM proyectos_registro WHERE id = 'otro'").get().actualizado, T0);
  assert.equal(puedeDesplegar(env, "ana", "otro"), true);
});

test("DELETE /api/admin/roles: un rol de disciplina o de admin no toca editores_docs", async () => {
  const env = crearEnv();
  assert.equal((await llamar(env, "/api/admin/proyectos", "POST", proyectoBase())).status, 201);
  const ins = sql(env).prepare("INSERT INTO roles (login, rol, proyecto, disciplina, otorgado_por, creado) VALUES (?, ?, ?, ?, 'jefe', ?)");
  const idDisc = Number(ins.run("ana", "editor", "asv-2026", "mecanica", T0).lastInsertRowid);
  const idAdmin = Number(ins.run("beto", "admin", "", "", T0).lastInsertRowid);

  mock.timers.setTime(T0 + 5000);
  assert.equal((await llamar(env, "/api/admin/roles", "DELETE", { id: idDisc })).status, 200);
  assert.equal((await llamar(env, "/api/admin/roles", "DELETE", { id: idAdmin })).status, 200);
  assert.deepEqual(editoresDocs(env, "asv-2026"), ["Ana", "beto"]);
  assert.equal(sql(env).prepare("SELECT actualizado FROM proyectos_registro WHERE id = 'asv-2026'").get().actualizado, T0);
  assert.deepEqual(rolesDe(env, "asv-2026"), ["Ana:", "beto:"]);
});

test("DELETE /api/admin/roles: una lista editores_docs dañada en el registro no impide revocar el rol", async () => {
  const env = crearEnv();
  assert.equal((await llamar(env, "/api/admin/proyectos", "POST", proyectoBase({ editores: ["dani"] }))).status, 201);
  const idDani = sql(env).prepare("SELECT id FROM roles WHERE login = 'dani' AND proyecto = 'asv-2026'").get().id;
  for (const [i, danado] of ["no-es-json", '{"dani":1}', '"dani"'].entries()) {
    if (i) sql(env).prepare("INSERT INTO roles (id, login, rol, proyecto, disciplina, otorgado_por, creado) VALUES (?, 'dani', 'editor', 'asv-2026', '', 'jefe', ?)").run(idDani, T0);
    sql(env).prepare("UPDATE proyectos_registro SET editores_docs = ? WHERE id = 'asv-2026'").run(danado);
    assert.equal((await llamar(env, "/api/admin/roles", "DELETE", { id: idDani })).status, 200, danado);
    assert.deepEqual(rolesDe(env, "asv-2026"), []);
    assert.equal(sql(env).prepare("SELECT editores_docs FROM proyectos_registro WHERE id = 'asv-2026'").get().editores_docs, danado);
  }
});

test("DELETE /api/admin/roles: un proyecto que solo existe en projects.json se borra sin nada que sincronizar; inexistente da 404", async () => {
  const env = crearEnv();
  const idRol = Number(
    sql(env).prepare("INSERT INTO roles (login, rol, proyecto, disciplina, otorgado_por, creado) VALUES ('dani', 'editor', 'uuv', '', 'jefe', ?)").run(T0).lastInsertRowid,
  );
  assert.equal((await llamar(env, "/api/admin/roles", "DELETE", { id: idRol })).status, 200);
  assert.deepEqual(rolesDe(env, "uuv"), []);
  assert.equal((await llamar(env, "/api/admin/roles", "DELETE", { id: idRol })).status, 404);
});

test("DELETE /api/admin/roles: si D1 falla a mitad, ni el rol ni editores_docs cambian (un solo batch)", async () => {
  const env = crearEnv();
  assert.equal((await llamar(env, "/api/admin/proyectos", "POST", proyectoBase())).status, 201);
  const idRol = sql(env).prepare("SELECT id FROM roles WHERE login = 'Ana' AND proyecto = 'asv-2026'").get().id;
  sql(env).exec("CREATE TRIGGER roles_no_borrar BEFORE DELETE ON roles BEGIN SELECT RAISE(ABORT, 'fallo simulado'); END;");

  const r = await llamar(env, "/api/admin/roles", "DELETE", { id: idRol });
  assert.equal(r.status, 503);
  assert.deepEqual(editoresDocs(env, "asv-2026"), ["Ana", "beto"]);
  assert.deepEqual(rolesDe(env, "asv-2026"), ["Ana:", "beto:"]);
  assert.equal(await puedeEditar(env, "ana", "asv-2026"), true);
  assert.equal(puedeDesplegar(env, "ana", "asv-2026"), true);

  // Y al revés: falla la actualización del registro y el rol no se borra.
  sql(env).exec("DROP TRIGGER roles_no_borrar; CREATE TRIGGER registro_no_tocar BEFORE UPDATE ON proyectos_registro BEGIN SELECT RAISE(ABORT, 'fallo simulado'); END;");
  assert.equal((await llamar(env, "/api/admin/roles", "DELETE", { id: idRol })).status, 503);
  assert.deepEqual(editoresDocs(env, "asv-2026"), ["Ana", "beto"]);
  assert.deepEqual(rolesDe(env, "asv-2026"), ["Ana:", "beto:"]);
});

// ---------- 2. DELETE ya no borra nada (R8a): el proyecto, sus roles y su auditoría se conservan ----------

test("DELETE /api/admin/proyectos: responde 405 y no borra ni el proyecto, ni sus roles, ni sus filas de auditoria_paginas, sin ningún batch", async () => {
  const env = crearEnv();
  assert.equal((await llamar(env, "/api/admin/proyectos", "POST", proyectoBase({ id: "p-uno", estado: "borrador" }))).status, 201);
  assert.equal((await llamar(env, "/api/admin/proyectos", "POST", proyectoBase({ id: "p-dos", estado: "activo" }))).status, 201);
  const ins = sql(env).prepare("INSERT INTO auditoria_paginas (proyecto, disciplina, slug, estado, cambiado_por, cambiado) VALUES (?, ?, ?, 'auditada', 'jefe', ?)");
  ins.run("p-uno", "electronica", "fuente", T0);
  ins.run("p-uno", "mecanica", "casco", T0);
  ins.run("p-dos", "electronica", "fuente", T0);
  const cuenta = (id) => sql(env).prepare("SELECT count(*) AS n FROM auditoria_paginas WHERE proyecto = ?").get(id).n;

  const foto = () => ({
    registro: sql(env).prepare("SELECT * FROM proyectos_registro ORDER BY id").all().map((f) => ({ ...f })),
    roles: sql(env).prepare("SELECT * FROM roles ORDER BY id").all().map((f) => ({ ...f })),
    auditoria: sql(env).prepare("SELECT * FROM auditoria_paginas ORDER BY proyecto, disciplina, slug").all().map((f) => ({ ...f })),
  });
  const antes = foto();
  assert.equal(antes.registro.length, 2);
  assert.ok(antes.roles.length > 0);

  // Ni un activo, ni un borrador, ni uno inexistente: 405 siempre, sin DELETE en Allow y sin tocar D1.
  const lotes = espiarBatches(env);
  for (const id of ["p-dos", "p-uno", "no-existe"]) {
    const r = await llamar(env, "/api/admin/proyectos", "DELETE", { id });
    assert.equal(r.status, 405, id);
    assert.equal(r.headers.get("allow"), "GET, POST, PATCH");
    assert.notDeepEqual(await r.json(), { ok: true });
  }
  assert.equal(loteCon(lotes, /^DELETE FROM/), 0, "ningún batch borra nada");
  assert.equal(loteCon(lotes, /auditoria_paginas|proyectos_registro|roles/), 0, "ni toca esas tablas");
  assert.deepEqual(foto(), antes, "proyecto, roles y auditoría siguen intactos");
  assert.equal(cuenta("p-uno"), 2);
  assert.equal(cuenta("p-dos"), 1);
  assert.equal(sql(env).prepare("SELECT estado FROM proyectos_registro WHERE id = 'p-uno'").get().estado, "borrador");
  assert.doesNotMatch(readFileSync(new URL("../lib/proyectos-core.mjs", import.meta.url), "utf8"), /DELETE FROM (proyectos_registro|auditoria_paginas)/, "el core de proyectos ya no borra proyectos ni su auditoría");
});

// ---------- 3. Ramas y repos que empiezan por «-» ----------

test("API de proyectos: rechaza ramas que empiezan por «-» y repos con propietario o nombre que empiezan por «-»", async () => {
  const env = crearEnv();
  for (const extra of [{ rama: "--mirror" }, { rama: "-x" }, { repo: "-vanttec/asv" }, { repo: "vanttec/-asv" }, { repo: "vanttec/--upload-pack" }]) {
    const r = await llamar(env, "/api/admin/proyectos", "POST", proyectoBase(extra));
    assert.equal(r.status, 400, JSON.stringify(extra));
  }
  assert.equal(sql(env).prepare("SELECT count(*) AS n FROM proyectos_registro").get().n, 0);
  // Un guion en medio sigue siendo válido.
  assert.equal((await llamar(env, "/api/admin/proyectos", "POST", proyectoBase({ rama: "docs/kit-portal", repo: "van-ttec/asv-soft" }))).status, 201);
  assert.equal((await llamar(env, "/api/admin/proyectos", "PATCH", { id: "asv-2026", rama: "-b" })).status, 400);
  assert.equal((await llamar(env, "/api/admin/proyectos", "PATCH", { id: "asv-2026", repo: "vanttec/-x" })).status, 400);
});

test("cargarProyectosRuntime: una fila con rama que empieza por «-» cae en main y una con repo que empieza por «-» se descarta", async () => {
  const db = crearD1();
  const ins = db.sqlite.prepare(
    "INSERT INTO proyectos_registro (id, nombre, resumen, repo, rama, disciplinas, estado, creado_por, creado, actualizado) VALUES (?, 'N', 'R', ?, ?, '[]', 'activo', 'jefe', ?, ?)",
  );
  ins.run("rama-mala", "vanttec/asv", "--mirror", T0, T0);
  ins.run("repo-malo", "vanttec/-asv", "main", T0 + 1, T0 + 1);
  ins.run("dueno-malo", "-vanttec/asv", "main", T0 + 2, T0 + 2);
  const lista = await cargarProyectosRuntime([], db);
  assert.deepEqual(lista.map((p) => [p.id, p.branch]), [["rama-mala", "main"]]);
  db.cerrar();
});

test("registro-proyectos (build): descarta ramas y repos que empiezan por «-»", () => {
  const fila = (extra) => ({ id: "asv", nombre: "ASV", resumen: "Resumen", repo: "vanttec/asv", rama: "main", estado: "activo", ...extra });
  assert.ok(normalizarEntradaRegistro(fila({})));
  assert.ok(normalizarEntradaRegistro(fila({ rama: "docs/kit-portal", repo: "van-ttec/asv-soft" })));
  assert.equal(normalizarEntradaRegistro(fila({ rama: "--mirror" })), null);
  assert.equal(normalizarEntradaRegistro(fila({ rama: "-x" })), null);
  assert.equal(normalizarEntradaRegistro(fila({ repo: "-vanttec/asv" })), null);
  assert.equal(normalizarEntradaRegistro(fila({ repo: "vanttec/-asv" })), null);
});

test("admin-proyectos.ts (copia cliente): mismas reglas para «-» inicial", async () => {
  const { repoValido, ramaValida } = await import("../src/lib/admin-proyectos.ts");
  assert.equal(ramaValida("main"), true);
  assert.equal(ramaValida("docs/kit-portal"), true);
  assert.equal(ramaValida("--mirror"), false);
  assert.equal(ramaValida("-x"), false);
  assert.equal(repoValido("vanttec/asv-soft"), true);
  assert.equal(repoValido("vanttec/-asv"), false);
  assert.equal(repoValido("-vanttec/asv"), false);
});

// ---------- 4. importar-notion: token como argumento ----------

test("importar-notion: un token como argumento se rechaza igual en llamadas seguidas (sin depender de lastIndex)", async () => {
  const { main } = await import("../tools/importar-notion.mjs");
  const TOKEN = "secret_abcdefghijklmnop1234";
  for (let i = 0; i < 4; i++) {
    const errores = [];
    const code = await main(i % 2 ? ["--pagina", TOKEN] : [TOKEN], {
      env: {},
      stdout: () => {},
      stderr: (s) => errores.push(s),
      fetchFn: async () => {
        throw new Error("no debe llamar a la red");
      },
    });
    assert.equal(code, 1, `llamada ${i + 1}`);
    assert.match(errores.join("\n"), /El token no se debe pasar como argumento/, `llamada ${i + 1}`);
    assert.ok(!errores.join("\n").includes(TOKEN), "no repite el token");
  }
});

// ---------- 5-7. Textos, nombre accesible y estilos ----------

test("guía: la frase de /<id>/auditoria/ describe lo que la página lista de verdad", () => {
  const src = leer("src/pages/guia/agregar-proyecto.astro");
  assert.ok(src.includes("La lista de lo que falta auditar y de las revisiones abiertas está en <code>/&lt;id&gt;/auditoria/</code>."));
  assert.doesNotMatch(src, /La lista de todas las páginas y su estado/);
});

test("insignia de auditoría: el nombre accesible incluye «Estado de auditoría: <estado>»", () => {
  const slug = leer("src/pages/[project]/[...slug].astro");
  assert.match(slug, /<a class=\{claseEstado\(estado\)\}[^>]*><span class="sr-only">Estado de auditoría: <\/span>\{etiquetaEstado\(estado\)\}<\/a>/);
  assert.match(leer("src/styles/global.css"), /^\.sr-only\s*\{/m, "la clase sr-only ya existe");
  const script = leer("src/scripts/hardware-auditoria.ts");
  const pintar = script.slice(script.indexOf("function pintarAuditoria"), script.indexOf("let guardandoAuditoria"));
  assert.match(pintar, /setAttribute\(\s*"aria-label",\s*`Estado de auditoría: \$\{[^}]+\}`\s*\)/, "aria-label con el texto visible");
  assert.match(pintar, /textContent/);
});

test("hardware-editor: al guardar el estado de auditoría se anuncia «Estado guardado» en la región viva existente", () => {
  const script = leer("src/scripts/hardware-auditoria.ts");
  const cambio = script.slice(script.indexOf("let guardandoAuditoria"), script.indexOf("async function pintarPagina"));
  assert.match(cambio, /fijarAuditoria\([^)]*\);\s*mostrarEstado\("Estado guardado"\)/);
  const disc = leer("src/pages/[project]/[disciplina].astro");
  assert.match(disc, /data-hw-estado[^>]*(aria-live="polite"|role="status")/, "la región viva ya existía");
});

test("global.css: el select de auditoría sigue a los .btn vecinos y la lista de auditoría no suma el margen de .prose li", () => {
  const css = leer("src/styles/global.css");
  const sel = /^\.hw-barra select\[data-hw-auditoria\]\s*\{([^}]*)\}/m.exec(css)?.[1] ?? "";
  assert.match(sel, /border-radius:\s*999px/);
  assert.match(sel, /font-size:\s*14px/);
  const li = /^\.auditoria-lista li\s*\{([^}]*)\}/m.exec(css)?.[1] ?? "";
  assert.match(li, /margin:\s*0\b/);
});
