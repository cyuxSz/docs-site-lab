// Lote U4a · Vista previa de código en la wiki (spec: .factory/spec.md).
// 1. Build: cada cita guarda las líneas citadas ±3 de contexto (tools/citas.mjs → tools/fetch.mjs → plantilla).
// 2. Lógica pura (src/lib/vista-codigo.ts): clave del enlace, filas con la citada marcada, etiqueta «L42», posición
//    que nunca tapa el enlace, modo panel/hoja y mensaje sin copia.
// 3. Navegador (src/scripts/prose.ts): panel en hover/foco, Esc cierra, hoja inferior al tocar en 375 px, sin red.
// 4. Estilo (src/styles/pagina.css): tokens, borde de 4 px, radio 10/14, 560 px, 150 ms y reduced-motion.
// 8. No-pérdida: la cita y los ganchos de la página siguen; inventario con la función nueva.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";
import * as citas from "../tools/citas.mjs";

const { extraerLineas } = citas;
const extraerConContexto = (...a) => {
  assert.equal(typeof citas.extraerConContexto, "function", "tools/citas.mjs debe exportar extraerConContexto");
  return citas.extraerConContexto(...a);
};

const raiz = new URL("../", import.meta.url);
const existe = (rel) => existsSync(new URL(rel, raiz));
const leer = (rel) => readFileSync(new URL(rel, raiz), "utf8").replace(/\r\n/g, "\n");
const leerSi = (rel) => (existe(rel) ? leer(rel) : "");
const sinComentariosCss = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const SLUG = () => leer("src/pages/[project]/[...slug].astro");
const PROSE = () => leer("src/scripts/prose.ts");
const CSS = () => sinComentariosCss(leerSi("src/styles/pagina.css"));
const vc = async () => {
  assert.ok(existe("src/lib/vista-codigo.ts"), "falta src/lib/vista-codigo.ts");
  return import("../src/lib/vista-codigo.ts");
};
const reglas = (css) => [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), cuerpo: m[2] }));
const cuerpoDe = (css, re) => reglas(css).filter((r) => r.sel.split(",").some((s) => re.test(s.trim()))).map((r) => r.cuerpo).join(";");

const ARCHIVO = Array.from({ length: 20 }, (_, i) => `linea ${i + 1}`).join("\n") + "\n";

// --- 1. Build: contexto ±3 ---
test("u4a 1 · extraerLineas no cambia (las citas viejas siguen igual)", () => {
  assert.deepEqual(extraerLineas("a\nb\nc\n", 2, 3), { start: 2, end: 3, lines: ["b", "c"], truncated: false });
});

test("u4a 1 · extraerConContexto: líneas citadas más 3 antes y 3 después", () => {
  const r = extraerConContexto(ARCHIVO, 10, 11);
  assert.equal(r.start, 10);
  assert.equal(r.end, 11);
  assert.deepEqual(r.lines, ["linea 10", "linea 11"]);
  assert.equal(r.desde, 7);
  assert.deepEqual(r.contexto, ["linea 7", "linea 8", "linea 9", "linea 10", "linea 11", "linea 12", "linea 13", "linea 14"]);
  assert.equal(r.truncated, false);
});

test("u4a 1 · extraerConContexto: el contexto se recorta al principio y al final del archivo", () => {
  const ini = extraerConContexto(ARCHIVO, 2, 2);
  assert.equal(ini.desde, 1);
  assert.deepEqual(ini.contexto, ["linea 1", "linea 2", "linea 3", "linea 4", "linea 5"]);
  const fin = extraerConContexto(ARCHIVO, 19, 25);
  assert.equal(fin.end, 20);
  assert.deepEqual(fin.contexto, ["linea 16", "linea 17", "linea 18", "linea 19", "linea 20"]);
  assert.equal(extraerConContexto(ARCHIVO, 40, 41), null);
  assert.equal(extraerConContexto(ARCHIVO, 0, 1), null);
});

test("u4a 1 · extraerConContexto: respeta el tope de líneas citadas y el margen configurable", () => {
  const r = extraerConContexto(ARCHIVO, 1, 20, { max: 4, margen: 1 });
  assert.equal(r.truncated, true);
  assert.equal(r.end, 4);
  assert.deepEqual(r.contexto, ["linea 1", "linea 2", "linea 3", "linea 4", "linea 5"]);
});

test("u4a 1 · fetch.mjs guarda el contexto y la página lo pasa a la plantilla de la cita", () => {
  const f = leer("tools/fetch.mjs");
  assert.match(f, /import\s*\{[^}]*extraerConContexto[^}]*\}\s*from\s*"\.\/citas\.mjs"/);
  assert.match(f.slice(f.indexOf("function leerCitas")), /extraerConContexto\(/, "leerCitas usa extraerConContexto");
  const s = SLUG();
  assert.match(s, /data-cita=\{c\.key\}/, "la plantilla de la cita se conserva (no-pérdida citas-codigo)");
  assert.match(s, /data-desde=\{/, "la plantilla lleva data-desde (primera línea del contexto)");
  assert.match(s, /c\.contexto/, "la plantilla usa el contexto cuando existe (con respaldo a c.lines para la caché vieja)");
});

// --- 2. Lógica pura ---
test("u4a 2 · claveDeEnlace: citas a src/ y src-main/ con #Lnn; descarta lo demás", async () => {
  const { claveDeEnlace } = await vc();
  const sha = "0123456789abcdef0123456789abcdef01234567";
  assert.deepEqual(claveDeEnlace(`https://github.com/ejemplo/proyecto-demo/blob/${sha}/src/ctl/modulo_demo.py#L42`), { file: "src/ctl/modulo_demo.py", start: 42, end: 42, key: "src/ctl/modulo_demo.py#L42-L42" });
  assert.deepEqual(claveDeEnlace(`https://github.com/ejemplo/proyecto-demo/blob/${sha}/src-main/ctl/modulo_demo.py#L9-L5`), { file: "src-main/ctl/modulo_demo.py", start: 5, end: 9, key: "src-main/ctl/modulo_demo.py#L5-L9" });
  assert.equal(claveDeEnlace(`https://github.com/ejemplo/proyecto-demo/blob/${sha}/src/ctl/modulo_demo.py`), null, "sin #L no es cita");
  assert.equal(claveDeEnlace(`https://example.com/vanttec/uuv/blob/${sha}/src/a.py#L1`), null, "solo github.com");
  assert.equal(claveDeEnlace(`https://github.com/ejemplo/proyecto-demo/blob/${sha}/src/../x.py#L1`), null, "sin salir del repo");
  assert.equal(claveDeEnlace("/uuv/quickstart/"), null);
  assert.equal(claveDeEnlace("no es url"), null);
});

test("u4a 2 · filasVista: numera desde el contexto y marca solo las citadas", async () => {
  const { filasVista } = await vc();
  const filas = filasVista({ start: 10, end: 11, lines: ["linea 10", "linea 11"], desde: 7, contexto: ["linea 7", "linea 8", "linea 9", "linea 10", "linea 11", "linea 12"] });
  assert.deepEqual(filas.map((f) => f.n), [7, 8, 9, 10, 11, 12]);
  assert.deepEqual(filas.filter((f) => f.citada).map((f) => f.n), [10, 11]);
  assert.equal(filas[3].texto, "linea 10");
  // Caché vieja sin contexto: solo las líneas citadas, todas marcadas.
  const viejas = filasVista({ start: 4, end: 5, lines: ["a", "b"] });
  assert.deepEqual(viejas, [{ n: 4, texto: "a", citada: true }, { n: 5, texto: "b", citada: true }]);
});

test("u4a 2 · filasVista: quita la sangría común de las líneas no vacías conservando la relativa", async () => {
  const { filasVista } = await vc();
  const filas = filasVista({
    start: 151,
    end: 153,
    desde: 149,
    lines: ["        std::string a = \"x\";", "          int b = 1;", "        }"],
    contexto: [
      "        void f() {",
      "   ",
      "        std::string a = \"x\";",
      "          int b = 1;",
      "        }",
    ],
  });
  assert.deepEqual(
    filas.map((f) => f.texto),
    ["void f() {", "", "std::string a = \"x\";", "  int b = 1;", "}"],
  );
});

test("u4a 2 · etiquetaLineas: «L42» o «L42–L45»", async () => {
  const { etiquetaLineas } = await vc();
  assert.equal(etiquetaLineas(42, 42), "L42");
  assert.equal(etiquetaLineas(42, 45), "L42–L45");
});

test("u4a 2 · posicionVista: debajo con 8 px; arriba si no cabe; nunca tapa el enlace", async () => {
  const { posicionVista } = await vc();
  const vista = { ancho: 1280, alto: 800 };
  const panel = { ancho: 560, alto: 220 };
  const abajo = posicionVista({ top: 100, bottom: 120, left: 300 }, panel, vista);
  assert.equal(abajo.lado, "abajo");
  assert.equal(abajo.top, 128);
  assert.equal(abajo.left, 300);
  const arriba = posicionVista({ top: 700, bottom: 720, left: 300 }, panel, vista);
  assert.equal(arriba.lado, "arriba");
  assert.equal(arriba.top, 700 - 8 - 220);
  // Pegado al borde derecho: se recorta dentro de la ventana con 8 px.
  const borde = posicionVista({ top: 100, bottom: 120, left: 1200 }, panel, vista);
  assert.equal(borde.left, 1280 - 560 - 8);
  for (const enlace of [{ top: 100, bottom: 120, left: 0 }, { top: 700, bottom: 720, left: 900 }, { top: 300, bottom: 320, left: 10 }]) {
    const p = posicionVista(enlace, panel, vista);
    const tapa = p.top < enlace.bottom + 8 && p.top + panel.alto > enlace.top - 8;
    assert.equal(tapa, false, `el panel tapa el enlace en ${JSON.stringify(enlace)}`);
  }
});

test("u4a 2 · modoVista: hoja inferior por debajo de 640 px; panel en escritorio", async () => {
  const { modoVista, ANCHO_HOJA } = await vc();
  assert.equal(ANCHO_HOJA, 640);
  assert.equal(modoVista(375), "hoja");
  assert.equal(modoVista(639), "hoja");
  assert.equal(modoVista(640), "panel");
  assert.equal(modoVista(1280), "panel");
});

test("u4a 2 · mensaje sin copia: texto exacto de la propuesta", async () => {
  const { MENSAJE_SIN_COPIA } = await vc();
  assert.equal(MENSAJE_SIN_COPIA, "No hay copia de este archivo sin conexión. Abre el enlace cuando vuelvas a tener red.");
});

// --- 3. Navegador ---
test("u4a 3 · prose.ts usa la lógica de vista-codigo y no pide nada a la red", () => {
  const p = PROSE();
  assert.match(p, /from\s+"\.\.\/lib\/vista-codigo\.ts"/);
  for (const f of ["claveDeEnlace", "filasVista", "etiquetaLineas", "posicionVista", "modoVista", "MENSAJE_SIN_COPIA"]) assert.ok(p.includes(f), `prose.ts no usa ${f}`);
  assert.doesNotMatch(p, /\bfetch\(|XMLHttpRequest|import\(\s*["'`]https?:/, "la vista previa no pide a la red en tiempo de lectura");
  assert.match(p, /showCita\(/, "se conserva showCita (pagina-limpia)");
  assert.equal((p.match(/\.innerHTML\s*=/g) ?? []).length, 1, "solo el innerHTML del icono de ancla: el código del repo va por textContent");
});

test("u4a 3 · panel: clase vista-codigo, cabecera con ruta y Lnn, línea citada marcada", () => {
  const p = PROSE();
  assert.match(p, /vista-codigo/);
  assert.match(p, /vista-codigo-ruta/);
  assert.match(p, /vista-codigo-lineas/);
  assert.match(p, /data-citada|vista-codigo-citada/, "la línea citada lleva marca propia");
});

test("u4a 3 · teclado: foco abre, Esc cierra y devuelve el foco al enlace", () => {
  const p = PROSE();
  const bloque = p.slice(p.indexOf("Vista previa de c"));
  assert.match(bloque, /addEventListener\("focus"/);
  assert.match(bloque, /Escape/);
  assert.match(bloque, /\.focus\(\)/, "al cerrar la hoja el foco vuelve al enlace");
});

test("u4a 3 · 375 px: al tocar abre una hoja inferior con «Cerrar» y enlace al archivo", () => {
  const p = PROSE();
  assert.match(p, /vista-codigo-hoja/);
  assert.match(p, /"Cerrar"/);
  assert.match(p, /role", "dialog"|role="dialog"/, "la hoja es un diálogo");
  assert.match(p, /preventDefault\(\)/, "el toque abre la hoja en vez de navegar");
  assert.match(p, /Abrir en GitHub/);
});

test("u4a 3 · sin fragmento en el build: el enlace a una cita muestra el mensaje sin copia", () => {
  const p = PROSE();
  // Antes: `if (!t) return;` dejaba la cita sin nada. Ahora la cita sin plantilla también abre la vista con el mensaje.
  const bloque = p.slice(p.indexOf("Vista previa de c"));
  assert.doesNotMatch(bloque, /if \(!t\) return;/);
  assert.match(bloque, /MENSAJE_SIN_COPIA/);
});

let guionProse;
test("u4a 3 · DOM/jsdom: renderiza código con etiquetas HTML escapado, sin red, margen ≥16 px y hoja en <dialog> con showModal", () => {
  guionProse ??= buildSync({
    entryPoints: [fileURLToPath(new URL("../src/scripts/prose.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    platform: "neutral",
  }).outputFiles[0].text;

  const sha = "0123456789abcdef0123456789abcdef01234567";
  const href = `https://github.com/ejemplo/proyecto-demo/blob/${sha}/src/ctl/modulo_demo.cpp#L151-L152`;
  const dom = new JSDOM(
    `<!doctype html><html><body>
      <main><article class="prose">
        <a href="${href}">modulo_demo.cpp#L151-L152</a>
      </article></main>
      <template data-cita="src/ctl/modulo_demo.cpp#L151-L152" data-file="src/ctl/modulo_demo.cpp" data-start="151" data-end="152" data-desde="150"><code>        // comentario
        &lt;img src=x onerror="window.__xss=1"&gt;&lt;script&gt;window.__xss=2&lt;/script&gt;
          std::string s = "&lt;b&gt;ok&lt;/b&gt;";</code></template>
    </body></html>`,
    { url: "https://docs.example/uuv/packages/modulo_demo/", runScripts: "dangerously" },
  );
  const w = dom.window;
  const doc = w.document;
  let hover = true;
  w.innerWidth = 1280;
  w.innerHeight = 800;
  w.matchMedia = () => ({ get matches() { return hover; } });
  w.getSelection = () => null;
  let redCalls = 0;
  w.fetch = async () => {
    redCalls += 1;
    throw new Error("no network");
  };
  w.XMLHttpRequest = class {
    open() {
      redCalls += 1;
    }
  };
  let showModalCalls = 0;
  w.HTMLDialogElement.prototype.showModal = function () {
    showModalCalls += 1;
    this.setAttribute("open", "");
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };

  w.eval(guionProse);

  const enlace = doc.querySelector("article.prose a");
  enlace.getBoundingClientRect = () => ({ top: 100, bottom: 120, left: 1200, right: 1260, width: 60, height: 20 });
  const panel = doc.getElementById("vista-codigo");
  Object.defineProperty(panel, "offsetWidth", { value: 560, configurable: true });
  Object.defineProperty(panel, "offsetHeight", { value: 220, configurable: true });

  // 1) Hover escritorio: texto HTML escapado, sin elementos inyectados, sin red, margen >= 16 px.
  enlace.dispatchEvent(new w.MouseEvent("mouseenter", { bubbles: true }));
  assert.equal(panel.hidden, false);
  assert.equal(redCalls, 0);
  assert.equal(w.__xss, undefined);
  assert.equal(panel.querySelectorAll("img, script").length, 0, "no se crean nodos HTML desde el texto del repo");
  assert.ok(panel.querySelector(".vista-codigo-bloque"), "contenedor interno para desplazamiento horizontal conjunto");
  const textos = [...panel.querySelectorAll(".vista-codigo-texto")].map((el) => el.textContent);
  assert.equal(textos[0], "// comentario");
  assert.equal(textos[1], '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>');
  assert.equal(textos[2], '  std::string s = "<b>ok</b>";');
  assert.ok(parseInt(panel.style.left, 10) <= 1280 - 560 - 16, "panel mantiene >= 16 px de margen derecho");

  // 2) Hoja móvil en <dialog> con showModal y vuelta de foco al enlace.
  hover = false;
  w.innerWidth = 375;
  enlace.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }));
  const hoja = doc.querySelector("dialog.vista-codigo-hoja");
  assert.ok(hoja && hoja.hasAttribute("open"), "la hoja se abre en un <dialog> con showModal");
  assert.equal(showModalCalls, 1);
  assert.equal(doc.activeElement, hoja.querySelector(".vista-codigo-cerrar"));
  hoja.querySelector(".vista-codigo-cerrar").click();
  assert.equal(doc.querySelector("dialog.vista-codigo-hoja"), null);
  assert.equal(doc.activeElement, enlace, "al cerrar la hoja el foco vuelve al enlace");
  assert.equal(redCalls, 0);
});

// --- 4. Estilo ---
test("u4a 4 · pagina.css existe y la página la importa (no el contenedor común)", () => {
  assert.ok(existe("src/styles/pagina.css"), "falta src/styles/pagina.css");
  assert.match(SLUG(), /import\s+["']\.\.\/\.\.\/styles\/pagina\.css["']/);
  assert.doesNotMatch(leer("src/layouts/Base.astro"), /pagina\.css/);
});

test("u4a 4 · panel: borde izquierdo 4 px en --via, radio 10 px, máx. 560 px, entrada ≤ 150 ms", () => {
  const css = CSS();
  const c = cuerpoDe(css, /^\.vista-codigo$/);
  assert.match(c, /border-left:\s*4px\s+solid\s+var\(--via\)/);
  assert.match(c, /border-radius:\s*10px/);
  assert.match(c, /max-width:\s*560px/);
  assert.match(c, /background:\s*var\(--superficie\)/);
  const tiempos = [...css.matchAll(/(\d+)ms/g)].map((m) => Number(m[1]));
  assert.ok(tiempos.length > 0 && tiempos.every((t) => t <= 300), "nada > 300 ms");
  assert.match(css, /150ms\s+var\(--ease-out\)/);
});

test("u4a 4 · línea citada con fondo --capa, marca de estación de 8 px y trazo de 4 px (--grosor) en --via", () => {
  const css = CSS();
  assert.match(cuerpoDe(css, /vista-codigo-citada|\[data-citada\]/), /background:\s*var\(--capa\)/);
  assert.match(css, /width:\s*8px;[^}]*height:\s*8px|height:\s*8px;[^}]*width:\s*8px/);
  assert.match(css, /--grosor:\s*4px/);
  assert.match(cuerpoDe(css, /^\.vista-codigo-citada::after$/), /width:\s*var\(--grosor\)/);
  assert.match(cuerpoDe(css, /^\.vista-codigo-abrir$/), /color:\s*var\(--via-texto\)/);
});

test("u4a 4 · hoja inferior: radio 14 px arriba, ancho completo y asa", () => {
  const css = CSS();
  const h = cuerpoDe(css, /^\.vista-codigo-hoja$/);
  assert.match(h, /border-radius:\s*14px\s+14px\s+0\s+0/);
  assert.match(h, /inset-inline:\s*0|left:\s*0;[\s\S]*right:\s*0/);
  assert.match(css, /\.vista-codigo-asa/);
});

test("u4a 4 · reduced-motion sin movimiento, foco visible y solo tokens", () => {
  const css = CSS();
  const i = css.indexOf("prefers-reduced-motion: reduce");
  assert.ok(i >= 0, "falta @media (prefers-reduced-motion: reduce)");
  assert.match(css.slice(i, i + 400), /vista-codigo/);
  assert.match(css, /:focus-visible[^{]*\{[^}]*outline:\s*2px\s+solid\s+var\(--foco\)[^}]*outline-offset:\s*2px/);
  const colorLiteral = /#[0-9a-f]{3,8}\b|rgba?\(/i;
  const vistaYEnlaces = reglas(css).filter(({ sel }) => /\.(?:vista-codigo|enlaces-pagina)\b/.test(sel));
  assert.ok(vistaYEnlaces.length > 1, "hay reglas de ambas piezas U4a");
  for (const { sel, cuerpo } of vistaYEnlaces) assert.doesNotMatch(cuerpo, colorLiteral, sel);
  // La paleta del lector es la única excepción: declaraciones de tokens en la raíz marcada de la wiki.
  const sinPaletaWiki = css.replace(
    /html\[data-enfoque-wiki="1"\](?:\[data-theme="light"\])?\s*\{([^{}]*)\}/g,
    (regla) => regla.replace(/(--wiki-[\w-]+\s*:\s*)#[0-9a-f]{3,8}(?=\s*;)/gi, "$1var(--color-wiki)"),
  );
  assert.doesNotMatch(sinPaletaWiki, colorLiteral, "no hay colores literales fuera de los tokens locales de la wiki");
  for (const t of ["--via", "--superficie", "--capa", "--tenue", "--foco", "--ease-out"]) assert.match(css, new RegExp(`${t}:`), `pagina.css define ${t} sobre los tokens del sitio`);
  assert.doesNotMatch(css, /:root\s*\{/, "los tokens v3 se definen acotados a los bloques nuevos, no en :root (U3 va en paralelo)");
});

test("u4a 4 · impresión: la vista previa no sale", () => {
  const css = CSS();
  const i = css.indexOf("@media print");
  assert.ok(i >= 0);
  assert.match(css.slice(i, i + 300), /\.vista-codigo[\s\S]*display:\s*none/);
});

// --- 8. No-pérdida ---
test("u4a 8 · la página conserva última visita, favoritos y aviso de cambios", () => {
  const s = SLUG();
  for (const g of ["data-pagina ", "data-firma=", "aviso-cambio", "data-favorito", "data-descartar", "<Comentarios"]) assert.ok(s.includes(g), `falta ${g}`);
});

test("u4a 8 · inventario: vista-previa-codigo y enlaces-pagina registradas; citas-codigo sigue", () => {
  const inv = JSON.parse(leer("tools/no-perdida/funciones.json"));
  const ids = new Set(inv.map((f) => f.id));
  for (const id of ["citas-codigo", "ultima-visita", "favoritos", "aviso-cambios", "vista-previa-codigo", "enlaces-pagina"]) assert.ok(ids.has(id), `falta ${id} en funciones.json`);
  for (const f of inv.filter((x) => x.id === "vista-previa-codigo" || x.id === "enlaces-pagina")) {
    for (const c of f.codigo) {
      assert.ok(existe(c.archivo), `${f.id}: no existe ${c.archivo}`);
      assert.ok(leer(c.archivo).includes(c.patron), `${f.id}: «${c.patron}» no está en ${c.archivo}`);
    }
  }
});
