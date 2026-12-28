// La página no se reacomoda mientras carga: letras de respaldo con las medidas de las del portal y huecos reservados.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const leer = (r) => readFileSync(new URL(`../${r}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const letras = leer("src/styles/letras-respaldo.css");
const global = leer("src/styles/global.css");

test("cada familia del portal tiene su letra de respaldo ajustada, justo detrás de la principal", () => {
  for (const n of ["Nunito", "Raleway", "Urbanist"]) {
    assert.match(global, new RegExp(`"${n} Variable", "${n} Respaldo",`), n);
    const caras = letras.split("\n").filter((l) => l.startsWith("@font-face") && l.includes(`"${n} Respaldo"`));
    assert.ok(caras.length > 0, n);
    for (const c of caras) {
      assert.match(c, /src: local\(/, "solo letras del sistema: nada que descargar");
      assert.doesNotMatch(c, /url\(/);
      for (const p of ["size-adjust", "ascent-override", "descent-override"]) assert.ok(c.includes(`${p}:`), `${n}: ${p}`);
    }
  }
  assert.match(leer("src/layouts/Base.astro"), /import "\.\.\/styles\/letras-respaldo\.css";/);
});

test("hardware y grafo reservan su alto mientras cargan", () => {
  assert.match(global, /#contenido:has\(> \.hw-estado\) \{ min-height: 100vh; \}/);
  assert.match(leer("src/components/RoboticsGraph.tsx"), /data-cargando=\{!data && !error \? "" : undefined\}/, "sin datos y sin error: al fallar no queda el hueco");
  assert.match(leer("src/components/RoboticsGraph.css"), /\[data-cargando\] \.rg-toolbar \{ min-height: \d+px/);
});
