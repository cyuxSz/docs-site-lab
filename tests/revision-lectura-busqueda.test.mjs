// Correcciones de la revisión: historial de lectura por cuenta, búsqueda parcial, bloques, grafo pequeño y auditoría.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM, VirtualConsole } from "jsdom";
import { buscarHardware, MAX_PAGINAS, MAX_RESULTADOS } from "../lib/buscar-hardware.mjs";
import { clienteD1 } from "../lib/almacen-d1.mjs";
import { crearHandler } from "../lib/hardware-core.mjs";
import { cargarProyectosRuntime } from "../lib/proyectos-core.mjs";
import { textoEstado } from "../src/lib/busqueda-hardware.ts";
import { almacenDeCuenta, claveDeCuenta } from "../src/lib/cuenta-lectura.ts";
import { altoPocos, cambiaElAncho, encuadrarPocos, fueraDeVista, LETRA_POCOS } from "../src/lib/encuadre-pocos.ts";
import { tramosGrupo } from "../src/lib/seccion-tablero.ts";
import { contarLeidas, leidas, marcarLeida, rutaParaMarcar, rutasLegibles } from "../src/lib/progreso-lectura.ts";
import { alCargarUsuario, CLAVE_USUARIO, EVENTO_USUARIO_COMPROBADO, limpiarAlSalir } from "../src/lib/pwa.ts";
import { almacenSeguro } from "../src/lib/rutas.ts";
import { partirLectura } from "../src/lib/wiki-lectura.mjs";
import { bloquesDeCodigo } from "../lib/texto-md.mjs";
import { bloquesSinIdea } from "../tools/bloques-md.mjs";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const leer = (rel) => readFileSync(join(RAIZ, rel), "utf8").replace(/\r\n/g, "\n");
const compilar = (...rutas) => buildSync({ entryPoints: rutas.map((r) => join(RAIZ, r)), outdir: "x", bundle: true, platform: "browser", format: "iife", write: false }).outputFiles.map((f) => f.text);
const esperar = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const ventanas = [];
after(() => ventanas.forEach((w) => w.close()));

// ---------- Historial por cuenta ----------
// El <script> de Base.astro tal cual está escrito, con todo lo que importa.
const BASE = buildSync({
  stdin: { contents: leer("src/layouts/Base.astro").match(/\n    <script>\n([\s\S]*?)\n    <\/script>/)[1], loader: "ts", resolveDir: join(RAIZ, "src/layouts") },
  bundle: true, platform: "browser", format: "iife", write: false,
}).outputFiles[0].text;
// Lo que ese script espera encontrar siempre en la página.
const CABECERA = '<button id="tema"></button><button id="to-top" hidden></button><dialog id="search"><button data-search-close></button><div id="pagefind"></div></dialog>';
const BLOQUES = compilar("src/scripts/lectura.ts", "src/scripts/barras.ts");
const NAV = leer("src/components/WikiLectura.astro").match(/<nav class="wiki-pasos"[\s\S]*?<\/nav>/)[0];
const PAGINA = '<h1>P</h1><h2 id="uno">Uno</h2><p id="d1">a</p><h2 id="dos">Dos</h2><p>b</p><h2 id="tres">Tres</h2><p>c</p>';
const CLAVE = "lectura:bloques:/uuv/p/";

// Una pestaña del portal sobre un localStorage compartido, como dos pestañas del mismo perfil.
function pestana(datos, { hash = "", enfoque = true } = {}) {
  // jsdom no recarga: avisa de que no sabe navegar, y así se cuentan las recargas.
  let recargas = 0;
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (e) => { if (/navigation/.test(e.message)) recargas++; else throw e; });
  const { window: w } = new JSDOM(`<!doctype html><html data-enfoque-wiki="1"${enfoque ? ' data-enfoque="1"' : ""}><body><main><div data-pagina data-route="/uuv/p/"></div>
    <article class="prose"><div class="wiki-cuerpo">${partirLectura(PAGINA).cuerpo}</div>${NAV}</article><button data-barra="izq"></button><button data-boton-enfoque></button></main>
    <div data-resaltado hidden><span data-resaltado-texto></span></div>${CABECERA}</body></html>`, { url: `https://docs.ejemplo/uuv/p/${hash}`, runScripts: "outside-only", pretendToBeVisual: true, virtualConsole });
  ventanas.push(w);
  Object.defineProperty(w, "localStorage", { value: almacenLocal(datos) });
  const alAbrir = datos.get(CLAVE_USUARIO) ?? null;
  if (enfoque) datos.set("wiki:enfoque", "1");
  w.matchMedia = () => ({ matches: false, addEventListener() {} });
  w.Element.prototype.scrollIntoView = () => {};
  BLOQUES.forEach((js) => w.eval(js));
  const d = w.document;
  return {
    w, d,
    entrar: (login) => alCargarUsuario(login && { login }, { doc: d, caches: undefined, almacen: w.localStorage, alAbrir }),
    // Carga Base.astro con `pedir` como respuesta del servidor y espera a que termine de comprobar la sesión.
    cargarBase: async (pedir) => {
      const pedidas = [];
      w.fetch = (url) => (pedidas.push(url), pedir());
      const comprobada = new Promise((r) => d.addEventListener(EVENTO_USUARIO_COMPROBADO, r, { once: true }));
      w.eval(BASE);
      await comprobada;
      return pedidas;
    },
    recargas: () => recargas,
    // Otra pestaña cambió el usuario guardado: el navegador avisa y se vuelve a preguntar de quién es la sesión.
    avisar: () => w.dispatchEvent(new w.StorageEvent("storage", { key: CLAVE_USUARIO })),
    marcas: () => [...d.querySelectorAll(".wiki-revisado")].map((m) => m.closest("summary").querySelector("h2").id),
    visible: () => [...d.querySelectorAll(".wiki-estacion > details")].filter((p) => !p.closest("[hidden]")).map((p) => p.querySelector("h2").id),
    siguiente: () => d.querySelector("[data-paso-siguiente]").click(),
  };
}
const almacenLocal = (datos) => ({
  getItem: (k) => datos.get(k) ?? null,
  setItem: (k, v) => void datos.set(k, String(v)),
  removeItem: (k) => void datos.delete(k),
  key: (i) => [...datos.keys()][i] ?? null,
  get length() { return datos.size; },
});

test("bloques revisados: otra cuenta no ve los de la anterior y al volver la primera sigue donde estaba", async () => {
  const datos = new Map();
  const ana = pestana(datos);
  await ana.entrar("Ana");
  ana.siguiente();
  assert.deepEqual(ana.marcas(), ["uno"]);
  await limpiarAlSalir({ caches: undefined, almacen: ana.w.localStorage });
  const beto = pestana(datos);
  assert.deepEqual(beto.marcas(), []);
  await beto.entrar("beto");
  assert.deepEqual([beto.marcas(), beto.visible()], [[], ["uno"]]);
  const otraVez = pestana(datos);
  await otraVez.entrar("ana");
  assert.deepEqual([otraVez.marcas(), otraVez.visible()], [["uno"], ["dos"]], "el login no distingue mayúsculas");
});

test("bloques revisados: entra otra cuenta sin que la anterior saliera; no se ve nada antes de comprobar la sesión", async () => {
  const datos = new Map([[CLAVE_USUARIO, "ana"], [claveDeCuenta("ana", CLAVE), '["uno"]']]);
  const beto = pestana(datos);
  assert.deepEqual(beto.marcas(), []);
  await beto.entrar("beto");
  assert.deepEqual(beto.marcas(), []);
});

test("bloques revisados: una pestaña antigua de otra cuenta sigue escribiendo en la suya", async () => {
  const datos = new Map();
  const vieja = pestana(datos);
  await vieja.entrar("ana");
  const beto = pestana(datos);
  await beto.entrar("beto");
  vieja.siguiente();
  assert.equal(datos.get(claveDeCuenta("beto", CLAVE)), undefined);
  assert.equal(datos.get(claveDeCuenta("ana", CLAVE)), '["uno"]');
});

test("bloques revisados: lo marcado antes de comprobar la cuenta no se pierde y nadie mueve a quien ya eligió paso", async () => {
  const datos = new Map([[CLAVE_USUARIO, "ana"], [claveDeCuenta("ana", CLAVE), '["dos"]']]);
  const p = pestana(datos);
  p.siguiente();
  await p.entrar("ana");
  assert.deepEqual(JSON.parse(datos.get(claveDeCuenta("ana", CLAVE))).sort(), ["dos", "uno"]);
  assert.deepEqual(p.visible(), ["dos"]);
  const ancla = pestana(new Map([[CLAVE_USUARIO, "ana"], [claveDeCuenta("ana", CLAVE), '["uno"]']]), { hash: "#d1" });
  await ancla.entrar("ana");
  assert.deepEqual(ancla.visible(), ["uno"], "el enlace a un bloque manda");
});

test("sin conexión vale la última cuenta comprobada; sin ninguna no se guarda nada", async () => {
  const datos = new Map([[CLAVE_USUARIO, "ana"], [claveDeCuenta("ana", CLAVE), '["uno"]']]);
  const p = pestana(datos);
  await p.entrar(null);
  assert.deepEqual(p.marcas(), ["uno"]);
  const vacio = new Map();
  const q = pestana(vacio);
  await q.entrar(null);
  q.siguiente();
  assert.deepEqual([...vacio.keys()].filter((k) => k.includes("bloques")), []);
});

test("páginas leídas: también van por cuenta", () => {
  const alm = almacenSeguro(() => local);
  const local = almacenLocal(new Map());
  marcarLeida(almacenDeCuenta(alm, "ana"), "uuv", "/uuv/a/");
  assert.deepEqual(leidas(almacenDeCuenta(alm, "ANA"), "uuv"), ["/uuv/a/"]);
  assert.deepEqual(leidas(almacenDeCuenta(alm, "beto"), "uuv"), []);
});

test("historial de antes, sin cuenta: no se atribuye a nadie ni se borra", async () => {
  const LEIDAS = "lectura:uuv:leidas";
  const casos = [
    ["mismo usuario guardado", "ana", "ana", '["uno"]'],
    ["entra otra cuenta", "ana", "beto", '["uno"]'],
    ["la anterior cerró sesión", null, "beto", '["uno"]'],
    ["sin conexión", "ana", null, '["uno"]'],
    ["formato roto", "ana", "ana", "{roto"],
  ];
  for (const [nombre, guardado, login, bloques] of casos) {
    const viejo = [[CLAVE, bloques], [LEIDAS, '["/uuv/a/"]']];
    const datos = new Map([...viejo, ...(guardado ? [[CLAVE_USUARIO, guardado]] : [])]);
    const p = pestana(datos);
    await p.entrar(login);
    assert.deepEqual(p.marcas(), [], nombre);
    for (const cuenta of ["ana", "beto"]) {
      assert.equal(datos.has(claveDeCuenta(cuenta, CLAVE)), false, `${nombre}: ${cuenta}`);
      assert.equal(datos.has(claveDeCuenta(cuenta, LEIDAS)), false, `${nombre}: ${cuenta}`);
    }
    for (const [k, v] of viejo) assert.equal(datos.get(k), v, `${nombre}: ${k} sigue igual`);
  }
});

test("sesión rechazada: no recupera el historial de la cuenta anterior ni escribe en él; un fallo de conexión sí", async () => {
  const resp = (status, json) => async () => ({ ok: status < 300, status, json });
  const casos = [
    ["401", resp(401, async () => ({ login: null })), false],
    ["401 sin cuerpo JSON", resp(401, async () => { throw new SyntaxError("x"); }), false],
    ["403", resp(403, async () => ({})), false],
    ["200 sin login", resp(200, async () => ({ login: null })), false],
    ["200 con login vacío", resp(200, async () => ({ login: "" })), false],
    ["200 con otra forma", resp(200, async () => ({})), false],
    ["sin red", async () => { throw new TypeError("Failed to fetch"); }, true],
    ["servidor caído", resp(503, async () => ({})), true],
    ["red que responde otra página", resp(200, async () => { throw new SyntaxError("<html>"); }), true],
  ];
  const PAGINAS = claveDeCuenta("ana", "lectura:uuv:leidas");
  for (const [nombre, pedir, recupera] of casos) {
    const datos = new Map([[CLAVE_USUARIO, "ana"], [claveDeCuenta("ana", CLAVE), '["uno"]'], [PAGINAS, '["/uuv/a/"]']]);
    const p = pestana(datos);
    assert.deepEqual(await p.cargarBase(pedir), ["/auth/me"], nombre);
    assert.deepEqual(p.marcas(), recupera ? ["uno"] : [], nombre);
    p.siguiente();
    assert.equal(datos.get(claveDeCuenta("ana", CLAVE)), recupera ? '["uno","dos"]' : '["uno"]', nombre);
    assert.deepEqual(JSON.parse(datos.get(PAGINAS)).sort(), recupera ? ["/uuv/a/", "/uuv/p/"] : ["/uuv/a/"], `${nombre}: páginas leídas`);
    assert.equal(datos.get(CLAVE_USUARIO), "ana", `${nombre}: no se toca el usuario guardado`);
  }
});

const deSesion = (login) => ({ ok: Boolean(login), status: login ? 200 : 401, json: async () => ({ login }) });
const turno = () => new Promise((r) => setTimeout(r, 0));
const conHistorial = () => new Map([[CLAVE_USUARIO, "ana"], [claveDeCuenta("ana", CLAVE), '["uno"]']]);

test("rechazo después de cargar: la página deja de usar el historial y se recarga; sin respuesta, sigue igual", async () => {
  const casos = [
    ["401", async () => deSesion(null), 1],
    ["entró otra cuenta", async () => deSesion("beto"), 1],
    ["la misma cuenta", async () => deSesion("ANA"), 0],
    ["sin red", async () => { throw new TypeError("Failed to fetch"); }, 0],
    ["servidor caído", async () => ({ ok: false, status: 503, json: async () => ({}) }), 0],
  ];
  for (const [nombre, despues, recargas] of casos) {
    const datos = conHistorial();
    const p = pestana(datos);
    let pedir = async () => deSesion("ana");
    await p.cargarBase(() => pedir());
    assert.deepEqual(p.marcas(), ["uno"], nombre);
    pedir = despues;
    p.avisar();
    await turno();
    assert.equal(p.recargas(), recargas, nombre);
    p.siguiente();
    assert.equal(datos.get(claveDeCuenta("ana", CLAVE)), recargas ? '["uno"]' : '["uno","dos"]', nombre);
  }
});

test("rechazo después de cargar con un comentario a medias: no se recarga, pero el historial ya no se usa", async () => {
  const datos = conHistorial();
  const p = pestana(datos);
  let login = "ana";
  await p.cargarBase(async () => deSesion(login));
  p.d.querySelector("main").append(Object.assign(p.d.createElement("textarea"), { value: "a medias" }));
  login = null;
  p.avisar();
  await turno();
  p.siguiente();
  assert.equal(p.recargas(), 0);
  assert.equal(datos.get(claveDeCuenta("ana", CLAVE)), '["uno"]');
});

test("dos consultas de la sesión a la vez: manda la última, llegue cuando llegue", async () => {
  for (const primeroLaVieja of [false, true]) {
    const datos = conHistorial();
    const p = pestana(datos);
    const cola = [];
    const cargada = p.cargarBase(() => new Promise((r) => cola.push(r)));
    p.avisar();
    const respuestas = [() => cola[0](deSesion("ana")), () => cola[1](deSesion(null))];
    for (const responder of primeroLaVieja ? respuestas : respuestas.reverse()) {
      responder();
      await turno();
    }
    await cargada;
    p.siguiente();
    assert.deepEqual([p.marcas(), datos.get(claveDeCuenta("ana", CLAVE))], [["uno"], '["uno"]'], "solo lo de esta página, sin guardar");
    assert.equal(p.d.documentElement.dataset.cuentaLectura, undefined);
  }
});

test("rechazo mientras se comprueba la cuenta: no llega a usarse su historial", async () => {
  const d = new JSDOM("").window.document;
  const almacen = almacenLocal(conHistorial());
  for (const [dicho, cuenta] of [["ana", "ana"], [null, undefined], ["beto", undefined]]) {
    delete d.documentElement.dataset.cuentaLectura;
    await alCargarUsuario({ login: "ana" }, { doc: d, caches: undefined, almacen, sesion: () => dicho });
    assert.equal(d.documentElement.dataset.cuentaLectura, cuenta, String(dicho));
  }
});

test("sin conexión, si otra pestaña cambió de cuenta mientras cargaba, el historial no es de nadie", async () => {
  const datos = conHistorial();
  datos.set(claveDeCuenta("beto", CLAVE), '["dos"]');
  const p = pestana(datos);
  p.siguiente();
  await p.cargarBase(async () => {
    datos.set(CLAVE_USUARIO, "beto");
    throw new TypeError("Failed to fetch");
  });
  assert.deepEqual(p.marcas(), ["uno"], "solo lo marcado en esta página");
  assert.deepEqual([datos.get(claveDeCuenta("ana", CLAVE)), datos.get(claveDeCuenta("beto", CLAVE))], ['["uno"]', '["dos"]']);
});

test("Enfoque antes de saber la cuenta: pasa al primer pendiente con su foco, salvo que la persona elija o cierre", async () => {
  const p = pestana(conHistorial(), { enfoque: false });
  p.d.querySelector("[data-boton-enfoque]").click();
  assert.deepEqual(p.visible(), ["uno"]);
  await p.entrar("ana");
  assert.deepEqual(p.visible(), ["dos"]);
  assert.equal(p.d.activeElement.querySelector("h2")?.id, "dos", "el foco va con el bloque");

  const leyendo = pestana(conHistorial(), { enfoque: false });
  leyendo.d.querySelector("[data-boton-enfoque]").click();
  const enlace = leyendo.d.createElement("a");
  enlace.href = "#uno";
  leyendo.d.querySelector("#d1").append(enlace);
  enlace.focus();
  await leyendo.entrar("ana");
  assert.deepEqual(leyendo.visible(), ["uno"]);
  assert.equal(leyendo.d.activeElement, enlace);

  const cerrado = pestana(conHistorial());
  await turno(); // el aviso de apertura llega después
  const panel = cerrado.d.querySelector(".wiki-estacion > details");
  panel.open = false;
  await turno();
  await cerrado.entrar("ana");
  assert.deepEqual([cerrado.visible(), panel.open], [["uno"], false]);
});

// ---------- Buscador ----------
const buscar = (paginas, extra = {}) => buscarHardware({
  terminos: ["aguja"], login: "ana", proyectos: [{ id: "p", name: "P", disciplinas: { electronica: {} } }], restringidos: {},
  leerIndices: async () => [paginas.map((p, i) => ({ slug: `s${i}`, titulo: p.titulo }))],
  leerPaginas: async (lote) => lote.map((x) => { const p = paginas[Number(x.slug.slice(1))]; return p.md === undefined ? null : { titulo: p.nuevo ?? p.titulo, md: p.md }; }),
  ...extra,
});
const extractoDe = async (md, titulo = "T") => (await buscar([{ titulo, md }])).resultados[0].extracto;

test("extracto: encuentra la palabra al final, en el borde de un trozo o dentro de una palabra enorme", async () => {
  assert.match(await extractoDe("inicio ".repeat(3000) + "aguja"), /^…(inicio )+aguja$/);
  assert.match(await extractoDe("inicio ".repeat(3000) + "agúja"), /agúja$/);
  for (const n of [19995, 19998, 20000, 20399, 20401]) assert.match(await extractoDe(`${"x".repeat(n - 1)} aguja fin`), /aguja fin$/, String(n));
  const pegada = await extractoDe("x".repeat(30000) + "aguja" + "y".repeat(30000));
  assert.ok(pegada.includes("aguja") && pegada.length < 300, "ni vacío ni la página entera");
  assert.match(await extractoDe("Primera frase. " + "x ".repeat(15000), "Aguja"), /^Primera frase\./, "solo en el título: el principio");
  assert.equal(await extractoDe("", "Aguja"), "");
});

test("búsqueda parcial: tope de páginas, registro o índice ilegibles; completa si se vio todo o ya hay de sobra", async () => {
  const paja = (n) => Array.from({ length: n }, () => ({ titulo: "paja", md: "paja" }));
  assert.equal((await buscar(paja(MAX_PAGINAS))).parcial, false);
  assert.equal((await buscar(paja(MAX_PAGINAS + 1))).parcial, true);
  assert.equal((await buscar(Array.from({ length: MAX_PAGINAS + 1 }, () => ({ titulo: "aguja", md: "x" })))).parcial, false, "«hay más» ya lo dice");
  assert.equal((await buscar([], { incompleta: true })).parcial, true);
  assert.equal((await buscar([], { leerIndices: async () => [null] })).parcial, true);
  assert.equal((await buscar([])).parcial, false);
  assert.match(textoEstado(0, false, true), /No se pudo revisar todo/);
  assert.doesNotMatch(textoEstado(0, false, true), /Sin resultados/);
  assert.equal(textoEstado(2, false, true), "2 resultados. No se pudo revisar todo: puede haber más.");
  assert.match(textoEstado(MAX_RESULTADOS, true, true), /^Primeros 8 .*No se pudo revisar todo/);
});

test("API de búsqueda: título y cuerpo salen de la misma versión, y el registro caído se avisa sin decir qué falta", async () => {
  const DB = crearD1();
  const almacen = clienteD1(DB);
  const guardar = (paginas) => almacen.exec([
    ["SET", "hw:p:electronica:indice", JSON.stringify(paginas.map(([slug, titulo]) => ({ slug, titulo })))],
    ...paginas.map(([slug, titulo, md]) => ["HSET", `hw:pag:p:electronica:${slug}`, "titulo", titulo, "md", md]),
  ]);
  await guardar([["a", "Título viejo", "motor"], ["b", "Motor", "motor"]]);
  let veces = 0;
  // Entre leer el índice y leer las páginas, alguien cambia «a» y borra «b».
  const redis = { exec: async (cmds) => {
    if (cmds.some((c) => c[0] === "HGET") && veces++ === 0) {
      await almacen.exec([["DEL", "hw:pag:p:electronica:b"]]);
      await guardar([["a", "Título nuevo", "motor nuevo"]]);
    }
    return almacen.exec(cmds);
  } };
  const SESSION_SECRET = "s".repeat(40);
  const cuerpo = Buffer.from(JSON.stringify({ login: "ana", exp: Date.now() + 864e5 })).toString("base64url");
  const cookie = `docs_session=${encodeURIComponent(`${cuerpo}.${createHmac("sha256", SESSION_SECRET).update(cuerpo).digest("base64url")}`)}`;
  const pedir = async (proyectos) => {
    const h = crearHandler({ env: { SESSION_SECRET, DB }, redis, proyectos, restringidos: {} });
    return (await h(new Request("https://docs.ejemplo/api/hardware/?buscar=motor", { headers: { cookie } }))).json();
  };
  const base = [{ id: "p", name: "P", disciplinas: { electronica: {} } }];
  const r = await pedir(base);
  assert.deepEqual(r.resultados.map((x) => [x.slug, x.titulo, x.extracto]), [["a", "Título nuevo", "motor nuevo"]]);
  assert.equal(r.parcial, false);
  const roto = { prepare: () => ({ all: async () => { throw new Error("D1"); } }) };
  const caido = await pedir((_env, opciones) => cargarProyectosRuntime(base, roto, { ...opciones, soloActivos: true }));
  assert.deepEqual(Object.keys(caido).sort(), ["hayMas", "parcial", "resultados"]);
  assert.equal(caido.parcial, true);
  assert.match(leer("worker/index.mjs"), /\(_env, opciones\) => cargarProyectosRuntime\(proyectos, env\?\.DB, \{ \.\.\.opciones/);
  await almacen.exec([["SET", "hw:p:electronica:indice", "{roto"]]);
  assert.equal((await pedir(base)).parcial, true);
});

test("cerrar el buscador mientras carga Pagefind no lanza otra búsqueda", async () => {
  const dialogo = leer("src/layouts/Base.astro").match(/<dialog class="search-dialog"[\s\S]*?<\/dialog>/)[0].replace(/\{sugerencias[\s\S]*?\n\s*\)\}/, "");
  const { window: w } = new JSDOM(`<!doctype html><html><head></head><body>${dialogo}</body></html>`, { url: "https://docs.ejemplo/", runScripts: "outside-only" });
  ventanas.push(w);
  const d = w.document;
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  w.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); this.dispatchEvent(new w.Event("close")); };
  const pedidas = [];
  w.fetch = async (u) => (pedidas.push(u), { ok: true, json: async () => ({ resultados: [], hayMas: false, parcial: true }) });
  w.PagefindUI = class {
    constructor() { d.getElementById("pagefind").innerHTML = '<input class="pagefind-ui__search-input">'; }
    triggerSearch() {}
  };
  w.eval(compilar("src/scripts/busqueda.ts")[0]);
  const ctrlK = () => d.dispatchEvent(new w.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
  ctrlK();
  const campo = d.querySelector("[data-busqueda-provisional]");
  campo.value = "motor";
  campo.dispatchEvent(new w.Event("input", { bubbles: true }));
  d.getElementById("search").close();
  d.querySelector('script[src="/pagefind/pagefind-ui.js"]').onload();
  await esperar(400);
  assert.deepEqual(pedidas, []);
  ctrlK();
  await esperar(400);
  assert.equal(pedidas.length, 1, "al reabrir sí busca");
  assert.match(d.querySelector("[data-busqueda-hw-estado]").textContent, /No se pudo revisar todo/);
});

test("si la sesión pasa a otra cuenta sin recargar, el buscador retira lo encontrado y no pinta lo que llegue tarde", async () => {
  const dialogo = leer("src/layouts/Base.astro").match(/<dialog class="search-dialog"[\s\S]*?<\/dialog>/)[0].replace(/\{sugerencias[\s\S]*?\n\s*\)\}/, "");
  const { window: w } = new JSDOM(`<!doctype html><html><head></head><body>${dialogo}</body></html>`, { url: "https://docs.ejemplo/", runScripts: "outside-only" });
  ventanas.push(w);
  const d = w.document;
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  const datos = { resultados: [{ proyecto: "uuv", disciplina: "electronica", slug: "placa", titulo: "Placa", extracto: "motor" }], hayMas: false };
  const llegadas = [];
  w.fetch = () => new Promise((r) => llegadas.push(() => r({ ok: true, json: async () => datos })));
  w.eval(compilar("src/scripts/busqueda.ts")[0]);
  const lista = d.querySelector("[data-busqueda-hw-lista]");
  const escribe = async (texto) => {
    const campo = d.querySelector("[data-busqueda-provisional]");
    campo.value = texto;
    campo.dispatchEvent(new w.Event("input", { bubbles: true }));
    await esperar(400);
  };
  const cambia = () => d.dispatchEvent(new w.Event("vtdocs-cuenta-invalidada"));
  d.dispatchEvent(new w.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
  await escribe("motor");
  llegadas.shift()();
  await esperar(20);
  assert.equal(lista.children.length, 1);
  cambia();
  assert.deepEqual([lista.children.length, d.querySelector("[data-busqueda-hw]").hidden], [0, true]);
  await escribe("motores");
  cambia();
  llegadas.shift()();
  await esperar(20);
  assert.equal(lista.children.length, 0);
});

// ---------- Bloques y estilos ----------
test("imprimir en Enfoque: un bloque cerrado por la persona vuelve cerrado, y uno abierto, abierto", async () => {
  const p = pestana(new Map());
  const panel = p.d.querySelector(".wiki-estacion > details");
  for (const abierto of [false, true]) {
    panel.open = abierto;
    p.w.dispatchEvent(new p.w.Event("beforeprint"));
    assert.equal(panel.open, true);
    p.w.dispatchEvent(new p.w.Event("afterprint"));
    assert.equal(panel.open, abierto);
    assert.deepEqual(p.visible(), ["uno"]);
  }
});

test("estilos: «until-found» no lleva display: none, el resto de ocultos sí; el enlace de hardware no desborda", () => {
  const css = leer("src/styles/global.css");
  assert.match(css, /^\[hidden\]:where\(:not\(\[hidden="until-found"\]\)\) \{ display: none !important; \}$/m);
  assert.doesNotMatch(css, /^\[hidden\] \{/m);
  assert.match(css, /\.busqueda-hw a \{[^}]*max-width: 100%/);
});

test("anillos: solo cuentan páginas que se pueden registrar", () => {
  const paginas = [["/uuv/software/", "index"], ["/uuv/quickstart/", "page"], ["/uuv/packages/", "index"], ["/uuv/log/", "meta"]].map(([route, type]) => ({ route, type }));
  assert.deepEqual(rutasLegibles(paginas), ["/uuv/quickstart/", "/uuv/packages/"]);
  assert.deepEqual(rutasLegibles([]), []);
  for (const f of ["src/pages/index.astro", "src/pages/[project]/index.astro", "src/pages/[project]/software.astro"]) assert.match(leer(f), /rutasLegibles\(/, f);
});

// ---------- Grafo ----------
test("grafo: 12 nodos en un lienzo bajo no se enciman ni se salen, con etiquetas largas o cortas", () => {
  for (const [ancho, alto] of [[328, 298], [700, 298], [328, altoPocos(12, 298)]]) {
    for (const largo of ["instruction_handler_", "n"]) {
      const nodos = Array.from({ length: 12 }, (_, i) => ({ id: `${largo}${i}`, label: `${largo}${i}`, x: (i % 2) * 10, y: i * 3, size: 10 }));
      const { posiciones, caja, escala } = encuadrarPocos(nodos, { ancho, alto, padding: 70, letra: LETRA_POCOS });
      const cajas = nodos.map((n) => {
        const [x, y] = posiciones.get(n.id);
        const px = ancho / 2 + (x - (caja.x[0] + caja.x[1]) / 2) * escala;
        return { x0: px - 10, x1: px + 10 + n.label.length * LETRA_POCOS * 0.55, y: alto / 2 - (y - (caja.y[0] + caja.y[1]) / 2) * escala };
      });
      for (const c of cajas) {
        assert.ok(c.x0 >= 0 && c.x1 <= ancho && c.y >= 10 && c.y <= alto - 56, `${ancho}×${alto} ${largo}: ${JSON.stringify(c)}`);
        for (const o of cajas) if (o !== c) assert.ok(Math.abs(o.y - c.y) >= 20 || o.x0 >= c.x1 || c.x0 >= o.x1, `${ancho}×${alto} ${largo}: se enciman`);
      }
    }
  }
  const { posiciones, escala } = encuadrarPocos(Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, label: "etiqueta_larguisima_de_nodo", x: 0, y: i, size: 10 })), { ancho: 328, alto: 150, padding: 30, letra: 14 });
  const ys = [...posiciones.values()].map(([, y]) => y * escala).sort((a, b) => a - b);
  assert.ok(ys.slice(1).every((y, i) => y - ys[i] >= 20), "si no hay sitio, se mantiene la separación");
});

test("grafo: los nodos grandes se separan según su diámetro y siguen dentro del lienzo", () => {
  const [ancho, alto] = [328, 298];
  for (const size of [11, 11.5]) {
    const nodos = Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, label: `instruction_handler_${i}`, x: (i % 2) * 10, y: i * 3, size }));
    const { posiciones, caja, escala } = encuadrarPocos(nodos, { ancho, alto, padding: 70, letra: LETRA_POCOS });
    const ys = [...posiciones.values()].map(([, y]) => alto / 2 - (y - (caja.y[0] + caja.y[1]) / 2) * escala).sort((a, b) => a - b);
    assert.ok(ys.slice(1).every((y, i) => y - ys[i] >= 2 * size), `radio ${size}: se enciman`);
    assert.ok(ys[0] >= size && ys.at(-1) <= alto - size, `radio ${size}: ${ys[0]} a ${ys.at(-1)}`);
  }
});

test("grafo: centra solo lo que no se ve y rehace el encuadre solo si cambia el ancho", () => {
  assert.equal(fueraDeVista({ x: 100, y: 100 }, 10, 328, 298), false);
  for (const p of [{ x: -5, y: 100 }, { x: 325, y: 100 }, { x: 100, y: 400 }, { x: NaN, y: 1 }]) assert.equal(fueraDeVista(p, 10, 328, 298), true);
  assert.equal(cambiaElAncho(328, 700), true);
  assert.equal(cambiaElAncho(1100, 1085), false, "la barra de desplazamiento");
  assert.equal(cambiaElAncho(328, 0), false, "oculto");
  const s = leer("src/components/RoboticsGraph.tsx");
  assert.match(s, /new ResizeObserver\(\(\) => \{\n\s*if \(!cambiaElAncho\(ancho, el\.clientWidth\)\) return;/);
  assert.equal(s.match(/, anchoTick\]\);/g).length, 3, "alto y encuadre, tamaño de Sigma y minimapa");
  assert.match(s, /fueraDeVista\(r\.framedGraphToViewport\(pos\), r\.scaleSize\(pos\.size\), libre\.ancho, libre\.alto\)/, "el radio que se dibuja, con el zoom");
});

// ---------- Auditoría ----------
const CASOS_MD = {
  "numeración solo ASCII": ["١. texto\n\n   ## A\n\ncontenido", ["A"]],
  "tabulador tras la viñeta": ["-\titem\n\n  ## A\n\ntexto", ["A"]],
  "espacio tras la viñeta": ["- item\n\n  ## A\n\ntexto", []],
  "número que sigue el párrafo": ["Párrafo\n2. continuación\n\n   ## A\n\ntexto", ["A"]],
  "un título subrayado termina el párrafo": ["Título\n===\n2. lista\n\n   ## A\n\ntexto", []],
  "también subrayado con guiones": ["Título\n--\n2. lista\n\n   ## A\n\ntexto", []],
  "el uno interrumpe": ["Párrafo\n1. lista\n\n   ## A\n\ntexto", []],
  "otro número tras línea vacía": ["Párrafo\n\n2. lista\n\n   ## A\n\ntexto", []],
  "cierre de título": ["## A ##\ntexto", ["A"]],
  "cerco de tildes con texto detrás": ["## A\n\n~~~text\n~~~literal\n## no\n~~~\n", ["A"]],
  "cierre más largo y con espacios": ["## A\n\n```\nx\n`````  \n## B\n\ny\n", ["A", "B"]],
  "otro carácter o más corto no cierra": ["## A\n\n````\n~~~~\n```\n## no\n````\n", ["A"]],
  "código sangrado con espacios o tabulador": ["# P\n\ntexto\n\n    ## no\n    x\n\n\t## tampoco\n\ty\n", []],
  "idea sangrada: es código, no idea": ["## A\n\n    > **Idea:** no.\n", ["A"]],
  "tres espacios sí es título": ["   ## A\n\nx\n", ["A"]],
  "título dentro de una lista: no es un bloque": ["- a\n\n  ## no\n\n    > **Idea:** x.\n\n1. b\n\n   ## tampoco\n\n   y\n", []],
  "una lista es contenido del bloque y termina al volver al margen": ["## A\n\n- a\n\n  ## no\n\n## B\n\n    > **Idea:** no.\n", ["A", "B"]],
  "una raya no abre una lista": ["- - -\n  ## A\n\nx\n", ["A"]],
  "las tres rayas valen y no hay título que subrayar": ["___\n===\n2. lista\n\n   ## A\n\ntexto", ["A"]],
  "cerco sin cerrar": ["## A\n\n~~~\n## no\n", ["A"]],
  vacío: ["", []],
};
test("auditoría: cercos y código sangrado, igual en el portal y en la herramienta de Python", (t) => {
  for (const [caso, [md, esperado]] of Object.entries(CASOS_MD)) assert.deepEqual(bloquesSinIdea(md), esperado, caso);
  const python = ["python3", "python"].find((bin) => spawnSync(bin, ["--version"]).status === 0);
  if (!python) return t.skip("sin Python");
  const dir = mkdtempSync(join(tmpdir(), "revision-kit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(join(RAIZ, "plantillas/kit"), dir, { recursive: true });
  mkdirSync(join(dir, "openwiki/packages"), { recursive: true });
  Object.values(CASOS_MD).forEach(([md], i) => writeFileSync(join(dir, `openwiki/packages/c${i}.md`), md));
  const r = spawnSync(python, ["tools/wiki_claims.py", "check"], { cwd: dir, encoding: "utf8", env: { ...process.env, PYTHONUTF8: "1" } });
  Object.entries(CASOS_MD).forEach(([caso, [, esperado]], i) => {
    const titulos = [...r.stdout.matchAll(new RegExp(`^AVISO\\s+openwiki/packages/c${i}\\.md:\\d+ {2}(.*?): bloque sin idea`, "gm"))].map((m) => m[1]);
    assert.deepEqual(titulos, esperado, `Python: ${caso}\n${r.stdout}${r.stderr}`);
  });
});

test("Markdown: tras un título o una raya empieza otro bloque; un «===» de continuación no es título", () => {
  const marca = (md) => bloquesDeCodigo(md.split("\n")).at(-1);
  for (const md of ["Título\n===\n    x", "Título\n--\n    x", "Título\n-\n    x", "- a\n  -\n      x", "texto\n___\n    x", "***\n    x", "- a\n  ===\n      x"]) assert.equal(marca(md), "codigo", md);
  for (const md of ["texto\n    x", "- a\n===\n    x", "- a\n-\n    x", "===\n    x", "texto\n    ===\n    x"]) assert.equal(marca(md), "", md);
});

test("búsqueda técnica: tópico declarado, enlace Markdown seguido de un tópico y dirección con www", async () => {
  const { buscarConPrecision, extraerCodigosTecnicos } = await import("../src/lib/busqueda-exacta.ts");
  const entrada = (codigos, texto = "Estado") => ({ id: "a", titulo: "Estado", ruta: "a", texto, codigos });
  const [r] = buscarConPrecision([entrada(["/sys/status"])], "/sys/status", { habilitada: true });
  assert.equal(r.motivo, "topico");
  assert.deepEqual(extraerCodigosTecnicos("mira /etc/hosts"), [], "una ruta del sistema en el texto sigue sin contar");
  assert.deepEqual(extraerCodigosTecnicos("[guía](https://docs.example),/uuv/cmd_vel"), ["/uuv/cmd_vel"]);
  for (const url of ["https://docs.example/a_(b)?t=/cmd_vel", "www.docs.example/?t=/cmd_vel"]) assert.ok(!extraerCodigosTecnicos(`ver ${url}`).includes("/cmd_vel"), url);
  assert.deepEqual(extraerCodigosTecnicos("www.docs.example y /cmd_vel"), ["/cmd_vel"]);
});

test("lecturas: rutas con acentos y wikis con una página «electronica» sin esa disciplina", () => {
  const datos = new Map();
  const alm = almacenSeguro(() => almacenLocal(datos));
  marcarLeida(alm, "uuv", "/uuv/operaci%C3%B3n/");
  marcarLeida(alm, "uuv", "/uuv/operación/");
  marcarLeida(alm, "uuv", "/uuv/mecanica/?p=casco%20v2");
  marcarLeida(alm, "uuv", "/uuv/100%/");
  assert.deepEqual(leidas(alm, "uuv"), ["/uuv/operaci%C3%B3n/", "/uuv/mecanica/?p=casco%20v2", "/uuv/100%/"]);
  assert.equal(contarLeidas(leidas(alm, "uuv"), ["/uuv/operación/", "/uuv/100%/", "/uuv/otra/"]), 2);
  for (const ruta of ["/uuv/sensor%20literal/", "/uuv/sensor%2520literal/"]) {
    datos.clear();
    marcarLeida(alm, "uuv", ruta);
    marcarLeida(alm, "uuv", ruta);
    assert.deepEqual(leidas(alm, "uuv"), [ruta], "leer lo guardado no lo cambia");
    assert.equal(contarLeidas(leidas(alm, "uuv"), [ruta]), 1);
  }
  for (const guardada of ["/uuv/operaci%C3%B3n/", "/uuv/operación/"]) {
    datos.set("lectura:uuv:leidas", JSON.stringify([guardada]));
    assert.deepEqual(tramosGrupo(["/uuv/operación/", "/uuv/b/"], ["/uuv/operación/", "/uuv/b/"], leidas(alm, "uuv")), [true, false], guardada);
  }
  const paginas = [{ route: "/uuv/electronica/" }, { route: "/uuv/operación/" }];
  assert.deepEqual(rutasLegibles(paginas), ["/uuv/electronica/", "/uuv/operación/"]);
  assert.deepEqual(rutasLegibles(paginas, ["electronica"]), ["/uuv/operación/"]);
  assert.equal(rutaParaMarcar("/uuv/electronica/", ""), null);
  assert.deepEqual(rutaParaMarcar("/uuv/electronica/", "", true), { proyecto: "uuv", ruta: "/uuv/electronica/" });
});
