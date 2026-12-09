// Lote P1 · README al día con R1–R5: /admin, ADMIN_USERS, registro de proyectos en D1, kit, Notion, migraciones
// 0001–0005, rutas nuevas, frontmatter `estado`, acción `auditoria` de /api/hardware y comentario `revision`.
// Cada nombre que el README documenta se contrasta con el código, para que no se invente nada.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const RAIZ = fileURLToPath(new URL("../", import.meta.url));
const existe = (rel) => existsSync(new URL(`../${rel}`, import.meta.url));
// Con core.autocrlf el árbol de trabajo puede traer CRLF: se normaliza para que los patrones valgan en los dos casos.
const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const README = leer("README.md");

// Sección «## <título>» hasta el siguiente «## ».
function seccion(titulo) {
  const i = README.search(new RegExp(`^## ${titulo}`, "m"));
  assert.ok(i >= 0, `falta la sección «## ${titulo}»`);
  const fin = README.indexOf("\n## ", i + 1);
  return README.slice(i, fin < 0 ? undefined : fin);
}
// Primer bloque de código: el árbol de archivos del principio.
const arbol = () => README.match(/```\n([\s\S]*?)```/)?.[1] ?? "";
const filasTabla = (texto) => texto.split("\n").filter((l) => l.startsWith("| `"));
const codigoFuente = () =>
  ["lib", "worker", "tools"]
    .flatMap((d) => readdirSync(new URL(`../${d}/`, import.meta.url)).filter((f) => f.endsWith(".mjs")).map((f) => leer(`${d}/${f}`)))
    .concat(readdirSync(new URL("../.github/workflows/", import.meta.url)).map((f) => leer(`.github/workflows/${f}`)))
    .join("\n");

// ---------- Árbol de archivos y migraciones ----------

// Lote editor-global: se suma 0008_editor_global.sql. Las siete primeras siguen fijadas por número y además por nombre
// exacto, y 0008 tiene que ser exactamente esa y la última, nombrada en el árbol.
test("c18 · el árbol inicial nombra las ocho migraciones (0001 a 0008), no solo dos", () => {
  const a = arbol();
  const reales = readdirSync(new URL("../migrations/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort();
  assert.deepEqual(reales.map((f) => f.slice(0, 4)), ["0001", "0002", "0003", "0004", "0005", "0006", "0007", "0008"], "control: hay ocho migraciones");
  assert.deepEqual(
    reales,
    [
      "0001_almacen.sql",
      "0002_tokens.sql",
      "0003_roles.sql",
      "0004_proyectos.sql",
      "0005_auditoria.sql",
      "0006_borrado.sql",
      "0007_quitar_tokens_completos.sql",
      "0008_editor_global.sql",
    ],
    "nombres exactos; 0008_editor_global.sql es la última",
  );
  const linea = a.split("\n").find((l) => l.startsWith("migrations/")) ?? "";
  assert.ok(linea, "el árbol tiene la línea de migrations/");
  assert.doesNotMatch(a, /\(0001_almacen\.sql, 0002_tokens\.sql\)/, "ya no dice que solo hay dos");
  const bloque = a.slice(a.indexOf("migrations/"), a.indexOf("plantillas/"));
  assert.match(bloque, /0001[\s\S]*0007[\s\S]*0008/, "nombra el rango 0001 a 0008");
  for (const tema of [/almac[eé]n/i, /tokens/i, /roles/i, /proyectos/i, /auditor[ií]a/i, /papelera|borrado/i, /alcance completo/i, /editores globales/i]) assert.match(bloque, tema, `dice para qué es cada una: ${tema}`);
  assert.match(README, /0008_editor_global\.sql/, "el README nombra la migración 0008 por su archivo");
});

test("c18 · toda migración citada en el README existe, y las cinco están citadas", () => {
  const citadas = [...new Set(README.match(/\b000\d_[a-z_]+\.sql\b/g) ?? [])];
  for (const f of citadas) assert.ok(existe(`migrations/${f}`), `no existe migrations/${f}`);
  for (const f of ["0001_almacen.sql", "0002_tokens.sql", "0003_roles.sql", "0004_proyectos.sql", "0005_auditoria.sql"]) {
    assert.ok(citadas.includes(f), `el README no cita ${f}`);
  }
});

test("c18 · el árbol inicial incluye lo que añadieron R1–R5 y P1, y cada ruta que nombra existe", () => {
  const a = arbol();
  for (const t of ["roles-core.mjs", "proyectos-core.mjs", "tools/kit-proyecto.mjs", "tools/importar-notion.mjs", "tools/registro-proyectos.mjs", "plantillas/kit/", "pages/admin/", "pages/guia/"]) {
    assert.ok(a.includes(t), `el árbol no nombra ${t}`);
  }
  assert.match(a, /^projects\.json\b/m, "projects.json sigue en el árbol");
  const rutas = a.split("\n").map((l) => l.match(/^(\s*)([\w.@\[\]/-]+)\s{2,}/)).filter(Boolean).map((m) => [m[1].length, m[2]]);
  for (const [sangria, r] of rutas) {
    const rel = (sangria > 0 ? `src/${r}` : r).replace(/\/$/, "");
    assert.ok(existe(rel) || existe(`${rel}.tsx`) || existe(`${rel}.astro`), `el árbol nombra ${r} y no existe`);
  }
});

// ---------- Flujo de alta ----------

test("c19 · «Para agregar un proyecto» apunta al flujo nuevo y projects.json sigue valiendo", () => {
  const p = README.split("\n").find((l) => l.startsWith("Para agregar un proyecto"));
  assert.ok(p, "sigue habiendo un párrafo que empieza por «Para agregar un proyecto»");
  assert.match(p, /`\/admin\/proyectos\/`/, "el alta se hace en /admin/proyectos/");
  assert.match(p, /`\/guia\/agregar-proyecto\/`/, "enlaza la guía del portal");
  assert.match(p, /`projects\.json`/, "projects.json sigue siendo una vía válida");
  assert.match(p, /`DOCS_GITHUB_TOKEN`/, "sigue haciendo falta dar lectura del repo al token");
});

test("c19 · la intro ya no dice que todo sale solo de projects.json: nombra el registro de proyectos en D1", () => {
  const intro = README.split("\n").find((l) => l.startsWith("Sitio que junta"));
  assert.ok(intro, "la intro sigue empezando por «Sitio que junta»");
  assert.match(intro, /rama `main`/);
  assert.match(intro, /projects\.json/);
  assert.match(intro, /D1|\/admin\/proyectos\//, "los proyectos también salen del registro de D1");
});

test("c19 · registro de proyectos en D1: tabla, estados, exportación en el despliegue y proyecto solo de hardware", () => {
  assert.match(README, /`proyectos_registro`/);
  assert.match(leer("migrations/0004_proyectos.sql"), /proyectos_registro/, "la tabla se llama así");
  assert.match(README, /`\.registro-d1\.json`/, "el despliegue exporta el registro a .registro-d1.json");
  assert.match(leer(".github/workflows/deploy-cloudflare.yml"), /\.registro-d1\.json/);
  assert.match(README, /`borrador`[\s\S]{0,200}`activo`|`activo`[\s\S]{0,200}`borrador`/, "estados borrador y activo");
  assert.match(README, /solo (de )?hardware/i);
  assert.match(README, /«Publicar»/);
});

test("c20 · kit: tools/kit-proyecto.mjs con su forma real, gh y la rama docs/kit-portal", () => {
  assert.match(README, /node tools\/kit-proyecto\.mjs <owner\/repo> --id <id>/);
  assert.match(README, /`docs\/kit-portal`/);
  assert.match(README, /\bgh\b[^\n]*autenticad|sesión[^\n]*\bgh\b/i, "necesita gh autenticado");
  assert.match(README, /plantillas\/kit\//);
  assert.match(README, /PROMPT-WIKI\.md/);
  assert.match(README, /generar-wiki/);
  assert.match(README, /actualizar-docs/);
});

test("c20 · Notion: tools/importar-notion.mjs, NOTION_TOKEN solo en el entorno y las dos salidas", () => {
  assert.match(README, /node tools\/importar-notion\.mjs --(pagina|db) /);
  assert.match(README, /`NOTION_TOKEN`/);
  const linea = README.split("\n").find((l) => l.includes("NOTION_TOKEN")) ?? "";
  assert.match(linea, /entorno/i);
  assert.match(README, /openwiki\/importado/);
  assert.match(README, /--zip\b/);
  assert.doesNotMatch(README, /importar-notion\.mjs[^\n]*--token/);
});

test("c20 · ningún flag inventado: los de los comandos del README salen en el --help de cada herramienta", () => {
  for (const h of ["tools/kit-proyecto.mjs", "tools/importar-notion.mjs"]) {
    const lineas = README.split("\n").filter((l) => l.includes(`node ${h}`));
    assert.ok(lineas.length > 0, `el README trae un comando de ${h}`);
    const flags = [...new Set(lineas.flatMap((l) => l.slice(l.indexOf(`node ${h}`)).match(/(?<![\w-])--[a-z][a-z-]*/g) ?? []))];
    const r = spawnSync(process.execPath, [h, "--help"], { cwd: RAIZ, encoding: "utf8", timeout: 30_000 });
    assert.equal(r.status, 0, r.stderr);
    for (const f of flags) assert.match(r.stdout, new RegExp(`(^|\\s)${f}(\\s|$)`, "m"), `${f} no existe en ${h}`);
  }
});

// ---------- Secrets ----------

test("c21 · secrets nuevos del Worker en su tabla, marcados como opcionales", () => {
  const filas = filasTabla(seccion("Cloudflare"));
  for (const s of ["ADMIN_USERS", "GITHUB_API_TOKEN", "DEPLOY_DISPATCH_TOKEN"]) {
    const fila = filas.find((l) => l.startsWith(`| \`${s}\``));
    assert.ok(fila, `falta la fila de ${s} en la tabla de secrets del Worker`);
    assert.match(fila, /opcional/i, `${s} es opcional`);
  }
  const admin = filas.find((l) => l.startsWith("| `ADMIN_USERS`"));
  assert.match(admin, /admin/i);
  assert.match(admin, /coma/i, "logins separados por coma");
  const disp = filas.find((l) => l.startsWith("| `DEPLOY_DISPATCH_TOKEN`"));
  assert.match(disp, /Publicar/, "sirve para el botón «Publicar»");
  assert.match(disp, /Actions/, "permiso que necesita el token");
  assert.match(seccion("Cloudflare"), /próximo despliegue/, "sin ese token, «Publicar» espera al próximo despliegue");
});

test("c21 · todo secret o binding documentado en una tabla existe en el código", () => {
  const src = codigoFuente() + leer("wrangler.jsonc");
  const nombres = new Set(filasTabla(README).flatMap((l) => (l.split("|")[1] ?? "").match(/`([A-Z][A-Z0-9_]{2,})`/g) ?? []).map((n) => n.slice(1, -1)));
  assert.ok(nombres.size >= 10, `nombres en tablas: ${[...nombres].join(", ")}`);
  for (const n of nombres) assert.ok(src.includes(n), `${n} está en el README y nadie lo lee en el código`);
});

test("c21 · .dev.vars.example y el README nombran los mismos secrets del Worker", () => {
  const ejemplo = leer(".dev.vars.example").split(/\r?\n/).map((l) => l.match(/^([A-Z][A-Z0-9_]+)=/)?.[1]).filter(Boolean);
  assert.ok(ejemplo.includes("ADMIN_USERS"), "control");
  for (const n of ejemplo) assert.ok(README.includes(`\`${n}\``), `${n} está en .dev.vars.example y no en el README`);
});

test("c21 · sección «Acceso»: administradores y editores (ADMIN_USERS, /admin/, roles en D1 y projects.json)", () => {
  const sec = seccion("Acceso");
  assert.match(sec, /`ADMIN_USERS`/);
  assert.match(sec, /`\/admin\/`/);
  assert.match(sec, /`roles`|0003_roles\.sql/, "los roles se guardan en D1");
  assert.match(sec, /editor/i);
  assert.match(sec, /disciplina/i);
  assert.match(sec, /`editoresDocs`|projects\.json/, "los editores de projects.json siguen valiendo");
});

// ---------- Rutas, auditoría y revisión ----------

test("c22 · la tabla de rutas incluye /admin/, /admin/proyectos/, /<id>/auditoria/ y /guia/agregar-proyecto/", () => {
  const filas = filasTabla(seccion("Rutas"));
  for (const r of ["/admin/", "/admin/proyectos/", "/<id>/auditoria/", "/guia/agregar-proyecto/"]) {
    assert.ok(filas.some((l) => l.startsWith(`| \`${r}\` |`)), `falta la fila de ${r}`);
  }
  const admin = filas.find((l) => l.startsWith("| `/admin/` |"));
  assert.match(admin, /admin/i);
  for (const r of ["/<id>/", "/<id>/<ruta>/"]) assert.ok(filas.some((l) => l.startsWith(`| \`${r}\` |`)), `se conserva la fila de ${r}`);
  for (const f of ["src/pages/admin/index.astro", "src/pages/admin/proyectos.astro", "src/pages/[project]/auditoria.astro", "src/pages/guia/agregar-proyecto.astro"]) {
    assert.ok(existe(f), `la ruta documentada existe: ${f}`);
  }
});

test("c23 · frontmatter `estado` de la wiki: los tres valores, sin tilde, y qué pasa con un valor inválido", () => {
  assert.match(README, /`estado`/);
  assert.match(README, /`sin-auditar`[\s\S]{0,80}`en-revision`[\s\S]{0,80}`auditada`/);
  assert.match(README, /estado: sin-auditar/, "ejemplo de frontmatter");
  assert.doesNotMatch(README, /en-revisión/);
  const { ESTADOS_AUDITORIA } = JSON.parse(
    spawnSync(process.execPath, ["--input-type=module", "-e", "import('./tools/auditoria.mjs').then((m) => console.log(JSON.stringify({ ESTADOS_AUDITORIA: m.ESTADOS_AUDITORIA })))"], { cwd: RAIZ, encoding: "utf8" }).stdout,
  );
  assert.deepEqual(ESTADOS_AUDITORIA, ["sin-auditar", "en-revision", "auditada"], "control: los valores del código");
  assert.match(README, /sin insignia|aviso/i, "un valor inválido avisa en el build y la página sale sin insignia");
});

test("c23 · hardware: acción `auditoria` de /api/hardware (solo editores de la disciplina) y tabla auditoria_paginas", () => {
  const sec = seccion("Electrónica y Mecánica");
  assert.match(sec, /acci[oó]n[^\n]{0,60}`?auditoria`?|"accion":\s*"auditoria"/i);
  assert.match(sec, /Estado de auditoría/);
  assert.match(sec, /editor/i);
  assert.match(README, /`auditoria_paginas`/);
  assert.match(leer("lib/hardware-core.mjs"), /auditoria_paginas/);
});

test("c23 · comentario de tipo `revision`: solo los editores lo crean y lo resuelven", () => {
  const linea = README.split("\n").find((l) => l.includes("`revision`"));
  assert.ok(linea, "el README nombra el tipo `revision`");
  assert.match(linea, /editor/i);
  assert.match(linea, /resuelv|resolver/i);
  assert.match(leer("lib/comentarios-core.mjs"), /TIPOS_EDITOR = \["revision"\]/, "control");
});

// ---------- Lo que no debe romperse ----------

test("c24 · la migración local se aplica con `docs-site`, nunca con el nombre del binding", () => {
  const usos = README.match(/d1 migrations apply \S+/g) ?? [];
  assert.ok(usos.length >= 2);
  for (const u of usos) assert.equal(u, "d1 migrations apply docs-site", u);
  assert.match(README, /npx wrangler d1 migrations apply docs-site --local/);
  assert.doesNotMatch(README, /d1 (migrations apply|execute) DB\b/);
});

test("c24 · el binding DB de la tabla dice todo lo que guarda D1 hoy", () => {
  const fila = filasTabla(seccion("Cloudflare")).find((l) => l.startsWith("| `DB` |"));
  assert.ok(fila);
  for (const t of [/roles/i, /proyectos/i, /auditor[ií]a/i, /tokens/i, /comentarios/i]) assert.match(fila, t);
});

test("c24 · se conservan las secciones y las reglas que otros tests del README exigen", () => {
  for (const t of ["Cómo se actualiza", "Acceso", "Cloudflare: Worker", "Electrónica y Mecánica", "Biblioteca de integrados", "Rutas", "Mini tutoriales", "Proyectos restringidos", "Grafo", "CI y probar en local", "Despliegue en Cloudflare"]) {
    assert.match(README, new RegExp(`^## ${t}`, "m"), `sigue la sección «## ${t}»`);
  }
  assert.doesNotMatch(README, /respaldo/i, "m4-corte prohíbe la palabra «respaldo» en todo el README");
  assert.doesNotMatch(README, /vercel|\bblob\b|upstash|deploy hook/i);
  assert.doesNotMatch(README, /PRODUCTION_HOST/);
  assert.ok(!seccion("Proyectos restringidos").includes("cyuxSz"), "la sección de restringidos no nombra logins");
  assert.doesNotMatch(README, /[—–]/, "sin rayas largas");
});
