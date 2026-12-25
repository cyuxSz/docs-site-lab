// U6b: contrato CSS del editor visual. Los estados ocultos y los comandos siguen en Crepe.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/styles/editor-visual.css", import.meta.url), "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
const reglas = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
function regla(selector) {
  const partes = reglas.find(([, s]) => s.trim() === selector);
  assert.ok(partes, "falta la regla " + selector);
  return partes[2];
}

test("U6b: columna de escritura de 720 px, centrada y sin marco ni fondo", () => {
  const marco = regla(".hw-visual");
  assert.match(marco, /--editor-columna:\s*720px/);
  assert.match(marco, /max-inline-size:\s*calc\(var\(--editor-columna\)\s*\+\s*var\(--editor-margen-inicio\)\s*\+\s*var\(--editor-margen-fin\)\)/);
  assert.match(marco, /margin-inline:\s*auto/);
  assert.doesNotMatch(marco, /(?:^|;)\s*(?:border|background|box-shadow)(?:-[\w-]+)?\s*:/);
  assert.match(regla("html .hw-visual .milkdown"), /background:\s*transparent/);
  const pm = regla(".hw-visual .milkdown .ProseMirror");
  assert.match(pm, /padding-inline:\s*var\(--editor-margen-inicio\)\s+var\(--editor-margen-fin\)/);
  assert.match(pm, /min-height:\s*40vh/);
});

test("U6b: el foco se distingue también en los controles que Crepe resetea", () => {
  const editor = regla(".hw-visual:focus-within:has(.ProseMirror:focus-visible)");
  assert.match(editor, /outline:\s*2px solid var\(--accent\)/);
  const controles = regla(".hw-visual .milkdown :is(a, button, input, [tabindex]):focus-visible");
  assert.match(controles, /outline:\s*2px solid var\(--accent\)/);
});

test("U6b: mantiene los estados de Crepe y deja zonas táctiles de 44 px", () => {
  // No se fuerza la visibilidad de un asa sin bloque activo o de una barra sin selección.
  for (const [, s, props] of reglas) {
    if (!/\.milkdown-(toolbar|block-handle)\b/.test(s)) continue;
    assert.doesNotMatch(s, /\[data-show=['"]false['"]\]/);
    assert.doesNotMatch(props, /pointer-events\s*:/);
  }
  assert.match(css, /@media \(hover: hover\) and \(pointer: fine\)\s*\{[^{}]*\.milkdown-block-handle\[data-show="true"\][^{}]*\{[^{}]*opacity:\s*0?\.\d+/);
  const tactil = css.match(/@media \(hover: none\), \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/)?.[1];
  assert.ok(tactil, "los controles no dependen del hover en táctil");
  for (const clase of ["operation-item", "toolbar-item"]) {
    assert.match(tactil, new RegExp("\\." + clase + "[^{]*\\{[^}]*width:\\s*44px;[^}]*height:\\s*44px"));
  }
  assert.match(regla('.hw-visual .milkdown .milkdown-toolbar[data-show="true"]'), /max-inline-size:\s*100%/);
});

test("U6b: una pantalla táctil sin puntero de hover no desperdicia el margen del asa", () => {
  // Un híbrido con ratón conserva el margen completo y ambos tamaños siguen siendo táctiles.
  assert.match(css, /@media \(any-hover: none\) and \(pointer: coarse\)\s*\{\s*\.hw-visual\s*\{[^}]*--editor-margen-inicio:\s*16px/);
});
