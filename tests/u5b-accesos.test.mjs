import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("la barra anterior no se renderiza en el grafo UUV; se mantiene en las demás rutas", () => {
  const base = read("src/layouts/Base.astro");
  assert.match(base, /const esGrafoUuv = project\?\.id === "uuv" && current === "grafo"/);
  assert.match(base, /!esGrafoUuv && \(\s*<nav class="ptabs"/);
  assert.match(base, /<header class="topbar">/);
  assert.match(base, /<nav class="ptabs"[^>]*popover=\{enfoqueWiki/);
});

test("Wiki y Código mantienen sus destinos; el acceso al panel se conserva en el riel sin tarjeta duplicada", () => {
  const accesos = read("src/components/U5Accesos.astro");
  assert.match(accesos, /href=\{project\.wiki\}/);
  assert.match(accesos, /href=\{project\.repoUrl\}[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
  assert.doesNotMatch(accesos, /Volver al panel|href=\{panel\}/);
  assert.match(read("src/lib/riel.ts"), /id: "panel"[^\n]*href: `\/\$\{project\.id\}\/`/);
  assert.match(accesos, /min-height:\s*44px/);
  assert.match(accesos, /auto-fit, minmax\(min\(100%, 9rem\), 1fr\)/);
  assert.match(accesos, /:focus-visible/);
  assert.doesNotMatch(accesos, /diagramas/i);
});

test("el panel UUV deja los diagramas en Software", () => {
  const main = read("src/pages/[project]/index.astro");
  const software = read("src/pages/[project]/software.astro");
  assert.doesNotMatch(main, /resumen\.diagrams|Detalle por área/);
  assert.doesNotMatch(main, /href=[^\n]*#diagramas/);
  assert.match(software, /<h2>Diagramas<\/h2>/);
  assert.match(software, /id="diagramas"/);
});

test("los controles del mapa se organizan en bloques flexibles y las opciones de rama siguen siendo radios", () => {
  const graph = read("src/components/RoboticsGraph.tsx");
  const css = read("src/components/RoboticsGraph.css");
  const selector = read("src/components/RamaGrafo.tsx").match(/<fieldset className="rama-selector"[\s\S]*?<\/fieldset>/)?.[0];
  assert.ok(selector);
  assert.match(selector, /type="radio"/);
  assert.match(selector, /checked=\{rama === r\.id\}/);
  assert.match(selector, /onChange=\{\(\) => onElegir\(r\.id\)\}/);
  assert.match(graph, /<SelectorRamaGrafo[^>]*onElegir=\{cambiarRama\}/);
  assert.doesNotMatch(selector, /rama-marca|✓/);
  assert.match(read("src/components/SelectorRama.astro"), /class="rama-marca"/);
  for (const group of ["Datos del mapa", "Explorar", "Herramientas"]) {
    assert.ok(graph.includes(`role="group" aria-label="${group}"`), group);
  }
  assert.match(css, /\.rg\[data-tablero-grafo\] \.rg-bloque\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /\.rg-presenting \.rg-toolbar,[\s\S]*?\{ display: none; \}/);
});


test("Software UUV mantiene un solo hogar por página, con metadatos y acceso a Diagramas", () => {
  const sw = read("src/pages/[project]/software.astro");
  const fila = read("src/components/SoftwarePagina.astro");
  assert.match(sw, /highlightDetalles = highlight\.filter\(\(pag\) => !esUuv \|\| !enlacesDelTablero\.has\(pag\.route\)\)/);
  assert.match(sw, /paquetesDetalles = packages\.filter\(\(pag\) => !esUuv \|\| !enlacesDelTablero\.has\(pag\.route\)\)/);
  assert.match(sw, /g\.visibles\.map\(\(pag\) => \(\s*<SoftwarePagina/);
  assert.match(sw, /g\.resto\.map\(\(pag\) => \(\s*<SoftwarePagina/);
  assert.match(sw, /id=\{esUuv \? anclaGrupo\(g\.id\) : undefined\}/);
  const destino = read("src/pages/[project]/software/[recurso].astro");
  assert.match(sw, /g\.id !== "packages" && g\.id !== "discrepancias"/);
  assert.match(sw, /!esUuv && p\.diagramList\.length > 0/);
  assert.match(destino, /grupo\?\.pages\.map\(\(pag\) => <SoftwarePagina/);
  for (const field of ["pag.route", "pag.description", "pag.claims", "pag.owner", "STATUS_LABEL[s]"]) {
    assert.ok(fila.includes(field), `Se conserva ${field}`);
  }
  assert.match(sw, /id="diagramas"/);
  assert.match(destino, /href=\{d\.file\}/);
});

test("cada tarjeta de hardware consulta la API y muestra progreso y fecha sin una segunda lista", async () => {
  const { JSDOM } = await import("jsdom");
  const { build } = await import("esbuild");
  const { fileURLToPath } = await import("node:url");
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../src/scripts/caratula.ts", import.meta.url))],
    bundle: true, write: false, format: "iife",
  });
  const cards = ["electronica", "mecanica"].map((name) => `
    <a class="tb-area" href="/uuv/${name}/" data-lectura-area="${name}" data-caratula-hw="${name}" data-proyecto="uuv">
      <div class="tb-anillo"><svg><circle data-anillo-progreso stroke-dasharray="188"></circle><text data-anillo-texto></text></svg></div>
      <time data-caratula-fecha hidden></time>
    </a>`).join("");
  const dom = new JSDOM(`<html data-cuenta-lectura="ana"><main data-proyecto-tablero="uuv"><div class="tb-areas">${cards}</div></main>`,
    { url: "http://localhost/uuv/", runScripts: "outside-only" });
  const calls = [];
  dom.window.fetch = async (url, opts) => {
    calls.push([url, opts.credentials]);
    return url.endsWith("electronica") ? {
      status: 200,
      json: async () => ({ paginas: [{ slug: "bom" }, { slug: "pcb" }, { slug: "cables" }], actualizado: "2026-12-15T00:00:00Z" }),
    } : { status: 401 };
  };
  dom.window.localStorage.setItem("cuenta:ana:lectura:uuv:leidas", JSON.stringify(["/uuv/electronica/?p=bom", "/uuv/electronica/?p=borrada"]));
  dom.window.eval(outputFiles[0].text);
  await new Promise((resolve) => setImmediate(resolve));
  const [elec, mec] = dom.window.document.querySelectorAll(".tb-area");
  assert.equal(elec.querySelector("time").dateTime, "2026-12-15T00:00:00Z");
  assert.match(elec.querySelector("time").textContent, /^Editado /);
  assert.equal(elec.querySelector("time").hidden, false);
  assert.equal(elec.querySelector("[data-anillo-texto]").textContent, "1/3");
  assert.equal(mec.querySelector("time").hidden, true);
  assert.deepEqual(calls, [
    ["/api/hardware/?proyecto=uuv&disciplina=electronica", "same-origin"],
    ["/api/hardware/?proyecto=uuv&disciplina=mecanica", "same-origin"],
  ]);
  dom.window.close();
});
