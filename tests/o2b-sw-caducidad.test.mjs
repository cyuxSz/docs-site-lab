// Lote O2b (leer sin conexión): caducidad de las copias en public/sw.js. La página guarda en la caché vtdocs-sesion la
// marca de la última comprobación de sesión con éxito (/__vtdocs/sesion → {"ms": …}). El service worker la lee (nunca la
// escribe ni crea la caché al leer) y, pasado el plazo, deja de servir sin red las copias de lo visitado
// (vtdocs-paginas-*, SESSION_DAYS días) y de la descarga (vtdocs-descarga-*, 30 días), muestra «Sin conexión» con el
// aviso de entrar de nuevo y las borra. La base sigue. Reloj inyectado: el contexto recibe un Date con now() fijo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";

const RUTA_SW = new URL("../public/sw.js", import.meta.url);
const ORIGEN = "https://docs.ejemplo.dev";
const DIA = 864e5;
const AHORA = Date.UTC(2026, 11, 8, 12, 0, 0);
const DESCARGA = "vtdocs-descarga-0123456789abcdef-1796700000000";
const SESION = "vtdocs-sesion";
const CLAVE = "/__vtdocs/sesion";
const HW_PAGINA = "/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=motor";

// ---------- arnés (como el de o2a-sw-descarga, con reloj) ----------

function crearCaches() {
  const almacen = new Map();
  const puts = [];
  const abiertas = [];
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
      abiertas.push(nombre);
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
  return { api, almacen, puts, abiertas };
}

class RequestSW extends Request {
  constructor(entrada, init) {
    super(typeof entrada === "string" ? new URL(entrada, ORIGEN).href : entrada, init);
  }
}

function cargarSW({ red = async () => new Response("ok"), ahora = AHORA } = {}) {
  assert.ok(existsSync(RUTA_SW), "falta public/sw.js");
  const codigo = readFileSync(RUTA_SW, "utf8");
  const manejadores = {};
  const llamadasRed = [];
  const pedirRed = async (entrada) => {
    llamadasRed.push(typeof entrada === "string" ? new URL(entrada, ORIGEN).href : entrada.url);
    return red(typeof entrada === "string" ? peticion(entrada) : entrada);
  };
  const caches = crearCaches();
  const reloj = { ms: ahora };
  class DateFalso extends Date {
    static now() {
      return reloj.ms;
    }
  }
  const ctx = {
    console,
    URL,
    Date: DateFalso,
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
  return { ctx, leer, manejadores, caches, llamadasRed, reloj };
}

function peticion(url, { method = "GET", mode = "cors", headers = {} } = {}) {
  return { url: new URL(url, ORIGEN).href, method, mode, headers: new Headers(headers), destination: mode === "navigate" ? "document" : "" };
}
const nav = (url, extra = {}) => peticion(url, { mode: "navigate", ...extra });

function respuesta(status, { type = "basic", redirected = false, cuerpo = "x" } = {}) {
  const r = new Response(cuerpo, { status });
  Object.defineProperty(r, "type", { value: type });
  Object.defineProperty(r, "redirected", { value: redirected });
  return r;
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
  // Un respondWith rechazado es un error de red en el navegador: se representa como Response.error().
  const res = prometida ? await prometida.catch(() => Response.error()) : null;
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

const sinRed = async () => {
  throw new TypeError("Failed to fetch");
};

// Siembra la marca (si `marca` no es undefined), una descarga, páginas visitadas, la base y una caché ajena.
async function sembrar(sw, { marca, descarga = [], paginas = [], cuerpoMarca } = {}) {
  if (marca !== undefined || cuerpoMarca !== undefined) {
    const s = await sw.caches.api.open(SESION);
    await s.put(CLAVE, new Response(cuerpoMarca ?? JSON.stringify({ ms: marca }), { headers: { "content-type": "application/json" } }));
  }
  const d = await sw.caches.api.open(DESCARGA);
  for (const r of descarga) await d.put(peticion(r), new Response(`descarga ${r}`, { status: 200 }));
  const p = await sw.caches.api.open(sw.leer("CACHE_PAGINAS"));
  for (const r of paginas) await p.put(peticion(r), new Response(`pagina ${r}`, { status: 200 }));
  const base = await sw.caches.api.open(sw.leer("CACHE_BASE"));
  await base.put(peticion("/sin-conexion/"), new Response("<h1>Sin conexión</h1>", { status: 200 }));
  await base.put(peticion("/_astro/sin-conexion.css"), new Response("base css", { status: 200 }));
  const ajena = await sw.caches.api.open("otra-app");
  await ajena.put(peticion("/uuv/"), new Response("ajena", { status: 200 }));
  sw.caches.puts.length = 0;
  sw.caches.abiertas.length = 0;
}

const nombres = async (sw) => (await sw.caches.api.keys()).sort();
const hace = (dias) => AHORA - dias * DIA;

// ---------- constantes y VERSION ----------

test("o2b · VERSION sube a 4 y el service worker declara los plazos, la caché y la clave de la marca", () => {
  const { leer } = cargarSW();
  assert.equal(leer("VERSION"), "4");
  assert.equal(leer("CACHE_SESION"), SESION);
  assert.equal(leer("CLAVE_SESION"), CLAVE);
  assert.ok(leer("CLAVE_SESION").startsWith(leer("PREFIJO_INTERNO")), "la clave es interna: nunca se pide a la red");
  assert.equal(leer("DIAS_DESCARGA"), 30);
  const login = readFileSync(new URL("../lib/login-core.mjs", import.meta.url), "utf8");
  const dias = Number(/const\s+SESSION_DAYS\s*=\s*(\d+)/.exec(login)?.[1]);
  assert.ok(dias > 0, "lib/login-core.mjs define SESSION_DAYS");
  assert.equal(leer("DIAS_PAGINAS"), dias, "las páginas visitadas duran lo mismo que la sesión");
});

test("o2b · vigencia(marca, ahora): por tipo; sin marca, no finita o en el futuro está vencida; el plazo exacto ya venció", () => {
  const { leer } = cargarSW();
  const vigencia = leer("vigencia");
  assert.equal(typeof vigencia, "function");
  const casos = [
    [hace(0), { paginas: true, descarga: true }],
    [hace(6.99), { paginas: true, descarga: true }],
    [hace(7), { paginas: false, descarga: true }],
    [hace(29.99), { paginas: false, descarga: true }],
    [hace(30), { paginas: false, descarga: false }],
    [hace(400), { paginas: false, descarga: false }],
    [AHORA + 1, { paginas: false, descarga: false }],
    [null, { paginas: false, descarga: false }],
    [undefined, { paginas: false, descarga: false }],
    [NaN, { paginas: false, descarga: false }],
    [Infinity, { paginas: false, descarga: false }],
    ["1796700000000", { paginas: false, descarga: false }],
  ];
  for (const [marca, esperado] of casos) assert.deepEqual({ ...vigencia(marca, AHORA) }, esperado, String(marca));
});

// ---------- dejar de servir sin red ----------

test("o2b · navegación sin red con la marca vigente: copia de las páginas y de la descarga como hasta ahora", async () => {
  const sw = cargarSW({ red: sinRed });
  await sembrar(sw, { marca: hace(6), paginas: ["/uuv/"], descarga: ["/uuv/grafo/"] });
  assert.equal(await (await disparar(sw, nav("/uuv/"))).respuesta.text(), "pagina /uuv/");
  assert.equal(await (await disparar(sw, nav("/uuv/grafo/"))).respuesta.text(), "descarga /uuv/grafo/");
  assert.ok((await nombres(sw)).includes(DESCARGA), "nada se borra");
});

test("o2b · pasados los días de sesión: las páginas visitadas no se sirven y se borran; la descarga (30 días) sigue", async () => {
  const sw = cargarSW({ red: sinRed });
  await sembrar(sw, { marca: hace(8), paginas: ["/uuv/", "/uuv/software/"], descarga: ["/uuv/software/"] });
  const visitada = await disparar(sw, nav("/uuv/"));
  assert.equal(visitada.respuesta.status, 503, "la copia vencida no se sirve");
  const texto = await visitada.respuesta.text();
  assert.match(texto, /Sin conexión/);
  assert.match(texto, /Entra de nuevo/, "avisa que hay que entrar de nuevo");
  assert.doesNotMatch(texto, /pagina \/uuv\//);
  const deDescarga = await disparar(sw, nav("/uuv/software/"));
  assert.equal(await deDescarga.respuesta.text(), "descarga /uuv/software/", "sale de la descarga, no de las páginas vencidas");
  assert.deepEqual(await nombres(sw), [DESCARGA, sw.leer("CACHE_BASE"), "otra-app", SESION].sort(), "se borran las páginas; base, marca, descarga y ajenas quedan");
});

test("o2b · pasados 30 días: tampoco la descarga; «Sin conexión» con el aviso y se borran páginas y descargas", async () => {
  const sw = cargarSW({ red: sinRed });
  await sembrar(sw, { marca: hace(31), paginas: ["/uuv/"], descarga: ["/uuv/grafo/"] });
  const otraDescarga = "vtdocs-descarga-fedcba9876543210-1796000000000";
  await (await sw.caches.api.open(otraDescarga)).put(peticion("/uuv/x/"), new Response("vieja", { status: 200 }));
  const viejas = "vtdocs-paginas-3";
  await (await sw.caches.api.open(viejas)).put(peticion("/uuv/y/"), new Response("vieja", { status: 200 }));
  const res = (await disparar(sw, nav("/uuv/grafo/"))).respuesta;
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.match(res.headers.get("content-type") ?? "", /text\/html/);
  const html = await res.text();
  assert.match(html, /Sin conexión/);
  assert.match(html, /Entra de nuevo/);
  assert.doesNotMatch(html, /<script/i, "sin scripts");
  assert.doesNotMatch(html, /descarga \/uuv/);
  assert.deepEqual(await nombres(sw), [sw.leer("CACHE_BASE"), "otra-app", SESION].sort(), "todas las páginas y descargas, de cualquier versión");
});

test("o2b · sin marca o con la marca en el futuro o ilegible: las copias están vencidas (falla cerrado)", async () => {
  for (const [nombre, opciones] of [
    ["sin marca", {}],
    ["futuro", { marca: AHORA + DIA }],
    ["ilegible", { cuerpoMarca: "no es json" }],
    ["sin ms", { cuerpoMarca: "{}" }],
  ]) {
    const sw = cargarSW({ red: sinRed });
    await sembrar(sw, { ...opciones, paginas: ["/uuv/"], descarga: ["/uuv/"] });
    const res = (await disparar(sw, nav("/uuv/"))).respuesta;
    assert.equal(res.status, 503, nombre);
    assert.match(await res.text(), /Entra de nuevo/, nombre);
    const quedan = await nombres(sw);
    assert.ok(!quedan.includes(DESCARGA) && !quedan.includes(sw.leer("CACHE_PAGINAS")), `${nombre}: se borran`);
    assert.ok(quedan.includes(sw.leer("CACHE_BASE")) && quedan.includes("otra-app"), `${nombre}: la base y las ajenas quedan`);
  }
});

test("o2b · sin copias vencidas ni copia de la página: la «Sin conexión» precargada de siempre (sin el aviso)", async () => {
  const sw = cargarSW({ red: sinRed });
  await sembrar(sw, { marca: hace(1) });
  const res = (await disparar(sw, nav("/uuv/nunca/"))).respuesta;
  assert.equal(await res.text(), "<h1>Sin conexión</h1>");
});

test("o2b · nunca se sirve una copia de una caché ajena (ni de una versión vieja de las páginas) sin red", async () => {
  const sw = cargarSW({ red: sinRed });
  await sembrar(sw, { marca: hace(1) });
  await (await sw.caches.api.open("vtdocs-paginas-3")).put(peticion("/uuv/z/"), new Response("vieja", { status: 200 }));
  const a = (await disparar(sw, nav("/uuv/"))).respuesta;
  assert.notEqual(await a.text(), "ajena");
  const b = (await disparar(sw, nav("/uuv/z/"))).respuesta;
  assert.notEqual(await b.text(), "vieja");
});

test("o2b · estáticos: de una caché vencida no se sirven (van a la red) y se borra; la base sigue sirviendo", async () => {
  const sw = cargarSW({ red: async () => respuesta(200, { cuerpo: "red" }) });
  await sembrar(sw, { marca: hace(8), paginas: ["/_astro/x.css"], descarga: ["/_astro/d.js"] });
  const a = await disparar(sw, peticion("/_astro/x.css"));
  assert.equal(await a.respuesta.text(), "red", "las páginas vencieron: no se usa su copia");
  const b = await disparar(sw, peticion("/_astro/d.js"));
  assert.equal(await b.respuesta.text(), "descarga /_astro/d.js", "la descarga sigue vigente");
  const c = await disparar(sw, peticion("/_astro/sin-conexion.css"));
  assert.equal(await c.respuesta.text(), "base css", "la base no caduca");
  const sw2 = cargarSW({ red: sinRed });
  await sembrar(sw2, { marca: hace(31), descarga: ["/_astro/d.js"] });
  const d = await disparar(sw2, peticion("/_astro/d.js"));
  assert.equal(d.respuesta.type, "error", "sin red y vencida: error de red");
  assert.ok(!(await nombres(sw2)).includes(DESCARGA), "y se borra");
});

test("o2b · red primero sin red: copia vencida no se sirve (error de red); vigente sí", async () => {
  const sw = cargarSW({ red: sinRed });
  await sembrar(sw, { marca: hace(8), paginas: ["/uuv/img/foto.png"] });
  const a = (await disparar(sw, peticion("/uuv/img/foto.png"))).respuesta;
  assert.equal(a.type, "error");
  const sw2 = cargarSW({ red: sinRed });
  await sembrar(sw2, { marca: hace(1), paginas: ["/uuv/img/foto.png"] });
  assert.equal(await (await disparar(sw2, peticion("/uuv/img/foto.png"))).respuesta.text(), "pagina /uuv/img/foto.png");
});

test("o2b · hardware sin red: de la descarga solo si está vigente; vencida, error de red y se borra", async () => {
  const sw = cargarSW({ red: sinRed });
  await sembrar(sw, { marca: hace(29), descarga: [HW_PAGINA] });
  assert.equal(await (await disparar(sw, peticion(HW_PAGINA))).respuesta.text(), `descarga ${HW_PAGINA}`);
  sw.reloj.ms = AHORA + 2 * DIA;
  const r = await disparar(sw, peticion(HW_PAGINA));
  assert.ok(r.respondio);
  assert.equal(r.respuesta.type, "error");
  assert.ok(!(await nombres(sw)).includes(DESCARGA));
});

test("o2b · el plazo se mide con el reloj en cada petición (no se congela al cargar el service worker)", async () => {
  const sw = cargarSW({ red: sinRed });
  await sembrar(sw, { marca: hace(0), paginas: ["/uuv/"] });
  assert.equal(await (await disparar(sw, nav("/uuv/"))).respuesta.text(), "pagina /uuv/");
  sw.reloj.ms = AHORA + 7 * DIA;
  assert.equal((await disparar(sw, nav("/uuv/"))).respuesta.status, 503);
});

// ---------- con red ----------

test("o2b · con red la navegación responde la red aunque la marca haya vencido (la caducidad no cambia lo que va a la red)", async () => {
  const sw = cargarSW({ red: async () => respuesta(200, { cuerpo: "<h1>red</h1>" }) });
  await sembrar(sw, { marca: hace(40), paginas: ["/uuv/"] });
  const res = (await disparar(sw, nav("/uuv/"))).respuesta;
  assert.equal(await res.text(), "<h1>red</h1>");
});

test("o2b · el service worker nunca escribe la marca ni crea vtdocs-sesion al leerla", async () => {
  const sw = cargarSW({ red: async () => respuesta(200, { cuerpo: "ok" }) });
  await sembrar(sw, { paginas: ["/_astro/x.css"] });
  await disparar(sw, nav("/uuv/"));
  await disparar(sw, peticion("/_astro/x.css"));
  await disparar(sw, peticion("/uuv/img/a.png"));
  const off = cargarSW({ red: sinRed });
  await sembrar(off, {});
  await disparar(off, nav("/uuv/"));
  await disparar(off, peticion(HW_PAGINA));
  for (const s of [sw, off]) {
    assert.ok(!(await nombres(s)).includes(SESION), "leer la marca no crea la caché");
    assert.ok(!s.caches.puts.some((p) => p.nombre === SESION || new URL(p.url).pathname.startsWith("/__vtdocs/")), "nunca escribe la marca");
    assert.ok(!s.caches.abiertas.includes(SESION), "no abre (crea) vtdocs-sesion si no existe");
  }
});

// ---------- borrar en cuanto se pueda ----------

test("o2b · activate borra las copias vencidas (por tipo) y nunca la base, la marca ni las ajenas", async () => {
  const sw = cargarSW();
  await sembrar(sw, { marca: hace(10), paginas: ["/uuv/"], descarga: ["/uuv/"] });
  await ciclo(sw, "activate");
  assert.deepEqual(await nombres(sw), [DESCARGA, sw.leer("CACHE_BASE"), "otra-app", SESION].sort());
  sw.reloj.ms = AHORA + 25 * DIA;
  await ciclo(sw, "activate");
  assert.deepEqual(await nombres(sw), [sw.leer("CACHE_BASE"), "otra-app", SESION].sort());
});

test("o2b · cachesViejas nunca incluye vtdocs-sesion (la marca no va por versión del service worker)", () => {
  const { leer } = cargarSW();
  const cachesViejas = leer("cachesViejas");
  assert.deepEqual([...cachesViejas(["vtdocs-sesion", "vtdocs-base-0", "vtdocs-paginas-0", "otra-app", leer("CACHE_BASE"), leer("CACHE_PAGINAS")])].sort(), ["vtdocs-base-0", "vtdocs-paginas-0"]);
});

test("o2b · /__vtdocs/sesion no se intercepta (va a la red tal cual)", async () => {
  const sw = cargarSW();
  const { respondio } = await disparar(sw, peticion(CLAVE));
  assert.equal(respondio, false);
});

// ---------- revisión 1 ----------

test("o2b r1 · navegación sin red servida desde la descarga también borra lo visitado vencido", async () => {
  const sw = cargarSW({ red: sinRed });
  await sembrar(sw, { marca: hace(8), paginas: ["/uuv/"], descarga: ["/uuv/software/"] });
  const r = await disparar(sw, nav("/uuv/software/"));
  assert.equal(await r.respuesta.text(), "descarga /uuv/software/", "se sirve la descarga vigente");
  assert.deepEqual(await nombres(sw), [DESCARGA, sw.leer("CACHE_BASE"), "otra-app", SESION].sort(), "las páginas visitadas vencidas se borran aunque se sirva la descarga");
});
