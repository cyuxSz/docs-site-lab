// Lote O2a (descarga para leer sin conexión): la parte de la página. src/lib/descarga.ts pide /descarga.json, guarda
// cada URL que el usuario puede abrir en una caché nueva vtdocs-descarga-<version>-<ms> (más las páginas de hardware
// de D1 por /api/hardware/), escribe una meta dentro de la propia caché y, solo si todo fue bien, borra la descarga
// anterior. Se prueba con dobles de caches, fetch y navigator.storage. src/lib/pwa.ts borra la descarga al cambiar
// de usuario y al salir.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ORIGEN = "https://docs.ejemplo.dev";
const VERSION = "0123456789abcdef";
const AHORA = Date.UTC(2026, 11, 8, 12, 0, 0);
const cargar = () => import("../src/lib/descarga.ts");
const cargarPwa = () => import("../src/lib/pwa.ts");
const abs = (u) => new URL(u, ORIGEN).href;
const ruta = (u) => {
  const x = new URL(u, ORIGEN);
  return x.pathname + x.search;
};

// ---------- dobles ----------

// Cache API de ventana: open/keys/delete/match. `cuotaTras`: el put número n+1 lanza QuotaExceededError.
function cachesFalsas({ cuotaTras = Infinity } = {}) {
  const almacen = new Map();
  const puts = [];
  let total = 0;
  const abrir = (nombre) => {
    if (!almacen.has(nombre)) almacen.set(nombre, new Map());
    const mapa = almacen.get(nombre);
    return {
      async put(req, res) {
        if (total >= cuotaTras) throw new DOMException("Sin espacio", "QuotaExceededError");
        total++;
        const url = abs(typeof req === "string" ? req : req.url);
        puts.push({ nombre, url });
        mapa.set(url, res);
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
    puts,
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

function respuesta(status, { type = "basic", redirected = false, cuerpo = "x", json } = {}) {
  const sinCuerpo = status === 0 || (status >= 300 && status < 400) || status === 204;
  const marcar = (r) => {
    Object.defineProperty(r, "type", { value: type });
    Object.defineProperty(r, "redirected", { value: redirected });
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
  urls: ["/", "/uuv/", "/uuv/software/", "/_astro/a.css", "/pagefind/pagefind.js"],
  hardware: [{ proyecto: "uuv", disciplina: "electronica" }],
};
const HW_INDICE = "/api/hardware/?proyecto=uuv&disciplina=electronica";
const HW = (slug) => `/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=${slug}`;

// fetch falso: `rutas[ruta+consulta]` es una función que devuelve la respuesta (o lanza). Por defecto, 200 con
// "cuerpo <ruta>". Registra cada llamada con la ruta y las opciones.
function fetchFalso(rutas = {}, { lista = LISTA, retraso = 0 } = {}) {
  const llamadas = [];
  let enVuelo = 0;
  let maxEnVuelo = 0;
  const fn = async (entrada, init = {}) => {
    const r = ruta(typeof entrada === "string" ? entrada : entrada.url);
    llamadas.push({ ruta: r, init });
    enVuelo++;
    maxEnVuelo = Math.max(maxEnVuelo, enVuelo);
    try {
      if (retraso) await new Promise((res) => setTimeout(res, retraso));
      if (Object.hasOwn(rutas, r)) return await rutas[r](init);
      if (r === "/descarga.json") return respuesta(200, { json: lista });
      if (r === HW_INDICE) return respuesta(200, { json: { yo: "cyuxSz", editable: false, paginas: [{ slug: "motor", titulo: "Motor" }, { slug: "bateria", titulo: "Batería" }] } });
      if (r === "/auth/me") return respuesta(200, { json: { login: "cyuxSz" } });
      return respuesta(200, { cuerpo: `cuerpo ${r}` });
    } finally {
      enVuelo--;
    }
  };
  return { fn, llamadas, max: () => maxEnVuelo };
}

function storageFalso(valor = true) {
  const llamadas = [];
  return { llamadas, persist: async () => (llamadas.push("persist"), valor) };
}

const deps = (extra = {}) => ({ origen: ORIGEN, ahora: () => AHORA, storage: storageFalso(), ...extra });

const descargasDe = (c) => [...c.almacen.keys()].filter((n) => n.startsWith("vtdocs-descarga-"));
const rutasEn = async (c, nombre) => (await (await c.open(nombre)).keys()).map((r) => ruta(r.url)).sort();

// Descarga anterior completa (con meta) para comprobar que sobrevive a un fallo y desaparece con un éxito.
async function sembrarAnterior(c) {
  const nombre = "vtdocs-descarga-ffffffffffffffff-1700000000000";
  const cache = await c.open(nombre);
  await cache.put("/uuv/", new Response("vieja"));
  await cache.put("/__vtdocs/descarga", new Response(JSON.stringify({ version: "ffffffffffffffff", fecha: "2026-12-01T00:00:00.000Z", bytes: 5, guardadas: 1, omitidas: 0, fallidas: 0, persistente: true })));
  c.puts.length = 0;
  return nombre;
}

function cargarSWEnVm() {
  const ctx = { addEventListener() {}, location: new URL(`${ORIGEN}/sw.js`), caches: {}, URL, Request, Response, Headers };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), ctx);
  return (n) => vm.runInContext(n, ctx);
}

// ---------- constantes compartidas ----------

test("o2a · descarga.ts, pwa.ts y sw.js comparten PREFIJO_DESCARGA y RUTA_LISTA; cabecera y clave de la meta", async () => {
  const d = await cargar();
  const pwa = await cargarPwa();
  assert.equal(d.PREFIJO_DESCARGA, "vtdocs-descarga-");
  assert.equal(d.RUTA_LISTA, "/descarga.json");
  assert.equal(d.CABECERA_DESCARGA, "x-vtdocs-descarga");
  assert.equal(d.CLAVE_META, "/__vtdocs/descarga");
  assert.equal(pwa.PREFIJO_DESCARGA, d.PREFIJO_DESCARGA);
  assert.ok(d.PREFIJO_DESCARGA.startsWith(pwa.PREFIJO_CACHE), "limpiarAlSalir la alcanza por prefijo");
  assert.ok(!d.PREFIJO_DESCARGA.startsWith(pwa.PREFIJO_PAGINAS));
  const sw = cargarSWEnVm();
  assert.equal(sw("PREFIJO_DESCARGA"), d.PREFIJO_DESCARGA);
  assert.equal(sw("RUTA_LISTA"), d.RUTA_LISTA);
});

// ---------- criterio 3: misma lista exacta en la página y en el service worker ----------

test("o2a · esLecturaHardware de descarga.ts coincide con la de sw.js; urlHardware arma la URL exacta", async () => {
  const d = await cargar();
  const sw = cargarSWEnVm();
  const tabla = [
    [HW_INDICE, true],
    [HW("motor"), true],
    ["/api/hardware?proyecto=uuv&disciplina=electronica", false],
    ["/api/hardware/?disciplina=electronica&proyecto=uuv", false],
    ["/api/hardware/?proyecto=uuv&disciplina=electronica&papelera=1", false],
    [`${HW("motor")}&revisiones=1`, false],
    ["/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=Motor", false],
    ["/api/comentarios?proyecto=uuv&disciplina=electronica", false],
    ["https://otro.ejemplo/api/hardware/?proyecto=uuv&disciplina=electronica", false],
  ];
  for (const [u, esperado] of tabla) {
    assert.equal(d.esLecturaHardware(abs(u), ORIGEN), esperado, `descarga.ts ${u}`);
    assert.equal(sw("esLecturaHardware")(abs(u), ORIGEN), esperado, `sw.js ${u}`);
  }
  assert.equal(d.urlHardware("uuv", "electronica"), HW_INDICE);
  assert.equal(d.urlHardware("uuv", "electronica", "motor"), HW("motor"));
});

// ---------- criterio 6: lista y filtro ----------

test("o2a · urlDescargable: mismo origen y nada privado; hardware solo con la lista exacta", async () => {
  const { urlDescargable } = await cargar();
  for (const u of ["/", "/uuv/", "/_astro/a.css", "/vendor/x.js", "/pagefind/pagefind.js", "/uuv/img/a.png", HW_INDICE, HW("motor")]) {
    assert.equal(urlDescargable(abs(u), ORIGEN), true, u);
  }
  for (const u of [
    "/auth/me",
    "/auth/logout",
    "/api/comentarios",
    "/api/archivos/?proyecto=uuv&id=1",
    `${HW("motor")}&revisiones=1`,
    "/admin/",
    "/administrar/",
    "/%61dmin/",
    "/uuv/../api/x",
    "/descarga.json",
    "/__vtdocs/descarga",
    "/sw.js",
    "/manifest.webmanifest",
    "/icono-192.png",
    "/icono-512.png",
    "/icono-maskable-512.png",
    "https://otro.ejemplo/uuv/",
  ]) {
    assert.equal(urlDescargable(abs(u), ORIGEN), false, u);
  }
});

test("o2a · validarLista: forma exacta; descarta URLs no descargables y hardware inválido; lo demás da null", async () => {
  const { validarLista } = await cargar();
  const v = validarLista({
    version: VERSION,
    urls: ["/uuv/", "/auth/me", "/api/comentarios", "https://otro.ejemplo/x", "/admin/", 7, "/_astro/a.css"],
    hardware: [{ proyecto: "uuv", disciplina: "electronica" }, { proyecto: "u v", disciplina: "electronica" }, { proyecto: "uuv", disciplina: "Mecanica" }, null],
  }, ORIGEN);
  assert.ok(v);
  assert.equal(v.version, VERSION);
  assert.deepEqual(v.urls, ["/uuv/", "/_astro/a.css"]);
  assert.deepEqual(v.hardware, [{ proyecto: "uuv", disciplina: "electronica" }]);
  for (const malo of [null, "x", [], {}, { version: "corta", urls: [], hardware: [] }, { version: VERSION.toUpperCase(), urls: [], hardware: [] }, { version: VERSION, urls: "x", hardware: [] }, { version: VERSION, urls: [], hardware: "x" }]) {
    assert.equal(validarLista(malo, ORIGEN), null, JSON.stringify(malo));
  }
});

// ---------- criterio 6: descarga ----------

test("o2a · descargar: guarda páginas, recursos, Pagefind y hardware en vtdocs-descarga-<version>-<ms>, con la meta al final", async () => {
  const { descargar } = await cargar();
  const c = cachesFalsas();
  await c.open("vtdocs-paginas-3");
  await c.open("vtdocs-base-3");
  await c.open("otra-app");
  const f = fetchFalso();
  const r = await descargar(deps({ caches: c, fetch: f.fn }));
  const nombre = `vtdocs-descarga-${VERSION}-${AHORA}`;
  assert.equal(r.estado, "lista");
  assert.equal(r.version, VERSION);
  assert.equal(r.fecha, new Date(AHORA).toISOString());
  assert.deepEqual(descargasDe(c), [nombre]);
  assert.deepEqual(await rutasEn(c, nombre), [...LISTA.urls, HW_INDICE, HW("motor"), HW("bateria"), "/__vtdocs/descarga"].sort());
  assert.equal(new URL(c.puts.at(-1).url).pathname, "/__vtdocs/descarga", "la meta es lo último que se guarda");
  assert.equal(f.llamadas[0].ruta, "/descarga.json", "primero la lista");
  for (const otra of ["vtdocs-paginas-3", "vtdocs-base-3", "otra-app"]) assert.ok(c.almacen.has(otra), `${otra} no se toca`);
  assert.ok(c.puts.every((p) => p.nombre === nombre), "solo se escribe en la caché nueva");
});

test("o2a · descargar pide con same-origin, redirect manual, no-store y la cabecera de descarga; nunca con Authorization", async () => {
  const { descargar } = await cargar();
  const f = fetchFalso();
  await descargar(deps({ caches: cachesFalsas(), fetch: f.fn }));
  const deDescarga = f.llamadas.filter((l) => l.ruta !== "/auth/me");
  assert.ok(deDescarga.length >= LISTA.urls.length + 1);
  for (const { ruta: r, init } of deDescarga) {
    assert.equal(init.credentials, "same-origin", r);
    assert.equal(init.redirect, "manual", r);
    assert.equal(init.cache, "no-store", r);
    const h = new Headers(init.headers);
    assert.equal(h.get("x-vtdocs-descarga"), "1", r);
    assert.equal(h.get("authorization"), null, r);
    assert.ok(!init.method || init.method === "GET", r);
  }
});

test("o2a · 403, 404, 3xx, redirected y respuestas no basic se omiten (no se guardan ni son fatales)", async () => {
  const { descargar } = await cargar();
  const lista = { version: VERSION, urls: ["/a/", "/b/", "/c/", "/d/", "/e/", "/f/", "/ok/"], hardware: [] };
  const f = fetchFalso(
    {
      "/a/": () => respuesta(403),
      "/b/": () => respuesta(404),
      "/c/": () => respuesta(301),
      "/d/": () => respuesta(200, { redirected: true }),
      "/e/": () => respuesta(200, { type: "cors" }),
      "/f/": () => respuesta(0, { type: "opaqueredirect" }),
    },
    { lista },
  );
  const c = cachesFalsas();
  const r = await descargar(deps({ caches: c, fetch: f.fn }));
  assert.equal(r.estado, "lista");
  assert.equal(r.guardadas, 1);
  assert.equal(r.omitidas, 6);
  assert.equal(r.fallidas, 0);
  assert.deepEqual(await rutasEn(c, descargasDe(c)[0]), ["/__vtdocs/descarga", "/ok/"]);
});

// Lote g2-offline: con fallidas ya no se da por «lista»; sin una anterior completa queda como «parcial».
test("o2a · un 5xx cuenta en fallidas y la descarga sigue (queda «parcial»)", async () => {
  const { descargar } = await cargar();
  const lista = { version: VERSION, urls: ["/a/", "/b/"], hardware: [] };
  const f = fetchFalso({ "/a/": () => respuesta(503) }, { lista });
  const c = cachesFalsas();
  const r = await descargar(deps({ caches: c, fetch: f.fn }));
  assert.equal(r.estado, "parcial");
  assert.equal(r.fallidas, 1);
  assert.equal(r.guardadas, 1);
});

// Revisión 1: con sesión vencida la anterior ya no queda (se purga como la purga "todo"; ver o2a-revision1).
test("o2a · sesión vencida: 401 en la lista o en una página, u opaqueredirect con /auth/me 401 → «sesion»; sin descargas", async () => {
  const { descargar } = await cargar();
  const casos = [
    { "/descarga.json": () => respuesta(401) },
    { "/uuv/software/": () => respuesta(401) },
    { "/uuv/software/": () => respuesta(0, { type: "opaqueredirect" }), "/auth/me": () => respuesta(401, { json: { login: null } }) },
    { "/descarga.json": () => respuesta(0, { type: "opaqueredirect" }), "/auth/me": () => respuesta(401, { json: { login: null } }) },
    { [HW("motor")]: () => respuesta(401) },
  ];
  for (const rutas of casos) {
    const c = cachesFalsas();
    await sembrarAnterior(c);
    const f = fetchFalso(rutas);
    const r = await descargar(deps({ caches: c, fetch: f.fn }));
    assert.equal(r.estado, "sesion", Object.keys(rutas).join(" "));
    assert.deepEqual(descargasDe(c), [], "sin restos ni la anterior");
  }
});

test("o2a · opaqueredirect con /auth/me 200 se omite; /auth/me se pide una sola vez", async () => {
  const { descargar } = await cargar();
  const lista = { version: VERSION, urls: ["/a", "/b", "/ok/"], hardware: [] };
  const f = fetchFalso({ "/a": () => respuesta(0, { type: "opaqueredirect" }), "/b": () => respuesta(0, { type: "opaqueredirect" }) }, { lista });
  const r = await descargar(deps({ caches: cachesFalsas(), fetch: f.fn }));
  assert.equal(r.estado, "lista");
  assert.equal(r.omitidas, 2);
  const me = f.llamadas.filter((l) => l.ruta === "/auth/me");
  assert.equal(me.length, 1);
  assert.equal(new Headers(me[0].init.headers).get("x-vtdocs-descarga"), null, "/auth/me no lleva la cabecera de descarga");
});

test("o2a · sin red (fetch lanza) → «red»; sin espacio (QuotaExceededError) → «espacio»; lista mala o no 200 → «fallo»; sin restos", async () => {
  const { descargar } = await cargar();
  const lanza = () => {
    throw new TypeError("Failed to fetch");
  };
  const casos = [
    [{ "/descarga.json": lanza }, {}, "red"],
    [{ "/uuv/software/": lanza }, {}, "red"],
    [{}, { cuotaTras: 2 }, "espacio"],
    [{ "/descarga.json": () => respuesta(200, { cuerpo: "no es json" }) }, {}, "fallo"],
    [{ "/descarga.json": () => respuesta(200, { json: { version: "x", urls: [], hardware: [] } }) }, {}, "fallo"],
    [{ "/descarga.json": () => respuesta(500) }, {}, "fallo"],
    [{ "/descarga.json": () => respuesta(404) }, {}, "fallo"],
  ];
  for (const [rutas, opc, esperado] of casos) {
    const c = cachesFalsas(opc);
    const anterior = await sembrarAnterior(c);
    const r = await descargar(deps({ caches: c, fetch: fetchFalso(rutas).fn }));
    assert.equal(r.estado, esperado, `${Object.keys(rutas).join(" ")} ${JSON.stringify(opc)}`);
    assert.deepEqual(descargasDe(c), [anterior], `${esperado}: sin restos y la anterior intacta`);
  }
});

test("o2a · sin Cache API devuelve «fallo» sin pedir nada; descargar nunca lanza", async () => {
  const { descargar } = await cargar();
  const f = fetchFalso();
  const r = await descargar(deps({ caches: undefined, fetch: f.fn }));
  assert.equal(r.estado, "fallo");
  assert.equal(f.llamadas.length, 0);
  const rota = { keys: () => Promise.reject(new Error("x")), open: () => Promise.reject(new Error("x")), delete: () => Promise.reject(new Error("x")) };
  const r2 = await descargar(deps({ caches: rota, fetch: f.fn }));
  assert.equal(typeof r2.estado, "string");
  assert.notEqual(r2.estado, "lista");
});

test("o2a · hardware: índice y páginas con slug válido; un índice 403 se omite; nunca papelera ni revisiones", async () => {
  const { descargar } = await cargar();
  const lista = { version: VERSION, urls: [], hardware: [{ proyecto: "uuv", disciplina: "electronica" }, { proyecto: "uuv", disciplina: "mecanica" }] };
  const f = fetchFalso(
    {
      [HW_INDICE]: () => respuesta(200, { json: { paginas: [{ slug: "motor" }, { slug: "../x" }, { slug: "Malo" }, { slug: 3 }, {}, { slug: "bateria" }] } }),
      "/api/hardware/?proyecto=uuv&disciplina=mecanica": () => respuesta(403),
    },
    { lista },
  );
  const c = cachesFalsas();
  const r = await descargar(deps({ caches: c, fetch: f.fn }));
  assert.equal(r.estado, "lista");
  assert.deepEqual(await rutasEn(c, descargasDe(c)[0]), ["/__vtdocs/descarga", HW("bateria"), HW("motor"), HW_INDICE].sort());
  const pedidas = f.llamadas.map((l) => l.ruta).filter((x) => x.startsWith("/api/"));
  assert.deepEqual(pedidas.sort(), [HW_INDICE, "/api/hardware/?proyecto=uuv&disciplina=mecanica", HW("motor"), HW("bateria")].sort());
  assert.ok(!f.llamadas.some((l) => /papelera|revisiones/.test(l.ruta)));
});

test("o2a · una lista con rutas privadas o de otro origen no hace pedirlas", async () => {
  const { descargar } = await cargar();
  const lista = { version: VERSION, urls: ["/uuv/", "/auth/me", "/auth/logout", "/api/comentarios", "/admin/", "/descarga.json", "/__vtdocs/descarga", "https://otro.ejemplo/x", "//otro.ejemplo/y"], hardware: [] };
  const f = fetchFalso({}, { lista });
  const r = await descargar(deps({ caches: cachesFalsas(), fetch: f.fn }));
  assert.equal(r.estado, "lista");
  assert.deepEqual(f.llamadas.map((l) => l.ruta), ["/descarga.json", "/uuv/"]);
});

test("o2a · como mucho `concurrencia` peticiones a la vez", async () => {
  const { descargar } = await cargar();
  const lista = { version: VERSION, urls: Array.from({ length: 12 }, (_, i) => `/p${i}/`), hardware: [] };
  const f = fetchFalso({}, { lista, retraso: 5 });
  const r = await descargar(deps({ caches: cachesFalsas(), fetch: f.fn, concurrencia: 3 }));
  assert.equal(r.estado, "lista");
  assert.ok(f.max() <= 3, `máximo en vuelo: ${f.max()}`);
  assert.ok(f.max() > 1, "en paralelo");
});

test("o2a · alAvanzar: hechas sube hasta total (que crece con las páginas de hardware); si el callback lanza, sigue", async () => {
  const { descargar } = await cargar();
  const avances = [];
  const r = await descargar(deps({ caches: cachesFalsas(), fetch: fetchFalso().fn, alAvanzar: (a) => avances.push({ ...a }) }));
  assert.equal(r.estado, "lista");
  assert.ok(avances.length >= LISTA.urls.length);
  for (let i = 1; i < avances.length; i++) assert.ok(avances[i].hechas >= avances[i - 1].hechas);
  for (const a of avances) assert.ok(a.hechas <= a.total);
  assert.deepEqual(avances.at(-1), { hechas: LISTA.urls.length + 3, total: LISTA.urls.length + 3 });
  const r2 = await descargar(deps({ caches: cachesFalsas(), fetch: fetchFalso().fn, alAvanzar: () => { throw new Error("ui"); } }));
  assert.equal(r2.estado, "lista");
});

test("o2a · navigator.storage.persist() antes de guardar; sin él o si falla, sigue y persistente es false", async () => {
  const { descargar } = await cargar();
  const orden = [];
  const c = cachesFalsas();
  const abrir = c.open;
  c.open = async (n) => {
    const cache = await abrir(n);
    const put = cache.put;
    cache.put = async (...a) => (orden.push("put"), put(...a));
    return cache;
  };
  const r = await descargar(deps({ caches: c, fetch: fetchFalso().fn, storage: { persist: async () => (orden.push("persist"), true) } }));
  assert.equal(r.persistente, true);
  assert.equal(orden[0], "persist");
  for (const storage of [undefined, {}, { persist: async () => false }, { persist: () => Promise.reject(new Error("x")) }, { persist() { throw new Error("x"); } }]) {
    const r2 = await descargar(deps({ caches: cachesFalsas(), fetch: fetchFalso().fn, storage }));
    assert.equal(r2.estado, "lista");
    assert.equal(r2.persistente, false);
  }
});

test("o2a · al terminar bien borra las descargas anteriores (también de la misma versión); otra versión deja una sola", async () => {
  const { descargar } = await cargar();
  const c = cachesFalsas();
  const vieja = await sembrarAnterior(c);
  await c.open(`vtdocs-descarga-${VERSION}-1700000000001`);
  let t = AHORA;
  const r = await descargar(deps({ caches: c, fetch: fetchFalso().fn, ahora: () => t }));
  assert.equal(r.estado, "lista");
  assert.deepEqual(descargasDe(c), [`vtdocs-descarga-${VERSION}-${AHORA}`]);
  assert.ok(!c.almacen.has(vieja));
  t = AHORA + 1000;
  const otra = { ...LISTA, version: "fedcba9876543210" };
  const r2 = await descargar(deps({ caches: c, fetch: fetchFalso({}, { lista: otra }).fn, ahora: () => t }));
  assert.equal(r2.version, "fedcba9876543210");
  assert.deepEqual(descargasDe(c), [`vtdocs-descarga-fedcba9876543210-${AHORA + 1000}`]);
});

test("o2a · si se sale durante la descarga (la caché desaparece), devuelve «cancelada» y no la vuelve a crear", async () => {
  const { descargar } = await cargar();
  const c = cachesFalsas();
  const f = fetchFalso({
    "/uuv/software/": async () => {
      for (const n of await c.keys()) if (n.startsWith("vtdocs-")) await c.delete(n);
      return respuesta(200);
    },
  });
  const r = await descargar(deps({ caches: c, fetch: f.fn }));
  assert.equal(r.estado, "cancelada");
  assert.deepEqual(descargasDe(c), []);
});

// ---------- criterio 8: meta, lectura y borrado ----------

test("o2a · la meta: versión, fecha, bytes de los cuerpos, contadores y persistente; leerDescarga la devuelve", async () => {
  const { descargar, leerDescarga } = await cargar();
  const lista = { version: VERSION, urls: ["/a/", "/b/", "/x/"], hardware: [] };
  const f = fetchFalso({ "/a/": () => respuesta(200, { cuerpo: "12345" }), "/b/": () => respuesta(200, { cuerpo: "áé" }), "/x/": () => respuesta(404) }, { lista });
  const c = cachesFalsas();
  const r = await descargar(deps({ caches: c, fetch: f.fn }));
  const meta = { version: VERSION, fecha: new Date(AHORA).toISOString(), bytes: 5 + 4, guardadas: 2, paginas: 2, omitidas: 1, fallidas: 0, persistente: true };
  assert.deepEqual(r, { estado: "lista", ...meta });
  const guardada = await (await c.open(`vtdocs-descarga-${VERSION}-${AHORA}`)).match("/__vtdocs/descarga");
  assert.deepEqual(await guardada.json(), meta);
  assert.deepEqual(await leerDescarga(c), meta);
});

test("o2a · leerDescarga: la completa más reciente; ignora las que no tienen meta; null sin descarga, sin Cache API o si falla", async () => {
  const { leerDescarga } = await cargar();
  const c = cachesFalsas();
  assert.equal(await leerDescarga(c), null);
  await sembrarAnterior(c);
  const nueva = await c.open(`vtdocs-descarga-${VERSION}-${AHORA}`);
  await nueva.put("/__vtdocs/descarga", new Response(JSON.stringify({ version: VERSION, fecha: "2026-12-08T12:00:00.000Z", bytes: 9, guardadas: 2, omitidas: 0, fallidas: 0, persistente: false })));
  const parcial = await c.open(`vtdocs-descarga-aaaaaaaaaaaaaaaa-${AHORA + 5}`);
  await parcial.put("/uuv/", new Response("a medias"));
  await c.open("vtdocs-paginas-3");
  assert.equal((await leerDescarga(c)).version, VERSION);
  assert.equal(await leerDescarga(undefined), null);
  assert.equal(await leerDescarga({ keys: () => Promise.reject(new Error("x")) }), null);
});

test("o2a · borrarDescarga borra todas las vtdocs-descarga-* y nada más; nunca lanza", async () => {
  const { borrarDescarga } = await cargar();
  const c = cachesFalsas();
  for (const n of ["vtdocs-descarga-a-1", "vtdocs-descarga-b-2", "vtdocs-paginas-3", "vtdocs-base-3", "otra-app"]) await c.open(n);
  await borrarDescarga(c);
  assert.deepEqual([...c.almacen.keys()].sort(), ["otra-app", "vtdocs-base-3", "vtdocs-paginas-3"]);
  await borrarDescarga(undefined);
  await borrarDescarga({ keys: () => Promise.reject(new Error("x")) });
});

// ---------- criterio 7: limpieza en pwa.ts ----------

function almacenFalso(inicial = {}) {
  const m = new Map(Object.entries(inicial));
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
}

test("o2a · comprobarUsuario con otro usuario borra también la descarga (no la base ni las ajenas)", async () => {
  const { comprobarUsuario } = await cargarPwa();
  const c = cachesFalsas();
  for (const n of ["vtdocs-base-3", "vtdocs-paginas-3", `vtdocs-descarga-${VERSION}-${AHORA}`, "otra-app"]) await c.open(n);
  const almacen = almacenFalso({ "vtdocs-usuario": "ana" });
  assert.equal(await comprobarUsuario("luis", { caches: c, almacen }), true);
  assert.deepEqual([...c.almacen.keys()].sort(), ["otra-app", "vtdocs-base-3"]);
  // El mismo usuario no borra nada.
  await c.open(`vtdocs-descarga-${VERSION}-${AHORA}`);
  assert.equal(await comprobarUsuario("LUIS", { caches: c, almacen }), false);
  assert.ok(c.almacen.has(`vtdocs-descarga-${VERSION}-${AHORA}`));
});

test("o2a · limpiarAlSalir borra también la descarga", async () => {
  const { limpiarAlSalir } = await cargarPwa();
  const c = cachesFalsas();
  for (const n of ["vtdocs-base-3", "vtdocs-paginas-3", `vtdocs-descarga-${VERSION}-${AHORA}`, "otra-app"]) await c.open(n);
  await limpiarAlSalir({ caches: c, almacen: almacenFalso(), nav: {} });
  assert.deepEqual([...c.almacen.keys()], ["otra-app"]);
});
