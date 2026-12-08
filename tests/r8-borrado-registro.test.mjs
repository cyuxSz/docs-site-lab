// Lote R8a · Papelera de proyectos vista desde el resto del portal:
// el panel de admin la distingue, un proyecto en la papelera no se edita, no se activa ni se publica, deja de servirse
// al vuelo y no entra en el build; al restaurarlo vuelve con su contenido. Más la variable PROPIETARIO_PORTAL en la
// documentación de configuración.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizarEntradaRegistro, combinarProyectos } from "../tools/registro-proyectos.mjs";
import { puedeDisparar } from "../tools/proyecto-valido.mjs";
import { PROYECTOS_BASE, T0, alta, enPapelera, envConPropietario, filaRegistro, mandarAPapelera, pedir, restaurar, sql } from "./fixtures/r8-borrado.mjs";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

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

const admin = (env, method, body, path = "/api/admin/proyectos") => pedir(env, path, { login: "jefe", method, body });
const registro = async (env) => (await (await pedir(env, "/api/admin/proyectos", { login: "jefe" })).json()).proyectosRegistro;
const estados = async (env) => Object.fromEntries((await registro(env)).map((p) => [p.id, p.estado]));

// ---------- 1. El panel de administración ----------

test("c22 · GET /api/admin/proyectos: un proyecto en la papelera sale con estado «papelera»; los demás, como siempre; restaurado vuelve a «borrador»", async () => {
  const env = envConPropietario();
  await alta(env);
  await alta(env, { id: "p-dos" });
  await alta(env, { id: "p-borr", estado: "borrador" });
  await mandarAPapelera(env, "p-uno");

  assert.deepEqual(await estados(env), { "p-uno": "papelera", "p-dos": "activo", "p-borr": "borrador" });
  const fila = (await registro(env)).find((p) => p.id === "p-uno");
  assert.deepEqual(fila.editores, ["ana", "beto", "carla"], "conserva sus datos");
  assert.equal(fila.repo, "vanttec/asv_software");

  assert.equal((await restaurar(env, "jefe", "p-uno")).status, 200);
  assert.deepEqual(await estados(env), { "p-uno": "borrador", "p-dos": "activo", "p-borr": "borrador" });
});

test("c22 · GET /api/admin/proyectos sin las tablas de la migración 0006: responde 200 con los estados de siempre", async () => {
  const env = envConPropietario();
  await alta(env);
  await mandarAPapelera(env, "p-uno");
  sql(env).exec("DROP TABLE IF EXISTS borrado_aprobaciones; DROP TABLE IF EXISTS borrado_solicitudes; DROP TABLE IF EXISTS proyectos_papelera;");
  const r = await pedir(env, "/api/admin/proyectos", { login: "jefe" });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).proyectosRegistro.map((p) => [p.id, p.estado]), [["p-uno", "borrador"]]);
});

test("c23 · un proyecto en la papelera no se edita, no se activa y no se publica: PATCH y publicar responden 409 y el registro no cambia", async () => {
  const env = envConPropietario();
  await alta(env);
  await mandarAPapelera(env, "p-uno");
  const antes = { ...sql(env).prepare("SELECT * FROM proyectos_registro WHERE id = 'p-uno'").get() };

  for (const cambio of [{ estado: "activo" }, { nombre: "Otro nombre" }, { estado: "borrador" }, { editores: ["zoe"] }]) {
    const r = await admin(env, "PATCH", { id: "p-uno", ...cambio });
    assert.equal(r.status, 409, `PATCH ${JSON.stringify(cambio)}`);
    assert.match((await r.json()).error, /papelera/i);
  }
  assert.equal((await admin(env, "POST", { proyecto: "p-uno" }, "/api/admin/proyectos/publicar")).status, 409);
  assert.deepEqual({ ...sql(env).prepare("SELECT * FROM proyectos_registro WHERE id = 'p-uno'").get() }, antes);
  assert.equal(sql(env).prepare("SELECT count(*) AS n FROM roles WHERE lower(login) = 'zoe'").get().n, 0);
  assert.equal(enPapelera(env, "p-uno"), true);

  // Restaurado, se edita y se activa como cualquier borrador.
  assert.equal((await restaurar(env, "jefe", "p-uno")).status, 200);
  const r = await admin(env, "PATCH", { id: "p-uno", estado: "activo" });
  assert.equal(r.status, 200);
  assert.equal(filaRegistro(env, "p-uno").estado, "activo");
});

// ---------- 2. Al vuelo y en el build ----------

test("c24 · en la papelera el proyecto deja de servirse al vuelo (hardware 404) sin perder contenido; restaurado y activado, vuelve con sus páginas", async () => {
  const env = envConPropietario();
  await alta(env);
  const ini = await pedir(env, "/api/hardware/", { login: "ana", method: "POST", body: { proyecto: "p-uno", disciplina: "electronica", accion: "inicializar" } });
  assert.equal(ini.status, 201);
  const ruta = "/api/hardware/?proyecto=p-uno&disciplina=electronica";
  const antes = await pedir(env, ruta, { login: "ana" });
  assert.equal(antes.status, 200);
  const paginas = (await antes.json()).paginas;
  assert.ok(Array.isArray(paginas) && paginas.length > 0);
  const clavesHw = () => sql(env).prepare("SELECT k, v FROM claves WHERE k LIKE 'hw:%p-uno:%' AND k NOT LIKE 'hw:lock:%' ORDER BY k").all().map((f) => ({ ...f }));
  const contenido = clavesHw();
  assert.ok(contenido.length > 0);

  await mandarAPapelera(env, "p-uno");
  assert.equal((await pedir(env, ruta, { login: "ana" })).status, 404, "un editor ya no lo ve");
  assert.equal((await pedir(env, ruta, { login: "jefe" })).status, 404, "ni un admin");
  const escribe = await pedir(env, "/api/hardware/", { login: "ana", method: "POST", body: { proyecto: "p-uno", disciplina: "electronica", accion: "inicializar" } });
  assert.equal(escribe.status, 404, "ni se escribe en él");
  assert.deepEqual(clavesHw(), contenido, "el contenido de hardware queda intacto en D1");

  assert.equal((await restaurar(env, "jefe", "p-uno")).status, 200);
  assert.equal((await pedir(env, ruta, { login: "ana" })).status, 404, "restaurado es un borrador: sigue sin servirse");
  assert.equal((await pedir(env, "/api/admin/proyectos", { login: "jefe", method: "PATCH", body: { id: "p-uno", estado: "activo" } })).status, 200);
  const despues = await pedir(env, ruta, { login: "ana" });
  assert.equal(despues.status, 200);
  assert.deepEqual((await despues.json()).paginas, paginas);
});

test("c25 · no se publica: la consulta de exportación del workflow no devuelve un proyecto en la papelera y el build no lo combina ni acepta su despliegue", async () => {
  const yml = leer(".github/workflows/deploy-cloudflare.yml");
  const consulta = yml.match(/wrangler d1 execute docs-site --remote --json --command "(SELECT [^"]+)"/)?.[1];
  assert.ok(consulta, "no se encontró la consulta de exportación en deploy-cloudflare.yml");

  const env = envConPropietario();
  await alta(env);
  await alta(env, { id: "p-dos" });
  const exportar = () => sql(env).prepare(consulta).all().map((f) => ({ ...f }));
  const ids = (lista) => lista.map((p) => p.id).sort();

  assert.deepEqual(ids(exportar()), ["p-dos", "p-uno"]);
  assert.equal(puedeDisparar("ana", "p-uno", combinarProyectos(PROYECTOS_BASE, exportar())), true);

  await mandarAPapelera(env, "p-uno");
  assert.deepEqual(ids(exportar()), ["p-dos"], "la exportación deja fuera el proyecto en la papelera");
  const combinados = combinarProyectos(PROYECTOS_BASE, exportar());
  assert.deepEqual(ids(combinados), ["p-dos", "uuv"]);
  assert.equal(puedeDisparar("ana", "p-uno", combinados), false, "sus editores ya no pueden lanzar un despliegue de ese proyecto");

  // Aunque una fila llegara marcada como papelera, el build la descarta.
  const fila = sql(env).prepare("SELECT * FROM proyectos_registro WHERE id = 'p-uno'").get();
  assert.equal(normalizarEntradaRegistro({ ...fila, estado: "papelera" }), null);
  assert.equal(normalizarEntradaRegistro({ ...fila }), null, "en la papelera la fila queda como borrador y tampoco entra");
});

// ---------- 3. Configuración ----------

test("c26 · PROPIETARIO_PORTAL está en .dev.vars.example sin valor y documentada en el README; ningún archivo de configuración trae un login", () => {
  const ejemplo = leer(".dev.vars.example");
  assert.match(ejemplo, /^PROPIETARIO_PORTAL=$/m, ".dev.vars.example: la variable va sin valor");

  const readme = leer("README.md");
  assert.ok(readme.includes("`PROPIETARIO_PORTAL`"), "el README nombra la variable");
  const fila = readme.split("\n").find((l) => l.startsWith("| `PROPIETARIO_PORTAL`"));
  assert.ok(fila, "tiene su fila en la tabla de variables del Worker");
  assert.match(fila, /papelera/i);
  assert.match(readme, /papelera de proyectos|proyectos? (va|pasa|se manda)n? a la papelera/i);
  assert.match(readme, /(3|tres) aprobaciones/i);
  assert.match(readme, /identificador/i);

  for (const rel of ["README.md", ".dev.vars.example", "wrangler.jsonc", "wrangler.toml"]) {
    let texto;
    try {
      texto = leer(rel);
    } catch {
      continue;
    }
    assert.doesNotMatch(texto, /PROPIETARIO_PORTAL\s*[=:]\s*["']?[A-Za-z0-9]/, `${rel}: PROPIETARIO_PORTAL no lleva un login escrito`);
  }
});

// ---------- 4. DELETE retirado ----------

// Decidido (salida A de .factory/spec-r8.md, «Conflictos»): DELETE /api/admin/proyectos deja de borrar. Los bloques de
// tests/r2-proyectos.test.mjs y tests/r-revision-arreglos.test.mjs que fijaban el borrado real fijan ahora este 405.
test(
  "c27 · DELETE /api/admin/proyectos ya no borra nada: responde 405 y el proyecto, sus roles y su auditoría siguen ahí",
  async () => {
    const env = envConPropietario();
    await alta(env, { id: "p-borr", estado: "borrador" });
    for (const login of ["jefe", "dueno"]) {
      const r = await pedir(env, "/api/admin/proyectos", { login, method: "DELETE", body: { id: "p-borr" } });
      assert.equal(r.status, 405);
      assert.equal(r.headers.get("allow"), "GET, POST, PATCH");
    }
    assert.equal(filaRegistro(env, "p-borr").estado, "borrador");
    assert.equal(sql(env).prepare("SELECT count(*) AS n FROM roles WHERE proyecto = 'p-borr'").get().n, 3);
  },
);
