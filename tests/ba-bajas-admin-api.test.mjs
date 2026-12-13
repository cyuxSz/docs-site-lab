// Lote bajas-admin-api · hallazgos BAJA del alta de proyectos que siguen vigentes en las APIs de administración:
//  1. Ningún Bearer entra en /api/admin/* tampoco en los cores (roles-core y proyectos-core): 403 antes de leer el
//     cuerpo, aunque una petición llegue marcada por la puerta de alcance. Las escrituras de admin exigen la cookie de
//     sesión y el mismo origen. La puerta del Worker no cambia (esos tests ya existen en quitar-login-app c7).
//  2. Un proyecto del registro D1 cuyo id también está en projects.json (fila «sombreada»): no se manda a la papelera
//     (409, como hasta ahora) y el PATCH tampoco la toca (409), para no cambiar roles del proyecto estático.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { PROYECTOS_BASE, ORIGIN, crearEnv, envConPropietario, pedir, sesion, sql, darRol, solicitar, nadaEscrito } from "./fixtures/r8-borrado.mjs";
import { DEMO } from "./fixtures/acceso-demo.mjs";
import { PREFIJO_RETIRADO } from "./fixtures/retirado.mjs";
import { crearHandler as crearRoles } from "../lib/roles-core.mjs";
import { crearHandler as crearProyectos } from "../lib/proyectos-core.mjs";
import { resolverBearer, marcarPuerta } from "../lib/dispositivos-core.mjs";

const JSON_CT = { "content-type": "application/json" };

// Token de subida vivo (`vts_`) de `login`, insertado directamente en D1.
function tokenDe(env, login) {
  const token = "vts_" + randomBytes(32).toString("base64url");
  const ahora = Date.now();
  sql(env)
    .prepare("INSERT INTO tokens (hash, id, login, nombre, plataforma, tipo, alcance, creado, ultimo_uso, expira) VALUES (?, ?, ?, 'CLI', 'cli', 'subida', 'subida', ?, NULL, ?)")
    .run(createHash("sha256").update(token).digest("hex"), randomBytes(16).toString("base64url"), login, ahora, ahora + 864e5);
  return token;
}

// fetch de GitHub: cuenta las llamadas y responde como la API de usuarios.
function githubFalso() {
  const llamadas = [];
  const fetchFn = async (url) => {
    llamadas.push(String(url));
    return Response.json({ login: "nuevo", name: "Nuevo", avatar_url: "https://avatars.example/nuevo.png" });
  };
  return { llamadas, fetchFn };
}

const handlers = (env, fetchFn) => ({
  roles: crearRoles({ env, proyectos: PROYECTOS_BASE, fetchFn }),
  proyectos: crearProyectos({ env, estaticos: PROYECTOS_BASE, restringidos: DEMO, fetchFn }),
});

// Petición que ya pasó la puerta de alcance con un token de admin, como haría una ruta añadida por error a la lista blanca.
async function marcada(env, path, { method = "GET", body, token, extra = {} } = {}) {
  const headers = { authorization: `Bearer ${token}`, ...extra };
  if (method !== "GET") Object.assign(headers, JSON_CT);
  const req = new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const r = await resolverBearer(req, env);
  assert.equal(r.estado, "ok", "el token es válido");
  marcarPuerta(req);
  return req;
}

const altaRegistro = (env, id, { estado = "borrador", editores = [] } = {}) =>
  sql(env)
    .prepare(
      "INSERT INTO proyectos_registro (id, nombre, resumen, repo, rama, kind, tagline, theme_accent, theme_deep, theme_warm, disciplinas, editores_docs, estado, creado_por, creado, actualizado) " +
        "VALUES (?, ?, 'Resumen de prueba.', 'vanttec/sombra', 'main', 'generico', '', '#49C1D2', '#0491AD', '#F0900D', '{}', ?, ?, 'jefe', 1, 1)",
    )
    .run(id, `Sombra de ${id}`, JSON.stringify(editores), estado);

const filaRegistro = (env, id) => {
  const f = sql(env).prepare("SELECT * FROM proyectos_registro WHERE id = ?").get(id);
  return f ? { ...f } : null;
};
const rolesDe = (env, proyecto) =>
  sql(env)
    .prepare("SELECT login, rol, disciplina FROM roles WHERE proyecto = ? ORDER BY lower(login), rol, disciplina")
    .all(proyecto)
    .map((f) => `${f.login}:${f.rol}:${f.disciplina}`);
const cuentaRoles = (env) => Number(sql(env).prepare("SELECT count(*) AS n FROM roles").get().n);
const cuentaRegistro = (env) => Number(sql(env).prepare("SELECT count(*) AS n FROM proyectos_registro").get().n);

// ---------- 1. Ningún Bearer en las APIs de administración (defensa en profundidad en los cores) ----------

test("ba1 · roles-core: un token de admin marcado por la puerta no da de alta un rol (403, sin consultar GitHub ni escribir)", async () => {
  const env = crearEnv();
  const { llamadas, fetchFn } = githubFalso();
  const { roles } = handlers(env, fetchFn);
  const token = tokenDe(env, "jefe");
  const antes = cuentaRoles(env);
  for (const extra of [{}, { origin: ORIGIN }]) {
    const req = await marcada(env, "/api/admin/roles", { method: "POST", body: { login: "nuevo", rol: "admin" }, token, extra });
    const res = await roles(req);
    assert.equal(res.status, 403, `POST de rol con Bearer ${extra.origin ? "y Origin propio" : "sin Origin"}`);
    assert.equal(typeof (await res.json()).error, "string");
  }
  assert.equal(cuentaRoles(env), antes, "no se escribe ningún rol");
  assert.deepEqual(llamadas, [], "no se consulta GitHub");
});

test("ba1 · roles-core: un token de admin marcado por la puerta no quita un rol (403 y el rol sigue)", async () => {
  const env = crearEnv();
  const { roles } = handlers(env, githubFalso().fetchFn);
  darRol(env, "ana", { proyecto: "uuv" });
  const { id } = sql(env).prepare("SELECT id FROM roles WHERE login = 'ana'").get();
  const req = await marcada(env, "/api/admin/roles", { method: "DELETE", body: { id: Number(id) }, token: tokenDe(env, "jefe") });
  assert.equal((await roles(req)).status, 403);
  assert.deepEqual(rolesDe(env, "uuv"), ["ana:editor:"], "el rol no se borra");
});

test("ba1 · proyectos-core: un token de admin marcado por la puerta no da de alta, no edita ni publica (403, sin escribir ni despachar)", async () => {
  const env = crearEnv({ DEPLOY_DISPATCH_TOKEN: "ghp_prueba" });
  const { llamadas, fetchFn } = githubFalso();
  const { proyectos } = handlers(env, fetchFn);
  altaRegistro(env, "p-dos", { estado: "activo", editores: ["ana"] });
  darRol(env, "ana", { proyecto: "p-dos" });
  const token = tokenDe(env, "jefe");
  const filaAntes = filaRegistro(env, "p-dos");
  const registroAntes = cuentaRegistro(env);

  const alta = { id: "p-nuevo", nombre: "Nuevo", resumen: "Proyecto nuevo de prueba.", repo: "vanttec/nuevo", disciplinas: [], editores: ["beto"] };
  for (const [path, method, body] of [
    ["/api/admin/proyectos", "POST", alta],
    ["/api/admin/proyectos", "PATCH", { id: "p-dos", nombre: "Cambiado", editores: ["beto"] }],
    ["/api/admin/proyectos/publicar", "POST", { proyecto: "p-dos" }],
  ]) {
    const res = await proyectos(await marcada(env, path, { method, body, token }));
    assert.equal(res.status, 403, `${method} ${path} con Bearer`);
  }
  assert.equal(cuentaRegistro(env), registroAntes, "no se crea ningún proyecto");
  assert.deepEqual(filaRegistro(env, "p-dos"), filaAntes, "la fila no cambia");
  assert.deepEqual(rolesDe(env, "p-dos"), ["ana:editor:"], "los roles no cambian");
  assert.deepEqual(rolesDe(env, "p-nuevo"), []);
  assert.deepEqual(llamadas, [], "no se despacha nada a GitHub");
});

test("ba1 · ningún Bearer lee las APIs de administración en el core (GET de roles y proyectos con token de admin marcado: 403)", async () => {
  const env = crearEnv();
  const { roles, proyectos } = handlers(env, githubFalso().fetchFn);
  const token = tokenDe(env, "jefe");
  assert.equal((await roles(await marcada(env, "/api/admin/roles", { token }))).status, 403);
  assert.equal((await proyectos(await marcada(env, "/api/admin/proyectos", { token }))).status, 403);
});

test("ba1 · cookie de admin más cualquier Authorization Bearer (retirado, mal formado o vacío) en el core: 403 sin tocar D1", async () => {
  const env = crearEnv();
  const { llamadas, fetchFn } = githubFalso();
  const { roles, proyectos } = handlers(env, fetchFn);
  const retirado = PREFIJO_RETIRADO + randomBytes(32).toString("base64url");
  const casos = [
    [roles, "/api/admin/roles", "POST", { login: "nuevo", rol: "admin" }],
    [proyectos, "/api/admin/proyectos", "POST", { id: "p-otro", nombre: "Otro", resumen: "Otro proyecto.", repo: "vanttec/otro" }],
    [proyectos, "/api/admin/proyectos/publicar", "POST", { proyecto: "uuv" }],
  ];
  for (const valor of [`Bearer ${retirado}`, "Bearer abc", "Bearer", "bearer   x"]) {
    for (const [h, path, method, body] of casos) {
      env.DB.stats.sql.length = 0;
      const req = new Request(`${ORIGIN}${path}`, {
        method,
        headers: { ...JSON_CT, origin: ORIGIN, cookie: sesion("jefe"), authorization: valor },
        body: JSON.stringify(body),
      });
      const res = await h(req);
      assert.equal(res.status, 403, `${method} ${path} con «${valor.slice(0, 10)}…» y cookie de admin`);
      assert.deepEqual(env.DB.stats.sql, [], `${path}: se rechaza antes de consultar D1`);
    }
  }
  assert.deepEqual(llamadas, []);
  assert.deepEqual(rolesDe(env, ""), [], "no se crea ningún rol global");
  assert.equal(cuentaRegistro(env), 0);
});

test("ba1 · no regresión: con la cookie de admin y Origin propio las escrituras de admin siguen funcionando", async () => {
  const env = crearEnv();
  const r = await pedir(env, "/api/admin/proyectos", {
    login: "jefe",
    method: "POST",
    body: { id: "p-bien", nombre: "Bien", resumen: "Proyecto de prueba.", repo: "vanttec/bien", disciplinas: [], editores: [] },
  });
  assert.equal(r.status, 201);
});

test("ba1 · no regresión: escrituras de admin con cookie exigen mismo origen y JSON (sin Origin u Origin ajeno: 403; otro tipo: 415)", async () => {
  const env = crearEnv();
  const casos = [
    ["/api/admin/roles", "POST", { login: "nuevo", rol: "admin" }],
    ["/api/admin/roles", "DELETE", { id: 1 }],
    ["/api/admin/proyectos", "POST", { id: "p-equis", nombre: "Equis", resumen: "Proyecto de prueba equis.", repo: "vanttec/equis" }],
    ["/api/admin/proyectos", "PATCH", { id: "p-equis", nombre: "Ye" }],
    ["/api/admin/proyectos/publicar", "POST", { proyecto: "uuv" }],
  ];
  for (const [path, method, body] of casos) {
    assert.equal((await pedir(env, path, { login: "jefe", method, body, origin: null })).status, 403, `${method} ${path} sin Origin`);
    assert.equal((await pedir(env, path, { login: "jefe", method, body, origin: "https://ajeno.example" })).status, 403, `${method} ${path} con Origin ajeno`);
    assert.equal((await pedir(env, path, { login: "jefe", method, body, ct: "text/plain" })).status, 415, `${method} ${path} sin JSON`);
  }
  assert.equal(cuentaRegistro(env), 0);
  assert.deepEqual(rolesDe(env, ""), []);
});

test("ba1 · no regresión: por el Worker, un vts_ de admin sigue recibiendo 403 en todas las escrituras de admin y no escribe", async () => {
  const env = crearEnv();
  const token = tokenDe(env, "jefe");
  for (const [path, method, body] of [
    ["/api/admin/roles", "POST", { login: "nuevo", rol: "admin" }],
    ["/api/admin/roles", "DELETE", { id: 1 }],
    ["/api/admin/proyectos", "POST", { id: "p-equis", nombre: "Equis", resumen: "Proyecto de prueba equis.", repo: "vanttec/equis" }],
    ["/api/admin/proyectos", "PATCH", { id: "p-equis", nombre: "Ye" }],
    ["/api/admin/proyectos/publicar", "POST", { proyecto: "uuv" }],
  ]) {
    assert.equal((await pedir(env, path, { bearer: token, method, body })).status, 403, `${method} ${path}`);
  }
  assert.equal(cuentaRegistro(env), 0);
  assert.deepEqual(rolesDe(env, ""), []);
});

// ---------- 2. Fila del registro con el mismo id que un proyecto de projects.json ----------

test("ba2 · no regresión: /api/admin/proyectos no tiene DELETE (405) y la fila sombreada y los roles del estático siguen igual", async () => {
  const env = crearEnv();
  altaRegistro(env, "uuv", { editores: ["ana"] });
  darRol(env, "ana", { proyecto: "uuv" });
  const fila = filaRegistro(env, "uuv");
  const r = await pedir(env, "/api/admin/proyectos", { login: "jefe", method: "DELETE", body: { id: "uuv" } });
  assert.equal(r.status, 405);
  assert.deepEqual(filaRegistro(env, "uuv"), fila);
  assert.deepEqual(rolesDe(env, "uuv"), ["ana:editor:"]);
});

test("ba2 · no regresión: mandar a la papelera un borrador cuyo id está en projects.json responde 409 claro, también al propietario, sin escribir", async () => {
  const env = envConPropietario();
  altaRegistro(env, "uuv", { editores: ["ana"] });
  darRol(env, "ana", { proyecto: "uuv" });
  const fila = filaRegistro(env, "uuv");
  for (const quien of ["jefe", "dueno"]) {
    const r = await solicitar(env, quien, "uuv");
    assert.equal(r.status, 409, `${quien}`);
    assert.match((await r.json()).error, /projects\.json/);
  }
  assert.ok(nadaEscrito(env), "ni solicitudes, ni aprobaciones, ni papelera");
  assert.deepEqual(filaRegistro(env, "uuv"), fila, "la fila del registro no cambia");
  assert.deepEqual(rolesDe(env, "uuv"), ["ana:editor:"], "los roles del proyecto estático no cambian");
});

test("ba2 · PATCH de una fila del registro cuyo id está en projects.json: 409 claro y no toca los roles del proyecto estático", async () => {
  const env = crearEnv();
  altaRegistro(env, "uuv", { editores: ["ana"] });
  darRol(env, "ana", { proyecto: "uuv" });
  darRol(env, "beto", { proyecto: "uuv", disciplina: "electronica" });
  const fila = filaRegistro(env, "uuv");
  const roles = rolesDe(env, "uuv");
  for (const cuerpo of [{ editores: [] }, { editores: ["ana", "intruso"] }, { estado: "activo" }, { nombre: "Otro nombre" }]) {
    const r = await pedir(env, "/api/admin/proyectos", { login: "jefe", method: "PATCH", body: { id: "uuv", ...cuerpo } });
    assert.equal(r.status, 409, `PATCH ${JSON.stringify(cuerpo)}`);
    assert.match((await r.json()).error, /projects\.json/, "el mensaje dice por qué");
    assert.deepEqual(rolesDe(env, "uuv"), roles, `PATCH ${JSON.stringify(cuerpo)} no cambia los roles de uuv`);
    assert.deepEqual(filaRegistro(env, "uuv"), fila, `PATCH ${JSON.stringify(cuerpo)} no cambia la fila`);
  }
});

test("ba2 · no regresión: el PATCH de un proyecto del registro sin id repetido sigue funcionando", async () => {
  const env = crearEnv();
  altaRegistro(env, "p-propio", { editores: ["ana"] });
  darRol(env, "ana", { proyecto: "p-propio" });
  const r = await pedir(env, "/api/admin/proyectos", { login: "jefe", method: "PATCH", body: { id: "p-propio", editores: ["ana", "beto"] } });
  assert.equal(r.status, 200);
  assert.deepEqual(rolesDe(env, "p-propio"), ["ana:editor:", "beto:editor:"]);
});
