// Lote U2 · Portada general en tablero (spec: .factory/spec.md).
// 1. Catálogo fijo de vehículos (UUV, USV, SDV, UAV, SWARM, Humanoide) con fallback vectorial.
// 2. El candidato público no distribuye fotografías.
// 3. piezasTablero: une el catálogo con los proyectos del build; sin docs → «Por documentar», sin cifras.
// 4. Orden: la grande primero (sin fijar, UUV) y el resto en orden fijo.
// 5. Fijar/desfijar con persistencia en localStorage (vt:tablero-grande), sin lanzar nunca.
// 6. aplicarGrande en el DOM: clases, orden, Buscar al final, aria-pressed/aria-label y foco conservado.
// 7. Script en línea que aplica la grande guardada antes de pintar.
// 8. Marcado de src/pages/index.astro (rejilla, Fijar, Buscar, no-pérdida).
// 9. Auditoría como texto (páginas auditadas / visibles) y anillo de lectura, solo en la grande y solo con docs.
// 10-12. CSS: rejilla de escritorio, 375 px, movimiento, reduced-motion y foco.
// 13. No-pérdida: ignorar.json y funciones.json.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { hashEnLinea } from "../tools/hash-csp.mjs";
import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { JSDOM } from "jsdom";

const raiz = new URL("../", import.meta.url);
const leer = (rel) => readFileSync(new URL(rel, raiz), "utf8").replace(/\r\n/g, "\n");
const existe = (rel) => existsSync(new URL(rel, raiz));
const leerSi = (rel) => (existe(rel) ? leer(rel) : "");
const tablero = () => import("../src/lib/tablero.ts");

const IDS = ["uuv", "usv", "sdv", "uav", "swarm", "humanoide"];
const NOMBRES = { uuv: "UUV", usv: "USV", sdv: "SDV", uav: "UAV", swarm: "SWARM", humanoide: "Humanoide" };

// ---------- dobles ----------
function almacen(inicial = {}, { fallaLeer = false, fallaEscribir = false } = {}) {
  const m = new Map(Object.entries(inicial));
  return {
    m,
    getItem(k) {
      if (fallaLeer) throw new Error("SecurityError");
      return m.has(k) ? m.get(k) : null;
    },
    setItem(k, v) {
      if (fallaEscribir) throw new Error("QuotaExceededError");
      m.set(k, String(v));
    },
    removeItem(k) {
      if (fallaEscribir) throw new Error("SecurityError");
      m.delete(k);
    },
  };
}

const UUV = {
  id: "uuv",
  name: "UUV · uuv_software",
  tagline: "Vehículo submarino autónomo",
  summary: "Vehículo submarino autónomo: control, navegación, visión, misiones y simulación en ROS 2.",
  resumenInicio: "Vehículo submarino autónomo de VantTEC para RoboSub.",
  pages: 26,
  claims: 417,
  disciplinas: { electronica: { plantilla: "electronica", editores: [] } },
};
const opciones = (extra = {}) => ({ entrada: (p) => `/${p.id}/`, restringido: () => false, ...extra });

// Marcado mínimo de la rejilla, con la forma que pide la spec (criterio 8).
function marcado(grande = "uuv") {
  const orden = [grande, ...IDS.filter((id) => id !== grande)];
  const li = (id) => `<li class="tb-p tb-pr ${id === grande ? "tb-grande" : "tb-chica"}" data-proy="${id}" data-orden="${IDS.indexOf(id)}">
      <a class="tb-enlace" href="/${id}/"><span class="tb-base"><strong class="tb-nombre">${NOMBRES[id]}</strong></span></a>
      <button type="button" class="tb-fijar" data-fijar-proy="${id}" aria-pressed="false" aria-label="Fijar ${NOMBRES[id]} como grande"></button>
    </li>`;
  return `<ul class="tb tb-proy" data-grande="${grande}">${orden.map(li).join("")}
    <li class="tb-p tb-busca"><button type="button" data-search-open><span>Buscar</span><kbd>Ctrl K</kbd></button></li></ul>`;
}
const domCon = (html, url = "https://docs.ejemplo/") => new JSDOM(`<!doctype html><html lang="es"><body>${html}</body></html>`, { url, runScripts: "outside-only" });
const ordenDom = (doc) => [...doc.querySelectorAll(".tb-proy > li")].map((li) => li.dataset.proy ?? "buscar");

// ---------- 1. catálogo ----------
test("1 · VEHICULOS: los 6 vehículos en orden fijo, con nombre, lema y fallback vectorial", async () => {
  const { VEHICULOS } = await tablero();
  assert.deepEqual(VEHICULOS.map((v) => v.id), IDS);
  for (const v of VEHICULOS) {
    assert.equal(v.nombre, NOMBRES[v.id], `${v.id}: nombre`);
    assert.ok(typeof v.lema === "string" && v.lema.trim().length > 0, `${v.id}: lema`);
    assert.equal(v.foto, null);
    assert.equal(v.alt, "");
    assert.ok(!Object.hasOwn(v, "origen"));
  }
  assert.ok(Object.isFrozen(VEHICULOS), "catálogo inmutable");
});

// ---------- 2. fotos ----------
test("2 · la portada pública conserva VehicleArt sin fotos de terceros", () => {
  assert.ok(!existe("public/vehiculos"));
  assert.match(leer("src/pages/index.astro"), /<VehicleArt/);
});

// ---------- 4. orden ----------
test("4 · grandeDe: sin fijar es UUV; una fijada conocida gana; un valor desconocido se ignora", async () => {
  const { grandeDe } = await tablero();
  assert.equal(grandeDe(null), "uuv");
  assert.equal(grandeDe(undefined), "uuv");
  assert.equal(grandeDe("usv"), "usv");
  assert.equal(grandeDe("humanoide"), "humanoide");
  assert.equal(grandeDe("nada"), "uuv");
  assert.equal(grandeDe("__proto__"), "uuv");
  assert.equal(grandeDe("vtol", [...IDS, "vtol"]), "vtol", "un proyecto extra del build también se puede fijar");
  assert.equal(grandeDe(null, ["usv", "sdv"]), "usv", "sin UUV en la lista, la primera");
});

test("4 · ordenPiezas: la grande primero y las demás en el orden fijo del catálogo", async () => {
  const { ordenPiezas } = await tablero();
  assert.deepEqual(ordenPiezas(IDS, "uuv"), IDS);
  assert.deepEqual(ordenPiezas(IDS, "sdv"), ["sdv", "uuv", "usv", "uav", "swarm", "humanoide"]);
  assert.deepEqual(ordenPiezas(IDS, "humanoide"), ["humanoide", "uuv", "usv", "sdv", "uav", "swarm"]);
  assert.deepEqual(ordenPiezas(IDS, "nada"), IDS, "una grande desconocida no reordena");
  const entrada = [...IDS];
  ordenPiezas(entrada, "swarm");
  assert.deepEqual(entrada, IDS, "no muta la lista recibida");
});

// ---------- 5. fijar con persistencia ----------
test("5 · CLAVE_GRANDE y leerFijada: lee vt:tablero-grande, valida el id y nunca lanza", async () => {
  const { CLAVE_GRANDE, leerFijada } = await tablero();
  assert.equal(CLAVE_GRANDE, "vt:tablero-grande");
  assert.equal(leerFijada(almacen()), null);
  assert.equal(leerFijada(almacen({ [CLAVE_GRANDE]: "uav" })), "uav");
  assert.equal(leerFijada(almacen({ [CLAVE_GRANDE]: "nada" })), null, "id desconocido");
  assert.equal(leerFijada(almacen({ [CLAVE_GRANDE]: '"uav"' })), null, "se guarda el id tal cual, no JSON");
  assert.equal(leerFijada(almacen({ [CLAVE_GRANDE]: "vtol" }), [...IDS, "vtol"]), "vtol");
  assert.equal(leerFijada(almacen({}, { fallaLeer: true })), null, "localStorage bloqueado");
  assert.equal(leerFijada(null), null, "sin localStorage");
});

test("5 · alternarFijada: fijar guarda, pulsar la fijada desfija, fijar otra reemplaza; si no se puede guardar no lanza", async () => {
  const { CLAVE_GRANDE, alternarFijada, leerFijada, grandeDe } = await tablero();
  const s = almacen();
  assert.equal(alternarFijada(s, "swarm"), "swarm");
  assert.equal(s.m.get(CLAVE_GRANDE), "swarm");
  assert.equal(grandeDe(leerFijada(s)), "swarm", "tras recargar sigue grande");
  assert.equal(alternarFijada(s, "usv"), "usv", "fijar otra reemplaza");
  assert.equal(s.m.get(CLAVE_GRANDE), "usv");
  assert.equal(alternarFijada(s, "usv"), null, "pulsar la fijada la desfija");
  assert.equal(s.m.has(CLAVE_GRANDE), false, "desfijar borra la clave");
  assert.equal(grandeDe(leerFijada(s)), "uuv", "desfijada, vuelve UUV");
  assert.equal(alternarFijada(s, "nada"), null, "un id desconocido no se guarda");
  assert.equal(s.m.has(CLAVE_GRANDE), false);
  const roto = almacen({}, { fallaEscribir: true });
  assert.doesNotThrow(() => alternarFijada(roto, "uav"));
  assert.equal(alternarFijada(almacen({}, { fallaEscribir: true }), "uav"), "uav", "funciona en la sesión aunque no se guarde");
});

// ---------- 3. piezas ----------
test("3 · piezasTablero: UUV con docs enlaza y muestra su lema; los demás «Por documentar», sin enlace ni cifras", async () => {
  const { piezasTablero } = await tablero();
  const ps = piezasTablero([UUV], opciones());
  assert.deepEqual(ps.map((p) => p.id), IDS);
  const uuv = ps[0];
  assert.equal(uuv.conDocs, true);
  assert.equal(uuv.estado, "ok");
  assert.equal(uuv.href, "/uuv/");
  assert.equal(uuv.nombre, "UUV");
  assert.equal(uuv.pie, "Vehículo submarino autónomo", "el lema de la pieza con docs es el tagline del proyecto");
  assert.equal(uuv.proyecto, UUV, "lleva el proyecto del build para resumen, estado y tema");
  for (const p of ps.slice(1)) {
    assert.equal(p.conDocs, false, `${p.id}: sin docs`);
    assert.equal(p.estado, "sin-docs", `${p.id}: estado`);
    assert.equal(p.href, null, `${p.id}: sin enlace`);
    assert.equal(p.pie, "Por documentar", `${p.id}: «Por documentar»`);
    assert.doesNotMatch(JSON.stringify({ pie: p.pie, nombre: p.nombre }), /\d/, `${p.id}: sin cifras inventadas`);
    assert.equal(p.proyecto, null);
    assert.equal(p.sinFoto, true, `${p.id}: fallback vectorial`);
  }
});

test("3 · piezasTablero: error, vacío y restringido no cuentan como docs; un proyecto extra del build entra al final sin foto", async () => {
  const { piezasTablero } = await tablero();
  const error = piezasTablero([{ ...UUV, error: true }], opciones())[0];
  assert.equal(error.estado, "error");
  assert.equal(error.conDocs, false);
  assert.equal(error.href, null);
  const vacio = piezasTablero([{ ...UUV, empty: true, pages: 0 }], opciones())[0];
  assert.equal(vacio.estado, "vacio");
  assert.equal(vacio.conDocs, false);
  const sinPaginas = piezasTablero([{ ...UUV, pages: 0 }], opciones())[0];
  assert.equal(sinPaginas.conDocs, false, "0 páginas no es «con docs»");
  assert.equal(sinPaginas.pie, "Por documentar");
  const restr = piezasTablero([UUV], opciones({ restringido: (id) => id === "uuv" }))[0];
  assert.equal(restr.estado, "restringido");
  assert.equal(restr.conDocs, false, "restringido: sin anillo ni cifras");
  assert.equal(restr.href, "/uuv/", "restringido y construido sigue enlazando");
  const extra = piezasTablero([UUV, { id: "vtol", name: "VTOL · vtol_sw", tagline: "Ala fija", pages: 3 }], opciones());
  assert.deepEqual(extra.map((p) => p.id), [...IDS, "vtol"]);
  const vtol = extra[6];
  assert.equal(vtol.nombre, "VTOL");
  assert.equal(vtol.conDocs, true);
  assert.equal(vtol.foto, null);
  assert.equal(vtol.sinFoto, true, "sin foto: arte del vehículo y marca «Sin foto»");
});

test("3 · piezasTablero: una entrada del catálogo sin foto queda marcada sinFoto", async () => {
  const { piezasTablero, VEHICULOS } = await tablero();
  const cat = VEHICULOS.map((v) => (v.id === "sdv" ? { ...v, foto: null } : v));
  const sdv = piezasTablero([UUV], opciones(), cat).find((p) => p.id === "sdv");
  assert.equal(sdv.sinFoto, true);
  assert.equal(sdv.foto, null);
});

// ---------- 9. anillo ----------
test("9 · avance y textoAuditoria: páginas auditadas de las visibles (sin meta)", async () => {
  const { avance, textoAuditoria } = await tablero();
  const lista = [
    { type: "index", estado: "auditada" },
    { type: "page", estado: "sin-auditar" },
    { type: "meta", estado: "auditada" },
    { type: "page" },
    { type: "page", estado: "en-revision" },
  ];
  assert.deepEqual(avance(lista), { hechas: 1, total: 4 });
  assert.deepEqual(avance([]), { hechas: 0, total: 0 });
  assert.deepEqual(avance(undefined), { hechas: 0, total: 0 });
  assert.equal(textoAuditoria(1, 4), "1 de 4 páginas auditadas");
  assert.equal(textoAuditoria(1, 1), "1 de 1 página auditada");
});

test("9 · llevaAnillo: solo la grande y solo si tiene docs con páginas", async () => {
  const { piezasTablero, llevaAnillo } = await tablero();
  const ps = piezasTablero([UUV], opciones());
  const uuv = ps.find((p) => p.id === "uuv");
  const usv = ps.find((p) => p.id === "usv");
  assert.equal(llevaAnillo(uuv, "uuv"), true);
  assert.equal(llevaAnillo(uuv, "usv"), false, "UUV chica: sin anillo");
  assert.equal(llevaAnillo(usv, "usv"), false, "grande sin docs: sin anillo");
  const restr = piezasTablero([UUV], opciones({ restringido: () => true }))[0];
  assert.equal(llevaAnillo(restr, "uuv"), false, "restringido: sin anillo");
});

// ---------- 6. DOM ----------
test("6 · aplicarGrande: la fijada pasa a grande y primero, el resto en orden fijo, Buscar al final y el foco no se pierde", async () => {
  const { aplicarGrande } = await tablero();
  const dom = domCon(marcado());
  const doc = dom.window.document;
  const ul = doc.querySelector(".tb-proy");
  const boton = doc.querySelector('[data-fijar-proy="swarm"]');
  boton.focus();
  aplicarGrande(ul, "swarm", "swarm");
  assert.deepEqual(ordenDom(doc), ["swarm", "uuv", "usv", "sdv", "uav", "humanoide", "buscar"]);
  assert.equal(ul.dataset.grande, "swarm");
  const grandes = [...ul.querySelectorAll(".tb-grande")].map((li) => li.dataset.proy);
  assert.deepEqual(grandes, ["swarm"], "una sola grande");
  assert.equal(ul.querySelectorAll(".tb-chica").length, 5);
  assert.equal(doc.activeElement, boton, "el foco sigue en el botón Fijar");
  assert.equal(boton.getAttribute("aria-pressed"), "true");
  assert.equal(boton.getAttribute("aria-label"), "Desfijar SWARM");
  const otro = doc.querySelector('[data-fijar-proy="uuv"]');
  assert.equal(otro.getAttribute("aria-pressed"), "false");
  assert.equal(otro.getAttribute("aria-label"), "Fijar UUV como grande");
  // Desfijar: vuelve UUV como grande y ninguna queda pulsada.
  aplicarGrande(ul, "uuv", null);
  assert.deepEqual(ordenDom(doc), [...IDS, "buscar"]);
  assert.ok([...doc.querySelectorAll("[data-fijar-proy]")].every((b) => b.getAttribute("aria-pressed") === "false"));
  assert.equal(doc.querySelector('[data-fijar-proy="swarm"]').getAttribute("aria-label"), "Fijar SWARM como grande");
});

test("6 · aplicarGrande: UUV fijada a sí misma queda pulsada; un id desconocido no cambia nada; sin ul no lanza", async () => {
  const { aplicarGrande } = await tablero();
  const dom = domCon(marcado());
  const doc = dom.window.document;
  const ul = doc.querySelector(".tb-proy");
  aplicarGrande(ul, "uuv", "uuv");
  assert.equal(doc.querySelector('[data-fijar-proy="uuv"]').getAttribute("aria-pressed"), "true");
  assert.equal(doc.querySelector('[data-fijar-proy="uuv"]').getAttribute("aria-label"), "Desfijar UUV");
  aplicarGrande(ul, "nada", null);
  assert.deepEqual(ordenDom(doc), [...IDS, "buscar"]);
  assert.equal(ul.dataset.grande, "uuv");
  assert.doesNotThrow(() => aplicarGrande(null, "usv", "usv"));
});

// ---------- 7. antes de pintar ----------
const INLINE = "src/scripts/tablero-inline.js";
function correrInline(valor, { fallaLeer = false } = {}) {
  const src = leerSi(INLINE);
  assert.ok(src, `falta ${INLINE}`);
  const dom = domCon(marcado());
  const w = dom.window;
  if (fallaLeer) {
    Object.defineProperty(w, "localStorage", { get() { throw new Error("SecurityError"); } });
  } else if (valor != null) {
    w.localStorage.setItem("vt:tablero-grande", valor);
  }
  w.eval(src);
  return w.document;
}

test("7 · script en línea: aplica la grande guardada antes de pintar (orden, clases y aria-pressed)", () => {
  const doc = correrInline("uav");
  assert.deepEqual(ordenDom(doc), ["uav", "uuv", "usv", "sdv", "swarm", "humanoide", "buscar"]);
  assert.equal(doc.querySelector(".tb-proy").dataset.grande, "uav");
  assert.ok(doc.querySelector('[data-proy="uav"]').classList.contains("tb-grande"));
  assert.ok(doc.querySelector('[data-proy="uuv"]').classList.contains("tb-chica"));
  assert.equal(doc.querySelector('[data-fijar-proy="uav"]').getAttribute("aria-pressed"), "true");
  assert.equal(doc.querySelector('[data-fijar-proy="uav"]').getAttribute("aria-label"), "Desfijar UAV");
});

test("7 · script en línea: sin valor, con valor desconocido o sin localStorage deja UUV y no lanza", () => {
  for (const [valor, op] of [[null, {}], ["nada", {}], ["<img>", {}], [null, { fallaLeer: true }]]) {
    const doc = correrInline(valor, op);
    assert.deepEqual(ordenDom(doc), [...IDS, "buscar"], `valor ${valor}`);
    assert.ok(doc.querySelector('[data-proy="uuv"]').classList.contains("tb-grande"));
  }
});

// ---------- 8. index.astro ----------
const INDEX = () => leer("src/pages/index.astro");
test("8 · index.astro: la rejilla sale de src/lib/tablero y lleva Fijar, Buscar y el script en línea", () => {
  const s = INDEX();
  assert.match(s, /from\s+["']\.\.\/lib\/tablero(\.ts)?["']/, "usa src/lib/tablero");
  assert.match(s, /piezasTablero\(/);
  assert.match(s, /class="tb tb-proy"/);
  assert.match(s, /data-proy=\{/);
  assert.match(s, /data-orden=\{/);
  assert.match(s, /class="tb-fijar"[^>]*data-fijar-proy=\{/s);
  assert.match(s, /aria-pressed="false"/);
  assert.match(s, /`Fijar \$\{[^}]+\} como grande`/, "etiqueta «Fijar X como grande»");
  assert.match(s, /class="tb-p tb-busca"[\s\S]*?data-search-open[\s\S]*?<kbd>Ctrl K<\/kbd>/, "pieza Buscar con Ctrl K");
  assert.match(s, /import\s+\w+\s+from\s+["']\.\.\/scripts\/tablero-inline\.js\?raw["']/);
  assert.match(s, /<script is:inline set:html=\{\w+\}\s*\/>/);
  assert.match(s, /<script>\s*import\s+["']\.\.\/scripts\/tablero(\.ts)?["']/, "script de cliente para Fijar");
  assert.match(s, /import\s+["']\.\.\/styles\/tablero\.css["']/);
  assert.match(s, /class="tb-foto"[^>]*width=\{[^}]+\}[^>]*height=\{[^}]+\}/s, "foto con ancho y alto declarados");
  assert.match(s, /Sin foto/);
  assert.match(s, /llevaAnillo\(|tb-anillo/);
  assert.match(s, /aria-label=\{etiquetaLectura\(/);
  assert.match(s, /textoAuditoria\(/);
  assert.doesNotMatch(s, /class="vcards"/, "la rejilla reemplaza a .vcards en la portada");
});

// U2b: el hero, los contadores, el resumen y «Abrir →» se retiran por decisión del usuario (ver u2b-portada.test.mjs).
test("8 · index.astro: no-pérdida de la portada (avisos, estado, restringido, Buscar y pie)", () => {
  const s = INDEX();
  for (const t of [
    "Vehículos y proyectos",
    "Buscar en la documentación",
    "Ver qué pasó →",
    "Acceso restringido",
    "Portal construido el",
  ]) assert.ok(s.includes(t), `falta «${t}»`);
  assert.match(s, /alerts\.map/);
  assert.match(s, /<EstadoProyecto[^>]*compacto/);
  assert.match(s, /p\.tagline/);
});

// ---------- 10-12. CSS ----------
const CSS = () => leerSi("src/styles/tablero.css").replace(/\/\*[\s\S]*?\*\//g, "");
function bloqueMedia(css, condicion) {
  const partes = [];
  let i = css.indexOf(`@media ${condicion}`);
  while (i >= 0) {
    const abre = css.indexOf("{", i);
    let prof = 0;
    let j = abre;
    for (; j < css.length; j++) {
      if (css[j] === "{") prof++;
      else if (css[j] === "}" && --prof === 0) break;
    }
    partes.push(css.slice(abre + 1, j));
    i = css.indexOf(`@media ${condicion}`, j);
  }
  return partes.join("\n");
}
const sinMedia = (css) => {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const m = css.indexOf("@media", i);
    if (m < 0) { out += css.slice(i); break; }
    out += css.slice(i, m);
    const abre = css.indexOf("{", m);
    let prof = 0;
    let j = abre;
    for (; j < css.length; j++) {
      if (css[j] === "{") prof++;
      else if (css[j] === "}" && --prof === 0) break;
    }
    i = j + 1;
  }
  return out;
};
const reglas = (css) => [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), cuerpo: m[2] }));
const cuerpoDe = (css, re) => reglas(css).filter((r) => r.sel.split(",").some((s) => re.test(s.trim()))).map((r) => r.cuerpo).join(";");

test("10 · CSS escritorio: 5 columnas, filas de 220 px (U2b), gap 12 px, radio 20 px; grande 2×2 y Buscar en una casilla", () => {
  const css = CSS();
  assert.ok(css, "falta src/styles/tablero.css");
  const base = sinMedia(css);
  const proy = cuerpoDe(base, /^\.tb-proy$/);
  assert.match(proy, /display:\s*grid/);
  assert.match(proy, /grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(proy, /grid-auto-rows:\s*220px/);
  assert.match(proy, /gap:\s*12px/);
  assert.match(cuerpoDe(base, /^\.tb-p$|^\.tb-pr$/), /border-radius:\s*20px/);
  const grande = cuerpoDe(base, /^\.tb-grande$/);
  assert.match(grande, /grid-column:\s*span 2/);
  assert.match(grande, /grid-row:\s*span 2/);
  assert.doesNotMatch(cuerpoDe(base, /^\.tb-busca$/), /span 3/);
  assert.match(cuerpoDe(base, /^\.tb-chica \.tb-anillo$/), /display:\s*none/, "anillo solo en la grande");
  assert.doesNotMatch(cuerpoDe(base, /^\.tb-p$|^\.tb-pr$/), /overflow:\s*hidden/, "el recorte va en la foto, no en la pieza (no corta el anillo de foco)");
  assert.match(cuerpoDe(base, /\.tb-media$/), /overflow:\s*hidden/);
  const foto = cuerpoDe(base, /^\.tb-foto$/);
  assert.match(foto, /object-fit:\s*cover/);
  assert.match(foto, /background(-color)?:\s*var\(--deep\)/);
  assert.match(cuerpoDe(base, /\.tb-por-documentar$/), /color:\s*var\(--muted\)/, "«Por documentar» en --muted");
});

test("10 · CSS 375 px: Buscar arriba a lo ancho (48 px), grande a lo ancho, chicas en 2 columnas", () => {
  const movil = bloqueMedia(CSS(), "(max-width: 760px)");
  assert.ok(movil, "falta @media (max-width: 760px)");
  assert.match(cuerpoDe(movil, /^\.tb-proy$/), /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(cuerpoDe(movil, /^\.tb-proy$/), /grid-auto-rows:\s*auto/);
  const busca = cuerpoDe(movil, /^\.tb-busca$/);
  assert.match(busca, /order:\s*-1/);
  assert.match(busca, /grid-column:\s*1\s*\/\s*-1/);
  assert.match(busca, /min-height:\s*48px/);
  const grande = cuerpoDe(movil, /^\.tb-grande$/);
  assert.match(grande, /grid-column:\s*1\s*\/\s*-1/);
  assert.match(grande, /grid-row:\s*auto/);
  assert.match(cuerpoDe(movil, /^\.tb-grande \.tb-media$/), /height:\s*200px/);
  assert.match(cuerpoDe(movil, /^\.tb-chica \.tb-media$/), /height:\s*120px/);
});

test("11 · CSS movimiento: al pasar el cursor solo crece la foto (1.04, 300 ms ease-out); con reduced-motion nada se mueve", () => {
  const css = CSS();
  const base = sinMedia(css);
  assert.match(cuerpoDe(css, /\.tb-pr:hover \.tb-foto$/), /transform:\s*scale\(1\.04\)/);
  assert.match(cuerpoDe(base, /^\.tb-foto$/), /transition:\s*transform\s+(300ms|\.3s|0\.3s)\s+ease-out/);
  assert.doesNotMatch(cuerpoDe(css, /\.tb-pr:hover$/), /transform/, "la pieza no se mueve, solo la foto");
  const quieto = bloqueMedia(css, "(prefers-reduced-motion: reduce)");
  assert.ok(quieto, "falta @media (prefers-reduced-motion: reduce)");
  const fotoQuieta = cuerpoDe(quieto, /\.tb-foto$/);
  assert.match(fotoQuieta, /transition:\s*none/);
  assert.match(fotoQuieta, /transform:\s*none/);
  const cliente = leerSi("src/scripts/tablero.ts");
  assert.ok(cliente, "falta src/scripts/tablero.ts");
  assert.match(cliente, /startViewTransition\(aplicar\)\?\.ready\?\.catch\(/, "si el navegador se salta la animación no queda un error sin capturar");
  assert.match(cliente, /prefers-reduced-motion: reduce/, "sin View Transition con reduced-motion");
});

test("12 · CSS foco y Fijar: anillo 2px var(--accent) con offset 3px; botón 40×40 que nunca se oculta del teclado", () => {
  const css = CSS();
  for (const sel of [/\.tb-fijar:focus-visible$/, /\.tb-enlace:focus-visible$/, /\.tb-busca button:focus-visible$/]) {
    const c = cuerpoDe(css, sel);
    assert.match(c, /outline:\s*2px solid var\(--accent\)/, `${sel}: outline`);
    assert.match(c, /outline-offset:\s*3px/, `${sel}: offset`);
  }
  const fijar = cuerpoDe(sinMedia(css), /^\.tb-fijar$/);
  assert.match(fijar, /width:\s*40px/);
  assert.match(fijar, /height:\s*40px/);
  assert.doesNotMatch(cuerpoDe(css, /\.tb-fijar/), /display:\s*none|visibility:\s*hidden/, "Fijar siempre alcanzable con teclado");
  const hover = bloqueMedia(css, "(hover: hover)");
  assert.ok(hover, "en escritorio Fijar aparece al hover/focus-within");
  assert.match(cuerpoDe(hover, /\.tb-fijar$/), /opacity:\s*0/);
  assert.match(cuerpoDe(hover, /:focus-within \.tb-fijar$/), /opacity:\s*1/);
  assert.match(cuerpoDe(css, /\.tb-fijar\[aria-pressed="true"\]$/), /opacity:\s*1/, "la fijada siempre muestra su chincheta");
});

test("12 · CSS solo con tokens: sin colores hex ni sombras nuevas", () => {
  const css = CSS();
  assert.ok(css);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, "sin hex: usa --bg, --surface, --line, --accent, --muted, --deep");
  assert.doesNotMatch(css.replace(/box-shadow:\s*none/g, ""), /box-shadow/, "el portal usa --shadow: none");
});

// ---------- 13. no-pérdida ----------
test("13 · la ilustración de portada no se ignora", () => {
  const ig = JSON.parse(leer("tools/no-perdida/ignorar.json"));
  assert.ok(!ig.textos.some((p) => new RegExp(p).test("Ilustración de UUV")));
  assert.deepEqual(ig.enlaces, []);
});

test("13 · funciones.json: Fijar del tablero entra en el inventario de no-pérdida", () => {
  const inv = JSON.parse(leer("tools/no-perdida/funciones.json"));
  const f = inv.find((x) => x.id === "tablero-fijar");
  assert.ok(f, "falta la entrada tablero-fijar");
  assert.ok(f.codigo.some((c) => c.archivo === "src/lib/tablero.ts" && /alternarFijada|aplicarGrande/.test(c.patron)));
  assert.ok(f.dist.some((d) => d.ruta === "index.html" && d.patron === "data-fijar-proy"));
});

// ---------- 14. arreglos de revisión y ajustes de usuario ----------
test("14 · CSP: astro.config incluye el hash de tablero-inline.js y todo script en línea de dist/index.html está autorizado", async (t) => {
  const config = (await import("../astro.config.mjs")).default;
  const hashes = config.security.csp.scriptDirective.hashes;
  for (const rel of ["src/scripts/tema-inline.js", "src/scripts/tablero-inline.js"]) {
    const h = hashEnLinea(readFileSync(new URL(rel, raiz), "utf8"));
    assert.ok(hashes.includes(h), `falta el sha256 de ${rel} en astro.config.mjs`);
  }
  if (!existe("dist/index.html")) {
    t.skip("sin carpeta dist/");
    return;
  }
  const html = readFileSync(new URL("dist/index.html", raiz), "utf8");
  const dom = new JSDOM(html);
  const csp = dom.window.document.querySelector('meta[http-equiv="content-security-policy" i]')?.getAttribute("content") ?? "";
  assert.ok(csp, "falta <meta http-equiv='content-security-policy'> en dist/index.html");
  const enLinea = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].filter((m) => m[1].length > 0);
  assert.ok(enLinea.length >= 2, "dist/index.html debe llevar los scripts en línea");
  for (const m of enLinea) {
    const h = hashEnLinea(m[1]); // como el navegador: saltos de línea en LF
    assert.ok(csp.includes(h), `script en línea sin autorizar en la CSP de dist/index.html: ${h}`);
  }
});

test("14 · riel: en escritorio el fondo cubre toda la página sin depender de 100vh/100dvh y el contenido es sticky", (t) => {
  const css = leer("src/styles/riel.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const esc = bloqueMedia(css, "(min-width: 761px)");
  const rielEsc = cuerpoDe(esc, /^\.riel$/);
  assert.match(rielEsc, /min-height:\s*100%/, "la columna del riel cubre todo el documento");
  assert.doesNotMatch(rielEsc, /100d?vh/, "el fondo del riel no depende de 100vh/100dvh");
  const interior = cuerpoDe(esc, /^\.riel-interior$/);
  assert.match(interior, /position:\s*sticky/);
  assert.match(interior, /top:\s*0/);
  assert.match(interior, /height:\s*100dvh/);
  if (!existe("dist/_astro")) {
    t.skip("sin carpeta dist/");
    return;
  }
  const cssDist = readdirSync(new URL("dist/_astro", raiz))
    .filter((f) => f.endsWith(".css"))
    .map((f) => readFileSync(new URL(`dist/_astro/${f}`, raiz), "utf8"))
    .join("\n");
  const escDist =
    bloqueMedia(cssDist, "(width>=761px)") ||
    bloqueMedia(cssDist, "(min-width:761px)") ||
    bloqueMedia(cssDist, "(min-width: 761px)");
  const rielDist = cuerpoDe(escDist, /^\.riel$/);
  assert.ok(rielDist, "regla .riel de escritorio en dist/");
  assert.doesNotMatch(rielDist, /100d?vh/, "en dist/ la regla del riel de escritorio no depende de 100vh/100dvh");
});

test("14 · Base.astro: selector de proyecto solo dentro de proyecto (texto + chevron, sin logo)", () => {
  const base = leer("src/layouts/Base.astro");
  assert.match(base, /\{project && \(\s*<button class="cabecera-btn cabecera-btn-proy"/);
  assert.match(base, /class="cabecera-btn-nombre"/);
  assert.doesNotMatch(base, /src="\/logo-mark\.png"/);
  assert.doesNotMatch(base, /class="proy-miniatura/);
  assert.doesNotMatch(base, /"Todos"/);
  assert.doesNotMatch(base, /aria-label=[^>]*ahora/, "U2b: sin «ahora …» en el nombre accesible");
});

// U2b sustituye el velo sobre la foto, el rótulo «auditadas» y el campo Buscar (ver u2b-portada.test.mjs).
test("14 · CSS de revisión: grande con base abajo sobre --surface", () => {
  const css = CSS();
  assert.match(cuerpoDe(css, /^\.tb-grande \.tb-enlace$/), /grid-template-rows:\s*minmax\(0,\s*1fr\)\s+auto/);
  assert.match(cuerpoDe(css, /^\.tb-grande \.tb-base$/), /position:\s*static/);
  assert.match(cuerpoDe(css, /^\.tb-grande \.tb-base$/), /background:\s*var\(--surface\)/);
});

test("3 · piezasTablero: un proyecto solo de hardware (pages 0 en el build) conserva su enlace y no sale vacío", async () => {
  const { piezasTablero } = await tablero();
  const hw = { id: "brazo", name: "Brazo", summary: "", pages: 0, soloHardware: true };
  const pieza = piezasTablero([hw], opciones()).at(-1);
  assert.equal(pieza.estado, "ok");
  assert.equal(pieza.href, "/brazo/");
  assert.equal(piezasTablero([hw], opciones({ restringido: () => true })).at(-1).estado, "restringido");
  assert.equal(piezasTablero([{ ...hw, error: true }], opciones()).at(-1).estado, "error");
  assert.equal(piezasTablero([{ ...hw, empty: true }], opciones()).at(-1).estado, "vacio");
  assert.match(INDEX(), /\{rutas\.length > 0 && \(/, "sin páginas de wiki no se pinta un anillo 0/0");
});

test("14 · CSP: el hash es el mismo con saltos de Windows, porque el navegador lo calcula con LF", () => {
  const lf = "a();\nb();\n";
  assert.equal(hashEnLinea(lf.replace(/\n/g, "\r\n")), hashEnLinea(lf));
  assert.equal(hashEnLinea(lf), `sha256-${createHash("sha256").update(lf).digest("base64")}`);
});
