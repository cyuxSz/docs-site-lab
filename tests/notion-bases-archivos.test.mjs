// Importador de Notion (tools/importar-notion.mjs): propiedades y CSV de las bases de datos, y archivos que se descargan.
// Ninguna prueba sale a la red: la API de Notion, el DNS y las descargas van inyectados.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync, deflateSync } from "node:zlib";
import { leerZip } from "../src/lib/importar-zip.ts";
import { analizar } from "../src/lib/importar-plan.ts";
import { csvDeBase, exportarNotion, main, pedirImagenFijada, valorPropiedad } from "../tools/importar-notion.mjs";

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

// ---------- archivos ----------

const S3 = "https://archivos.example/firmado";
const FIRMA = "?X-Amz-Signature=clave-secreta";
const alojado = (nombre, extra = {}) => ({ type: "file", name: nombre, file: { url: `${S3}/${encodeURIComponent(nombre)}${FIRMA}` }, ...extra });
const PDF = new TextEncoder().encode("%PDF-1.7\ncontenido");
const publico = async () => [{ address: "93.184.216.34", family: 4 }];
// Descargas falsas: `respuestas[nombre]` es una Response (o una función que la crea).
const descargas = (respuestas, pedidas = []) => async (url, opciones) => {
  const nombre = decodeURIComponent(new URL(url).pathname.split("/").pop());
  pedidas.push({ nombre, maximo: opciones.maximo });
  return respuestas[nombre]?.() ?? new Response("no", { status: 403 });
};
const archivoOk = (bytes = PDF, headers = {}) => () => new Response(bytes, { status: 200, headers });

test("los PDF y archivos de Notion se descargan, se enlazan y el importador del portal los sube", async (t) => {
  const dir = carpeta(t);
  const filas = [pagina(P1, "Placa", { Planos: { type: "files", files: [alojado("caja.step"), { type: "external", name: "https://ejemplo.org/guia", external: { url: "https://ejemplo.org/guia" } }] } })];
  const bloques = { [P1]: [
    { id: "a", type: "pdf", pdf: alojado("Hoja de datos.pdf", { caption: [rt("Hoja del regulador")] }) },
    { id: "b", type: "toggle", toggle: { rich_text: [] }, has_children: false, children: [{ id: "c", type: "file", file: alojado("../../fuera.csv") }] },
  ] };
  const pedidas = [];
  const pedirImagenFn = descargas({ "caja.step": archivoOk(), "Hoja de datos.pdf": archivoOk(), "../../fuera.csv": archivoOk(), "fuera.csv": archivoOk() }, pedidas);
  const res = await exportarNotion({ dbs: [DB], token: TOKEN, rutaZip: join(dir, "i.zip"), fetchFn: api({ filas, bloques }), resolverFn: publico, pedirImagenFn });
  assert.deepEqual(res.faltantes, []);
  assert.deepEqual(res.adjuntos.map((a) => a.ruta), ["archivos/caja.step", "archivos/Hoja-de-datos.pdf", "archivos/fuera.csv"]);
  assert.ok(pedidas.every((p) => p.maximo === 50 * 1024 * 1024), "con el tope del portal para cada tipo");
  const md = res.paginas[0].md;
  assert.ok(md.includes("| Planos | [caja.step](../archivos/caja.step), [guia](https://ejemplo.org/guia) |"), md);
  assert.ok(md.includes("[Hoja del regulador](../archivos/Hoja-de-datos.pdf)"), md);
  assert.ok(!md.includes("Signature"), "la dirección firmada no se publica");

  const leido = await leerZip(new Uint8Array(readFileSync(join(dir, "i.zip"))), await import("../public/vendor/fflate/fflate.js"));
  const plan = analizar({ entradas: leido.entradas, existentes: [], avisos: leido.avisos });
  assert.deepEqual(plan.avisos, []);
  assert.deepEqual(plan.imagenes.map((i) => i.nombre).sort(), ["Hoja-de-datos.pdf", "caja.step", "fuera.csv", "inventario.csv"]);
});

test("lo que no se puede traer se lista con su motivo y enlaza a la página de Notion, nunca a la dirección firmada", async (t) => {
  const dir = carpeta(t);
  const nombres = ["video.mp4", "vencido.pdf", "login.pdf", "roto.pdf", "vacio.csv", "enorme.pdf"];
  const bloques = { [P1]: nombres.map((n, i) => ({ id: `b${i}`, type: n.endsWith("mp4") ? "video" : "file", [n.endsWith("mp4") ? "video" : "file"]: alojado(n) })) };
  const pedirImagenFn = descargas({
    "login.pdf": archivoOk("<html>", { "content-type": "text/html; charset=utf-8" }),
    "roto.pdf": archivoOk("no soy un pdf"),
    "vacio.csv": archivoOk(new Uint8Array(0)),
    "enorme.pdf": archivoOk(PDF, { "content-length": String(51 * 1024 * 1024) }),
  });
  const salida = [];
  const errores = [];
  const codigo = await main(["--pagina", P1, "--salida", dir], {
    env: { NOTION_TOKEN: TOKEN }, stdout: (s) => salida.push(s), stderr: (s) => errores.push(s),
    fetchFn: api({ paginas: [pagina(P1, "Pruebas")], bloques }), resolverFn: publico, pedirImagenFn,
  });
  assert.equal(codigo, 0);
  assert.deepEqual(errores, [
    "Faltan 6 archivo(s). Descárgalos a mano desde Notion:",
    "  - «video.mp4» en «Pruebas»: el portal no admite este tipo de archivo",
    "  - «vencido.pdf» en «Pruebas»: la descarga respondió 403",
    "  - «login.pdf» en «Pruebas»: en su lugar llegó una página web",
    "  - «roto.pdf» en «Pruebas»: no es un PDF válido",
    "  - «vacio.csv» en «Pruebas»: está vacío",
    "  - «enorme.pdf» en «Pruebas»: pasa de 50 MB",
  ]);
  const md = readFileSync(join(dir, "pruebas.md"), "utf8");
  assert.equal(md.match(/\]\(https:\/\/www\.notion\.so\/1{32}\) \(sigue en Notion\)/g).length, 6, md);
  assert.ok(!/Signature|archivos\.example/.test(md + salida.join() + errores.join()));
  assert.ok(!existsSync(join(dir, "archivos")));
});

test("una dirección interna no se pide, --seco y --sin-archivos no descargan y lo que no cabe en el .zip se lista", async (t) => {
  const dir = carpeta(t);
  const base = { paginas: [P1], token: TOKEN, resolverFn: publico };
  const montar = (bloque) => api({ paginas: [pagina(P1, "Placa")], bloques: { [P1]: [].concat(bloque).map((f, i) => ({ id: `b${i}`, type: "file", file: f })) } });
  const pedidas = [];
  const pedirImagenFn = descargas({ "a.pdf": archivoOk(), "b.pdf": archivoOk() }, pedidas);

  const interna = await exportarNotion({ ...base, salidaDir: dir, pedirImagenFn, fetchFn: montar({ type: "external", name: "a.pdf", external: { url: "http://169.254.169.254/a.pdf" } }) });
  assert.deepEqual(interna.faltantes, [{ pagina: "Placa", nombre: "a.pdf", motivo: "su dirección no está permitida" }]);
  assert.equal((await exportarNotion({ ...base, seco: true, pedirImagenFn, fetchFn: montar(alojado("a.pdf")) })).adjuntos.length, 0);
  assert.equal((await exportarNotion({ ...base, salidaDir: dir, descargarArchivos: false, pedirImagenFn, fetchFn: montar(alojado("a.pdf")) })).faltantes.length, 1);
  assert.deepEqual(pedidas, []);

  const grande = new Uint8Array(30 * 1024 * 1024);
  grande.set(PDF);
  const lleno = await exportarNotion({ ...base, rutaZip: join(dir, "i.zip"), fetchFn: montar([alojado("a.pdf"), alojado("b.pdf")]), pedirImagenFn: descargas({ "a.pdf": archivoOk(grande), "b.pdf": archivoOk(grande) }) });
  assert.deepEqual(lleno.adjuntos.map((a) => a.ruta), ["archivos/a.pdf"]);
  assert.deepEqual(lleno.faltantes.map((f) => [f.nombre, f.motivo]), [["b.pdf", "no cabe en el .zip; usa --salida"]]);
  assert.ok(existsSync(join(dir, "i.zip")));
});

test("un archivo puede pasar de los 10 MB de una imagen, pero no de su propio tope", async (t) => {
  const servidor = createServer((_req, res) => res.end(Buffer.alloc(11 * 1024 * 1024)));
  await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
  t.after(() => servidor.close());
  const pedir = (maximo) => pedirImagenFijada(`http://notion.invalid:${servidor.address().port}/a.pdf`, { direcciones: [{ address: "127.0.0.1", family: 4 }], maximo }).then((r) => r.arrayBuffer());
  assert.equal((await pedir(12 * 1024 * 1024)).byteLength, 11 * 1024 * 1024);
  await assert.rejects(pedir(undefined), { code: "IMAGEN_GRANDE" });
});

test("csvDeBase: tampoco hay fórmulas si la hoja separa con «;» y parte la celda", () => {
  const nota = (t) => csvDeBase({ properties: { Nota: { type: "rich_text" } } }, [{ properties: { Nota: { type: "rich_text", rich_text: [rt(t)] } } }]).split("\r\n").slice(1).join("\r\n");
  assert.equal(nota("x;=1+1; +2;y"), `"x;'=1+1;' +2;y"\r\n`);
  assert.equal(nota("x\n=1+1\t@a"), `"x\n'=1+1\t'@a"\r\n`);
  assert.equal(nota("a;b = c - d"), '"a;b = c - d"\r\n');
});

test("una descarga que no deja de gotear o un DNS que no responde se cortan al cumplirse el plazo", { timeout: 20_000 }, async (t) => {
  let abiertas = 0;
  const servidor = createServer((_req, res) => {
    abiertas++;
    res.writeHead(200, { "content-type": "application/pdf" });
    const goteo = setInterval(() => res.write("%PDF-"), 20);
    res.on("close", () => { clearInterval(goteo); abiertas--; });
  });
  await new Promise((listo) => servidor.listen(0, "127.0.0.1", listo));
  t.after(() => { servidor.closeAllConnections(); servidor.close(); });
  const { port } = servidor.address();
  const gotear = (_url, opciones) => pedirImagenFijada(`http://goteo.example:${port}/a.pdf`, { ...opciones, direcciones: [{ address: "127.0.0.1", family: 4 }] });
  const fila = pagina(P1, "Placa", { Hoja: { type: "files", files: [alojado("a.pdf")] } });
  for (const red of [{ resolverFn: publico, pedirImagenFn: gotear }, { resolverFn: () => new Promise(() => {}), pedirImagenFn: gotear }]) {
    const res = await exportarNotion({ dbs: [DB], token: TOKEN, salidaDir: carpeta(t), fetchFn: api({ filas: [fila] }), plazoDescargaMs: 300, ...red });
    assert.deepEqual(res.faltantes.map((f) => f.motivo), ["la descarga tardó demasiado"]);
  }
  for (let i = 0; abiertas && i < 50; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(abiertas, 0, "la conexión queda cerrada");
});

test("csvDeBase: un número de una fórmula o de un rollup sigue siendo número", () => {
  const num = { type: "number", number: -5 };
  const csv = csvDeBase({ properties: { F: { type: "formula" }, R: { type: "rollup" }, T: { type: "formula" } } }, [
    { properties: { F: { type: "formula", formula: num }, R: { type: "rollup", rollup: num }, T: { type: "formula", formula: { type: "string", string: "-5" } } } },
  ]);
  assert.equal(csv.split("\r\n")[1], '"-5","-5","\'-5"');
});

test("una página pedida suelta que también es fila de la base conserva el enlace a su CSV", async () => {
  const fila = pagina(P1, "Placa");
  const res = await exportarNotion({ paginas: [P1], dbs: [DB], token: TOKEN, seco: true, fetchFn: api({ paginas: [fila], filas: [fila] }) });
  assert.equal(res.paginas.length, 1);
  assert.match(res.paginas[0].md, /Base de datos: \[Inventario \(CSV\)\]/);
});

test("un archivo externo con nombre sin extensión se descarga si la dirección la dice", async (t) => {
  const dir = carpeta(t);
  const externo = { type: "external", name: "Hoja de datos", external: { url: "https://ejemplo.org/hoja.pdf" } };
  const filas = [pagina(P1, "Placa", { Planos: { type: "files", files: [externo] } })];
  const res = await exportarNotion({ dbs: [DB], token: TOKEN, salidaDir: dir, fetchFn: api({ filas }), resolverFn: publico, pedirImagenFn: descargas({ "hoja.pdf": archivoOk() }) });
  assert.deepEqual(res.adjuntos.map((a) => a.ruta), ["archivos/Hoja-de-datos.pdf"]);
});

test("una descarga con «deflate» crudo también usa el tope de su tipo, no el de las imágenes", async (t) => {
  const datos = Buffer.alloc(11 * 1024 * 1024, "%PDF-1.7 ");
  const servidor = createServer((_req, res) => { res.setHeader("content-encoding", "deflate"); res.end(deflateRawSync(datos)); });
  await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
  t.after(() => servidor.close());
  const res = await pedirImagenFijada(`http://notion.invalid:${servidor.address().port}/a.pdf`, { direcciones: [{ address: "127.0.0.1", family: 4 }], maximo: 50 * 1024 * 1024 });
  assert.equal((await res.arrayBuffer()).byteLength, datos.length);
});

test("un «deflate» que podría ser zlib o crudo también usa el tope de su tipo", async (t) => {
  const datos = Buffer.alloc(11 * 1024 * 1024, "%PDF-1.7 ");
  // Zlib cuyo primer bloque va almacenado con 0xfffe bytes: esos cinco primeros bytes también valen como DEFLATE crudo.
  const cuerpo = Buffer.concat([Buffer.from("780100feff0100", "hex"), datos.subarray(0, 0xfffe), deflateRawSync(datos.subarray(0xfffe)), deflateSync(datos).subarray(-4)]);
  assert.equal(cuerpo.readUInt16LE(1) ^ cuerpo.readUInt16LE(3), 0xffff);
  const servidor = createServer((_req, res) => { res.setHeader("content-encoding", "deflate"); res.end(cuerpo); });
  await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
  t.after(() => servidor.close());
  const bajar = async (extra) => {
    const res = await pedirImagenFijada(`http://notion.invalid:${servidor.address().port}/a.pdf`, { direcciones: [{ address: "127.0.0.1", family: 4 }], ...extra });
    return Buffer.from(await res.arrayBuffer());
  };
  assert.ok((await bajar({ maximo: 50 * 1024 * 1024 })).equals(datos));
  await assert.rejects(bajar(), { code: "IMAGEN_GRANDE" });
});
