// Lote U2b · Ajustes del usuario a la portada (15-dic) (spec: .factory/spec.md).
// 1-2. Sin hero ni contadores; solo el título «VantTEC Docs» y la rejilla (h2 accesible oculto).
// 3. Pieza grande con nombre + lema, sin resumen ni «Abrir →».
// 4. Anillo de 72 px dentro de .tb-base, a la derecha del nombre/lema.
// 5. Fijar azul (--brand / --on-brand) siempre visible en la grande.
// 6. Rejilla de 5 columnas × 220 px; Buscar ocupa una casilla.
// 7. Pieza Buscar centrada: lupa, «Buscar» y Ctrl K; a 375 px sin kbd.
// 8. tablero.css solo con tokens.
// 9-12. Riel: un solo logo que abre #proy-menu, sin «ahora», sticky con space-between y centrado; opciones de prueba sobre .riel-logo.
// 13. No-pérdida: textos retirados con motivo y comparar sin faltantes en /.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const raiz = new URL("../", import.meta.url);
const existe = (rel) => existsSync(new URL(rel, raiz));
const leer = (rel) => readFileSync(new URL(rel, raiz), "utf8").replace(/\r\n/g, "\n");
const leerSi = (rel) => (existe(rel) ? leer(rel) : "");
const sinComentariosCss = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const INDEX = () => leer("src/pages/index.astro");
const BASE = () => leer("src/layouts/Base.astro");
const TAB = () => sinComentariosCss(leerSi("src/styles/tablero.css"));
const RIEL_CSS = () => sinComentariosCss(leerSi("src/styles/riel.css"));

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
function sinMedia(css) {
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
}
const reglas = (css) => [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), cuerpo: m[2] }));
const cuerpoDe = (css, re) => reglas(css).filter((r) => r.sel.split(",").some((s) => re.test(s.trim()))).map((r) => r.cuerpo).join(";");
const riel = () => {
  const b = BASE();
  const i = b.indexOf('<nav class="riel"');
  return i < 0 ? "" : b.slice(i, b.indexOf("</nav>", i));
};
// Fragmento de la plantilla de cada pieza de proyecto (de <li ... "tb-pr" hasta el botón Fijar).
const plantillaPieza = () => {
  const s = INDEX();
  const i = s.indexOf('class="tb-enlace"');
  return i < 0 ? "" : s.slice(i, s.indexOf('class="tb-fijar"', i));
};

// ---------- 1-2. sin hero ni contadores; título simple ----------
test("1 · index.astro: sin hero, sin contadores y sin su script", () => {
  const s = INDEX();
  for (const t of ["hero-home", "hero-cta", "class=\"eyebrow\"", "VantTEC · Documentación técnica", "Software, electrónica y mecánica de", "Documentación técnica de los vehículos", "counters", "data-count", "Páginas de wiki", "Afirmaciones verificadas", "IntersectionObserver"]) {
    assert.ok(!s.includes(t), `sigue en la portada: «${t}»`);
  }
  assert.doesNotMatch(s, /Explorar \{/, "sin botón «Explorar …» del hero");
  assert.doesNotMatch(s, /btn-lg/, "sin botones grandes del hero");
  assert.doesNotMatch(s, /const counters\b|const sum\b|const first\b/, "sin variables muertas de los contadores");
});

test("2 · index.astro: h1 «VantTEC Docs» (marca VantTEC), «Vehículos y proyectos» como h2 accesible oculto; avisos y pie se quedan", () => {
  const s = INDEX();
  const h1s = [...s.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
  assert.deepEqual(h1s, ["VantTEC Docs"], "un único h1 con el texto exacto «VantTEC Docs»");
  assert.doesNotMatch(s, /VantTec/, "la marca se escribe «VantTEC»");
  assert.match(s, /<h2 class="sr-only"[^>]*>Vehículos y proyectos<\/h2>/);
  assert.ok(s.indexOf("<h1") < s.indexOf('class="tb tb-proy"'), "el título va antes de la rejilla");
  assert.match(s, /alerts\.map/);
  assert.match(s, /Portal construido el/);
});

// ---------- 3. pieza grande sin descripción ----------
test("3 · pieza grande: solo nombre + lema (sin resumen ni «Abrir →»); estados y restringido se quedan", () => {
  const s = INDEX();
  for (const t of ["tb-resumen", "resumenInicio", "resumenPieza", "tb-abrir", "Abrir →"]) assert.ok(!s.includes(t), `sigue «${t}»`);
  assert.match(s, /p\.tagline/, "el lema sale de p.tagline");
  for (const t of ["Ver qué pasó →", "Acceso restringido", "card-note"]) assert.ok(s.includes(t), `falta «${t}»`);
  assert.match(s, /<EstadoProyecto[^>]*compacto/);
  assert.match(s, /<Tag class="tb-enlace" href=\{pieza\.href/, "toda la pieza sigue siendo el enlace");
});

// ---------- 4. anillo ----------
test("4 · anillo dentro de .tb-base, después del nombre y del lema; 72 px, «n/t» con tspan y sin rótulo visible", () => {
  const p = plantillaPieza();
  assert.ok(p, "no se encontró la plantilla de la pieza");
  const base = p.indexOf('class="tb-base"');
  const nombre = p.indexOf('class="tb-nombre"');
  const anillo = p.indexOf('class="tb-anillo"');
  const lema = p.search(/"tb-lema"|tb-por-documentar/);
  assert.ok(base >= 0 && anillo >= 0, "faltan .tb-base o .tb-anillo");
  assert.ok(anillo > base, "el anillo va dentro de la base, no sobre la foto");
  assert.ok(anillo > nombre && anillo > lema, "el anillo va después del nombre y del lema (a la derecha)");
  const svg = p.slice(anillo, p.indexOf("</svg>", anillo));
  assert.match(svg, /<svg[^>]*width="72"[^>]*height="72"/);
  assert.match(svg, /role="img"/);
  assert.match(svg, /aria-label=\{etiquetaAnillo\(/);
  assert.match(svg, /<tspan[^>]*>\{?`?\/\$?\{?av\.total/, "el total va en un tspan «/t»");
  assert.match(p.slice(anillo - 200, anillo + 200), /title=\{etiquetaAnillo\(/, "el contenedor del anillo lleva title con la etiqueta");
  assert.ok(!INDEX().includes("tb-anillo-rotulo"), "sin rótulo visible «auditadas»");
});

test("4 · etiqueta del anillo: el dato es de auditoría, así que dice «auditadas»", async () => {
  const { etiquetaAnillo } = await import("../src/lib/tablero.ts");
  assert.equal(etiquetaAnillo(0, 25), "0 de 25 páginas auditadas");
});

test("4 · CSS: anillo estático a la derecha de la base de la grande; oculto en las chicas", () => {
  const css = TAB();
  assert.doesNotMatch(cuerpoDe(css, /^\.tb-anillo$/), /position:\s*absolute/, "el anillo ya no flota sobre la foto");
  const base = cuerpoDe(sinMedia(css), /^\.tb-grande \.tb-base$/);
  assert.match(base, /display:\s*flex/);
  assert.match(base, /align-items:\s*center/);
  assert.match(base, /justify-content:\s*space-between/);
  assert.match(cuerpoDe(css, /^\.tb-chica \.tb-anillo$/), /display:\s*none/);
  assert.ok(!css.includes(".tb-anillo-rotulo"), "sin reglas muertas del rótulo");
});

// ---------- 5. Fijar azul ----------
test("5 · Fijar en la grande: siempre visible, azul de marca, cuadrado redondeado de 40 px", () => {
  const css = TAB();
  const g = cuerpoDe(sinMedia(css), /^\.tb-grande \.tb-fijar$/);
  assert.match(g, /opacity:\s*1/);
  assert.match(g, /background(-color)?:\s*var\(--brand\)/);
  assert.match(g, /color:\s*var\(--on-brand\)/);
  assert.match(g, /border-radius:\s*12px/);
  const fijar = cuerpoDe(sinMedia(css), /^\.tb-fijar$/);
  assert.match(fijar, /width:\s*40px/);
  assert.match(fijar, /height:\s*40px/);
  assert.match(INDEX(), /class="tb-fijar"[^>]*data-fijar-proy=\{/, "reutiliza el Fijar de U2");
});

const hex = (h) => {
  let x = h.replace("#", "");
  if (x.length === 3) x = [...x].map((c) => c + c).join("");
  return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16) / 255);
};
const lum = (h) => {
  const [r, g, b] = hex(h).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contraste = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

test("5 · global.css: token --on-brand en :root con contraste ≥ 4.5:1 sobre --brand", () => {
  const g = sinComentariosCss(leer("src/styles/global.css"));
  const raizCss = g.slice(g.indexOf(":root"), g.indexOf("}", g.indexOf(":root")));
  const brand = raizCss.match(/--brand:\s*(#[0-9a-f]{3,6})\b/i)?.[1];
  const sobre = raizCss.match(/--on-brand:\s*(#[0-9a-f]{3,6})\b/i)?.[1];
  assert.ok(brand, "falta --brand en :root");
  assert.ok(sobre, "falta --on-brand (hex) en :root");
  assert.ok(contraste(brand, sobre) >= 4.5, `contraste ${contraste(brand, sobre).toFixed(2)} < 4.5`);
});

// ---------- 6. rejilla ----------
test("6 · rejilla de escritorio: 5 columnas, filas de 220 px, gap 12 px; grande 2×2 y Buscar en una casilla", () => {
  const base = sinMedia(TAB());
  const proy = cuerpoDe(base, /^\.tb-proy$/);
  assert.match(proy, /grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(proy, /grid-auto-rows:\s*220px/);
  assert.match(proy, /gap:\s*12px/);
  const grande = cuerpoDe(base, /^\.tb-grande$/);
  assert.match(grande, /grid-column:\s*span 2/);
  assert.match(grande, /grid-row:\s*span 2/);
  assert.doesNotMatch(cuerpoDe(base, /^\.tb-busca$/), /span 3/, "Buscar ocupa una sola casilla");
  const chicaBase = cuerpoDe(base, /^\.tb-chica \.tb-base$/);
  assert.doesNotMatch(chicaBase, /position:\s*absolute/, "la base de las chicas va debajo de la foto, no encima");
  assert.match(chicaBase, /background(-color)?:\s*var\(--surface\)/);
});

// ---------- 7. Buscar ----------
test("7 · pieza Buscar: un botón con aria-label, lupa, «Buscar» y Ctrl K; sin campo falso", () => {
  const s = INDEX();
  const i = s.indexOf('class="tb-p tb-busca"');
  assert.ok(i >= 0, "falta li.tb-busca");
  const pieza = s.slice(i, s.indexOf("</li>", i));
  assert.equal((pieza.match(/<button\b/g) ?? []).length, 1, "un solo botón que ocupa la pieza");
  assert.match(pieza, /<button\b[^>]*data-search-open[^>]*aria-label="Buscar en la documentación"|<button\b[^>]*aria-label="Buscar en la documentación"[^>]*data-search-open/);
  assert.match(pieza, /<svg[\s\S]*?<circle[\s\S]*?<\/svg>/, "icono de lupa");
  assert.match(pieza, /<span class="tb-busca-texto">Buscar<\/span>/);
  assert.match(pieza, /<kbd>Ctrl K<\/kbd>/);
  assert.ok(pieza.indexOf("tb-busca-texto") < pieza.indexOf("<kbd>"), "Ctrl K va debajo de «Buscar»");
  assert.ok(!s.includes("tb-busca-campo"), "sin el campo de búsqueda falso");
});

test("7 · CSS Buscar: centrada en columna en escritorio; a ≤760 px arriba a lo ancho, 48 px y sin kbd", () => {
  const css = TAB();
  const btn = cuerpoDe(sinMedia(css), /^\.tb-busca button$/);
  assert.match(btn, /flex-direction:\s*column/);
  assert.match(btn, /align-items:\s*center/);
  assert.match(btn, /justify-content:\s*center/);
  assert.match(btn, /text-align:\s*center/);
  assert.match(btn, /height:\s*100%/);
  assert.ok(!css.includes(".tb-busca-campo"), "sin reglas muertas del campo");
  const movil = bloqueMedia(css, "(max-width: 760px)");
  const busca = cuerpoDe(movil, /^\.tb-busca$/);
  assert.match(busca, /order:\s*-1/);
  assert.match(busca, /grid-column:\s*1\s*\/\s*-1/);
  assert.match(busca, /min-height:\s*48px/);
  assert.match(cuerpoDe(movil, /^\.tb-busca button$/), /flex-direction:\s*row/);
  assert.match(cuerpoDe(movil, /^\.tb-busca kbd$/), /display:\s*none/, "a 375 px el kbd no cabe holgado: se oculta");
});

// ---------- 8. solo tokens ----------
test("8 · tablero.css solo con tokens: sin hex, rgb/rgba/hsl ni white/black", () => {
  const css = TAB();
  assert.ok(css, "falta tablero.css");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i);
  assert.doesNotMatch(css, /\b(rgba?|hsla?)\(/i, "usa var(--…) o color-mix() de tokens");
  assert.doesNotMatch(css, /:\s*(white|black)\b/i);
});

// ---------- 9-10. riel con un solo logo (enlace en portada, selector dentro de proyecto) ----------
test("9 · riel: logo como enlace simple en portada y botón de selector (#proy-menu) dentro de proyecto, sin .riel-proy", () => {
  const r = riel();
  assert.ok(r, "falta <nav class=\"riel\">");
  assert.ok(!r.includes("logo-mark.png"), "sin el logo repetido en un selector");
  assert.ok(!r.includes("riel-proy"), "el selector aparte desaparece");
  const logoBtn = r.match(/<button\b[^>]*class="riel-logo"[^>]*>/)?.[0];
  assert.ok(logoBtn, "en proyecto el logo es un <button class=\"riel-logo\">");
  assert.match(logoBtn, /type="button"/);
  assert.match(logoBtn, /popovertarget="proy-menu"/);
  assert.match(logoBtn, /aria-label="Cambiar de proyecto"/);
  const logoLink = r.match(/<a\b[^>]*class="riel-logo"[^>]*>/)?.[0];
  assert.ok(logoLink, "en portada el logo es un <a class=\"riel-logo\">");
  assert.match(logoLink, /href="\/"/);
  assert.match(logoLink, /aria-label="VantTEC Docs, inicio"/);
  assert.ok(r.indexOf('class="riel-logo"') < r.indexOf('class="riel-nav"'), "el logo va arriba");
  const b = BASE();
  assert.match(b, /\{project && \(\s*<div id="proy-menu"/);
  assert.match(b, /Todos los proyectos/);
  assert.match(b, /\{project && \(\s*<button class="cabecera-btn cabecera-btn-proy"/);
});

test("10 · Base.astro: ningún aria-label con «ahora»; el de la cabecera móvil empieza por el texto visible", () => {
  const b = BASE();
  assert.doesNotMatch(b, /aria-label=[^>]*ahora/i);
  assert.match(b, /class="cabecera-btn cabecera-btn-proy"[^>]*aria-label=\{`\$\{nombreSelector\}: cambiar de proyecto`\}/);
});

// ---------- 11. riel centrado y pegado ----------
test("11 · riel.css escritorio: interior sticky a 100dvh con space-between y todo centrado; logo como botón limpio", () => {
  const css = RIEL_CSS();
  const esc = bloqueMedia(css, "(min-width: 761px)");
  const rielEsc = cuerpoDe(esc, /^\.riel$/);
  assert.match(rielEsc, /min-height:\s*100%/);
  assert.doesNotMatch(rielEsc, /100d?vh/);
  const interior = cuerpoDe(esc, /^\.riel-interior$/);
  assert.match(interior, /position:\s*sticky/);
  assert.match(interior, /top:\s*0/);
  assert.match(interior, /height:\s*100dvh/);
  assert.match(interior, /flex-direction:\s*column/);
  assert.match(interior, /align-items:\s*center/);
  assert.match(interior, /justify-content:\s*space-between/);
  const base = sinMedia(css);
  for (const sel of [/^\.riel-nav$/, /^\.riel-pie$/]) assert.match(cuerpoDe(base, sel), /align-items:\s*center/, `${sel} centrado`);
  for (const sel of [/^\.riel-nav a$/, /^\.riel-pie button$/]) {
    const c = cuerpoDe(base, sel);
    assert.match(c, /align-items:\s*center/, `${sel}: icono centrado`);
    assert.match(c, /text-align:\s*center/, `${sel}: rótulo centrado`);
  }
  const logo = cuerpoDe(base, /^\.riel-logo$/);
  assert.match(logo, /border:\s*0/);
  assert.match(logo, /background(-color)?:\s*(transparent|none)/);
  assert.match(logo, /cursor:\s*pointer/);
  assert.ok(!css.includes(".riel-proy"), "sin reglas muertas de .riel-proy");
});

// ---------- 12. opciones de prueba ----------
test("12 · ui-prueba.css: avatar e isla actúan sobre .riel-logo; ningún CSS menciona .riel-proy", () => {
  const css = sinComentariosCss(leer("src/styles/ui-prueba.css"));
  const avatar = cuerpoDe(css, /\[data-ui-barra="avatar"\][^,]*\.riel-logo$/);
  assert.match(avatar, /width:\s*60px/);
  assert.match(avatar, /border-radius:\s*50%/);
  assert.match(css, /\[data-ui-barra="isla"\][^{]*\.riel-logo[^{]*\{[^}]*display:\s*none/);
  for (const f of readdirSync(new URL("src/styles/", raiz)).filter((x) => x.endsWith(".css"))) {
    assert.ok(!leer(`src/styles/${f}`).includes(".riel-proy"), `${f} aún menciona .riel-proy`);
  }
});

// ---------- 13. no-pérdida ----------
const MOTIVO = "retirado por decisión del usuario 15-dic (U2b)";
const PREVIOS = [
  "^Portal construido el ",
  "^Último intento: ",
  "^hace (un momento|\\d+ (segundos?|minutos?|horas?|días?|semanas?|mes(es)?|años?))$",
];
test("13 · ignorar.json: textos retirados anclados y con motivo; nada de lo que sigue en la portada se ignora", () => {
  const ig = JSON.parse(leer("tools/no-perdida/ignorar.json"));
  for (const p of PREVIOS) assert.ok(ig.textos.includes(p), `se perdió el patrón previo ${p}`);
  assert.deepEqual(ig.enlaces, []);
  const nuevos = ig.textos.filter((p) => !PREVIOS.includes(p));
  assert.ok(nuevos.length > 0, "faltan los patrones de U2b");
  assert.ok(ig.motivos && typeof ig.motivos === "object", "falta el objeto «motivos»");
  for (const p of nuevos) {
    assert.match(p, /^\^.*\$$/, `${p}: debe ir anclado ^…$`);
    assert.equal(ig.motivos[p], MOTIVO, `${p}: motivo`);
  }
  const res = nuevos.map((p) => new RegExp(p));
  const retirados = ["Explorar UUV", "Páginas de wiki", "Afirmaciones verificadas", "Proyectos"];
  for (const t of retirados) assert.ok(res.some((re) => re.test(t)), `sin patrón para «${t}»`);
  for (const t of ["Vehículos y proyectos", "Buscar en la documentación", "Vehículo submarino autónomo", "UUV", "Buscar", "Ctrl K", "Ver qué pasó →", "Acceso restringido", "VantTEC", "Docs"]) {
    assert.ok(!res.some((re) => re.test(t)), `no se puede ignorar «${t}»: sigue en la portada`);
  }
});

test("13 · dist/index.html: sin hero ni contadores y conserva el tablero", async (t) => {
  if (!existe("dist/index.html")) {
    t.skip("sin carpeta dist/ (correr npm run build)");
    return;
  }
  const html = readFileSync(new URL("dist/index.html", raiz), "utf8");
  assert.doesNotMatch(html, /hero-home|data-count=/, "dist/ es de antes de U2b: reconstruir");
  assert.match(html, /<h1[^>]*>\s*VantTEC Docs\s*<\/h1>/);
  assert.match(html, /class="tb tb-proy"/);
});

// ---------- 14. Ajustes U2b (selector solo en proyecto, sin logo repetido, sin desborde 300-375 px) ----------
test("14 · ajustes 1-2 (dist): portada sin selector ni segundo logo; proyecto con selector sin logo", async (t) => {
  if (!existe("dist/index.html") || !existe("dist/uuv/software/index.html")) {
    t.skip("sin carpeta dist/ (correr npm run build)");
    return;
  }
  const { JSDOM } = await import("jsdom");
  const home = new JSDOM(leer("dist/index.html")).window.document;
  assert.ok(home.body.classList.contains("es-portada"), "body lleva .es-portada en /");
  const logoHome = home.querySelector(".riel-logo");
  assert.equal(logoHome?.tagName, "A", "en / el logo del riel es un enlace simple");
  assert.equal(logoHome?.getAttribute("href"), "/");
  assert.equal(logoHome?.getAttribute("aria-label"), "VantTEC Docs, inicio");
  assert.equal(home.querySelectorAll(".riel .brand-mark").length, 1, "un solo logo en el riel");
  assert.equal(home.querySelector("#proy-menu"), null, "sin #proy-menu en /");
  assert.equal(home.querySelector(".cabecera-btn-proy"), null, "sin botón Todos en /");

  const proj = new JSDOM(leer("dist/uuv/software/index.html")).window.document;
  assert.equal(proj.body.classList.contains("es-portada"), false);
  const logoProj = proj.querySelector(".riel-logo");
  assert.equal(logoProj?.tagName, "BUTTON", "dentro de proyecto el logo del riel es botón del selector");
  assert.equal(logoProj?.getAttribute("popovertarget"), "proy-menu");
  assert.equal(logoProj?.getAttribute("aria-label"), "Cambiar de proyecto");
  assert.ok(proj.querySelector("#proy-menu"), "dentro de proyecto existe #proy-menu");
  const selMovil = proj.querySelector(".cabecera-btn-proy");
  assert.ok(selMovil, "dentro de proyecto existe .cabecera-btn-proy");
  assert.equal(selMovil.querySelector("img, .proy-miniatura, .brand-mark"), null, "el selector móvil no lleva logo");
  assert.ok(selMovil.querySelector(".cabecera-btn-nombre")?.textContent?.trim().length, "lleva el nombre del proyecto");
  assert.ok(selMovil.querySelector("svg"), "lleva el chevron");
});

test("14 · ajustes 2-3 (CSS): sin barra superior ni marca duplicada en escritorio; móvil sin desborde (300-375 px) y riel centrado", () => {
  const css = RIEL_CSS();
  const esc = bloqueMedia(css, "(min-width: 761px)");
  assert.match(cuerpoDe(esc, /^html:not\(\[data-ui-barra="isla"\]\) \.topbar \.brand-mark$/), /display:\s*none/, "en escritorio la topbar no repite el logo del riel");
  assert.match(cuerpoDe(esc, /^body\.es-portada \.topbar \.brand$/), /display:\s*none/, "en / escritorio se oculta la marca de la barra superior");
  assert.match(cuerpoDe(esc, /^body\.es-portada \.topbar$/), /border:\s*0/, "en / escritorio se oculta el marco de la barra superior");
  assert.match(cuerpoDe(esc, /^body\.es-portada \.topbar$/), /padding:\s*0/);

  const movil = bloqueMedia(css, "(max-width: 760px)");
  assert.match(cuerpoDe(movil, /^\.riel$/), /width:\s*100%/);
  assert.match(cuerpoDe(movil, /^\.riel$/), /inset:\s*auto 0 0 0/);
  const nav = cuerpoDe(movil, /^\.riel-nav$/);
  assert.match(nav, /grid-auto-flow:\s*column/);
  assert.match(nav, /grid-auto-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(nav, /min-width:\s*0/);
  assert.match(cuerpoDe(movil, /^\.riel-nav li$/), /min-width:\s*0/);
  assert.match(cuerpoDe(movil, /^\.riel-nav a$/), /width:\s*100%/);
  assert.match(cuerpoDe(movil, /^\.topbar \.crumb$/), /display:\s*none/, "el rastro no duplica ni desborda en móvil");
  const sel = cuerpoDe(sinMedia(css), /^\.cabecera-btn-proy$/);
  assert.match(sel, /flex:\s*0 1 auto/);
  assert.match(sel, /min-width:\s*0/);

  const estrecho = bloqueMedia(css, "(max-width: 360px)");
  assert.ok(estrecho, "falta @media (max-width: 360px) para 300-360 px");
  assert.match(cuerpoDe(estrecho, /^\.topbar \.brand-light$/), /display:\s*none/, "en <=360 px cabe marca + selector + ajustes sin desborde");
  assert.match(cuerpoDe(estrecho, /^\.topbar$/), /padding:\s*6px 8px/);

  const prueba = sinComentariosCss(leer("src/styles/ui-prueba.css"));
  const pruebaMovil = bloqueMedia(prueba, "(max-width: 760px)");
  assert.match(cuerpoDe(pruebaMovil, /^html\[data-ui-barra="avatar"\] \.topbar \.brand-mark$/), /display:\s*none/, "en avatar móvil no se repite el logo");
});
