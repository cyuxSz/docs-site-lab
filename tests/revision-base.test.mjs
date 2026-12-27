// Detalles de la interfaz revisados en los archivos de base: títulos al reordenar, vista previa, estilos y clics en citas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { conTitulosRecientes } from "../src/lib/hardware-editor.ts";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("reordenar: un título guardado durante la petición no vuelve al anterior; los demás son los del servidor", () => {
  const antes = [{ slug: "a", titulo: "A" }, { slug: "b", titulo: "B" }];
  const ahora = [{ slug: "a", titulo: "Nuevo" }, { slug: "b", titulo: "B" }];
  const servidor = [{ slug: "b", titulo: "B de otra persona", seccion: "x" }, { slug: "a", titulo: "A" }];
  assert.deepEqual(conTitulosRecientes(servidor, antes, ahora), [{ slug: "b", titulo: "B de otra persona", seccion: "x" }, { slug: "a", titulo: "Nuevo" }]);
});

test("vista previa: usa el título del campo, no el guardado", () => {
  const js = leer("src/scripts/hardware-editor.ts");
  assert.doesNotMatch(js, /pintarMd\(previa,[^;]*pagina\?\.titulo/);
  assert.match(js, /tituloVisible = \(\) => tituloValido\(inputTitulo\.value\) \?\? pagina\?\.titulo/);
});

test("citas: un clic con Ctrl, Cmd, Mayús o Alt conserva lo que hace el navegador", () => {
  assert.match(leer("src/scripts/prose.ts"), /if \(e\.ctrlKey \|\| e\.metaKey \|\| e\.shiftKey \|\| e\.altKey\) return;[^\n]*\n\s*if \(modoVista\(innerWidth\) === "hoja"/);
});

test("estilos: barras de la wiki sin JS, panel de Ajustes en móvil y foco de Novedades", () => {
  const pagina = leer("src/styles/pagina.css");
  assert.match(pagina, /\[data-js\] \.doc\.doc-wiki > \.barra-caja \{ display: none; \}/);
  assert.match(pagina, /:not\(\[data-js\]\) \.doc\.doc-wiki > \.barra-caja \{[^}]*display: block/);
  assert.match(leer("src/styles/riel.css"), /max-height: calc\(100dvh - var\(--cabecera-fondo, 67px\) - 16px\);\n\s*overflow-y: auto;/);
  assert.match(leer("src/styles/tablero.css"), /\.tb-nov-enlace:focus-visible \{[^}]*outline-offset: -\d/);
});
