// Lote O2b (leer sin conexión): la parte de la página de la caducidad. src/lib/caducidad.ts lee y renueva la marca de la
// última comprobación de sesión con éxito (caché vtdocs-sesion, clave /__vtdocs/sesion, {"ms": …}); al renovarla borra
// antes lo que ya había vencido con la marca anterior, para que renovar nunca reviva copias vencidas. src/lib/pwa.ts la
// renueva cuando /auth/me responde con el mismo usuario guardado. src/lib/descarga.ts cuenta las páginas en la meta y
// consulta la versión de /descarga.json para el aviso de versión nueva. Reloj inyectado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ORIGEN = "https://docs.ejemplo.dev";
const DIA = 864e5;
const AHORA = Date.UTC(2026, 11, 8, 12, 0, 0);
const VERSION = "0123456789abcdef";
const SESION = "vtdocs-sesion";
const CLAVE = "/__vtdocs/sesion";
const DESCARGA = `vtdocs-descarga-${VERSION}-1796700000000`;
const cargar = () => import("../src/lib/caducidad.ts");
const cargarPwa = () => import("../src/lib/pwa.ts");
const cargarDescarga = () => import("../src/lib/descarga.ts");
const abs = (u) => new URL(u, ORIGEN).href;
const ruta = (u) => {
  const x = new URL(u, ORIGEN);
  return x.pathname + x.search;
};
const hace = (dias) => AHORA - dias * DIA;

// ---------- dobles ----------

// Cache API de ventana. `fallaBorrar`: nombres cuyo delete lanza. `abiertas`: cada open (open crea la caché).
function cachesFalsas(nombres = [], { fallaBorrar = [], fallaPut = false } = {}) {
  const almacen = new Map();
  const abiertas = [];
  const puts = [];
  const abrir = (nombre) => {
    if (!almacen.has(nombre)) almacen.set(nombre, new Map());
    const mapa = almacen.get(nombre);
    return {
      async put(req, res) {
        if (fallaPut) throw new DOMException("Sin espacio", "QuotaExceededError");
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
  for (const n of nombres) abrir(n);
  return {
    almacen,
    abiertas,
    puts,
    async open(n) {
      abiertas.push(n);
      return abrir(n);
    },
    async has(n) {
      return almacen.has(n);
    },
    async keys() {
      return [...almacen.keys()];
    },
    async delete(n) {
      if (fallaBorrar.includes(n)) throw new Error("no se pudo borrar");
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

async function ponerMarca(c, cuerpo) {
  const s = await c.open(SESION);
  await s.put(CLAVE, new Response(typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo), { headers: { "content-type": "application/json" } }));
  c.abiertas.length = 0;
  c.puts.length = 0;
}

async function marcaEn(c) {
  if (!c.almacen.has(SESION)) return undefined;
  const r = c.almacen.get(SESION).get(abs(CLAVE));
  return r ? (await r.clone().json()).ms : undefined;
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

const TODAS = ["vtdocs-base-4", "vtdocs-paginas-4", "vtdocs-paginas-3", DESCARGA, "otra-app"];
const nombres = (c) => [...c.almacen.keys()].sort();

function cargarSWEnVm() {
  const ctx = { addEventListener() {}, location: new URL(`${ORIGEN}/sw.js`), caches: {}, URL, Request, Response, Headers };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), ctx);
  return (n) => vm.runInContext(n, ctx);
}

// ---------- constantes y vigencia ----------

test("o2b · caducidad.ts comparte con sw.js la caché, la clave y los plazos; los prefijos con pwa.ts", async () => {
  const c = await cargar();
  const pwa = await cargarPwa();
  const sw = cargarSWEnVm();
  assert.equal(c.CACHE_SESION, SESION);
  assert.equal(c.CLAVE_SESION, CLAVE);
  assert.equal(c.DIAS_DESCARGA, 30);
  const login = readFileSync(new URL("../lib/login-core.mjs", import.meta.url), "utf8");
  assert.equal(c.DIAS_PAGINAS, Number(/const\s+SESSION_DAYS\s*=\s*(\d+)/.exec(login)?.[1]));
  for (const k of ["CACHE_SESION", "CLAVE_SESION", "DIAS_PAGINAS", "DIAS_DESCARGA"]) assert.equal(c[k], sw(k), `${k} igual que en sw.js`);
  assert.ok(c.CACHE_SESION.startsWith(pwa.PREFIJO_CACHE), "«Salir» la borra con el resto de vtdocs-*");
});

test("o2b · vigencia de caducidad.ts da lo mismo que la de sw.js", async () => {
  const { vigencia } = await cargar();
  const swVigencia = cargarSWEnVm()("vigencia");
  for (const marca of [hace(0), hace(6.99), hace(7), hace(29.99), hace(30), AHORA + 1, null, undefined, NaN, Infinity, "1", -1]) {
    assert.deepEqual({ ...vigencia(marca, AHORA) }, { ...swVigencia(marca, AHORA) }, String(marca));
  }
  assert.deepEqual({ ...vigencia(hace(8), AHORA) }, { paginas: false, descarga: true });
});

test("o2b · venceDescarga: marca + 30 días; sin marca válida, null", async () => {
  const { venceDescarga } = await cargar();
  assert.equal(venceDescarga(hace(1)), hace(1) + 30 * DIA);
  for (const m of [null, undefined, NaN, "x", Infinity]) assert.equal(venceDescarga(m), null, String(m));
});

// ---------- leer la marca ----------

test("o2b · leerMarca: el número guardado; null sin caché, sin clave, ilegible o si algo lanza; nunca crea vtdocs-sesion", async () => {
  const { leerMarca } = await cargar();
  const c = cachesFalsas(TODAS);
  assert.equal(await leerMarca(c), null);
  assert.ok(!c.almacen.has(SESION), "leer no crea la caché");
  assert.deepEqual(c.abiertas, []);
  await ponerMarca(c, { ms: hace(2) });
  assert.equal(await leerMarca(c), hace(2));
  for (const malo of ["no json", "{}", JSON.stringify({ ms: "1" }), JSON.stringify({ ms: null }), "null"]) {
    const c2 = cachesFalsas();
    await ponerMarca(c2, malo);
    assert.equal(await leerMarca(c2), null, malo);
  }
  for (const raro of [null, undefined, {}, { has: async () => true, open: async () => { throw new Error("x"); } }]) {
    assert.equal(await leerMarca(raro), null);
  }
});

// ---------- renovar la marca ----------

test("o2b · renovarMarca: escribe {ms: ahora()} en vtdocs-sesion y no toca nada si todo seguía vigente", async () => {
  const { renovarMarca } = await cargar();
  const c = cachesFalsas(TODAS);
  await ponerMarca(c, { ms: hace(1) });
  assert.equal(await renovarMarca({ caches: c, ahora: () => AHORA }), true);
  assert.equal(await marcaEn(c), AHORA);
  assert.deepEqual(nombres(c), [...TODAS, SESION].sort());
  assert.deepEqual(c.puts.map((p) => [p.nombre, ruta(p.url)]), [[SESION, CLAVE]], "solo escribe la marca");
});

test("o2b · renovarMarca borra antes lo vencido con la marca anterior (renovar no revive copias vencidas)", async () => {
  const { renovarMarca } = await cargar();
  const c = cachesFalsas(TODAS);
  await ponerMarca(c, { ms: hace(8) });
  assert.equal(await renovarMarca({ caches: c, ahora: () => AHORA }), true);
  assert.deepEqual(nombres(c), ["vtdocs-base-4", DESCARGA, "otra-app", SESION].sort(), "páginas (todas las versiones) fuera; descarga vigente queda");
  const c2 = cachesFalsas(TODAS);
  await ponerMarca(c2, { ms: hace(31) });
  await renovarMarca({ caches: c2, ahora: () => AHORA });
  assert.deepEqual(nombres(c2), ["vtdocs-base-4", "otra-app", SESION].sort(), "páginas y descarga fuera");
  assert.equal(await marcaEn(c2), AHORA);
});

test("o2b · renovarMarca sin marca anterior (o en el futuro): borra páginas y descargas antes de escribir", async () => {
  const { renovarMarca } = await cargar();
  for (const preparar of [async () => {}, async (c) => ponerMarca(c, { ms: AHORA + DIA }), async (c) => ponerMarca(c, "roto")]) {
    const c = cachesFalsas(TODAS);
    await preparar(c);
    assert.equal(await renovarMarca({ caches: c, ahora: () => AHORA }), true);
    assert.deepEqual(nombres(c), ["vtdocs-base-4", "otra-app", SESION].sort());
    assert.equal(await marcaEn(c), AHORA);
  }
});

test("o2b · renovarMarca: si borrar lo vencido falla no escribe la marca; sin Cache API, sin open/has o si put lanza devuelve false; nunca lanza", async () => {
  const { renovarMarca } = await cargar();
  const c = cachesFalsas(TODAS, { fallaBorrar: ["vtdocs-paginas-3"] });
  await ponerMarca(c, { ms: hace(8) });
  assert.equal(await renovarMarca({ caches: c, ahora: () => AHORA }), false);
  assert.equal(await marcaEn(c), hace(8), "la marca vieja sigue: lo vencido no revive");
  const lleno = cachesFalsas(TODAS, { fallaPut: true });
  assert.equal(await renovarMarca({ caches: lleno, ahora: () => AHORA }), false);
  for (const raro of [null, undefined, { keys: async () => [], delete: async () => true }]) {
    assert.equal(await renovarMarca({ caches: raro, ahora: () => AHORA }), false);
  }
  const conPocas = { keys: async () => ["vtdocs-paginas-4"], delete: async () => { throw new Error("no"); } };
  await assert.doesNotReject(renovarMarca({ caches: conPocas, ahora: () => AHORA }));
});

// ---------- renovar al cargar el usuario ----------

test("o2b · alCargarUsuario renueva la marca cuando /auth/me da el mismo usuario guardado (sin distinguir mayúsculas)", async () => {
  const { alCargarUsuario, CLAVE_USUARIO } = await cargarPwa();
  const doc = { getElementById: () => ({ textContent: "" }) };
  const c = cachesFalsas(TODAS);
  await ponerMarca(c, { ms: hace(3) });
  await alCargarUsuario({ login: "CyuxSz" }, { doc, caches: c, almacen: almacenFalso({ [CLAVE_USUARIO]: "cyuxsz" }), ahora: () => AHORA });
  assert.equal(await marcaEn(c), AHORA);
});

test("o2b · alCargarUsuario con otro usuario: purga y luego renueva (la marca es del usuario nuevo)", async () => {
  const { alCargarUsuario, CLAVE_USUARIO } = await cargarPwa();
  const doc = { getElementById: () => null };
  const c = cachesFalsas(TODAS);
  await ponerMarca(c, { ms: hace(3) });
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana" });
  await alCargarUsuario({ login: "beto" }, { doc, caches: c, almacen, ahora: () => AHORA });
  assert.equal(almacen.getItem(CLAVE_USUARIO), "beto");
  assert.ok(!nombres(c).some((n) => n.startsWith("vtdocs-paginas-") || n.startsWith("vtdocs-descarga-")), "lo de ana se borró");
  assert.equal(await marcaEn(c), AHORA);
});

test("o2b · alCargarUsuario no renueva sin sesión, si la purga por cambio de usuario falla o si el almacén no se puede leer", async () => {
  const { alCargarUsuario, CLAVE_USUARIO } = await cargarPwa();
  const doc = { getElementById: () => null };
  for (const me of [null, undefined, {}, { login: "" }]) {
    const c = cachesFalsas(TODAS);
    await ponerMarca(c, { ms: hace(3) });
    await alCargarUsuario(me, { doc, caches: c, almacen: almacenFalso({ [CLAVE_USUARIO]: "ana" }), ahora: () => AHORA });
    assert.equal(await marcaEn(c), hace(3), `sin sesión (${JSON.stringify(me)}) no renueva`);
  }
  const falla = cachesFalsas(TODAS, { fallaBorrar: ["vtdocs-paginas-4"] });
  await ponerMarca(falla, { ms: hace(3) });
  await alCargarUsuario({ login: "beto" }, { doc, caches: falla, almacen: almacenFalso({ [CLAVE_USUARIO]: "ana" }), ahora: () => AHORA });
  assert.equal(await marcaEn(falla), hace(3), "la purga falló: las copias de ana no se renuevan");
  const bloqueado = () => {
    throw Object.assign(new Error("insecure"), { name: "SecurityError" });
  };
  const c = cachesFalsas(TODAS);
  await ponerMarca(c, { ms: hace(3) });
  await assert.doesNotReject(alCargarUsuario({ login: "ana" }, { doc, caches: c, almacen: bloqueado, ahora: () => AHORA }));
  assert.equal(await marcaEn(c), hace(3), "sin almacén no se sabe quién es: no renueva");
});

test("o2b · limpiarAlSalir borra también la marca (vtdocs-sesion)", async () => {
  const { limpiarAlSalir } = await cargarPwa();
  const c = cachesFalsas(TODAS);
  await ponerMarca(c, { ms: hace(1) });
  await limpiarAlSalir({ caches: c, almacen: almacenFalso(), maxMs: 200 });
  assert.deepEqual(nombres(c), ["otra-app"]);
});

// ---------- descarga.ts: páginas en la meta y versión del sitio ----------

function respuesta(status, { type = "basic", redirected = false, cuerpo = "x", json } = {}) {
  const r = new Response(json !== undefined ? JSON.stringify(json) : cuerpo, { status, headers: json !== undefined ? { "content-type": "application/json" } : {} });
  const marcar = (x) => {
    Object.defineProperty(x, "type", { value: type });
    Object.defineProperty(x, "redirected", { value: redirected });
    const clonar = x.clone.bind(x);
    Object.defineProperty(x, "clone", { value: () => marcar(clonar()) });
    return x;
  };
  return marcar(r);
}

const LISTA = {
  version: VERSION,
  urls: ["/", "/uuv/", "/uuv/software/", "/_astro/a.css", "/pagefind/pagefind.js", "/uuv/img/foto.png"],
  hardware: [{ proyecto: "uuv", disciplina: "electronica" }],
};

function fetchFalso(rutas = {}) {
  const llamadas = [];
  const fn = async (entrada, init = {}) => {
    const r = ruta(typeof entrada === "string" ? entrada : entrada.url);
    llamadas.push({ ruta: r, init });
    if (Object.hasOwn(rutas, r)) return rutas[r](init);
    if (r === "/descarga.json") return respuesta(200, { json: LISTA });
    if (r === "/api/hardware/?proyecto=uuv&disciplina=electronica") return respuesta(200, { json: { paginas: [{ slug: "motor" }, { slug: "bateria" }] } });
    return respuesta(200, { cuerpo: `cuerpo ${r}` });
  };
  return { fn, llamadas };
}

test("o2b · la meta de la descarga cuenta las páginas: rutas con barra final y páginas de hardware (no recursos ni índices)", async () => {
  const { descargar, leerDescarga } = await cargarDescarga();
  const c = cachesFalsas();
  const r = await descargar({ caches: c, fetch: fetchFalso().fn, origen: ORIGEN, ahora: () => AHORA, storage: null, almacen: null });
  assert.equal(r.estado, "lista");
  assert.equal(r.paginas, 5, "/, /uuv/, /uuv/software/ y las páginas motor y bateria");
  assert.equal((await leerDescarga(c)).paginas, 5);
  const omitida = await descargar({
    caches: cachesFalsas(),
    fetch: fetchFalso({ "/uuv/": () => respuesta(404) }).fn,
    origen: ORIGEN,
    ahora: () => AHORA + 1,
    storage: null,
    almacen: null,
  });
  assert.equal(omitida.paginas, 4, "solo cuenta lo que se guardó");
});

test("o2b · consultarVersion: la versión de /descarga.json (mismas opciones que la descarga); null si no es 200 basic, no es válida o no hay red; nunca lanza", async () => {
  const { consultarVersion } = await cargarDescarga();
  const f = fetchFalso();
  assert.equal(await consultarVersion({ fetch: f.fn, origen: ORIGEN }), VERSION);
  assert.equal(f.llamadas.length, 1);
  assert.equal(f.llamadas[0].ruta, "/descarga.json");
  const init = f.llamadas[0].init;
  assert.equal(init.credentials, "same-origin");
  assert.equal(init.redirect, "manual");
  assert.equal(init.cache, "no-store");
  assert.equal(new Headers(init.headers).get("x-vtdocs-descarga"), "1");
  assert.equal(new Headers(init.headers).get("authorization"), null);
  const casos = {
    401: () => respuesta(401),
    "redirección": () => respuesta(302, { type: "opaqueredirect" }),
    redirigida: () => respuesta(200, { json: LISTA, redirected: true }),
    opaca: () => respuesta(200, { json: LISTA, type: "opaque" }),
    "versión mala": () => respuesta(200, { json: { ...LISTA, version: "XYZ" } }),
    "no json": () => respuesta(200, { cuerpo: "<html>" }),
    "sin red": () => {
      throw new TypeError("Failed to fetch");
    },
  };
  for (const [nombre, fn] of Object.entries(casos)) {
    const ff = fetchFalso({ "/descarga.json": fn });
    assert.equal(await consultarVersion({ fetch: ff.fn, origen: ORIGEN }), null, nombre);
  }
  await assert.doesNotReject(consultarVersion({}));
});

// ---------- revisión 1: renovarMarca y «Salir» en otra pestaña ----------

test("o2b r1 · renovarMarca vuelve a comprobar el usuario justo antes de escribir: si cambió o desapareció (o la comprobación lanza), no escribe", async () => {
  const { renovarMarca } = await cargar();
  const casos = [
    ["sale a mitad del borrado", () => false],
    ["la comprobación lanza", () => {
      throw new Error("almacén bloqueado");
    }],
  ];
  for (const [nombre, despues] of casos) {
    const c = cachesFalsas(TODAS);
    await ponerMarca(c, { ms: hace(8) });
    // El usuario sigue siendo el mismo hasta que empieza el borrado de lo vencido (otra pestaña pulsa «Salir»).
    let salio = false;
    const borrar = c.delete.bind(c);
    c.delete = async (n) => {
      salio = true;
      return borrar(n);
    };
    const mismoUsuario = () => (salio ? despues() : true);
    assert.equal(await renovarMarca({ caches: c, ahora: () => AHORA, mismoUsuario }), false, nombre);
    assert.deepEqual(c.puts.filter((p) => p.nombre === SESION), [], `${nombre}: no escribe la marca`);
    assert.equal(await marcaEn(c), hace(8), `${nombre}: la marca vieja sigue`);
  }
  const ok = cachesFalsas(TODAS);
  await ponerMarca(ok, { ms: hace(8) });
  assert.equal(await renovarMarca({ caches: ok, ahora: () => AHORA, mismoUsuario: () => true }), true);
  assert.equal(await marcaEn(ok), AHORA, "mismo usuario: escribe");
});

test("o2b r1 · alCargarUsuario no renueva si el usuario guardado cambia o se borra («Salir» en otra pestaña) mientras renueva", async () => {
  const { alCargarUsuario, CLAVE_USUARIO } = await cargarPwa();
  const doc = { getElementById: () => null };
  for (const [nombre, salir] of [
    ["sale", (almacen, c) => {
      almacen.removeItem(CLAVE_USUARIO);
      for (const n of [...c.almacen.keys()]) if (n.startsWith("vtdocs-")) c.almacen.delete(n);
    }],
    ["entra otro", (almacen) => almacen.setItem(CLAVE_USUARIO, "beto")],
  ]) {
    const c = cachesFalsas(TODAS);
    await ponerMarca(c, { ms: hace(8) });
    const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana" });
    // El primer borrado de lo vencido (ya dentro de renovarMarca) coincide con el cambio en la otra pestaña.
    let hecho = false;
    const borrar = c.delete.bind(c);
    c.delete = async (n) => {
      if (!hecho) {
        hecho = true;
        salir(almacen, c);
      }
      return borrar(n);
    };
    await alCargarUsuario({ login: "ana" }, { doc, caches: c, almacen, ahora: () => AHORA });
    assert.ok(hecho, `${nombre}: renovarMarca empezó a borrar lo vencido`);
    assert.deepEqual(c.puts.filter((p) => p.nombre === SESION), [], `${nombre}: no escribe la marca`);
    if (nombre === "sale") assert.ok(!c.almacen.has(SESION), "no recrea vtdocs-sesion tras «Salir»");
    else assert.equal(await marcaEn(c), hace(8), "la marca no se renueva para otro usuario");
  }
});
