// Lote O2a (descarga para leer sin conexión): la lista de URLs con versión que genera el build. tools/lista-descarga.mjs
// recorre dist/ después de Pagefind y escribe dist/descarga.json con { version, urls, hardware }. La versión es un hash
// del contenido (una por despliegue). La lista es un archivo más de dist/: queda detrás del login como todo lo demás.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import { DEMO } from "./fixtures/acceso-demo.mjs";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(RAIZ, "tools", "lista-descarga.mjs");
const cargar = () => import("../tools/lista-descarga.mjs");

const HW = (p, d) => `<!doctype html><main><div class="doc doc-wiki" data-hw-proyecto="${p}" data-hw-disciplina="${d}" data-hw-etiqueta="x"></div></main>`;

// dist/ falso con lo que produce el build, lo que debe quedar fuera y un proyecto restringido ("restringido-demo").
const ARCHIVOS = {
  "index.html": "<h1>Portada</h1>",
  "404.html": "<h1>No encontrada · uuv</h1>",
  "acerca/index.html": "<h1>Acerca</h1>",
  "sin-conexion/index.html": "<h1>Sin conexión</h1>",
  "uuv/index.html": "<h1>UUV</h1>",
  "uuv/software/index.html": "<h1>Software</h1>",
  "uuv/electronica/index.html": HW("uuv", "electronica"),
  // Atributos en otro orden: también cuenta.
  "uuv/mecanica/index.html": '<div data-hw-disciplina="mecanica" class="doc" data-hw-proyecto="uuv"></div>',
  // Valor que no cumple DISCIPLINA: se ignora como hardware (la página sí entra).
  "uuv/rara/index.html": HW("uuv", "Rara Disciplina"),
  "uuv/arch/diagrama.html": "<svg/>",
  "carpeta con espacio/index.html": "<h1>Espacio</h1>",
  "restringido-demo/index.html": "<h1>Secreto</h1>",
  "restringido-demo/electronica/index.html": HW("restringido-demo", "electronica"),
  "Restringido-Demo/x.png": "png",
  "admin/index.html": "<h1>Admin</h1>",
  "admin/proyectos/index.html": "<h1>Admin</h1>",
  "auth/x.html": "x",
  "api/x.json": "{}",
  "_astro/Base.abc.css": "body{}",
  "_astro/page.def.js": "console.log(1)",
  "_astro/page.def.js.map": "{}",
  "_headers": "/*\n  X: y",
  "_redirects": "/a /b",
  "_routes.json": "{}",
  ".assetsignore": "x",
  ".oculta/x.txt": "x",
  "vendor/kicanvas/kicanvas.js": "kicanvas",
  "pagefind/pagefind.js": "pf",
  "pagefind/pagefind-entry.json": "{}",
  "pagefind/fragment/es_1.pf_fragment": "frag",
  "pagefind/index/es_1.pf_index": "idx",
  "excalidraw/fonts/Virgil.woff2": "font",
  "sw.js": "// sw",
  "manifest.webmanifest": "{}",
  "icono-192.png": "png",
  "icono-512.png": "png",
  "icono-maskable-512.png": "png",
  "favicon-32.png": "png",
  "logo-mark.png": "png",
  "descarga.json": '{"version":"0000000000000000","urls":[],"hardware":[]}',
};

function crearDist(extra = {}, quitar = []) {
  const dir = mkdtempSync(join(tmpdir(), "o2a-dist-"));
  for (const [rel, contenido] of Object.entries({ ...ARCHIVOS, ...extra })) {
    if (quitar.includes(rel)) continue;
    const ruta = join(dir, ...rel.split("/"));
    mkdirSync(dirname(ruta), { recursive: true });
    writeFileSync(ruta, contenido);
  }
  return dir;
}

const ESPERADAS = [
  "/",
  "/_astro/Base.abc.css",
  "/_astro/page.def.js",
  "/acerca/",
  "/carpeta%20con%20espacio/",
  "/favicon-32.png",
  "/logo-mark.png",
  "/pagefind/fragment/es_1.pf_fragment",
  "/pagefind/index/es_1.pf_index",
  "/pagefind/pagefind-entry.json",
  "/pagefind/pagefind.js",
  "/sin-conexion/",
  "/uuv/",
  "/uuv/electronica/",
  "/uuv/mecanica/",
  "/uuv/rara/",
  "/uuv/software/",
  "/vendor/kicanvas/kicanvas.js",
];

// ---------- criterio 1: contenido de la lista ----------

test("o2a · generarLista: URLs de páginas (carpeta con barra final), recursos, Pagefind y vendor, ordenadas y codificadas", async () => {
  const { generarLista } = await cargar();
  const dir = crearDist();
  try {
    const lista = generarLista(dir, { restringidos: DEMO });
    assert.deepEqual(Object.keys(lista).sort(), ["hardware", "urls", "version"]);
    assert.deepEqual(lista.urls, [...ESPERADAS].sort());
    assert.equal(new Set(lista.urls).size, lista.urls.length, "sin repetir");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("o2a · generarLista excluye 404, .html sueltos (arch), admin, auth, api, excalidraw, lo público de la PWA, ocultos, _* salvo _astro, .map y la propia lista", async () => {
  const { generarLista } = await cargar();
  const dir = crearDist();
  try {
    const { urls } = generarLista(dir, { restringidos: DEMO });
    for (const fuera of [
      "/404.html",
      "/uuv/arch/diagrama.html",
      "/admin/",
      "/admin/proyectos/",
      "/auth/x.html",
      "/api/x.json",
      "/excalidraw/fonts/Virgil.woff2",
      "/sw.js",
      "/manifest.webmanifest",
      "/icono-192.png",
      "/icono-512.png",
      "/icono-maskable-512.png",
      "/descarga.json",
      "/_headers",
      "/_redirects",
      "/_routes.json",
      "/.assetsignore",
      "/.oculta/x.txt",
      "/_astro/page.def.js.map",
    ]) {
      assert.ok(!urls.includes(fuera), fuera);
    }
    for (const u of urls) {
      assert.ok(u.startsWith("/") && !u.startsWith("//"), u);
      assert.ok(!/^\/(auth|api|admin)/i.test(u), u);
      assert.ok(!u.includes("\\"), `separadores de Windows normalizados: ${u}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("o2a · generarLista deja fuera los proyectos restringidos (sin distinguir mayúsculas), en urls y en hardware", async () => {
  const { generarLista } = await cargar();
  const dir = crearDist();
  try {
    const { urls, hardware } = generarLista(dir, { restringidos: DEMO });
    assert.ok(!urls.some((u) => /restringido-demo/i.test(u)), "la lista no revela rutas de un proyecto restringido");
    assert.ok(!hardware.some((h) => /restringido-demo/i.test(h.proyecto)));
    // Sin restringidos, el proyecto entra como cualquier otro.
    const abierta = generarLista(dir, { restringidos: {} });
    assert.ok(abierta.urls.includes("/restringido-demo/"));
    assert.ok(abierta.hardware.some((h) => h.proyecto === "restringido-demo" && h.disciplina === "electronica"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("o2a · generarLista: hardware sale de data-hw-proyecto y data-hw-disciplina válidos, sin repetir y ordenado", async () => {
  const { generarLista } = await cargar();
  const dir = crearDist({ "uuv/electronica/otra/index.html": HW("uuv", "electronica") });
  try {
    const { hardware } = generarLista(dir, { restringidos: DEMO });
    assert.deepEqual(hardware, [
      { proyecto: "uuv", disciplina: "electronica" },
      { proyecto: "uuv", disciplina: "mecanica" },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("o2a · generarLista: versión de 16 hex, determinista, cambia con el contenido y no depende de descarga.json ni de lo excluido", async () => {
  const { generarLista } = await cargar();
  const a = crearDist();
  const b = crearDist({}, ["descarga.json"]);
  const c = crearDist({ "uuv/software/index.html": "<h1>Software v2</h1>" });
  const d = crearDist({ "admin/index.html": "<h1>Admin v2</h1>", "404.html": "otra", "sw.js": "// v9" });
  const e = crearDist({ "_astro/nuevo.js": "x" });
  try {
    const va = generarLista(a, { restringidos: DEMO }).version;
    assert.match(va, /^[0-9a-f]{16}$/);
    assert.equal(generarLista(a, { restringidos: DEMO }).version, va, "dos veces la misma carpeta, la misma versión");
    assert.equal(generarLista(b, { restringidos: DEMO }).version, va, "sin descarga.json previa");
    assert.notEqual(generarLista(c, { restringidos: DEMO }).version, va, "cambió una página");
    assert.equal(generarLista(d, { restringidos: DEMO }).version, va, "solo cambió lo excluido");
    assert.notEqual(generarLista(e, { restringidos: DEMO }).version, va, "un archivo nuevo");
  } finally {
    for (const x of [a, b, c, d, e]) rmSync(x, { recursive: true, force: true });
  }
});

test("o2a · node tools/lista-descarga.mjs <dir> escribe <dir>/descarga.json con la misma lista que generarLista", async () => {
  assert.ok(existsSync(SCRIPT), "falta tools/lista-descarga.mjs");
  const { generarLista } = await cargar();
  const dir = crearDist({}, ["descarga.json"]);
  try {
    const r = spawnSync(process.execPath, [SCRIPT, dir], { cwd: RAIZ, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const escrita = JSON.parse(readFileSync(join(dir, "descarga.json"), "utf8"));
    // Sin `restringidos`, el valor por defecto es RESTRICTED de access.config.js.
    const { RESTRICTED } = await import("../access.config.js");
    assert.deepEqual(escrita, generarLista(dir, { restringidos: RESTRICTED }));
    assert.deepEqual(generarLista(dir), escrita, "por defecto usa RESTRICTED");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("o2a · el build genera la lista después de Pagefind y sin dependencias nuevas", () => {
  const pkg = JSON.parse(readFileSync(join(RAIZ, "package.json"), "utf8"));
  assert.match(pkg.scripts.build, /pagefind --site dist && node tools\/indice-codigos\.mjs && node tools\/lista-descarga\.mjs\s*$/);
  let base;
  try {
    base = JSON.parse(execFileSync("git", ["show", "465adc2:package.json"], { cwd: RAIZ, encoding: "utf8" }));
  } catch {
    return; // sin historial (copia sin .git): basta con el script
  }
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}).sort(), Object.keys(base.dependencies ?? {}).sort());
  assert.deepEqual(Object.keys(pkg.devDependencies ?? {}).sort(), Object.keys(base.devDependencies ?? {}).sort());
});

// ---------- criterio 2: la lista queda detrás del login (guarda: el Worker no cambia) ----------

const SECRET = "o".repeat(40);
const ORIGIN = "https://docs.ejemplo.dev";

function crearEnv() {
  const ASSETS = {
    async fetch(req) {
      return new Response('{"version":"0123456789abcdef","urls":["/uuv/"],"hardware":[]}', { status: 200, headers: { "content-type": "application/json" } });
    },
  };
  return { GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "csecret", SESSION_SECRET: SECRET, ALLOWED_ORG: "vanttec", ALLOWED_USERS: "", ASSETS };
}

function sesion(login) {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
  const mac = createHmac("sha256", SECRET).update(body).digest("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${mac}`)}`;
}

async function pedir(path, { cookie, method = "GET" } = {}) {
  const worker = (await import("../worker/index.mjs")).crearWorker({ restringidos: DEMO });
  const req = new Request(`${ORIGIN}${path}`, { method, headers: cookie ? { cookie } : {} });
  return worker.fetch(req, crearEnv(), { waitUntil() {}, passThroughOnException() {} });
}

test("o2a · /descarga.json detrás del login: sin sesión redirige al login; con sesión sale con private, no-store", async () => {
  for (const method of ["GET", "HEAD"]) {
    const sin = await pedir("/descarga.json", { method });
    assert.equal(sin.status, 302, method);
    assert.match(sin.headers.get("location") ?? "", /^\/auth\/login\?next=/);
    const con = await pedir("/descarga.json", { method, cookie: sesion("cyuxSz") });
    assert.equal(con.status, 200, method);
    assert.equal(con.headers.get("cache-control"), "private, no-store");
  }
  const worker = readFileSync(join(RAIZ, "worker", "index.mjs"), "utf8");
  assert.ok(!/descarga/.test(worker), "el Worker no tiene ninguna regla para la lista");
});
