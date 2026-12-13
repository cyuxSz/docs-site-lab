// Lote g2-servidor · tres hallazgos de la revisión externa del PR de integración:
//  A. tools/fetch.mjs con DOCS_SOLO_PROYECTO («Publicar»): un proyecto conservado de la caché no sale con datos viejos
//     del registro, lo que ya no está en el registro se poda de .content/, y la clave de la caché de .content del
//     workflow incluye la exportación de D1;
//  B. PATCH /api/admin/proyectos: la rama entra en la guarda de concurrencia de repo, rama y disciplinas;
//  C. «sin-conexion», «leer-sin-conexion» y «cdn-cgi» son ids reservados en las cuatro listas.
// Sin red: A copia tools/ a un directorio temporal y usa DOCS_LOCAL_REPOS con repos git creados aquí (como m3-fetch-solo).
import { test, before, after, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizarEntradaRegistro } from "../tools/registro-proyectos.mjs";
import { T0, alta, envConPropietario, pedir, proyectoBase, sql } from "./fixtures/r8-borrado.mjs";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// ---------- A. fetch.mjs en despachos por proyecto ----------

let T; // T/sitio (copia de tools/ + projects.json) y T/repos/<id>
const SITIO = () => join(T, "sitio");
const OUT = () => join(SITIO(), ".content");
const REGISTRO = () => join(SITIO(), ".registro-d1.json");

const TEMA = { accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" };
const A = { id: "a", name: "A", summary: "Proyecto A", repo: "local/a", branch: "main", editoresDocs: ["cyuxSz"] };
const B = { id: "b", name: "B", summary: "Proyecto B", repo: "local/b", branch: "main", kind: "generico", tagline: "Lema de B", theme: TEMA, disciplinas: {}, editoresDocs: ["ana"] };
const PNG = (relleno) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, relleno)]);

const git = (dir, ...args) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=Prueba", "-c", "user.email=prueba@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function escribir(dir, rel, contenido) {
  mkdirSync(join(dir, rel, ".."), { recursive: true });
  writeFileSync(join(dir, rel), contenido);
}

function repo(id, archivos) {
  const dir = join(T, "repos", id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "--quiet", "-b", "main", dir]);
  for (const [rel, contenido] of Object.entries(archivos)) escribir(dir, rel, contenido);
  git(dir, "add", "-A");
  git(dir, "commit", "--quiet", "-m", "inicio");
  return dir;
}

function fetch({ solo, locales, strict }) {
  const env = { ...process.env, DOCS_LOCAL_REPOS: Object.entries(locales).map(([id, d]) => `${id}=${d}`).join(",") };
  delete env.DOCS_GITHUB_TOKEN;
  delete env.DOCS_STRICT;
  delete env.DOCS_SOLO_PROYECTO;
  if (solo !== undefined) env.DOCS_SOLO_PROYECTO = solo;
  if (strict) env.DOCS_STRICT = "1";
  return spawnSync(process.execPath, [join(SITIO(), "tools", "fetch.mjs")], { cwd: SITIO(), env, encoding: "utf8" });
}

const estaticos = (lista) => writeFileSync(join(SITIO(), "projects.json"), JSON.stringify(lista));
const resumen = () => JSON.parse(readFileSync(join(OUT(), "projects.json"), "utf8"));
const entrada = (id) => resumen().projects.find((p) => p.id === id);
const datos = (id) => JSON.parse(readFileSync(join(OUT(), "data", `${id}.json`), "utf8"));
const hay = (...partes) => existsSync(join(OUT(), ...partes));

before(() => {
  T = mkdtempSync(join(tmpdir(), "g2-servidor-"));
  mkdirSync(SITIO(), { recursive: true });
  cpSync(join(RAIZ, "tools"), join(SITIO(), "tools"), { recursive: true });
  // tools/neutralizar.mjs importa satteri: enlaza node_modules del repo (junction en Windows, no pide permisos).
  symlinkSync(join(RAIZ, "node_modules"), join(SITIO(), "node_modules"), process.platform === "win32" ? "junction" : "dir");
  writeFileSync(join(SITIO(), "package.json"), JSON.stringify({ type: "module", private: true }));
});

after(() => {
  // Primero el enlace: nunca borrar recursivamente a través de él.
  try { unlinkSync(join(SITIO(), "node_modules")); } catch {}
  rmSync(T, { recursive: true, force: true });
});

// Build completo de a y b (b con una página, un diagrama y una imagen), con `lista` como projects.json y sin registro de D1.
function inicial(lista = [A, B]) {
  const a = repo("a", { "openwiki/index.md": "# A\n\nInicio de A.\n" });
  const b = repo("b", {
    "openwiki/index.md": "# B\n\nInicio de B.\n\n![Foto](imagenes/foto.png)\n",
    "openwiki/imagenes/foto.png": PNG(1),
    "docs/arch/d.html": "<title>D · Diagrama</title>",
  });
  rmSync(OUT(), { recursive: true, force: true });
  rmSync(REGISTRO(), { force: true });
  estaticos(lista);
  const r = fetch({ locales: { a, b } });
  assert.equal(r.status, 0, r.stderr);
  return { a, b };
}

// Precondición común: b quedó completo en .content (si no, las comprobaciones de «ya no está» no dirían nada).
function exigirBCompleto() {
  assert.ok(hay("docs", "b", "index.md"), "precondición: página de b");
  assert.ok(hay("arch", "b", "d.html"), "precondición: diagrama de b");
  assert.ok(hay("data", "b.json"), "precondición: datos de b");
  assert.equal(datos("b").imagenes.length, 1, "precondición: b tiene una imagen");
  assert.ok(hay("img", "b", datos("b").imagenes[0].file.split("/").pop()), "precondición: imagen de b en disco");
}

// Cada caso cambia un campo público de b en projects.json sin tocar su repo (mismo sha) y publica solo a.
const CAMBIOS_PUBLICOS = [
  ["name", { name: "B renombrado" }],
  ["summary", { summary: "Resumen nuevo de B" }],
  ["tagline", { tagline: "Lema nuevo" }],
  ["kind", { kind: "submarino" }],
  ["theme", { theme: { accent: "#112233", deep: "#223344", warm: "#334455" } }],
  ["disciplinas", { disciplinas: { electronica: { plantilla: "electronica", editores: [] } } }],
];

for (const [campo, cambio] of CAMBIOS_PUBLICOS) {
  test(`A1 · DOCS_SOLO_PROYECTO=a tras cambiar «${campo}» de b: b sale con el dato actual en projects.json y en data/b.json`, () => {
    const { a, b } = inicial();
    const shaB = entrada("b").sha;
    estaticos([A, { ...B, ...cambio }]);
    const r = fetch({ solo: "a", locales: { a, b } });
    assert.equal(r.status, 0, r.stderr);
    const e = entrada("b");
    assert.ok(e && !e.error, "b sigue en el resumen, sin error");
    assert.equal(e.sha, shaB, "el repo de b no cambió");
    assert.deepEqual(e[campo], cambio[campo], `.content/projects.json: ${campo} de b`);
    assert.deepEqual(datos("b")[campo], cambio[campo], `.content/data/b.json: ${campo} de b`);
    assert.ok(hay("docs", "b", "index.md"), "b conserva sus páginas");
  });
}

test("A1 · DOCS_SOLO_PROYECTO=a tras quitarle un campo público a b (tagline): el campo viejo no sobrevive", () => {
  const { a, b } = inicial();
  const { tagline, ...sinLema } = B;
  estaticos([A, sinLema]);
  const r = fetch({ solo: "a", locales: { a, b } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(entrada("b").tagline, undefined, ".content/projects.json");
  assert.equal(datos("b").tagline, undefined, ".content/data/b.json");
});

test("A1 · DOCS_SOLO_PROYECTO=a tras cambiar la rama de b a otra con el mismo commit: b sale con la rama actual", () => {
  const { a, b } = inicial();
  const shaB = entrada("b").sha;
  git(b, "branch", "develop");
  estaticos([A, { ...B, branch: "develop" }]);
  const r = fetch({ solo: "a", locales: { a, b } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(entrada("b").sha, shaB, "mismo commit en las dos ramas");
  assert.equal(entrada("b").branch, "develop", ".content/projects.json");
  assert.equal(datos("b").branch, "develop", ".content/data/b.json");
});

const filaD1 = (extra = {}) => ({
  id: "b",
  nombre: "B de D1",
  resumen: "Proyecto B",
  repo: "local/b",
  rama: "main",
  kind: "generico",
  tagline: "Lema de B",
  theme_accent: TEMA.accent,
  theme_deep: TEMA.deep,
  theme_warm: TEMA.warm,
  disciplinas: "{}",
  editores_docs: JSON.stringify(["ana"]),
  estado: "activo",
  ...extra,
});
const registroD1 = (...filas) => writeFileSync(REGISTRO(), JSON.stringify([{ results: filas, success: true }]));

// Build completo con a en projects.json y b en .registro-d1.json (como en producción).
function inicialConRegistro() {
  const { a, b } = inicial([A]);
  registroD1(filaD1());
  const r = fetch({ locales: { a, b } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(entrada("b")?.name, "B de D1", "precondición: b entra por el registro de D1");
  return { a, b };
}

test("A1 · registro de D1: «Publicar» a después de renombrar b en D1 no deja a b con el nombre viejo", () => {
  const { a, b } = inicialConRegistro();
  registroD1(filaD1({ nombre: "B renombrado en D1", tagline: "Otro lema", theme_accent: "#112233" }));
  const r = fetch({ solo: "a", locales: { a, b } });
  assert.equal(r.status, 0, r.stderr);
  for (const [donde, e] of [[".content/projects.json", entrada("b")], [".content/data/b.json", datos("b")]]) {
    assert.equal(e.name, "B renombrado en D1", donde);
    assert.equal(e.tagline, "Otro lema", donde);
    assert.equal(e.theme.accent, "#112233", donde);
  }
});

test("A2 · no regresión: cambiar solo editoresDocs de b no lo reconstruye ni lleva editoresDocs a .content", () => {
  const { a, b } = inicial();
  escribir(OUT(), "docs/b/marca.md", "marca");
  estaticos([A, { ...B, editoresDocs: ["ana", "beto"] }]);
  const r = fetch({ solo: "a", locales: { a, b } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /b: desde caché/, "editoresDocs no es un campo público: b se conserva");
  assert.ok(hay("docs", "b", "marca.md"), "b no se reconstruyó");
  assert.doesNotMatch(readFileSync(join(OUT(), "projects.json"), "utf8"), /editoresDocs/);
  assert.doesNotMatch(readFileSync(join(OUT(), "data", "b.json"), "utf8"), /editoresDocs/);
});

test("A2 · no regresión: sin cambios en el registro, b se conserva de la caché y su entrada no cambia", () => {
  const { a, b } = inicial();
  const antes = entrada("b");
  escribir(OUT(), "docs/b/marca.md", "marca");
  const r = fetch({ solo: "a", locales: { a, b } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /b: desde caché/);
  assert.deepEqual(entrada("b"), antes);
  assert.ok(hay("docs", "b", "marca.md"));
});

test("A3 · DOCS_SOLO_PROYECTO=a cuando b ya no está en projects.json: se podan docs/b, arch/b, img/b y data/b.json", () => {
  const { a, b } = inicial();
  exigirBCompleto();
  estaticos([A]);
  const r = fetch({ solo: "a", locales: { a, b } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(entrada("b"), undefined, "b no está en el resumen");
  assert.equal(hay("docs", "b"), false, ".content/docs/b");
  assert.equal(hay("arch", "b"), false, ".content/arch/b (postbuild lo copiaría a dist/b/arch/)");
  assert.equal(hay("img", "b"), false, ".content/img/b (postbuild lo copiaría a dist/b/img/)");
  assert.equal(hay("data", "b.json"), false, ".content/data/b.json");
  assert.ok(entrada("a")?.sha && hay("docs", "a", "index.md") && hay("data", "a.json"), "a se publica igual");
});

test("A3 · registro de D1: «Publicar» a con b fuera del registro (papelera) poda todo lo de b", () => {
  const { a, b } = inicialConRegistro();
  exigirBCompleto();
  registroD1(); // la exportación solo trae filas activas: b ya no viene
  const r = fetch({ solo: "a", locales: { a, b } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(entrada("b"), undefined);
  for (const partes of [["docs", "b"], ["arch", "b"], ["img", "b"], ["data", "b.json"]]) assert.equal(hay(...partes), false, `.content/${partes.join("/")}`);
});

test("A3 · la poda vale para cualquier id que no esté en el registro, aunque tampoco esté en el projects.json de la caché", () => {
  const { a, b } = inicial();
  escribir(OUT(), "docs/fantasma/x.md", "resto");
  escribir(OUT(), "arch/fantasma/x.html", "<title>resto</title>");
  escribir(OUT(), "img/fantasma/x.png", PNG(3));
  escribir(OUT(), "data/fantasma.json", "{}");
  const r = fetch({ solo: "a", locales: { a, b } });
  assert.equal(r.status, 0, r.stderr);
  for (const partes of [["docs", "fantasma"], ["arch", "fantasma"], ["img", "fantasma"], ["data", "fantasma.json"]]) assert.equal(hay(...partes), false, `.content/${partes.join("/")}`);
  // Lo de los proyectos vigentes no se toca.
  assert.match(r.stdout, /b: desde caché/);
  exigirBCompleto();
  assert.ok(hay("docs", "a", "index.md") && hay("data", "a.json"));
});

// --- A.c: clave de la caché de .content en el workflow ---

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

test("A4 · deploy-cloudflare: la clave de la caché de .content incluye el hash de .registro-d1.json, y se calcula después de exportarlo", () => {
  const ps = pasos(sinComentarios(leer(WF)));
  const iCache = ps.findIndex((p) => /uses:\s*actions\/cache@/.test(p) && /path:\s*\.content\/?/.test(p));
  assert.notEqual(iCache, -1, "paso de caché de .content");
  const c = ps[iCache];
  const key = c.match(/key:\s*(.*)/)?.[1] ?? "";
  const hashKey = key.match(/hashFiles\(([^)]*)\)/)?.[1] ?? "";
  assert.match(hashKey, /'\.registro-d1\.json'/, "key: hashFiles incluye .registro-d1.json");
  assert.match(hashKey, /'projects\.json'/, "key: sigue incluyendo projects.json");
  assert.match(hashKey, /'tools\/\*\*'/, "key: sigue incluyendo tools/**");
  const rk = c.split(/restore-keys:/)[1]?.split("\n").map((l) => l.trim()).filter((l) => l && l !== "|") ?? [];
  assert.ok(rk.length > 0, "hay restore-keys");
  for (const l of rk) assert.match(l.match(/hashFiles\(([^)]*)\)/)?.[1] ?? "", /'\.registro-d1\.json'/, `restore-keys «${l}»: una caché de otro registro no se restaura`);
  const iExportar = ps.flatMap((p, i) => (/wrangler d1 execute docs-site --remote --json --command/.test(p) && />\s*\.registro-d1\.json/.test(p) ? [i] : [])).at(-1) ?? -1;
  assert.notEqual(iExportar, -1, "paso que exporta el registro para el build");
  assert.ok(iExportar < iCache, "la exportación va antes del paso de caché (si no, el hash sería el de un archivo que aún no existe)");
});

// ---------- B. PATCH: la rama en la guarda de concurrencia ----------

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

const filaCompleta = (env, id = "p-uno") => ({ ...sql(env).prepare("SELECT * FROM proyectos_registro WHERE id = ?").get(id) });
const rolesEditor = (env, id = "p-uno") =>
  sql(env)
    .prepare("SELECT login, disciplina FROM roles WHERE rol = 'editor' AND proyecto = ? ORDER BY lower(login), disciplina")
    .all(id)
    .map((f) => `${f.login}:${f.disciplina}`);
const patch = (env, body) => pedir(env, "/api/admin/proyectos", { login: "jefe", method: "PATCH", body });

// Carrera: justo después de que el PATCH lea la fila de proyectos_registro (y antes de que escriba) se cuela otra escritura.
// Se engancha a la lectura, no al batch, para no depender de cómo escriba el PATCH (como en tests/cr83-servidor.test.mjs).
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

const RAMA_A_DEVELOP = "UPDATE proyectos_registro SET rama = 'develop' WHERE id = 'p-uno'";

async function esperar409PorRama(cuerpo) {
  const env = envConPropietario();
  await alta(env, { repo: "a/b", rama: "main" });
  let tras = null;
  let rolesTras = null;
  const colado = colarTrasLeer(env, async () => {
    sql(env).prepare(RAMA_A_DEVELOP).run();
    tras = filaCompleta(env);
    rolesTras = rolesEditor(env);
  });
  mock.timers.setTime(T0 + 60_000);
  const r = await patch(env, { id: "p-uno", ...cuerpo });
  assert.equal(colado(), true, "el cambio de rama se coló entre la lectura y la escritura del PATCH");
  assert.equal(r.status, 409, `PATCH ${JSON.stringify(cuerpo)} con la rama leída ya obsoleta`);
  const { error } = await r.json();
  assert.equal(typeof error, "string");
  assert.doesNotMatch(error, /papelera/i, "no es el 409 de la papelera");
  assert.doesNotMatch(error, /editores/i, "no es el 409 de los editores");
  assert.match(error, /rama/i, "el mensaje nombra la rama entre lo que pudo cambiar");
  assert.deepEqual(filaCompleta(env), tras, "la fila queda como la dejó la otra escritura (ni el cambio ni `actualizado`)");
  assert.equal(filaCompleta(env).rama, "develop", "la rama elegida en paralelo se conserva");
  assert.deepEqual(rolesEditor(env), rolesTras, "ni roles nuevos ni borrados");
  return env;
}

test("B1 · PATCH {repo} mientras otro PATCH ya cambió la rama: 409 y la fila conserva develop (no se reescribe la rama leída)", async () => {
  const env = await esperar409PorRama({ repo: "a/c" });
  assert.equal(filaCompleta(env).repo, "a/b", "el repo tampoco cambia");
});

test("B1 · PATCH {disciplinas} y PATCH {rama} con la rama cambiada en paralelo: 409 y no escriben", async () => {
  await esperar409PorRama({ disciplinas: ["electronica"] });
  await esperar409PorRama({ rama: "release" });
});

test("B1 · PATCH {repo, editores} con la rama cambiada en paralelo: 409 y el batch entero se deshace (sin roles nuevos ni borrados)", async () => {
  const env = await esperar409PorRama({ repo: "a/c", editores: ["ana", "beto", "dani"] });
  assert.equal(sql(env).prepare("SELECT count(*) AS n FROM roles WHERE lower(login) = 'dani'").get().n, 0);
  assert.deepEqual(rolesEditor(env), ["ana:", "beto:", "carla:"], "carla conserva su rol");
});

test("B2 · no regresión: un PATCH que no toca repo, rama ni disciplinas no se bloquea por un cambio de rama en paralelo, ni lo pisa", async () => {
  const env = envConPropietario();
  await alta(env, { repo: "a/b", rama: "main" });
  const colado = colarTrasLeer(env, async () => sql(env).prepare(RAMA_A_DEVELOP).run());
  const r = await patch(env, { id: "p-uno", nombre: "Renombrado" });
  assert.equal(colado(), true);
  assert.equal(r.status, 200);
  assert.equal(filaCompleta(env).nombre, "Renombrado");
  assert.equal(filaCompleta(env).rama, "develop");
});

test("B2 · no regresión: sin escrituras en paralelo, PATCH {repo} conserva la rama y PATCH {repo: ''} la vacía", async () => {
  const env = envConPropietario();
  await alta(env, { repo: "a/b", rama: "develop" });
  assert.equal((await patch(env, { id: "p-uno", repo: "a/c" })).status, 200);
  assert.deepEqual([filaCompleta(env).repo, filaCompleta(env).rama], ["a/c", "develop"]);
  assert.equal((await patch(env, { id: "p-uno", repo: "" })).status, 200);
  assert.deepEqual([filaCompleta(env).repo, filaCompleta(env).rama], ["", ""]);
});

// ---------- C. Ids reservados ----------

const NUEVOS_RESERVADOS = ["sin-conexion", "leer-sin-conexion", "cdn-cgi"];
const LISTAS_EN_TEXTO = ["tools/registro-proyectos.mjs", "src/lib/admin-proyectos.ts"];
const listaEnTexto = (f) => [...(leer(f).match(/IDS_RESERVADOS = new Set\(\[([\s\S]*?)\]\)/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);

async function cuatroListas() {
  const core = await import("../lib/proyectos-core.mjs");
  const kit = await import("../tools/kit-proyecto.mjs");
  return {
    "lib/proyectos-core.mjs": [...core.IDS_RESERVADOS],
    "tools/kit-proyecto.mjs": [...kit.IDS_RESERVADOS],
    ...Object.fromEntries(LISTAS_EN_TEXTO.map((f) => [f, listaEnTexto(f)])),
  };
}

// Primer segmento de cada ruta fija de src/pages: archivos (sin extensión) y directorios que no empiezan por «[».
function rutasFijas() {
  return readdirSync(join(RAIZ, "src", "pages"), { withFileTypes: true })
    .filter((e) => !e.name.startsWith("["))
    .map((e) => (e.isDirectory() ? e.name : e.name.replace(/\.[^.]+$/, "")))
    .filter((n) => n !== "index");
}

test("C1 · toda ruta fija de src/pages (página o directorio que no empieza por «[») es un id reservado en las cuatro listas", async () => {
  const rutas = rutasFijas();
  for (const esperada of ["sin-conexion", "leer-sin-conexion", "admin", "guia", "acerca", "borrado", "404"]) assert.ok(rutas.includes(esperada), `control: ${esperada} está en src/pages`);
  for (const [archivo, lista] of Object.entries(await cuatroListas())) {
    const faltan = rutas.filter((r) => !lista.includes(r));
    assert.deepEqual(faltan, [], `${archivo}: rutas del portal sin reservar`);
  }
});

test("C1 · «cdn-cgi» (ruta de Cloudflare) está reservado en las cuatro listas, y las cuatro son iguales", async () => {
  const listas = await cuatroListas();
  const base = [...listas["lib/proyectos-core.mjs"]].sort();
  for (const [archivo, lista] of Object.entries(listas)) {
    for (const id of NUEVOS_RESERVADOS) assert.ok(lista.includes(id), `${archivo}: falta «${id}»`);
    assert.deepEqual([...lista].sort(), base, `${archivo} igual que lib/proyectos-core.mjs`);
    assert.equal(new Set(lista).size, lista.length, `${archivo}: sin repetidos`);
  }
});

test("C2 · POST /api/admin/proyectos con un id reservado nuevo: 400 y no crea la fila", async () => {
  for (const id of NUEVOS_RESERVADOS) {
    const env = envConPropietario();
    const r = await pedir(env, "/api/admin/proyectos", { login: "jefe", method: "POST", body: proyectoBase({ id }) });
    assert.equal(r.status, 400, id);
    assert.match((await r.json()).error, /reservado/i, id);
    assert.equal(sql(env).prepare("SELECT count(*) AS n FROM proyectos_registro").get().n, 0, id);
  }
});

test("C2 · el registro del build descarta una fila de D1 con un id reservado nuevo", () => {
  assert.notEqual(normalizarEntradaRegistro(filaD1({ id: "vtol" })), null, "control: una fila válida entra");
  for (const id of NUEVOS_RESERVADOS) assert.equal(normalizarEntradaRegistro(filaD1({ id })), null, id);
});

test("C2 · el formulario de alta rechaza un id reservado nuevo en el campo id", async () => {
  const { validarFormularioProyecto } = await import("../src/lib/admin-proyectos.ts");
  const formulario = (id) => ({ id, nombre: "Proyecto", resumen: "Resumen", repo: "vanttec/asv_software", rama: "main", disciplinas: [], editores: "", estado: "borrador" });
  assert.equal(validarFormularioProyecto(formulario("vtol")).ok, true, "control: un id libre pasa");
  for (const id of NUEVOS_RESERVADOS) {
    const v = validarFormularioProyecto(formulario(id));
    assert.equal(v.ok, false, id);
    assert.equal(v.campo, "id", id);
    assert.match(v.error, /reservado/i, id);
  }
});

test("C2 · el kit rechaza un id reservado nuevo en --id y no lo infiere del nombre del repositorio", async () => {
  const { parsearArgs } = await import("../tools/kit-proyecto.mjs");
  assert.equal(parsearArgs(["vanttec/asv_software", "--id", "vtol", "--seco"]).id, "vtol", "control: un id libre pasa");
  for (const id of NUEVOS_RESERVADOS) {
    assert.throws(() => parsearArgs(["vanttec/asv_software", "--id", id, "--seco"]), /reservado/i, `--id ${id}`);
    assert.throws(() => parsearArgs([`vanttec/${id}`, "--seco"]), /--id/, `vanttec/${id}: no se infiere un id reservado`);
  }
});

// ---------- D. Revisión 1: la poda y el registro de D1 fallan cerrados ----------

test("D1 · quitarEntrada: si lstat falla por algo que no es ENOENT (EACCES, EPERM), relanza y no borra nada", async () => {
  const { quitarEntrada } = await import("../tools/cache-contenido.mjs");
  assert.equal(typeof quitarEntrada, "function", "cache-contenido exporta quitarEntrada");
  for (const code of ["EACCES", "EPERM", "EIO"]) {
    const borrados = [];
    const fs = {
      lstatSync() { throw Object.assign(new Error(`${code}: lstat`), { code }); },
      rmSync: (r) => borrados.push(["rm", r]),
      unlinkSync: (r) => borrados.push(["unlink", r]),
      rmdirSync: (r) => borrados.push(["rmdir", r]),
    };
    assert.throws(() => quitarEntrada("/x/docs/b", fs), (e) => e.code === code, code);
    assert.deepEqual(borrados, [], `${code}: no borra`);
  }
});

test("D1 · quitarEntrada: ENOENT (ya no existe) no hace nada ni lanza; un directorio real se borra entero", async () => {
  const { quitarEntrada } = await import("../tools/cache-contenido.mjs");
  const borrados = [];
  const base = { rmSync: (r, o) => borrados.push(["rm", r, o]), unlinkSync: (r) => borrados.push(["unlink", r]), rmdirSync: (r) => borrados.push(["rmdir", r]) };
  quitarEntrada("/x/docs/b", { ...base, lstatSync() { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); } });
  assert.deepEqual(borrados, []);
  quitarEntrada("/x/docs/b", { ...base, lstatSync: () => ({ isDirectory: () => true, isSymbolicLink: () => false }) });
  assert.deepEqual(borrados, [["rm", "/x/docs/b", { recursive: true, force: true }]]);
});

const REGISTROS_MALOS = [
  ["vacío", ""],
  ["solo espacios", "  \n"],
  ["no es JSON", "✘ [ERROR] A request to the Cloudflare API failed."],
  ["JSON sin results", JSON.stringify({ error: "Authentication error" })],
  ["array vacío", "[]"],
  ["array con algo que no es un objeto", JSON.stringify([{ results: [] }, 3])],
  ["array con un error de wrangler", JSON.stringify([{ error: "x" }])],
  ["array con un objeto vacío", JSON.stringify([{}])],
  ["array con success:false", JSON.stringify([{ results: [], success: false }])],
  ["objeto con success:false", JSON.stringify({ success: false, results: [] })],
];

test("D2 · esExportacionD1: solo acepta resultados con results (array) y sin success:false", async () => {
  const { esExportacionD1 } = await import("../tools/registro-proyectos.mjs");
  for (const [caso, texto] of REGISTROS_MALOS) assert.equal(esExportacionD1(texto), false, caso);
  assert.equal(esExportacionD1(JSON.stringify([{ results: [], success: true }])), true, "array sin filas, success:true");
  assert.equal(esExportacionD1(JSON.stringify([{ results: [{ id: "b" }], success: true, meta: {} }])), true, "salida normal de wrangler");
  assert.equal(esExportacionD1(JSON.stringify([{ results: [] }])), true, "sin success");
  assert.equal(esExportacionD1(JSON.stringify({ results: [], success: true })), true, "objeto con results");
});

for (const [caso, texto] of REGISTROS_MALOS) {
  test(`D2 · DOCS_STRICT=1 con .registro-d1.json ${caso}: fetch termina con error claro y no poda lo que venía de D1`, () => {
    const { a, b } = inicialConRegistro();
    exigirBCompleto();
    writeFileSync(REGISTRO(), texto);
    const r = fetch({ solo: "a", locales: { a, b }, strict: true });
    assert.notEqual(r.status, 0, "falla cerrado");
    assert.match(r.stderr, /\.registro-d1\.json/, "el error nombra el archivo");
    assert.doesNotMatch(r.stdout, /fuera del registro/, "no anuncia ninguna poda");
    exigirBCompleto();
    assert.equal(entrada("b")?.name, "B de D1", ".content/projects.json no se reescribió sin b");
  });
}

test("D2 · cargarProyectos con estricto: archivo vacío o ilegible lanza; sin estricto sigue solo con projects.json", async () => {
  const { cargarProyectos } = await import("../tools/registro-proyectos.mjs");
  const dir = mkdtempSync(join(tmpdir(), "g2-registro-"));
  try {
    for (const [caso, texto] of REGISTROS_MALOS) {
      writeFileSync(join(dir, ".registro-d1.json"), texto);
      assert.throws(() => cargarProyectos(dir, [A], { estricto: true, avisar() {} }), /\.registro-d1\.json/, caso);
      assert.deepEqual(cargarProyectos(dir, [A], { avisar() {} }).map((p) => p.id), ["a"], `${caso} sin estricto`);
    }
    // Una exportación válida sin filas (todos en la papelera) no es un error.
    writeFileSync(join(dir, ".registro-d1.json"), JSON.stringify([{ results: [], success: true }]));
    assert.deepEqual(cargarProyectos(dir, [A], { estricto: true }).map((p) => p.id), ["a"]);
    // Sin archivo tampoco (build local).
    rmSync(join(dir, ".registro-d1.json"));
    assert.deepEqual(cargarProyectos(dir, [A], { estricto: true }).map((p) => p.id), ["a"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("D2 · no regresión: sin DOCS_STRICT, un .registro-d1.json vacío sigue solo con projects.json (exit 0)", () => {
  const { a, b } = inicialConRegistro();
  writeFileSync(REGISTRO(), "");
  const r = fetch({ solo: "a", locales: { a, b } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(entrada("b"), undefined);
});

test("D2 · no regresión: DOCS_STRICT=1 con una exportación válida de wrangler publica igual", () => {
  const { a, b } = inicialConRegistro();
  registroD1(filaD1({ nombre: "B estricto" }));
  const r = fetch({ solo: "a", locales: { a, b }, strict: true });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(entrada("b")?.name, "B estricto");
});

test("D2 · no regresión: DOCS_STRICT=1 con una exportación válida sin filas ([{results:[],success:true}]) no falla", () => {
  const { a, b } = inicialConRegistro();
  writeFileSync(REGISTRO(), JSON.stringify([{ results: [], success: true }]));
  const r = fetch({ solo: "a", locales: { a, b }, strict: true });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /\.registro-d1\.json/);
});
