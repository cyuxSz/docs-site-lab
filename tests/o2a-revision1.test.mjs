// Lote O2a, revisión 1 (hallazgos de seguridad-alta y seguridad-alta-2):
// - descargar() con sesión vencida purga lo mismo que la purga "todo" del service worker (todas las vtdocs-descarga-* y
//   vtdocs-paginas-*), porque el service worker no ve ese 401 (las peticiones llevan x-vtdocs-descarga).
// - tools/lista-descarga.mjs: un segmento que empieza por "." queda fuera siempre, también dentro de _astro/.
// - «Salir» en otra pestaña durante la descarga: si el marcador de sesión (vtdocs-usuario) cambia o desaparece antes de
//   escribir la meta, la caché nueva se borra y el resultado es «cancelada».
// - public/sw.js: un 403/404 del índice de hardware de una disciplina borra también sus páginas (&pagina=…) de la descarga.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import vm from "node:vm";
import { DEMO } from "./fixtures/acceso-demo.mjs";

const ORIGEN = "https://docs.ejemplo.dev";
const VERSION = "0123456789abcdef";
const AHORA = Date.UTC(2026, 11, 8, 12, 0, 0);
const abs = (u) => new URL(u, ORIGEN).href;
const ruta = (u) => {
  const x = new URL(u, ORIGEN);
  return x.pathname + x.search;
};

// ---------- dobles (los mismos que o2a-descarga-cliente) ----------

function cachesFalsas() {
  const almacen = new Map();
  const abrir = (nombre) => {
    if (!almacen.has(nombre)) almacen.set(nombre, new Map());
    const mapa = almacen.get(nombre);
    return {
      async put(req, res) {
        mapa.set(abs(typeof req === "string" ? req : req.url), res);
      },
      async match(req) {
        const r = mapa.get(abs(typeof req === "string" ? req : req.url));
        return r ? r.clone() : undefined;
      },
      async keys() {
        return [...mapa.keys()].map((url) => new Request(url));
      },
      async delete(req) {
        return mapa.delete(abs(typeof req === "string" ? req : req.url));
      },
    };
  };
  return {
    almacen,
    async open(n) {
      return abrir(n);
    },
    async has(n) {
      return almacen.has(n);
    },
    async keys() {
      return [...almacen.keys()];
    },
    async delete(n) {
      return almacen.delete(n);
    },
    async match(req) {
      for (const m of almacen.values()) {
        const r = m.get(abs(typeof req === "string" ? req : req.url));
        if (r) return r.clone();
      }
      return undefined;
    },
  };
}

function respuesta(status, { type = "basic", redirected = false, cuerpo = "x", json, url } = {}) {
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
  const body = json !== undefined ? JSON.stringify(json) : cuerpo;
  return marcar(new Response(sinCuerpo ? null : body, { status: status === 0 ? 200 : status, headers: json !== undefined ? { "content-type": "application/json" } : {} }));
}

const LISTA = {
  version: VERSION,
  urls: ["/", "/uuv/", "/uuv/software/", "/_astro/a.css"],
  hardware: [{ proyecto: "uuv", disciplina: "electronica" }],
};
const HW_INDICE = "/api/hardware/?proyecto=uuv&disciplina=electronica";
const HW = (slug, proyecto = "uuv", disciplina = "electronica") => `/api/hardware/?proyecto=${proyecto}&disciplina=${disciplina}&pagina=${slug}`;

function fetchFalso(rutas = {}) {
  return async (entrada) => {
    const r = ruta(typeof entrada === "string" ? entrada : entrada.url);
    if (Object.hasOwn(rutas, r)) return await rutas[r]();
    if (r === "/descarga.json") return respuesta(200, { json: LISTA });
    if (r === HW_INDICE) return respuesta(200, { json: { yo: "cyuxSz", editable: false, paginas: [{ slug: "motor", titulo: "Motor" }] } });
    if (r === "/auth/me") return respuesta(200, { json: { login: "cyuxSz" } });
    return respuesta(200, { cuerpo: `cuerpo ${r}` });
  };
}

function almacenFalso(inicial = { "vtdocs-usuario": "cyuxSz" }) {
  const datos = new Map(Object.entries(inicial));
  return {
    datos,
    getItem: (k) => (datos.has(k) ? datos.get(k) : null),
    setItem: (k, v) => void datos.set(k, String(v)),
    removeItem: (k) => void datos.delete(k),
  };
}

const deps = (extra = {}) => ({ origen: ORIGEN, ahora: () => AHORA, storage: { persist: async () => true }, almacen: almacenFalso(), ...extra });
const descargasDe = (c) => [...c.almacen.keys()].filter((n) => n.startsWith("vtdocs-descarga-"));

const ANTERIOR = "vtdocs-descarga-ffffffffffffffff-1700000000000";
const OTRA_ANTERIOR = "vtdocs-descarga-eeeeeeeeeeeeeeee-1600000000000";

// Dos descargas anteriores, páginas visitadas de dos versiones del service worker, la base y una caché ajena.
async function sembrarTodo(c) {
  for (const n of [ANTERIOR, OTRA_ANTERIOR]) {
    const cache = await c.open(n);
    await cache.put("/uuv/", new Response("vieja"));
    await cache.put("/__vtdocs/descarga", new Response(JSON.stringify({ version: n.slice(16, 32), fecha: "2026-12-01T00:00:00.000Z", bytes: 5, guardadas: 1, omitidas: 0, fallidas: 0, persistente: true })));
  }
  await (await c.open("vtdocs-paginas-3")).put("/uuv/", new Response("visitada"));
  await (await c.open("vtdocs-paginas-2")).put("/uuv/", new Response("visitada vieja"));
  await (await c.open("vtdocs-base-3")).put("/sin-conexion/", new Response("sin conexión"));
  await (await c.open("otra-app")).put("/x", new Response("ajena"));
}

// ---------- criterio 11: sesión vencida en la descarga = purga "todo" ----------

test("o2a r1 · sesión vencida en descargar(): borra todas las descargas y todas las vtdocs-paginas-*; la base y las ajenas quedan", async () => {
  const { descargar } = await import("../src/lib/descarga.ts");
  const casos = [
    { "/descarga.json": () => respuesta(401) },
    { "/descarga.json": () => respuesta(0, { type: "opaqueredirect" }), "/auth/me": () => respuesta(401, { json: { login: null } }) },
    { "/uuv/software/": () => respuesta(401) },
    { "/uuv/software/": () => respuesta(0, { type: "opaqueredirect" }), "/auth/me": () => respuesta(401, { json: { login: null } }) },
    { [HW_INDICE]: () => respuesta(401) },
    { [HW("motor")]: () => respuesta(401) },
  ];
  for (const rutas of casos) {
    const etiqueta = Object.keys(rutas).join(" ");
    const c = cachesFalsas();
    await sembrarTodo(c);
    const r = await descargar(deps({ caches: c, fetch: fetchFalso(rutas) }));
    assert.equal(r.estado, "sesion", etiqueta);
    const quedan = [...c.almacen.keys()].sort();
    assert.deepEqual(quedan, ["otra-app", "vtdocs-base-3"], `${etiqueta}: solo la base y la ajena`);
    assert.ok(await (await c.open("vtdocs-base-3")).match("/sin-conexion/"), etiqueta);
  }
});

test("o2a r1 · sin sesión vencida (fallo, red, opaqueredirect con /auth/me 200) no se purgan las páginas ni las descargas anteriores", async () => {
  const { descargar } = await import("../src/lib/descarga.ts");
  const casos = [
    [{ "/descarga.json": () => respuesta(500) }, "fallo"],
    [
      {
        "/descarga.json": async () => {
          throw new TypeError("Failed to fetch");
        },
      },
      "red",
    ],
    [{ "/descarga.json": () => respuesta(0, { type: "opaqueredirect" }), "/auth/me": () => respuesta(200, { json: { login: "cyuxSz" } }) }, "fallo"],
  ];
  for (const [rutas, estado] of casos) {
    const c = cachesFalsas();
    await sembrarTodo(c);
    const r = await descargar(deps({ caches: c, fetch: fetchFalso(rutas) }));
    assert.equal(r.estado, estado);
    assert.deepEqual([...c.almacen.keys()].sort(), ["otra-app", "vtdocs-base-3", "vtdocs-paginas-2", "vtdocs-paginas-3", OTRA_ANTERIOR, ANTERIOR].sort(), estado);
  }
});

test("o2a r1 · sesión vencida: si borrar una caché lanza, descargar() no lanza, devuelve «sesion» e intenta las demás", async () => {
  const { descargar } = await import("../src/lib/descarga.ts");
  const c = cachesFalsas();
  await sembrarTodo(c);
  const borrar = c.delete.bind(c);
  c.delete = async (n) => {
    if (n === ANTERIOR) throw new Error("no se pudo");
    return borrar(n);
  };
  const r = await descargar(deps({ caches: c, fetch: fetchFalso({ "/descarga.json": () => respuesta(401) }) }));
  assert.equal(r.estado, "sesion");
  for (const n of [OTRA_ANTERIOR, "vtdocs-paginas-2", "vtdocs-paginas-3"]) assert.ok(!c.almacen.has(n), n);
});

// ---------- criterio 13: «Salir» en otra pestaña durante la descarga ----------

test("o2a r1 · si el marcador de sesión desaparece o cambia durante la descarga, la caché nueva no queda y el resultado es «cancelada»", async () => {
  const { descargar } = await import("../src/lib/descarga.ts");
  const { CLAVE_USUARIO } = await import("../src/lib/pwa.ts");
  assert.equal(CLAVE_USUARIO, "vtdocs-usuario");
  for (const cambio of [(a) => a.removeItem(CLAVE_USUARIO), (a) => a.setItem(CLAVE_USUARIO, "otra-persona")]) {
    const c = cachesFalsas();
    const almacen = almacenFalso();
    // La otra pestaña sale (o entra otra persona) después de que la purga ya pasó: la caché nueva sigue existiendo.
    const fetch = fetchFalso({
      "/uuv/software/": async () => {
        cambio(almacen);
        return respuesta(200);
      },
    });
    const r = await descargar(deps({ caches: c, fetch, almacen }));
    assert.equal(r.estado, "cancelada");
    assert.deepEqual(descargasDe(c), [], "sin caché nueva");
  }
});

test("o2a r1 · el marcador de sesión puede darse como función (acceso perezoso); sin cambios la descarga termina «lista»", async () => {
  const { descargar } = await import("../src/lib/descarga.ts");
  const c = cachesFalsas();
  const almacen = almacenFalso();
  const r = await descargar(deps({ caches: c, fetch: fetchFalso(), almacen: () => almacen }));
  assert.equal(r.estado, "lista");
  assert.equal(descargasDe(c).length, 1);
});

test("o2a r1 · marcador quitado como función: también «cancelada»", async () => {
  const { descargar } = await import("../src/lib/descarga.ts");
  const c = cachesFalsas();
  const almacen = almacenFalso();
  const fetch = fetchFalso({
    "/uuv/": async () => {
      almacen.removeItem("vtdocs-usuario");
      return respuesta(200);
    },
  });
  const r = await descargar(deps({ caches: c, fetch, almacen: () => almacen }));
  assert.equal(r.estado, "cancelada");
  assert.deepEqual(descargasDe(c), []);
});

// ---------- criterio 12: ocultos dentro de _astro/ ----------

test("o2a r1 · generarLista: un segmento que empieza por «.» queda fuera también dentro de _astro/; _astro/_x sigue entrando", async () => {
  const { generarLista } = await import("../tools/lista-descarga.mjs");
  const dir = mkdtempSync(join(tmpdir(), "o2a-r1-dist-"));
  const archivos = {
    "index.html": "<h1>Portada</h1>",
    "_astro/Base.abc.css": "body{}",
    "_astro/_chunk.abc.js": "1",
    "_astro/sub/_otro.js": "2",
    "_astro/.oculto.js": "x",
    "_astro/.carpeta/a.js": "x",
    "_astro/sub/.env": "x",
    "_astro/sub/.git/config": "x",
  };
  try {
    for (const [rel, contenido] of Object.entries(archivos)) {
      const r = join(dir, ...rel.split("/"));
      mkdirSync(dirname(r), { recursive: true });
      writeFileSync(r, contenido);
    }
    const { urls } = generarLista(dir, { restringidos: DEMO });
    assert.deepEqual(urls, ["/", "/_astro/Base.abc.css", "/_astro/_chunk.abc.js", "/_astro/sub/_otro.js"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- criterio 14: 403/404 del índice de hardware ----------

const RUTA_SW = new URL("../public/sw.js", import.meta.url);
const DESCARGA = "vtdocs-descarga-0123456789abcdef-1796700000000";
const DESCARGA_VIEJA = "vtdocs-descarga-ffffffffffffffff-1700000000000";

class RequestSW extends Request {
  constructor(entrada, init) {
    super(typeof entrada === "string" ? new URL(entrada, ORIGEN).href : entrada, init);
  }
}

function peticion(url, { method = "GET", mode = "cors", headers = {} } = {}) {
  return { url: new URL(url, ORIGEN).href, method, mode, headers: new Headers(headers), destination: mode === "navigate" ? "document" : "" };
}

function cargarSW({ red }) {
  assert.ok(existsSync(RUTA_SW), "falta public/sw.js");
  const manejadores = {};
  const caches = cachesFalsas();
  const ctx = {
    console,
    URL,
    Request: RequestSW,
    Response,
    Headers,
    setTimeout,
    clearTimeout,
    location: new URL(`${ORIGEN}/sw.js`),
    caches,
    fetch: async (entrada) => red(typeof entrada === "string" ? peticion(entrada) : entrada),
    addEventListener(tipo, fn) {
      manejadores[tipo] = fn;
    },
    skipWaiting() {},
    clients: { async claim() {}, async matchAll() { return []; } },
    registration: { scope: `${ORIGEN}/` },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(RUTA_SW, "utf8"), ctx, { filename: "sw.js" });
  return { manejadores, caches, leer: (n) => vm.runInContext(n, ctx) };
}

async function disparar(sw, req) {
  let prometida = null;
  const pendientes = [];
  sw.manejadores.fetch({
    request: req,
    clientId: "",
    respondWith(p) {
      prometida = Promise.resolve(p);
    },
    waitUntil(p) {
      pendientes.push(Promise.resolve(p).catch(() => {}));
    },
  });
  const res = prometida ? await prometida : null;
  await Promise.all(pendientes);
  await new Promise((r) => setTimeout(r, 0));
  await Promise.all(pendientes);
  return res;
}

const MISMAS = [HW_INDICE, HW("motor"), HW("bateria")];
const OTRAS = [
  "/api/hardware/?proyecto=uuv&disciplina=mecanica",
  HW("motor", "uuv", "mecanica"),
  HW("motor", "uuv2", "electronica"),
  HW("motor", "uuv", "electronica-2"),
  "/api/hardware/?proyecto=uuv2&disciplina=electronica",
  "/uuv/electronica/",
];

async function sembrarHardware(sw) {
  for (const nombre of [DESCARGA, DESCARGA_VIEJA]) {
    const d = await sw.caches.open(nombre);
    for (const r of [...MISMAS, ...OTRAS]) await d.put(peticion(r), new Response(`descarga ${r}`));
  }
  await (await sw.caches.open(sw.leer("CACHE_PAGINAS"))).put(peticion("/uuv/electronica/"), new Response("pagina"));
}

test("o2a r1 · índice de hardware con 403 o 404: borra el índice y todas sus &pagina= de cada descarga; lo demás queda", async () => {
  for (const status of [403, 404]) {
    const sw = cargarSW({ red: async () => respuesta(status) });
    await sembrarHardware(sw);
    const res = await disparar(sw, peticion(HW_INDICE));
    assert.equal(res.status, status);
    for (const nombre of [DESCARGA, DESCARGA_VIEJA]) {
      const d = await sw.caches.open(nombre);
      for (const r of MISMAS) assert.equal(await d.match(peticion(r)), undefined, `${status} ${nombre} ${r} debe borrarse`);
      for (const r of OTRAS) assert.ok(await d.match(peticion(r)), `${status} ${nombre} ${r} debe quedar`);
    }
    assert.ok(await (await sw.caches.open(sw.leer("CACHE_PAGINAS"))).match(peticion("/uuv/electronica/")), String(status));
  }
});

test("o2a r1 · página de hardware con 403 o 404: sigue borrando solo esa URL (no el índice ni otras páginas)", async () => {
  for (const status of [403, 404]) {
    const sw = cargarSW({ red: async () => respuesta(status) });
    await sembrarHardware(sw);
    await disparar(sw, peticion(HW("motor")));
    for (const nombre of [DESCARGA, DESCARGA_VIEJA]) {
      const d = await sw.caches.open(nombre);
      assert.equal(await d.match(peticion(HW("motor"))), undefined, `${status} ${nombre}`);
      for (const r of [HW_INDICE, HW("bateria"), ...OTRAS]) assert.ok(await d.match(peticion(r)), `${status} ${nombre} ${r}`);
    }
  }
});
