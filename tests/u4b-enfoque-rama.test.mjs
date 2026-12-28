// Lote U4b · Wiki: modo enfoque persistente y selector de rama de B1 en la cabecera de la página (sobre u4a).
//  - Lógica pura (src/lib/barras.ts): clave, lectura y guardado del enfoque y la etiqueta del botón.
//  - Antes de pintar (src/scripts/tema-inline.js): restaura data-enfoque con lista blanca.
//  - Interfaz (lectura de fuente): [...slug].astro, scripts/barras.ts, global.css, pagina.css, atajos.ts, Base.astro y
//    tools/no-perdida/funciones.json. Lo visual (1280/375, temas, foco, reduced-motion, sin conexión) va a la verificación.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";

const url = (rel) => new URL(`../${rel}`, import.meta.url);
const leer = (rel) => (existsSync(url(rel)) ? readFileSync(url(rel), "utf8").replace(/\r\n/g, "\n") : "");
const SLUG = "src/pages/[project]/[...slug].astro";
const B = () => import("../src/lib/barras.ts");
const almacen = (ini = {}) => {
  const m = new Map(Object.entries(ini));
  return { m, get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => m.set(k, String(v)), remove: (k) => m.delete(k) };
};
const roto = { get: () => { throw new Error("SecurityError"); }, set() { throw new Error("SecurityError"); }, remove() { throw new Error("SecurityError"); } };
// Reglas CSS sin anidar (selector + cuerpo), quitando comentarios.
const reglas = (css) => [...css.replace(/\/\*[^]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), cuerpo: m[2] }));
const tag = (src, marca) => src.match(new RegExp(`<[a-z]+[^>]*${marca}[^>]*>`))?.[0] ?? "";
// Elemento completo (de <div …marca…> a su </div> correspondiente).
function bloqueDiv(src, marca) {
  const i = src.search(new RegExp(`<div[^>]*${marca}`));
  if (i < 0) return "";
  let d = 0;
  const re = /<div\b|<\/div>/g;
  re.lastIndex = i;
  for (let m; (m = re.exec(src)); ) {
    if (m[0] === "</div>") d--;
    else d++;
    if (d === 0) return src.slice(i, m.index + 6);
  }
  return "";
}

// ---------- 1. Lógica pura del enfoque (src/lib/barras.ts) ----------
test("u4b 1 · barras.ts: CLAVE_ENFOQUE, leerEnfoque solo acepta «1» y un almacén roto da false", async () => {
  const { CLAVE_ENFOQUE, leerEnfoque } = await B();
  assert.equal(CLAVE_ENFOQUE, "wiki:enfoque");
  assert.equal(typeof leerEnfoque, "function", "falta export function leerEnfoque");
  assert.equal(leerEnfoque(almacen()), false);
  assert.equal(leerEnfoque(almacen({ "wiki:enfoque": "1" })), true);
  for (const raro of ["true", "0", "", "plegada", '"><script>', " 1"]) assert.equal(leerEnfoque(almacen({ "wiki:enfoque": raro })), false, JSON.stringify(raro));
  assert.equal(leerEnfoque(roto), false, "modo privado: sin enfoque y sin lanzar");
});

test("u4b 1 · barras.ts: guardarEnfoque pone «1» o borra la clave, sin tocar las barras; un almacén roto no lanza", async () => {
  const { guardarEnfoque, guardarBarras } = await B();
  assert.equal(typeof guardarEnfoque, "function", "falta export function guardarEnfoque");
  const a = almacen({ "wiki:barra-izq": "plegada" });
  guardarEnfoque(a, true);
  assert.equal(a.get("wiki:enfoque"), "1");
  assert.equal(a.get("wiki:barra-izq"), "plegada", "no toca lo plegado");
  guardarEnfoque(a, false);
  assert.equal(a.get("wiki:enfoque"), null, "al salir se borra la clave");
  assert.doesNotThrow(() => guardarEnfoque(roto, true));
  // guardarBarras sigue sin guardar el enfoque (tiene su propia clave).
  const b = almacen();
  guardarBarras(b, { izqPlegada: false, derPlegada: false, enfoque: true, cajon: null });
  assert.equal(b.get("wiki:enfoque"), null);
});

test("u4b 1 · barras.ts: etiquetaEnfoque da el texto del botón según el estado", async () => {
  const { etiquetaEnfoque } = await B();
  assert.equal(typeof etiquetaEnfoque, "function", "falta export function etiquetaEnfoque");
  assert.equal(etiquetaEnfoque(false), "Enfoque");
  assert.equal(etiquetaEnfoque(true), "Salir del enfoque");
});

// ---------- 2. Antes de pintar (tema-inline.js) ----------
function correTema(guardado, esPaginaWiki = true) {
  const dataset = esPaginaWiki ? { enfoqueWiki: "1" } : {};
  const localStorage = { getItem: (k) => (Object.hasOwn(guardado, k) ? guardado[k] : null) };
  vm.runInNewContext(leer("src/scripts/tema-inline.js"), { localStorage, document: { documentElement: { dataset, setAttribute() {} } } });
  delete dataset.enfoqueWiki;
  return dataset;
}

test("u4b · una página de hardware no restaura la preferencia de enfoque de la wiki", () => {
  assert.deepEqual(correTema({ "wiki:enfoque": "1", "wiki:barra-izq": "plegada" }, false), { barraIzq: "plegada" });
  assert.match(leer(SLUG), /<Base[^>]*\benfoqueWiki\b[^>]*>/);
  assert.doesNotMatch(leer("src/pages/[project]/[disciplina].astro"), /<Base[^>]*\benfoqueWiki\b/);
  assert.match(leer("src/layouts/Base.astro"), /<html[^>]*data-enfoque-wiki=\{enfoqueWiki \? "1" : undefined\}/);
});

test("u4b 2 · tema-inline.js: restaura el enfoque antes de pintar solo con «1» (lista blanca)", () => {
  assert.equal(correTema({ "wiki:enfoque": "1" }).enfoque, "1");
  for (const raro of ["true", "0", "", '"><script>']) assert.equal(correTema({ "wiki:enfoque": raro }).enfoque, undefined, JSON.stringify(raro));
  assert.equal(correTema({}).enfoque, undefined);
  assert.deepEqual(correTema({ "wiki:barra-izq": "plegada", "wiki:enfoque": "1" }), { barraIzq: "plegada", enfoque: "1" }, "convive con las barras plegadas");
});

// ---------- 3. Script de barras ----------
test("u4b 3 · scripts/barras.ts: arranca con el enfoque guardado, lo guarda al cambiar y sincroniza el botón con aria-pressed", () => {
  const s = leer("src/scripts/barras.ts");
  assert.match(s, /\bleerEnfoque\(/, "el estado inicial sale de leerEnfoque (no enfoque: false fijo)");
  assert.doesNotMatch(s, /enfoque:\s*false,\s*cajon:\s*null/, "el enfoque ya no arranca siempre apagado");
  assert.match(s, /\bguardarEnfoque\(/);
  assert.match(s, /\[data-boton-enfoque\]/);
  assert.match(s, /setAttribute\(\s*["']aria-pressed["']/);
  assert.match(s, /addEventListener\(\s*["']click["']/);
  assert.match(s, /almacenSeguro\(/);
  assert.doesNotMatch(s, /localStorage\.(get|set|remove)Item/, "localStorage solo por almacenSeguro");
  assert.doesNotMatch(s, /innerHTML|insertAdjacentHTML|outerHTML|document\.write|\beval\(/);
});

// ---------- 4. Cabecera de la página ----------
test("u4b 4 · [...slug].astro: herramientas de lectura dentro del artículo, tras el título y el contexto", () => {
  const src = leer(SLUG);
  const cab = tag(src, "data-pagina-cabecera");
  assert.ok(cab, "falta el contenedor data-pagina-cabecera");
  assert.match(cab, /class="pagina-cabecera"/);
  assert.match(cab, /data-pagefind-ignore="all"/);
  const iMain = src.indexOf('<main id="contenido"');
  const iMigas = src.indexOf('<nav slot="wiki-migas"');
  const iPagina = src.indexOf("<div data-pagina ");
  const iLectura = src.indexOf("<WikiLectura ");
  const iCab = src.indexOf("data-pagina-cabecera");
  assert.ok(iMigas >= 0 && iMigas < iMain && iMain < iPagina && iPagina < iLectura && iLectura < iCab);
  const lectura = leer("src/components/WikiLectura.astro");
  assert.ok(lectura.indexOf('<header class="wiki-titular">') < lectura.indexOf('<slot name="herramientas" />'));
  assert.ok(lectura.indexOf('<slot name="herramientas" />') < lectura.indexOf('<div class="wiki-cuerpo">'));
});

test("u4b 4 · [...slug].astro: botón «Enfoque» / «Salir del enfoque» con aria-pressed e ícono de ojo, en la cabecera", () => {
  const src = leer(SLUG);
  const cab = bloqueDiv(src, "data-pagina-cabecera");
  assert.ok(cab, "falta la cabecera completa");
  const boton = cab.match(/<button\b[^>]*data-boton-enfoque[^>]*>[^]*?<\/button>/)?.[0] ?? "";
  assert.ok(boton, "falta <button data-boton-enfoque> dentro de la cabecera");
  assert.match(boton, /type="button"/);
  assert.match(boton, /class="boton-enfoque"/);
  assert.match(boton, /aria-pressed="false"/);
  assert.match(boton, /<svg[^>]*aria-hidden="true"/);
  assert.match(boton, /<span class="enfoque-entrar">Enfoque<\/span>/);
  assert.match(boton, /<span class="enfoque-salir">Salir del enfoque<\/span>/);
  assert.equal((src.match(/data-boton-enfoque/g) ?? []).length, 1, "un solo botón de enfoque");
});

test("u4b 4 · [...slug].astro: el selector de rama va en la cabecera (no en .meta) y los bloques por rama se quedan", () => {
  const src = leer(SLUG);
  const cab = bloqueDiv(src, "data-pagina-cabecera");
  assert.match(cab, /<SelectorRama proyecto=\{p\.id\} opciones=\{ramas\}>[^]*?data-boton-enfoque[^]*?<\/SelectorRama>/);
  assert.equal((src.match(/<SelectorRama\b/g) ?? []).length, 1, "un solo selector por página");
  const meta = src.slice(src.indexOf('<aside class="meta"'));
  assert.doesNotMatch(meta, /<SelectorRama\b/, "ya no está en la columna lateral");
  assert.match(meta, /data-rama-bloque=/, "los bloques por rama siguen bajo «Nodos en el grafo»");
  assert.doesNotMatch(src, /rama-aviso-movil/, "un solo aviso: el del selector, como franja bajo la cabecera");
});

test("u4b · la cabecera sigue el mismo orden para la vista y para Tab, incluso con rama main", () => {
  const selector = leer("src/components/SelectorRama.astro");
  assert.match(selector, /<\/fieldset>\s*\)\}\s*<slot\s*\/>\s*\{opciones\.length > 0[^]*?<p[^>]*data-rama-aviso/);
  const cabecera = reglas(leer("src/styles/pagina.css")).filter((r) => /\.pagina-cabecera[^,{]*\.rama-|\.boton-enfoque\b/.test(r.sel));
  assert.ok(cabecera.length > 0);
  assert.ok(cabecera.every((r) => !/\border\s*:/.test(r.cuerpo)), "no invertir el orden del teclado con CSS");
});

// ---------- 5. Estilos del enfoque ----------
const CSS = () => [leer("src/styles/global.css"), leer("src/styles/pagina.css"), leer("src/styles/riel.css")].join("\n");

test("u4b 5 · CSS: toda regla con [data-enfoque] está acotada a la wiki (.doc-wiki), porque el enfoque se restaura en todas las páginas", () => {
  const conEnfoque = reglas(CSS()).flatMap((r) => r.sel.split(",")).map((s) => s.trim()).filter((s) => s.includes("[data-enfoque]"));
  assert.ok(conEnfoque.length > 0, "faltan reglas [data-enfoque]");
  for (const s of conEnfoque) assert.match(s, /\.doc-wiki/, `sin acotar: ${s}`);
});

test("u4b 5 · CSS: el enfoque oculta el riel del sitio y los laterales (sin rieles de 36 px) y centra la columna", () => {
  const rs = reglas(CSS()).filter((r) => r.sel.includes("[data-enfoque]"));
  const ocultan = rs.filter((r) => /display:\s*none/.test(r.cuerpo)).map((r) => r.sel).join("\n");
  assert.match(ocultan, /\.riel\b/, "oculta el riel del sitio (escritorio y barra inferior)");
  assert.match(ocultan, /\.barra-caja/, "oculta las barras laterales enteras, con su botón de riel");
  assert.ok(!rs.some((r) => /var\(--riel\)/.test(r.cuerpo)), "en enfoque ya no quedan los rieles de 36 px");
  assert.ok(rs.some((r) => /\bbody\b/.test(r.sel) && /padding-left:\s*0/.test(r.cuerpo)), "el cuerpo deja de reservar el ancho del riel");
  assert.ok(rs.some((r) => /main/.test(r.sel) && /margin-inline:\s*auto/.test(r.cuerpo)), "la columna queda centrada");
});

test("u4b 5 · CSS: en enfoque la cabecera, el selector y el aviso siguen visibles; el texto del botón cambia por CSS", () => {
  const rs = reglas(CSS());
  const ocultosEnfoque = rs.filter((r) => r.sel.includes("[data-enfoque]") && /display:\s*none|visibility:\s*hidden/.test(r.cuerpo)).map((r) => r.sel).join("\n");
  for (const c of [".pagina-cabecera", ".rama-selector", ".rama-aviso", ".boton-enfoque"]) assert.ok(!ocultosEnfoque.includes(c), `el enfoque no oculta ${c}`);
  const pag = reglas(leer("src/styles/pagina.css"));
  assert.ok(pag.some((r) => /\.enfoque-salir/.test(r.sel) && !r.sel.includes("[data-enfoque]") && /display:\s*none/.test(r.cuerpo)), "fuera del enfoque se ve «Enfoque»");
  assert.ok(pag.some((r) => /\[data-enfoque\][^,]*\.enfoque-entrar/.test(r.sel) && /display:\s*none/.test(r.cuerpo)), "en enfoque se ve «Salir del enfoque»");
  assert.ok(pag.some((r) => /html:not\(\[data-js\]\)[^,]*\.boton-enfoque/.test(r.sel) && /display:\s*none/.test(r.cuerpo)), "sin JS no se muestra un botón que no hace nada");
});

// ---------- 6. Selector segmentado y franja ----------
test("u4b 6 · pagina.css: selector segmentado de 32 px, radio 999px, activa en --elevada con --texto, y baja de línea en móvil", () => {
  const css = leer("src/styles/pagina.css");
  const rs = reglas(css);
  const sel = rs.filter((r) => /\.pagina-cabecera[^,{]*\.rama-selector/.test(r.sel)).map((r) => r.cuerpo).join("\n");
  assert.ok(sel, "faltan reglas .pagina-cabecera .rama-selector");
  assert.match(sel, /border-radius:\s*999px/);
  assert.match(sel, /(min-)?height:\s*32px/);
  const activa = rs.filter((r) => /\.pagina-cabecera[^,{]*\.rama-selector[^,{]*:has\(input:checked\)/.test(r.sel)).map((r) => r.cuerpo).join("\n");
  assert.match(activa, /background:\s*var\(--elevada\)/);
  assert.match(activa, /color:\s*var\(--texto\)/);
  const movil = css.match(/@media \(max-width:\s*\d+(\.\d+)?px\)\s*\{[^@]*\.pagina-cabecera[^{]*\.rama-selector[^{]*\{[^}]*(flex-basis:\s*100%|flex:\s*[01] [01] 100%|width:\s*100%)/);
  assert.ok(movil, "a 375 px el selector baja a su propia línea");
  // Tokens v3 acotados (no en :root, como en u4a) y sin colores literales.
  assert.match(css, /\.pagina-cabecera[^{]*\{[^}]*--elevada:\s*var\(--/);
  assert.match(css, /\.pagina-cabecera[^{]*\{[^}]*--texto:\s*var\(--text\)/);
  for (const r of rs.filter((x) => /\.pagina-cabecera|\.boton-enfoque\b|\.enfoque-/.test(x.sel))) {
    assert.doesNotMatch(r.cuerpo, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/, `usa tokens: ${r.sel}`);
  }
});

test("u4b 6 · pagina.css: la franja del aviso va bajo la cabecera, con punto en --via, sin caja", () => {
  const rs = reglas(leer("src/styles/pagina.css"));
  const franja = rs.filter((r) => /\.pagina-cabecera[^,{]*\.rama-aviso(?!::)/.test(r.sel)).map((r) => r.cuerpo).join("\n");
  assert.match(franja, /flex-basis:\s*100%|flex:\s*[01] [01] 100%|grid-column:\s*1\s*\/\s*-1/, "ocupa su propia línea bajo el selector y el botón");
  const punto = rs.filter((r) => /\.pagina-cabecera[^,{]*\.rama-aviso[^,{]*::before/.test(r.sel)).map((r) => r.cuerpo).join("\n");
  assert.match(punto, /background:\s*var\(--via\)/);
  assert.match(punto, /border-radius:\s*50%|border-radius:\s*999px/);
  const vacia = rs.filter((r) => /\.pagina-cabecera[^,{]*\.rama-aviso:empty/.test(r.sel)).map((r) => r.cuerpo).join("\n");
  assert.match(vacia, /display:\s*none/, "sin aviso (rama principal) la franja no ocupa sitio ni pinta el punto");
});

test("u4b 6 · a 375 px el texto de la rama ocupa una sola línea y conserva su etiqueta completa", () => {
  const css = leer("src/styles/pagina.css");
  const movil = css.match(/@media \(max-width:\s*479\.98px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
  const reglasMovil = reglas(movil);
  const opcion = reglasMovil.find((r) => r.sel === ".pagina-cabecera .rama-selector label")?.cuerpo ?? "";
  assert.match(opcion, /font-size:\s*0?\.8125rem/);
  const etiqueta = reglasMovil.find((r) => r.sel === ".pagina-cabecera .rama-selector .rama-etiqueta > span")?.cuerpo ?? "";
  assert.match(etiqueta, /white-space:\s*nowrap/);
  assert.match(etiqueta, /overflow:\s*hidden/);
  assert.match(etiqueta, /text-overflow:\s*ellipsis/);
  assert.match(leer("src/components/SelectorRama.astro"), /<span class="rama-etiqueta" title=\{o\.etiqueta\}>\s*<span>\{o\.etiqueta\}<\/span>/);
});

test("u4b 6 · el aviso usa solo el texto de B1 (avisoRama); ninguna plantilla ni estilo inventa «Estás viendo…»", () => {
  for (const f of [SLUG, "src/components/SelectorRama.astro", "src/styles/pagina.css", "src/scripts/rama.ts"]) {
    assert.doesNotMatch(leer(f), /Estás viendo/, f);
  }
  assert.match(leer("src/scripts/rama.ts"), /avisoRama\(/);
});

test("u4b 6 · foco visible en lo nuevo: outline 2px con --foco y offset 2px; reduced-motion sin transición", () => {
  const css = leer("src/styles/pagina.css");
  const rs = reglas(css);
  const foco = rs.filter((r) => /\.boton-enfoque:focus-visible|\.pagina-cabecera[^,{]*\.rama-selector[^,{]*:has\(input:focus-visible\)/.test(r.sel)).map((r) => r.cuerpo).join("\n");
  assert.match(foco, /outline:\s*2px solid var\(--foco\)/);
  assert.match(foco, /outline-offset:\s*2px/);
  assert.ok(rs.filter((r) => /\.boton-enfoque:focus-visible/.test(r.sel)).length, "falta .boton-enfoque:focus-visible");
  assert.ok(rs.filter((r) => /\.rama-selector[^,{]*:has\(input:focus-visible\)/.test(r.sel) && /pagina-cabecera/.test(r.sel)).length, "falta el foco del selector en la cabecera");
  const reduce = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([^]*?)\n\}/g)?.join("\n") ?? "";
  assert.match(reduce, /\.boton-enfoque|\.pagina-cabecera/, "reduced-motion cubre la cabecera nueva");
  for (const selector of [".boton-enfoque", ".pagina-cabecera .rama-selector label"]) {
    const transiciones = rs.filter((r) => r.sel.split(",").some((s) => s.trim() === selector) && /\btransition:/.test(r.cuerpo));
    assert.match(transiciones.at(-1)?.cuerpo ?? "", /transition:\s*none\s*;/, `${selector} desactiva la transición al final de la cascada`);
  }
});

// ---------- 7. Atajos y Ajustes ----------
test("u4b 7 · atajos: f sigue siendo la única tecla del enfoque; la ayuda dice que oculta el riel y se recuerda; sin atajos nuevos", async () => {
  const { ATAJOS, atajo } = await import("../src/lib/atajos.ts");
  assert.equal(ATAJOS.length, 9, "no se añaden atajos");
  const f = ATAJOS.filter((a) => a.teclas.some((t) => t.toLowerCase() === "f"));
  assert.equal(f.length, 1);
  assert.match(f[0].descripcion, /^Modo lectura/);
  assert.match(f[0].descripcion, /enfoque/);
  assert.match(f[0].descripcion, /riel/);
  assert.match(f[0].descripcion, /se recuerda/);
  const k = (key) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, altGraph: false, escribiendo: false, ayudaAbierta: false, dialogoAbierto: false, t: 0, repetida: false });
  assert.equal(atajo(null, k("f")).accion, "enfoque");
});

test("u4b 7 · Ajustes (Base.astro): una línea documenta el modo enfoque con la tecla F; sigue habiendo un solo script en línea", () => {
  const base = leer("src/layouts/Base.astro");
  const ajustes = base.slice(base.indexOf('id="ajustes"'), base.indexOf("</nav>", base.indexOf('id="ajustes"')));
  const linea = ajustes.match(/<p\b[^>]*data-aj-enfoque[^>]*>[^]*?<\/p>/)?.[0] ?? "";
  assert.ok(linea, "falta <p data-aj-enfoque> dentro del panel de Ajustes");
  assert.match(linea, /<kbd>F<\/kbd>/);
  assert.match(linea, /[Ee]nfoque/);
  assert.equal((base.match(/is:inline/g) ?? []).length, 1, "tema-inline sigue siendo el único en línea");
});

// ---------- 8. No-pérdida ----------
test("u4b 8 · funciones.json registra el modo enfoque persistente; selector y u4a siguen registrados", () => {
  const fns = JSON.parse(leer("tools/no-perdida/funciones.json"));
  const enf = fns.find((f) => f.id === "modo-enfoque");
  assert.ok(enf, "falta la entrada modo-enfoque");
  const cod = JSON.stringify(enf.codigo);
  assert.match(cod, /src\/lib\/barras\.ts/);
  assert.match(cod, /CLAVE_ENFOQUE/);
  assert.match(cod, /data-boton-enfoque/);
  assert.ok((enf.dist ?? []).some((d) => /data-boton-enfoque/.test(d.patron)), "patrón en dist del botón");
  for (const id of ["selector-rama", "atajos-corchetes-enfoque", "barras-plegables", "vista-previa-codigo", "enlaces-pagina", "favoritos", "aviso-cambios", "ultima-visita"]) {
    assert.ok(fns.some((f) => f.id === id), `sigue registrada ${id}`);
  }
});

test("u4b 8 · guarda: siguen los ganchos de u4a, última visita, favoritos y aviso de cambios en la página", () => {
  const src = leer(SLUG);
  for (const g of ["data-pagina ", "data-firma=", "aviso-cambio", "data-favorito", "data-descartar", "data-cita={c.key}", "<EnlacesPagina ", 'import "../../styles/pagina.css"', 'import "../../scripts/rama"', 'import "../../scripts/barras"']) {
    assert.ok(src.includes(g), `falta ${g}`);
  }
});
