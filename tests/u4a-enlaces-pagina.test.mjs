// Lote U4a · Enlaces entre páginas al final de cada página de la wiki (spec: .factory/spec.md).
// 5. Lógica pura (src/lib/enlaces-pagina.ts): entrantes y salientes derivados de p.links (enlaces reales del Markdown).
// 6. Componente EnlacesPagina.astro antes de los comentarios, una sola columna, encabezados en frase con conteo.
// 7. Estilo de estación: punto de 10 px en --via unido por la línea de 4 px.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const raiz = new URL("../", import.meta.url);
const existe = (rel) => existsSync(new URL(rel, raiz));
const leer = (rel) => readFileSync(new URL(rel, raiz), "utf8").replace(/\r\n/g, "\n");
const leerSi = (rel) => (existe(rel) ? leer(rel) : "");
const sinComentariosCss = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const CSS = () => sinComentariosCss(leerSi("src/styles/pagina.css"));
const ep = async () => {
  assert.ok(existe("src/lib/enlaces-pagina.ts"), "falta src/lib/enlaces-pagina.ts");
  return import("../src/lib/enlaces-pagina.ts");
};
const reglas = (css) => [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), cuerpo: m[2] }));

const PAGES = [
  { path: "index.md", route: "/uuv/", title: "Inicio", type: "index" },
  { path: "quickstart.md", route: "/uuv/quickstart/", title: "Arranque rápido", type: "page" },
  { path: "packages/modulo_demo.md", route: "/uuv/packages/modulo_demo/", title: "modulo_demo", type: "page" },
  { path: "packages/index.md", route: "/uuv/packages/", title: "Paquetes", type: "index" },
  { path: "INSTRUCTIONS.md", route: "/uuv/INSTRUCTIONS/", title: "Instrucciones", type: "meta" },
  { path: "arquitectura.md", route: "/uuv/arquitectura/", title: "Arquitectura", type: "page" },
];
const LINKS = [
  { source: "quickstart.md", target: "packages/modulo_demo.md" },
  { source: "quickstart.md", target: "packages/modulo_demo.md" },
  { source: "arquitectura.md", target: "packages/modulo_demo.md" },
  { source: "packages/modulo_demo.md", target: "quickstart.md" },
  { source: "packages/modulo_demo.md", target: "packages/modulo_demo.md" },
  { source: "packages/modulo_demo.md", target: "no-existe.md" },
  { source: "INSTRUCTIONS.md", target: "packages/modulo_demo.md" },
];
const SECCIONES = [
  { label: "Inicio", pages: [PAGES[0], PAGES[1], PAGES[5]] },
  { label: "Paquetes", pages: [PAGES[3], PAGES[2]] },
];

// --- 5. Lógica pura ---
test("u4a 5 · enlacesDePagina: entrantes y salientes sin duplicados, sin la propia página ni páginas desconocidas", async () => {
  const { enlacesDePagina } = await ep();
  const r = enlacesDePagina(LINKS, PAGES, "packages/modulo_demo.md", SECCIONES);
  assert.deepEqual(r.entrantes.map((x) => x.route), ["/uuv/quickstart/", "/uuv/arquitectura/"].sort((a, b) => {
    const t = { "/uuv/quickstart/": "Arranque rápido", "/uuv/arquitectura/": "Arquitectura" };
    return t[a].localeCompare(t[b], "es");
  }));
  assert.deepEqual(r.salientes.map((x) => x.route), ["/uuv/quickstart/"]);
  assert.deepEqual(r.salientes[0], { route: "/uuv/quickstart/", title: "Arranque rápido", seccion: "Inicio" });
});

test("u4a 5 · las páginas meta (INSTRUCTIONS) no cuentan como enlaces", async () => {
  const { enlacesDePagina } = await ep();
  const r = enlacesDePagina(LINKS, PAGES, "packages/modulo_demo.md", SECCIONES);
  assert.ok(!r.entrantes.some((x) => x.route === "/uuv/INSTRUCTIONS/"));
});

test("u4a 5 · sin secciones la sección queda vacía y sin enlaces todo es []", async () => {
  const { enlacesDePagina } = await ep();
  const r = enlacesDePagina(LINKS, PAGES, "quickstart.md");
  assert.deepEqual(r.entrantes, [{ route: "/uuv/packages/modulo_demo/", title: "modulo_demo", seccion: "" }]);
  assert.deepEqual(enlacesDePagina([], PAGES, "quickstart.md"), { entrantes: [], salientes: [] });
  assert.deepEqual(enlacesDePagina(undefined, PAGES, "quickstart.md"), { entrantes: [], salientes: [] });
});

test("u4a 5 · si la sección coincide con el título (p. ej. «Paquetes»), no se duplica", async () => {
  const { enlacesDePagina } = await ep();
  const links = [{ source: "packages/index.md", target: "quickstart.md" }];
  const r = enlacesDePagina(links, PAGES, "quickstart.md", SECCIONES);
  assert.deepEqual(r.entrantes, [{ route: "/uuv/packages/", title: "Paquetes", seccion: "" }]);
  assert.match(leer("src/components/EnlacesPagina.astro"), /e\.seccion\s*!==\s*e\.title/);
});

test("u4a 5 · textos: encabezados en frase con conteo y vacío", async () => {
  const { encabezadoEnlaces, TEXTO_SIN_ENTRANTES } = await ep();
  assert.equal(encabezadoEnlaces("entrantes", 3), "Enlazan aquí (3)");
  assert.equal(encabezadoEnlaces("salientes", 1), "Esta página enlaza a (1)");
  assert.equal(encabezadoEnlaces("entrantes", 0), "Enlazan aquí (0)");
  assert.equal(TEXTO_SIN_ENTRANTES, "Ninguna página enlaza aquí todavía.");
});

// --- 6. Componente y página ---
test("u4a 6 · EnlacesPagina.astro: usa la lógica pura, dos listas y el vacío", () => {
  assert.ok(existe("src/components/EnlacesPagina.astro"), "falta src/components/EnlacesPagina.astro");
  const c = leer("src/components/EnlacesPagina.astro");
  assert.match(c, /from\s+["']\.\.\/lib\/enlaces-pagina(\.ts)?["']/);
  assert.match(c, /encabezadoEnlaces\(/);
  assert.match(c, /TEXTO_SIN_ENTRANTES/);
  assert.match(c, /data-enlaces-pagina/);
  assert.match(c, /class="enlaces-pagina"/);
  assert.match(c, /aria-labelledby=/, "cada lista tiene encabezado accesible");
  assert.match(c, /data-pagefind-ignore/, "no entra al índice de búsqueda");
  assert.equal((c.match(/<ul\b/g) ?? []).length, 2, "dos listas: entrantes y salientes");
});

test("u4a 6 · la página la pinta al final, antes de los comentarios, con p.links", () => {
  const s = leer("src/pages/[project]/[...slug].astro");
  assert.match(s, /import EnlacesPagina from "\.\.\/\.\.\/components\/EnlacesPagina\.astro"/);
  const i = s.indexOf("<EnlacesPagina");
  const j = s.indexOf("<Comentarios ");
  assert.ok(i > 0, "falta <EnlacesPagina> en la página");
  assert.ok(i < j, "va antes de los comentarios");
  assert.ok(i > s.indexOf("</article>"), "va después del artículo");
  assert.match(s.slice(i, s.indexOf(">", i) + 1), /p\.links/);
});

// --- 7. Estilo ---
test("u4a 7 · una sola columna: nunca lado a lado", () => {
  const css = CSS();
  assert.ok(reglas(css).some((r) => /enlaces-pagina/.test(r.sel)), "faltan los estilos de .enlaces-pagina en pagina.css");
  for (const r of reglas(css).filter((r) => /enlaces-pagina/.test(r.sel))) {
    assert.doesNotMatch(r.cuerpo, /grid-template-columns:\s*(repeat\(\s*[2-9]|[^;]*\S+\s+\S+)/, `«${r.sel}» pone columnas lado a lado`);
    assert.doesNotMatch(r.cuerpo, /flex-direction:\s*row|columns:/, `«${r.sel}» pone listas lado a lado`);
  }
});

test("u4a 7 · cada página como estación: punto de 10 px en --via y línea de 4 px", () => {
  const css = CSS();
  const est = reglas(css).filter((r) => /enlaces-pagina/.test(r.sel)).map((r) => r.cuerpo).join(";");
  assert.match(est, /width:\s*10px/);
  assert.match(est, /height:\s*10px/);
  assert.match(est, /var\(--via\)/);
  assert.match(est, /4px/);
  assert.match(est, /var\(--tenue\)/, "la sección va en --tenue");
});
