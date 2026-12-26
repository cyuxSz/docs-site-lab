// Lote «g2-offline»: cinco hallazgos de la revisión externa del PR de integración G2 sobre lo que funciona sin conexión.
// 1. src/lib/descarga.ts: con archivos fallidos (5xx) la descarga no se da por «lista» ni sustituye a una anterior
//    completa; si no hay anterior completa queda como «parcial» y la página dice cuántos archivos fallaron.
// 2. src/lib/descarga.ts: el cierre va dentro de navigator.locks ("vtdocs-descarga-commit") y solo borra copias más
//    antiguas que la propia, para que dos pestañas que terminan a la vez no se borren entre sí.
// 3. public/sw.js: copiaVigente sirve la copia más reciente entre lo visitado y la descarga (cabecera Date).
// 4. src/lib/pwa.ts: esperarUsuarioComprobado deja al editor esperar a comprobarUsuario antes de abrir el almacén de
//    borradores, para que el borrado por usuario nuevo no le cierre el almacén recién abierto.
// 5. src/lib/borradores-cola.ts: el tope MAX_INTENTOS se compara con `intentosServidor` (solo sube con respuesta del
//    servidor); `intentos` sigue contando todo para la espera.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import { sinComentarios } from "./fixtures/sin-comentarios.mjs";
import { BD, borrador as borradorIdb, idbFalsa, almacenFalso, cachesFalsas as cachesSoloNombres } from "./fixtures/o4b-dobles.mjs";

const ORIGEN = "https://docs.ejemplo.dev";
const VERSION = "0123456789abcdef";
const AHORA = Date.UTC(2026, 11, 8, 12, 0, 0);
const DIA = 864e5;
const abs = (u) => new URL(u, ORIGEN).href;
const ruta = (u) => {
  const x = new URL(u, ORIGEN);
  return x.pathname + x.search;
};
const pausa = (ms = 0) => new Promise((r) => setTimeout(r, ms));
// Gana `p` si termina antes de `ms`; si no, el valor "pendiente".
const antesDe = (p, ms) => Promise.race([p, pausa(ms).then(() => "pendiente")]);

// =====================================================================================================================
// 1 y 2 · descarga
// =====================================================================================================================

const descarga = () => import("../src/lib/descarga.ts");
const pagina = () => import("../src/lib/leer-sin-conexion.ts");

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
  };
}

function respuesta(status, { json, cuerpo = "x" } = {}) {
  const marcar = (r) => {
    Object.defineProperty(r, "type", { value: "basic" });
    Object.defineProperty(r, "redirected", { value: false });
    const clonar = r.clone.bind(r);
    Object.defineProperty(r, "clone", { value: () => marcar(clonar()) });
    return r;
  };
  return marcar(new Response(json !== undefined ? JSON.stringify(json) : cuerpo, { status, headers: json !== undefined ? { "content-type": "application/json" } : {} }));
}

// fetch falso: `rutas[ruta]` da la respuesta; por defecto /descarga.json da `lista` y lo demás 200.
function fetchFalso(rutas = {}, lista) {
  return async (entrada) => {
    const r = ruta(typeof entrada === "string" ? entrada : entrada.url);
    if (Object.hasOwn(rutas, r)) return rutas[r]();
    if (r === "/descarga.json") return respuesta(200, { json: lista });
    if (r === "/auth/me") return respuesta(200, { json: { login: "cyuxSz" } });
    return respuesta(200, { cuerpo: `cuerpo ${r}` });
  };
}

const LISTA = { version: VERSION, urls: ["/a/", "/b/", "/c/"], hardware: [] };
const todas503 = Object.fromEntries(LISTA.urls.map((u) => [u, () => respuesta(503)]));
const depsDescarga = (extra = {}) => ({ origen: ORIGEN, ahora: () => AHORA, storage: { persist: async () => true }, almacen: null, ...extra });
const descargasDe = (c) => [...c.almacen.keys()].filter((n) => n.startsWith("vtdocs-descarga-")).sort();
const NUEVA = `vtdocs-descarga-${VERSION}-${AHORA}`;
const ANTERIOR = "vtdocs-descarga-ffffffffffffffff-1700000000000";
const metaAnterior = (extra = {}) => ({ version: "ffffffffffffffff", fecha: "2026-12-01T00:00:00.000Z", bytes: 5, guardadas: 1, paginas: 1, omitidas: 0, fallidas: 0, persistente: true, ...extra });

async function sembrarDescarga(c, nombre = ANTERIOR, meta = metaAnterior()) {
  const cache = await c.open(nombre);
  await cache.put("/uuv/", new Response("vieja"));
  if (meta) await cache.put("/__vtdocs/descarga", new Response(JSON.stringify(meta)));
  return nombre;
}

const textoDe = async (c, nombre, url) => (await (await c.open(nombre)).match(url))?.text();

// ---------- 1 · descarga con fallidas ----------

test("g2-offline · 1 · todo da 503 salvo la lista: no es «lista», la copia anterior sigue entera y la nueva (vacía) no queda", async () => {
  const { descargar, leerDescarga } = await descarga();
  const c = cachesFalsas();
  await sembrarDescarga(c);
  const r = await descargar(depsDescarga({ caches: c, fetch: fetchFalso(todas503, LISTA) }));
  assert.equal(r.estado, "fallo", "sin ninguna página guardada es un fallo");
  assert.deepEqual(descargasDe(c), [ANTERIOR], "la anterior no se borra y la nueva se descarta");
  assert.equal(await textoDe(c, ANTERIOR, "/uuv/"), "vieja");
  assert.equal((await leerDescarga(c))?.version, "ffffffffffffffff");
});

test("g2-offline · 1 · todo da 503 y no había descarga: «fallo» y no queda ninguna caché de descarga", async () => {
  const { descargar } = await descarga();
  const c = cachesFalsas();
  const r = await descargar(depsDescarga({ caches: c, fetch: fetchFalso(todas503, LISTA) }));
  assert.equal(r.estado, "fallo");
  assert.deepEqual(descargasDe(c), []);
});

test("g2-offline · 1 · algún 503 con una descarga anterior completa: «incompleta» con el número de fallidas; se conserva la anterior y se descarta la nueva", async () => {
  const { descargar, leerDescarga } = await descarga();
  const c = cachesFalsas();
  await sembrarDescarga(c);
  const r = await descargar(depsDescarga({ caches: c, fetch: fetchFalso({ "/a/": () => respuesta(503), "/b/": () => respuesta(500) }, LISTA) }));
  assert.equal(r.estado, "incompleta");
  assert.equal(r.fallidas, 2);
  assert.deepEqual(descargasDe(c), [ANTERIOR]);
  assert.equal((await leerDescarga(c))?.version, "ffffffffffffffff", "la que se lee sigue siendo la anterior");
});

test("g2-offline · 1 · algún 503 sin descarga anterior: queda como «parcial» (no «lista») con fallidas en la meta", async () => {
  const { descargar, leerDescarga } = await descarga();
  const c = cachesFalsas();
  const r = await descargar(depsDescarga({ caches: c, fetch: fetchFalso({ "/a/": () => respuesta(503) }, LISTA) }));
  assert.equal(r.estado, "parcial");
  assert.equal(r.fallidas, 1);
  assert.equal(r.guardadas, 2);
  assert.equal(r.paginas, 2);
  assert.deepEqual(descargasDe(c), [NUEVA]);
  const meta = await leerDescarga(c);
  assert.equal(meta?.version, VERSION);
  assert.equal(meta?.fallidas, 1, "la meta guarda cuántas fallaron");
});

test("g2-offline · 1 · algún 503 y la anterior también era parcial: la nueva parcial la sustituye", async () => {
  const { descargar } = await descarga();
  const c = cachesFalsas();
  await sembrarDescarga(c, ANTERIOR, metaAnterior({ fallidas: 4 }));
  const r = await descargar(depsDescarga({ caches: c, fetch: fetchFalso({ "/a/": () => respuesta(503) }, LISTA) }));
  assert.equal(r.estado, "parcial");
  assert.deepEqual(descargasDe(c), [NUEVA]);
});

test("g2-offline · 1 · sin fallidas sigue como hasta ahora: «lista» y se borra la anterior (también una parcial)", async () => {
  const { descargar } = await descarga();
  for (const meta of [metaAnterior(), metaAnterior({ fallidas: 3 })]) {
    const c = cachesFalsas();
    await sembrarDescarga(c, ANTERIOR, meta);
    const r = await descargar(depsDescarga({ caches: c, fetch: fetchFalso({ "/a/": () => respuesta(404) }, LISTA) }));
    assert.equal(r.estado, "lista");
    assert.equal(r.fallidas, 0);
    assert.equal(r.omitidas, 1, "un 404 se omite, no es un fallo");
    assert.deepEqual(descargasDe(c), [NUEVA]);
  }
});

// ---------- 1 · la página dice cuántos archivos fallaron ----------

const META = { version: VERSION, fecha: new Date(AHORA - DIA).toISOString(), bytes: 5 * 1048576, guardadas: 120, paginas: 37, omitidas: 2, fallidas: 0, persistente: true };
const detalle = (v, etiqueta) => v.detalles.find(([e]) => e === etiqueta)?.[1];

test("g2-offline · 1 · vistaPara «parcial»: insignia «Incompleta» (warn), cuántos fallaron en el mensaje y en los detalles, Reintentar y Borrar", async () => {
  const { vistaPara } = await pagina();
  const v = vistaPara({ estado: "parcial", meta: { ...META, fallidas: 3 }, marca: AHORA, zona: "UTC" });
  assert.deepEqual(v.insignia, { texto: "Incompleta", tono: "warn" });
  assert.match(v.mensaje, /\b3 archivos\b/);
  assert.equal(detalle(v, "Fallaron"), "3");
  assert.equal(detalle(v, "Páginas"), "37", "los demás detalles de la descarga siguen");
  assert.equal(v.descargar, "Reintentar");
  assert.equal(v.borrar, true);
  assert.equal(v.entrar, false);
  assert.match(v.anuncio, /\b3 archivos\b/, "el lector de pantalla también oye el número");
  assert.match(vistaPara({ estado: "parcial", meta: { ...META, fallidas: 1 }, marca: AHORA, zona: "UTC" }).mensaje, /\b1 archivo\b(?!s)/, "en singular");
  assert.equal(detalle(vistaPara({ estado: "lista", meta: META, marca: AHORA, zona: "UTC" }), "Fallaron"), undefined, "una descarga completa no muestra la fila");
});

test("g2-offline · 1 · vistaPara «incompleta»: cuántos fallaron y que la descarga anterior sigue; Reintentar", async () => {
  const { vistaPara } = await pagina();
  const con = vistaPara({ estado: "incompleta", fallidas: 3, meta: META, marca: AHORA, zona: "UTC" });
  assert.deepEqual(con.insignia, { texto: "Incompleta", tono: "warn" });
  assert.match(con.mensaje, /\b3 archivos\b/);
  assert.match(con.mensaje, /anterior/);
  assert.equal(con.descargar, "Reintentar");
  assert.equal(con.borrar, true);
  assert.equal(detalle(con, "Páginas"), "37", "los detalles son los de la anterior");
  assert.equal(detalle(con, "Fallaron"), undefined, "la anterior está completa");
  const sin = vistaPara({ estado: "incompleta", fallidas: 2, meta: null });
  assert.equal(sin.borrar, false);
  assert.doesNotMatch(sin.mensaje, /anterior/);
});

const FIXTURE = `<main><section data-lsc>
  <h2>Descarga en este dispositivo <span class="badge" data-lsc-insignia></span></h2>
  <p data-lsc-mensaje></p>
  <p data-lsc-version hidden></p>
  <div data-lsc-progreso role="progressbar" hidden><span class="lsc-barra"></span></div>
  <p data-lsc-avance hidden></p>
  <dl data-lsc-detalles hidden></dl>
  <button type="button" data-lsc-descargar>Descargar</button>
  <button type="button" data-lsc-borrar hidden>Borrar la descarga</button>
  <a data-lsc-entrar href="/auth/login" hidden>Entrar de nuevo</a>
  <p role="status" data-lsc-estado></p>
</section></main>`;

async function montarPagina({ meta, descargar }) {
  const { conectarLeerSinConexion } = await pagina();
  const doc = new JSDOM(`<!doctype html><html lang="es"><body>${FIXTURE}</body></html>`).window.document;
  const $ = (s) => doc.querySelector(`[data-lsc-${s}]`);
  const estado = { meta };
  const acciones = {
    leerDescarga: async () => estado.meta,
    leerMarca: async () => AHORA,
    consultarVersion: async () => VERSION,
    borrarDescarga: async () => void (estado.meta = null),
    descargar: async () => descargar(estado),
  };
  await conectarLeerSinConexion(doc, { caches: {}, fetch: async () => new Response(""), storage: null, origen: ORIGEN, ahora: () => AHORA, zona: "UTC", confirmar: () => true, acciones });
  const filas = () => Object.fromEntries([...$("detalles").querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]));
  return { $, filas };
}

test("g2-offline · 1 · la página: al abrir con una descarga parcial dice «Incompleta» y cuántos fallaron, nunca «Lista»", async () => {
  const { $, filas } = await montarPagina({ meta: { ...META, fallidas: 4 }, descargar: async () => ({ estado: "fallo" }) });
  assert.equal($("insignia").textContent, "Incompleta");
  assert.equal($("insignia").dataset.tono, "warn");
  assert.match($("mensaje").textContent, /\b4 archivos\b/);
  assert.equal(filas()["Fallaron"], "4");
  assert.equal($("descargar").textContent, "Reintentar");
  assert.equal($("borrar").hidden, false);
});

test("g2-offline · 1 · la página: tras una descarga «parcial» o «incompleta» pinta y anuncia el número de fallidas", async () => {
  const parcial = await montarPagina({
    meta: null,
    descargar: async (estado) => {
      estado.meta = { ...META, fallidas: 2 };
      return { estado: "parcial", ...estado.meta };
    },
  });
  parcial.$("descargar").click();
  await pausa(5);
  assert.equal(parcial.$("insignia").textContent, "Incompleta");
  assert.match(parcial.$("mensaje").textContent, /\b2 archivos\b/);
  assert.equal(parcial.filas()["Fallaron"], "2");
  assert.match(parcial.$("estado").textContent, /\b2 archivos\b/);

  const incompleta = await montarPagina({ meta: META, descargar: async () => ({ estado: "incompleta", fallidas: 3 }) });
  assert.equal(incompleta.$("insignia").textContent, "Lista", "antes de pulsar, la anterior completa está lista");
  incompleta.$("descargar").click();
  await pausa(5);
  assert.equal(incompleta.$("insignia").textContent, "Incompleta");
  assert.match(incompleta.$("mensaje").textContent, /\b3 archivos\b/);
  assert.match(incompleta.$("mensaje").textContent, /anterior/);
  assert.match(incompleta.$("estado").textContent, /\b3 archivos\b/);
  assert.equal(incompleta.filas()["Páginas"], "37");
});

test("g2-offline · 1 · la página: la versión que llega después de una descarga fallida no la repinta como «Lista»", async () => {
  const { conectarLeerSinConexion } = await pagina();
  for (const [resultado, insignia] of [
    [{ estado: "incompleta", fallidas: 3 }, "Incompleta"],
    [{ estado: "red" }, "Sin conexión"],
  ]) {
    const doc = new JSDOM(`<!doctype html><html lang="es"><body>${FIXTURE}</body></html>`).window.document;
    const $ = (s) => doc.querySelector(`[data-lsc-${s}]`);
    let soltarVersion;
    const version = new Promise((r) => (soltarVersion = r));
    const acciones = {
      leerDescarga: async () => META,
      leerMarca: async () => AHORA,
      consultarVersion: () => version,
      borrarDescarga: async () => {},
      descargar: async () => resultado,
    };
    const montada = conectarLeerSinConexion(doc, { caches: {}, fetch: async () => new Response(""), storage: null, origen: ORIGEN, ahora: () => AHORA, zona: "UTC", confirmar: () => true, acciones });
    await pausa(5);
    assert.equal($("insignia").textContent, "Lista", "antes de pulsar, la anterior completa está lista");
    $("descargar").click();
    await pausa(5);
    assert.equal($("insignia").textContent, insignia);
    soltarVersion("fedcba9876543210");
    await montada;
    assert.equal($("insignia").textContent, insignia, `la versión tardía no cambia «${insignia}» por «Lista»`);
    assert.equal($("version").hidden, true);
  }
});

// ---------- 2 · cierre con candado entre pestañas ----------

// Doble de navigator.locks: un solo candado en serie. `antes` corre con el candado ya concedido, antes del callback.
function locksFalsos({ antes } = {}) {
  const l = { nombres: [], dentro: false, cola: Promise.resolve() };
  l.request = (nombre, ...resto) => {
    const fn = resto[resto.length - 1];
    l.nombres.push(nombre);
    const turno = l.cola.then(async () => {
      if (antes) await antes();
      l.dentro = true;
      try {
        return await fn({ name: nombre });
      } finally {
        l.dentro = false;
      }
    });
    l.cola = turno.catch(() => {});
    return turno;
  };
  return l;
}

test("g2-offline · 2 · el cierre pide el candado «vtdocs-descarga-commit» y borra las anteriores dentro de él", async () => {
  const { descargar } = await descarga();
  const c = cachesFalsas();
  await sembrarDescarga(c);
  const locks = locksFalsos();
  const borrados = [];
  const borrar = c.delete;
  c.delete = async (n) => {
    borrados.push({ n, dentro: locks.dentro });
    return borrar(n);
  };
  const r = await descargar(depsDescarga({ caches: c, fetch: fetchFalso({}, LISTA), locks }));
  assert.equal(r.estado, "lista");
  assert.deepEqual(locks.nombres, ["vtdocs-descarga-commit"]);
  assert.deepEqual(borrados, [{ n: ANTERIOR, dentro: true }]);
  assert.deepEqual(descargasDe(c), [NUEVA]);
});

test("g2-offline · 2 · solo se borran copias más antiguas que la propia: la de otra pestaña que empezó después se queda", async () => {
  const { descargar } = await descarga();
  for (const locks of [locksFalsos(), undefined]) {
    const c = cachesFalsas();
    await sembrarDescarga(c);
    const posterior = `vtdocs-descarga-${VERSION}-${AHORA + 5}`;
    await sembrarDescarga(c, posterior, null); // otra pestaña, aún sin cerrar (sin meta)
    const r = await descargar(depsDescarga({ caches: c, fetch: fetchFalso({}, LISTA), locks }));
    assert.equal(r.estado, "lista");
    assert.deepEqual(descargasDe(c), [NUEVA, posterior].sort(), locks ? "con candado" : "sin candado");
  }
});

test("g2-offline · 2 · si la caché propia desapareció mientras se esperaba el candado: «cancelada» y no se borra ninguna otra", async () => {
  const { descargar } = await descarga();
  const c = cachesFalsas();
  await sembrarDescarga(c);
  // Otra pestaña más reciente cerró primero y borró esta (más antigua) antes de soltar el candado.
  const locks = locksFalsos({ antes: async () => void (await c.delete(NUEVA)) });
  const r = await descargar(depsDescarga({ caches: c, fetch: fetchFalso({}, LISTA), locks }));
  assert.equal(r.estado, "cancelada");
  assert.deepEqual(descargasDe(c), [ANTERIOR], "se vuelve a comprobar dentro del candado; no se recrea la propia ni se toca la otra");
});

test("g2-offline · 2 · dos pestañas que terminan a la vez: queda exactamente la más reciente, completa", async () => {
  const { descargar, leerDescarga } = await descarga();
  const c = cachesFalsas();
  await sembrarDescarga(c);
  const locks = locksFalsos();
  const lanzar = (t) => descargar(depsDescarga({ caches: c, fetch: fetchFalso({}, LISTA), locks, ahora: () => t }));
  await Promise.all([lanzar(AHORA), lanzar(AHORA + 7)]);
  assert.deepEqual(descargasDe(c), [`vtdocs-descarga-${VERSION}-${AHORA + 7}`], "nunca se borran las dos");
  assert.equal((await leerDescarga(c))?.version, VERSION);
});

test("g2-offline · 2 · sin navigator.locks, o si falla, la descarga se cierra igual (sin candado) y nada lanza", async () => {
  const { descargar } = await descarga();
  const rotos = [
    undefined,
    null,
    {},
    {
      request() {
        throw new DOMException("no", "SecurityError");
      },
    },
    { request: async () => Promise.reject(new Error("candado roto")) },
  ];
  for (const locks of rotos) {
    const c = cachesFalsas();
    await sembrarDescarga(c);
    const r = await descargar(depsDescarga({ caches: c, fetch: fetchFalso({}, LISTA), locks }));
    assert.equal(r.estado, "lista");
    assert.deepEqual(descargasDe(c), [NUEVA]);
  }
});

// =====================================================================================================================
// 3 · service worker: la copia más reciente entre lo visitado y la descarga
// =====================================================================================================================

const RUTA_SW = new URL("../public/sw.js", import.meta.url);
const DESCARGA_MS = AHORA - DIA;
const DESCARGA_SW = `vtdocs-descarga-${VERSION}-${DESCARGA_MS}`;

function crearCachesSW() {
  const almacen = new Map();
  const urlDe = (r) => (typeof r === "string" ? new URL(r, ORIGEN).href : r.url);
  const abrir = (nombre) => {
    if (!almacen.has(nombre)) almacen.set(nombre, new Map());
    const mapa = almacen.get(nombre);
    return {
      async put(req, res) {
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
  return {
    almacen,
    api: {
      open: async (n) => abrir(n),
      has: async (n) => almacen.has(n),
      keys: async () => [...almacen.keys()],
      delete: async (n) => almacen.delete(n),
    },
  };
}

function cargarSW() {
  const caches = crearCachesSW();
  const manejadores = {};
  class DateFalso extends Date {
    static now() {
      return AHORA;
    }
  }
  const ctx = {
    console,
    URL,
    Date: DateFalso,
    Request,
    Response,
    Headers,
    setTimeout,
    clearTimeout,
    location: new URL(`${ORIGEN}/sw.js`),
    caches: caches.api,
    fetch: async () => {
      throw new TypeError("Failed to fetch");
    },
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
  return { leer: (n) => vm.runInContext(n, ctx), manejadores, caches };
}

const nav = (url) => ({ url: abs(url), method: "GET", mode: "navigate", headers: new Headers(), destination: "document" });

async function navegarSinRed(sw, url) {
  let prometida = null;
  const pendientes = [];
  sw.manejadores.fetch({
    request: nav(url),
    clientId: "",
    respondWith: (p) => void (prometida = Promise.resolve(p)),
    waitUntil: (p) => void pendientes.push(Promise.resolve(p).catch(() => {})),
  });
  const res = await prometida;
  await Promise.all(pendientes);
  return res.text();
}

const conFecha = (texto, ms) => new Response(texto, { status: 200, headers: ms === null ? {} : { date: new Date(ms).toUTCString() } });

// Marca de sesión vigente (hace `diasMarca` días), una copia visitada y otra descargada de la misma URL.
async function sembrarSW(sw, { visitada, descargada, diasMarca = 1 }) {
  const s = await sw.caches.api.open("vtdocs-sesion");
  await s.put(abs("/__vtdocs/sesion"), new Response(JSON.stringify({ ms: AHORA - diasMarca * DIA }), { headers: { "content-type": "application/json" } }));
  if (visitada !== undefined) await (await sw.caches.api.open(sw.leer("CACHE_PAGINAS"))).put(abs("/uuv/"), conFecha("visitada", visitada));
  if (descargada !== undefined) await (await sw.caches.api.open(DESCARGA_SW)).put(abs("/uuv/"), conFecha("descargada", descargada));
}

test("g2-offline · 3 · sin red: una visita del lunes no gana a una descarga del miércoles (se sirve la copia con Date más reciente)", async () => {
  const sw = cargarSW();
  await sembrarSW(sw, { visitada: AHORA - 3 * DIA, descargada: AHORA - DIA });
  assert.equal(await navegarSinRed(sw, "/uuv/"), "descargada");
});

test("g2-offline · 3 · sin red: una visita posterior a la descarga sigue ganando", async () => {
  const sw = cargarSW();
  await sembrarSW(sw, { visitada: AHORA - 3600e3, descargada: AHORA - DIA });
  assert.equal(await navegarSinRed(sw, "/uuv/"), "visitada");
});

test("g2-offline · 3 · la copia descargada sin cabecera Date se fecha con el <ms> del nombre de su caché", async () => {
  const antes = cargarSW();
  await sembrarSW(antes, { visitada: DESCARGA_MS - 3600e3, descargada: null });
  assert.equal(await navegarSinRed(antes, "/uuv/"), "descargada", "visitada antes de la descarga");
  const despues = cargarSW();
  await sembrarSW(despues, { visitada: DESCARGA_MS + 3600e3, descargada: null });
  assert.equal(await navegarSinRed(despues, "/uuv/"), "visitada", "visitada después de la descarga");
});

test("g2-offline · 3 · sin fecha en la copia visitada, o con la misma fecha, gana la visitada (como hasta ahora)", async () => {
  const sinFecha = cargarSW();
  await sembrarSW(sinFecha, { visitada: null, descargada: AHORA - DIA });
  assert.equal(await navegarSinRed(sinFecha, "/uuv/"), "visitada");
  const empate = cargarSW();
  await sembrarSW(empate, { visitada: AHORA - DIA, descargada: AHORA - DIA });
  assert.equal(await navegarSinRed(empate, "/uuv/"), "visitada");
});

test("g2-offline · 3 · la caducidad no cambia: lo visitado vencido no se sirve aunque sea más reciente; con una sola copia, esa", async () => {
  const vencida = cargarSW();
  await sembrarSW(vencida, { visitada: AHORA - 3600e3, descargada: AHORA - 9 * DIA, diasMarca: 8 });
  assert.equal(await navegarSinRed(vencida, "/uuv/"), "descargada", "pasados los días de sesión lo visitado no cuenta");
  const soloVisitada = cargarSW();
  await sembrarSW(soloVisitada, { visitada: AHORA - 3 * DIA });
  assert.equal(await navegarSinRed(soloVisitada, "/uuv/"), "visitada");
  const soloDescarga = cargarSW();
  await sembrarSW(soloDescarga, { descargada: AHORA - DIA });
  assert.equal(await navegarSinRed(soloDescarga, "/uuv/"), "descargada");
});

test("g2-offline · 3 · sin red: un enlace a una sección de una página de hardware abre su copia", async () => {
  const sw = cargarSW();
  await sembrarSW(sw, { descargada: AHORA - DIA });
  assert.equal(await navegarSinRed(sw, "/uuv/?p=placa#s-conexiones"), "descargada");
  assert.equal(await navegarSinRed(sw, "/uuv/#s-conexiones"), "descargada");
});

test("g2-offline · 3 · copiaVigente (también la usa «red primero»): devuelve la más reciente de las dos", async () => {
  const sw = cargarSW();
  await sembrarSW(sw, { visitada: AHORA - 3 * DIA, descargada: AHORA - DIA });
  const copia = await sw.leer("copiaVigente")(abs("/uuv/"), { paginas: true, descarga: true });
  assert.equal(await copia.text(), "descargada");
});

// =====================================================================================================================
// 4 · el editor espera a comprobarUsuario antes de abrir el almacén de borradores
// =====================================================================================================================

const pwa = () => import("../src/lib/pwa.ts");
const borr = () => import("../src/lib/borradores.ts");
const CLAVE_USUARIO = "vtdocs-usuario";

async function esperador() {
  const { esperarUsuarioComprobado } = await pwa();
  assert.equal(typeof esperarUsuarioComprobado, "function", "falta exportar esperarUsuarioComprobado en src/lib/pwa.ts");
  return esperarUsuarioComprobado;
}

test("g2-offline · 4 · esperarUsuarioComprobado: con el marcador ya en el usuario de la sesión responde «comprobado» sin esperar (sin distinguir mayúsculas)", async () => {
  const esperar = await esperador();
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "Edi" });
  assert.equal(await antesDe(esperar("edi", { almacen, doc: new EventTarget(), maxMs: 2000 }), 200), "comprobado");
  assert.equal(await antesDe(esperar("edi", { almacen: () => almacen, doc: new EventTarget(), maxMs: 2000 }), 200), "comprobado", "el almacén también puede ser una función");
});

test("g2-offline · 4 · esperarUsuarioComprobado: sin marcador espera a que alCargarUsuario termine la comprobación y entonces responde «comprobado»", async () => {
  const esperar = await esperador();
  const { alCargarUsuario } = await pwa();
  const almacen = almacenFalso();
  const doc = new EventTarget();
  let listo = "pendiente";
  const espera = esperar("edi", { almacen, doc, maxMs: 2000 }).then((v) => (listo = v));
  await pausa(20);
  assert.equal(listo, "pendiente", "mientras no acabe la comprobación, sigue esperando");
  await alCargarUsuario({ login: "Edi" }, { doc, caches: cachesSoloNombres([]), almacen, idb: idbFalsa() });
  assert.equal(await antesDe(espera, 200), "comprobado", "al acabar la comprobación responde sin llegar al tope");
  assert.equal(almacen.getItem(CLAVE_USUARIO), "Edi");
});

test("g2-offline · 4 · esperarUsuarioComprobado: con tope; si la comprobación no llega responde «no-comprobado» al cumplirse", async () => {
  const esperar = await esperador();
  const t0 = Date.now();
  assert.equal(await esperar("edi", { almacen: almacenFalso(), doc: new EventTarget(), maxMs: 40 }), "no-comprobado");
  const pasado = Date.now() - t0;
  assert.ok(pasado >= 30 && pasado < 1000, `espera el tope y no más (${pasado} ms)`);
});

test("g2-offline · 4 · esperarUsuarioComprobado: si la comprobación acaba sin dejar el marcador del usuario (falló el borrado) responde «no-comprobado» sin agotar el tope", async () => {
  const esperar = await esperador();
  const { alCargarUsuario } = await pwa();
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana" });
  const doc = new EventTarget();
  const idb = idbFalsa({ borrarBd: "error" });
  idb.sembrar(BD, [borradorIdb("p1", "pendiente", "ana")]);
  const espera = esperar("edi", { almacen, doc, maxMs: 3000 });
  await alCargarUsuario({ login: "edi" }, { doc, caches: cachesSoloNombres([]), almacen, idb });
  assert.equal(almacen.getItem(CLAVE_USUARIO), "ana", "premisa: sin borrar la base no se guarda el usuario nuevo");
  assert.equal(await antesDe(espera, 500), "no-comprobado");
});

test("g2-offline · 4 · esperarUsuarioComprobado nunca lanza: sin login o sin documento responde «no-comprobado»; con el almacenamiento bloqueado o inexistente, «sin-almacen»", async () => {
  const esperar = await esperador();
  const bloqueado = () => {
    throw new DOMException("no", "SecurityError");
  };
  assert.equal(await esperar("", { almacen: almacenFalso({ [CLAVE_USUARIO]: "edi" }), doc: new EventTarget(), maxMs: 20 }), "no-comprobado");
  assert.equal(await esperar(null, { almacen: almacenFalso(), doc: new EventTarget(), maxMs: 20 }), "no-comprobado");
  assert.equal(await esperar("edi", { almacen: almacenFalso(), doc: undefined, maxMs: 20 }), "no-comprobado", "legible pero sin documento donde esperar");
  assert.equal(await esperar("edi", { almacen: almacenFalso({ [CLAVE_USUARIO]: "ana" }), doc: undefined, maxMs: 20 }), "no-comprobado", "marcador de otro usuario");
  assert.equal(await esperar("edi", { almacen: bloqueado, doc: new EventTarget(), maxMs: 20 }), "sin-almacen");
  assert.equal(await esperar("edi", { almacen: undefined, doc: new EventTarget(), maxMs: 20 }), "sin-almacen");
  assert.equal(await esperar("edi"), "sin-almacen");
});

test("g2-offline · 4 · esperarUsuarioComprobado: si el almacenamiento deja de leerse durante la espera, al cumplirse el tope responde «sin-almacen»", async () => {
  const esperar = await esperador();
  let roto = false;
  const datos = almacenFalso();
  const almacen = () => {
    if (roto) throw new DOMException("no", "SecurityError");
    return datos;
  };
  const espera = esperar("edi", { almacen, doc: new EventTarget(), maxMs: 30 });
  roto = true;
  assert.equal(await espera, "sin-almacen");
});

test("g2-offline · 4 · login nuevo que entra directo al editor: abriendo tras esperarUsuarioComprobado, el borrado por usuario nuevo no cierra el almacén", async () => {
  const esperar = await esperador();
  const { alCargarUsuario } = await pwa();
  const { abrirAlmacen } = await borr();
  const almacen = almacenFalso(); // «Salir» borró el marcador
  const doc = new EventTarget();
  const idb = idbFalsa();
  idb.sembrar(BD, []); // la base existe: comprobarUsuario la borra
  const cierres = [];
  // Lo que hace el editor en cuanto conoce `yo`:
  const editor = (async () => {
    const comprobado = await esperar("edi", { almacen, doc, maxMs: 3000 });
    const abierto = await abrirAlmacen(idb, { alCerrar: (info) => cierres.push(info) });
    return { comprobado, abierto };
  })();
  await pausa(10);
  // Lo que hace Base.astro en paralelo:
  await alCargarUsuario({ login: "edi" }, { doc, caches: cachesSoloNombres([]), almacen, idb });
  const { comprobado, abierto } = await editor;
  await pausa(20);
  assert.equal(comprobado, "comprobado");
  assert.deepEqual(idb.borradas, [BD], "premisa: la comprobación borró la base del usuario anterior");
  assert.deepEqual(cierres, [], "nadie le cierra el almacén al editor: no hay aviso de «almacén borrado»");
  assert.ok(abierto, "el almacén queda abierto");
  await abierto.guardar(borradorIdb("b1", "local"));
  assert.equal((await abierto.leer("b1"))?.md, "texto b1", "y el autoguardado puede escribir");
});

// ---------- revisión 1: la decisión de abrir el almacén (src/lib/abrir-borradores.ts) ----------

const abrirBorr = () => import("../src/lib/abrir-borradores.ts");

async function decisor() {
  const { abrirTrasComprobar } = await abrirBorr();
  assert.equal(typeof abrirTrasComprobar, "function", "falta exportar abrirTrasComprobar en src/lib/abrir-borradores.ts");
  return abrirTrasComprobar;
}

// Dobles: `esperar` devuelve los estados de `estados` en orden (o espera a que se le dé uno con `soltar`) y `abrir`
// apunta cada llamada en `pasos`.
function dobles(estados = []) {
  const pasos = [];
  const pendientes = [];
  const llamadasEsperar = [];
  const esperar = (maxMs) => {
    llamadasEsperar.push(maxMs);
    pasos.push("esperar");
    if (estados.length) return Promise.resolve(estados.shift());
    return new Promise((r) => pendientes.push(r));
  };
  const soltar = (estado) => pendientes.shift()?.(estado);
  let n = 0;
  const abrir = async () => {
    pasos.push("abrir");
    return { almacen: ++n };
  };
  return { pasos, esperar, soltar, abrir, llamadasEsperar };
}

test("g2-offline · 4 · abrirTrasComprobar: espera la comprobación antes de abrir y abre con «comprobado»", async () => {
  const abrirTrasComprobar = await decisor();
  const d = dobles();
  const ctl = new AbortController();
  const p = abrirTrasComprobar({ esperar: d.esperar, abrir: d.abrir, senal: ctl.signal, doc: new EventTarget() });
  await pausa(10);
  assert.deepEqual(d.pasos, ["esperar"], "mientras la comprobación no acaba, no abre");
  d.soltar("comprobado");
  const r = await antesDe(p, 200);
  assert.deepEqual(d.pasos, ["esperar", "abrir"]);
  assert.deepEqual(r, { intentado: true, almacen: { almacen: 1 } });
});

test("g2-offline · 4 · abrirTrasComprobar: con «sin-almacen» (localStorage inaccesible) abre igual", async () => {
  const abrirTrasComprobar = await decisor();
  const d = dobles(["sin-almacen"]);
  const r = await antesDe(abrirTrasComprobar({ esperar: d.esperar, abrir: d.abrir, senal: new AbortController().signal, doc: new EventTarget() }), 200);
  assert.deepEqual(d.pasos, ["esperar", "abrir"]);
  assert.deepEqual(r, { intentado: true, almacen: { almacen: 1 } });
});

test("g2-offline · 4 · abrirTrasComprobar: con «no-comprobado» no abre (sin documento responde al momento; con documento sigue esperando el aviso hasta que la página se reemplaza)", async () => {
  const abrirTrasComprobar = await decisor();
  const sinDoc = dobles(["no-comprobado"]);
  const r1 = await antesDe(abrirTrasComprobar({ esperar: sinDoc.esperar, abrir: sinDoc.abrir, senal: new AbortController().signal }), 200);
  assert.deepEqual(r1, { intentado: false, almacen: null });
  assert.deepEqual(sinDoc.pasos, ["esperar"]);

  const conDoc = dobles(["no-comprobado"]);
  const ctl = new AbortController();
  const p = abrirTrasComprobar({ esperar: conDoc.esperar, abrir: conDoc.abrir, senal: ctl.signal, doc: new EventTarget() });
  assert.equal(await antesDe(p, 40), "pendiente", "espera el aviso de la comprobación para reintentar");
  ctl.abort();
  assert.deepEqual(await antesDe(p, 200), { intentado: false, almacen: null }, "al reemplazarse la página deja de esperar");
  assert.deepEqual(conDoc.pasos, ["esperar"], "nunca abre");
});

test("g2-offline · 4 · abrirTrasComprobar: si la página se reemplaza durante la espera, no abre", async () => {
  const abrirTrasComprobar = await decisor();
  const d = dobles();
  const ctl = new AbortController();
  const p = abrirTrasComprobar({ esperar: d.esperar, abrir: d.abrir, senal: ctl.signal, doc: new EventTarget() });
  await pausa(5);
  ctl.abort();
  d.soltar("comprobado");
  assert.deepEqual(await antesDe(p, 200), { intentado: false, almacen: null });
  assert.deepEqual(d.pasos, ["esperar"]);
  const ya = dobles(["comprobado"]);
  const abortada = new AbortController();
  abortada.abort();
  assert.deepEqual(await antesDe(abrirTrasComprobar({ esperar: ya.esperar, abrir: ya.abrir, senal: abortada.signal }), 200), { intentado: false, almacen: null });
  assert.ok(!ya.pasos.includes("abrir"), "con la señal ya abortada tampoco abre");
});

test("g2-offline · 4 · abrirTrasComprobar: tras «no-comprobado» reintenta una sola vez al llegar el aviso de la comprobación", async () => {
  const abrirTrasComprobar = await decisor();
  const { EVENTO_USUARIO_COMPROBADO } = await pwa();
  // El reintento comprueba y abre.
  const bien = dobles(["no-comprobado", "comprobado"]);
  const doc = new EventTarget();
  const p = abrirTrasComprobar({ esperar: bien.esperar, abrir: bien.abrir, senal: new AbortController().signal, doc });
  await pausa(5);
  assert.deepEqual(bien.pasos, ["esperar"]);
  doc.dispatchEvent(new Event(EVENTO_USUARIO_COMPROBADO));
  assert.deepEqual(await antesDe(p, 200), { intentado: true, almacen: { almacen: 1 } });
  assert.deepEqual(bien.pasos, ["esperar", "esperar", "abrir"]);
  assert.equal(bien.llamadasEsperar[1], 0, "el reintento solo mira el marcador, sin volver a esperar el tope");
  doc.dispatchEvent(new Event(EVENTO_USUARIO_COMPROBADO));
  await pausa(10);
  assert.deepEqual(bien.pasos, ["esperar", "esperar", "abrir"], "un aviso posterior no vuelve a abrir");

  // El reintento tampoco coincide: no abre y no hay un tercer intento.
  const mal = dobles(["no-comprobado", "no-comprobado", "comprobado"]);
  const doc2 = new EventTarget();
  const q = abrirTrasComprobar({ esperar: mal.esperar, abrir: mal.abrir, senal: new AbortController().signal, doc: doc2 });
  await pausa(5);
  doc2.dispatchEvent(new Event(EVENTO_USUARIO_COMPROBADO));
  assert.deepEqual(await antesDe(q, 200), { intentado: false, almacen: null });
  doc2.dispatchEvent(new Event(EVENTO_USUARIO_COMPROBADO));
  await pausa(10);
  assert.deepEqual(mal.pasos, ["esperar", "esperar"], "una sola vez");
});

test("g2-offline · 4 · abrirTrasComprobar con esperarUsuarioComprobado: comprobación más lenta que el tope; al terminar la comprobación abre la base ya purgada", async () => {
  const abrirTrasComprobar = await decisor();
  const esperar = await esperador();
  const { alCargarUsuario } = await pwa();
  const { abrirAlmacen } = await borr();
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana" });
  const doc = new EventTarget();
  const idb = idbFalsa();
  idb.sembrar(BD, [borradorIdb("p1", "pendiente", "ana")]);
  const cierres = [];
  let aperturas = 0;
  const p = abrirTrasComprobar({
    esperar: (maxMs) => esperar("edi", { almacen, doc, maxMs: maxMs ?? 30 }),
    abrir: () => {
      aperturas++;
      return abrirAlmacen(idb, { alCerrar: (info) => cierres.push(info) });
    },
    senal: new AbortController().signal,
    doc,
  });
  await pausa(80);
  assert.equal(aperturas, 0, "cumplido el tope con el marcador de otro usuario, no abre la base sin purgar");
  await alCargarUsuario({ login: "edi" }, { doc, caches: cachesSoloNombres([]), almacen, idb });
  const r = await antesDe(p, 500);
  assert.equal(r.intentado, true);
  assert.ok(r.almacen, "abre al terminar la comprobación");
  assert.deepEqual(idb.borradas, [BD], "premisa: la base del usuario anterior se borró antes de abrir");
  assert.deepEqual(cierres, []);
  assert.equal((await r.almacen.leer("p1")) ?? null, null, "no quedan borradores del usuario anterior");
});

test("g2-offline · 4 · hardware-borradores.ts: prepararBorradores decide con abrirTrasComprobar y esperarUsuarioComprobado", () => {
  const src = sinComentarios(readFileSync(new URL("../src/scripts/hardware-borradores.ts", import.meta.url), "utf8"));
  assert.ok(/import\s*\{[^}]*\besperarUsuarioComprobado\b[^}]*\}\s*from\s*"\.\.\/lib\/pwa(?:\.ts)?"/.test(src), "esperarUsuarioComprobado se importa de src/lib/pwa.ts");
  assert.ok(/import\s*\{[^}]*\babrirTrasComprobar\b[^}]*\}\s*from\s*"\.\.\/lib\/abrir-borradores(?:\.ts)?"/.test(src), "abrirTrasComprobar se importa de src/lib/abrir-borradores.ts");
  const ini = src.indexOf("async function prepararBorradores(");
  const fin = src.indexOf("function iniciarBorrador(", ini);
  assert.ok(ini !== -1 && fin > ini, "prepararBorradores sigue donde estaba");
  const cuerpo = src.slice(ini, fin);
  const decide = cuerpo.indexOf("abrirTrasComprobar(");
  assert.ok(decide !== -1, "la decisión pasa por abrirTrasComprobar");
  assert.ok(/esperarUsuarioComprobado\(\s*usuarioSesion\b/.test(cuerpo.slice(decide)), "con la comprobación del usuario de la sesión");
  const abre = cuerpo.indexOf("abrirAlmacen(");
  assert.ok(abre > decide, "abrirAlmacen solo se llama desde dentro de la decisión");
  assert.ok(!/borradoresPreparados\s*=\s*true/.test(cuerpo.slice(0, decide)), "no se da por preparado antes de decidir");
});

// =====================================================================================================================
// 5 · cola de borradores: el tope de intentos solo cuenta las respuestas del servidor
// =====================================================================================================================

const cola = () => import("../src/lib/borradores-cola.ts");
const T0 = Date.parse("2026-12-12T12:00:00Z");

function almacenMemoria(inicial = []) {
  const m = new Map(inicial.map((b) => [b.id, structuredClone(b)]));
  return {
    m,
    leer: async (id) => (m.has(id) ? structuredClone(m.get(id)) : null),
    guardar: async (b) => void m.set(b.id, structuredClone(b)),
    borrar: async (id) => void m.delete(id),
    listar: async () => [...m.values()].map((b) => structuredClone(b)),
  };
}

const pendiente = (extra = {}) => ({
  id: "b1",
  usuario: "edi",
  proyecto: "uuv",
  disciplina: "electronica",
  pagina: "pcb",
  md: "# PCB\nsin red",
  versionOrigen: 3,
  creado: T0 - 60_000,
  actualizado: T0 - 30_000,
  estado: "pendiente",
  intentos: 0,
  proximoIntento: 0,
  ...extra,
});

function resp(status, json = null, headers = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    type: "basic",
    redirected: false,
    url: "https://docs.example/api/hardware/",
    headers: new Headers(headers),
    async json() {
      if (json === null) throw new SyntaxError("no es JSON");
      return json;
    },
  };
}

// fetch falso: responde en orden (la última se repite); un Error se lanza.
function fetchCola(...respuestas) {
  const f = async () => {
    f.n++;
    const r = respuestas.length > 1 ? respuestas.shift() : respuestas[0];
    if (r instanceof Error) throw r;
    return r;
  };
  f.n = 0;
  return f;
}

const SIN_RED = () => new TypeError("Failed to fetch");
const servidor = (b) => b.intentosServidor ?? 0;

async function procesar(almacen, fetch, ahora = T0) {
  const { procesarCola } = await cola();
  return procesarCola({ almacen, usuario: "Edi", fetch, ahora: () => ahora, enLinea: () => true });
}

test("g2-offline · 5 · tras 8 fallos de red seguidos, el primer 503, 429 o 409 de candado no deja el borrador como no enviable", async () => {
  const { MAX_INTENTOS } = await cola();
  for (const r0 of [resp(503, { error: "x" }), resp(429, { error: "x" }, { "retry-after": "5" }), resp(409, { codigo: "candado" })]) {
    const a = almacenMemoria([pendiente()]);
    let t = T0;
    for (let i = 0; i < MAX_INTENTOS; i++) {
      await procesar(a, fetchCola(SIN_RED()), t);
      t = a.m.get("b1").proximoIntento;
    }
    assert.equal(a.m.get("b1").intentos, MAX_INTENTOS, "premisa: `intentos` cuenta también los fallos de red");
    assert.equal(servidor(a.m.get("b1")), 0, "sin respuesta el contador del servidor no sube");
    const r = await procesar(a, fetchCola(r0), t);
    const b = a.m.get("b1");
    assert.equal(b.estado, "pendiente", `con ${r0.status} sigue en cola`);
    assert.equal(b.motivo, undefined);
    assert.equal(b.intentosServidor, 1);
    assert.equal(b.intentos, MAX_INTENTOS + 1, "`intentos` sigue siendo el contador de la espera");
    assert.equal(r.bloqueados, 0);
    assert.equal(r.pendientes, 1);
  }
});

test("g2-offline · 5 · un borrador guardado antes de este lote (sin intentosServidor) empieza en 0 aunque `intentos` ya pase del tope", async () => {
  const { MAX_INTENTOS, ESPERA_TOPE_MS } = await cola();
  const a = almacenMemoria([pendiente({ intentos: MAX_INTENTOS + 4 })]);
  await procesar(a, fetchCola(resp(503, { error: "x" })));
  const b = a.m.get("b1");
  assert.equal(b.estado, "pendiente");
  assert.equal(b.intentosServidor, 1);
  assert.equal(b.intentos, MAX_INTENTOS + 5);
  assert.equal(b.proximoIntento, T0 + ESPERA_TOPE_MS, "la espera se sigue calculando con `intentos`");
});

test("g2-offline · 5 · intentosServidor inválido en lo guardado cuenta como 0", async () => {
  for (const malo of [-1, "7", 7.5, NaN, null, {}]) {
    const a = almacenMemoria([pendiente({ intentos: 2, intentosServidor: malo })]);
    await procesar(a, fetchCola(resp(503, { error: "x" })));
    const b = a.m.get("b1");
    assert.equal(b.estado, "pendiente", String(malo));
    assert.equal(b.intentosServidor, 1, String(malo));
  }
});

test("g2-offline · 5 · con MAX_INTENTOS respuestas transitorias del servidor queda no enviable por reintentos, ni antes ni después", async () => {
  const { MAX_INTENTOS } = await cola();
  const a = almacenMemoria([pendiente()]);
  const f = fetchCola(resp(503, { error: "x" }));
  let t = T0;
  for (let i = 1; i <= MAX_INTENTOS; i++) {
    const r = await procesar(a, f, t);
    const b = a.m.get("b1");
    assert.equal(b.intentosServidor, i);
    if (i < MAX_INTENTOS) {
      assert.equal(b.estado, "pendiente", `respuesta ${i}`);
      t = b.proximoIntento;
    } else {
      assert.equal(b.estado, "no-enviable");
      assert.equal(b.motivo, "reintentos");
      assert.equal(r.bloqueados, 1);
    }
  }
  assert.equal(f.n, MAX_INTENTOS);
});

test("g2-offline · 5 · los fallos de red intercalados no acercan el tope: cuentan solo las respuestas", async () => {
  const { MAX_INTENTOS } = await cola();
  const a = almacenMemoria([pendiente({ intentos: 3, intentosServidor: MAX_INTENTOS - 2 })]);
  await procesar(a, fetchCola(SIN_RED()));
  assert.equal(a.m.get("b1").intentosServidor, MAX_INTENTOS - 2);
  assert.equal(a.m.get("b1").intentos, 4);
  await procesar(a, fetchCola(resp(503, { error: "x" })), a.m.get("b1").proximoIntento);
  assert.equal(a.m.get("b1").estado, "pendiente");
  assert.equal(a.m.get("b1").intentosServidor, MAX_INTENTOS - 1);
  await procesar(a, fetchCola(resp(503, { error: "x" })), a.m.get("b1").proximoIntento);
  assert.equal(a.m.get("b1").estado, "no-enviable");
  assert.equal(a.m.get("b1").motivo, "reintentos");
});

test("g2-offline · 5 · «Recuperar» un no enviable por reintentos y volver a escribir deja los dos contadores en 0", async () => {
  const { crearAutoguardado } = await borr();
  const viejo = pendiente({ id: "viejo", md: "recuperado", estado: "no-enviable", motivo: "reintentos", intentos: 12, intentosServidor: 8 });
  const a = almacenMemoria([viejo]);
  const auto = crearAutoguardado({
    almacen: a,
    usuario: "Edi",
    proyecto: "uuv",
    disciplina: "electronica",
    ahora: () => T0,
    nuevoId: () => "ses-1",
    intervalo: { iniciar: () => 1, parar: () => {} },
  });
  let texto = "recuperado";
  auto.iniciar({ pagina: "pcb", version: 3, base: "# PCB\n", leer: () => texto, desde: viejo });
  texto = "recuperado, corregido";
  assert.equal(await auto.guardarYa(), true);
  const b = a.m.get("viejo");
  assert.equal(b.estado, "local");
  assert.equal(b.intentos, 0);
  assert.equal(servidor(b), 0, "el tope vuelve a empezar");
  assert.equal(await auto.marcarPendiente(), true);
  assert.equal(a.m.get("viejo").estado, "pendiente");
  assert.equal(servidor(a.m.get("viejo")), 0);
  await auto.terminar({ borrar: false });
});
