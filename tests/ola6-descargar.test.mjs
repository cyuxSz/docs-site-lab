// Ola 6 · Descargar una disciplina en .zip y volver a importarla. Las API son las de verdad (hardware-core y archivos-core) en
// memoria; el .zip lo lee el importador del portal con el fflate que se sirve al navegador.
// Casos trampa: página vacía, título distinto del encabezado, cabecera propia, código que parece un enlace, bloques con
// adjunto, adjunto que falta o llega cortado, papelera, proyecto restringido, cambio de cuenta y más páginas de las que admite.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { almacenMemoria } from "./fixtures/almacen-memoria.mjs";
import { DEMO } from "./fixtures/acceso-demo.mjs";
import { crearHandler as crearHardware } from "../lib/hardware-core.mjs";
import { crearHandler as crearArchivos } from "../lib/archivos-core.mjs";
import { adjuntosDePagina, crearDescarga, mdParaZip, nombrePagina } from "../src/lib/exportar-zip.ts";
import { leerZip } from "../src/lib/importar-zip.ts";
import { analizar } from "../src/lib/importar-plan.ts";
import { crearImportacion } from "../src/lib/importar-cola.ts";
import * as fflate from "../public/vendor/fflate/fflate.js";

const SECRET = "s".repeat(40);
const ORIGIN = "https://docs.example";
const PROYECTOS = ["uuv", "vacio", "restringido-demo"].map((id) => ({ id, disciplinas: { electronica: { plantilla: "x", editores: ["edi"] } } }));
const FOTO = "3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a90";
const PDF = "7a1c2d3e-4f50-4a61-9b72-8c9d0e1f2a3b";
const PLANO = "11111111-2222-4333-8444-555555555555";
const BORRADO = "99999999-2222-4333-8444-555555555555";
const url = (id, p = "uuv") => `/api/archivos/?proyecto=${p}&id=${id}`;
const cookie = (login) => {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`)}`;
};

function portal() {
  const redis = almacenMemoria();
  const objetos = new Map();
  const blob = {
    subir: async (k, s) => void objetos.set(k, new Uint8Array(await new Response(s).arrayBuffer())),
    leer: async (k) => (objetos.has(k) ? { stream: new Response(objetos.get(k)).body, size: objetos.get(k).length } : null),
    borrar: async (k) => void objetos.delete(k),
  };
  const comun = { env: { SESSION_SECRET: SECRET }, redis, proyectos: PROYECTOS, restringidos: DEMO };
  const hardware = crearHardware({ ...comun, plantillas: { x: [] } });
  const archivos = crearArchivos({ ...comun, blob });
  const pedidos = [];
  const fetchDe = (login) => async (ruta, init = {}) => {
    pedidos.push(ruta);
    const u = new URL(ruta, ORIGIN);
    const headers = new Headers(init.headers);
    headers.set("cookie", cookie(typeof login === "function" ? login(ruta) : login));
    const metodo = init.method ?? "GET";
    let body;
    if (metodo !== "GET") {
      headers.set("origin", ORIGIN);
      body = typeof init.body === "string" ? init.body : new Uint8Array(init.body);
      if (typeof body !== "string") headers.set("content-length", String(body.length));
    }
    for (const k of [...redis.data.keys()]) if (/:rl:/.test(k)) redis.data.delete(k); // aquí no se prueba el límite
    return (u.pathname === "/api/archivos/" ? archivos : hardware)(new Request(u, { method: metodo, headers, body }));
  };
  const edi = fetchDe("edi");
  const escribir = (metodo, cuerpo, proyecto = "uuv") => edi("/api/hardware/", { method: metodo, headers: { "content-type": "application/json" }, body: JSON.stringify({ proyecto, disciplina: "electronica", ...cuerpo }) });
  return {
    redis, objetos, pedidos, fetchDe, escribir,
    async pagina(slug, titulo, md, proyecto) {
      assert.equal((await escribir("POST", { accion: "crear", pagina: slug, titulo }, proyecto)).status, 201);
      assert.equal((await escribir("PUT", { pagina: slug, md, version: 1 }, proyecto)).status, 200);
    },
    async archivo(id, nombre, bytes, proyecto = "uuv") {
      const q = new URLSearchParams({ proyecto, disciplina: "electronica", id, nombre });
      assert.equal((await edi(`/api/archivos/?${q}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: bytes })).status, 201);
    },
  };
}
const descarga = (p, login = "ana", extra = {}) => crearDescarga({ proyecto: "uuv", disciplina: "electronica", fetch: p.fetchDe(login), ...extra });
async function abrir(zip) {
  const r = await leerZip(new Uint8Array(await zip.datos.arrayBuffer()), fflate);
  assert.ok(r.ok, r.error);
  return r;
}
// Lee todas las entradas con el descompresor, sin pasar por el importador.
const crudo = async (zip) => fflate.unzipSync(new Uint8Array(await zip.datos.arrayBuffer()));
const manifiesto = async (zip) => JSON.parse(new TextDecoder().decode((await crudo(zip))["manifiesto.json"]));

const BYTES = { [FOTO]: Uint8Array.from({ length: 5000 }, (_, i) => i % 251), [PDF]: new TextEncoder().encode("%PDF-1.4 ñ"), [PLANO]: new Uint8Array([1, 2, 3]) };
const PAGINAS = [
  ["placa", "Placa de potencia", `# Placa de potencia\n\n![Vista](${url(FOTO)}) y [plano](${url(PLANO)}#page=2).\n\n\`\`\`pdf\narchivo: ${PDF}\ntitulo: Manual\n\`\`\`\n\nVer [conexiones](/uuv/electronica/?p=conexiones).\n\n\`\`\`sh\n# ![no](${url(FOTO)})\n\`\`\`\n`],
  ["conexiones", "Conexiones «A: B» \"x\" \\ fin", "Sin encabezado.\n\n- uno\n"],
  ["cabecera", "Otra", "---\ntitle: No es esto\n---\n\n# Dentro\n"],
  ["vacia", "Vacía", ""],
];
async function lleno() {
  const p = portal();
  for (const [slug, titulo, md] of PAGINAS) await p.pagina(slug, titulo, md);
  await p.archivo(FOTO, "vista.png", BYTES[FOTO]);
  await p.archivo(PDF, "manual.pdf", BYTES[PDF]);
  await p.archivo(PLANO, "placa.kicad_pcb", BYTES[PLANO]);
  return p;
}

test("ida y vuelta: al importar el .zip vuelven iguales el orden, los títulos, el texto y los adjuntos (también los de los bloques)", async () => {
  const p = await lleno();
  const d = descarga(p);
  const e = await d.ejecutar();
  assert.deepEqual([e.completa, e.fallos, e.paginas, e.adjuntos], [true, [], 4, 3]);
  const r = await abrir(await d.zip());
  const plan = analizar({ entradas: r.entradas, existentes: [], avisos: r.avisos });
  assert.deepEqual(plan.avisos, [], "el manifiesto se salta sin aviso");
  let n = 0;
  const imp = crearImportacion({ plan, proyecto: "vacio", disciplina: "electronica", fetch: p.fetchDe("edi"), esperar: async () => {}, uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` });
  const fin = await imp.ejecutar();
  assert.equal(fin.detenido, null);
  assert.ok(fin.paginas.every((x) => x.estado === "hecha"));
  const idNuevo = Object.fromEntries(fin.imagenes.map((i) => [i.nombre, i.id]));
  const nuevos = { [FOTO]: idNuevo["vista.png"], [PDF]: idNuevo["manual.pdf"], [PLANO]: idNuevo["placa.kicad_pcb"] };

  const get = async (ruta) => (await p.fetchDe("ana")(ruta)).json();
  const indice = (await get("/api/hardware/?proyecto=vacio&disciplina=electronica")).paginas;
  assert.deepEqual(indice.map((x) => x.titulo), PAGINAS.map((x) => x[1]), "títulos y orden");
  for (const [i, [, , md]] of PAGINAS.entries()) {
    const actual = (await get(`/api/hardware/?proyecto=vacio&disciplina=electronica&pagina=${indice[i].slug}`)).pagina.md;
    // Lo único que cambia es a qué copia apunta cada enlace; el ejemplo dentro del código no se toca.
    const esperado = md.split("```sh")[0]
      .replaceAll(url(FOTO), url(nuevos[FOTO], "vacio")).replaceAll(url(PLANO), url(nuevos[PLANO], "vacio")).replaceAll(PDF, nuevos[PDF])
      .replace("/uuv/electronica/?p=conexiones", `/vacio/electronica/?p=${indice[1].slug}`) + (md.includes("```sh") ? `\`\`\`sh${md.split("```sh")[1]}` : "");
    assert.equal(actual, esperado, indice[i].titulo);
  }
  for (const [viejo, nuevo] of Object.entries(nuevos)) {
    const bytes = new Uint8Array(await (await p.fetchDe("ana")(url(nuevo, "vacio"))).arrayBuffer());
    assert.deepEqual(bytes, BYTES[viejo]);
  }
});

test("el .zip lleva rutas relativas, CRC correctos y un manifiesto con los datos de cada página", async () => {
  const p = await lleno();
  const d = descarga(p, "ana", { ahora: () => new Date("2026-12-23T10:00:00Z") });
  await d.ejecutar();
  const zip = await d.zip();
  assert.equal(zip.nombre, "uuv-electronica-2026-12-23.zip");
  const { crc32 } = await import("node:zlib");
  const bytes = Buffer.from(await zip.datos.arrayBuffer());
  const archivos = await crudo(zip);
  for (let i = bytes.indexOf("PK\x01\x02", 0, "latin1"); i >= 0; i = bytes.indexOf("PK\x01\x02", i + 4, "latin1")) {
    const nombre = bytes.subarray(i + 46, i + 46 + bytes.readUInt16LE(i + 28)).toString();
    assert.equal(bytes.readUInt32LE(i + 16), crc32(archivos[nombre]), nombre);
  }
  assert.match(new TextDecoder().decode(archivos["01-placa.md"]), new RegExp(`!\\[Vista\\]\\(adjuntos/${FOTO}/vista\\.png\\)[^]*\\]\\(02-conexiones\\.md\\)`));
  const m = await manifiesto(zip);
  assert.equal(m.completo, true);
  const { fecha, ...primera } = m.paginas[0];
  assert.deepEqual(primera, { id: "placa", titulo: "Placa de potencia", estado: "sin-auditar", revision: 2, autor: "edi", archivo: "01-placa.md" });
  assert.ok(Date.parse(fecha) > 0);
});

test("sin papelera: ni la página borrada ni el adjunto que solo usaba ella salen en el .zip", async () => {
  const p = await lleno();
  await p.pagina("vieja", "Vieja", `![x](${url(BORRADO)})`);
  await p.archivo(BORRADO, "secreta.png", new Uint8Array([9]));
  assert.equal((await p.escribir("DELETE", { pagina: "vieja", version: 2 })).status, 200);
  const d = descarga(p, "edi");
  assert.equal((await d.ejecutar()).completa, true);
  assert.doesNotMatch(Object.keys(await crudo(await d.zip())).join(), /vieja|secreta/);
});

test("un adjunto que falta o llega cortado: se dice cuál, no se da por completa y reintentar pide solo lo que falta", async () => {
  const p = await lleno();
  const clave = [...p.objetos.keys()].find((k) => k.includes("vista.png"));
  const bueno = p.objetos.get(clave);
  p.objetos.set(clave, bueno.slice(0, 10)); // llega con menos bytes de los que dice su ficha
  const d = descarga(p);
  const e = await d.ejecutar();
  assert.equal(e.completa, false);
  assert.deepEqual(e.fallos.map((f) => [f.nombre, f.motivo]), [["vista.png (en «Placa de potencia»)", "llegó incompleto"]]);
  const parcial = await d.zip();
  assert.match(parcial.nombre, /-incompleto\.zip$/);
  const m = await manifiesto(parcial);
  assert.deepEqual([m.completo, m.faltan.length], [false, 1]);
  assert.ok(new TextDecoder().decode((await crudo(parcial))["01-placa.md"]).includes(url(FOTO)), "el enlace a lo que falta queda como estaba");

  p.objetos.set(clave, bueno);
  p.pedidos.length = 0;
  assert.equal((await d.ejecutar()).completa, true);
  assert.deepEqual(p.pedidos.filter((u) => /pagina=|&id=/.test(u)), [url(FOTO)]);
});

test("un adjunto borrado del portal que una página aún enlaza cuenta como fallo", async () => {
  const p = portal();
  await p.pagina("a", "A", `[x](${url(PDF)})`);
  const e = await descarga(p).ejecutar();
  assert.deepEqual([e.completa, e.fallos[0].motivo], [false, "ya no está en el portal"]);
});

test("proyecto restringido: el servidor lo niega y no hay páginas; sin sesión o con otra cuenta a mitad, se para y lo dice", async () => {
  const p = await lleno();
  await p.pagina("s", "Secreta", "x", "uuv");
  const r = crearDescarga({ proyecto: "restringido-demo", disciplina: "electronica", fetch: p.fetchDe("intruso") });
  const e = await r.ejecutar();
  assert.deepEqual([e.completa, e.paginas], [false, 0]);
  assert.match(e.detenida, /No tienes acceso/);
  const otra = descarga(p, (ruta) => (ruta.includes("pagina=conexiones") ? "bea" : "ana"));
  const o = await otra.ejecutar();
  assert.equal(o.completa, false);
  assert.match(o.detenida, /cambió de cuenta/);
});

test("sin red o cancelada: no queda completa y no lanza", async () => {
  const p = await lleno();
  const sinRed = crearDescarga({ proyecto: "uuv", disciplina: "electronica", fetch: async () => { throw new TypeError("red"); } });
  assert.match((await sinRed.ejecutar()).detenida, /No hay conexión/);
  const corte = new AbortController();
  const d = descarga(p, "ana", { alProgreso: () => corte.abort() });
  const e = await d.ejecutar(corte.signal);
  assert.deepEqual([e.completa, e.detenida], [false, "Descarga cancelada."]);
});

test("una página que falla no impide las demás, y un corte de red en una no se confunde con que no exista", async () => {
  const p = await lleno();
  const real = p.fetchDe("ana");
  const d = descarga(p, "ana", { fetch: async (u, i) => { if (u.includes("pagina=vacia")) throw new TypeError("red"); return real(u, i); } });
  const e = await d.ejecutar();
  assert.deepEqual([e.completa, e.paginas, e.fallos.map((f) => f.nombre)], [false, 3, ["Página «Vacía»"]]);
});

test("más páginas de las que «Importar» admite: se descargan todas y se avisa", async () => {
  const indice = Array.from({ length: 51 }, (_, i) => ({ slug: `p${i}`, titulo: `P${i}` }));
  const fetch = async (u) => {
    const slug = new URL(u, ORIGIN).searchParams.get("pagina");
    return Response.json(slug ? { yo: "ana", pagina: { slug, titulo: slug.toUpperCase(), md: "x", version: 1 } } : { yo: "ana", paginas: indice });
  };
  const d = crearDescarga({ proyecto: "uuv", disciplina: "electronica", fetch });
  assert.equal((await d.ejecutar()).completa, true);
  assert.match((await d.zip()).aviso, /más de 50 páginas/);
});

test("nombrePagina: el número conserva el orden y un slug que acaba como un identificador de Notion no se usa", () => {
  assert.equal(nombrePagina("placa", 0, 4), "01-placa.md");
  assert.equal(nombrePagina("placa", 9, 120), "010-placa.md");
  assert.equal(nombrePagina(`x-${"a".repeat(32)}`, 1, 4), "02-pagina.md");
});

test("enlaces por referencia: el adjunto va en el .zip y vuelve al importar; una nota al pie o el código no se tocan", async () => {
  const p = portal();
  const md = `# Placa\n\n![Vista][foto], [plano][p] y [otra][o].\n\n[foto]: ${url(FOTO)} "Vista"\n[p]: <${url(PLANO)}#page=2>\n[o]: /uuv/electronica/?p=otra\n[^1]: ${url(BORRADO)}\n\n\`\`\`sh\n[foto]: ${url(BORRADO)}\n\`\`\`\n`;
  await p.pagina("placa", "Placa", md);
  await p.pagina("otra", "Otra", "# Otra\n");
  await p.archivo(FOTO, "vista.png", BYTES[FOTO]);
  await p.archivo(PLANO, "placa.kicad_pcb", BYTES[PLANO]);
  const d = descarga(p);
  const e = await d.ejecutar();
  assert.deepEqual([e.completa, e.adjuntos], [true, 2]);
  const zip = await d.zip();
  const texto = new TextDecoder().decode((await crudo(zip))["01-placa.md"]);
  assert.ok(texto.includes(`[foto]: adjuntos/${FOTO}/vista.png "Vista"\n[p]: <adjuntos/${PLANO}/placa.kicad_pcb#page=2>\n[o]: 02-otra.md\n`), texto);
  const r = await abrir(zip);
  const plan = analizar({ entradas: r.entradas, existentes: [], avisos: r.avisos });
  assert.deepEqual(plan.avisos, []);
  let n = 0;
  const fin = await crearImportacion({ plan, proyecto: "vacio", disciplina: "electronica", fetch: p.fetchDe("edi"), esperar: async () => {}, uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` }).ejecutar();
  const id = Object.fromEntries(fin.imagenes.map((i) => [i.nombre, i.id]));
  const slug = fin.paginas[0].slug ?? "placa";
  const vuelta = (await (await p.fetchDe("ana")(`/api/hardware/?proyecto=vacio&disciplina=electronica&pagina=${slug}`)).json()).pagina.md;
  assert.equal(vuelta, md.replace(url(FOTO), url(id["vista.png"], "vacio")).replace(url(PLANO), url(id["placa.kicad_pcb"], "vacio")).replace("/uuv/electronica/", "/vacio/electronica/"));
});

test("páginas con saltos de Windows: el adjunto de un bloque se incluye y una cabecera propia no se pierde", async () => {
  const p = portal();
  const bloque = `# Placa\r\n\r\n\`\`\`pdf\r\narchivo: ${PDF}\r\ntitulo: Manual\r\n\`\`\`\r\n`;
  const cabecera = "---\r\ntitle: Otra\r\nnota: importante\r\n---\r\n\r\nTexto\r\n";
  assert.deepEqual(adjuntosDePagina(bloque, "uuv"), [PDF]);
  // Código sangrado justo después del cerco: es un ejemplo, no otro adjunto.
  assert.deepEqual(adjuntosDePagina(`${bloque}    archivo: ${PLANO}\r\n`, "uuv"), [PDF]);
  await p.archivo(PDF, "manual.pdf", BYTES[PDF]);
  const ctx = { proyecto: "uuv", disciplina: "electronica", rutas: new Map(), paginas: new Map() };
  assert.ok(mdParaZip({ titulo: "Otra", md: cabecera }, "otra.md", ctx).endsWith(`---\n\n${cabecera}`), "la cabecera del texto queda detrás de una propia");
});

test("descarga detenida: el manifiesto dice por qué y qué quedó pendiente", async () => {
  const p = await lleno();
  const corte = new AbortController();
  const d = descarga(p, "ana", { alProgreso: (x) => x.tipo === "adjunto" && x.n === 2 && corte.abort() });
  const e = await d.ejecutar(corte.signal);
  assert.deepEqual([e.paginas, e.adjuntos], [4, 1]);
  const m = await manifiesto(await d.zip());
  assert.deepEqual([m.completo, m.detenida, m.faltan.length], [false, "Descarga cancelada.", 2]);
  assert.ok(m.faltan.every((f) => f.motivo === "Descarga cancelada." && f.nombre.includes("Placa de potencia")));
  assert.equal(new Set(m.faltan.map((f) => f.id)).size, 2, "cada archivo pendiente se distingue por su identificador");
  const c2 = new AbortController();
  const d2 = descarga(p, "ana", { alProgreso: (x) => x.n === 2 && c2.abort() });
  await d2.ejecutar(c2.signal);
  const faltan = (await manifiesto(await d2.zip())).faltan.map((f) => f.nombre);
  assert.deepEqual(faltan.filter((f) => f.startsWith("Página")).length, 3);
});
