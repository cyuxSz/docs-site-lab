// Lote O4a · Guía para instalar el portal como app (PWA) y sección «App (PWA offline)» del README.
// - src/pages/guia/instalar-app.astro: prosa fija con la estructura y las clases de /guia/agregar-proyecto/; una
//   sección <h2> por sistema (Windows, macOS, Linux, Android, iOS), qué funciona sin conexión hoy y cómo desinstalar.
// - /acerca/ la enlaza con un enlace de texto; Base.astro no se toca.
// - README: sección de 10 a 15 líneas con una sola cifra («unos 30 a 80 MB, según la página») y la fila en «Rutas».
// - Ningún texto nuevo nombra la app anterior ni su tecnología (mismo contrato que tests/quitar-app-rust.test.mjs).
// Comprobaciones estáticas sobre las fuentes: Astro genera /guia/instalar-app/ a partir del archivo de src/pages/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const existe = (rel) => existsSync(new URL(`../${rel}`, import.meta.url));
// Con core.autocrlf el árbol de trabajo puede traer CRLF: se normaliza para que los patrones valgan en los dos casos.
const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const GUIA = "src/pages/guia/instalar-app.astro";
const HREF = "/guia/instalar-app/";
const ACERCA = "src/pages/acerca.astro";
const CIFRA = "unos 30 a 80 MB, según la página";

const decodificar = (s) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
const sinEtiquetas = (s) => decodificar(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

function guia() {
  assert.ok(existe(GUIA), `falta ${GUIA}`);
  return leer(GUIA);
}
const cuerpo = () => guia().replace(/^---[\s\S]*?\n---\s*\n/, "");
const texto = () => sinEtiquetas(cuerpo());
const h2s = () => [...cuerpo().matchAll(/<h2\b([^>]*)>([\s\S]*?)<\/h2>/g)].map((m) => ({ attrs: m[1], titulo: sinEtiquetas(m[2]) }));
// Texto de la sección cuyo <h2> cumple el patrón (hasta el siguiente <h2>).
function seccion(re) {
  const partes = cuerpo().split(/(?=<h2\b)/).filter((p) => p.startsWith("<h2"));
  const s = partes.find((p) => re.test(sinEtiquetas(p.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/)?.[1] ?? "")));
  assert.ok(s, `falta una sección <h2> que cumpla ${re}`);
  return sinEtiquetas(s);
}
const frases = (t) => t.split(/(?<=[.:;?!])\s+/).filter((f) => f.trim());

const SISTEMAS = [
  ["windows", /\bWindows\b/],
  ["macos", /\bmacOS\b/],
  ["linux", /\bLinux\b/],
  ["android", /\bAndroid\b/],
  ["ios", /\biOS\b|\biPhone\b/],
];

// Rastro de la app anterior. Su framework y su nombre se arman por partes para que este archivo no lo contenga
// (tests/quitar-app-rust.test.mjs revisa todo el árbol versionado y solo se exime a sí mismo).
const RASTRO = [
  ["framework", new RegExp(["ta", "uri"].join(""), "i")],
  ["lenguaje", /\brust\b/i],
  [["app de", "escritorio"].join(" "), new RegExp(["app de", "escritorio"].join(" "), "i")],
  ["app anterior", /\b(app|aplicación)\s+(anterior|de antes|vieja)\b|\b(antigua|anterior|vieja)\s+(app|aplicación)\b/i],
  [["Cargo", "toml"].join("."), /cargo\.toml/i],
];
const rastro = (t) => RASTRO.filter(([, re]) => re.test(t.replace(/@[\w.-]+\/[\w.-]+/g, ""))).map(([n]) => n);

const VENTA = /\b(potente|robust[oa]|sin fricción|fácilmente|simplemente|de forma sencilla|increíble|revolucion\w*|optimiza|maximiza|impulsa|experiencia fluida|a continuación|en un (solo )?clic|sin complicaciones|al instante|sin esfuerzo|de manera eficiente)\b/i;
const FECHAS = /\b(20\d\d|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|pronto|en breve|próxima semana|próximo mes|este mes|este año)\b/i;

// ---------- 1. Estructura ----------

test("o4a c1 · la página existe en src/pages/guia/, usa Base.astro, main#contenido y un solo <h1> sobre instalar", () => {
  const s = guia();
  assert.match(s, /import Base from "\.\.\/\.\.\/layouts\/Base\.astro"/);
  assert.match(s, /<Base\b[^>]*\btitle="[^"]*Instalar[^"]*"/, "título del documento");
  assert.match(s, /<Base\b[^>]*\bdescription="[^"]+"/, "descripción propia");
  assert.doesNotMatch(s, /<Base\b[^>]*\bproject=/, "no es una página de proyecto");
  assert.match(s, /<main\b[^>]*id="contenido"[^>]*tabindex="-1"|<main\b[^>]*tabindex="-1"[^>]*id="contenido"/);
  const h1 = [...s.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => sinEtiquetas(m[1]));
  assert.equal(h1.length, 1, "un solo <h1>");
  assert.match(h1[0], /^Instalar/);
});

test("o4a c1 · mismos estilos que la otra guía: .prose, sin <style>, sin style= y solo clases que ya existen en global.css", () => {
  const s = guia();
  assert.match(s, /class="[^"]*\bprose\b[^"]*"/);
  assert.doesNotMatch(s, /<style\b/, "sin CSS propio");
  assert.doesNotMatch(s, /\sstyle=/, "sin estilos en línea");
  const clases = new Set([...s.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/).filter(Boolean)));
  const conocidas = new Set(["container", "narrow", "prose", "lead", "hint"]);
  assert.deepEqual([...clases].filter((c) => !conocidas.has(c)), [], "solo las clases de la guía existente");
  const css = leer("src/styles/global.css");
  for (const c of clases) assert.ok(css.includes(`.${c}`), `.${c} existe en global.css`);
});

test("o4a c1 · página de lectura: sin script, fetch, formularios, controles, imágenes ni atributos calculados", () => {
  const c = cuerpo();
  assert.doesNotMatch(c, /<script\b|is:inline|client:/);
  assert.doesNotMatch(c, /\bfetch\(|\/auth\/me|\/api\//);
  assert.doesNotMatch(c, /<(form|input|select|textarea|button|dialog|svg|img|picture|figure|table)\b/);
  assert.doesNotMatch(c, /class="[^"]*\b(card|btn|badge|chip|eyebrow)\b/);
  assert.doesNotMatch(c, /=\{/);
  assert.doesNotMatch(guia(), /readFileSync|projects\.json"|\.content/);
});

// ---------- 2. Una sección por sistema ----------

test("o4a c2 · hay una sección <h2> por sistema (Windows, macOS, Linux, Android, iOS), cada una con su id y sin mezclar sistemas", () => {
  const h = h2s();
  for (const [id, re] of SISTEMAS) {
    const propias = h.filter(({ titulo }) => re.test(titulo) && SISTEMAS.filter(([, r]) => r.test(titulo)).length === 1);
    assert.equal(propias.length, 1, `una sola sección con título propio para ${id}: ${JSON.stringify(h.map((x) => x.titulo))}`);
    assert.match(propias[0].attrs, new RegExp(`\\bid="${id}"`), `el <h2> de ${id} lleva id="${id}" para enlazarlo`);
    assert.ok(propias[0].titulo.length <= 40, `título corto: «${propias[0].titulo}»`);
  }
  const orden = SISTEMAS.map(([id]) => h.findIndex((x) => new RegExp(`\\bid="${id}"`).test(x.attrs)));
  assert.deepEqual([...orden].sort((a, b) => a - b), orden, "orden: Windows, macOS, Linux, Android, iOS");
});

test("o4a c2 · cada sistema da pasos concretos en una lista numerada (<ol>) de cinco pasos como mucho", () => {
  const partes = cuerpo().split(/(?=<h2\b)/).filter((p) => p.startsWith("<h2"));
  for (const [id] of SISTEMAS) {
    const p = partes.find((x) => new RegExp(`^<h2\\b[^>]*\\bid="${id}"`).test(x));
    assert.ok(p, `falta la sección ${id}`);
    const ols = [...p.matchAll(/<ol\b[^>]*>([\s\S]*?)<\/ol>/g)];
    assert.ok(ols.length >= 1, `${id}: los pasos van en <ol>`);
    for (const [, ol] of ols) {
      const pasos = (ol.match(/<li\b/g) ?? []).length;
      assert.ok(pasos >= 2 && pasos <= 5, `${id}: entre 2 y 5 pasos por lista (hay ${pasos})`);
    }
  }
});

test("o4a c3 · escritorio: Edge y Chrome en Windows, macOS y Linux", () => {
  for (const re of [/\bWindows\b/, /\bmacOS\b/, /\bLinux\b/]) {
    const s = seccion(re);
    assert.match(s, /\bEdge\b|\bChrome\b|\bChromium\b/, `${re}: navegador con el que se instala`);
  }
  assert.match(seccion(/\bWindows\b/), /\bEdge\b/, "en Windows nombra Edge");
  assert.match(seccion(/\bWindows\b/), /\bChrome\b/, "en Windows nombra Chrome");
});

test("o4a c3 · Firefox de escritorio: dice que no instala la app y da una alternativa", () => {
  const conFirefox = frases(texto()).filter((f) => /\bFirefox\b/.test(f));
  assert.ok(conFirefox.length >= 1, "la página nombra Firefox");
  assert.ok(conFirefox.some((f) => /\bno\b[^.]*\binstal/i.test(f)), `dice que Firefox no instala: ${conFirefox.join(" | ")}`);
  const t = texto();
  const i = t.search(/\bFirefox\b/);
  assert.match(t.slice(i, i + 400), /\bEdge\b|\bChrome\b|marcador|pestaña/i, "da una alternativa cerca: otro navegador o un marcador");
});

// O4b: la etiqueta exacta («Agregar a inicio») cambia entre versiones de iOS; la guía describe el botón Compartir y la
// opción para agregar a la pantalla de inicio sin citar la etiqueta.
test("o4a c3 · Android con Chrome e iOS con Safari, botón Compartir y opción para agregar a la pantalla de inicio", () => {
  assert.match(seccion(/\bAndroid\b/), /\bChrome\b/);
  const ios = seccion(/\biOS\b|\biPhone\b/);
  assert.match(ios, /\bSafari\b/);
  assert.match(ios, /agregar[^.]*pantalla de inicio/i);
  assert.match(ios, /Compartir/, "el botón Compartir lleva a la opción de agregar a la pantalla de inicio");
});

// ---------- 3. Sin conexión y desinstalar ----------

// g2-kit-guia (hallazgo 11): la descarga completa ya existe en /leer-sin-conexion/; la guía la enlaza y no promete versiones.
test("o4a c4 · sección «sin conexión»: funciona lo que ya visitaste y la descarga completa se enlaza en /leer-sin-conexion/, sin fechas", () => {
  const s = seccion(/sin conexi[oó]n/i);
  assert.match(s, /visitaste|abriste|ya viste/i, "lo que ya abriste con red");
  assert.match(s, /descarg/i, "nombra la descarga completa");
  // `seccion` ya devuelve texto sin etiquetas: el href se busca en el HTML de la sección.
  const html = cuerpo().split(/(?=<h2\b)/).find((p) => p.startsWith("<h2") && /sin conexi[oó]n/i.test(sinEtiquetas(p.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/)?.[1] ?? ""))) ?? "";
  assert.match(html, /href="\/leer-sin-conexion\/"/, "enlaza la página de la descarga");
  assert.doesNotMatch(s, /otra versión|una versión (posterior|futura|nueva)|más adelante/i, "ya no la promete para otra versión");
  assert.doesNotMatch(texto(), FECHAS, "sin fechas ni plazos prometidos");
  // Ninguna cifra de tamaño en la página: la única permitida vive en el README.
  assert.doesNotMatch(texto().replace(CIFRA, ""), /\d[\d.,]*\s*(KB|MB|GB|KiB|MiB|GiB)\b/i);
});

test("o4a c5 · sección para desinstalar: escritorio y móvil", () => {
  const s = seccion(/desinstal|quitar la app/i);
  assert.match(s, /\bEdge\b|\bChrome\b/, "escritorio");
  assert.match(s, /\bAndroid\b/);
  assert.match(s, /\biOS\b|\biPhone\b/);
});

// ---------- 4. Tono ----------

test("o4a c6 · español llano: sin frases de venta, sin rayas largas, sin emojis, frases cortas y la guía se lee rápido", () => {
  const c = cuerpo();
  assert.doesNotMatch(c, /[—–]/, "sin rayas largas");
  const visibles = sinEtiquetas(c.replace(/<(pre|code)\b[\s\S]*?<\/\1>/g, " x "));
  assert.doesNotMatch(visibles, /\p{Extended_Pictographic}/u, "sin emojis");
  assert.doesNotMatch(visibles, VENTA, "sin frases de venta");
  assert.doesNotMatch(visibles, /(?:\b[A-ZÁÉÍÓÚÑ]{3,}\b[ ,]+){2,}\b[A-ZÁÉÍÓÚÑ]{3,}\b/, "sin mayúsculas sostenidas");
  assert.doesNotMatch(visibles, /!/, "sin exclamaciones");
  const largas = frases(visibles).filter((f) => f.split(/\s+/).length > 30);
  assert.deepEqual(largas, [], "ninguna frase pasa de 30 palabras");
  assert.ok(visibles.split(/\s+/).length <= 800, `800 palabras como mucho (hay ${visibles.split(/\s+/).length})`);
  assert.match(visibles, /\b(abre|pulsa|toca|elige)\b/i, "segunda persona, en imperativo");
});

test("o4a c6 · los enlaces internos apuntan a páginas que existen; los externos llevan rel=noopener", () => {
  const hrefs = [...cuerpo().matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((m) => m[1]);
  const internas = new Map([["/", "src/pages/index.astro"], ["/acerca/", ACERCA], ["/guia/agregar-proyecto/", "src/pages/guia/agregar-proyecto.astro"], ["/leer-sin-conexion/", "src/pages/leer-sin-conexion.astro"]]);
  for (const h of hrefs) {
    if (h.startsWith("#")) continue;
    if (h.startsWith("https://")) continue;
    assert.ok(internas.has(h), `enlace no esperado: ${h}`);
    assert.ok(existe(internas.get(h)), h);
  }
  for (const m of cuerpo().matchAll(/<a\b[^>]*\bhref="https:\/\/[^"]*"[^>]*>/g)) assert.match(m[0], /rel="[^"]*noopener[^"]*"/);
  assert.doesNotMatch(cuerpo(), /href="(http:|javascript:)/i);
});

// ---------- 5. Enlace desde /acerca/ ----------

test("o4a c7 · /acerca/ enlaza la guía con un solo enlace de texto, sin bloques nuevos; Base.astro y /sin-conexion/ no la enlazan", () => {
  const s = leer(ACERCA);
  const enlaces = [...s.matchAll(new RegExp(`<a\\b[^>]*href="${HREF}"[^>]*>([\\s\\S]*?)<\\/a>`, "g"))];
  assert.equal(enlaces.length, 1, "un enlace a la guía de instalar");
  assert.doesNotMatch(enlaces[0][0], /class="[^"]*\bbtn\b/, "enlace de texto, no botón");
  assert.match(sinEtiquetas(enlaces[0][1]), /instalar/i);
  assert.equal((s.match(/<section\b/g) ?? []).length, 1, "sin secciones nuevas");
  assert.equal((s.match(/<h2\b/g) ?? []).length, 1, "sin títulos nuevos");
  assert.equal((s.match(/<h3\b/g) ?? []).length, 2);
  assert.equal((s.match(/<ol\b/g) ?? []).length, 2);
  assert.equal(s.split('href="/guia/agregar-proyecto/"').length - 1, 1, "se conserva el enlace a la otra guía");
  assert.ok(!leer("src/layouts/Base.astro").includes(HREF), "Base.astro no se toca en este lote");
  assert.ok(!leer("src/pages/sin-conexion.astro").includes(HREF), "la página «Sin conexión» se queda como está");
  assert.ok(existe(GUIA), `/acerca/ enlaza ${HREF} y falta ${GUIA}`);
});

// ---------- 6. README ----------

const README = () => leer("README.md");
function seccionReadme(titulo) {
  const r = README();
  const i = r.search(new RegExp(`^## ${titulo.replace(/[()]/g, "\\$&")}\\s*$`, "m"));
  assert.ok(i >= 0, `falta la sección «## ${titulo}» en el README`);
  const fin = r.indexOf("\n## ", i + 1);
  return r.slice(i, fin < 0 ? undefined : fin);
}

test("o4a c8 · README: sección «## App (PWA offline)» de 10 a 15 líneas que enlaza la guía", () => {
  const s = seccionReadme("App (PWA offline)");
  const lineas = s.split("\n").slice(1).filter((l) => l.trim());
  assert.ok(lineas.length >= 10 && lineas.length <= 15, `entre 10 y 15 líneas con texto (hay ${lineas.length})`);
  assert.match(s, /`\/guia\/instalar-app\/`/, "nombra la guía del portal");
  assert.match(s, /sin conexión/i);
  assert.doesNotMatch(s, /[—–]/, "sin rayas largas");
  assert.doesNotMatch(s, VENTA);
  assert.doesNotMatch(s, FECHAS, "sin fechas ni plazos");
});

test("o4a c8 · README: la única cifra de la sección es «unos 30 a 80 MB, según la página»", () => {
  const s = seccionReadme("App (PWA offline)");
  assert.equal(s.split(CIFRA).length - 1, 1, `la sección dice «${CIFRA}» una vez`);
  const resto = s.replace(CIFRA, "");
  assert.doesNotMatch(resto, /\d[\d.,]*\s*(KB|MB|GB|KiB|MiB|GiB)\b/i, "ninguna otra cifra de tamaño");
  const fueraDeCodigo = resto.split("\n").slice(1).join("\n").replace(/`[^`]*`/g, "");
  assert.doesNotMatch(fueraDeCodigo, /\d/, "ninguna otra cifra fuera de las rutas y nombres en `código`");
});

test("o4a c8 · README: la tabla de «Rutas» tiene la fila de /guia/instalar-app/ y la página existe", () => {
  const filas = seccionReadme("Rutas").split("\n").filter((l) => l.startsWith("| `"));
  assert.ok(filas.some((l) => l.startsWith(`| \`${HREF}\` |`)), `falta la fila de ${HREF}`);
  assert.ok(filas.some((l) => l.startsWith("| `/guia/agregar-proyecto/` |")), "se conserva la fila de la otra guía");
  assert.ok(existe(GUIA));
});

// ---------- 7. Sin rastro de la app anterior ----------

test("o4a c9 · la guía, /acerca/ y el README no nombran la app anterior ni su tecnología", () => {
  const hallazgos = [];
  for (const rel of [GUIA, ACERCA, "README.md"]) {
    if (!existe(rel)) {
      hallazgos.push(`${rel}: no existe`);
      continue;
    }
    const r = rastro(leer(rel));
    if (r.length) hallazgos.push(`${rel}: ${r.join(", ")}`);
  }
  assert.deepEqual(hallazgos, []);
});

test("o4a c9 · el detector de rastro distingue (control)", () => {
  assert.deepEqual(rastro("Antes había una app hecha en Rust."), ["lenguaje"]);
  assert.deepEqual(rastro("la antigua app"), ["app anterior"]);
  assert.deepEqual(rastro("Resaltado con @lezer/rust y la app instalada."), []);
  assert.deepEqual(rastro("Instala la app desde el navegador."), []);
});
