// Ola 4 · Topes de la lista de materiales: un CSV pequeño no puede agotar el navegador ni el Worker, y una lista normal
// (aunque traiga separadores de sobra, como los de Excel) no se rechaza ni pierde columnas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import * as v from "../src/lib/visores.ts";
import { cabeBom, localizarBloques } from "../src/lib/bloques-md.ts";
import { crearRenderizador } from "../src/lib/hardware-md.ts";

const CAB = "referencia,descripcion,cantidad";
const filas = (n, resto = "") => Array.from({ length: n }, (_, i) => `R${i},a,1${resto}`).join("\n");
const nombres = (n) => Array.from({ length: n }, (_, i) => `,c${i}`).join("");
// Margen amplio para máquinas lentas: sin topes, estos casos tardan muchos segundos o agotan la memoria.
const rapido = (fn) => {
  const t = performance.now();
  const r = fn();
  const ms = performance.now() - t;
  assert.ok(ms < 2000, `tardó ${Math.round(ms)} ms`);
  return r;
};

test("bom: columnas vacías × registros vacíos no se multiplican (navegador y Worker)", () => {
  const csv = `${CAB}${",".repeat(60_000)}\nR1,a,1\n${",\n".repeat(30_000)}`;
  const r = rapido(() => v.parsearBom(csv));
  assert.equal(r.ok, true, "sin datos en esas columnas, la lista sigue siendo válida");
  assert.deepEqual([r.bom.filas.length, r.bom.extras], [1, []]);
  assert.equal(rapido(() => localizarBloques(`\`\`\`bom\n${csv.trimEnd()}\n\`\`\`\n`)).length, 1);
});

test("bom: una sola fila ancha no ensancha todas las demás hasta millones de celdas", () => {
  const casos = {
    "cabeceras con nombre": `${CAB}${",x".repeat(20_000)}\n${filas(500)}`,
    "celdas sin cabecera": `${CAB}\n${filas(499)}\nR,a,1${",x".repeat(20_000)}`,
    "datos repartidos en diagonal": `${CAB}\n${Array.from({ length: 300 }, (_, i) => `R${i},a,1${",".repeat(i + 1)}x`).join("\n")}`,
  };
  for (const [nombre, csv] of Object.entries(casos)) {
    const r = rapido(() => v.parsearBom(csv));
    assert.equal(r.ok, false, nombre);
    assert.match(r.error, /como máximo 100 columnas/, nombre);
    assert.equal(localizarBloques(`\`\`\`bom\n${csv}\n\`\`\`\n`).length, 0, "se queda a la vista como código");
  }
});

test("bom: columnas en el límite; la de costo cuenta aunque no venga, así lo importado siempre se vuelve a leer", () => {
  assert.equal(v.MAX_COLUMNAS_BOM, 100);
  const r = v.parsearBom(`${CAB}${nombres(96)}\nR1,a,1\n`);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.bom.extras.length, 96);
  assert.deepEqual(localizarBloques(v.bloqueBom(r.bom))[0].datos, r.bom);
  assert.match(v.parsearBom(`${CAB}${nombres(97)}\nR1,a,1\n`).error, /100 columnas \(tiene 101\)/);
  assert.match(v.parsearBom(`${CAB},proveedor,enlace${nombres(95)}\nR1,a,1\n`).error, /100 columnas \(tiene 101\)/);
});

test("bom: celdas en el límite: 500 filas × 40 columnas vale; una columna más avisa y dice qué hacer", () => {
  assert.equal(v.MAX_CELDAS_BOM, 20_000);
  const r = v.parsearBom(`${CAB}${nombres(36)}\n${filas(500)}\n`);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual([r.bom.filas.length, r.bom.extras.length], [500, 36]);
  assert.match(v.parsearBom(`${CAB}${nombres(37)}\n${filas(500)}\n`).error, /500 filas por 41 columnas.*Quita columnas/);
});

test("bom: las filas en blanco no cuentan; 501 con datos sí, aunque estén separadas", () => {
  assert.equal(v.parsearBom(`${CAB}\n${filas(500).replaceAll("\n", "\n\n,,\n")}\n\n`).bom.filas.length, 500);
  assert.match(v.parsearBom(`${CAB}\n${filas(501).replaceAll("\n", "\n\n")}`).error, /500 filas/);
});

test("bom: separadores de sobra de una hoja de cálculo no son columnas, y la que sí trae un dato conserva su sitio", () => {
  const cola = ";".repeat(1000);
  const r = v.parsearBom(`referencia;descripcion;cantidad;MPN${cola}\nR1;a;1;X${cola}\nR2;b;1;Y;;suelta${cola}\n`);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.bom.extras, ["MPN", "Columna 6"]);
  assert.deepEqual(r.bom.filas.map((f) => f.extras), [["X", ""], ["Y", "suelta"]]);
});

test("bom: el tope es de toda la página: muchas listas válidas no suman millones de celdas; la que no cabe se ve como código", () => {
  const { html } = crearRenderizador(new JSDOM("").window, { proyecto: "uuv" });
  const celdas = (s) => (s.match(/<t[dh]>/g) ?? []).length;
  // Las tres formas de llenar 200 KB: listas en el límite, medianas y mínimas.
  const formas = { "en el límite": `${CAB}${nombres(36)}\n${filas(500)}`, medianas: `${CAB}${nombres(10)}\n${filas(100)}`, "mínimas": "ref,value,qty\na,,1" };
  for (const [nombre, csv] of Object.entries(formas)) {
    const bloque = `\`\`\`bom\n${csv}\n\`\`\`\n`;
    const veces = Math.floor((200 * 1024) / bloque.length);
    const md = bloque.repeat(veces);
    const tablas = rapido(() => localizarBloques(md));
    const total = tablas.reduce((n, x) => n + v.celdasTablaBom(x.datos), 0);
    assert.ok(tablas.length >= 1 && tablas.length < veces, `${nombre}: ${tablas.length} de ${veces}`);
    assert.ok(total <= v.MAX_CELDAS_BOM_PAGINA, `${nombre}: ${total}`);
    if (nombre !== "medianas") continue;
    const salida = html(md);
    assert.equal(celdas(salida), total, "se cuentan las celdas que de verdad se dibujan");
    assert.equal((salida.match(/<code class="language-bom">/g) ?? []).length, veces - tablas.length, "las demás siguen a la vista");
  }
});

test("bom: una lista en el límite siempre cabe; tras una que no cabe, otra pequeña y los demás bloques se siguen viendo", () => {
  const grande = `\`\`\`bom\n${CAB}${nombres(36)}\n${filas(500)}\n\`\`\`\n`;
  const ancha = `\`\`\`bom\n${CAB}${nombres(96)}\n${filas(200)}\n\`\`\`\n`;
  const chica = `\`\`\`bom\n${CAB}\nR1,a,1\n\`\`\`\n`;
  const pdf = "```pdf\narchivo: 0b0e7a52-7c1f-4c1e-9d5e-1a2b3c4d5e6f\n```\n";
  assert.equal(localizarBloques(grande).length, 1);
  assert.equal(localizarBloques(ancha).length, 1);
  assert.deepEqual(localizarBloques(`${grande}\n${grande}\n${chica}\n${pdf}`).map((x) => [x.tipo, x.datos.filas?.length]), [["bom", 500], ["bom", 1], ["pdf", undefined]]);
  const lista = v.parsearBom(`${CAB}${nombres(36)}\n${filas(500)}`).bom;
  assert.deepEqual([cabeBom("", lista), cabeBom(chica, lista), cabeBom(grande, lista)], [true, true, false]);
});
