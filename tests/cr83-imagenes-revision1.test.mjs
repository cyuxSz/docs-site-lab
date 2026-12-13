// PR 83 · lote de imágenes, revisión 1 (ux, ui y seguridad):
//   1. tema oscuro: las imágenes de .prose llevan fondo claro fijo (como figure.hw-diagrama) para que las transparentes se lean;
//   2. el prefijo img/ queda reservado (una página openwiki/img/x.md no ocupa /<id>/img/x/);
//   3. el hash del nombre público pasa a 16 hex;
//   4. una imagen rechazada con alt deja un marcador neutro `*[imagen: alt]*`, escapado;
//   5. una imagen aceptada sin texto alternativo avisa en el build.
// fetch.mjs corre sin red con un repo git temporal y DOCS_LOCAL_REPOS (como cr83-imagenes-sitio).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const leer = (rel) => readFileSync(join(RAIZ, rel), "utf8");
const PNG = (relleno) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, relleno)]);

const ALT_PELIGROSO = "Peligro <b>x</b> *negrita* _y_ `code` <script>alert(1)</script>";
const INDEX = [
  "# R",
  "",
  "![](imagenes/sin-alt.png)",
  "",
  "![   ](imagenes/espacios.png)",
  "",
  "![Con alt](imagenes/con-alt.png)",
  "",
  "Antes ![Fuera de la wiki](../secreto.png) después.",
  "",
  `![${ALT_PELIGROSO}](../otro-secreto.png)`,
  "",
  "Vacía: ![](../vacio.png) fin.",
  "",
].join("\n");

let T, SITIO, corrida = null;
const enlaces = [];
const git = (dir, ...args) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=Prueba", "-c", "user.email=prueba@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function construir() {
  if (corrida) return corrida;
  const repo = join(T, "repos", "r");
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "--quiet", "-b", "main", repo]);
  const archivos = {
    "openwiki/index.md": INDEX,
    "openwiki/imagenes/sin-alt.png": PNG(1),
    "openwiki/imagenes/espacios.png": PNG(2),
    "openwiki/imagenes/con-alt.png": PNG(3),
    "secreto.png": PNG(9),
  };
  for (const [rel, datos] of Object.entries(archivos)) {
    mkdirSync(join(repo, rel, ".."), { recursive: true });
    writeFileSync(join(repo, rel), datos);
  }
  git(repo, "add", "-A");
  git(repo, "commit", "--quiet", "-m", "inicio");
  const env = { ...process.env, DOCS_LOCAL_REPOS: `r=${repo}` };
  delete env.DOCS_GITHUB_TOKEN;
  delete env.DOCS_STRICT;
  delete env.DOCS_SOLO_PROYECTO;
  const r = spawnSync(process.execPath, [join(SITIO, "tools", "fetch.mjs")], { cwd: SITIO, env, encoding: "utf8" });
  const ruta = join(SITIO, ".content", "docs", "r", "index.md");
  const texto = existsSync(ruta) ? readFileSync(ruta, "utf8").replace(/^---\n[\s\S]*?\n---\n/, "") : "";
  corrida = { r, salida: `${r.stdout}\n${r.stderr}`, texto, html: marked.parse(texto) };
  return corrida;
}

before(() => {
  T = mkdtempSync(join(tmpdir(), "cr83-rev1-"));
  SITIO = join(T, "sitio");
  mkdirSync(SITIO, { recursive: true });
  cpSync(join(RAIZ, "tools"), join(SITIO, "tools"), { recursive: true });
  symlinkSync(join(RAIZ, "node_modules"), join(SITIO, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  enlaces.push(join(SITIO, "node_modules"));
  writeFileSync(join(SITIO, "package.json"), JSON.stringify({ type: "module", private: true }));
  writeFileSync(join(SITIO, "projects.json"), JSON.stringify([{ id: "r", name: "R", repo: "local/r", branch: "main" }]));
});

after(() => {
  for (const e of enlaces) try { unlinkSync(e); } catch {}
  rmSync(T, { recursive: true, force: true });
});

// ---------- 3. hash de 16 hex ----------

test("rev1 · 3: el nombre público lleva un hash de 16 hex de la ruta de origen (antes 8)", () => {
  const { r, texto } = construir();
  assert.equal(r.status, 0, r.stderr);
  const urls = [...texto.matchAll(/!\[[^\]]*\]\((\/r\/img\/[^)\s]+)\)/g)].map((m) => m[1]);
  assert.equal(urls.length, 3, `las tres aceptadas se publican:\n${texto}`);
  for (const u of urls) {
    const nombre = u.slice("/r/img/".length);
    assert.match(nombre, /-[0-9a-f]{16}\.png$/, nombre);
    assert.ok(nombre.length <= 100, nombre);
  }
  const enDisco = readdirSync(join(SITIO, ".content", "img", "r")).sort();
  assert.deepEqual(enDisco, urls.map((u) => u.slice("/r/img/".length)).sort());
});

// ---------- 4. marcador de imagen rechazada ----------

test("rev1 · 4: una imagen rechazada con alt deja el marcador atenuado *[imagen: alt]* en su sitio", () => {
  const { r, html } = construir();
  assert.equal(r.status, 0, r.stderr);
  assert.match(html, /Antes <em>\[imagen: Fuera de la wiki\]<\/em> después\./, html);
});

test("rev1 · 4: el alt del marcador va escapado: ni HTML del usuario ni markdown se interpretan", () => {
  const { r, html, texto } = construir();
  assert.equal(r.status, 0, r.stderr);
  const em = [...html.matchAll(/<em>([\s\S]*?)<\/em>/g)].map((m) => m[1]).find((s) => s.includes("Peligro"));
  assert.ok(em, `falta el marcador del alt con HTML:\n${html}`);
  assert.match(em, /^\[imagen: Peligro /, em);
  assert.doesNotMatch(em, /<(b|script|strong|em|code)\b/i, `el alt no genera elementos: ${em}`);
  for (const literal of ["negrita", "_y_", "code", "alert(1)"]) assert.ok(em.includes(literal), `${literal} queda como texto: ${em}`);
  assert.doesNotMatch(html, /<script\b/i, "ningún <script> llega al HTML");
  assert.doesNotMatch(html, /<b>x<\/b>/i, "ningún <b> del usuario llega al HTML");
  assert.doesNotMatch(texto, /otro-secreto/, "la ruta original no queda");
});

test("rev1 · 4: una imagen rechazada sin alt no deja marcador (nada que decir)", () => {
  const { r, html } = construir();
  assert.equal(r.status, 0, r.stderr);
  assert.match(html, /Vacía:\s+fin\./, html);
  assert.doesNotMatch(html, /\[imagen:\s*\]/);
});

// ---------- 5. aviso por alt vacío ----------

test("rev1 · 5: cada imagen aceptada sin texto alternativo (vacío o solo espacios) avisa con la página y la ruta", () => {
  const { r, salida, texto } = construir();
  assert.equal(r.status, 0, r.stderr);
  const lineas = salida.split(/\r?\n/).filter((l) => l.includes("sin texto alternativo"));
  assert.equal(lineas.length, 2, `dos avisos (sin-alt y espacios):\n${salida}`);
  for (const ruta of ["imagenes/sin-alt.png", "imagenes/espacios.png"]) {
    assert.ok(lineas.some((l) => l === `⚠ r: openwiki/index.md: imagen sin texto alternativo: ${ruta}`), `${ruta}:\n${lineas.join("\n")}`);
  }
  assert.ok(!lineas.some((l) => l.includes("con-alt")), "la que tiene alt no avisa");
  assert.ok(!lineas.some((l) => l.includes("vacio.png")), "la rechazada ya avisa por su motivo, no por el alt");
  assert.equal((texto.match(/!\[\s*\]\(\/r\/img\//g) ?? []).length, 2, "se publican igual");
});

// ---------- 2. prefijo img/ reservado ----------

test("rev1 · 2: el slug img y todo lo que cuelga de img/ quedan reservados (también con mayúsculas)", async () => {
  const { slugReservado } = await import("../src/lib/data.ts");
  for (const s of ["img", "img/x", "img/a/b", "IMG", "Img/x"]) assert.equal(slugReservado(s), true, s);
  for (const s of ["imgs", "imgs/x", "imagenes", "imagenes/img", "x/img", "x/img/y", "software/x"]) assert.equal(slugReservado(s), false, s);
});

// ---------- 1. tema oscuro ----------

test("rev1 · 1: en tema oscuro las imágenes de .prose llevan fondo blanco, padding y radio; las de figure.hw-diagrama no se duplican", () => {
  const css = leer("src/styles/global.css");
  const reglas = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1].trim(), dec: m[2] }));
  const oscura = reglas.find((r) => /:root:not\(\[data-theme="light"\]\)[^,{]*\.prose[^,{]*\bimg\b/.test(r.sel));
  assert.ok(oscura, "falta una regla `:root:not([data-theme=\"light\"]) .prose img…`");
  assert.match(oscura.dec, /background(-color)?:\s*(#fff\b|#ffffff\b|white\b)/i, oscura.dec);
  assert.match(oscura.dec, /padding:\s*[1-9]/, oscura.dec);
  assert.match(oscura.dec, /border-radius:/, oscura.dec);
  // El diagrama ya tiene su marco blanco: o la regla lo excluye o otra lo restablece.
  const excluye = /:not\([^)]*hw-diagrama/.test(oscura.sel);
  const restablece = reglas.some((r) => /figure\.hw-diagrama\s+img/.test(r.sel) && /padding:\s*0\b/.test(r.dec) && /:root:not\(\[data-theme="light"\]\)|\.prose/.test(r.sel));
  assert.ok(excluye || restablece, "figure.hw-diagrama img no debe recibir un segundo marco");
  const clara = reglas.find((r) => /\[data-theme="light"\][^,{]*\.prose[^,{]*\bimg\b/.test(r.sel) && !/:not\(\[data-theme/.test(r.sel) && /background/.test(r.dec));
  assert.ok(!clara, "en el tema claro no hace falta el fondo");
});
