// Archivos sin usar: qué lista el servidor, qué deja borrar y el tope de espacio por proyecto. Con D1 de prueba, porque la
// búsqueda de usos es SQL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";
import { clienteD1 } from "../lib/almacen-d1.mjs";
import { crearHandler, DIAS_RECIENTE, MAX_PROYECTO_BYTES } from "../lib/archivos-core.mjs";
import { crearHandler as crearHardware } from "../lib/hardware-core.mjs";
import { mensajeError } from "../src/lib/hardware-editor.ts";
import { avisoSinUsar, notaSinUsar, SIN_COMPROBAR, tamanoLegible } from "../src/lib/sin-usar.ts";
import { crearRenderizador } from "../src/lib/hardware-md.ts";
import { CLAVE_PUBLICACION, consultaSoftware, crearLector, huella } from "../lib/archivos-software.mjs";
import { idsEnTexto, listaSoftware } from "../tools/archivos-software.mjs";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";

const SECRET = "s".repeat(40);
const ORIGIN = "https://docs.example";
const HOY = Date.parse("2026-11-20T12:00:00Z");
const DIA = 864e5;
const id = (n) => `3f2b8c1e-9a4d-4e7f-8b21-${String(n).padStart(12, "0")}`;
const [LIBRE, EN_PAGINA, EN_REVISION, EN_PAPELERA, RECIENTE, OTRO_PROYECTO, DE_MECANICA] = [1, 2, 3, 4, 5, 6, 7].map(id);
const PROYECTOS = [
  { id: "uuv", disciplinas: { electronica: { editores: ["edi"] }, mecanica: { editores: ["meca"] } } },
  { id: "usv", disciplinas: { electronica: { editores: ["edi"] } } },
];

const WIKI = { v: 1, desde: new Date(HOY - DIA).toISOString(), completa: true, archivos: [] };
async function montar({ alSubir, wiki = WIKI } = {}) {
  const DB = crearD1();
  const redis = clienteD1(DB);
  const objetos = new Set();
  const nube = { subir: async (c, s) => void (await new Response(s).arrayBuffer(), await alSubir?.(), objetos.add(c)), leer: async () => null, borrar: async (c) => void objetos.delete(c) };
  const h = crearHandler({ env: { SESSION_SECRET: SECRET, DB }, redis, blob: nube, proyectos: PROYECTOS, restringidos: {}, enlazadosSoftware: async () => wiki, ahora: () => HOY });
  const guardar = async (n, extra = {}) => {
    objetos.add(`o/${n}`);
    const meta = { nombre: "foto.png", tipo: "png", tamano: 2048, blobUrl: `o/${n}`, subidoPor: "edi", fecha: new Date(HOY - 30 * DIA).toISOString(), disciplina: "electronica", ...extra };
    await redis.exec([["HSET", "hw:arch:uuv", n, JSON.stringify(meta)]]);
  };
  for (const n of [LIBRE, EN_PAGINA, EN_REVISION, EN_PAPELERA, OTRO_PROYECTO]) await guardar(n);
  await guardar(RECIENTE, { fecha: new Date(HOY - (DIAS_RECIENTE - 1) * DIA).toISOString() });
  await guardar(DE_MECANICA, { disciplina: "mecanica" });
  const enlace = (n) => `![x](/api/archivos/?proyecto=uuv&id=${n})`;
  await redis.exec([
    ["HSET", "hw:pag:uuv:mecanica:montaje", "md", enlace(EN_PAGINA)],
    ["HSET", "hw:pag:usv:electronica:otra", "md", enlace(OTRO_PROYECTO)],
    ["LPUSH", "hw:rev:uuv:electronica:placa", JSON.stringify({ md: enlace(EN_REVISION) })],
    ["HSET", "hw:papelera:uuv:electronica", "vieja:1", JSON.stringify({ md: enlace(EN_PAPELERA) })],
  ]);
  return { h, DB, redis, objetos, guardar, nube };
}
function req(method, login, { query = {}, body, headers = {} } = {}) {
  const b = Buffer.from(JSON.stringify({ login, exp: Date.now() + DIA })).toString("base64url");
  const mac = createHmac("sha256", SECRET).update(b).digest("base64url");
  const h = { cookie: `docs_session=${b}.${mac}`, "content-type": "application/json", origin: ORIGIN, ...headers };
  return new Request(`${ORIGIN}/api/archivos/?${new URLSearchParams(query)}`, { method, headers: h, body: body instanceof Uint8Array ? body : body && JSON.stringify(body) });
}
const listar = (h, login = "edi", disciplina = "electronica") => h(req("GET", login, { query: { proyecto: "uuv", lista: "1", sinusar: "1", ...(disciplina && { disciplina }) } }));
const borrar = (h, n, extra = {}, login = "edi") => h(req("DELETE", login, { body: { proyecto: "uuv", id: n, ...extra } }));

test("lista solo lo que ninguna página menciona, sin lo reciente ni lo de otra disciplina", async () => {
  const { h } = await montar();
  const r = await listar(h);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.deepEqual(j.archivos.map((a) => a.id).sort(), [LIBRE, EN_REVISION, EN_PAPELERA].sort());
  assert.equal(j.ocupado, 7 * 2048, "el espacio cuenta todo el proyecto");
  assert.ok(!JSON.stringify(j).includes("blobUrl"));
});

test("solo la ve quien edita esa disciplina, y siempre de una disciplina", async () => {
  const { h } = await montar();
  assert.equal((await listar(h, "ana")).status, 403);
  assert.equal((await listar(h, "meca")).status, 403);
  assert.equal((await listar(h, "edi", null)).status, 403);
});

test("borra el que nadie usa; el de una página no se borra ni confirmando", async () => {
  const { h, redis, objetos } = await montar();
  assert.equal((await borrar(h, LIBRE)).status, 200);
  assert.ok(!objetos.has(`o/${LIBRE}`));
  for (const n of [EN_PAGINA, OTRO_PROYECTO]) {
    const r = await borrar(h, n, { historial: true });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).codigo, "pagina");
    assert.ok(objetos.has(`o/${n}`));
    assert.equal((await redis.exec([["HEXISTS", "hw:arch:uuv", n]]))[0], 1);
  }
});

test("si borran un adjunto justo antes de guardar su diagrama, la página no cambia y se dice qué pasó", async () => {
  const { h, DB, redis, guardar } = await montar();
  const [fuente, svg] = [id(91), id(92)];
  await guardar(fuente, { nombre: "a.drawio", tipo: "drawio" });
  await guardar(svg, { nombre: "a.svg", tipo: "svg" });
  await redis.exec([
    ["SET", "hw:uuv:electronica:indice", JSON.stringify([{ slug: "motor", titulo: "Motor" }])],
    ["HSET", "hw:pag:uuv:electronica:motor", "titulo", "Motor", "version", 1, "md", "Texto"],
  ]);
  const hw = crearHardware({ env: { SESSION_SECRET: SECRET, DB }, redis, proyectos: PROYECTOS, restringidos: {} });
  const insertar = () => hw(req("POST", "edi", { body: { proyecto: "uuv", disciplina: "electronica", accion: "diagrama", pagina: "motor", version: 1, fuenteAnterior: null, fuente, svg } }));
  const lote = DB.batch.bind(DB);
  let borrado = null;
  DB.batch = async (sentencias) => {
    // El borrado completo ocurre después de comprobar los adjuntos y antes de escribir la página.
    if (borrado === null && sentencias.some((s) => s.sql.startsWith("INSERT INTO hash") && s.params?.includes("hw:pag:uuv:electronica:motor"))) {
      borrado = 0;
      borrado = (await borrar(h, svg)).status;
    }
    return lote(sentencias);
  };
  const r = await insertar();
  assert.equal(borrado, 200);
  assert.deepEqual([r.status, (await r.json()).codigo], [400, "adjunto"]);
  assert.deepEqual(await redis.exec([["HGET", "hw:pag:uuv:electronica:motor", "md"], ["EXISTS", "hw:rev:uuv:electronica:motor"]]), ["Texto", 0]);
  await guardar(svg, { nombre: "a.svg", tipo: "svg" });
  assert.equal((await insertar()).status, 200);
});

test("si alguien lo publica en una página entre la comprobación y el borrado, el archivo se queda", async () => {
  for (const historial of [false, true]) {
    const { h, DB, redis, objetos } = await montar();
    const lote = DB.batch.bind(DB);
    let publicado = false;
    DB.batch = async (sentencias) => {
      if (!publicado && sentencias.some((s) => s.sql.startsWith("DELETE FROM hash WHERE k = ?1"))) {
        publicado = true;
        await redis.exec([["HSET", "hw:pag:uuv:electronica:nueva", "md", `id=${LIBRE.replace("f", "%46")}`]]);
      }
      return lote(sentencias);
    };
    const r = await borrar(h, LIBRE, { historial });
    assert.ok(publicado);
    assert.deepEqual(await redis.exec([["EXISTS", "hw:arch:borrados:uuv"]]), [0]);
    assert.equal(r.status, 409);
    assert.ok(objetos.has(`o/${LIBRE}`));
    assert.equal((await redis.exec([["HEXISTS", "hw:arch:uuv", LIBRE]]))[0], 1);
  }
});

test("la comprobación no es opcional: da igual que la petición traiga `sinUsar` o no", async () => {
  for (const extra of [{}, { sinUsar: false }, { sinUsar: true }]) {
    const { h, objetos } = await montar();
    for (const [n, codigo] of [[EN_PAGINA, "pagina"], [OTRO_PROYECTO, "pagina"], [EN_REVISION, "historial"], [RECIENTE, "reciente"]]) {
      const r = await borrar(h, n, extra);
      assert.equal(r.status, 409, codigo);
      assert.equal((await r.json()).codigo, codigo);
      assert.ok(objetos.has(`o/${n}`), codigo);
    }
    assert.equal((await borrar(h, LIBRE, extra)).status, 200);
    assert.ok(!objetos.has(`o/${LIBRE}`));
  }
});

test("versiones anteriores y papelera piden confirmarlo; lo reciente no se borra", async () => {
  const { h, objetos } = await montar();
  for (const n of [EN_REVISION, EN_PAPELERA]) {
    const r = await borrar(h, n);
    assert.equal(r.status, 409);
    assert.equal((await r.json()).codigo, "historial");
    assert.ok(objetos.has(`o/${n}`));
    assert.equal((await borrar(h, n, { historial: true })).status, 200);
    assert.ok(!objetos.has(`o/${n}`));
  }
  const r = await borrar(h, RECIENTE, { historial: true });
  assert.equal((await r.json()).codigo, "reciente");
  assert.ok(objetos.has(`o/${RECIENTE}`));
});

test("quien no edita la disciplina no borra aunque el archivo esté libre", async () => {
  const { h, objetos } = await montar();
  assert.equal((await borrar(h, LIBRE, {}, "meca")).status, 403);
  assert.equal((await borrar(h, DE_MECANICA)).status, 403);
  assert.ok(objetos.has(`o/${LIBRE}`) && objetos.has(`o/${DE_MECANICA}`));
});

test("el tope de espacio corta la subida antes de tocar el almacén de objetos", async () => {
  const { h, objetos, guardar } = await montar();
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const subir = (n) => h(req("POST", "edi", { query: { proyecto: "uuv", disciplina: "electronica", id: n, nombre: "a.png" }, body: bytes, headers: { "content-type": "application/octet-stream", "content-length": "4" } }));
  assert.equal((await subir(id(20))).status, 201);
  await guardar(id(21), { tamano: MAX_PROYECTO_BYTES });
  const antes = objetos.size;
  const r = await subir(id(22));
  assert.equal(r.status, 507);
  assert.equal(objetos.size, antes);
  assert.match(mensajeError(507), /tope de espacio.*Archivos sin usar/);
});

test("textos: tamaño, nota y qué hacer con cada respuesta", () => {
  assert.equal(tamanoLegible(0), "0 B");
  assert.equal(tamanoLegible(1536), "1,5 KB");
  assert.equal(tamanoLegible(MAX_PROYECTO_BYTES), "2 GB");
  assert.match(notaSinUsar({ ocupado: 1024, tope: MAX_PROYECTO_BYTES, dias: 7 }), /últimos 7 días.*usa 1 KB de 2 GB/);
  assert.equal(avisoSinUsar("a", 200).quitar, true);
  assert.equal(avisoSinUsar("a", 409, "historial").confirmarHistorial, true);
  assert.equal(avisoSinUsar("a", 409, "reciente").quitar, undefined);
  assert.deepEqual(avisoSinUsar("a", 503), {});
});

const subirPng = (h, n) => h(req("POST", "edi", { query: { proyecto: "uuv", disciplina: "electronica", id: n, nombre: "a.png" }, body: new Uint8Array([137, 80, 78, 71]), headers: { "content-type": "application/octet-stream", "content-length": "4" } }));

test("dos subidas a la vez que caben por separado pero no juntas: entra una, la otra da 507 y no deja nada", async () => {
  let llegaron = 0, abrir;
  const juntas = new Promise((r) => (abrir = r));
  const { h, redis, objetos, guardar } = await montar({ alSubir: () => (++llegaron === 2 && abrir(), juntas) });
  await guardar(id(21), { tamano: MAX_PROYECTO_BYTES - 7 * 2048 - 6 });
  const antes = objetos.size;
  const estados = (await Promise.all([subirPng(h, id(22)), subirPng(h, id(23))])).map((r) => r.status);
  assert.equal(llegaron, 2, "las dos pasaron la primera comprobación");
  assert.deepEqual(estados.sort(), [201, 507]);
  assert.equal(objetos.size, antes + 1);
  const [metas] = await redis.exec([["HGETALL", "hw:arch:uuv"]]);
  assert.ok(metas.filter((_, i) => i % 2).reduce((n, m) => n + JSON.parse(m).tamano, 0) <= MAX_PROYECTO_BYTES);
});

test("un enlace con el id escrito en %xx cuenta como uso: no se lista como sin usar ni se borra", async () => {
  for (const escrito of [LIBRE.replace(/^3f/, "%33%66"), LIBRE.replace(/-/g, "%2D"), [...LIBRE].map((c) => `%${c.charCodeAt(0).toString(16)}`).join("")]) {
    const { h, redis, objetos } = await montar();
    await redis.exec([["HSET", "hw:pag:uuv:mecanica:codigos", "md", `100 %25 [x](/api/archivos/?proyecto=uuv&id=${escrito})`]]);
    assert.ok(!(await (await listar(h)).json()).archivos.some((a) => a.id === LIBRE), escrito);
    const r = await borrar(h, LIBRE, { historial: true });
    assert.equal(r.status, 409, escrito);
    assert.ok(objetos.has(`o/${LIBRE}`));
  }
  const { h, redis } = await montar();
  await redis.exec([["LPUSH", "hw:rev:uuv:electronica:placa", JSON.stringify({ md: `id=${LIBRE.replace(/^3f/, "%33%66")}` })]]);
  assert.equal((await (await borrar(h, LIBRE)).json()).codigo, "historial", "también en versiones anteriores");
});

test("el id en mayúsculas, con entidades HTML o con «\\-» también cuenta como uso", async () => {
  const entidades = (n, f) => [...n].map((c) => f(c.charCodeAt(0))).join("");
  const enlace = (n) => `[x](/api/archivos/?proyecto=uuv&id=${n})`;
  const formas = {
    "bloque pdf en mayúsculas": `\`\`\`pdf\narchivo: ${LIBRE.toUpperCase()}\n\`\`\``,
    "entidad decimal": enlace(LIBRE.replace(/^3/, "&#51;")),
    "entidad con ceros": enlace(LIBRE.replace(/^3f/, "&#0051;&#x0066;")),
    "entidad con todos los ceros que caben": enlace(LIBRE.replace(/^3f/, "&#0000051;&#x000066;")),
    "todo en entidades decimales": enlace(entidades(LIBRE, (n) => `&#${n};`)),
    "todo en entidades hexadecimales": enlace(entidades(LIBRE, (n) => `&#X${n.toString(16).toUpperCase()};`)),
    "el % como entidad": enlace(LIBRE.replace(/^3f/, "&percnt;33&#37;66")),
    "guiones escapados": enlace(LIBRE.replaceAll("-", "\\-")),
  };
  for (const [forma, md] of Object.entries(formas)) {
    const pagina = await montar();
    await pagina.redis.exec([["HSET", "hw:pag:uuv:mecanica:codigos", "md", md]]);
    const { archivos } = await (await listar(pagina.h)).json();
    assert.ok(!archivos.some((a) => a.id === LIBRE), forma);
    assert.ok(archivos.some((a) => a.id === EN_PAPELERA), `${forma}: los demás siguen en la lista`);
    const r = await borrar(pagina.h, LIBRE, { historial: true });
    assert.equal((await r.json()).codigo, "pagina", forma);
    assert.ok(pagina.objetos.has(`o/${LIBRE}`), forma);

    const historial = await montar();
    await historial.redis.exec([["LPUSH", "hw:rev:uuv:electronica:placa", JSON.stringify({ md })]]);
    assert.equal((await (await borrar(historial.h, LIBRE)).json()).codigo, "historial", `${forma}, en una versión anterior`);
  }
});

test("esas formas abren el archivo en la página: por eso cuentan", () => {
  const { window } = new JSDOM("", { url: `${ORIGIN}/uuv/electronica/` });
  const { html } = crearRenderizador(window, { proyecto: "uuv" });
  for (const md of [`[x](/api/archivos/?proyecto=uuv&id=${LIBRE.replace(/^3f/, "&#51;&#x66;")})`, `[x](/api/archivos/?proyecto=uuv&id=${LIBRE.replaceAll("-", "\\-")})`, `[x](/api/archivos/?proyecto=uuv&id=${LIBRE.replace(/^3/, "&percnt;33")})`, `\`\`\`pdf\narchivo: ${LIBRE.toUpperCase()}\n\`\`\``]) {
    window.document.body.innerHTML = html(md);
    assert.equal(new URL(window.document.querySelector("a").href).searchParams.get("id"), LIBRE, md);
  }
});

test("publicar el enlace codificado entre la comprobación y el borrado también lo conserva", async () => {
  const { h, DB, redis, objetos } = await montar();
  const lote = DB.batch.bind(DB);
  let publicado = false;
  DB.batch = async (sentencias) => {
    if (!publicado && sentencias.some((s) => s.sql.startsWith("DELETE FROM hash WHERE k = ?1"))) {
      publicado = true;
      await redis.exec([["HSET", "hw:pag:uuv:electronica:nueva", "md", `\`\`\`pdf\narchivo: ${LIBRE.toUpperCase()}\n\`\`\``]]);
    }
    return lote(sentencias);
  };
  assert.equal((await borrar(h, LIBRE)).status, 409);
  assert.ok(publicado && objetos.has(`o/${LIBRE}`));
});

test("un archivo que usa la wiki de Software no se lista ni se borra, ni confirmando", async () => {
  const { h, objetos } = await montar({ wiki: { ...WIKI, archivos: [LIBRE, EN_REVISION].map(huella) } });
  const j = await (await listar(h)).json();
  assert.deepEqual(j.archivos.map((a) => a.id), [EN_PAPELERA]);
  assert.equal(j.sinComprobar, false);
  for (const n of [LIBRE, EN_REVISION]) {
    const r = await borrar(h, n, { historial: true });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).codigo, "software");
    assert.ok(objetos.has(`o/${n}`));
  }
  assert.match(avisoSinUsar("a", 409, "software").texto, /página de Software/);
});

test("sin una lista de la wiki fiable no se ofrece ni se borra nada; lo de una página se sigue diciendo", async () => {
  const casos = { "no está": null, "otra versión": { ...WIKI, v: 2 }, "incompleta": { ...WIKI, completa: false }, "sin fecha": { ...WIKI, desde: undefined }, "sin archivos": { ...WIKI, archivos: null } };
  for (const [caso, wiki] of Object.entries(casos)) {
    const { h, objetos } = await montar({ wiki });
    const j = await (await listar(h)).json();
    assert.deepEqual([j.archivos, j.sinComprobar], [[], true], caso);
    assert.equal((await (await borrar(h, LIBRE, { historial: true })).json()).codigo, "sin-comprobar", caso);
    assert.equal((await (await borrar(h, EN_PAGINA)).json()).codigo, "pagina", caso);
    assert.ok(objetos.has(`o/${LIBRE}`), caso);
  }
  assert.deepEqual(avisoSinUsar("a", 409, "sin-comprobar"), { texto: SIN_COMPROBAR });
});

test("con una publicación pedida después de leer la wiki se espera a la lista nueva", async () => {
  const { h, redis } = await montar();
  const pedir = (t) => redis.exec([["SET", CLAVE_PUBLICACION, new Date(t).toISOString()]]);
  await pedir(HOY - DIA + 1);
  assert.equal((await (await listar(h)).json()).sinComprobar, true);
  assert.equal((await (await borrar(h, LIBRE)).json()).codigo, "sin-comprobar");
  await pedir(HOY - DIA);
  assert.equal((await borrar(h, LIBRE)).status, 200);
});

test("lector de la lista: null si el despliegue no la trae, no es JSON o falla", async () => {
  const lector = (f) => crearLector({ fetch: f })();
  assert.equal(await lector(async () => new Response("<h1>404</h1>", { status: 404 })), null);
  assert.equal(await lector(async () => new Response("<h1>")), null);
  assert.equal(await lector(async () => { throw new Error("x"); }), null);
  assert.equal(await crearLector(undefined)(), null);
  assert.deepEqual(await lector(async (r) => Response.json({ ruta: new URL(r.url).pathname })), { ruta: "/archivos-software.json" });
  assert.equal(consultaSoftware({ ...WIKI, archivos: [huella(LIBRE)] })(LIBRE.toUpperCase()), true);
});

test("build: recoge los ids de todas las páginas en cualquier escritura, sin escribirlos, y avisa si falta un proyecto", () => {
  for (const escrito of [LIBRE, LIBRE.toUpperCase(), LIBRE.replace(/^3f/, "&#x33;&#102;"), LIBRE.replace(/^3f/, "%33%66"), LIBRE.replace(/^3/, "&#37;33"), LIBRE.replaceAll("-", "\\-")]) {
    assert.ok(idsEnTexto(`<a href="/api/archivos/?proyecto=uuv&amp;id=${escrito}">x</a>`).has(LIBRE), escrito);
  }
  const dist = mkdtempSync(join(tmpdir(), "archivos-software-"));
  try {
    mkdirSync(join(dist, "uuv", "arch"), { recursive: true });
    writeFileSync(join(dist, "uuv", "index.html"), `<a href="https://docs.example/api/archivos/?proyecto=uuv&amp;id=${LIBRE}">x</a>`);
    writeFileSync(join(dist, "uuv", "arch", "d.html"), `<img src="/api/archivos/?id=${EN_PAGINA}">`);
    const ok = listaSoftware(dist, { leidoDesde: WIKI.desde, projects: [{ id: "uuv" }, { id: "nuevo", empty: true }] });
    assert.deepEqual(ok, { v: 1, desde: WIKI.desde, completa: true, archivos: [LIBRE, EN_PAGINA].map(huella).sort() });
    assert.equal(consultaSoftware(ok)(LIBRE), true);
    assert.equal(consultaSoftware(ok)(EN_REVISION), false);
    assert.equal(consultaSoftware(listaSoftware(dist, { leidoDesde: WIKI.desde, projects: [{ id: "uuv", error: true }] })), null);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

test("un UUID en mayúsculas con la F codificada sigue en uso", async () => {
  const { h, guardar, redis } = await montar();
  const n = id(99).toUpperCase();
  await guardar(n);
  await redis.exec([["HSET", "hw:pag:uuv:electronica:otra", "md", `[x](/api/archivos/?proyecto=uuv&id=${n.replace("F", "%46")})`]]);
  assert.ok(!(await (await listar(h)).json()).archivos.some((a) => a.id === n));
  assert.equal((await borrar(h, n)).status, 409);
});

test("si falla la marca se conserva el archivo y el reintento bloquea la reutilización", async () => {
  const { h, DB, objetos, redis } = await montar();
  DB.sqlite.exec("CREATE TRIGGER fallo BEFORE INSERT ON conjunto BEGIN SELECT RAISE(ABORT, 'fallo'); END");
  assert.equal((await borrar(h, LIBRE)).status, 503);
  assert.ok(objetos.has(`o/${LIBRE}`));
  assert.deepEqual(await redis.exec([["HEXISTS", "hw:arch:uuv", LIBRE], ["EXISTS", "hw:arch:borrados:uuv"]]), [1, 0]);
  DB.sqlite.exec("DROP TRIGGER fallo");
  assert.equal((await borrar(h, LIBRE)).status, 200);
  assert.equal((await subirPng(h, LIBRE)).status, 409);
});

test("un fallo de R2 después del lote deja el id bloqueado incluso al reintentar", async () => {
  const { h, nube, redis } = await montar();
  nube.borrar = async () => { throw new Error("sin servicio"); };
  assert.equal((await borrar(h, LIBRE)).status, 503);
  assert.equal((await borrar(h, LIBRE)).status, 404);
  assert.deepEqual(await redis.exec([["HEXISTS", "hw:arch:uuv", LIBRE], ["SISMEMBER", "hw:arch:borrados:uuv", LIBRE]]), [0, 1]);
  assert.equal((await subirPng(h, LIBRE)).status, 409);
});

test("el diálogo vuelve a consultar el espacio al borrar y respeta una apertura posterior", async (t) => {
  const { window: w } = new JSDOM(`<button data-hw-abrir-sin-usar></button><dialog id="hw-sin-usar">
    <h2 id="hw-sin-usar-titulo" tabindex="-1"></h2><p data-hw-sin-usar-nota></p><p data-hw-sin-usar-estado></p>
    <ul data-hw-sin-usar-lista></ul><button data-hw-no></button></dialog>`, { url: ORIGIN, runScripts: "outside-only" });
  t.after(() => w.close());
  const js = buildSync({ entryPoints: [fileURLToPath(new URL("../src/scripts/hardware-sin-usar.ts", import.meta.url))], bundle: true, write: false, format: "iife", globalName: "dialogo" }).outputFiles[0].text;
  w.eval(`${js}\nwindow.dialogo = dialogo;`); // en modo estricto, `var` no sale del eval
  const $ = (s) => w.document.querySelector(s);
  $("dialog").showModal = function () { this.open = true; };
  const datos = (ocupado) => Response.json({ ocupado, dias: 7, tope: 8192, archivos: [LIBRE, EN_REVISION].map((id) => ({ id, nombre: "a.png", tamano: 1024 })) });
  let resolver;
  const respuestas = [datos(4096), datos(2048), new Promise((r) => { resolver = r; }), datos(8192)];
  w.fetch = async (_, i) => i.method === "DELETE" ? Response.json({ ok: true }) : respuestas.shift();
  w.dialogo.conectarSinUsar({ proyecto: "uuv", disciplina: "electronica", senal: new w.AbortController().signal });
  const turno = () => new Promise((r) => setTimeout(r, 0));
  const abrir = async () => { $("[data-hw-abrir-sin-usar]").click(); await turno(); };
  const eliminar = async () => { const b = $("li button"); b.click(); b.click(); await turno(); };
  const nota = () => $("[data-hw-sin-usar-nota]").textContent;
  await abrir();
  assert.match(nota(), /usa 4 KB/);
  await eliminar();
  assert.match(nota(), /usa 2 KB/);
  await eliminar();
  $("dialog").open = false;
  $("dialog").dispatchEvent(new w.Event("close"));
  await abrir();
  resolver(datos(0));
  await turno();
  assert.match(nota(), /usa 8 KB/);
});
