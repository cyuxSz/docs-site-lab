// Lote U1a · Riel lateral y panel de Ajustes de la UI nueva (prototipo ui-lab/v3).
// 1. Riel: logo a la portada, selector de proyecto, Inicio + secciones (src/lib/riel.ts itemsRiel), pie Buscar y Ajustes.
// 2. A ≤760 px el riel es barra inferior fija; Ajustes y proyecto pasan a la cabecera.
// 3. Ajustes: popover nativo en la .topnav (cuenta, tema, filtro, Administración, Cerrar sesión), sin perder los ganchos de hoy.
// 4. Cuenta: iniciales, @login y rol a partir de /auth/me.
// 5. Filtro visual: html[data-fx] con lista blanca, guardado en vt:fx y aplicado antes de pintar (tema-inline.js).
// 6. «Cerrar sesión» es el mismo flujo de Salir (conectarSalir) y conserva personal:* y vt:kicad-fondo.
// 8. Movimiento, tokens, hover solo con puntero, foco visible y nada en mayúsculas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { JSDOM } from "jsdom";
import { cachesFalsas, almacenFalso, navFalso, TODAS } from "./fixtures/o4b-dobles.mjs";

const raiz = new URL("../", import.meta.url);
const leer = (rel) => readFileSync(new URL(rel, raiz), "utf8").replace(/\r\n/g, "\n");
const existe = (rel) => existsSync(new URL(rel, raiz));
const leerSi = (rel) => (existe(rel) ? leer(rel) : "");
const esperar = () => new Promise((r) => setTimeout(r, 0));

// ---------- utilidades de CSS (las mismas que tests/bajas-pwa.test.mjs) ----------
const sinComentarios = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
function bloqueMedia(css, condicion) {
  const partes = [];
  let i = css.indexOf(`@media ${condicion} {`);
  while (i >= 0) {
    const abre = css.indexOf("{", i);
    let prof = 0;
    let j = abre;
    for (; j < css.length; j++) {
      if (css[j] === "{") prof++;
      else if (css[j] === "}" && --prof === 0) break;
    }
    partes.push(css.slice(abre + 1, j));
    i = css.indexOf(`@media ${condicion} {`, j);
  }
  return partes.join(" ");
}
function sinMedias(css) {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const resto = css.slice(i);
    const m = resto.search(/@(media|keyframes|supports)/);
    if (m < 0) return out + resto;
    const kk = i + m;
    out += css.slice(i, kk);
    let prof = 0;
    let j = css.indexOf("{", kk);
    for (; j < css.length; j++) {
      if (css[j] === "{") prof++;
      else if (css[j] === "}" && --prof === 0) break;
    }
    i = j + 1;
  }
  return out;
}
const reglas = (css) => [...sinComentarios(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), cuerpo: m[2] }));
const selectores = (r) => r.sel.split(",").map((s) => s.trim());
const reglasCon = (css, re) => reglas(css).filter((r) => selectores(r).some((s) => re.test(s)));

// ---------- trozos de Base.astro ----------
const BASE = () => leer("src/layouts/Base.astro");
function trozo(src, inicio, cierre) {
  const i = src.indexOf(inicio);
  if (i < 0) return "";
  return src.slice(i, src.indexOf(cierre, i) + cierre.length);
}
const RIEL = () => trozo(BASE(), '<nav class="riel"', "</nav>");
const TOPNAV = () => trozo(BASE(), '<nav class="topnav"', "</nav>");
const CABECERA = () => trozo(BASE(), '<header class="topbar"', "</header>");
const etiquetaApertura = (html, re) => html.match(re)?.[0] ?? "";

const FILTROS_ESPERADOS = [
  ["", "Ninguno"],
  ["duotono", "Duotono"],
  ["lidar", "Nube LiDAR"],
  ["crt", "CRT"],
  ["trama", "Trama"],
  ["pixel", "Pixel"],
  ["aberracion", "Aberración"],
];

const riel = async () => {
  assert.ok(existe("src/lib/riel.ts"), "falta src/lib/riel.ts");
  return import("../src/lib/riel.ts");
};

// =====================================================================================
// 1. Riel: estructura y elementos activos
// =====================================================================================

const UUV = {
  id: "uuv",
  name: "UUV · uuv_software",
  software: true,
  disciplinas: [
    { id: "electronica", etiqueta: "Electrónica", href: "/uuv/electronica/" },
    { id: "mecanica", etiqueta: "Mecánica", href: "/uuv/mecanica/" },
  ],
};

test("u1a 1 · itemsRiel sin proyecto: solo Inicio a /, actual solo en la portada", async () => {
  const { itemsRiel } = await riel();
  const enPortada = itemsRiel(undefined, undefined, "/");
  assert.deepEqual(enPortada.map((i) => [i.id, i.etiqueta, i.href, i.actual]), [["inicio", "Inicio", "/", true]]);
  const enAcerca = itemsRiel(undefined, undefined, "/acerca/");
  assert.deepEqual(enAcerca.map((i) => [i.id, i.actual]), [["inicio", false]]);
});

test("u1a 1 · itemsRiel con proyecto: Inicio global, Panel del proyecto y disciplinas, en ese orden", async () => {
  const { itemsRiel } = await riel();
  const items = itemsRiel(UUV, "caratula", "/uuv/");
  assert.deepEqual(
    items.map((i) => [i.id, i.etiqueta, i.href]),
    [
      ["inicio", "Inicio", "/"],
      ["panel", "Panel UUV", "/uuv/"],
      ["software", "Software", "/uuv/software/"],
      ["electronica", "Electrónica", "/uuv/electronica/"],
      ["mecanica", "Mecánica", "/uuv/mecanica/"],
    ],
  );
  assert.deepEqual(items.filter((i) => i.actual).map((i) => i.id), ["panel"]);
});

test("u1a 1 · itemsRiel marca una sola sección actual según current", async () => {
  const { itemsRiel } = await riel();
  for (const current of ["resumen", "wiki", "grafo"]) {
    assert.deepEqual(itemsRiel(UUV, current, "/uuv/x/").filter((i) => i.actual).map((i) => i.id), ["software"], current);
  }
  assert.deepEqual(itemsRiel(UUV, "electronica", "/uuv/electronica/").filter((i) => i.actual).map((i) => i.id), ["electronica"]);
  assert.deepEqual(itemsRiel(UUV, "mecanica", "/uuv/mecanica/").filter((i) => i.actual).map((i) => i.id), ["mecanica"]);
  assert.deepEqual(itemsRiel(UUV, undefined, "/uuv/auditoria/").filter((i) => i.actual), [], "sin current, nada activo");
});

test("u1a 1 · itemsRiel: proyecto solo de hardware (software: false) no lleva Software; sin disciplinas no inventa ninguna", async () => {
  const { itemsRiel } = await riel();
  assert.deepEqual(itemsRiel({ ...UUV, software: false }, "caratula", "/uuv/").map((i) => i.id), ["inicio", "panel", "electronica", "mecanica"]);
  assert.deepEqual(itemsRiel({ id: "vtol", name: "VTOL", software: true }, "resumen", "/vtol/software/").map((i) => i.id), ["inicio", "panel", "software"]);
});

// U2b: el logo del riel deja de ser enlace y abre el selector de proyecto; «Inicio» y «Todos los proyectos» llevan a la portada.
test("u1a 1 · Base.astro: un solo landmark «Principal», que es el riel, con el logo como selector de proyecto", () => {
  const b = BASE();
  assert.equal((b.match(/aria-label="Principal"/g) ?? []).length, 1, "un único aria-label=\"Principal\"");
  const r = RIEL();
  assert.ok(r, 'falta <nav class="riel" ...>');
  assert.match(etiquetaApertura(r, /<nav class="riel"[^>]*>/), /aria-label="Principal"/);
  const logo = etiquetaApertura(r, /<button\b[^>]*class="riel-logo"[^>]*>/);
  assert.ok(logo, "falta button.riel-logo");
  assert.match(logo, /popovertarget="proy-menu"/, "el logo abre el selector de proyecto");
  assert.match(logo, /aria-label="Cambiar de proyecto"/, "nombre accesible del logo");
});

test("u1a 1 · Base.astro: selector de proyecto (popover nativo) con «Todos los proyectos» y los proyectos construidos", () => {
  const b = BASE();
  const r = RIEL();
  assert.match(r, /popovertarget="proy-menu"/, "el botón del selector va en el riel");
  assert.doesNotMatch(r, /ahora/, "U2b: sin «ahora …» en el nombre accesible");
  assert.match(b, /id="proy-menu"[^>]*\spopover\b|\spopover\b[^>]*id="proy-menu"/, "falta el popover #proy-menu");
  assert.match(b, /Todos los proyectos/);
  assert.match(b, /import\s*\{[^}]*\bbuiltProjects\b[^}]*\}\s*from\s*["']\.\.\/lib\/data["']/, "la lista sale de builtProjects()");
  assert.match(b, /import\s*\{[^}]*\bentradaProyecto\b[^}]*\}\s*from\s*["']\.\.\/lib\/data["']/, "cada proyecto enlaza a su entrada");
});

test("u1a 1 · Base.astro: ul.riel-nav con itemsRiel y aria-current=page; pie con Buscar y Ajustes", () => {
  const b = BASE();
  assert.match(b, /import\s*\{[^}]*\bitemsRiel\b[^}]*\}\s*from\s*["']\.\.\/lib\/riel(\.ts)?["']/);
  assert.match(b, /itemsRiel\(\s*project\s*,\s*current\s*,\s*Astro\.url\.pathname\s*\)/);
  const r = RIEL();
  assert.match(r, /class="riel-nav"/);
  assert.match(r, /aria-current=\{[^}]*"page"/, "el activo lleva aria-current=\"page\"");
  const pie = r.slice(r.indexOf('class="riel-pie"'));
  assert.ok(r.includes('class="riel-pie"'), "falta ul.riel-pie");
  assert.match(pie, /<button\b[^>]*data-search-open[^>]*aria-label="Buscar \(Ctrl K o tecla \/\)"|<button\b[^>]*aria-label="Buscar \(Ctrl K o tecla \/\)"[^>]*data-search-open/, "Buscar abre el buscador de siempre");
  assert.match(pie, /<button\b[^>]*popovertarget="ajustes"[^>]*aria-label="Ajustes"|<button\b[^>]*aria-label="Ajustes"[^>]*popovertarget="ajustes"/, "Ajustes abre el popover");
});

// =====================================================================================
// 2. 375 px: barra inferior y botones de cabecera
// =====================================================================================

test("u1a 2 · cabecera: botones de Ajustes y de proyecto para el teléfono (mismos popovers)", () => {
  const c = CABECERA();
  assert.ok(c, "falta <header class=\"topbar\">");
  assert.match(c, /<button\b[^>]*class="cabecera-btn[^"]*"[^>]*popovertarget="ajustes"|<button\b[^>]*popovertarget="ajustes"[^>]*class="cabecera-btn/, "botón Ajustes en la cabecera");
  assert.match(c, /<button\b[^>]*popovertarget="proy-menu"/, "botón de proyecto en la cabecera");
});

test("u1a 2 · riel.css a ≤760 px: barra inferior fija con safe-area, columnas iguales, 52 px y sin logo ni pie", () => {
  const css = leerSi("src/styles/riel.css");
  assert.ok(css, "falta src/styles/riel.css");
  const movil = bloqueMedia(sinComentarios(css), "(max-width: 760px)");
  assert.ok(movil, "falta @media (max-width: 760px) en riel.css");
  const rielM = reglasCon(movil, /^\.riel$/);
  assert.ok(rielM.some((r) => /position:\s*fixed/.test(r.cuerpo)), ".riel fija");
  assert.ok(rielM.some((r) => /bottom:\s*0|inset:[^;]*\b0\s*;?$|inset:\s*auto 0 0 0/.test(r.cuerpo)), ".riel pegada abajo");
  assert.match(movil, /env\(safe-area-inset-bottom\)/, "respeta la zona segura");
  assert.match(movil, /1fr/, "columnas iguales");
  assert.ok(reglas(movil).some((r) => selectores(r).some((s) => /\.riel-nav\b.*\ba\b/.test(s)) && /min-height:\s*52px/.test(r.cuerpo)), "ítems de 52 px");
  assert.match(movil, /font-size:\s*\.6875rem/, "etiqueta .6875rem");
  const ocultos = reglas(movil).filter((r) => /display:\s*none/.test(r.cuerpo)).flatMap(selectores).join(" ");
  assert.match(ocultos, /\.riel-logo/, "logo oculto en el teléfono");
  assert.match(ocultos, /\.riel-pie/, "pie oculto en el teléfono");
});

test("u1a 2 · riel.css a ≤760 px: el contenido y los botones fijos no quedan tapados por la barra", () => {
  const movil = bloqueMedia(sinComentarios(leerSi("src/styles/riel.css")), "(max-width: 760px)");
  assert.ok(
    reglas(movil).some((r) => selectores(r).some((s) => /(^|\s)(body|main|#contenido)\b/.test(s)) && /padding-bottom/.test(r.cuerpo)),
    "padding-bottom en el contenido",
  );
  assert.ok(reglasCon(movil, /\.to-top\b/).some((r) => /bottom:\s*calc\(/.test(r.cuerpo)), "«Volver arriba» sube sobre la barra");
  assert.ok(reglasCon(movil, /\.resaltado-barra\b/).some((r) => /bottom:/.test(r.cuerpo)), "la barra de resaltado sube sobre la barra");
  const btn = reglasCon(movil, /\.cabecera-btn\b/);
  assert.ok(btn.some((r) => /min-width:\s*44px/.test(r.cuerpo) && /min-height:\s*44px/.test(r.cuerpo)), "botones de cabecera de 44×44 como mínimo");
});

test("u1a 2 · riel.css a >760 px: columna fija de 88 px y los botones de cabecera no se ven", () => {
  const css = sinComentarios(leerSi("src/styles/riel.css"));
  assert.match(css, /--ancho-riel:\s*88px/);
  const plano = sinMedias(css);
  const r = reglasCon(plano, /^\.riel$/);
  assert.ok(r.length, "regla .riel fuera de @media");
  const cuerpo = r.map((x) => x.cuerpo).join(";");
  assert.match(cuerpo, /height:\s*100dvh/);
  assert.match(cuerpo, /padding:\s*16px 8px/);
  assert.match(cuerpo, /gap:\s*14px/);
  assert.match(cuerpo, /background:\s*var\(--riel\)/);
  const item = reglas(plano).filter((x) => selectores(x).some((s) => /\.riel-nav a$/.test(s)));
  const ci = item.map((x) => x.cuerpo).join(";");
  assert.match(ci, /width:\s*72px/);
  assert.match(ci, /min-height:\s*60px/);
  assert.match(ci, /border-radius:\s*12px/);
  assert.match(ci, /font-size:\s*\.75rem/);
  const esc = bloqueMedia(css, "(min-width: 761px)");
  assert.ok(reglasCon(esc, /\.cabecera-btn\b/).some((x) => /display:\s*none/.test(x.cuerpo)), "en escritorio los botones de cabecera se ocultan");
  assert.ok(reglas(esc).some((x) => /padding-left:\s*var\(--ancho-riel\)|margin-left:\s*var\(--ancho-riel\)|padding-inline-start:\s*var\(--ancho-riel\)/.test(x.cuerpo)), "el contenido deja sitio al riel");
});

test("u1a 2 · el riel no se imprime", () => {
  const css = sinComentarios(leer("src/styles/global.css") + "\n" + leerSi("src/styles/riel.css"));
  const impresion = bloqueMedia(css, "print");
  assert.ok(reglas(impresion).some((r) => selectores(r).some((s) => /^\.riel$/.test(s)) && /display:\s*none/.test(r.cuerpo)), ".riel oculta al imprimir");
});

// =====================================================================================
// 3. Panel de Ajustes en la .topnav
// =====================================================================================

test("u1a 3 · la .topnav es el popover #ajustes con nombre «Ajustes» y sin expresiones de Astro", () => {
  const nav = TOPNAV();
  assert.ok(nav, 'falta <nav class="topnav"');
  const abre = etiquetaApertura(nav, /<nav class="topnav"[^>]*>/);
  assert.match(abre, /\sid="ajustes"/);
  assert.match(abre, /\spopover(\s|>|=)/);
  assert.match(abre, /aria-label="Ajustes"/);
  assert.doesNotMatch(nav, /[{}]/, "marcado estático (los tests lo montan tal cual en jsdom)");
});

test("u1a 3 · Ajustes en orden: cuenta → tema → filtro → Administración → Cerrar sesión", () => {
  const nav = TOPNAV();
  const pos = {
    cuenta: nav.indexOf('class="aj-cuenta"'),
    tema: nav.indexOf('id="tema"'),
    filtro: nav.indexOf("data-fx-select"),
    admin: nav.indexOf("data-admin-enlace"),
    salir: nav.indexOf("data-salir>"),
  };
  for (const [k, v] of Object.entries(pos)) assert.ok(v >= 0, `falta ${k} en la .topnav`);
  assert.ok(pos.cuenta < pos.tema && pos.tema < pos.filtro && pos.filtro < pos.admin && pos.admin < pos.salir, JSON.stringify(pos));
  const tema = etiquetaApertura(nav, /<button\b[^>]*id="tema"[^>]*>/);
  assert.match(tema, /aria-label="Tema oscuro activo\. Cambiar a claro"/, "mismo nombre accesible de hoy");
  assert.match(tema, /title="Cambiar de tema"/);
  const salir = etiquetaApertura(nav, /<a\b[^>]*data-salir>/);
  assert.match(salir, /href="\/auth\/logout"/);
  const textoSalir = nav.slice(nav.indexOf("data-salir>"), nav.indexOf("</a>", nav.indexOf("data-salir>")));
  assert.match(textoSalir, /Cerrar sesión/, "el enlace se lee «Cerrar sesión»");
  assert.match(nav, /id="user"/, "#user sigue (lo rellena alCargarUsuario)");
});

test("u1a 3 · el filtro es un <select> con etiqueta «Filtro» y las siete opciones, con los valores de FILTROS", async () => {
  const { FILTROS } = await riel();
  assert.deepEqual(FILTROS.map((f) => [f.valor, f.etiqueta]), FILTROS_ESPERADOS);
  const dom = new JSDOM(`<!doctype html><body>${TOPNAV()}</body>`);
  const sel = dom.window.document.querySelector("select[data-fx-select]");
  assert.ok(sel, "falta select[data-fx-select]");
  assert.ok(sel.id, "el select tiene id");
  const label = dom.window.document.querySelector(`label[for="${sel.id}"]`);
  assert.equal(label?.textContent.trim(), "Filtro");
  assert.deepEqual([...sel.options].map((o) => [o.value, o.textContent.trim()]), FILTROS_ESPERADOS);
});

test("u1a 3 · el aviso de Salir y el chip «sin conexión» siguen en la cabecera, fuera del popover", () => {
  const nav = TOPNAV();
  const cab = CABECERA();
  for (const gancho of ["data-salir-aviso", "data-sin-conexion"]) {
    assert.ok(!nav.includes(gancho), `${gancho} no puede ir dentro del popover (se ocultaría al cerrarlo)`);
    assert.ok(cab.includes(gancho), `${gancho} sigue en .topbar`);
  }
  assert.ok(!nav.includes("data-search-open"), "Buscar vive en el riel, no en Ajustes");
});

test("u1a 3 · el popover cerrado no se muestra: ninguna regla de .topnav a secas fija display", () => {
  const css = sinComentarios(leer("src/styles/global.css") + "\n" + leerSi("src/styles/riel.css"));
  for (const r of reglas(css)) {
    if (selectores(r).includes(".topnav")) assert.doesNotMatch(r.cuerpo, /display:/, `«${r.sel}» pisaría el display:none del popover cerrado; usar .topnav:popover-open`);
  }
  assert.ok(reglasCon(css, /\.topnav:popover-open/).length > 0, "estilo del panel abierto en .topnav:popover-open");
});

test("u1a 3 · panel de Ajustes: min(300px, 100vw - 24px), radio 16, filas de 44 px", () => {
  const css = sinComentarios(leerSi("src/styles/riel.css"));
  const panel = reglasCon(css, /\.topnav\b/).map((r) => r.cuerpo).join(";");
  assert.match(panel, /width:\s*min\(300px,\s*(calc\()?100vw\s*-\s*24px\)?\)/);
  assert.match(panel, /border-radius:\s*16px/);
  assert.ok(reglas(css).some((r) => selectores(r).some((s) => /\.aj-(item|fila)\b/.test(s)) && /min-height:\s*44px/.test(r.cuerpo)), "filas de 44 px");
});

test("u1a 3 · Base.astro carga riel.css, fx.css y src/scripts/ajustes.ts", () => {
  const b = BASE();
  assert.match(b, /import\s+["']\.\.\/styles\/riel\.css["']/);
  assert.match(b, /import\s+["']\.\.\/styles\/fx\.css["']/);
  assert.match(b, /import\s+["']\.\.\/scripts\/ajustes(\.ts)?["']/);
  assert.ok(existe("src/scripts/ajustes.ts"), "falta src/scripts/ajustes.ts");
  assert.match(leer("src/scripts/ajustes.ts"), /conectarFiltro\(\s*document/);
});

// =====================================================================================
// 4. Cuenta
// =====================================================================================

test("u1a 4 · cuentaDe: iniciales, @login y rol; null sin sesión", async () => {
  const { cuentaDe } = await riel();
  assert.deepEqual(cuentaDe({ login: "cyuxSz", admin: true }), { nombre: "@cyuxSz", rol: "Administrador", iniciales: "CY" });
  assert.deepEqual(cuentaDe({ login: "ana", admin: false }), { nombre: "@ana", rol: "Miembro", iniciales: "AN" });
  assert.deepEqual(cuentaDe({ login: "x" }), { nombre: "@x", rol: "Miembro", iniciales: "X" });
  for (const malo of [null, undefined, {}, { login: "" }, { login: 3 }, "texto"]) assert.equal(cuentaDe(malo), null);
});

test("u1a 4 · pintarCuenta rellena la fila de cuenta con textContent; sin sesión no rompe", async () => {
  const { pintarCuenta } = await riel();
  const dom = new JSDOM(`<!doctype html><body><header class="topbar">${TOPNAV()}</header></body>`);
  const doc = dom.window.document;
  pintarCuenta(doc, { login: "<b>jefe</b>", admin: true });
  assert.equal(doc.querySelector("[data-cuenta-iniciales]")?.textContent, "<B");
  assert.equal(doc.querySelector("[data-cuenta-rol]")?.textContent, "Administrador");
  assert.equal(doc.querySelector(".aj-cuenta b"), null, "nunca como HTML");
  const dom2 = new JSDOM(`<!doctype html><body>${TOPNAV()}</body>`);
  assert.doesNotThrow(() => pintarCuenta(dom2.window.document, null));
  assert.doesNotThrow(() => pintarCuenta(null, { login: "a" }));
});

test("u1a 4 · Base.astro pinta la cuenta con la misma respuesta de /auth/me (una sola petición)", () => {
  const b = BASE();
  assert.match(b, /import\s*\{[^}]*\bpintarCuenta\b[^}]*\}\s*from\s*["']\.\.\/lib\/riel(\.ts)?["']/);
  assert.match(b, /pintarCuenta\(\s*document\s*,\s*me\s*\)/);
  assert.doesNotMatch(b, /fetch\(\s*["']\/auth\/me/);
});

// =====================================================================================
// 5. Filtro visual
// =====================================================================================

test("u1a 5 · filtroValido: lista blanca; cualquier otra cosa es «» (sin filtro)", async () => {
  const { filtroValido, CLAVE_FX } = await riel();
  assert.equal(CLAVE_FX, "vt:fx");
  for (const [v] of FILTROS_ESPERADOS) assert.equal(filtroValido(v), v);
  for (const malo of ["DUOTONO", "x", null, undefined, 3, "crt "]) assert.equal(filtroValido(malo), "");
});

test("u1a 5 · conectarFiltro: el select refleja data-fx, al cambiar lo aplica y lo guarda; «Ninguno» lo quita", async () => {
  const { conectarFiltro, CLAVE_FX } = await riel();
  const dom = new JSDOM(`<!doctype html><html data-fx="crt"><body>${TOPNAV()}</body></html>`);
  const doc = dom.window.document;
  const alm = almacenFalso({ [CLAVE_FX]: "crt" });
  conectarFiltro(doc, () => alm);
  const sel = doc.querySelector("select[data-fx-select]");
  assert.equal(sel.value, "crt");
  sel.value = "lidar";
  sel.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  assert.equal(doc.documentElement.dataset.fx, "lidar");
  assert.equal(alm.getItem(CLAVE_FX), "lidar");
  sel.value = "";
  sel.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  assert.equal(doc.documentElement.hasAttribute("data-fx"), false, "sin filtro no queda atributo");
  assert.equal(alm.getItem(CLAVE_FX), null, "sin filtro no queda clave");
});

test("u1a 5 · conectarFiltro sin almacén (modo privado) no lanza y aplica igual", async () => {
  const { conectarFiltro } = await riel();
  const dom = new JSDOM(`<!doctype html><body>${TOPNAV()}</body>`);
  const doc = dom.window.document;
  assert.doesNotThrow(() =>
    conectarFiltro(doc, () => {
      throw new Error("SecurityError");
    }),
  );
  const sel = doc.querySelector("select[data-fx-select]");
  assert.equal(sel.value, "", "apagado por defecto");
  sel.value = "pixel";
  sel.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  assert.equal(doc.documentElement.dataset.fx, "pixel");
});

function correrTemaInline(guardado) {
  const dom = new JSDOM(`<!doctype html><html><head><meta name="theme-color" content="#020830"></head><body></body></html>`, {
    url: "https://docs.ejemplo/",
    runScripts: "outside-only",
  });
  for (const [k, v] of Object.entries(guardado)) dom.window.localStorage.setItem(k, v);
  dom.window.eval(leer("src/scripts/tema-inline.js"));
  return dom.window.document.documentElement;
}

test("u1a 5 · tema-inline.js aplica vt:fx antes de pintar, solo con valores de la lista blanca", () => {
  assert.equal(correrTemaInline({ "vt:fx": "crt" }).dataset.fx, "crt");
  assert.equal(correrTemaInline({ "vt:fx": "aberracion", tema: "light" }).dataset.fx, "aberracion");
  assert.equal(correrTemaInline({ "vt:fx": "<script>" }).hasAttribute("data-fx"), false);
  assert.equal(correrTemaInline({}).hasAttribute("data-fx"), false, "apagado por defecto");
  assert.equal(correrTemaInline({ tema: "light" }).dataset.theme, "light", "el tema sigue igual");
});

test("u1a 5 · fx.css: los seis filtros, solo bajo html[data-fx], fondo fijo sin capturar clics y variantes de tema claro", () => {
  const css = sinComentarios(leerSi("src/styles/fx.css"));
  assert.ok(css, "falta src/styles/fx.css");
  for (const id of ["duotono", "lidar", "crt", "trama", "pixel", "aberracion"]) assert.match(css, new RegExp(`\\[data-fx="${id}"\\]`), id);
  const planas = reglas(sinMedias(css));
  for (const r of planas) {
    for (const s of selectores(r)) assert.match(s, /data-fx/, `«${s}»: todo efecto depende de data-fx (apagado por defecto)`);
  }
  const fondos = planas.filter((r) => selectores(r).some((s) => /::before/.test(s)) && /position:\s*fixed/.test(r.cuerpo));
  assert.ok(fondos.length > 0, "el efecto de fondo va en un ::before fijo");
  assert.ok(fondos.some((r) => /pointer-events:\s*none/.test(r.cuerpo)), "el fondo no captura clics");
  for (const id of ["lidar", "crt", "trama", "pixel"]) {
    assert.match(css, new RegExp(`\\[data-theme="light"\\]\\[data-fx="${id}"\\]`), `variante de tema claro para ${id}`);
  }
  assert.doesNotMatch(css, /\.prose\b/, "nunca sobre el texto largo");
});

test("u1a 5 · fx.css: con prefers-reduced-motion no hay animación; Base.astro trae los filtros SVG", () => {
  const css = sinComentarios(leerSi("src/styles/fx.css"));
  if (/animation:\s*(?!none)/.test(css)) {
    const reducido = bloqueMedia(css, "(prefers-reduced-motion: reduce)");
    assert.match(reducido, /animation:\s*none/);
  }
  const b = BASE();
  assert.match(b, /<svg\b[^>]*aria-hidden="true"[^>]*>[^]*id="fx-duotono"/, "filtro SVG #fx-duotono");
  assert.match(b, /id="fx-pixel"/, "filtro SVG #fx-pixel");
});

// =====================================================================================
// 6. Cerrar sesión = el mismo flujo de Salir
// =====================================================================================

test("u1a 6 · «Cerrar sesión» dentro de Ajustes: conectarSalir lo conecta, conserva personal:* y vt:kicad-fondo y navega a /auth/logout", async () => {
  const { conectarSalir, CLAVE_USUARIO } = await import("../src/lib/pwa.ts");
  const cab = CABECERA();
  const dom = new JSDOM(`<!doctype html><html><body>${cab}</body></html>`, { url: "https://docs.ejemplo/uuv/" });
  const doc = dom.window.document;
  const enlace = doc.querySelector("#ajustes a[data-salir]");
  assert.ok(enlace, "a[data-salir] dentro del popover #ajustes");
  const caches = cachesFalsas(TODAS);
  const alm = almacenFalso({ [CLAVE_USUARIO]: "edi", "personal:favoritos": "[1]", "vt:kicad-fondo": "claro", "vt:fx": "crt" });
  const destinos = [];
  conectarSalir(doc, { caches, almacen: () => alm, nav: navFalso(), idb: undefined, navegar: (u) => destinos.push(u), maxMs: 50 });
  enlace.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  for (let i = 0; i < 50 && destinos.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(destinos, ["https://docs.ejemplo/auth/logout"]);
  assert.equal(alm.getItem(CLAVE_USUARIO), null, "olvida el usuario");
  assert.equal(alm.getItem("personal:favoritos"), "[1]");
  assert.equal(alm.getItem("vt:kicad-fondo"), "claro");
  assert.equal(alm.getItem("vt:fx"), "crt", "el filtro es una preferencia del dispositivo, como el tema");
  await esperar();
});

// =====================================================================================
// 8. Movimiento, tokens, hover, foco, sin mayúsculas
// =====================================================================================

test("u1a 8 · riel.css: tokens del riel y del foco (oscuro y claro)", () => {
  const css = sinComentarios(leerSi("src/styles/riel.css")).toLowerCase();
  for (const t of ["#01165c", "#cfe0f7", "#9fe0ff", "#2563eb"]) assert.ok(css.includes(t), `falta el token ${t}`);
  assert.match(css, /--riel:\s*#01165c/);
});

test("u1a 8 · transiciones ≤300 ms con cubic-bezier(.23, 1, .32, 1) y nada con prefers-reduced-motion", () => {
  const css = sinComentarios(leerSi("src/styles/riel.css"));
  assert.match(css, /cubic-bezier\(\.23,\s*1,\s*\.32,\s*1\)/);
  const valores = [...css.matchAll(/transition:\s*([^;}]+)/g)].map((m) => m[1].trim()).filter((v) => v !== "none");
  for (const v of valores) {
    assert.match(v, /cubic-bezier\(\.23,\s*1,\s*\.32,\s*1\)|var\(--ease[\w-]*\)/, `«${v}»: curva`);
    for (const [, n, u] of v.matchAll(/(\d*\.?\d+)(ms|s)\b/g)) {
      const ms = u === "s" ? Number(n) * 1000 : Number(n);
      assert.ok(ms <= 300, `«${v}»: ${ms} ms > 300`);
    }
  }
  assert.doesNotMatch(css, /animation:\s*(?!none)/, "nada se mueve sin acción del usuario");
  assert.match(bloqueMedia(css, "(prefers-reduced-motion: reduce)"), /transition:\s*none/);
});

test("u1a 8 · hover solo con puntero fino; activo y foco visibles", () => {
  const css = sinComentarios(leerSi("src/styles/riel.css"));
  const fueraDePuntero = css.replace(/@media \(hover: hover\) and \(pointer: fine\) \{[^]*?\}\s*\}/g, "");
  assert.doesNotMatch(fueraDePuntero, /:hover/, "todo :hover dentro de @media (hover: hover) and (pointer: fine)");
  assert.match(bloqueMedia(css, "(hover: hover) and (pointer: fine)"), /\.riel[^{]*:hover[^{]*\{[^}]*rgb\(255 255 255 \/ \.1\)/);
  const activo = reglas(css).filter((r) => selectores(r).some((s) => /\.riel\b[^,]*a\[aria-current="page"\]/.test(s)));
  const ca = activo.map((r) => r.cuerpo).join(";");
  assert.match(ca, /rgb\(255 255 255 \/ \.14\)/);
  assert.match(ca, /font-weight:\s*700/);
  const foco = reglas(css).filter((r) => selectores(r).some((s) => /\.riel\b[^,]*:focus-visible/.test(s)));
  assert.ok(foco.some((r) => /outline:\s*2px solid (#fff\b|#ffffff|white)/i.test(r.cuerpo)), "foco: outline blanco de 2 px");
});

test("u1a 8 · sin etiquetas en mayúsculas en riel.css ni fx.css", () => {
  for (const f of ["src/styles/riel.css", "src/styles/fx.css"]) {
    assert.doesNotMatch(leerSi(f), /text-transform:\s*uppercase/, f);
  }
});
