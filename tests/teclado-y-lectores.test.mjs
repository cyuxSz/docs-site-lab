// Teclado y lectores de pantalla: nombres de los botones de tabla del editor y foco siempre a la vista.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { nombrarBotonesTabla } from "../src/lib/editor-visual.ts";

const leer = (r) => readFileSync(new URL(`../${r}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("los botones de tabla del editor dicen qué hacen", () => {
  const { document } = new JSDOM(`<div class="milkdown-table-block">
    <div data-role="col-drag-handle"><span></span><div class="button-group"><button></button><button></button><button></button><button></button></div></div>
    <div data-role="row-drag-handle"><span></span><div class="button-group"><button></button></div></div>
    <div data-role="x-line-drag-handle"><button class="add-button"></button></div>
    <div data-role="y-line-drag-handle"><button class="add-button"></button></div>
  </div>`).window;
  nombrarBotonesTabla(document);
  assert.deepEqual([...document.querySelectorAll("button")].map((b) => b.getAttribute("aria-label")), [
    "Alinear columna a la izquierda", "Centrar columna", "Alinear columna a la derecha", "Borrar columna",
    "Borrar fila", "Agregar fila aquí", "Agregar columna aquí",
  ]);
  // El orden de los nombres depende del de Crepe: si una versión nueva lo cambia, esta prueba avisa.
  const crepe = leer("node_modules/@milkdown/components/src/table-block/view/component.tsx");
  assert.deepEqual([...crepe.matchAll(/renderButton\('(\w+)'\)/g)].map((m) => m[1]).filter((n) => !n.endsWith("handle")), [
    "align_col_left", "align_col_center", "align_col_right", "delete_col", "delete_row", "add_row", "add_col",
  ]);
});

test("el foco no cae en botones escondidos ni debajo de la barra inferior del teléfono", () => {
  assert.match(leer("src/styles/editor-visual.css"), /\.line-handle\[data-show="false"\] \{ visibility: hidden; \}/);
  const css = leer("src/styles/global.css");
  assert.match(css, /@media \(max-width: 760px\) \{ html \{ scroll-padding-bottom: calc\(76px \+ env\(safe-area-inset-bottom\)\); \} \}/);
  assert.match(css, /figure\.hw-pdf iframe:focus-within \{ outline: 2px solid/);
});
