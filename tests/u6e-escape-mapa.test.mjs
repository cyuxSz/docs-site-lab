import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
test("Escape selection is scoped to the graph and does not override text input, menus or fullscreen", async () => {
  const { escapeDeselecciona } = await import("../src/lib/u6-escape.ts");
  const evt = { key: "Escape", defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
  assert.equal(escapeDeselecciona(evt, { seleccionado: true, protegido: false, pantallaCompleta: false }), true);
  for (const flags of [{ seleccionado: false }, { protegido: true }, { pantallaCompleta: true }]) {
    assert.equal(escapeDeselecciona(evt, { seleccionado: true, protegido: false, pantallaCompleta: false, ...flags }), false);
  }
  for (const flags of [{ key: "Tab" }, { defaultPrevented: true }, { ctrlKey: true }]) {
    assert.equal(escapeDeselecciona({ ...evt, ...flags }, { seleccionado: true, protegido: false, pantallaCompleta: false }), false);
  }
});
test("an empty stage and keyboard use the existing selection action while nested controls stay protected", () => {
  const graph = read("src/components/RoboticsGraph.tsx");
  assert.match(graph, /onKeyDown=\{escapeDelMapa\}/);
  assert.match(graph, /e\.target === e\.currentTarget\) setSelected\(null\)/);
  assert.match(graph, /protegido: Boolean\(.*closest\("input, textarea, select/);
  assert.match(graph, /renderer\.on\("clickStage", \(\) => setSelected\(null\)\)/);
  assert.match(graph, /renderer\.on\("clickNode",[^]*?container\.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(graph, /className="rg-canvas" tabIndex=\{-1\}/);
});
