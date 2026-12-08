// Lote O1a (PWA, offline seguro): el service worker public/sw.js. Es un script clásico (sin import/export ni
// importScripts) con funciones puras de decisión y los manejadores install/activate/fetch. Aquí se carga en un
// contexto de node:vm con un `self`, `caches` y `fetch` falsos: las funciones puras se leen del contexto y los
// manejadores se prueban con eventos falsos. Las peticiones son objetos { url, method, mode, headers } porque en Node
// un Request no puede tener mode "navigate"; un Request real del navegador cumple la misma forma.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";

const RUTA_SW = new URL("../public/sw.js", import.meta.url);
const ORIGEN = "https://docs.ejemplo.dev";

// ---------- arnés ----------

// Cache API falsa: guarda por URL (sin Vary). Registra cada put para comprobar qué se guardó y dónde.
function crearCaches(pedirRed) {
  const almacen = new Map();
  const puts = [];
  const urlDe = (r) => (typeof r === "string" ? new URL(r, ORIGEN).href : r.url);
  const abrir = (nombre) => {
    if (!almacen.has(nombre)) almacen.set(nombre, new Map());
    const mapa = almacen.get(nombre);
    const cache = {
      async put(req, res) {
        puts.push({ nombre, url: urlDe(req), status: res.status });
        mapa.set(urlDe(req), res);
      },
      async match(req) {
        const r = mapa.get(urlDe(req));
        return r ? r.clone() : undefined;
      },
      async add(req) {
        const res = await pedirRed(req);
        if (!res || res.status < 200 || res.status > 299) throw new TypeError("add: respuesta no válida");
        await cache.put(req, res);
      },
      async addAll(reqs) {
        for (const r of reqs) await cache.add(r);
      },
      async delete(req) {
        return mapa.delete(urlDe(req));
      },
      async keys() {
        return [...mapa.keys()].map((url) => ({ url }));
      },
    };
    return cache;
  };
  const api = {
    async open(nombre) {
      return abrir(nombre);
    },
    async has(nombre) {
      return almacen.has(nombre);
    },
    async keys() {
      return [...almacen.keys()];
    },
    async delete(nombre) {
      return almacen.delete(nombre);
    },
    async match(req) {
      for (const mapa of almacen.values()) {
        const r = mapa.get(urlDe(req));
        if (r) return r.clone();
      }
      return undefined;
    },
  };
  return { api, almacen, puts, abrir };
}

// Carga public/sw.js en un contexto nuevo. `red(peticion)` decide qué devuelve fetch (o lanza para simular sin red).
function cargarSW({ red = async () => new Response("ok") } = {}) {
  assert.ok(existsSync(RUTA_SW), "falta public/sw.js");
  const codigo = readFileSync(RUTA_SW, "utf8");
  const manejadores = {};
  const llamadasRed = [];
  const opcionesRed = [];
  // fetch acepta una cadena (relativa al origen), un Request o una petición falsa; `red` siempre recibe algo con .url.
  // `opcionesRed` guarda, por llamada, la URL y las opciones efectivas (del init o del Request).
  const pedirRed = async (entrada, init) => {
    llamadasRed.push(entrada);
    const deReq = (k) => (init && init[k] !== undefined ? init[k] : entrada instanceof Request ? entrada[k] : undefined);
    const url = typeof entrada === "string" ? new URL(entrada, ORIGEN).href : entrada.url;
    opcionesRed.push({ url, credentials: deReq("credentials"), redirect: deReq("redirect"), cache: deReq("cache") });
    return red(typeof entrada === "string" ? peticion(entrada) : entrada);
  };
  const caches = crearCaches(pedirRed);
  const ctx = {
    console,
    URL,
    Request: RequestSW,
    Response,
    Headers,
    setTimeout,
    clearTimeout,
    location: new URL(`${ORIGEN}/sw.js`),
    caches: caches.api,
    fetch: pedirRed,
    addEventListener(tipo, fn) {
      manejadores[tipo] = fn;
    },
    skipWaiting() {
      throw new Error("skipWaiting no se debe llamar");
    },
    clients: { async claim() {}, async matchAll() { return []; } },
    registration: { scope: `${ORIGEN}/` },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(codigo, ctx, { filename: "sw.js" });
  const leer = (nombre) => vm.runInContext(nombre, ctx);
  return { ctx, leer, manejadores, caches, llamadasRed, opcionesRed };
}

// Como en el navegador, un Request con URL relativa se resuelve contra el origen del service worker.
class RequestSW extends Request {
  constructor(entrada, init) {
    super(typeof entrada === "string" ? new URL(entrada, ORIGEN).href : entrada, init);
  }
}

function peticion(url, { method = "GET", mode = "cors", headers = {} } = {}) {
  return { url: new URL(url, ORIGEN).href, method, mode, headers: new Headers(headers), destination: mode === "navigate" ? "document" : "" };
}
const nav = (url, extra = {}) => peticion(url, { mode: "navigate", ...extra });

// Respuesta de red con forma de Response (status, ok, type, redirected). type "basic" es la de mismo origen; status 0 es
// una opaca o una redirección manual (opaqueredirect), como las devuelve fetch en un service worker.
function respuesta(status, { type = "basic", redirected = false, cuerpo = "x", headers = {} } = {}) {
  const sinCuerpo = status === 0 || (status >= 300 && status < 400) || status === 204;
  const marcar = (r) => {
    Object.defineProperty(r, "type", { value: type });
    Object.defineProperty(r, "redirected", { value: redirected });
    if (status === 0) {
      Object.defineProperty(r, "status", { value: 0 });
      Object.defineProperty(r, "ok", { value: false });
    }
    // Un clon conserva type, redirected y status, como en el navegador.
    const clonar = r.clone.bind(r);
    Object.defineProperty(r, "clone", { value: () => marcar(clonar()) });
    return r;
  };
  return marcar(new Response(sinCuerpo ? null : cuerpo, { status: status === 0 ? 200 : status, headers }));
}

// Dispara un evento fetch. Devuelve { respondio, respuesta } tras esperar respondWith y los waitUntil.
async function disparar(sw, req) {
  let prometida = null;
  const pendientes = [];
  const evento = {
    request: req,
    clientId: "",
    respondWith(p) {
      prometida = Promise.resolve(p);
    },
    waitUntil(p) {
      pendientes.push(Promise.resolve(p).catch(() => {}));
    },
  };
  sw.manejadores.fetch(evento);
  const res = prometida ? await prometida : null;
  await Promise.all(pendientes);
  // Un segundo turno por si la actualización en segundo plano encadena promesas.
  await new Promise((r) => setTimeout(r, 0));
  await Promise.all(pendientes);
  return { respondio: prometida !== null, respuesta: res };
}

async function ciclo(sw, tipo) {
  const pendientes = [];
  sw.manejadores[tipo]({ waitUntil: (p) => pendientes.push(Promise.resolve(p)) });
  await Promise.all(pendientes);
}


// O2b: sin red solo se sirven copias con la marca de la última comprobación de sesión vigente (caché vtdocs-sesion,
// clave /__vtdocs/sesion). Los tests que leen copias la siembran con la hora actual; no cambia lo que afirman.
async function sembrarMarca(sw) {
  const s = await sw.caches.api.open("vtdocs-sesion");
  await s.put("/__vtdocs/sesion", new Response(JSON.stringify({ ms: Date.now() }), { headers: { "content-type": "application/json" } }));
  sw.caches.puts.length = 0;
}

// ---------- criterio 1: script clásico y autocontenido ----------

test("o1a · public/sw.js es un script clásico, sin import/export, importScripts, skipWaiting ni recarga forzada", () => {
  assert.ok(existsSync(RUTA_SW), "falta public/sw.js");
  const src = readFileSync(RUTA_SW, "utf8");
  assert.ok(!/^\s*(import|export)\s/m.test(src), "sin sintaxis de módulo: se registra como script clásico");
  assert.ok(!/importScripts\s*\(/.test(src), "autocontenido: nada de importScripts");
  assert.ok(!/skipWaiting\s*\(/.test(src), "una versión nueva espera a la siguiente navegación");
  assert.ok(!/\.navigate\s*\(|location\.reload\s*\(/.test(src), "el service worker no recarga ni navega pestañas");
  assert.ok(!/navigationPreload/.test(src), "sin navigation preload");
  const sw = cargarSW();
  for (const tipo of ["install", "activate", "fetch"]) assert.equal(typeof sw.manejadores[tipo], "function", tipo);
});

test("o1a · cachés versionadas con el prefijo del portal: base (precarga) y páginas (lo visitado)", () => {
  const { leer } = cargarSW();
  const prefijo = leer("PREFIJO");
  const version = leer("VERSION");
  assert.equal(prefijo, "vtdocs-");
  assert.equal(typeof version, "string");
  assert.ok(version.length > 0);
  assert.equal(leer("CACHE_BASE"), `vtdocs-base-${version}`);
  assert.equal(leer("CACHE_PAGINAS"), `vtdocs-paginas-${version}`);
  assert.equal(leer("RUTA_SIN_CONEXION"), "/sin-conexion/");
});

// ---------- criterio 2: rutas privadas ----------

test("o1a · esRutaPrivada: /auth, /api y /admin* (también codificadas, con mayúsculas o con \\); el resto no", () => {
  const { leer } = cargarSW();
  const esRutaPrivada = leer("esRutaPrivada");
  const privadas = [
    "/auth/login",
    "/auth/me",
    "/auth/logout",
    "/auth",
    "/api/comentarios",
    "/api",
    "/api/admin/roles",
    "/admin/",
    "/admin",
    "/administrar/",
    "/ADMIN/",
    "/Api/hardware",
    "/%61dmin/",
    "/%61pi/x",
    "//api/x",
    "/./auth/me",
    "/uuv/../api/x",
    "/%E0%A4%A", // no se puede decodificar: falla cerrado
  ];
  for (const p of privadas) assert.equal(esRutaPrivada(p), true, p);
  for (const p of ["/", "/uuv/", "/uuv/software/", "/_astro/Base.css", "/vendor/three/x.js", "/sin-conexion/", "/apis/", "/uuv/api/", "/authors/", "/pagefind/pagefind.js"]) {
    assert.equal(esRutaPrivada(p), false, p);
  }
});

// ---------- criterio 3: tabla petición → estrategia ----------

test("o1a · estrategiaPara: tabla de peticiones → red | navegacion | estatico | red-primero", () => {
  const { leer } = cargarSW();
  const estrategiaPara = leer("estrategiaPara");
  const casos = [
    [nav("/uuv/software/"), "navegacion"],
    [nav("/"), "navegacion"],
    [nav("/sin-conexion/"), "navegacion"],
    [peticion("/_astro/Base.BxvduvXr.css"), "estatico"],
    [peticion("/_astro/page.js"), "estatico"],
    [peticion("/vendor/kicanvas/kicanvas.js"), "estatico"],
    [peticion("/vendor/three/sub/x.js"), "estatico"],
    [peticion("/uuv/img/foto.png"), "red-primero"],
    [peticion("/pagefind/pagefind.js"), "red-primero"],
    [peticion("/api/comentarios?p=1"), "red"],
    [nav("/api/archivos?id=1"), "red"],
    [peticion("/auth/me"), "red"],
    [nav("/auth/login?next=/"), "red"],
    [nav("/auth/logout"), "red"],
    [nav("/admin/"), "red"],
    [peticion("/api/admin/roles"), "red"],
    [nav("/%61dmin/"), "red"],
    [peticion("https://otro.ejemplo/_astro/x.css"), "red"],
    [nav("https://github.com/login/oauth/authorize"), "red"],
    [peticion("/_astro/x.css", { method: "POST" }), "red"],
    [nav("/uuv/", { method: "POST" }), "red"],
    [peticion("/_astro/x.css", { method: "HEAD" }), "red"],
    [peticion("/uuv/", { method: "PUT" }), "red"],
    [nav("/uuv/", { headers: { Authorization: "Bearer vts_x" } }), "red"],
    [peticion("/_astro/x.css", { headers: { authorization: "Basic eA==" } }), "red"],
  ];
  for (const [req, esperada] of casos) assert.equal(estrategiaPara(req, ORIGEN), esperada, `${req.method} ${req.mode} ${req.url}`);
});

// ---------- criterio 4: tabla respuesta → se guarda o no ----------

test("o1a · sePuedeGuardar: solo 200 básicas, no redirigidas, de una petición que no vaya a la red tal cual", () => {
  const { leer } = cargarSW();
  const sePuedeGuardar = leer("sePuedeGuardar");
  const pagina = nav("/uuv/software/");
  const estatico = peticion("/_astro/x.css");
  assert.equal(sePuedeGuardar(pagina, respuesta(200), ORIGEN), true, "200");
  assert.equal(sePuedeGuardar(estatico, respuesta(200), ORIGEN), true, "200 estático");
  assert.equal(sePuedeGuardar(pagina, respuesta(302, { type: "basic" }), ORIGEN), false, "302");
  assert.equal(sePuedeGuardar(pagina, respuesta(0, { type: "opaqueredirect" }), ORIGEN), false, "redirección manual (opaqueredirect)");
  assert.equal(sePuedeGuardar(pagina, respuesta(403), ORIGEN), false, "403 de proyecto privado");
  assert.equal(sePuedeGuardar(pagina, respuesta(404), ORIGEN), false, "404");
  assert.equal(sePuedeGuardar(pagina, respuesta(500), ORIGEN), false, "500");
  assert.equal(sePuedeGuardar(pagina, respuesta(503), ORIGEN), false, "503");
  assert.equal(sePuedeGuardar(estatico, respuesta(206), ORIGEN), false, "206 parcial");
  assert.equal(sePuedeGuardar(estatico, respuesta(0, { type: "opaque" }), ORIGEN), false, "opaca");
  assert.equal(sePuedeGuardar(estatico, respuesta(200, { type: "cors" }), ORIGEN), false, "cors (otro origen)");
  assert.equal(sePuedeGuardar(pagina, respuesta(200, { redirected: true }), ORIGEN), false, "200 tras una redirección");
  assert.equal(sePuedeGuardar(pagina, null, ORIGEN), false, "sin respuesta");
  // La petición manda aunque la respuesta sea un 200 impecable.
  assert.equal(sePuedeGuardar(peticion("/api/comentarios"), respuesta(200), ORIGEN), false, "/api");
  assert.equal(sePuedeGuardar(nav("/auth/me"), respuesta(200), ORIGEN), false, "/auth");
  assert.equal(sePuedeGuardar(nav("/admin/"), respuesta(200), ORIGEN), false, "/admin");
  assert.equal(sePuedeGuardar(peticion("/api/admin/roles"), respuesta(200), ORIGEN), false, "/api/admin");
  assert.equal(sePuedeGuardar(peticion("/_astro/x.css", { method: "POST" }), respuesta(200), ORIGEN), false, "POST");
  assert.equal(sePuedeGuardar(nav("/uuv/", { headers: { Authorization: "Bearer vts_x" } }), respuesta(200), ORIGEN), false, "con Authorization");
  assert.equal(sePuedeGuardar(peticion("https://otro.ejemplo/x.css"), respuesta(200), ORIGEN), false, "otro origen");
});

// ---------- criterio 5: navegación ----------

test("o1a · decidirNavegacion: con respuesta de red manda la red (también 302, 403 o 500); sin red, la copia; sin copia, «Sin conexión»", () => {
  const { leer } = cargarSW();
  const decidir = leer("decidirNavegacion");
  const copia = respuesta(200);
  assert.equal(decidir(respuesta(200), copia), "red");
  assert.equal(decidir(respuesta(0, { type: "opaqueredirect" }), copia), "red", "sesión vencida: se sigue la redirección al login");
  assert.equal(decidir(respuesta(302), copia), "red");
  assert.equal(decidir(respuesta(403), copia), "red");
  assert.equal(decidir(respuesta(500), copia), "red");
  assert.equal(decidir(null, copia), "copia");
  assert.equal(decidir(null, undefined), "sin-conexion");
  assert.equal(decidir(null, null), "sin-conexion");
});

test("o1a · fetch de una navegación en línea: responde la red y guarda el 200 en la caché de páginas", async () => {
  const sw = cargarSW({ red: async () => respuesta(200, { cuerpo: "<h1>uuv</h1>" }) });
  const { respondio, respuesta: res } = await disparar(sw, nav("/uuv/software/"));
  assert.ok(respondio);
  assert.equal(await res.text(), "<h1>uuv</h1>");
  const paginas = sw.leer("CACHE_PAGINAS");
  assert.deepEqual(sw.caches.puts.map((p) => [p.nombre, new URL(p.url).pathname]), [[paginas, "/uuv/software/"]]);
});

test("o1a · fetch de una navegación sin red: copia guardada; sin copia, la página «Sin conexión» precargada", async () => {
  const sw = cargarSW({
    red: async () => {
      throw new TypeError("Failed to fetch");
    },
  });
  await sembrarMarca(sw);
  const paginas = await sw.caches.api.open(sw.leer("CACHE_PAGINAS"));
  await paginas.put(nav("/uuv/software/"), new Response("<h1>copia</h1>", { status: 200 }));
  const base = await sw.caches.api.open(sw.leer("CACHE_BASE"));
  await base.put(nav("/sin-conexion/"), new Response("<h1>Sin conexión</h1>", { status: 200 }));

  const visitada = await disparar(sw, nav("/uuv/software/"));
  assert.equal(await visitada.respuesta.text(), "<h1>copia</h1>");
  const nueva = await disparar(sw, nav("/uuv/grafo/"));
  assert.equal(await nueva.respuesta.text(), "<h1>Sin conexión</h1>");
});

test("o1a · sin red y sin la página precargada responde un HTML mínimo de «Sin conexión» (503, sin datos)", async () => {
  const sw = cargarSW({
    red: async () => {
      throw new TypeError("Failed to fetch");
    },
  });
  const { respuesta: res } = await disparar(sw, nav("/uuv/grafo/"));
  assert.equal(res.status, 503);
  assert.match(res.headers.get("content-type") ?? "", /text\/html/);
  assert.match(res.headers.get("cache-control") ?? "", /no-store/);
  const html = await res.text();
  assert.match(html, /Sin conexión/);
  assert.ok(!/<script/i.test(html), "estático: sin scripts");
});

test("o1a · en línea con la sesión vencida no se sirve la copia: pasa la redirección y no se guarda", async () => {
  const sw = cargarSW({ red: async () => respuesta(0, { type: "opaqueredirect" }) });
  const paginas = await sw.caches.api.open(sw.leer("CACHE_PAGINAS"));
  await paginas.put(nav("/uuv/software/"), new Response("<h1>copia</h1>", { status: 200 }));
  sw.caches.puts.length = 0;
  const { respuesta: res } = await disparar(sw, nav("/uuv/software/"));
  assert.equal(res.type, "opaqueredirect");
  assert.equal(sw.caches.puts.length, 0);
});

test("o1a · un 403 (proyecto privado), 404 o 500 en línea se devuelven tal cual y no se guardan", async () => {
  for (const status of [403, 404, 500]) {
    const sw = cargarSW({ red: async () => respuesta(status, { cuerpo: `e${status}` }) });
    const { respuesta: res } = await disparar(sw, nav("/restringido-demo/"));
    assert.equal(res.status, status);
    assert.equal(sw.caches.puts.length, 0, String(status));
  }
});

// ---------- criterio 2 en el manejador: lo privado ni se intercepta ----------

test("o1a · fetch: /auth, /api, /admin, otro origen, POST y Authorization no llaman a respondWith (van a la red tal cual)", async () => {
  const sw = cargarSW({ red: async () => respuesta(200) });
  const reqs = [
    nav("/auth/logout"),
    peticion("/auth/me"),
    peticion("/api/comentarios"),
    nav("/admin/"),
    peticion("/api/admin/roles"),
    peticion("https://api.github.com/user"),
    peticion("/uuv/", { method: "POST" }),
    nav("/uuv/", { headers: { Authorization: "Bearer vts_x" } }),
  ];
  for (const req of reqs) {
    const { respondio } = await disparar(sw, req);
    assert.equal(respondio, false, `${req.method} ${req.url}`);
  }
  assert.equal(sw.llamadasRed.length, 0, "el service worker no hace su propio fetch para lo que no intercepta");
  assert.equal(sw.caches.puts.length, 0);
});

// ---------- criterio 6: estáticos ----------

test("o1a · estáticos: caché primero (sin esperar a la red) y se actualiza en segundo plano", async () => {
  let version = "v2";
  const sw = cargarSW({ red: async () => respuesta(200, { cuerpo: version }) });
  await sembrarMarca(sw);
  const paginas = await sw.caches.api.open(sw.leer("CACHE_PAGINAS"));
  await paginas.put(peticion("/_astro/x.css"), new Response("v1", { status: 200 }));
  const { respuesta: res } = await disparar(sw, peticion("/_astro/x.css"));
  assert.equal(await res.text(), "v1", "responde la copia");
  const guardada = await sw.caches.api.match(peticion("/_astro/x.css"));
  assert.equal(await guardada.text(), "v2", "y la refresca con la red");
  version = "v3";
  const sinCopia = cargarSW({ red: async () => respuesta(200, { cuerpo: "nuevo" }) });
  const r2 = await disparar(sinCopia, peticion("/vendor/kicanvas/kicanvas.js"));
  assert.equal(await r2.respuesta.text(), "nuevo");
  assert.equal(sinCopia.caches.puts.length, 1);
});

test("o1a · otros GET del mismo origen: red primero, copia sin red; un 404 no se guarda", async () => {
  let hayRed = true;
  const sw = cargarSW({
    red: async (req) => {
      if (!hayRed) throw new TypeError("Failed to fetch");
      return new URL(req.url).pathname.includes("falta") ? respuesta(404) : respuesta(200, { cuerpo: "png" });
    },
  });
  await sembrarMarca(sw);
  const a = await disparar(sw, peticion("/uuv/img/foto.png"));
  assert.equal(await a.respuesta.text(), "png");
  await disparar(sw, peticion("/uuv/img/falta.png"));
  assert.deepEqual(sw.caches.puts.map((p) => new URL(p.url).pathname), ["/uuv/img/foto.png"]);
  hayRed = false;
  const b = await disparar(sw, peticion("/uuv/img/foto.png"));
  assert.equal(await b.respuesta.text(), "png");
});

// ---------- criterio 7: instalación y activación ----------

test("o1a · recursosDePagina: CSS, scripts y modulepreload de /_astro/ del mismo origen, sin repetir", () => {
  const { leer } = cargarSW();
  const recursos = leer("recursosDePagina");
  const html = `<html><head>
    <link rel="stylesheet" href="/_astro/Base.BxvduvXr.css">
    <link rel="modulepreload" href="/_astro/chunk.A1.js">
    <link rel="icon" href="/favicon-32.png">
    <link rel="stylesheet" href="https://fonts.ejemplo/x.css">
    <script type="module" src="/_astro/page.BsuiZEAU.js"></script>
    <script type="module" src="/_astro/page.BsuiZEAU.js"></script>
    <script src="/vendor/kicanvas/kicanvas.js"></script>
    <script src="//evil.example/_astro/x.js"></script>
    <script src="${ORIGEN}/_astro/abs.js"></script>
  </head></html>`;
  assert.deepEqual([...recursos(html, ORIGEN)].sort(), ["/_astro/Base.BxvduvXr.css", "/_astro/abs.js", "/_astro/chunk.A1.js", "/_astro/page.BsuiZEAU.js"]);
  assert.deepEqual([...recursos("", ORIGEN)], []);
});

test("o1a · install precarga /sin-conexion/ y sus recursos en la caché base; si la página no llega con 200, la instalación falla", async () => {
  const html = `<link rel="stylesheet" href="/_astro/Base.css"><script type="module" src="/_astro/page.js"></script>`;
  const sw = cargarSW({
    red: async (req) => {
      const p = new URL(req.url, ORIGEN).pathname;
      return respuesta(200, { cuerpo: p === "/sin-conexion/" ? html : `/* ${p} */` });
    },
  });
  await ciclo(sw, "install");
  const base = sw.leer("CACHE_BASE");
  assert.deepEqual(sw.caches.puts.filter((p) => p.nombre === base).map((p) => new URL(p.url).pathname).sort(), ["/_astro/Base.css", "/_astro/page.js", "/sin-conexion/"]);

  const vencida = cargarSW({ red: async () => respuesta(0, { type: "opaqueredirect" }) });
  await assert.rejects(ciclo(vencida, "install"), "con la sesión vencida no se precarga la redirección");
  assert.equal(vencida.caches.puts.length, 0);
});

test("o1a · cachesViejas y activate: se borran las cachés del portal de otras versiones, nunca las ajenas", async () => {
  const sw = cargarSW();
  const cachesViejas = sw.leer("cachesViejas");
  const base = sw.leer("CACHE_BASE");
  const paginas = sw.leer("CACHE_PAGINAS");
  const nombres = ["vtdocs-base-0", "vtdocs-paginas-0", base, paginas, "otra-app", "pagefind-x"];
  assert.deepEqual([...cachesViejas(nombres)].sort(), ["vtdocs-base-0", "vtdocs-paginas-0"]);
  for (const n of nombres) await sw.caches.api.open(n);
  // O2b: con la marca de sesión vigente lo visitado sobrevive; vtdocs-sesion nunca es una caché vieja.
  await sembrarMarca(sw);
  assert.deepEqual([...cachesViejas([...nombres, "vtdocs-sesion"])].sort(), ["vtdocs-base-0", "vtdocs-paginas-0"]);
  await ciclo(sw, "activate");
  assert.deepEqual((await sw.caches.api.keys()).sort(), [base, paginas, "otra-app", "pagefind-x", "vtdocs-sesion"].sort());
});

test("o1a · activate sin marca de sesión borra lo visitado (vencido) y deja la base y las ajenas", async () => {
  const sw = cargarSW();
  const base = sw.leer("CACHE_BASE");
  const paginas = sw.leer("CACHE_PAGINAS");
  const nombres = ["vtdocs-paginas-0", base, paginas, "otra-app", "pagefind-x"];
  for (const n of nombres) await sw.caches.api.open(n);
  await ciclo(sw, "activate");
  assert.deepEqual((await sw.caches.api.keys()).sort(), [base, "otra-app", "pagefind-x"].sort());
});

// ---------- revisión 1, arreglo 2: si la red deniega, se purga la copia ----------

// Respuesta con la URL final, como la de un fetch que siguió una redirección.
function conUrl(res, url) {
  Object.defineProperty(res, "url", { value: new URL(url, ORIGEN).href });
  return res;
}

async function sembrar(sw, rutas) {
  const paginas = await sw.caches.api.open(sw.leer("CACHE_PAGINAS"));
  for (const r of rutas) await paginas.put(peticion(r), new Response(`copia ${r}`, { status: 200 }));
  const base = await sw.caches.api.open(sw.leer("CACHE_BASE"));
  await base.put(peticion("/sin-conexion/"), new Response("<h1>Sin conexión</h1>", { status: 200 }));
  sw.caches.puts.length = 0;
}

async function copiaDe(sw, ruta) {
  if (!(await sw.caches.api.has(sw.leer("CACHE_PAGINAS")))) return undefined;
  const paginas = await sw.caches.api.open(sw.leer("CACHE_PAGINAS"));
  return paginas.match(peticion(ruta));
}

test("o1a · purgaPara: 403/404 purgan esa URL; 401 o redirección al login purgan todas las páginas; opaqueredirect pide comprobar la sesión; lo demás nada", () => {
  const { leer } = cargarSW();
  const purgaPara = leer("purgaPara");
  const r = (status, extra = {}) => ({ status, type: "basic", redirected: false, url: `${ORIGEN}/uuv/`, ...extra });
  const tabla = [
    [null, "nada"],
    [undefined, "nada"],
    [r(200), "nada"],
    [r(304), "nada"],
    [r(403), "url"],
    [r(404), "url"],
    [r(401), "todo"],
    // Revisión 2: un opaqueredirect es cualquier 3xx de una navegación (también /uuv -> /uuv/ con sesión válida).
    [r(0, { type: "opaqueredirect", url: "" }), "comprobar"],
    [r(200, { redirected: true, url: `${ORIGEN}/auth/login?next=%2Fuuv%2F` }), "todo"],
    [r(200, { redirected: true, url: `${ORIGEN}/auth/login` }), "todo"],
    [r(200, { redirected: true, url: `${ORIGEN}/uuv/` }), "nada"],
    [r(500), "nada"],
    [r(502), "nada"],
    [r(503), "nada"],
    [r(429), "nada"],
    [r(0, { type: "opaque", url: "" }), "nada"],
  ];
  for (const [res, esperado] of tabla) assert.equal(purgaPara(res), esperado, JSON.stringify(res));
});

test("o1a · navegación con 403 o 404 en línea: borra la copia de esa página y deja las demás", async () => {
  for (const status of [403, 404]) {
    const sw = cargarSW({ red: async () => respuesta(status, { cuerpo: `e${status}` }) });
    await sembrar(sw, ["/restringido-demo/", "/uuv/"]);
    const { respuesta: res } = await disparar(sw, nav("/restringido-demo/"));
    assert.equal(res.status, status);
    assert.equal(await copiaDe(sw, "/restringido-demo/"), undefined, `${status}: la copia ya no se puede leer sin red`);
    assert.ok(await copiaDe(sw, "/uuv/"), `${status}: las demás páginas siguen`);
  }
});

// Revisión 2: el test anterior daba por hecho que todo opaqueredirect era la sesión vencida. Es cualquier 3xx de una
// navegación; ahora el 401 directo purga y el opaqueredirect solo si /auth/me confirma que no hay sesión (401).
test("o1a · navegación con 401: purga todas las páginas guardadas, no la base, sin consultar /auth/me", async () => {
  const sw = cargarSW({ red: async () => respuesta(401) });
  await sembrar(sw, ["/uuv/software/", "/uuv/"]);
  await disparar(sw, nav("/uuv/software/"));
  assert.equal(await copiaDe(sw, "/uuv/software/"), undefined);
  assert.equal(await copiaDe(sw, "/uuv/"), undefined);
  assert.ok(await sw.caches.api.match(peticion("/sin-conexion/")), "la base (página «Sin conexión») se conserva");
  assert.ok(!sw.opcionesRed.some((o) => new URL(o.url).pathname === "/auth/me"), "un 401 ya basta");
});

// Red falsa: la navegación responde con `pagina()` y /auth/me con `me()` (o lanza).
function redCon(pagina, me) {
  return async (req) => (new URL(req.url, ORIGEN).pathname === "/auth/me" ? me() : pagina());
}

test("o1a · navegación con sesión vencida (opaqueredirect y /auth/me 401): purga todas las páginas, no la base", async () => {
  const sw = cargarSW({ red: redCon(() => respuesta(0, { type: "opaqueredirect" }), () => respuesta(401, { cuerpo: '{"login":null}' })) });
  await sembrar(sw, ["/uuv/software/", "/uuv/"]);
  const { respuesta: res } = await disparar(sw, nav("/uuv/software/"));
  assert.equal(res.type, "opaqueredirect", "la redirección pasa tal cual");
  assert.equal(await copiaDe(sw, "/uuv/software/"), undefined);
  assert.equal(await copiaDe(sw, "/uuv/"), undefined);
  assert.ok(await sw.caches.api.match(peticion("/sin-conexion/")), "la base se conserva");
  assert.equal(sw.caches.puts.length, 0, "ni la redirección ni /auth/me se guardan");
});

test("o1a · navegación con sesión válida a /uuv (301 a /uuv/, opaqueredirect): no purga nada", async () => {
  const sw = cargarSW({ red: redCon(() => respuesta(0, { type: "opaqueredirect" }), () => respuesta(200, { cuerpo: '{"login":"ana"}' })) });
  await sembrar(sw, ["/uuv/software/", "/uuv/"]);
  const { respuesta: res } = await disparar(sw, nav("/uuv"));
  assert.equal(res.type, "opaqueredirect");
  assert.ok(await copiaDe(sw, "/uuv/software/"), "las copias siguen");
  assert.ok(await copiaDe(sw, "/uuv/"), "las copias siguen");
  assert.equal(sw.caches.puts.length, 0, "/auth/me no se guarda");
  const me = sw.opcionesRed.filter((o) => new URL(o.url).pathname === "/auth/me");
  assert.equal(me.length, 1, "comprueba la sesión una vez");
  assert.equal(new URL(me[0].url).origin, ORIGEN, "mismo origen");
  assert.ok(["same-origin", "include"].includes(me[0].credentials), `con credenciales: ${me[0].credentials}`);
  assert.equal(me[0].redirect, "manual");
  assert.equal(me[0].cache, "no-store");
});

test("o1a · opaqueredirect con /auth/me que falla, da 200, 500, 403 u otra redirección: no purga", async () => {
  const casos = [
    ["sin red", () => { throw new TypeError("Failed to fetch"); }],
    ["200", () => respuesta(200, { cuerpo: '{"login":"ana"}' })],
    ["500", () => respuesta(500)],
    ["403", () => respuesta(403)],
    ["302", () => respuesta(0, { type: "opaqueredirect" })],
  ];
  for (const [nombre, me] of casos) {
    const sw = cargarSW({ red: redCon(() => respuesta(0, { type: "opaqueredirect" }), me) });
    await sembrar(sw, ["/uuv/software/", "/uuv/"]);
    const { respuesta: res } = await disparar(sw, nav("/uuv"));
    assert.equal(res.type, "opaqueredirect", `${nombre}: la navegación responde igual`);
    assert.ok(await copiaDe(sw, "/uuv/software/"), `${nombre}: las copias siguen`);
    assert.ok(await copiaDe(sw, "/uuv/"), `${nombre}: las copias siguen`);
  }
});

test("o1a · purgaTrasComprobar: solo un 401 de /auth/me purga todo; lo demás nada", () => {
  const { leer } = cargarSW();
  const purgaTrasComprobar = leer("typeof purgaTrasComprobar === 'function' ? purgaTrasComprobar : undefined");
  assert.equal(typeof purgaTrasComprobar, "function", "falta purgaTrasComprobar en sw.js");
  const r = (status, extra = {}) => ({ status, type: "basic", redirected: false, ...extra });
  const tabla = [
    [null, "nada"],
    [undefined, "nada"],
    [r(401), "todo"],
    [r(200), "nada"],
    [r(204), "nada"],
    [r(403), "nada"],
    [r(404), "nada"],
    [r(500), "nada"],
    [r(0, { type: "opaqueredirect" }), "nada"],
    [r(0, { type: "opaque" }), "nada"],
  ];
  for (const [res, esperado] of tabla) assert.equal(purgaTrasComprobar(res), esperado, JSON.stringify(res));
});

test("o1a · la respuesta de la navegación no espera a la comprobación de /auth/me (va en waitUntil)", async () => {
  let soltar;
  const pendienteMe = new Promise((r) => (soltar = r));
  const sw = cargarSW({ red: redCon(() => respuesta(0, { type: "opaqueredirect" }), () => pendienteMe) });
  await sembrar(sw, ["/uuv/"]);
  let prometida = null;
  const pendientes = [];
  sw.manejadores.fetch({
    request: nav("/uuv"),
    clientId: "",
    respondWith(p) {
      prometida = Promise.resolve(p);
    },
    waitUntil(p) {
      pendientes.push(Promise.resolve(p).catch(() => {}));
    },
  });
  assert.ok(prometida, "responde");
  const ganador = await Promise.race([prometida.then(() => "respuesta"), new Promise((r) => setTimeout(() => r("espera"), 50))]);
  assert.equal(ganador, "respuesta", "la redirección se devuelve sin esperar a /auth/me");
  assert.ok(sw.opcionesRed.some((o) => new URL(o.url).pathname === "/auth/me"), "ya pidió /auth/me");
  soltar(respuesta(401));
  for (let k = 0; k < 3; k++) {
    await Promise.all(pendientes);
    await new Promise((r) => setTimeout(r, 0));
  }
  assert.equal(await copiaDe(sw, "/uuv/"), undefined, "al terminar, con 401, purga");
});

test("o1a · red primero: 403/404 borran esa URL; redirección al login o 401 purgan todas; un 500 no purga", async () => {
  const casos = [
    ["403", () => respuesta(403), ["/uuv/img/foto.png"]],
    ["404", () => respuesta(404), ["/uuv/img/foto.png"]],
    ["401", () => respuesta(401), ["/uuv/img/foto.png", "/uuv/img/otra.png"]],
    ["login", () => conUrl(respuesta(200, { redirected: true, cuerpo: "login" }), "/auth/login?next=%2Fuuv%2Fimg%2Ffoto.png"), ["/uuv/img/foto.png", "/uuv/img/otra.png"]],
    ["500", () => respuesta(500), []],
  ];
  for (const [nombre, red, purgadas] of casos) {
    const sw = cargarSW({ red: async () => red() });
    await sembrar(sw, ["/uuv/img/foto.png", "/uuv/img/otra.png"]);
    await disparar(sw, peticion("/uuv/img/foto.png"));
    for (const ruta of ["/uuv/img/foto.png", "/uuv/img/otra.png"]) {
      const hay = Boolean(await copiaDe(sw, ruta));
      assert.equal(hay, !purgadas.includes(ruta), `${ruta} tras ${nombre}`);
    }
    assert.equal(sw.caches.puts.length, 0, `${nombre}: no se guarda nada`);
  }
});

test("o1a · sin red no se purga nada: la copia se sigue sirviendo", async () => {
  const sw = cargarSW({
    red: async () => {
      throw new TypeError("Failed to fetch");
    },
  });
  await sembrarMarca(sw);
  await sembrar(sw, ["/uuv/"]);
  const { respuesta: res } = await disparar(sw, nav("/uuv/"));
  assert.equal(await res.text(), "copia /uuv/");
  assert.ok(await copiaDe(sw, "/uuv/"));
});

// ---------- revisión 1, arreglo 4: tras «Salir» el service worker deja de guardar ----------

// Devuelve una promesa que resuelve cuando terminan los waitUntil del mensaje (p. ej. la purga de salida).
function mensaje(sw, data) {
  assert.equal(typeof sw.manejadores.message, "function", "el service worker escucha mensajes");
  const pendientes = [];
  sw.manejadores.message({ data, origin: ORIGEN, source: { id: "pestana" }, waitUntil: (p) => pendientes.push(Promise.resolve(p)) });
  return Promise.all(pendientes);
}

test("o1a · el mensaje {tipo: \"salir\"} hace que el service worker no vuelva a guardar (navegación, red primero y estáticos)", async () => {
  const sw = cargarSW({ red: async () => respuesta(200, { cuerpo: "privado" }) });
  mensaje(sw, { tipo: "salir" });
  const a = await disparar(sw, nav("/uuv/software/"));
  assert.equal(await a.respuesta.text(), "privado", "la página sigue respondiendo");
  await disparar(sw, peticion("/uuv/img/foto.png"));
  await disparar(sw, peticion("/_astro/x.css"));
  assert.equal(sw.caches.puts.length, 0, "nada vuelve a crear la caché de páginas");
  assert.equal(await sw.caches.api.has(sw.leer("CACHE_PAGINAS")), false);
});

test("o1a · una actualización en segundo plano que termina después de «Salir» no guarda", async () => {
  let soltar;
  const pendiente = new Promise((r) => (soltar = r));
  const sw = cargarSW({ red: async () => (await pendiente, respuesta(200, { cuerpo: "v2" })) });
  await sembrarMarca(sw);
  const paginas = await sw.caches.api.open(sw.leer("CACHE_PAGINAS"));
  await paginas.put(peticion("/_astro/x.css"), new Response("v1", { status: 200 }));
  sw.caches.puts.length = 0;
  const enCurso = disparar(sw, peticion("/_astro/x.css"));
  await new Promise((r) => setTimeout(r, 0));
  mensaje(sw, { tipo: "salir" });
  soltar();
  await enCurso;
  assert.equal(sw.caches.puts.length, 0, "la bandera se comprueba justo antes de cache.put");
});

test("o1a · otros mensajes no cambian nada: el service worker sigue guardando", async () => {
  const sw = cargarSW({ red: async () => respuesta(200) });
  for (const data of [null, "salir", { tipo: "otro" }, { tipo: "SALIR" }]) mensaje(sw, data);
  await disparar(sw, nav("/uuv/"));
  assert.equal(sw.caches.puts.length, 1);
});

// Criterio 18 (cambia la decisión del 14): una URL la puede abrir cualquiera, también un enlace de otro sitio. Ver una
// navegación a /auth/logout o /auth/signed-out ya no purga ni deja de guardar; solo el mensaje de la propia página.
test("o1a · navegar a /auth/logout o /auth/signed-out no purga ni deja de guardar, y no intercepta la petición", async () => {
  for (const ruta of ["/auth/logout", "/auth/logout/", "/auth/signed-out", "/auth/signed-out/"]) {
    const sw = cargarSW({ red: async () => respuesta(200, { cuerpo: "privado" }) });
    await sembrar(sw, ["/uuv/", "/uuv/software/"]);
    const { respondio } = await disparar(sw, nav(ruta, { headers: { "sec-fetch-site": "cross-site" } }));
    assert.equal(respondio, false, `${ruta}: va a la red tal cual`);
    assert.equal(sw.llamadasRed.length, 0, `${ruta}: sin fetch propio`);
    assert.ok(await copiaDe(sw, "/uuv/"), `${ruta}: la copia sigue`);
    assert.ok(await copiaDe(sw, "/uuv/software/"), `${ruta}: la copia sigue`);
    await disparar(sw, nav("/uuv/otra/"));
    assert.equal(sw.caches.puts.length, 1, `${ruta}: el service worker sigue guardando`);
  }
});

test("o1a · el mensaje {tipo: \"salir\"} purga las páginas guardadas (no la base) y deja de guardar", async () => {
  const sw = cargarSW({ red: async () => respuesta(200, { cuerpo: "privado" }) });
  await sembrar(sw, ["/uuv/", "/uuv/software/"]);
  await mensaje(sw, { tipo: "salir" });
  assert.equal(await copiaDe(sw, "/uuv/"), undefined);
  assert.equal(await copiaDe(sw, "/uuv/software/"), undefined);
  assert.ok(await sw.caches.api.match(peticion("/sin-conexion/")), "la base se conserva");
  await disparar(sw, nav("/uuv/"));
  assert.equal(sw.caches.puts.length, 0, "tras el mensaje no se guarda");
});

test("o1a · otros mensajes no purgan nada", async () => {
  const sw = cargarSW({ red: async () => respuesta(200) });
  await sembrar(sw, ["/uuv/"]);
  for (const data of [null, "salir", { tipo: "otro" }, { tipo: "SALIR" }, { tipo: "salir", extra: 1 }]) await mensaje(sw, data);
  assert.ok(await copiaDe(sw, "/uuv/"));
});

test("o1a · una petición que no es navegación a /auth/logout no purga nada", async () => {
  const sw = cargarSW({ red: async () => respuesta(200) });
  await sembrar(sw, ["/uuv/"]);
  await disparar(sw, peticion("/auth/logout"));
  assert.ok(await copiaDe(sw, "/uuv/"));
});

test("o1a · tras salir, volver a entrar (navegación a /auth/callback) reactiva el guardado", async () => {
  const sw = cargarSW({ red: async () => respuesta(200) });
  mensaje(sw, { tipo: "salir" });
  const { respondio } = await disparar(sw, nav("/auth/callback?code=x&state=y"));
  assert.equal(respondio, false, "el login no se intercepta");
  await disparar(sw, nav("/uuv/"));
  assert.equal(sw.caches.puts.length, 1);
});

// ---------- revisión 1, arreglo 6: HTML mínimo de respaldo con estilo básico ----------

test("o1a · el HTML mínimo de «Sin conexión» declara color-scheme y un estilo mínimo, sin script ni datos", async () => {
  const sw = cargarSW({
    red: async () => {
      throw new TypeError("Failed to fetch");
    },
  });
  const { respuesta: res } = await disparar(sw, nav("/uuv/grafo/"));
  const html = await res.text();
  assert.match(html, /<meta\s+name="color-scheme"\s+content="light dark"\s*\/?>/);
  const estilo = html.match(/<style>([\s\S]*?)<\/style>/);
  assert.ok(estilo, "lleva un <style> en línea");
  assert.match(estilo[1], /font-family:\s*system-ui/);
  assert.match(estilo[1], /margin/);
  assert.ok(!/<script|url\(|@import/i.test(html), "sin script ni recursos externos");
  assert.ok(!/uuv|grafo/.test(html), "no nombra la página pedida");
});
