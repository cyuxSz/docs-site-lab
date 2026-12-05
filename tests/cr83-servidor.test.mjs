// Lote cr83-servidor · tres defectos del PR 83 (revisión externa, hilos 1, 2 y 4):
//  1. deploy-cloudflare.yml: la exportación del registro de D1 no traga el fallo de Wrangler y las migraciones van antes;
//  2. una sola regla de ramas de git (tools/rama-git.mjs) para la API, el formulario de alta, el lector del registro y el kit;
//  4. PATCH /api/admin/proyectos escribe solo lo que trae el cuerpo y no revierte una revocación hecha en paralelo.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cargarProyectos, combinarProyectos, normalizarEntradaRegistro } from "../tools/registro-proyectos.mjs";
import { puedeDisparar } from "../tools/proyecto-valido.mjs";
import { PROYECTOS_BASE, T0, alta, crearEnv, envConPropietario, mandarAPapelera, pedir, sql } from "./fixtures/r8-borrado.mjs";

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

// ---------- 1. Workflow de despliegue ----------

const WF = ".github/workflows/deploy-cloudflare.yml";
const sinComentarios = (y) => y.split("\n").filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#\s.*$/, "")).join("\n");
const sangria = (l) => l.match(/^ */)[0].length;

// Pasos del job (cada elemento de la lista `steps:`), como texto.
function pasos(y) {
  const lineas = y.split("\n");
  const out = [];
  for (let i = 0; i < lineas.length; i++) {
    if (!/^\s*steps:\s*$/.test(lineas[i])) continue;
    const base = sangria(lineas[i]);
    let actual = null;
    for (let j = i + 1; j < lineas.length; j++) {
      const l = lineas[j];
      if (l.trim() !== "" && sangria(l) <= base) break;
      if (/^\s*-\s/.test(l) && (actual === null || sangria(l) === actual.ind)) {
        actual = { ind: sangria(l), texto: l };
        out.push(actual);
      } else if (actual) actual.texto += `\n${l}`;
    }
  }
  return out.map((p) => p.texto);
}

const GUARDA = /^\s*if:\s*steps\.cf\.outputs\.listo\s*==\s*'true'\s*$/m;
const pasosWf = () => pasos(sinComentarios(leer(WF)));
const iExportar = (ps) => ps.findIndex((p) => /wrangler d1 execute docs-site --remote --json --command/.test(p));
const iMigrar = (ps) => ps.findIndex((p) => /d1 migrations apply docs-site --remote/.test(p));

test("c1 · deploy-cloudflare: si la exportación del registro de D1 falla, el paso falla (sin `|| rm -f`, sin `||`, sin continue-on-error)", () => {
  const ps = pasosWf();
  const i = iExportar(ps);
  assert.ok(i >= 0, "hay un paso que exporta proyectos_registro con wrangler d1 execute");
  const paso = ps[i];
  assert.doesNotMatch(paso, /\|\|/, "ningún `||` que trague el fallo de Wrangler");
  assert.doesNotMatch(paso, /rm\s+-f\s+\.registro-d1\.json/, "no borra la exportación para seguir solo con projects.json");
  assert.doesNotMatch(paso, /continue-on-error/, "el fallo no se ignora");
  assert.match(paso, />\s*\.registro-d1\.json/, "sigue escribiendo .registro-d1.json");
  assert.match(paso, GUARDA, "solo corre con los secrets de Cloudflare");
  assert.doesNotMatch(sinComentarios(leer(WF)), /rm\s+-f\s+\.registro-d1\.json/, "ningún paso borra la exportación");
});

test("c2 · deploy-cloudflare: las migraciones de D1 van después de npm ci y antes de la exportación, con la misma guarda", () => {
  const ps = pasosWf();
  const iCi = ps.findIndex((p) => /run:\s*npm ci\b/.test(p));
  const iM = iMigrar(ps);
  const iE = iExportar(ps);
  const iBuild = ps.findIndex((p) => /run:\s*npm run build\b/.test(p));
  const iDeploy = ps.findIndex((p) => /command:\s*deploy\s*$/m.test(p));
  assert.ok(iCi >= 0 && iM >= 0 && iE >= 0 && iBuild >= 0 && iDeploy >= 0, "están todos los pasos");
  assert.ok(iM > iCi, "las migraciones van después de instalar");
  assert.ok(iM < iE, "las migraciones van antes de la primera consulta a D1 (la exportación)");
  assert.ok(iE < iBuild && iBuild < iDeploy, "exportar, construir y desplegar, en ese orden");
  assert.match(ps[iM], GUARDA, "migraciones solo con los secrets");
  assert.match(ps[iM], /uses:\s*cloudflare\/wrangler-action@[0-9a-f]{40}/, "misma acción fijada por SHA");
  assert.match(ps[iDeploy], GUARDA, "deploy solo con los secrets");
  // Sin secrets: el build no depende de la guarda (compila sin desplegar).
  assert.doesNotMatch(ps[iBuild], /^\s*if:/m, "el build corre siempre");
  const g = ps.find((p) => /\bid:\s*cf\b/.test(p));
  assert.ok(g, "sigue la comprobación de secrets con id: cf");
  assert.doesNotMatch(g, /exit 1|continue-on-error/, "sin secrets termina en verde");
});

test("c3 · build local: sin .registro-d1.json el build sigue solo con projects.json, sin avisos ni errores", () => {
  const dir = mkdtempSync(join(tmpdir(), "cr83-servidor-"));
  try {
    const avisos = [];
    const lista = cargarProyectos(dir, PROYECTOS_BASE, { avisar: (m) => avisos.push(m) });
    assert.deepEqual(lista.map((p) => p.id), ["uuv"]);
    assert.notEqual(lista, PROYECTOS_BASE, "devuelve una copia");
    assert.deepEqual(avisos, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- 2. Una sola regla de ramas de git ----------

// Ramas que `git check-ref-format --branch` rechaza y que hoy se cuelan en alguna de las copias.
const RAMAS_MALAS = ["release/.draft", ".x", "a/.b", "a.lock/b", "a/b.lock", "x.lock", "a/b.", "-x", "--mirror"];
const RAMAS_BUENAS = ["main", "develop", "release/docs", "feature/x-1", "docs/kit-portal", "v1.2"];

test("c4 · tools/rama-git.mjs: una regla única que rechaza lo que git no admite y acepta las ramas normales", async () => {
  const mod = await import("../tools/rama-git.mjs");
  assert.equal(typeof mod.ramaGitValida, "function", "exporta ramaGitValida");
  for (const r of RAMAS_MALAS) assert.equal(mod.ramaGitValida(r), false, `rechaza ${r}`);
  for (const r of RAMAS_BUENAS) assert.equal(mod.ramaGitValida(r), true, `acepta ${r}`);
  for (const r of [undefined, null, 1, "", "a//b", "/a", "a/", "a..b", "a b", "x".repeat(101)]) {
    assert.equal(mod.ramaGitValida(r), false, `rechaza ${JSON.stringify(r)}`);
  }
});

const filaRegistro = (rama) => ({
  id: "p-rama",
  nombre: "P",
  resumen: "R",
  repo: "vanttec/p_software",
  rama,
  kind: "generico",
  tagline: "",
  theme_accent: "#49C1D2",
  theme_deep: "#0491AD",
  theme_warm: "#F0900D",
  disciplinas: "{}",
  editores_docs: "[]",
  estado: "activo",
});

const altaProyecto = (rama, extra = {}) => ({
  id: "p-rama",
  nombre: "P",
  resumen: "Proyecto de prueba",
  repo: "vanttec/p_software",
  rama,
  kind: "generico",
  disciplinas: [],
  editores: [],
  estado: "borrador",
  ...extra,
});

test("c5 · ramas: la API (alta y edición), el formulario, el lector del registro y el kit dan el mismo veredicto (el de git)", async () => {
  const { ramaValida, validarFormularioProyecto } = await import("../src/lib/admin-proyectos.ts");
  const { parsearArgs } = await import("../tools/kit-proyecto.mjs");
  const env = crearEnv();
  await alta(env);

  for (const r of [...RAMAS_MALAS, ...RAMAS_BUENAS]) {
    const esperado = RAMAS_BUENAS.includes(r);
    assert.equal(ramaValida(r), esperado, `formulario (ramaValida) con ${r}`);
    const form = validarFormularioProyecto({ id: "p-rama", nombre: "P", resumen: "R", repo: "vanttec/p_software", rama: r });
    assert.equal(form.ok === false && form.campo === "rama", !esperado, `formulario completo con ${r}`);
    assert.equal(normalizarEntradaRegistro(filaRegistro(r)) !== null, esperado, `lector de .registro-d1.json con ${r}`);
    let kitAcepta = true;
    try {
      parsearArgs(["vanttec/p_software", "--rama", r]);
    } catch {
      kitAcepta = false;
    }
    // El kit además reserva su propia rama de trabajo (docs/kit-portal): la regla común la acepta y el kit la sigue rechazando.
    assert.equal(kitAcepta, esperado && r !== "docs/kit-portal", `kit (--rama) con ${r}`);

    // Este bucle hace dos escrituras por rama: sin limpiar el contador, el límite de escrituras por minuto corta el test con 429.
    env.DB.sqlite.prepare("DELETE FROM claves WHERE k LIKE 'proyectos:rl:%'").run();
    const post = await pedir(env, "/api/admin/proyectos", { login: "jefe", method: "POST", body: altaProyecto(r, { id: `p-${RAMAS_MALAS.concat(RAMAS_BUENAS).indexOf(r)}` }) });
    assert.equal(post.status, esperado ? 201 : 400, `POST con rama ${r}`);
    const patch = await pedir(env, "/api/admin/proyectos", { login: "jefe", method: "PATCH", body: { id: "p-uno", rama: r } });
    assert.equal(patch.status, esperado ? 200 : 400, `PATCH con rama ${r}`);
  }
});

// ---------- 4. PATCH sin pisar una revocación hecha en paralelo ----------

const filaCompleta = (env, id = "p-uno") => ({ ...sql(env).prepare("SELECT * FROM proyectos_registro WHERE id = ?").get(id) });
const editoresDocs = (env, id = "p-uno") => JSON.parse(filaCompleta(env, id).editores_docs);
const rolesEditor = (env, id = "p-uno") =>
  sql(env)
    .prepare("SELECT login, disciplina FROM roles WHERE rol = 'editor' AND proyecto = ? ORDER BY lower(login), disciplina")
    .all(id)
    .map((f) => `${f.login}:${f.disciplina}`);
const exportar = (env) =>
  sql(env)
    .prepare("SELECT * FROM proyectos_registro WHERE estado = 'activo'")
    .all()
    .map((f) => ({ ...f }));
const patch = (env, body) => pedir(env, "/api/admin/proyectos", { login: "jefe", method: "PATCH", body });

// Revoca a `login` desde el panel de roles (DELETE /api/admin/roles), como haría otro administrador.
async function revocar(env, login, proyecto = "p-uno") {
  const fila = sql(env).prepare("SELECT id FROM roles WHERE lower(login) = lower(?) AND proyecto = ? AND rol = 'editor' AND disciplina = ''").get(login, proyecto);
  assert.ok(fila, `${login} tiene rol de editor de ${proyecto}`);
  const r = await pedir(env, "/api/admin/roles", { login: "admina", method: "DELETE", body: { id: fila.id } });
  assert.equal(r.status, 200, `revocación de ${login}`);
}

// Carrera: justo después de que el PATCH lea la fila de proyectos_registro (y antes de que escriba), otro administrador
// revoca a un editor desde el panel de roles. Se engancha a la lectura, no al batch, para no depender de cómo escriba el PATCH.
function colarTrasLeer(env, accion) {
  const proto = Object.getPrototypeOf(env.DB.prepare("SELECT 1"));
  let hecho = false;
  for (const metodo of ["first", "all", "raw"]) {
    const original = proto[metodo];
    proto[metodo] = async function (...args) {
      const r = await original.apply(this, args);
      if (!hecho && /^\s*SELECT\b/i.test(this.sql) && /\bFROM\s+proyectos_registro\b/i.test(this.sql) && /\beditores_docs\b/.test(this.sql)) {
        hecho = true;
        await accion();
      }
      return r;
    };
  }
  return () => hecho;
}

test("c6 · PATCH sin `editores` tras una revocación en paralelo: guarda el cambio y no devuelve al editor revocado a editores_docs", async () => {
  const env = envConPropietario();
  await alta(env); // p-uno, activo, editores ana, beto y carla
  const colado = colarTrasLeer(env, () => revocar(env, "carla"));

  const r = await patch(env, { id: "p-uno", nombre: "ASV renombrado" });
  assert.equal(colado(), true, "la revocación se coló entre la lectura y la escritura del PATCH");
  assert.equal(r.status, 200);
  assert.equal(filaCompleta(env).nombre, "ASV renombrado", "el cambio pedido se guarda");
  assert.deepEqual(editoresDocs(env), ["ana", "beto"], "editores_docs conserva la revocación");
  assert.deepEqual(rolesEditor(env), ["ana:", "beto:"]);
  assert.equal(puedeDisparar("carla", "p-uno", combinarProyectos(PROYECTOS_BASE, exportar(env))), false, "carla ya no autoriza despliegues");
});

test("c6 · PATCH de otros campos (estado, tema, disciplinas) tras una revocación en paralelo tampoco la revierte", async () => {
  for (const cambio of [{ estado: "borrador" }, { theme: { accent: "#112233", deep: "#223344", warm: "#334455" } }, { disciplinas: ["electronica"] }, { rama: "develop" }]) {
    const env = envConPropietario();
    await alta(env);
    const colado = colarTrasLeer(env, () => revocar(env, "beto"));
    const r = await patch(env, { id: "p-uno", ...cambio });
    assert.equal(colado(), true);
    assert.equal(r.status, 200, `PATCH ${JSON.stringify(cambio)}`);
    assert.deepEqual(editoresDocs(env), ["ana", "carla"], `PATCH ${JSON.stringify(cambio)} no restaura a beto`);
  }
});

test("c7 · PATCH de `editores` con una lectura obsoleta: 409 y no escribe nada (ni el registro ni filas de roles)", async () => {
  const env = envConPropietario();
  await alta(env);
  let tras = null;
  let rolesTras = null;
  const colado = colarTrasLeer(env, async () => {
    await revocar(env, "carla");
    tras = filaCompleta(env);
    rolesTras = rolesEditor(env);
  });

  mock.timers.setTime(T0 + 60_000);
  const r = await patch(env, { id: "p-uno", editores: ["ana", "beto", "carla", "dani"], nombre: "Cambio que no debe entrar" });
  assert.equal(colado(), true, "la revocación se coló entre la lectura y la escritura del PATCH");
  assert.equal(r.status, 409, "los editores cambiaron desde que se leyeron");
  const { error } = await r.json();
  assert.equal(typeof error, "string");
  assert.doesNotMatch(error, /papelera/i, "no es el 409 de la papelera");
  assert.deepEqual(filaCompleta(env), tras, "el registro queda como lo dejó la revocación (ni nombre, ni editores, ni `actualizado`)");
  assert.deepEqual(rolesEditor(env), rolesTras, "ni roles nuevos ni roles borrados");
  assert.equal(sql(env).prepare("SELECT count(*) AS n FROM roles WHERE lower(login) = 'dani'").get().n, 0);
  assert.deepEqual(editoresDocs(env), ["ana", "beto"]);
});

test("c7 · PATCH que solo quita editores con una lectura obsoleta: 409 y no borra roles", async () => {
  const env = envConPropietario();
  await alta(env);
  // Mientras tanto otro administrador añade a «dani» desde el panel (rol nuevo) y alguien lo mete en la lista.
  const colado = colarTrasLeer(env, async () => {
    sql(env).prepare("UPDATE proyectos_registro SET editores_docs = ? WHERE id = 'p-uno'").run(JSON.stringify(["ana", "beto", "carla", "dani"]));
    sql(env).prepare("INSERT INTO roles (login, rol, proyecto, disciplina, otorgado_por, creado) VALUES ('dani', 'editor', 'p-uno', '', 'admina', ?)").run(T0);
  });
  const r = await patch(env, { id: "p-uno", editores: ["ana"] });
  assert.equal(colado(), true);
  assert.equal(r.status, 409);
  assert.deepEqual(editoresDocs(env), ["ana", "beto", "carla", "dani"]);
  assert.deepEqual(rolesEditor(env), ["ana:", "beto:", "carla:", "dani:"]);
});

// ---------- 4b. No regresión del PATCH ----------

const CAMBIOS_SIMPLES = [
  ["nombre", "Nuevo nombre", { nombre: "Nuevo nombre" }],
  ["resumen", "Nuevo resumen del proyecto.", { resumen: "Nuevo resumen del proyecto." }],
  ["repo", "vanttec/otro_software", { repo: "vanttec/otro_software" }],
  ["rama", "develop", { rama: "develop" }],
  ["kind", "aereo", { kind: "aereo" }],
  ["tagline", "Otro subtítulo", { tagline: "Otro subtítulo" }],
  ["estado", "borrador", { estado: "borrador" }],
];

test("c8 · PATCH de cada campo por separado: 200, cambia solo esa columna (y `actualizado`) y editores_docs queda byte a byte igual", async () => {
  for (const [campo, valor, esperado] of [
    ...CAMBIOS_SIMPLES,
    ["theme", { accent: "#112233", deep: "#223344", warm: "#334455" }, { theme_accent: "#112233", theme_deep: "#223344", theme_warm: "#334455" }],
    ["disciplinas", ["electronica"], null],
  ]) {
    mock.timers.setTime(T0);
    const env = envConPropietario();
    await alta(env);
    const antes = filaCompleta(env);
    mock.timers.setTime(T0 + 1000);
    const r = await patch(env, { id: "p-uno", [campo]: valor });
    assert.equal(r.status, 200, `PATCH ${campo}`);
    const despues = filaCompleta(env);
    const cambiadas = Object.keys(antes).filter((k) => antes[k] !== despues[k]).sort();
    if (esperado) {
      for (const [col, v] of Object.entries(esperado)) assert.equal(despues[col], v, `${campo} → ${col}`);
      assert.deepEqual(cambiadas, [...Object.keys(esperado), "actualizado"].sort(), `PATCH ${campo} solo toca sus columnas`);
    } else {
      assert.deepEqual(cambiadas, ["actualizado", "disciplinas"], "PATCH disciplinas solo toca su columna");
      assert.ok(!JSON.stringify(JSON.parse(despues.disciplinas)).includes("mecanica"));
    }
    assert.equal(despues.editores_docs, antes.editores_docs, `PATCH ${campo} no reescribe editores_docs`);
    assert.equal(despues.actualizado, T0 + 1000);
    assert.deepEqual(rolesEditor(env), ["ana:", "beto:", "carla:"]);
  }
});

test("c8 · PATCH de `editores` sin carrera: 200, editores_docs nuevo y roles al día en un solo batch", async () => {
  const env = envConPropietario();
  await alta(env);
  const r = await patch(env, { id: "p-uno", editores: ["ana", "Dani"] });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).proyecto.editores, ["ana", "Dani"]);
  assert.deepEqual(editoresDocs(env), ["ana", "Dani"]);
  assert.deepEqual(rolesEditor(env), ["ana:", "Dani:"]);
  // Y una segunda edición seguida (la lectura ya es la nueva) también entra.
  assert.equal((await patch(env, { id: "p-uno", editores: ["ana"] })).status, 200);
  assert.deepEqual(editoresDocs(env), ["ana"]);
  assert.deepEqual(rolesEditor(env), ["ana:"]);
});

test("c8 · el candado de la papelera sigue igual: PATCH (con o sin editores) de un proyecto en la papelera responde 409 de papelera y no escribe", async () => {
  const env = envConPropietario();
  await alta(env);
  await mandarAPapelera(env, "p-uno");
  const antes = filaCompleta(env);
  const roles = rolesEditor(env);
  for (const cambio of [{ nombre: "X" }, { editores: ["zoe"] }]) {
    const r = await patch(env, { id: "p-uno", ...cambio });
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /papelera/i);
  }
  assert.deepEqual(filaCompleta(env), antes);
  assert.deepEqual(rolesEditor(env), roles);
});
