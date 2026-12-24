// Importador de Notion (tools/importar-notion.mjs): propiedades y CSV de las bases de datos, y archivos que se descargan.
// Ninguna prueba sale a la red: la API de Notion, el DNS y las descargas van inyectados.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { leerZip } from "../src/lib/importar-zip.ts";
import { analizar } from "../src/lib/importar-plan.ts";
import { csvDeBase, exportarNotion, main, valorPropiedad } from "../tools/importar-notion.mjs";

const TOKEN = "secret_TokenDePruebaQueNoSeFiltra123456";
const DB = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const OTRA_DB = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
const P1 = "11111111-1111-1111-1111-111111111111";
const P2 = "22222222-2222-2222-2222-222222222222";
const FUERA = "33333333-3333-3333-3333-333333333333";
const API = "https://api.notion.com/v1";

const rt = (texto) => ({ type: "text", plain_text: texto, href: null, annotations: {}, text: { content: texto, link: null } });
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const lista = (results) => ({ object: "list", results, next_cursor: null, has_more: false });
const pagina = (id, titulo, properties = {}) => ({ object: "page", id, url: `https://www.notion.so/${id.replace(/-/g, "")}`, properties: { ...properties, Nombre: { type: "title", title: [rt(titulo)] } } });

// API falsa: `bloques[id]` son los hijos de cada página y `filas`, las páginas de la base DB.
function api({ paginas = [], filas = [], bloques = {} }) {
  return async (url) => {
    const u = String(url);
    for (const p of paginas) if (u === `${API}/pages/${p.id}`) return json(p);
    if (u === `${API}/databases/${DB}`) return json({ object: "database", id: DB, title: [rt("Inventario")], properties: { Estado: { type: "status" }, Nombre: { type: "title" } } });
    if (u === `${API}/databases/${DB}/query`) return json(lista(filas));
    const m = /\/blocks\/([^/]+)\/children/.exec(u);
    if (m) return json(lista(bloques[m[1]] ?? []));
    return json({ message: `No mockeado: ${u}` }, 404);
  };
}
function carpeta(t) {
  const dir = mkdtempSync(join(tmpdir(), "notion-bases-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("valorPropiedad: cada tipo de Notion da un texto legible y uno desconocido da null", () => {
  const titulos = new Map([[P1, "Placa de potencia"]]);
  for (const [prop, esperado] of [
    [{ type: "number", number: 0 }, "0"],
    [{ type: "number", number: null }, ""],
    [{ type: "status", status: { name: "Rota" } }, "Rota"],
    [{ type: "select", select: null }, ""],
    [{ type: "multi_select", multi_select: [{ name: "5V" }, { name: "SMD" }] }, "5V, SMD"],
    [{ type: "date", date: { start: "2026-01-02", end: "2026-01-05" } }, "2026-01-02 a 2026-01-05"],
    [{ type: "checkbox", checkbox: true }, "Sí"],
    [{ type: "people", people: [{ name: "Ana", person: { email: "ana@example.com" } }] }, "Ana"],
    [{ type: "unique_id", unique_id: { prefix: "PCB", number: 7 } }, "PCB-7"],
    [{ type: "formula", formula: { type: "number", number: 12.5 } }, "12.5"],
    [{ type: "rollup", rollup: { type: "array", array: [{ type: "select", select: { name: "A" } }, { type: "number", number: 2 }] } }, "A, 2"],
    [{ type: "relation", relation: [{ id: P1 }, { id: FUERA }] }, `Placa de potencia, https://www.notion.so/${FUERA.replace(/-/g, "")}`],
    [{ type: "tipo_nuevo", tipo_nuevo: {} }, null],
  ]) assert.equal(valorPropiedad(prop, titulos), esperado, prop.type);
});

test("csvDeBase: título primero, celdas entre comillas y sin fórmulas de hoja de cálculo", () => {
  const csv = csvDeBase({ properties: { Precio: { type: "number" }, Nota: { type: "rich_text" }, Nombre: { type: "title" } } }, [
    pagina(P1, 'Placa "A"', { Precio: { type: "number", number: -3 }, Nota: { type: "rich_text", rich_text: [rt("=1+1")] } }),
  ]);
  assert.equal(csv, '\ufeff"Nombre","Precio","Nota"\r\n"Placa ""A""","-3","\'=1+1"\r\n');
});

test("una base conserva las propiedades en cada página y su CSV, y el importador del portal sube el CSV", async (t) => {
  const dir = carpeta(t);
  const filas = [
    pagina(P1, "Placa de potencia", { Estado: { type: "status", status: { name: "En uso" } }, Precio: { type: "number", number: 120.5 }, "A|B": { type: "rich_text", rich_text: [rt("uno | dos\ntres")] }, Vacía: { type: "url", url: null } }),
    pagina(P2, "Sensor", { Raro: { type: "tipo_nuevo", tipo_nuevo: {} } }),
  ];
  const res = await exportarNotion({ dbs: [DB], token: TOKEN, rutaZip: join(dir, "i.zip"), fetchFn: api({ filas }) });
  const [placa, sensor] = res.paginas.map((p) => p.md);
  assert.match(placa, /# Placa de potencia\n\n\| Propiedad \| Valor \|\n\| --- \| --- \|\n\| Estado \| En uso \|\n\| Precio \| 120\.5 \|\n\| A\\\|B \| uno \\\| dos tres \|\n\nBase de datos: \[Inventario \(CSV\)\]\(\.\.\/inventario\.csv\)/);
  assert.ok(!placa.includes("Vacía"), "las vacías no ocupan una fila");
  assert.ok(!sensor.includes("| Propiedad |"), "sin valores no hay tabla");
  assert.ok(res.avisos.some((a) => /no se pudo leer.*Raro/i.test(a)), res.avisos.join("; "));

  const leido = await leerZip(new Uint8Array(readFileSync(join(dir, "i.zip"))), await import("../public/vendor/fflate/fflate.js"));
  const plan = analizar({ entradas: leido.entradas, existentes: [], avisos: leido.avisos });
  assert.deepEqual(plan.avisos, []);
  assert.deepEqual(plan.imagenes.map((i) => i.nombre), ["inventario.csv"]);
  assert.match(new TextDecoder().decode(plan.imagenes[0].bytes), /"Placa de potencia","En uso","120\.5"/);
});

test("una base dentro de una página enlaza a su CSV si se exportó; si no, se avisa de cómo traerla", async () => {
  const bloques = { [P1]: [{ id: DB, type: "child_database", child_database: { title: "Inventario" } }, { id: OTRA_DB, type: "child_database", child_database: { title: "Compras" } }] };
  const res = await exportarNotion({ paginas: [P1], dbs: [DB], token: TOKEN, seco: true, fetchFn: api({ paginas: [pagina(P1, "Taller")], bloques }) });
  assert.ok(res.paginas[0].md.includes("- Base de datos: [Inventario](inventario.csv)"), res.paginas[0].md);
  assert.deepEqual(res.avisos, [`La base «Compras» de «Taller» no se exportó: añade --db ${OTRA_DB}.`]);
});
