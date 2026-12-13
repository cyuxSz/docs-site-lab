// PR 83 · hilo 9 de CodeRabbit: las imágenes de la wiki (p. ej. las que deja el importador de Notion como
// `![](imagenes/x.png)`) se copian al sitio en /<id>/img/<nombre> y el markdown apunta ahí. Antes, tools/fetch.mjs las
// reescribía a /blob/ de GitHub (una página HTML, no la imagen) y no se veían.
// fetch.mjs corre sin red: copia tools/ a un directorio temporal y usa DOCS_LOCAL_REPOS (como m3-fetch-solo y r5).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEMO } from "./fixtures/acceso-demo.mjs";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const leer = (rel) => readFileSync(join(RAIZ, rel), "utf8");

// ---------- datos de prueba ----------

const PNG = (relleno, n = 64) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(n, relleno)]);
const JPG = (relleno) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, relleno), Buffer.from([0xff, 0xd9])]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>\n');
const DIEZ_MB = 10 * 1024 * 1024;

const N = "openwiki/importado/notion";
// Aceptadas: ruta en el repo → bytes. Cada una con contenido distinto para comparar la copia.
const ACEPTADAS = {
  "openwiki/imagenes/foto.png": PNG(1),
  [`${N}/imagenes/diagrama.png`]: PNG(2),
  [`${N}/imagenes/mi foto.jpg`]: JPG(3),
  [`${N}/otra/foto.png`]: PNG(4),
  [`${N}/imagenes/Ñandú (1).png`]: PNG(5),
  [`${N}/imagenes/MAYUS.PNG`]: PNG(6),
  [`${N}/imagenes/v.svg`]: SVG,
};
// Rechazadas (o fuera de la wiki): nunca deben llegar a .content/img/.
const SECRETO = PNG(9);
const RECHAZADAS = {
  "secreto.png": SECRETO,
  [`${N}/imagenes/no-es.txt`]: Buffer.from("hola, no soy una imagen\n"),
  [`${N}/imagenes/falsa.png`]: Buffer.from("<html><script>alert(1)</script></html>\n"),
  [`${N}/imagenes/grande.png`]: PNG(7, DIEZ_MB + 1),
  [`${N}/.oculto/x.png`]: PNG(8),
};

const INDEX = "# A\n\n![Foto](imagenes/foto.png)\n\n[Notion](importado/notion/pagina.md)\n";
// [alt, destino] en el orden en que salen en la página.
const IMG_OK = [
  ["Diagrama", "imagenes/diagrama.png", `${N}/imagenes/diagrama.png`],
  ["Repetida", "../../imagenes/foto.png", "openwiki/imagenes/foto.png"],
  ["Con espacio", "imagenes/mi%20foto.jpg", `${N}/imagenes/mi foto.jpg`],
  ["Homonima", "otra/foto.png", `${N}/otra/foto.png`],
  ["Acentos", "imagenes/%C3%91and%C3%BA%20%281%29.png", `${N}/imagenes/Ñandú (1).png`],
  ["Mayusculas", "imagenes/MAYUS.PNG", `${N}/imagenes/MAYUS.PNG`],
  ["Vector", "imagenes/v.svg", `${N}/imagenes/v.svg`],
];
const IMG_MAL = [
  ["Fuera de la wiki", "../../../secreto.png"],
  ["Fuera del repo", "../../../../afuera.png"],
  ["Absoluta", "/etc/imagen.png"],
  ["Codificada", "imagenes/%2E%2E/%2E%2E/%2E%2E/%2E%2E/secreto.png"],
  ["Barra invertida", "..%5C..%5C..%5Csecreto.png"],
  ["Texto", "imagenes/no-es.txt"],
  ["Disfrazada", "imagenes/falsa.png"],
  ["Grande", "imagenes/grande.png"],
  ["Oculta", ".oculto/x.png"],
  ["Inexistente", "imagenes/no-existe.png"],
  ["Por junction", "junta/secreto.png"],
  ["Por symlink", "imagenes/enlace.png"],
];
const PAGINA = [
  "# Página de Notion",
  "",
  ...IMG_OK.map(([alt, destino]) => `![${alt}](${destino})\n`),
  "![Externa](https://example.com/x.png)\n",
  ...IMG_MAL.map(([alt, destino]) => `![${alt}](${destino})\n`),
  "[Inicio](../../index.md) y [código](../../../src/main.c)\n",
].join("\n");

// ---------- montaje ----------

let T;
let symlinkCreado = false;
const enlaces = [];
const git = (dir, ...args) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=Prueba", "-c", "user.email=prueba@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function escribir(dir, rel, datos) {
  mkdirSync(join(dir, rel, ".."), { recursive: true });
  writeFileSync(join(dir, rel), datos);
}

function crearRepo(id, archivos) {
  const dir = join(T, "repos", id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "--quiet", "-b", "main", dir]);
  for (const [rel, datos] of Object.entries(archivos)) escribir(dir, rel, datos);
  git(dir, "add", "-A");
  git(dir, "commit", "--quiet", "-m", "inicio");
  return dir;
}

function commit(dir, cambios, borrar = []) {
  for (const [rel, datos] of Object.entries(cambios)) escribir(dir, rel, datos);
  for (const rel of borrar) git(dir, "rm", "--quiet", rel);
  git(dir, "add", "-A");
  git(dir, "commit", "--quiet", "-m", "cambio");
}

function prepararSitio(nombre, proyectos) {
  const sitio = join(T, nombre);
  mkdirSync(sitio, { recursive: true });
  cpSync(join(RAIZ, "tools"), join(sitio, "tools"), { recursive: true });
  // tools/neutralizar.mjs importa satteri y postbuild copia fuentes de Excalidraw: enlaza node_modules del repo.
  symlinkSync(join(RAIZ, "node_modules"), join(sitio, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  enlaces.push(join(sitio, "node_modules"));
  writeFileSync(join(sitio, "package.json"), JSON.stringify({ type: "module", private: true }));
  writeFileSync(join(sitio, "projects.json"), JSON.stringify(proyectos));
  return sitio;
}

function correrFetch(sitio, locales, solo) {
  const env = { ...process.env, DOCS_LOCAL_REPOS: Object.entries(locales).map(([id, d]) => `${id}=${d}`).join(",") };
  delete env.DOCS_GITHUB_TOKEN;
  delete env.DOCS_STRICT;
  delete env.DOCS_SOLO_PROYECTO;
  if (solo) env.DOCS_SOLO_PROYECTO = solo;
  const r = spawnSync(process.execPath, [join(sitio, "tools", "fetch.mjs")], { cwd: sitio, env, encoding: "utf8" });
  return { r, salida: `${r.stdout}\n${r.stderr}` };
}

let SITIO;
let corrida = null;
function construir() {
  if (corrida) return corrida;
  const repo = crearRepo("a", {
    "openwiki/index.md": INDEX,
    [`${N}/pagina.md`]: PAGINA,
    "src/main.c": "int main(void) { return 0; }\n",
    ...ACEPTADAS,
    ...RECHAZADAS,
  });
  // Enlaces creados después del commit: la wiki los ve en el checkout local (DOCS_LOCAL_REPOS no clona).
  const junta = join(repo, ...N.split("/"), "junta");
  symlinkSync(repo, junta, process.platform === "win32" ? "junction" : "dir");
  enlaces.unshift(junta);
  const enlace = join(repo, ...N.split("/"), "imagenes", "enlace.png");
  try {
    symlinkSync(join(repo, "secreto.png"), enlace, "file");
    symlinkCreado = lstatSync(enlace).isSymbolicLink();
    enlaces.unshift(enlace);
  } catch {
    symlinkCreado = false; // Windows sin modo desarrollador: no se pueden crear symlinks de archivo.
  }
  const { r, salida } = correrFetch(SITIO, { a: repo });
  const out = join(SITIO, ".content");
  const data = r.status === 0 ? JSON.parse(readFileSync(join(out, "data", "a.json"), "utf8")) : null;
  const pagina = existsSync(join(out, "docs", "a", "importado", "notion", "pagina.md")) ? readFileSync(join(out, "docs", "a", "importado", "notion", "pagina.md"), "utf8") : "";
  const index = existsSync(join(out, "docs", "a", "index.md")) ? readFileSync(join(out, "docs", "a", "index.md"), "utf8") : "";
  corrida = { r, salida, data, pagina, index, repo, out };
  return corrida;
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// URL pública de la imagen con ese alt en el markdown generado, o null.
const urlDe = (texto, alt) => (new RegExp(`!\\[${escRe(alt)}\\]\\((/a/img/[^)\\s]+)\\)`).exec(texto) ?? [])[1] ?? null;
const imgDir = () => join(SITIO, ".content", "img", "a");
const archivosImg = () => (existsSync(imgDir()) ? readdirSync(imgDir()) : []);

before(() => {
  T = mkdtempSync(join(tmpdir(), "cr83-img-"));
  SITIO = prepararSitio("sitio", [{ id: "a", name: "A", repo: "local/a", branch: "main" }]);
});

after(() => {
  // Primero los enlaces: nunca borrar recursivamente a través de ellos.
  for (const e of enlaces) try { unlinkSync(e); } catch {}
  rmSync(T, { recursive: true, force: true });
});

// ---------- 1. Copia y reescritura ----------

test("fetch.mjs: el build termina bien aunque la wiki traiga imágenes rechazables", () => {
  const { r } = construir();
  assert.equal(r.status, 0, r.stderr);
});

test("las imágenes relativas de la wiki apuntan a /a/img/<nombre> y el archivo copiado es idéntico al del repo", () => {
  const { r, pagina, index } = construir();
  assert.equal(r.status, 0, r.stderr);
  const foto = urlDe(index, "Foto");
  assert.ok(foto, `index.md: falta ![Foto](/a/img/...):\n${index}`);
  assert.deepEqual(readFileSync(join(imgDir(), foto.slice("/a/img/".length))), ACEPTADAS["openwiki/imagenes/foto.png"]);
  for (const [alt, , origen] of IMG_OK) {
    const url = urlDe(pagina, alt);
    assert.ok(url, `${alt}: falta ![${alt}](/a/img/...) en la página:\n${pagina}`);
    const nombre = url.slice("/a/img/".length);
    assert.ok(existsSync(join(imgDir(), nombre)), `${alt}: falta .content/img/a/${nombre}`);
    assert.deepEqual(readFileSync(join(imgDir(), nombre)), ACEPTADAS[origen], `${alt}: bytes distintos a ${origen}`);
  }
});

test("nombres públicos: saneados, planos, extensión en minúsculas y sin colisiones entre rutas distintas", () => {
  const { r, pagina, index } = construir();
  assert.equal(r.status, 0, r.stderr);
  const urls = IMG_OK.map(([alt]) => urlDe(pagina, alt));
  for (const u of urls) {
    assert.ok(u, "todas las aceptadas tienen URL");
    const nombre = u.slice("/a/img/".length);
    assert.match(nombre, /^[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpe?g|gif|webp|svg)$/, `nombre saneado y extensión en minúsculas: ${nombre}`);
    assert.ok(nombre.length <= 100, `nombre acotado: ${nombre}`);
  }
  assert.equal(urlDe(pagina, "Repetida"), urlDe(index, "Foto"), "la misma imagen usada en dos páginas se copia una vez, con la misma URL");
  assert.notEqual(urlDe(pagina, "Homonima"), urlDe(index, "Foto"), "otra/foto.png e imagenes/foto.png no chocan");
  // 8 referencias (Foto de index.md + las 7 de la página) a 7 archivos de origen: Repetida comparte la URL de Foto.
  const distintas = new Set([urlDe(index, "Foto"), ...urls]);
  assert.equal(distintas.size, Object.keys(ACEPTADAS).length, "una URL por archivo de origen (Repetida comparte la de Foto)");
  const enDisco = archivosImg();
  assert.equal(enDisco.length, Object.keys(ACEPTADAS).length, `solo las imágenes aceptadas llegan a .content/img/a: ${enDisco.join(", ")}`);
  for (const n of enDisco) assert.ok(lstatSync(join(imgDir(), n)).isFile(), `${n}: carpeta plana, solo archivos`);
});

test("data/a.json lista las imágenes publicadas del proyecto (la usa la caché de DOCS_SOLO_PROYECTO)", () => {
  const { r, data } = construir();
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Array.isArray(data.imagenes), "data.imagenes es una lista");
  assert.deepEqual(data.imagenes.map((i) => i.file).sort(), archivosImg().map((n) => `/a/img/${n}`).sort());
});

// ---------- 2. Rechazos ----------

test("una imagen rechazada no se publica: queda su texto alternativo, sin enlace a /blob/ ni a la ruta original", () => {
  const { r, pagina } = construir();
  assert.equal(r.status, 0, r.stderr);
  for (const [alt, destino] of IMG_MAL) {
    assert.ok(pagina.includes(alt), `${alt}: se conserva el texto alternativo`);
    assert.ok(!pagina.includes(`![${alt}]`), `${alt}: ya no es una imagen`);
    assert.ok(!pagina.includes(destino), `${alt}: la ruta original no queda en la página`);
  }
  assert.doesNotMatch(pagina, /secreto/, "nada de la página apunta al archivo de fuera de la wiki");
});

test("ninguna imagen de la wiki sale como enlace a GitHub (/blob/ es una página HTML, no la imagen)", () => {
  const { r, out } = construir();
  assert.equal(r.status, 0, r.stderr);
  for (const rel of ["index.md", "importado/notion/pagina.md"]) {
    const texto = readFileSync(join(out, "docs", "a", rel), "utf8");
    assert.doesNotMatch(texto, /!\[[^\]]*\]\(https:\/\/github\.com\//, `${rel}: imagen con enlace a GitHub`);
  }
});

test("nada rechazado llega a .content/img/a (fuera de la wiki, extensión, contenido disfrazado, tamaño, ocultas, enlaces)", () => {
  const { r } = construir();
  assert.equal(r.status, 0, r.stderr);
  const prohibidos = Object.values(RECHAZADAS);
  for (const n of archivosImg()) {
    const bytes = readFileSync(join(imgDir(), n));
    assert.ok(bytes.length <= DIEZ_MB, `${n}: mayor que el tope de 10 MB`);
    for (const p of prohibidos) assert.ok(!bytes.equals(p), `${n}: es una copia de un archivo rechazado`);
  }
});

test("un symlink de archivo dentro de la wiki no se sigue", (t) => {
  if (!symlinkCreado) return t.skip("este sistema no permite crear symlinks de archivo");
  const { r, pagina } = construir();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(urlDe(pagina, "Por symlink"), null);
  for (const n of archivosImg()) assert.ok(!readFileSync(join(imgDir(), n)).equals(SECRETO), `${n}: copia del destino del symlink`);
});

test("cada imagen omitida deja un aviso del build con la página (y sin caracteres de control); las aceptadas no avisan", () => {
  const { r, salida } = construir();
  assert.equal(r.status, 0, r.stderr);
  const lineas = salida.split(/\r?\n/).filter((l) => /imagen/i.test(l));
  const dePagina = lineas.filter((l) => l.startsWith(`⚠ a: ${N}/pagina.md: `));
  assert.equal(dePagina.length, IMG_MAL.length, `un aviso por imagen omitida:\n${lineas.join("\n")}`);
  assert.ok(!lineas.some((l) => l.includes("openwiki/index.md")), "index.md no tiene imágenes omitidas");
  for (const l of dePagina) assert.doesNotMatch(l, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
});

// ---------- 3. Lo demás no cambia ----------

test("las imágenes externas (https) y los enlaces normales siguen como antes", () => {
  const { r, pagina } = construir();
  assert.equal(r.status, 0, r.stderr);
  assert.ok(pagina.includes("![Externa](https://example.com/x.png)"), "la imagen externa queda tal cual");
  assert.ok(pagina.includes("[Inicio](/a/software/)"), "enlace a otra página de la wiki → ruta del portal");
  assert.match(pagina, /\[código\]\(https:\/\/github\.com\/local\/a\/blob\/[0-9a-f]{40,64}\/src\/main\.c\)/, "enlace a código → /blob/ en el commit");
});

// ---------- 4. postbuild: dist/<id>/img/ ----------

test("postbuild.mjs copia .content/img/<id>/ a dist/<id>/img/ (mismo sitio que los diagramas)", () => {
  const { r } = construir();
  assert.equal(r.status, 0, r.stderr);
  const p = spawnSync(process.execPath, [join(SITIO, "tools", "postbuild.mjs")], { cwd: SITIO, encoding: "utf8" });
  assert.equal(p.status, 0, p.stderr);
  const nombres = archivosImg();
  assert.ok(nombres.length > 0);
  for (const n of nombres) {
    const dist = join(SITIO, "dist", "a", "img", n);
    assert.ok(existsSync(dist), `falta dist/a/img/${n}`);
    assert.deepEqual(readFileSync(dist), readFileSync(join(imgDir(), n)));
  }
});

// ---------- 5. Caché de DOCS_SOLO_PROYECTO ----------

test("DOCS_SOLO_PROYECTO: un proyecto conservado de la caché mantiene sus imágenes; si le falta una, se reconstruye", () => {
  const sitio = prepararSitio("sitio-cache", [
    { id: "c", name: "C", repo: "local/c", branch: "main" },
    { id: "d", name: "D", repo: "local/d", branch: "main" },
  ]);
  const c = crearRepo("c", { "openwiki/index.md": "# C\n\n![X](x.png)\n", "openwiki/x.png": PNG(11) });
  const d = crearRepo("d", { "openwiki/index.md": "# D\n" });
  const dir = join(sitio, ".content", "img", "c");
  let { r } = correrFetch(sitio, { c, d });
  assert.equal(r.status, 0, r.stderr);
  const nombres = existsSync(dir) ? readdirSync(dir) : [];
  assert.equal(nombres.length, 1, "c publica su imagen");

  ({ r } = correrFetch(sitio, { c, d }, "d"));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /↺ c: desde caché/, "c íntegro sale de la caché");
  assert.deepEqual(readdirSync(dir), nombres, "la caché conserva la imagen de c y el nombre es estable");

  rmSync(join(dir, nombres[0]));
  ({ r } = correrFetch(sitio, { c, d }, "d"));
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /↺ c: desde caché/, "a c le faltaba una imagen: no es conservable");
  assert.deepEqual(existsSync(dir) ? readdirSync(dir) : [], nombres, "c reconstruido recupera su imagen con el mismo nombre");
});

test("DOCS_SOLO_PROYECTO: al rehacer un proyecto se borran sus imágenes viejas", () => {
  const sitio = prepararSitio("sitio-viejas", [{ id: "e", name: "E", repo: "local/e", branch: "main" }]);
  const e = crearRepo("e", { "openwiki/index.md": "# E\n\n![V](vieja.png)\n", "openwiki/vieja.png": PNG(12) });
  let { r } = correrFetch(sitio, { e });
  assert.equal(r.status, 0, r.stderr);
  const dir = join(sitio, ".content", "img", "e");
  const antes = existsSync(dir) ? readdirSync(dir) : [];
  assert.equal(antes.length, 1);
  commit(e, { "openwiki/index.md": "# E\n\n![N](nueva.png)\n", "openwiki/nueva.png": PNG(13) }, ["openwiki/vieja.png"]);
  ({ r } = correrFetch(sitio, { e }, "e"));
  assert.equal(r.status, 0, r.stderr);
  const despues = readdirSync(dir);
  assert.equal(despues.length, 1, `solo la imagen nueva: ${despues.join(", ")}`);
  assert.notDeepEqual(despues, antes);
  assert.deepEqual(readFileSync(join(dir, despues[0])), PNG(13));
});

// ---------- 6. Worker y portal ----------

const SECRET = "w".repeat(40);
const SANDBOX = "sandbox allow-scripts allow-downloads allow-popups; frame-ancestors 'none'; object-src 'none'; base-uri 'self'";
const CSP_GLOBAL = "frame-ancestors 'none'; object-src 'none'; base-uri 'self'";
function sesion(login) {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
  const mac = createHmac("sha256", SECRET).update(body).digest("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${mac}`)}`;
}
async function pedirWorker(path, login) {
  const { crearWorker } = await import("../worker/index.mjs");
  const ASSETS = { fetch: async () => new Response("<svg xmlns='http://www.w3.org/2000/svg'/>", { status: 200, headers: { "content-type": "image/svg+xml" } }) };
  const env = { GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "csecret", SESSION_SECRET: SECRET, ALLOWED_ORG: "vanttec", ALLOWED_USERS: "", ASSETS };
  const req = new Request(`https://docs.ejemplo.workers.dev${path}`, { headers: { cookie: sesion(login) } });
  return crearWorker({ restringidos: DEMO }).fetch(req, env, { waitUntil() {}, passThroughOnException() {} });
}

test("worker: /:project/img/* lleva la CSP sandbox (un SVG abierto directo no ejecuta nada en el origen del portal)", async () => {
  for (const path of ["/uuv/img/x.svg", "/uuv/IMG/x.svg", "/uuv/%69mg/x.svg", "/uuv//img/x.png"]) {
    const res = await pedirWorker(path, "ana");
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get("content-security-policy"), SANDBOX, path);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff", path);
  }
  for (const path of ["/uuv/", "/uuv/imagenes/x/", "/img/x.svg"]) {
    const res = await pedirWorker(path, "ana");
    assert.equal(res.headers.get("content-security-policy"), CSP_GLOBAL, path);
  }
});

test("worker: las imágenes de un proyecto restringido quedan detrás del login como el resto del proyecto", async () => {
  const res = await pedirWorker("/restringido-demo/img/x.png", "otro");
  assert.equal(res.status, 403);
});

test("data.ts: «img» es un slug reservado (openwiki/img.md no ocupa la carpeta de imágenes del proyecto)", async () => {
  const { slugReservado } = await import("../src/lib/data.ts");
  assert.equal(slugReservado("img"), true);
  // Revisión 1 (seguridad): "img/x" pasó a reservado, porque /<id>/img/x/ hereda la CSP sandbox y comparte carpeta con las
  // imágenes. Lo cubre cr83-imagenes-revision1.test.mjs.
  for (const s of ["imagenes", "imgs"]) assert.equal(slugReservado(s), false, s);
});

test("global.css: las imágenes de las páginas de software no desbordan en móvil", () => {
  const css = leer("src/styles/global.css");
  const regla = /(^|[},\s])\.prose img\s*(,[^{]*)?\{[^}]*max-width:\s*100%[^}]*\}/m;
  assert.match(css, regla, "falta `.prose img { max-width: 100%; height: auto; }`");
});
