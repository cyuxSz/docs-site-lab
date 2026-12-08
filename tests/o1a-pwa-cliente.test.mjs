// Lote O1a (PWA, offline seguro): la parte de la página. src/lib/pwa.ts registra el service worker, borra las cachés
// del portal al cerrar sesión (respaldo de Clear-Site-Data para los navegadores que no lo aplican) y al detectar que
// cambió el usuario (la caché es por dispositivo, no por usuario). Base.astro lo conecta y /sin-conexion/ es la página
// que el service worker precarga y sirve sin red cuando no hay copia.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";

const raiz = new URL("../", import.meta.url);
const leer = (rel) => readFileSync(new URL(rel, raiz), "utf8");
const existe = (rel) => existsSync(new URL(rel, raiz));
const cargar = () => import("../src/lib/pwa.ts");

// Cache API falsa a nivel de ventana: solo keys y delete, que es lo que usa la página.
function cachesFalsas(nombres) {
  const vivas = new Set(nombres);
  const borradas = [];
  return {
    borradas,
    vivas,
    async keys() {
      return [...vivas];
    },
    async delete(n) {
      borradas.push(n);
      return vivas.delete(n);
    },
  };
}

function almacenFalso(inicial = {}) {
  const m = new Map(Object.entries(inicial));
  return {
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
  };
}

const TODAS = ["vtdocs-base-1", "vtdocs-paginas-1", "vtdocs-paginas-0", "otra-app", "pagefind"];

// ---------- constantes compartidas con public/sw.js ----------

test("o1a · pwa.ts usa los mismos prefijos de caché que public/sw.js", async () => {
  const pwa = await cargar();
  assert.equal(pwa.PREFIJO_CACHE, "vtdocs-");
  assert.equal(pwa.PREFIJO_PAGINAS, "vtdocs-paginas-");
  assert.equal(pwa.CLAVE_USUARIO, "vtdocs-usuario");
  assert.ok(existe("public/sw.js"), "falta public/sw.js");
  const ctx = { addEventListener() {}, location: new URL("https://docs.ejemplo.dev/sw.js"), caches: {}, URL, Request, Response, Headers };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(leer("public/sw.js"), ctx);
  assert.equal(vm.runInContext("PREFIJO", ctx), pwa.PREFIJO_CACHE);
  assert.ok(vm.runInContext("CACHE_PAGINAS", ctx).startsWith(pwa.PREFIJO_PAGINAS));
  assert.ok(!vm.runInContext("CACHE_BASE", ctx).startsWith(pwa.PREFIJO_PAGINAS), "la base no cae en la purga por cambio de usuario");
});

// ---------- registro ----------

test("o1a · registrarServiceWorker registra /sw.js con scope / y nunca lanza (sin soporte o en un documento aislado)", async () => {
  const { registrarServiceWorker } = await cargar();
  const llamadas = [];
  const nav = { serviceWorker: { register: (...a) => (llamadas.push(a), Promise.resolve({})) } };
  await registrarServiceWorker(nav);
  assert.deepEqual(llamadas, [["/sw.js", { scope: "/" }]]);
  await registrarServiceWorker({});
  const aislado = {};
  Object.defineProperty(aislado, "serviceWorker", {
    get() {
      throw new DOMException("sandbox", "SecurityError");
    },
  });
  await registrarServiceWorker(aislado);
  await registrarServiceWorker({ serviceWorker: { register: () => Promise.reject(new Error("http")) } });
});

// ---------- cambio de usuario ----------

test("o1a · debePurgar: solo con un login conocido y distinto del guardado (o sin guardado)", async () => {
  const { debePurgar } = await cargar();
  assert.equal(debePurgar("ana", "ana"), false);
  assert.equal(debePurgar("ana", "beto"), true);
  assert.equal(debePurgar(null, "beto"), true, "sin registro previo (p. ej. tras Clear-Site-Data) se purga por si acaso");
  assert.equal(debePurgar("ana", null), false, "sin sesión o sin red no se sabe quién es: no se toca nada");
  assert.equal(debePurgar("ana", ""), false);
  assert.equal(debePurgar("Ana", "ana"), false, "GitHub no distingue mayúsculas en el login");
});

test("o1a · comprobarUsuario: otro login borra las cachés de páginas (no la base ni las ajenas) y guarda el nuevo", async () => {
  const { comprobarUsuario, CLAVE_USUARIO } = await cargar();
  const caches = cachesFalsas(TODAS);
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana" });
  assert.equal(await comprobarUsuario("beto", { caches, almacen }), true);
  assert.deepEqual(caches.borradas.sort(), ["vtdocs-paginas-0", "vtdocs-paginas-1"]);
  assert.equal(almacen.getItem(CLAVE_USUARIO), "beto");

  const igual = cachesFalsas(TODAS);
  assert.equal(await comprobarUsuario("beto", { caches: igual, almacen }), false);
  assert.deepEqual(igual.borradas, []);

  const sinSesion = cachesFalsas(TODAS);
  assert.equal(await comprobarUsuario(null, { caches: sinSesion, almacen }), false);
  assert.deepEqual(sinSesion.borradas, []);
  assert.equal(almacen.getItem(CLAVE_USUARIO), "beto");
});

test("o1a · comprobarUsuario: si el borrado falla no se guarda el login nuevo (se reintenta en la siguiente página)", async () => {
  const { comprobarUsuario, CLAVE_USUARIO } = await cargar();
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana" });
  const rotas = {
    async keys() {
      return ["vtdocs-paginas-1"];
    },
    async delete() {
      throw new Error("cuota");
    },
  };
  await assert.doesNotReject(comprobarUsuario("beto", { caches: rotas, almacen }));
  assert.equal(almacen.getItem(CLAVE_USUARIO), "ana");
  // Sin Cache API (contexto no seguro) no hay nada que borrar: se guarda el login.
  assert.equal(await comprobarUsuario("beto", { caches: undefined, almacen }), true);
  assert.equal(almacen.getItem(CLAVE_USUARIO), "beto");
});

// ---------- cerrar sesión ----------

test("o1a · limpiarAlSalir borra todas las cachés del portal (base y páginas), no las ajenas, y olvida el login", async () => {
  const { limpiarAlSalir, CLAVE_USUARIO } = await cargar();
  const caches = cachesFalsas(TODAS);
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana", tema: "light" });
  await limpiarAlSalir({ caches, almacen });
  assert.deepEqual([...caches.vivas].sort(), ["otra-app", "pagefind"]);
  assert.equal(almacen.getItem(CLAVE_USUARIO), null);
});

test("o1a · limpiarAlSalir nunca bloquea la salida: resuelve con errores, sin Cache API o si tarda más del tope", async () => {
  const { limpiarAlSalir } = await cargar();
  const almacen = almacenFalso();
  await assert.doesNotReject(limpiarAlSalir({ caches: { keys: async () => { throw new Error("x"); } }, almacen }));
  await assert.doesNotReject(limpiarAlSalir({ caches: undefined, almacen }));
  const colgada = { keys: () => new Promise(() => {}), delete: async () => true };
  const t0 = Date.now();
  await limpiarAlSalir({ caches: colgada, almacen, maxMs: 30 });
  assert.ok(Date.now() - t0 < 1000, "respeta el tope");
});

// ---------- layout ----------

test("o1a · Base.astro: registra el service worker, comprueba el usuario con /auth/me y limpia al pulsar Salir", () => {
  const base = leer("src/layouts/Base.astro");
  assert.match(base, /from\s+["']\.\.\/lib\/pwa(\.ts)?["']/, "usa src/lib/pwa.ts");
  assert.match(base, /registrarServiceWorker\s*\(/);
  assert.match(base, /comprobarUsuario\s*\(/);
  assert.match(base, /limpiarAlSalir\s*\(/);
  // El enlace sigue funcionando sin JavaScript: href real a /auth/logout, y data-salir para el manejador.
  const salir = base.match(/<a\b[^>]*href="\/auth\/logout"[^>]*>/);
  assert.ok(salir, "enlace de salir");
  assert.match(salir[0], /\bdata-salir\b/);
});

// ---------- página «Sin conexión» ----------

test("o1a · /sin-conexion/: layout del portal, título, aviso y botón Reintentar; nada más", () => {
  assert.ok(existe("src/pages/sin-conexion.astro"), "falta src/pages/sin-conexion.astro");
  const src = leer("src/pages/sin-conexion.astro");
  assert.match(src, /import\s+Base\s+from\s+["']\.\.\/layouts\/Base\.astro["']/);
  assert.match(src, /<main\b[^>]*id="contenido"/);
  assert.match(src, /<h1>\s*Sin conexión\s*<\/h1>/);
  assert.match(src, /no está guardada en este dispositivo/);
  const boton = src.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
  assert.equal(boton.length, 1, "un solo botón");
  assert.match(boton[0], /type="button"/);
  assert.match(boton[0], /Reintentar/);
  assert.match(src, /location\.reload\s*\(/);
  assert.ok(!/<form\b/i.test(src), "sin formularios");
  assert.ok(!/fetch\s*\(/.test(src), "sin peticiones propias");
  assert.ok(!/data-pagefind-body/.test(src), "fuera del buscador");
  assert.ok(!/project=\{/.test(src), "sin proyecto: el HTML precargado es igual para cualquier usuario");
});
