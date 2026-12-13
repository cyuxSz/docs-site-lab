// Lote bajas-descarga · hallazgos BAJA pendientes de O2a (descarga) y O2b (leer sin conexión).
// - src/lib/descarga.ts: si la lectura inicial del marcador de sesión (vtdocs-usuario) falla, la descarga no se cancela
//   por eso. Si la inicial es una cadena y la final falla, se cancela (falla cerrado). Un cambio real del marcador
//   leído en las dos lecturas sigue cancelando.
// - tools/lista-descarga.mjs: data-hw-proyecto / data-hw-disciplina se leen bien con entidades HTML, comillas simples
//   o dobles, «>» dentro de otro atributo entre comillas, y sin confundir el texto de otro atributo con el atributo. El
//   valor se valida (y se comprueba si es restringido) después de decodificar.
// - src/lib/caducidad.ts: si «Salir» ocurre en otra pestaña mientras renovarMarca abre vtdocs-sesion (abrir la recrea),
//   al terminar no queda una vtdocs-sesion vacía.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { DEMO } from "./fixtures/acceso-demo.mjs";

const ORIGEN = "https://docs.ejemplo.dev";
const VERSION = "0123456789abcdef";
const AHORA = Date.UTC(2026, 11, 10, 12, 0, 0);
const DIA = 864e5;
const SESION = "vtdocs-sesion";
const CLAVE_SESION = "/__vtdocs/sesion";
const abs = (u) => new URL(u, ORIGEN).href;
const ruta = (u) => {
  const x = new URL(u, ORIGEN);
  return x.pathname + x.search;
};

// ---------- dobles ----------

function cachesFalsas() {
  const almacen = new Map();
  const abiertas = [];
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
    abiertas,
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

function respuesta(status, { cuerpo = "x", json } = {}) {
  const marcar = (r) => {
    Object.defineProperty(r, "type", { value: "basic" });
    Object.defineProperty(r, "redirected", { value: false });
    const clonar = r.clone.bind(r);
    Object.defineProperty(r, "clone", { value: () => marcar(clonar()) });
    return r;
  };
  const body = json !== undefined ? JSON.stringify(json) : cuerpo;
  return marcar(new Response(body, { status, headers: json !== undefined ? { "content-type": "application/json" } : {} }));
}

const LISTA = { version: VERSION, urls: ["/", "/uuv/", "/uuv/software/", "/_astro/a.css"], hardware: [] };

function fetchFalso(rutas = {}) {
  return async (entrada) => {
    const r = ruta(typeof entrada === "string" ? entrada : entrada.url);
    if (Object.hasOwn(rutas, r)) return await rutas[r]();
    if (r === "/descarga.json") return respuesta(200, { json: LISTA });
    if (r === "/auth/me") return respuesta(200, { json: { login: "cyuxSz" } });
    return respuesta(200, { cuerpo: `cuerpo ${r}` });
  };
}

// Almacén del marcador que lanza en las lecturas cuyo número (1, 2, …) está en `fallan`.
function almacenQueFalla(fallan, valor = "cyuxSz") {
  let lecturas = 0;
  return {
    get lecturas() {
      return lecturas;
    },
    getItem(k) {
      lecturas++;
      if (fallan.includes(lecturas)) throw new DOMException("Acceso denegado", "SecurityError");
      return k === "vtdocs-usuario" ? valor : null;
    },
  };
}

const deps = (extra = {}) => ({ origen: ORIGEN, ahora: () => AHORA, storage: { persist: async () => true }, ...extra });
const descargasDe = (c) => [...c.almacen.keys()].filter((n) => n.startsWith("vtdocs-descarga-"));

// ---------- criterio 1: lectura del marcador que falla solo una vez ----------

test("bd · descargar(): si la primera lectura del marcador lanza y la segunda funciona, no se cancela", async () => {
  const { descargar } = await import("../src/lib/descarga.ts");
  for (const forma of ["objeto", "función"]) {
    const c = cachesFalsas();
    const a = almacenQueFalla([1]);
    const r = await descargar(deps({ caches: c, fetch: fetchFalso(), almacen: forma === "objeto" ? a : () => a }));
    assert.ok(a.lecturas >= 2, `${forma}: se leyó el marcador al empezar y al terminar`);
    assert.equal(r.estado, "lista", `${forma}: un fallo de lectura no cancela`);
    assert.equal(descargasDe(c).length, 1, `${forma}: la descarga queda guardada`);
  }
});

test("bd · descargar(): si la primera lectura del marcador es una cadena y la segunda lanza, se cancela (falla cerrado)", async () => {
  const { descargar } = await import("../src/lib/descarga.ts");
  for (const forma of ["objeto", "función"]) {
    const c = cachesFalsas();
    const a = almacenQueFalla([2], "ana");
    const r = await descargar(deps({ caches: c, fetch: fetchFalso(), almacen: forma === "objeto" ? a : () => a }));
    assert.equal(r.estado, "cancelada", `${forma}: lectura final fallida tras usuario conocido cancela`);
    assert.deepEqual(descargasDe(c), [], `${forma}: sin caché nueva`);
  }
});

test("bd · descargar(): si la primera lectura lanza y la segunda devuelve \"ana\", sigue sin cancelar", async () => {
  const { descargar } = await import("../src/lib/descarga.ts");
  const c = cachesFalsas();
  const a = almacenQueFalla([1], "ana");
  const r = await descargar(deps({ caches: c, fetch: fetchFalso(), almacen: a }));
  assert.equal(r.estado, "lista");
  assert.equal(descargasDe(c).length, 1);
});

test("bd · descargar(): si la función del almacén lanza solo en la lectura final tras un usuario conocido, se cancela", async () => {
  const { descargar } = await import("../src/lib/descarga.ts");
  const c = cachesFalsas();
  let llamadas = 0;
  const almacen = () => {
    llamadas++;
    if (llamadas === 2) throw new DOMException("Acceso denegado", "SecurityError");
    return { getItem: (k) => (k === "vtdocs-usuario" ? "ana" : null) };
  };
  const r = await descargar(deps({ caches: c, fetch: fetchFalso(), almacen }));
  assert.equal(r.estado, "cancelada");
  assert.deepEqual(descargasDe(c), []);
});

test("bd · descargar(): si la función del almacén lanza solo en la lectura inicial, no se cancela", async () => {
  const { descargar } = await import("../src/lib/descarga.ts");
  const c = cachesFalsas();
  let llamadas = 0;
  const almacen = () => {
    llamadas++;
    if (llamadas === 1) throw new DOMException("Acceso denegado", "SecurityError");
    return { getItem: (k) => (k === "vtdocs-usuario" ? "ana" : null) };
  };
  const r = await descargar(deps({ caches: c, fetch: fetchFalso(), almacen }));
  assert.equal(r.estado, "lista");
  assert.equal(descargasDe(c).length, 1);
});

test("bd · descargar(): con las dos lecturas legibles, un cambio real del marcador sigue cancelando", async () => {
  const { descargar } = await import("../src/lib/descarga.ts");
  for (const [nombre, despues] of [["sale", null], ["entra otra persona", "otra"]]) {
    const c = cachesFalsas();
    let valor = "cyuxSz";
    const almacen = { getItem: (k) => (k === "vtdocs-usuario" ? valor : null) };
    const fetch = fetchFalso({
      "/uuv/software/": async () => {
        valor = despues;
        return respuesta(200);
      },
    });
    const r = await descargar(deps({ caches: c, fetch, almacen }));
    assert.equal(r.estado, "cancelada", nombre);
    assert.deepEqual(descargasDe(c), [], `${nombre}: sin caché nueva`);
  }
});

// ---------- criterio 2: data-hw-proyecto robusto ----------

function distFalso(archivos) {
  const dir = mkdtempSync(join(tmpdir(), "bd-dist-"));
  for (const [rel, contenido] of Object.entries(archivos)) {
    const p = join(dir, ...rel.split("/"));
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, contenido);
  }
  return dir;
}

const claves = (hw) => hw.map((h) => `${h.proyecto}/${h.disciplina}`).sort();

test("bd · generarLista: data-hw-* con entidades HTML numéricas (decimales y hexadecimales) se decodifican antes de validar", async () => {
  const { generarLista } = await import("../tools/lista-descarga.mjs");
  const dir = distFalso({
    "index.html": "<h1>Portada</h1>",
    "vtol/electronica/index.html": '<div data-hw-proyecto="v&#x74;ol" data-hw-disciplina="electr&#111;nica"></div>',
    "mi-proy/mecanica/index.html": '<div data-hw-proyecto="mi&#45;proy" data-hw-disciplina="mec&#X61;nica"></div>',
    "asv/software/index.html": '<div data-hw-proyecto="asv" data-hw-disciplina="soft&#x2010;ware"></div>',
    "usv/x/index.html": '<div data-hw-proyecto="usv&#95;2" data-hw-disciplina="potencia"></div>',
  });
  try {
    const { hardware } = generarLista(dir, { restringidos: DEMO });
    assert.ok(claves(hardware).includes("vtol/electronica"), "&#x74; y &#111; decodificados");
    assert.ok(claves(hardware).includes("mi-proy/mecanica"), "&#45; y &#X61; decodificados");
    assert.ok(claves(hardware).includes("usv_2/potencia"), "&#95; decodificado");
    // &#x2010; es U+2010, no un guion ASCII: tras decodificar no cumple DISCIPLINA y se ignora.
    assert.ok(!claves(hardware).some((k) => k.startsWith("asv/")), "lo decodificado se valida");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bd · generarLista: comillas simples, dobles o sin comillas, y «>» dentro de otro atributo entre comillas", async () => {
  const { generarLista } = await import("../tools/lista-descarga.mjs");
  const dir = distFalso({
    "a/index.html": "<div data-hw-proyecto='uuv' data-hw-disciplina='electronica'></div>",
    "b/index.html": '<div data-hw-proyecto=vtol data-hw-disciplina="mecanica"></div>',
    "c/index.html": '<div title="a > b" data-hw-proyecto="asv" data-hw-disciplina="electronica"></div>',
    "d/index.html": "<div data-hw-usado-por='[{\"x\":\"1>0\"}]' data-hw-proyecto=\"usv\" data-hw-disciplina=\"potencia\"></div>",
    // Lo que produce Astro: JSON con &quot; en un atributo entre comillas dobles.
    "e/index.html": '<div class="doc doc-wiki" data-hw-proyecto="rov" data-hw-disciplina="mecanica" data-hw-etiqueta="Mecánica" data-hw-usado-por="[{&quot;p&quot;:&quot;a&gt;b&quot;}]"></div>',
  });
  try {
    const { hardware } = generarLista(dir, { restringidos: DEMO });
    assert.deepEqual(claves(hardware), ["asv/electronica", "rov/mecanica", "usv/potencia", "uuv/electronica", "vtol/mecanica"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bd · generarLista: el texto de otro atributo que parece data-hw-* no cuenta como atributo", async () => {
  const { generarLista } = await import("../tools/lista-descarga.mjs");
  const dir = distFalso({
    "a/index.html": `<div title='x data-hw-proyecto="malo" data-hw-disciplina="malo"' data-hw-proyecto="asv" data-hw-disciplina="electronica"></div>`,
    "b/index.html": `<div data-x="  data-hw-disciplina=otra" data-hw-proyecto="usv" data-hw-disciplina="potencia"></div>`,
    // Solo dentro del valor de otro atributo: no hay hardware.
    "c/index.html": `<div title=' data-hw-proyecto="rov" data-hw-disciplina="mecanica"'></div>`,
  });
  try {
    const { hardware } = generarLista(dir, { restringidos: DEMO });
    assert.deepEqual(claves(hardware), ["asv/electronica", "usv/potencia"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bd · generarLista: entidades que forman rutas, entidades inválidas y proyectos restringidos se rechazan sin lanzar", async () => {
  const { generarLista } = await import("../tools/lista-descarga.mjs");
  const dir = distFalso({
    "a/index.html": '<div data-hw-proyecto="uuv&#47;..&#47;x" data-hw-disciplina="electronica"></div>',
    "b/index.html": '<div data-hw-proyecto="uuv" data-hw-disciplina="&#0;&#x110000;&#xD800;"></div>',
    "c/index.html": '<div data-hw-proyecto="restringido&#45;demo" data-hw-disciplina="electronica"></div>',
    "d/index.html": '<div data-hw-proyecto="RESTRINGIDO&#x2D;DEMO" data-hw-disciplina="electronica"></div>',
    "e/index.html": '<div data-hw-proyecto="uuv&amp;x" data-hw-disciplina="electronica"></div>',
    "f/index.html": '<div data-hw-proyecto="&noexiste;" data-hw-disciplina="electronica"></div>',
    "g/index.html": '<div data-hw-proyecto="v&#x74;ol" data-hw-disciplina="electronica"></div>',
  });
  try {
    const { hardware } = generarLista(dir, { restringidos: DEMO });
    assert.deepEqual(claves(hardware), ["vtol/electronica"], "solo el valor válido tras decodificar");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- criterio 3: vtdocs-sesion vacía tras «Salir» en otra pestaña ----------

async function ponerMarca(c, ms) {
  await (await c.open(SESION)).put(CLAVE_SESION, new Response(JSON.stringify({ ms })));
  c.abiertas.length = 0;
}

test("bd · renovarMarca: «Salir» en otra pestaña mientras se abre vtdocs-sesion no deja una caché vacía recreada", async () => {
  const { renovarMarca } = await import("../src/lib/caducidad.ts");
  for (const [nombre, conMarca, despues] of [
    ["sin marca anterior, sale", false, () => false],
    ["con marca anterior, sale", true, () => false],
    ["la comprobación lanza", true, () => {
      throw new Error("almacén bloqueado");
    }],
  ]) {
    const c = cachesFalsas();
    if (conMarca) await ponerMarca(c, AHORA - DIA);
    let salio = false;
    const abrir = c.open.bind(c);
    c.open = async (n) => {
      if (n === SESION && !salio) {
        // La otra pestaña sale justo ahora: borra todas las vtdocs-* y el marcador.
        salio = true;
        for (const k of [...c.almacen.keys()]) if (k.startsWith("vtdocs-")) c.almacen.delete(k);
      }
      return abrir(n);
    };
    const mismoUsuario = () => (salio ? despues() : true);
    assert.equal(await renovarMarca({ caches: c, ahora: () => AHORA, mismoUsuario }), false, nombre);
    assert.equal(c.almacen.has(SESION), false, `${nombre}: no queda vtdocs-sesion`);
  }
});

test("bd · renovarMarca: si borrar la vtdocs-sesion recreada lanza, devuelve false y no lanza", async () => {
  const { renovarMarca } = await import("../src/lib/caducidad.ts");
  const c = cachesFalsas();
  let salio = false;
  let intentos = 0;
  const abrir = c.open.bind(c);
  c.open = async (n) => {
    if (n === SESION) salio = true;
    return abrir(n);
  };
  const borrar = c.delete.bind(c);
  c.delete = async (n) => {
    if (n === SESION) {
      intentos++;
      throw new Error("no se pudo borrar");
    }
    return borrar(n);
  };
  const r = await renovarMarca({ caches: c, ahora: () => AHORA, mismoUsuario: () => !salio });
  assert.equal(r, false);
  assert.ok(intentos >= 1, "se intentó borrar vtdocs-sesion");
});

test("bd · renovarMarca: si el usuario ya no es el mismo antes de abrir, no abre vtdocs-sesion (no la crea)", async () => {
  const { renovarMarca } = await import("../src/lib/caducidad.ts");
  const c = cachesFalsas();
  assert.equal(await renovarMarca({ caches: c, ahora: () => AHORA, mismoUsuario: () => false }), false);
  assert.ok(!c.abiertas.includes(SESION));
  assert.equal(c.almacen.has(SESION), false);
});

test("bd · renovarMarca: con el mismo usuario hasta el final, escribe la marca y la caché sigue", async () => {
  const { renovarMarca, leerMarca } = await import("../src/lib/caducidad.ts");
  const c = cachesFalsas();
  assert.equal(await renovarMarca({ caches: c, ahora: () => AHORA, mismoUsuario: () => true }), true);
  assert.equal(await leerMarca(c), AHORA);
});
