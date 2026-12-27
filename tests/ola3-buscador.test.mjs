// Ola 3 · Buscador: no pierde letras tras Ctrl K e incluye Electrónica y Mecánica solo con lo que la persona puede leer.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";
import { permitidaConSubida } from "../lib/alcance-subida.mjs";
import { clienteD1 } from "../lib/almacen-d1.mjs";
import { MAX_BUSQUEDAS, MAX_CONSULTA, MAX_PAGINAS, MAX_RESULTADOS, buscarHardware, terminosDeConsulta, textoPlano } from "../lib/buscar-hardware.mjs";
import { crearHandler } from "../lib/hardware-core.mjs";
import { filasHardware, textoEstado } from "../src/lib/busqueda-hardware.ts";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const SECRETO = "s".repeat(40);
const galleta = (login) => {
  const cuerpo = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
  return `docs_session=${encodeURIComponent(`${cuerpo}.${createHmac("sha256", SECRETO).update(cuerpo).digest("base64url")}`)}`;
};
const PROYECTOS = [
  { id: "abierto", name: "Abierto · sw", disciplinas: { electronica: {}, mecanica: {} } },
  { id: "secreto", name: "Secreto", disciplinas: { electronica: {} } },
  { id: "sin-hw", name: "Sin hardware" },
];

// D1 de prueba con las páginas dadas: { "proyecto/disciplina": [[slug, título, md], …] }.
async function montar(paginas) {
  const env = { SESSION_SECRET: SECRETO, DB: crearD1() };
  const almacen = clienteD1(env.DB);
  for (const [area, lista] of Object.entries(paginas)) {
    const [proyecto, disciplina] = area.split("/");
    await almacen.exec([
      ["SET", `hw:${proyecto}:${disciplina}:indice`, JSON.stringify(lista.map(([slug, titulo]) => ({ slug, titulo })))],
      ...lista.filter(([, , md]) => md !== undefined).map(([slug, titulo, md]) => ["HSET", `hw:pag:${proyecto}:${disciplina}:${slug}`, "titulo", titulo, "md", md]),
    ]);
  }
  const pedidos = [];
  const espia = { ...almacen, exec: (cmds, anexar) => (pedidos.push(...cmds), almacen.exec(cmds, anexar)) };
  const handler = crearHandler({ env, redis: espia, proyectos: PROYECTOS, restringidos: { secreto: ["Jefa"] } });
  const buscar = async (texto, login = "ana") => {
    const res = await handler(new Request(`https://docs.ejemplo/api/hardware/?${new URLSearchParams({ buscar: texto })}`, { headers: login ? { cookie: galleta(login) } : {} }));
    return { status: res.status, texto: await res.text(), espera: res.headers.get("retry-after") };
  };
  return { buscar, pedidos, db: env.DB };
}
const datos = (r) => JSON.parse(r.texto);

test("busca en título y texto de las dos áreas, sin acentos ni mayúsculas, con extracto y enlace", async () => {
  const { buscar } = await montar({
    "abierto/electronica": [["potencia", "Potencia", "# Potencia\n\nLa **batería** alimenta el [regulador](https://x.y/z) principal."], ["pcb", "PCB", "Capas."]],
    "abierto/mecanica": [["bateria", "Caja de batería", "Sellada."]],
  });
  const r = await buscar("BATERIA");
  assert.equal(r.status, 200);
  const { resultados, hayMas } = datos(r);
  assert.equal(hayMas, false);
  assert.deepEqual(resultados.map((x) => [x.proyecto, x.disciplina, x.slug]), [["abierto", "mecanica", "bateria"], ["abierto", "electronica", "potencia"]], "primero la que coincide en el título");
  assert.equal(resultados[1].extracto, "Potencia La batería alimenta el regulador principal.");
  assert.deepEqual(filasHardware(datos(r))[1], { titulo: "Potencia", href: "/abierto/electronica/?p=potencia", origen: "Abierto · Electrónica", extracto: resultados[1].extracto });
  assert.equal(datos(await buscar("bateria regulador")).resultados.length, 1, "tienen que estar todas las palabras");
});

test("un proyecto restringido no se filtra: ni resultados, ni conteos, ni consultas al almacén", async () => {
  const secretas = Array.from({ length: MAX_RESULTADOS + 4 }, (_, i) => [`s${i}`, `Motor secreto ${i}`, "motor"]);
  const abiertas = Array.from({ length: MAX_RESULTADOS }, (_, i) => [`a${i}`, `Motor ${i}`, "motor"]);
  const con = await montar({ "abierto/electronica": abiertas, "secreto/electronica": secretas });
  const sin = await montar({ "abierto/electronica": abiertas });
  for (const texto of ["motor", "secreto", "no existe"]) {
    assert.deepEqual(await con.buscar(texto), await sin.buscar(texto), `«${texto}»: la misma respuesta exista o no el proyecto`);
  }
  assert.equal(datos(await con.buscar("motor")).hayMas, false, "«hay más» no cuenta lo restringido");
  assert.ok(con.pedidos.length > 0);
  assert.ok(con.pedidos.every((c) => !JSON.stringify(c).includes("secreto")), "ni siquiera se lee");
  assert.equal(con.db.sqlite.prepare("SELECT count(*) AS n FROM indice_hardware WHERE proyecto='secreto'").get().n, 0);
  // Quien sí tiene acceso lo encuentra (el login no distingue mayúsculas).
  assert.ok(datos(await con.buscar("secreto", "jefa")).resultados.every((x) => x.proyecto === "secreto"));
  assert.equal(datos(await con.buscar("secreto", "jefa")).hayMas, true);
});

test("sin sesión 401; una consulta vacía, de una letra o demasiado larga da 400; el token de subida no puede buscar", async () => {
  const { buscar, pedidos } = await montar({ "abierto/electronica": [["a", "A", "hola"]] });
  assert.equal((await buscar("hola", null)).status, 401);
  for (const q of ["", " ", "a", "a b c", "x".repeat(MAX_CONSULTA + 1)]) assert.equal((await buscar(q)).status, 400, JSON.stringify(q));
  assert.equal(pedidos.length, 0);
  assert.equal(permitidaConSubida("GET", "/api/hardware", new URLSearchParams({ buscar: "hola" })), false);
});

test("sin 0009 se conserva el tope anterior y se omite la página borrada", async () => {
  const muchas = Array.from({ length: MAX_PAGINAS + 30 }, (_, i) => [`p${i}`, `Hoja ${i}`, i === MAX_PAGINAS + 5 ? "aguja" : "paja"]);
  const { buscar, pedidos, db } = await montar({ "abierto/electronica": [["fantasma", "Paja borrada", undefined], ...muchas] });
  db.sqlite.exec("DROP TABLE indice_hardware");
  const r = datos(await buscar("paja"));
  assert.equal(r.resultados.length, MAX_RESULTADOS);
  assert.equal(r.hayMas, true);
  assert.ok(!r.resultados.some((x) => x.slug === "fantasma"));
  pedidos.length = 0;
  assert.equal(datos(await buscar("aguja")).resultados.length, 0);
  assert.equal(pedidos.filter((c) => c[0] === "HGET").length, MAX_PAGINAS);
});

test("D1: el relleno avanza por petición, llega a la última página y no reabre los Markdown", async () => {
  const muchas = Array.from({ length: 211 }, (_, i) => [`p${i}`, `Hoja ${i}`, i === 210 ? "aguja" : "paja"]);
  const { buscar, pedidos, db } = await montar({ "abierto/electronica": [["borrada", "Aguja", undefined], ...muchas] });
  const cuenta = () => db.sqlite.prepare("SELECT count(*) AS n FROM indice_hardware").get().n;
  const r = datos(await buscar("paja"));
  assert.deepEqual([r.resultados.length, r.hayMas, r.parcial], [MAX_RESULTADOS, true, true]);
  const tanda = cuenta();
  assert.ok(tanda >= MAX_RESULTADOS + 1 && tanda <= 20);
  let respuesta;
  for (let n = 1; n < MAX_BUSQUEDAS - 1; n++) {
    const antes = cuenta();
    respuesta = datos(await buscar("aguja"));
    assert.ok(cuenta() > antes && cuenta() <= antes + tanda);
    if (!respuesta.parcial) break;
    assert.deepEqual(respuesta.resultados, []);
  }
  assert.equal(cuenta(), muchas.length);
  assert.equal(respuesta.parcial, false);
  assert.deepEqual(respuesta.resultados.map((p) => p.slug), ["p210"]);
  db.stats.sql.length = 0;
  assert.deepEqual(datos(await buscar("aguja")), respuesta);
  assert.equal(pedidos.some(([op]) => op === "HGET"), false);
  assert.ok(db.stats.sql.some((sql) => sql.includes("instr(i.plegado")));
  assert.ok(!db.stats.sql.some((sql) => /INSERT.*indice_hardware/.test(sql)));
});

test("D1: solo se rellenan las páginas visibles, aunque las ocultas falten o ya estén indexadas", async () => {
  const datosAbiertos = { "abierto/mecanica": [["caja", "Caja", "/pose"]] };
  const con = await montar({ ...datosAbiertos, "secreto/electronica": Array.from({ length: 26 }, (_, i) => [`s${i}`, "Privada", "/pose"]) });
  const sin = await montar(datosAbiertos);
  const normal = await sin.buscar("/pose");
  assert.deepEqual(await con.buscar("/pose"), normal);
  assert.equal(datos(normal).parcial, false);
  assert.equal(datos(await con.buscar("/pose", "jefa")).parcial, true);
  assert.deepEqual(await con.buscar("/pose"), normal);
  assert.equal(datos(await con.buscar("privada")).parcial, false);
  assert.equal(datos(await con.buscar("privada")).resultados.length, 0);
});

test("límite por persona: pasado el tope da 429 sin leer índices ni páginas, y no afecta a otra persona ni a escribir", async () => {
  const { buscar, pedidos } = await montar({ "abierto/electronica": [["a", "A", "hola"]] });
  for (let i = 0; i < MAX_BUSQUEDAS; i++) assert.equal((await buscar("hola")).status, 200, `búsqueda ${i + 1}`);
  pedidos.length = 0;
  const r = await buscar("hola", "ANA");
  assert.equal(r.status, 429, "el login no distingue mayúsculas");
  assert.match(datos(r).error, /búsquedas/);
  assert.ok(Number(r.espera) > 0 && Number(r.espera) <= 60, "dice cuánto esperar");
  assert.deepEqual(pedidos.map((c) => c[0]), ["INCR", "EXPIRE", "TTL"], "solo se mira el contador");
  assert.ok(pedidos.every((c) => c[1] === "hw-buscar:rl:ana"), "contador distinto del de escrituras (hw:rl:)");
  assert.equal((await buscar("hola", "beto")).status, 200);
});

test("textoPlano: quita marcas y bloques de código, y un texto hostil no lo atasca", () => {
  assert.equal(textoPlano("# Uno\n\n```diagrama\nfuente: 123\n```\n- **dos** <br> [tres](u)\n"), "Uno - dos tres");
  const t0 = performance.now();
  textoPlano("[".repeat(200_000));
  textoPlano("<".repeat(200_000));
  assert.ok(performance.now() - t0 < 2000);
});

test("filasHardware y textoEstado: descartan lo mal formado y distinguen error, vacío y «hay más»", () => {
  assert.equal(filasHardware(null), null);
  assert.equal(filasHardware({ error: "x" }), null);
  assert.deepEqual(filasHardware({ resultados: [null, { proyecto: "//malo", disciplina: "electronica", slug: "a" }, { proyecto: "a", disciplina: "mecanica" }] }), []);
  assert.match(textoEstado(null, false), /No se pudo/);
  assert.match(textoEstado(0, false), /Sin resultados/);
  assert.equal(textoEstado(1, false), "1 resultado");
  assert.match(textoEstado(8, true), /Primeros 8/);
});

// ---------- En el navegador ----------
const js = buildSync({ entryPoints: [join(RAIZ, "src/scripts/busqueda.ts")], bundle: true, platform: "browser", format: "iife", write: false }).outputFiles[0].text;
const DIALOGO = readFileSync(join(RAIZ, "src/layouts/Base.astro"), "utf8").match(/<dialog class="search-dialog"[\s\S]*?<\/dialog>/)[0].replace(/\{sugerencias[\s\S]*?\n\s*\)\}/, "");
const ventanas = [];
after(() => ventanas.forEach((w) => w.close()));
const esperar = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function abrir(respuesta = { resultados: [], hayMas: false }) {
  const { window: w } = new JSDOM(`<!doctype html><html><head></head><body>${DIALOGO}</body></html>`, { url: "https://docs.ejemplo/", runScripts: "outside-only" });
  ventanas.push(w);
  const d = w.document;
  w.HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute("open", ""); };
  w.HTMLDialogElement.prototype.close ??= function () { this.removeAttribute("open"); this.dispatchEvent(new w.Event("close")); };
  w.pedidas = [];
  w.fetch = async (u) => (w.pedidas.push(u), { ok: respuesta !== null, json: async () => respuesta });
  w.buscadas = [];
  w.PagefindUI = class {
    constructor() {
      const campo = d.createElement("input");
      campo.className = "pagefind-ui__search-input";
      d.getElementById("pagefind").append(campo);
      campo.focus();
    }
    triggerSearch(t) { w.buscadas.push(t); }
  };
  w.eval(js);
  return {
    w, d,
    ctrlK: () => d.dispatchEvent(new w.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true })),
    // Como el teclado: escribe en lo que tenga el foco, sea lo que sea.
    teclear(texto) {
      for (const letra of texto) {
        const el = d.activeElement;
        if (el?.localName !== "input") continue;
        el.setRangeText(letra, el.selectionStart, el.selectionEnd, "end");
        el.dispatchEvent(new w.Event("input", { bubbles: true }));
      }
    },
    cargar: async () => { d.querySelector('script[src="/pagefind/pagefind-ui.js"]').onload(); await esperar(); },
  };
}

test("Ctrl K: lo que se escribe antes, durante y después de cargar Pagefind llega completo y en orden", async () => {
  const p = abrir();
  p.ctrlK();
  p.teclear("contr");
  await esperar();
  p.teclear("ol");
  await p.cargar();
  p.teclear(" pid");
  const campo = p.d.querySelector(".pagefind-ui__search-input");
  assert.equal(campo.value, "control pid");
  assert.equal(p.d.activeElement, campo);
  assert.deepEqual(p.w.buscadas, ["control"], "Pagefind busca lo que ya estaba escrito");
  assert.equal(p.d.querySelector("[data-busqueda-provisional]"), null, "queda un solo campo");
});

test("Ctrl K: conserva el cursor a media palabra y no corta un acento a medio componer", async () => {
  const p = abrir();
  p.ctrlK();
  p.teclear("cotrol");
  const previo = p.d.querySelector("[data-busqueda-provisional]");
  previo.setSelectionRange(2, 2);
  previo.dispatchEvent(new p.w.Event("compositionstart"));
  await p.cargar();
  assert.ok(previo.isConnected, "espera a que termine la composición");
  previo.dispatchEvent(new p.w.Event("compositionend"));
  await esperar();
  p.teclear("n");
  assert.equal(p.d.querySelector(".pagefind-ui__search-input").value, "control");
});

test("resultados de Electrónica y Mecánica: una sola petición por pausa, pintados como texto y anunciados", async () => {
  const p = abrir({ resultados: [{ proyecto: "uuv", nombre: "UUV · sw", disciplina: "electronica", slug: "pcb", titulo: "<img src=x>", extracto: "capas <b>" }], hayMas: false });
  p.ctrlK();
  const caja = p.d.querySelector("[data-busqueda-hw]");
  p.teclear("c");
  assert.equal(caja.hidden, true, "con una letra no se busca");
  p.teclear("apas");
  assert.equal(caja.querySelector("[role=status]").textContent, "Buscando…");
  await esperar(400);
  assert.deepEqual(p.w.pedidas, ["/api/hardware/?buscar=capas"]);
  assert.equal(caja.hidden, false);
  const a = caja.querySelector("a");
  assert.equal(a.getAttribute("href"), "/uuv/electronica/?p=pcb");
  assert.equal(a.textContent, "<img src=x>");
  assert.equal(caja.querySelector("img, li b"), null);
  assert.equal(caja.querySelector("li p").textContent, "UUV · Electrónica · capas <b>");
  assert.equal(caja.querySelector("[role=status]").textContent, "1 resultado");
});

test("un código de Electrónica sale en las coincidencias exactas; pulsar la sección de la página abierta cierra el buscador", async () => {
  const fila = { proyecto: "uuv", nombre: "UUV · sw", disciplina: "electronica", slug: "pcb", titulo: "PCB", ancla: "s-bus", seccion: "Bus", codigo: "INA219", igual: true };
  const p = abrir({ resultados: [], hayMas: false, codigos: { paginas: [fila], total: 1 } });
  p.w.history.replaceState(null, "", "/uuv/electronica/?p=pcb");
  p.ctrlK();
  p.teclear("INA219");
  await esperar(400);
  const caja = p.d.querySelector("[data-busqueda-codigos]");
  assert.equal(caja.hidden, false);
  assert.equal(caja.querySelector("[role=status]").textContent, "1 página");
  assert.equal(caja.querySelector("li p").textContent, "INA219 · UUV · Electrónica · Bus");
  assert.equal(p.d.querySelector("[data-busqueda-hw-estado]").textContent, "Solo en las coincidencias exactas.");
  const enlace = caja.querySelector("a");
  assert.equal(enlace.getAttribute("href"), "/uuv/electronica/?p=pcb#s-bus");
  enlace.click();
  assert.equal(p.d.getElementById("search").open, false);
  p.ctrlK();
  p.teclear("x");
  assert.equal(caja.hidden, true, "al cambiar el texto se quita lo anterior");
});

test("un código sin filas de texto también avisa si quedan páginas pendientes", async () => {
  const p = abrir({ resultados: [], hayMas: false, parcial: true, codigos: { paginas: [], total: 1 } });
  p.ctrlK();
  p.teclear("INA219");
  await esperar(400);
  assert.match(p.d.querySelector("[data-busqueda-hw-estado]").textContent, /No se pudo revisar todo/);
});

// Lo que pinta Pagefind UI 1.4 al terminar: aviso, lista y filtros.
function pintarWiki(d, n, termino = "x") {
  let area = d.querySelector(".pagefind-ui__drawer");
  if (!area) d.getElementById("pagefind").append(Object.assign(area = d.createElement("div"), { className: "pagefind-ui__drawer" }));
  const aviso = n ? `${n} resultados encontrados para ${termino}` : `No se encontraron resultados para ${termino}`;
  area.innerHTML = `<div class="pagefind-ui__filter-panel"></div><p class="pagefind-ui__message">${aviso}</p><ol class="pagefind-ui__results">${"<li></li>".repeat(Math.min(n, 5))}</ol>`;
}
const XT90 = { proyecto: "uuv", nombre: "UUV", disciplina: "electronica", slug: "bateria", titulo: "Batería principal 6S", extracto: "polaridad XT90" };
const CSS = readFileSync(join(RAIZ, "src/styles/global.css"), "utf8");

// Qué se ve, con las reglas reales de la hoja de estilos.
async function combinado(respuesta, wiki) {
  const p = abrir(respuesta);
  const estilo = p.d.createElement("style");
  estilo.textContent = "[hidden] { display: none !important; }" + CSS.match(/^(?:#pagefind\[data-sin-aviso\] \.pagefind-ui__message|\.busqueda-total:empty).*$/gm).join("\n");
  p.d.head.append(estilo);
  p.ctrlK();
  p.teclear("polaridad 5 V");
  await p.cargar();
  pintarWiki(p.d, wiki, "polaridad 5 V");
  await esperar(400);
  const seVe = (sel) => {
    for (let e = p.d.querySelector(sel); e; e = e.parentElement) if (p.w.getComputedStyle(e).display === "none" && e.localName !== "dialog") return false;
    return p.d.querySelector(sel) !== null;
  };
  return { ...p, seVe, vacioWiki: seVe(".pagefind-ui__message"), filtros: seVe(".pagefind-ui__filter-panel"), hw: seVe("[data-busqueda-hw]"), total: p.d.querySelector("[data-busqueda-total]").textContent };
}

test("wiki y hardware dan un solo resultado: «No se encontraron» y los filtros vacíos solo salen si nadie encontró nada", async () => {
  const soloHw = await combinado({ resultados: [XT90], hayMas: false }, 0);
  assert.deepEqual([soloHw.vacioWiki, soloHw.filtros, soloHw.hw, soloHw.total], [false, false, true, ""]);
  assert.ok(soloHw.seVe("[data-busqueda-hw-estado]"), "queda «1 resultado»");

  const nada = await combinado({ resultados: [], hayMas: false }, 0);
  assert.deepEqual([nada.vacioWiki, nada.filtros, nada.hw], [true, false, false], "un solo aviso de vacío");

  const soloWiki = await combinado({ resultados: [], hayMas: false }, 3);
  assert.deepEqual([soloWiki.vacioWiki, soloWiki.filtros, soloWiki.hw], [true, true, false]);

  const ambos = await combinado({ resultados: [XT90], hayMas: false }, 12);
  assert.deepEqual([ambos.vacioWiki, ambos.filtros, ambos.hw, ambos.total], [false, true, true, "13 resultados: 12 en la wiki y 1 en Electrónica y Mecánica"]);
  assert.equal(ambos.seVe("[data-busqueda-hw-estado]"), false, "la cuenta no se repite");
});

test("con coincidencias exactas las sugerencias sobran, salvo que haya que avisar de que no se revisó todo", async () => {
  const fila = { proyecto: "uuv", nombre: "UUV", disciplina: "electronica", slug: "pcb", titulo: "PCB", ancla: "s-bus", seccion: "Bus", codigo: "/pose", igual: true };
  const con = (parcial) => combinado({ resultados: [], hayMas: false, parcial, parecidas: [{ ...XT90, extracto: undefined }], codigos: { paginas: [fila], total: 1 } }, 0);
  assert.equal((await con(false)).hw, false);
  const parcial = await con(true);
  assert.ok(parcial.seVe("[data-busqueda-hw-estado]"));
  assert.match(parcial.d.querySelector("[data-busqueda-hw-estado]").textContent, /no se pudo revisar todo/);
});

test("si no se pudo revisar todo se dice, y un filtro marcado se puede quitar aunque no deje resultados", async () => {
  const parcial = await combinado({ resultados: [], hayMas: false, parcial: true }, 0);
  assert.deepEqual([parcial.vacioWiki, parcial.hw], [true, true]);
  parcial.d.querySelector(".pagefind-ui__filter-panel").innerHTML = '<input type="checkbox" class="pagefind-ui__filter-checkbox" checked>';
  await esperar();
  assert.equal(parcial.seVe(".pagefind-ui__filter-panel"), true);
});

test("un error de tecleo sugiere el título parecido, solo si no hay nada más", async () => {
  const { buscar, db } = await montar({ "abierto/electronica": [["bateria", "Batería principal 6S", "Celdas."], ["pcb", "PCB", "Capas."]], "secreto/electronica": [["x", "Batería principal secreta", "Nada."]] });
  for (const texto of ["bateria pirncipal", "batria principal", "baterria", "bateria prinsipal", "BATERÍA prnicpal", "princpla"]) {
    const r = datos(await buscar(texto));
    assert.deepEqual([r.resultados, r.parecidas?.map((x) => x.slug)], [[], ["bateria"]], texto);
  }
  for (const texto of ["principal", "bateria", "bateria trasera", "pbc", "motor"]) assert.equal(datos(await buscar(texto)).parecidas, undefined, texto);
  // Sin el índice de búsqueda se leen las páginas y sugiere lo mismo.
  await db.prepare("DROP TABLE indice_hardware").run();
  const r = datos(await buscar("bateria pirncipal"));
  assert.deepEqual([r.resultados, r.parecidas?.map((x) => x.slug)], [[], ["bateria"]]);

  const parecida = { ...XT90, extracto: undefined };
  const vista = await combinado({ resultados: [], hayMas: false, parecidas: [parecida] }, 0);
  assert.deepEqual([vista.vacioWiki, vista.hw], [false, true]);
  assert.match(vista.d.querySelector("[data-busqueda-hw-estado]").textContent, /No hay resultados con esas palabras\. Estos títulos se parecen/);
  assert.equal(vista.d.querySelector("[data-busqueda-hw-lista] a").getAttribute("href"), "/uuv/electronica/?p=bateria");
  // Pagefind trae algo de casi cualquier palabra: la sugerencia sigue, sin decir que no hay nada.
  const conWiki = await combinado({ resultados: [], hayMas: false, parecidas: [parecida] }, 2);
  assert.deepEqual([conWiki.hw, conWiki.vacioWiki], [true, true]);
  assert.equal(conWiki.d.querySelector("[data-busqueda-hw-estado]").textContent, "Títulos parecidos a lo que escribiste:");
});

test("la wiki también sugiere títulos parecidos, y no lo hace si las palabras ya están bien", async () => {
  const con = (titulo) => combinado({ v: 1, paginas: [], titulos: [["/uuv/polaridad/", titulo], ["//otro.sitio/", titulo]], resultados: [], hayMas: false }, 0);
  const mal = await con("Polraidad 5 V");
  assert.deepEqual([...mal.d.querySelectorAll("[data-busqueda-hw-lista] a")].map((a) => a.getAttribute("href")), ["/uuv/polaridad/"]);
  assert.deepEqual([mal.hw, mal.vacioWiki, mal.d.querySelector("#busqueda-hw-titulo").textContent], [true, false, "Quizá buscabas"]);
  assert.equal((await con("Polaridad 5 V")).hw, false);
  assert.equal((await con("Motores")).hw, false);
});

test("no sugiere una página que se borró o cambió de título mientras se buscaba", async () => {
  const buscar = (viva, antes = "Batería principal", ahora = antes) => buscarHardware({
    terminos: terminosDeConsulta("batria principal"), login: "ana", proyectos: [{ id: "abierto", disciplinas: { electronica: {} } }],
    leerIndices: async () => [[{ slug: "bateria", titulo: antes }]],
    leerPaginas: async () => [viva ? { titulo: ahora, md: "Celdas." } : null],
  });
  assert.deepEqual((await buscar(true)).parecidas?.map((x) => x.slug), ["bateria"]);
  assert.equal((await buscar(false)).parecidas, undefined);
  assert.equal((await buscar(true, "Batería principal", "Controlador central")).parecidas, undefined);
  assert.deepEqual((await buscar(true, "Controlador central", "Batería principal")).parecidas?.map((x) => x.titulo), ["Batería principal"]);
});

test("la sugerencia de la wiki espera a su índice: no se repite si se vuelve a buscar lo mismo ni sale con un filtro marcado", async () => {
  const preparar = async () => {
    const p = abrir({ resultados: [], hayMas: false });
    let soltar;
    const indice = new Promise((r) => (soltar = () => r({ v: 1, paginas: [], titulos: [["/uuv/polaridad/", "Polaridad"]] })));
    const pedir = p.w.fetch;
    p.w.fetch = async (u) => (String(u).includes("codigos.json") ? { ok: true, json: () => indice } : pedir(u));
    p.ctrlK();
    await p.cargar();
    pintarWiki(p.d, 0);
    const escribir = async (texto) => {
      const campo = p.d.querySelector(".pagefind-ui__search-input");
      campo.value = texto;
      campo.dispatchEvent(new p.w.Event("input", { bubbles: true }));
      await esperar(350);
    };
    await escribir("polraidad");
    return { ...p, escribir, enlaces: () => p.d.querySelectorAll("[data-busqueda-hw-lista] a").length, soltar: async () => { soltar(); await esperar(20); } };
  };
  const repetida = await preparar();
  await repetida.escribir("motor");
  await repetida.escribir("polraidad");
  await repetida.soltar();
  assert.equal(repetida.enlaces(), 1);

  const reabierta = await preparar();
  reabierta.d.getElementById("search").close();
  reabierta.ctrlK();
  await reabierta.escribir("polraidad");
  await reabierta.soltar();
  assert.equal(reabierta.enlaces(), 1);

  const filtrada = await preparar();
  const panel = filtrada.d.querySelector(".pagefind-ui__filter-panel");
  panel.innerHTML = '<input type="checkbox" class="pagefind-ui__filter-checkbox" checked>';
  await filtrada.soltar();
  assert.equal(filtrada.enlaces(), 0);
  // Al quitar el filtro ya se puede sugerir, y al marcarlo otra vez se retira.
  const marcado = panel.firstChild;
  for (const [hijos, n] of [[[], 1], [[marcado], 0], [[], 1]]) {
    panel.replaceChildren(...hijos);
    await esperar(20);
    assert.deepEqual([filtrada.enlaces(), filtrada.d.querySelector("[data-busqueda-hw]").hidden], [n, !n]);
  }
});

test("si la búsqueda de hardware falla, lo dice y la de la wiki sigue", async () => {
  const p = abrir(null);
  p.ctrlK();
  p.teclear("capas");
  await p.cargar();
  await esperar(400);
  assert.match(p.d.querySelector("[data-busqueda-hw-estado]").textContent, /No se pudo/);
  assert.deepEqual(p.w.buscadas, ["capas"]);
});
