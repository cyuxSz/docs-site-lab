// Lote O2a (descarga para leer sin conexión): lo que cambia en public/sw.js. La descarga vive en cachés
// vtdocs-descarga-<version>-<ms> que escribe la página (src/lib/descarga.ts). El service worker: sirve sin red esa
// descarga, incluidas dos lecturas exactas de /api/hardware/ (la única excepción a «nunca /api»); no intercepta las
// peticiones de la propia descarga (cabecera x-vtdocs-descarga), ni /descarga.json ni /__vtdocs/*; y la purga de O1a
// (401, salir, /auth/me 401, 403/404) alcanza también a la descarga. Mismo arnés que tests/o1a-sw-logica.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";

const RUTA_SW = new URL("../public/sw.js", import.meta.url);
const ORIGEN = "https://docs.ejemplo.dev";
const DESCARGA = "vtdocs-descarga-0123456789abcdef-1796700000000";

// ---------- arnés (copia del de o1a-sw-logica) ----------

function crearCaches() {
  const almacen = new Map();
  const puts = [];
  const urlDe = (r) => (typeof r === "string" ? new URL(r, ORIGEN).href : r.url);
  const abrir = (nombre) => {
    if (!almacen.has(nombre)) almacen.set(nombre, new Map());
    const mapa = almacen.get(nombre);
    return {
      async put(req, res) {
        puts.push({ nombre, url: urlDe(req), status: res.status });
        mapa.set(urlDe(req), res);
      },
      async match(req) {
        const r = mapa.get(urlDe(req));
        return r ? r.clone() : undefined;
      },
      async delete(req) {
        return mapa.delete(urlDe(req));
      },
      async keys() {
        return [...mapa.keys()].map((url) => ({ url }));
      },
    };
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
  return { api, almacen, puts };
}

class RequestSW extends Request {
  constructor(entrada, init) {
    super(typeof entrada === "string" ? new URL(entrada, ORIGEN).href : entrada, init);
  }
}

function cargarSW({ red = async () => new Response("ok") } = {}) {
  assert.ok(existsSync(RUTA_SW), "falta public/sw.js");
  const codigo = readFileSync(RUTA_SW, "utf8");
  const manejadores = {};
  const llamadasRed = [];
  const pedirRed = async (entrada) => {
    llamadasRed.push(typeof entrada === "string" ? new URL(entrada, ORIGEN).href : entrada.url);
    return red(typeof entrada === "string" ? peticion(entrada) : entrada);
  };
  const caches = crearCaches();
  const ctx = {
    console,
    // Sin URLSearchParams global, como el arnés de o1a: sw.js debe usar url.searchParams.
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
  return { ctx, leer, manejadores, caches, llamadasRed };
}

function peticion(url, { method = "GET", mode = "cors", headers = {} } = {}) {
  return { url: new URL(url, ORIGEN).href, method, mode, headers: new Headers(headers), destination: mode === "navigate" ? "document" : "" };
}
const nav = (url, extra = {}) => peticion(url, { mode: "navigate", ...extra });

function respuesta(status, { type = "basic", redirected = false, cuerpo = "x", url } = {}) {
  const sinCuerpo = status === 0 || (status >= 300 && status < 400) || status === 204;
  const marcar = (r) => {
    Object.defineProperty(r, "type", { value: type });
    Object.defineProperty(r, "redirected", { value: redirected });
    if (url) Object.defineProperty(r, "url", { value: new URL(url, ORIGEN).href });
    if (status === 0) {
      Object.defineProperty(r, "status", { value: 0 });
      Object.defineProperty(r, "ok", { value: false });
    }
    const clonar = r.clone.bind(r);
    Object.defineProperty(r, "clone", { value: () => marcar(clonar()) });
    return r;
  };
  return marcar(new Response(sinCuerpo ? null : cuerpo, { status: status === 0 ? 200 : status }));
}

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
  await new Promise((r) => setTimeout(r, 0));
  await Promise.all(pendientes);
  return { respondio: prometida !== null, respuesta: res };
}

async function ciclo(sw, tipo) {
  const pendientes = [];
  sw.manejadores[tipo]({ waitUntil: (p) => pendientes.push(Promise.resolve(p)) });
  await Promise.all(pendientes);
}

function mensaje(sw, data) {
  const pendientes = [];
  sw.manejadores.message({ data, origin: ORIGEN, source: { id: "pestana" }, waitUntil: (p) => pendientes.push(Promise.resolve(p)) });
  return Promise.all(pendientes);
}

const sinRed = async () => {
  throw new TypeError("Failed to fetch");
};

const HW_INDICE = "/api/hardware/?proyecto=uuv&disciplina=electronica";
const HW_PAGINA = "/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=motor";

// Siembra una descarga, páginas visitadas y la base. Vacía el registro de puts.
async function sembrar(sw, { descarga = [], paginas = [], nombre = DESCARGA } = {}) {
  const d = await sw.caches.api.open(nombre);
  for (const r of descarga) await d.put(peticion(r), new Response(`descarga ${r}`, { status: 200 }));
  const p = await sw.caches.api.open(sw.leer("CACHE_PAGINAS"));
  for (const r of paginas) await p.put(peticion(r), new Response(`pagina ${r}`, { status: 200 }));
  const base = await sw.caches.api.open(sw.leer("CACHE_BASE"));
  await base.put(peticion("/sin-conexion/"), new Response("<h1>Sin conexión</h1>", { status: 200 }));
  sw.caches.puts.length = 0;
}

async function enCache(sw, nombre, ruta) {
  if (!(await sw.caches.api.has(nombre))) return undefined;
  return (await sw.caches.api.open(nombre)).match(peticion(ruta));
}

const descargas = async (sw) => (await sw.caches.api.keys()).filter((n) => n.startsWith("vtdocs-descarga-"));


// O2b: sin red solo se sirven copias con la marca de la última comprobación de sesión vigente (caché vtdocs-sesion,
// clave /__vtdocs/sesion). Los tests que leen copias la siembran con la hora actual; no cambia lo que afirman.
async function sembrarMarca(sw) {
  const s = await sw.caches.api.open("vtdocs-sesion");
  await s.put("/__vtdocs/sesion", new Response(JSON.stringify({ ms: Date.now() }), { headers: { "content-type": "application/json" } }));
  sw.caches.puts.length = 0;
}

// ---------- criterio 10: versión y constantes ----------

test("o2a · VERSION sube y el service worker declara PREFIJO_DESCARGA y RUTA_LISTA", () => {
  const { leer } = cargarSW();
  assert.notEqual(leer("VERSION"), "2", "VERSION sube respecto a O1b");
  assert.equal(leer("PREFIJO_DESCARGA"), "vtdocs-descarga-");
  assert.equal(leer("RUTA_LISTA"), "/descarga.json");
  assert.ok(leer("PREFIJO_DESCARGA").startsWith(leer("PREFIJO")), "la limpieza por prefijo vtdocs- la alcanza");
});

// ---------- criterio 3: lista exacta de lecturas de hardware ----------

const TABLA_HARDWARE = [
  [HW_INDICE, true],
  [HW_PAGINA, true],
  ["/api/hardware/?proyecto=UUV_2&disciplina=mecanica", true],
  ["/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=a-1", true],
  [`${ORIGEN}/api/hardware/?proyecto=uuv&disciplina=electronica`, true],
  ["/api/hardware?proyecto=uuv&disciplina=electronica", false],
  ["/api/hardware/x?proyecto=uuv&disciplina=electronica", false],
  ["/api/hardware/", false],
  ["/api/hardware/?proyecto=uuv", false],
  ["/api/hardware/?disciplina=electronica&proyecto=uuv", false],
  ["/api/hardware/?proyecto=uuv&disciplina=electronica&papelera=1", false],
  ["/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=motor&revisiones=1", false],
  ["/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=motor&x=1", false],
  ["/api/hardware/?proyecto=uuv&proyecto=otro&disciplina=electronica", false],
  ["/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=", false],
  ["/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=Motor", false],
  ["/api/hardware/?proyecto=uuv&disciplina=Electronica", false],
  ["/api/hardware/?proyecto=u%20v&disciplina=electronica", false],
  ["/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=../x", false],
  ["/api/hardware/?proyecto=uuv&disciplina=electronica#x", false],
  ["/api/%68ardware/?proyecto=uuv&disciplina=electronica", false],
  ["/API/hardware/?proyecto=uuv&disciplina=electronica", false],
  ["/api/comentarios?proyecto=uuv&disciplina=electronica", false],
  ["/api/archivos/?proyecto=uuv&id=1", false],
  ["https://otro.ejemplo/api/hardware/?proyecto=uuv&disciplina=electronica", false],
];

test("o2a · esLecturaHardware: solo /api/hardware/ con proyecto, disciplina (y pagina) exactos, en ese orden", () => {
  const { leer } = cargarSW();
  const es = leer("esLecturaHardware");
  for (const [url, esperado] of TABLA_HARDWARE) assert.equal(es(new URL(url, ORIGEN).href, ORIGEN), esperado, url);
});

// ---------- criterios 2, 4 y 5: estrategia ----------

test("o2a · estrategiaPara: lecturas de hardware → hardware; el resto de /api, /descarga.json, /__vtdocs y la cabecera de descarga → red", () => {
  const { leer } = cargarSW();
  const estrategiaPara = leer("estrategiaPara");
  const marca = { headers: { "x-vtdocs-descarga": "1" } };
  const casos = [
    [peticion(HW_INDICE), "hardware"],
    [peticion(HW_PAGINA), "hardware"],
    [peticion(HW_PAGINA, { method: "POST" }), "red"],
    [peticion(HW_PAGINA, { method: "HEAD" }), "red"],
    [peticion(HW_PAGINA, { headers: { Authorization: "Bearer vts_x" } }), "red"],
    [peticion(HW_PAGINA, marca), "red"],
    [peticion("/api/hardware/?proyecto=uuv&disciplina=electronica&papelera=1"), "red"],
    [peticion("/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=motor&revisiones=1"), "red"],
    [peticion("/api/comentarios?proyecto=uuv"), "red"],
    [peticion("/api/archivos/?proyecto=uuv&id=1"), "red"],
    [nav(HW_INDICE), "red"],
    [peticion("/descarga.json"), "red"],
    [nav("/descarga.json"), "red"],
    [peticion("/__vtdocs/descarga"), "red"],
    [peticion("/__vtdocs/sesion"), "red"],
    [nav("/uuv/", marca), "red"],
    [peticion("/uuv/", marca), "red"],
    [peticion("/_astro/x.css", marca), "red"],
    [peticion("/pagefind/pagefind.js", { headers: { "X-Vtdocs-Descarga": "1" } }), "red"],
    // Lo de O1a no cambia.
    [nav("/uuv/"), "navegacion"],
    [peticion("/_astro/x.css"), "estatico"],
    [peticion("/pagefind/pagefind.js"), "red-primero"],
    [peticion("/descarga.json/"), "red-primero"],
  ];
  for (const [req, esperada] of casos) assert.equal(estrategiaPara(req, ORIGEN), esperada, `${req.method} ${req.mode} ${req.url} ${[...req.headers.keys()]}`);
});

test("o2a · peticiones con la cabecera de descarga, a /descarga.json o a /__vtdocs no se interceptan ni se guardan", async () => {
  const sw = cargarSW({ red: async () => respuesta(200) });
  for (const req of [
    nav("/uuv/", { headers: { "x-vtdocs-descarga": "1" } }),
    peticion("/_astro/x.css", { headers: { "x-vtdocs-descarga": "1" } }),
    peticion(HW_PAGINA, { headers: { "x-vtdocs-descarga": "1" } }),
    peticion("/descarga.json"),
    peticion("/__vtdocs/descarga"),
  ]) {
    const { respondio } = await disparar(sw, req);
    assert.equal(respondio, false, req.url);
  }
  assert.equal(sw.llamadasRed.length, 0);
  assert.equal(sw.caches.puts.length, 0);
});

// ---------- criterio 4: hardware en el service worker ----------

test("o2a · hardware con red: responde la red y no guarda nada (ni páginas ni descarga)", async () => {
  const sw = cargarSW({ red: async () => respuesta(200, { cuerpo: '{"pagina":{"md":"nuevo"}}' }) });
  await sembrar(sw, { descarga: [HW_PAGINA] });
  const { respondio, respuesta: res } = await disparar(sw, peticion(HW_PAGINA));
  assert.ok(respondio, "la lectura de hardware se intercepta");
  assert.equal(await res.text(), '{"pagina":{"md":"nuevo"}}');
  assert.equal(sw.caches.puts.length, 0);
  assert.equal(await (await enCache(sw, DESCARGA, HW_PAGINA)).text(), `descarga ${HW_PAGINA}`, "la descarga no se reescribe");
});

test("o2a · hardware sin red: la copia de la descarga; sin copia, error de red (no otra caché)", async () => {
  const sw = cargarSW({ red: sinRed });
  await sembrar(sw, { descarga: [HW_INDICE, HW_PAGINA] });
  await sembrarMarca(sw);
  const a = await disparar(sw, peticion(HW_PAGINA));
  assert.ok(a.respondio);
  assert.equal(await a.respuesta.text(), `descarga ${HW_PAGINA}`);
  const b = await disparar(sw, peticion(HW_INDICE));
  assert.equal(await b.respuesta.text(), `descarga ${HW_INDICE}`);
  const otra = "/api/hardware/?proyecto=uuv&disciplina=mecanica";
  // Aunque estuviera en la caché de páginas (no debería), la lectura de hardware solo sale de la descarga.
  const paginas = await sw.caches.api.open(sw.leer("CACHE_PAGINAS"));
  await paginas.put(peticion(otra), new Response("no", { status: 200 }));
  const c = await disparar(sw, peticion(otra));
  assert.ok(c.respondio);
  assert.equal(c.respuesta.type, "error");
});

test("o2a · hardware con 401 o redirección al login: purga páginas y descarga, no la base", async () => {
  for (const r of [() => respuesta(401), () => respuesta(200, { redirected: true, url: "/auth/login?next=%2F" })]) {
    const sw = cargarSW({ red: async () => r() });
    await sembrar(sw, { descarga: [HW_PAGINA, "/uuv/"], paginas: ["/uuv/software/"] });
    await disparar(sw, peticion(HW_PAGINA));
    assert.deepEqual(await descargas(sw), []);
    assert.equal(await enCache(sw, sw.leer("CACHE_PAGINAS"), "/uuv/software/"), undefined);
    assert.ok(await sw.caches.api.match(peticion("/sin-conexion/")), "la base se conserva");
  }
});

test("o2a · hardware con 403 o 404: borra esa URL de la descarga y deja lo demás", async () => {
  for (const status of [403, 404]) {
    const sw = cargarSW({ red: async () => respuesta(status) });
    await sembrar(sw, { descarga: [HW_PAGINA, HW_INDICE] });
    const { respuesta: res } = await disparar(sw, peticion(HW_PAGINA));
    assert.equal(res.status, status);
    assert.equal(await enCache(sw, DESCARGA, HW_PAGINA), undefined, String(status));
    assert.ok(await enCache(sw, DESCARGA, HW_INDICE), String(status));
  }
});

// ---------- criterio 7: la limpieza alcanza la descarga ----------

test("o2a · cachesViejas y activate nunca borran una descarga (va por versión del despliegue, no del service worker)", async () => {
  const sw = cargarSW();
  const cachesViejas = sw.leer("cachesViejas");
  const base = sw.leer("CACHE_BASE");
  const paginas = sw.leer("CACHE_PAGINAS");
  const nombres = ["vtdocs-base-0", "vtdocs-paginas-2", base, paginas, DESCARGA, "vtdocs-descarga-ffffffffffffffff-1", "otra-app"];
  assert.deepEqual([...cachesViejas(nombres)].sort(), ["vtdocs-base-0", "vtdocs-paginas-2"]);
  for (const n of nombres) await sw.caches.api.open(n);
  // O2b: con la marca de sesión vigente la descarga sobrevive (la vencida a 30 días la cubre o2b-sw-caducidad).
  await sembrarMarca(sw);
  await ciclo(sw, "activate");
  assert.deepEqual((await sw.caches.api.keys()).sort(), [base, paginas, DESCARGA, "vtdocs-descarga-ffffffffffffffff-1", "otra-app", "vtdocs-sesion"].sort());
});

test("o2a · activate sin marca de sesión borra las descargas y lo visitado, no la base ni las ajenas", async () => {
  const sw = cargarSW();
  const base = sw.leer("CACHE_BASE");
  const paginas = sw.leer("CACHE_PAGINAS");
  const nombres = [base, paginas, DESCARGA, "vtdocs-descarga-ffffffffffffffff-1", "otra-app"];
  for (const n of nombres) await sw.caches.api.open(n);
  await ciclo(sw, "activate");
  assert.deepEqual((await sw.caches.api.keys()).sort(), [base, "otra-app"].sort());
});

test("o2a · navegación con 401: purga también todas las descargas, no la base ni las ajenas", async () => {
  const sw = cargarSW({ red: async () => respuesta(401) });
  await sembrar(sw, { descarga: ["/uuv/"], paginas: ["/uuv/software/"] });
  await sembrar(sw, { descarga: ["/acerca/"], nombre: "vtdocs-descarga-ffffffffffffffff-1" });
  await sw.caches.api.open("otra-app");
  await disparar(sw, nav("/uuv/software/"));
  assert.deepEqual(await descargas(sw), []);
  assert.ok(await sw.caches.api.has(sw.leer("CACHE_BASE")));
  assert.ok(await sw.caches.api.has("otra-app"));
});

test("o2a · opaqueredirect con /auth/me 401 purga también la descarga; con /auth/me 200 no", async () => {
  for (const [me, quedan] of [
    [401, 0],
    [200, 1],
  ]) {
    const sw = cargarSW({ red: async (req) => (new URL(req.url).pathname === "/auth/me" ? respuesta(me) : respuesta(0, { type: "opaqueredirect" })) });
    await sembrar(sw, { descarga: ["/uuv/"] });
    await disparar(sw, nav("/uuv"));
    assert.equal((await descargas(sw)).length, quedan, `/auth/me ${me}`);
  }
});

test("o2a · el mensaje {tipo: \"salir\"} purga también la descarga, no la base", async () => {
  const sw = cargarSW({ red: async () => respuesta(200) });
  await sembrar(sw, { descarga: ["/uuv/", HW_PAGINA], paginas: ["/uuv/software/"] });
  await mensaje(sw, { tipo: "salir" });
  assert.deepEqual(await descargas(sw), []);
  assert.ok(await sw.caches.api.match(peticion("/sin-conexion/")));
});

test("o2a · otros mensajes no purgan la descarga", async () => {
  const sw = cargarSW({ red: async () => respuesta(200) });
  await sembrar(sw, { descarga: ["/uuv/"] });
  for (const data of [null, "salir", { tipo: "otro" }, { tipo: "salir", extra: 1 }]) await mensaje(sw, data);
  assert.deepEqual(await descargas(sw), [DESCARGA]);
});

test("o2a · navegación con 403 o 404: borra esa página de la descarga y de las páginas; las demás siguen", async () => {
  for (const status of [403, 404]) {
    const sw = cargarSW({ red: async () => respuesta(status) });
    await sembrar(sw, { descarga: ["/restringido-demo/", "/uuv/"], paginas: ["/restringido-demo/"] });
    await disparar(sw, nav("/restringido-demo/"));
    assert.equal(await enCache(sw, DESCARGA, "/restringido-demo/"), undefined, String(status));
    assert.equal(await enCache(sw, sw.leer("CACHE_PAGINAS"), "/restringido-demo/"), undefined, String(status));
    assert.ok(await enCache(sw, DESCARGA, "/uuv/"), String(status));
  }
});

// ---------- lectura sin red de la descarga ----------

test("o2a · navegación sin red a una página nunca visitada: se sirve desde la descarga", async () => {
  const sw = cargarSW({ red: sinRed });
  await sembrar(sw, { descarga: ["/uuv/grafo/"] });
  await sembrarMarca(sw);
  const { respuesta: res } = await disparar(sw, nav("/uuv/grafo/"));
  assert.equal(await res.text(), "descarga /uuv/grafo/");
});

// ---------- criterio 9: estáticos de la descarga sin copia doble ----------

test("o2a · estático solo en la descarga: se sirve sin esperar a la red y no se refresca en la caché de páginas", async () => {
  const sw = cargarSW({ red: async () => respuesta(200, { cuerpo: "red" }) });
  await sembrar(sw, { descarga: ["/_astro/page.abc.js", "/vendor/kicanvas/kicanvas.js"] });
  await sembrarMarca(sw);
  const a = await disparar(sw, peticion("/_astro/page.abc.js"));
  assert.equal(await a.respuesta.text(), "descarga /_astro/page.abc.js");
  const b = await disparar(sw, peticion("/vendor/kicanvas/kicanvas.js"));
  assert.equal(await b.respuesta.text(), "descarga /vendor/kicanvas/kicanvas.js");
  assert.equal(sw.llamadasRed.length, 0, "sin refresco en segundo plano");
  assert.equal(sw.caches.puts.length, 0, "sin copia doble en vtdocs-paginas");
});

test("o2a · estático en la caché de páginas: sigue como en O1a (copia y refresco)", async () => {
  const sw = cargarSW({ red: async () => respuesta(200, { cuerpo: "v2" }) });
  await sembrar(sw, { paginas: ["/_astro/x.css"] });
  await sembrarMarca(sw);
  const { respuesta: res } = await disparar(sw, peticion("/_astro/x.css"));
  assert.equal(await res.text(), "pagina /_astro/x.css");
  assert.deepEqual(sw.caches.puts.map((p) => [p.nombre, new URL(p.url).pathname]), [[sw.leer("CACHE_PAGINAS"), "/_astro/x.css"]]);
});

test("la entrada de Pagefind lleva ?ts=<ms>: se guarda y se encuentra sin él; los demás parámetros sí cuentan", async () => {
  const sw = cargarSW({ red: sinRed });
  await sembrar(sw, { descarga: ["/pagefind/pagefind-entry.json", "/uuv/img/a.png"] });
  await sembrarMarca(sw);
  const { respuesta: res } = await disparar(sw, peticion("/pagefind/pagefind-entry.json?ts=1700000000000"));
  assert.equal(await res.text(), "descarga /pagefind/pagefind-entry.json");
  assert.equal((await disparar(sw, peticion("/uuv/img/a.png?ts=1"))).respuesta.type, "error");

  // Una entrada visitada después, de otra publicación, nombra archivos que no están guardados: manda la descarga si está completa.
  const visitada = await sw.caches.api.open(sw.leer("CACHE_PAGINAS"));
  await visitada.put(peticion("/pagefind/pagefind-entry.json"), new Response("otra publicación", { headers: { date: new Date(Date.now() + 1000).toUTCString() } }));
  const servida = async () => (await disparar(sw, peticion("/pagefind/pagefind-entry.json?ts=2"))).respuesta.text();
  const meta = async (m) => (await sw.caches.api.open(DESCARGA)).put("/__vtdocs/descarga", Response.json(m));
  assert.equal(await servida(), "otra publicación", "descarga sin terminar");
  await meta({ fallidas: 1, omitidas: 0, sinBusqueda: true });
  assert.equal(await servida(), "otra publicación", "al índice de la descarga le faltan archivos");
  await meta({ fallidas: 0, omitidas: 1 }); // falta una página, no el índice
  assert.equal(await servida(), "descarga /pagefind/pagefind-entry.json");

  // Aunque sea más reciente, una descarga con el índice incompleto no se antepone a lo visitado; sin nada visitado, es lo que hay.
  await visitada.put(peticion("/pagefind/pagefind-entry.json"), new Response("visitada antes", { headers: { date: new Date(0).toUTCString() } }));
  await meta({ fallidas: 1, omitidas: 0, sinBusqueda: true });
  assert.equal(await servida(), "visitada antes");
  await visitada.delete(peticion("/pagefind/pagefind-entry.json"));
  assert.equal(await servida(), "descarga /pagefind/pagefind-entry.json");

  const conRed = cargarSW({ red: async () => respuesta(200, { cuerpo: "{}" }) });
  await disparar(conRed, peticion("/pagefind/pagefind-entry.json?ts=1"));
  await disparar(conRed, peticion("/pagefind/pagefind-entry.json?ts=2"));
  assert.deepEqual([...new Set(conRed.caches.puts.map((p) => p.url))], [`${ORIGEN}/pagefind/pagefind-entry.json`]);
});
