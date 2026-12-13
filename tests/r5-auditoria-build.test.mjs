// Lote R5 · Estado de auditoría en software (build): tools/auditoria.mjs (fuente única de los tres estados, sin
// imports), tools/fetch.mjs (valida `estado` del frontmatter, lo pasa a .content/ y avisa si es inválido), el esquema
// de la colección y la ruta reservada /<id>/auditoria/.
// La parte de fetch corre sin red: copia tools/ a un directorio temporal y usa DOCS_LOCAL_REPOS (como m3-fetch-solo).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const leer = (rel) => readFileSync(join(RAIZ, rel), "utf8");
// Import dinámico: mientras el módulo no exista falla cada prueba por eso, no el archivo entero.
const A = await import("../tools/auditoria.mjs").catch(() => ({}));
const fn = (nombre) => (...args) => {
  assert.equal(typeof A[nombre], "function", `falta tools/auditoria.mjs → ${nombre}`);
  return A[nombre](...args);
};
const leerEstado = fn("leerEstado");
const esEstadoAuditoria = fn("esEstadoAuditoria");

// ---------- 1. tools/auditoria.mjs ----------

test("tools/auditoria.mjs: los tres estados en orden, con su etiqueta visible, y sin imports (sirve en build, Worker y navegador)", () => {
  assert.ok(existsSync(join(RAIZ, "tools/auditoria.mjs")), "falta tools/auditoria.mjs");
  assert.deepEqual([...(A.ESTADOS_AUDITORIA ?? [])], ["sin-auditar", "en-revision", "auditada"]);
  assert.deepEqual({ ...(A.ETIQUETAS_AUDITORIA ?? {}) }, { "sin-auditar": "Sin auditar", "en-revision": "En revisión", auditada: "Auditada" });
  assert.doesNotMatch(leer("tools/auditoria.mjs"), /^\s*import\s/m, "módulo puro: sin imports");
});

test("esEstadoAuditoria: solo los tres valores exactos", () => {
  for (const v of ["sin-auditar", "en-revision", "auditada"]) assert.equal(esEstadoAuditoria(v), true, v);
  for (const v of ["", "Auditada", "en-revisión", "en_revision", "auditado", " auditada", "__proto__", "constructor", null, undefined, 1, ["auditada"], {}]) {
    assert.equal(esEstadoAuditoria(v), false, JSON.stringify(v));
  }
});

test("leerEstado: válido → estado sin aviso; ausente o vacío → nada; inválido → se omite con un aviso", () => {
  for (const v of ["sin-auditar", "en-revision", "auditada"]) assert.deepEqual(leerEstado(v), { estado: v, aviso: null }, v);
  assert.deepEqual(leerEstado("  auditada  "), { estado: "auditada", aviso: null }, "se recortan los espacios");
  for (const v of [undefined, null, "", "   "]) assert.deepEqual(leerEstado(v), { estado: null, aviso: null }, JSON.stringify(v));
  for (const v of ["Auditada", "en-revisión", "lista", "auditada y más", 3, true]) {
    const r = leerEstado(v);
    assert.equal(r.estado, null, `${JSON.stringify(v)} no es un estado`);
    assert.equal(typeof r.aviso, "string", `${JSON.stringify(v)} deja un aviso`);
    for (const valido of ["sin-auditar", "en-revision", "auditada"]) assert.ok(r.aviso.includes(valido), `el aviso nombra ${valido}`);
  }
});

test("leerEstado: el aviso no arrastra caracteres de control ni un valor enorme (va al log del build)", () => {
  const r = leerEstado(`malo\u001b[31m\nfalso: aviso ${"x".repeat(500)}`);
  assert.equal(r.estado, null);
  assert.doesNotMatch(r.aviso, /[\u0000-\u001f\u007f-\u009f]/, "sin caracteres de control ni saltos de línea");
  assert.ok(r.aviso.length <= 240, `aviso acotado (${r.aviso.length})`);
});

// ---------- 2. tools/fetch.mjs (integración sin red) ----------

let T;
const SITIO = () => join(T, "sitio");
const OUT = () => join(SITIO(), ".content");
const git = (dir, ...args) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=Prueba", "-c", "user.email=prueba@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const PAGINAS = {
  "openwiki/index.md": "# A\n\nInicio de A. [Vieja](importado/vieja.md)\n",
  "openwiki/sin-estado.md": "---\ntitle: Sin estado\n---\n# Sin estado\n\nPágina de siempre.\n",
  "openwiki/importado/vieja.md": "---\ntitle: Vieja\nestado: sin-auditar\n---\n# Vieja\n\nDocumentación importada tal cual.\n",
  "openwiki/en-revision.md": '---\ntitle: En revisión\nestado: "en-revision"\n---\n# En revisión\n\nTexto.\n',
  "openwiki/lista.md": "---\ntitle: Lista\nestado: auditada\n---\n# Lista\n\nTexto.\n",
  "openwiki/rara.md": "---\ntitle: Rara\nestado: aprobada-por-mi\n---\n# Rara\n\nTexto.\n",
};

let corrida = null;
function construir() {
  if (corrida) return corrida;
  const repo = join(T, "repos", "a");
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "--quiet", "-b", "main", repo]);
  for (const [rel, texto] of Object.entries(PAGINAS)) {
    mkdirSync(join(repo, rel, ".."), { recursive: true });
    writeFileSync(join(repo, rel), texto);
  }
  git(repo, "add", "-A");
  git(repo, "commit", "--quiet", "-m", "inicio");
  const env = { ...process.env, DOCS_LOCAL_REPOS: `a=${repo}` };
  delete env.DOCS_GITHUB_TOKEN;
  delete env.DOCS_STRICT;
  delete env.DOCS_SOLO_PROYECTO;
  const r = spawnSync(process.execPath, [join(SITIO(), "tools", "fetch.mjs")], { cwd: SITIO(), env, encoding: "utf8" });
  const data = r.status === 0 ? JSON.parse(readFileSync(join(OUT(), "data", "a.json"), "utf8")) : null;
  corrida = { r, data, salida: `${r.stdout}\n${r.stderr}` };
  return corrida;
}
const paginaDe = (data, path) => data.pageList.find((p) => p.path === path);
const frontmatter = (rel) => readFileSync(join(OUT(), "docs", "a", rel), "utf8").match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? "";

before(() => {
  T = mkdtempSync(join(tmpdir(), "r5-fetch-"));
  mkdirSync(SITIO(), { recursive: true });
  cpSync(join(RAIZ, "tools"), join(SITIO(), "tools"), { recursive: true });
  // tools/neutralizar.mjs importa satteri: enlaza node_modules del repo (junction en Windows, no pide permisos).
  symlinkSync(join(RAIZ, "node_modules"), join(SITIO(), "node_modules"), process.platform === "win32" ? "junction" : "dir");
  writeFileSync(join(SITIO(), "package.json"), JSON.stringify({ type: "module", private: true }));
  writeFileSync(join(SITIO(), "projects.json"), JSON.stringify([{ id: "a", name: "A", repo: "local/a", branch: "main" }]));
});

after(() => {
  // Primero el enlace: nunca borrar recursivamente a través de él.
  try { unlinkSync(join(SITIO(), "node_modules")); } catch {}
  rmSync(T, { recursive: true, force: true });
});

test("fetch.mjs: el build termina bien aunque una página traiga un estado inválido", () => {
  const { r } = construir();
  assert.equal(r.status, 0, r.stderr);
});

test("fetch.mjs: un estado válido llega a pageList (data/<id>.json), con o sin comillas en el frontmatter", () => {
  const { r, data } = construir();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(paginaDe(data, "importado/vieja.md").estado, "sin-auditar");
  assert.equal(paginaDe(data, "en-revision.md").estado, "en-revision");
  assert.equal(paginaDe(data, "lista.md").estado, "auditada");
});

test("fetch.mjs: sin `estado` no se inventa ninguno (la wiki que ya existe no se etiqueta)", () => {
  const { r, data } = construir();
  assert.equal(r.status, 0, r.stderr);
  for (const path of ["sin-estado.md", "index.md"]) {
    assert.ok(!("estado" in paginaDe(data, path)) || paginaDe(data, path).estado == null, `${path} no lleva estado`);
    assert.doesNotMatch(frontmatter(path), /^estado:/m, `${path}: el frontmatter reescrito no lleva estado`);
  }
});

test("fetch.mjs: el frontmatter reescrito de .content/docs conserva el estado válido como cadena JSON", () => {
  const { r } = construir();
  assert.equal(r.status, 0, r.stderr);
  assert.match(frontmatter("importado/vieja.md"), /^estado: "sin-auditar"$/m);
  assert.match(frontmatter("en-revision.md"), /^estado: "en-revision"$/m);
  assert.match(frontmatter("lista.md"), /^estado: "auditada"$/m);
});

test("fetch.mjs: un estado inválido se omite de pageList y del frontmatter, y el build avisa con la página", () => {
  const { r, data, salida } = construir();
  assert.equal(r.status, 0, r.stderr);
  const rara = paginaDe(data, "rara.md");
  assert.ok(rara, "la página se publica igual");
  assert.ok(!("estado" in rara) || rara.estado == null, "sin estado en pageList");
  assert.doesNotMatch(frontmatter("rara.md"), /^estado:/m, "sin estado en el frontmatter reescrito");
  const linea = salida.split(/\r?\n/).find((l) => l.includes("rara.md") && /estado/i.test(l));
  assert.ok(linea, `falta el aviso del build para rara.md:\n${salida}`);
  assert.match(linea, /^⚠ a: /, "mismo formato que los demás avisos del proyecto");
  assert.doesNotMatch(salida, /sin-estado\.md[^\n]*estado|lista\.md[^\n]*estado/i, "las páginas válidas o sin estado no avisan");
});

test("fetch.mjs importa tools/auditoria.mjs (no repite la lista de estados)", () => {
  const src = leer("tools/fetch.mjs");
  assert.match(src, /from\s+["']\.\/auditoria\.mjs["']/);
  assert.doesNotMatch(src, /["']en-revision["']/, "la lista vive solo en tools/auditoria.mjs");
});

// ---------- 3. Colección, tipos y ruta reservada ----------

test("content.config.ts: el esquema de la colección admite `estado` opcional (si no, zod lo descarta y nunca hay insignia)", () => {
  const src = leer("src/content.config.ts");
  assert.match(src, /\bestado:\s*z\.[^\n]*\.optional\(\)/);
});

test("data.ts: PageInfo lleva `estado` opcional y «auditoria» es un slug reservado (openwiki/auditoria.md no pisa la página del portal)", async () => {
  const src = leer("src/lib/data.ts");
  assert.match(src, /\bestado\?:/, "PageInfo.estado");
  const { slugReservado } = await import("../src/lib/data.ts");
  assert.equal(slugReservado("auditoria"), true);
  assert.equal(slugReservado("auditoria", ["electronica"]), true);
  for (const s of ["auditoria/2026", "auditorias", "importado", "importado/auditoria"]) assert.equal(slugReservado(s), false, s);
});
