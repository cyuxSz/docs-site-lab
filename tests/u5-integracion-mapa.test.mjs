
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const graph = ["src/components/RoboticsGraph.tsx", "src/components/ComboNodo.tsx", "src/lib/grafo-url.ts"].map((f) => read(f)).join("\n");
test("U5 uses the active graph and visible endpoints, not a separate data source", () => {
  assert.match(graph, /const nodosU5 = data\.nodes\.filter\(\(n\) => visibleIds\.has\(n\.id\)\)/);
  assert.match(graph, /visibleIds\.has\(e\.source\) && visibleIds\.has\(e\.target\)/);
  assert.match(graph, /data\.flowEdges \?\? data\.edges/);
  assert.match(graph, /<U5Map /);
});
test("v0.1 keeps the detailed graph and reserves alternative maps for an explicit v0.2 build", () => {
  const page = read("src/pages/[project]/grafo.astro");
  assert.match(page, /process\.env\.DOCS_MAPAS_V02 === "1"/);
  assert.match(page, /mapasV02=\{mapasV02\}/);
  assert.match(graph, /mapasV02 = false/);
  assert.match(graph, /mapasV02 && new URLSearchParams/);
  assert.match(graph, /mapasV02 && data && resumenU5/);
  assert.match(graph, /id="grafo-interactivo"/);
  assert.match(graph, /aria-label="Formato del mapa"/);
  assert.match(graph, /mapaCircuito && data\.view === "ros"/);
  assert.match(graph, /mapa=(?:circuito)|searchParams\.set\("mapa", "circuito"\)/);
  assert.match(graph, /ref=\{container\} className="rg-canvas"/);
  assert.match(graph, /config === "all" && view !== "ros"/);
  assert.match(graph, /resumenU5 && !present && !fs/);
});
