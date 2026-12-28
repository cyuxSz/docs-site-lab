// Casos raros que quedaron tras la 1.0: dos cosas a la vez, respuestas cortadas y enlaces escritos de formas poco comunes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { clienteD1 } from "../lib/almacen-d1.mjs";
import { crearHandler as crearArchivos } from "../lib/archivos-core.mjs";
import { CLAVE_PUBLICACION } from "../lib/archivos-software.mjs";
import { buscarHardware, MAX_PAGINAS, terminosDeConsulta } from "../lib/buscar-hardware.mjs";
import { crearHandler as crearComentarios } from "../lib/comentarios-core.mjs";
import { enlacesDePagina, enlazaA } from "../lib/enlaces-hardware.mjs";
import { crearHandler as crearHardware } from "../lib/hardware-core.mjs";
import { avisoCola } from "../src/lib/borradores-ui.ts";
import { procesarCola } from "../src/lib/borradores-cola.ts";
import * as editor from "../src/lib/hardware-editor.ts";
import { crearRenderizador } from "../src/lib/hardware-md.ts";
import { crearImportacion } from "../src/lib/importar-cola.ts";
import { analizar } from "../src/lib/importar-plan.ts";
import { idsEnTexto } from "../tools/archivos-software.mjs";
import { codigoSalida } from "../tools/salida.mjs";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";

const SECRET = "s".repeat(40);
const ORIGIN = "https://docs.example";
const HOY = Date.parse("2026-12-28T12:00:00Z");
const DIA = 864e5;
const ID = "3f2b8c1e-9a4d-4e7f-8b21-000000000001";
const OTRO = "3f2b8c1e-9a4d-4e7f-8b21-000000000002";
const PROYECTOS = [{ id: "uuv", disciplinas: { electronica: { editores: ["edi"] } } }];
const WIKI = { v: 1, desde: new Date(HOY - DIA).toISOString(), completa: true, archivos: [] };
const enlace = (id) => `![x](/api/archivos/?proyecto=uuv&id=${id})`;

function peticion(ruta, metodo, body, login = "edi") {
  const b = Buffer.from(JSON.stringify({ login, exp: Date.now() + DIA })).toString("base64url");
  const cookie = `docs_session=${b}.${createHmac("sha256", SECRET).update(b).digest("base64url")}`;
  return new Request(ORIGIN + ruta, { method: metodo, headers: { cookie, origin: ORIGIN, "content-type": "application/json" }, body: body && JSON.stringify(body) });
}

async function montar(t) {
  const DB = crearD1();
  t.after(() => DB.cerrar());
  const redis = clienteD1(DB);
  const objetos = new Set([`o/${ID}`, `o/${OTRO}`]);
  const nube = { borrar: async (c) => void objetos.delete(c) };
  const comun = { env: { SESSION_SECRET: SECRET, DB }, redis, proyectos: PROYECTOS, restringidos: {}, ahora: () => HOY };
  const archivos = crearArchivos({ ...comun, blob: nube, enlazadosSoftware: async () => WIKI });
  const hardware = crearHardware({ ...comun, plantillas: {} });
  const meta = (id) => JSON.stringify({ nombre: "foto.png", tipo: "png", tamano: 1, blobUrl: `o/${id}`, subidoPor: "edi", fecha: new Date(HOY - 30 * DIA).toISOString(), disciplina: "electronica" });
  await redis.exec([
    ["HSET", "hw:arch:uuv", ID, meta(ID), OTRO, meta(OTRO)],
    ["SET", "hw:uuv:electronica:indice", JSON.stringify([{ slug: "placa", titulo: "Placa" }])],
    ["HSET", "hw:pag:uuv:electronica:placa", "titulo", "Placa", "md", "# Placa\n", "autor", "edi", "actualizado", "x", "version", 1],
  ]);
  const borrar = (id) => archivos(peticion("/api/archivos/", "DELETE", { proyecto: "uuv", id, sinUsar: true }));
  const guardar = (md, version) => hardware(peticion("/api/hardware/", "PUT", { proyecto: "uuv", disciplina: "electronica", pagina: "placa", md, version }));
  const sinUsar = async () => (await (await archivos(peticion("/api/archivos/?proyecto=uuv&lista=1&sinusar=1&disciplina=electronica", "GET"))).json()).archivos.map((a) => a.id);
  return { DB, redis, objetos, borrar, guardar, sinUsar };
}

// ---------- 1. Guardar una página con un archivo que ya se borró ----------

test("guardar una página que usa un archivo recién borrado la guarda y dice cuántos faltan", async (t) => {
  const { borrar, guardar } = await montar(t);
  assert.equal((await borrar(ID)).status, 200);
  const r = await guardar(`${enlace(ID)}\n\n${enlace(ID.toUpperCase())}\n\n${enlace(OTRO)}`, 1);
  assert.equal(r.status, 200, "el texto nunca se pierde");
  const { pagina } = await r.json();
  assert.deepEqual([pagina.version, pagina.archivosBorrados], [2, 1]);
  const bien = (await (await guardar(enlace(OTRO), 2)).json()).pagina;
  assert.ok(!("archivosBorrados" in bien));
});

test("si no se puede mirar qué archivos se borraron, el guardado sigue valiendo", async (t) => {
  const { DB, borrar, guardar } = await montar(t);
  await borrar(ID);
  const lote = DB.batch.bind(DB);
  DB.batch = async (s) => {
    if (s.some((x) => /FROM conjunto/.test(x.sql) && x.params.includes("hw:arch:borrados:uuv"))) throw new Error("caída");
    return lote(s);
  };
  const r = await guardar(enlace(ID), 1);
  assert.deepEqual([r.status, (await r.json()).pagina.version], [200, 2]);
});

test("el editor y la cola sin conexión avisan de los archivos que faltan", async () => {
  assert.equal(editor.avisoGuardado("Guardado", { version: 2 }), "Guardado");
  assert.match(editor.avisoGuardado("Guardado", { archivosBorrados: 1 }), /^Guardado, pero .* un archivo que ya se borró/);
  assert.match(editor.avisoGuardado("Guardado", { archivosBorrados: 2 }), /2 archivos que ya se borraron/);

  const borrador = { id: "b1", usuario: "edi", proyecto: "uuv", disciplina: "electronica", pagina: "placa", titulo: "Placa", md: enlace(ID), versionOrigen: 1, estado: "pendiente", creado: 1, actualizado: 1 };
  const enviar = async (extra) => {
    const datos = new Map([["b1", { ...borrador }]]);
    const almacen = {
      leer: async (id) => datos.get(id) ?? null,
      listar: async () => [...datos.values()],
      guardar: async (b) => void datos.set(b.id, b),
      borrar: async (id) => void datos.delete(id),
    };
    return procesarCola({ almacen, usuario: "edi", fetch: async () => Response.json({ pagina: { version: 2, ...extra } }) });
  };
  const falta = await enviar({ archivosBorrados: 1 });
  assert.equal(falta.enviados, 1);
  assert.match(avisoCola(falta), /archivo que ya se borró/);
  assert.doesNotMatch(avisoCola(await enviar({})), /borró/);

  for (const f of ["hardware-editor", "hardware-conflicto"]) {
    const src = readFileSync(new URL(`../src/scripts/${f}.ts`, import.meta.url), "utf8");
    assert.match(src, /avisoGuardado\("Guardado", r\.(json\.)?pagina/, f);
    assert.doesNotMatch(src, /mostrarEstado\("Guardado"\)/, f);
  }
});

// ---------- 2. Publicar Software mientras se borra ----------

test("si alguien pide publicar la wiki entre la comprobación y el borrado, el archivo se queda", async (t) => {
  const { DB, redis, objetos, borrar } = await montar(t);
  const lote = DB.batch.bind(DB);
  let pedida = false;
  DB.batch = async (s) => {
    if (!pedida && s.some((x) => x.sql.startsWith("DELETE FROM hash WHERE k = ?1"))) {
      pedida = true;
      await redis.exec([["SET", CLAVE_PUBLICACION, new Date(HOY).toISOString()]]);
    }
    return lote(s);
  };
  const r = await borrar(ID);
  assert.ok(pedida);
  assert.deepEqual([r.status, (await r.json()).codigo], [409, "sin-comprobar"]);
  assert.ok(objetos.has(`o/${ID}`));
  assert.deepEqual(await redis.exec([["HEXISTS", "hw:arch:uuv", ID], ["SISMEMBER", "hw:arch:borrados:uuv", ID]]), [1, 0]);
});

// ---------- 3. Un tabulador o un salto de línea dentro del id ----------

const PARTIDOS = ["&#9;", "&#09;", "&#0000009;", "&#x9;", "&#X0009;", "&Tab;", "&#10;", "&#xA;", "&NewLine;", "&#13;", "&#x0d;"].map((c) => [c, ID.replace("9a4d", `9${c}a4d`)]);

test("un tabulador o un salto codificado dentro del id abre el archivo: cuenta como uso", async (t) => {
  const { window } = new JSDOM("", { url: `${ORIGIN}/uuv/electronica/` });
  const { html } = crearRenderizador(window, { proyecto: "uuv" });
  const { redis, borrar, sinUsar } = await montar(t);
  assert.deepEqual((await sinUsar()).sort(), [ID, OTRO]);
  for (const [c, id] of PARTIDOS) {
    const md = `[x](/api/archivos/?proyecto=uuv&id=${id})`;
    window.document.body.innerHTML = html(md);
    assert.equal(new URL(window.document.querySelector("a").href).searchParams.get("id"), ID, `${c}: el navegador lo abre`);
    await redis.exec([["HSET", "hw:pag:uuv:electronica:placa", "md", md]]);
    assert.deepEqual(await sinUsar(), [OTRO], c);
    await redis.exec([["DEL", "hw:rl:edi"]]); // el límite de peticiones por minuto
    assert.equal((await (await borrar(ID)).json()).codigo, "pagina", c);
    assert.ok(idsEnTexto(`<a href="${md}">`).has(ID), `${c}: también en la wiki de Software`);
  }
  assert.ok(idsEnTexto(`<a href="?id=${ID.replace("9a4d", "9\ta4d")}">`).has(ID), "el tabulador tal cual, como lo deja el build");
});

// ---------- 4. Comentar justo cuando se borra el último comentario ----------

test("un comentario publicado al borrar el último de la página sigue en la lista del proyecto", async (t) => {
  const { DB, redis } = await montar(t);
  const h = crearComentarios({ env: { SESSION_SECRET: SECRET, DB }, redis: { exec: (c) => exec(c) }, proyectos: PROYECTOS, restringidos: {}, ahora: () => HOY });
  let exec = redis.exec.bind(redis);
  const pagina = "/uuv/control/";
  const comentar = (login, texto) => h(peticion("/api/comentarios/", "POST", { pagina, tipo: "duda", texto }, login));
  const { comentario } = await (await comentar("ana", "primero")).json();
  const normal = exec;
  let entro = false;
  // El otro comentario llega justo después de quitar el último.
  exec = async (c) => {
    const r = await normal(c);
    if (!entro && c.some(([op]) => op === "HDELSI")) {
      entro = true;
      assert.equal((await comentar("beto", "segundo")).status, 201);
    }
    return r;
  };
  assert.equal((await h(peticion("/api/comentarios/", "DELETE", { pagina, id: comentario.id }, "ana"))).status, 200);
  assert.ok(entro);
  const lista = await (await h(peticion("/api/comentarios/?proyecto=uuv", "GET", undefined, "ana"))).json();
  assert.deepEqual(lista.paginas.map((p) => [p.pagina, p.abiertos]), [[pagina, 1]]);
});

// ---------- 5. Desplegar sin DOCS_GITHUB_TOKEN ----------

test("sin token no se despliega si algún proyecto no se pudo leer; un PR sigue solo avisando", () => {
  const privado = { id: "a", error: true, auth: true, causa: "sin-token" };
  const publico = { id: "b" };
  assert.equal(codigoSalida([publico, privado], { token: "", strict: true, despliega: true }), 1);
  assert.equal(codigoSalida([privado], { token: "", strict: true, despliega: true }), 1);
  assert.equal(codigoSalida([publico], { token: "", strict: true, despliega: true }), 0, "sin repos privados no hace falta token");
  assert.equal(codigoSalida([publico, privado], { token: "", strict: true }), 0);
  const leer = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const build = leer(".github/workflows/deploy-cloudflare.yml").split("- name: Build")[1].split("- name:")[0];
  assert.match(build, /DOCS_DESPLIEGA: \$\{\{ steps\.cf\.outputs\.listo == 'true' && '1' \|\| '' \}\}/);
  assert.doesNotMatch(leer(".github/workflows/build.yml"), /DOCS_DESPLIEGA/);
  assert.match(leer("tools/fetch.mjs"), /codigoSalida\(summary, \{[^}]*despliega: DESPLIEGA/);
});

// ---------- 6. «Mencionada en» con acentos graves sin cerrar ----------

test("«Mencionada en» ve los mismos enlaces que la página dibujada", () => {
  const p = "[p](/uuv/electronica/?p=placa)";
  const { window } = new JSDOM("");
  const { html } = crearRenderizador(window, { proyecto: "uuv" });
  const destino = { proyecto: "uuv", desde: "mecanica", disciplina: "electronica", slug: "placa" };
  const con = [`1. \`x\n  -\n    ${p} \`y`, `> > \`y\n- texto \`x\n  > -\n    ${p} \`y`, `>   \`x\n1. ---\n> - \`y\n  > -\n> ${p} \`y`, `- > # t \`x\n${p} \`y`, `| a |\n| --- |\n| ${p} |`, `[p]\n\n[p]: /uuv/electronica/?p=placa`, `![p](/uuv/electronica/?p=placa)`];
  const sin = [`  - ===\n- > \`x\n  > ${p} \`y`, `  > texto \`x\n    ===\n  ${p} \`y`, `\`${p}\``, `    ${p}`];
  for (const md of [...con, ...sin]) {
    const dibujado = /(?:href|src)="\/uuv\/electronica\/\?p=placa"|<img alt="p"/.test(html(md));
    assert.equal(dibujado, con.includes(md), `dibujado: ${md}`);
    assert.equal(enlazaA(md, destino), con.includes(md), md);
    assert.deepEqual(enlacesDePagina(md, "uuv", "mecanica"), con.includes(md) ? ["electronica:placa"] : [], md);
  }
});

// ---------- 7. Sugerencias con más páginas de las que se leen ----------

test("una sugerencia de una página que no se llegó a leer sale con su título de ahora", async () => {
  const indice = [...Array.from({ length: MAX_PAGINAS }, (_, i) => ({ slug: `p${i}`, titulo: `Hoja ${i}` })), { slug: "bateria", titulo: "Batería principal" }, { slug: "respaldo", titulo: "Batería principal B" }];
  const buscar = (cambios) => buscarHardware({
    terminos: terminosDeConsulta("batria principal"), login: "ana", proyectos: [{ id: "abierto", disciplinas: { electronica: {} } }],
    leerIndices: async () => [indice],
    leerPaginas: async (ps) => ps.map((p) => (cambios[p.slug] === null ? null : { titulo: cambios[p.slug] ?? p.titulo, md: "Texto." })),
  });
  const titulos = async (cambios) => (await buscar(cambios)).parecidas?.map((p) => p.titulo);
  assert.deepEqual(await titulos({}), ["Batería principal", "Batería principal B"]);
  assert.deepEqual(await titulos({ bateria: "Batería principal 6S" }), ["Batería principal 6S", "Batería principal B"]);
  assert.deepEqual(await titulos({ bateria: "Controlador", respaldo: null }), undefined);
});

// ---------- 8. Importar con la respuesta cortada ----------

test("importar: si la respuesta de crear la página se corta a la mitad, se puede reanudar", async () => {
  for (const corte of ["red", "a medias"]) {
    const guardadas = new Map();
    let cortar = true;
    const fetch = async (url, init) => {
      const { searchParams } = new URL(url, ORIGIN);
      if (init.method === "GET") return Response.json({ yo: "edi", pagina: guardadas.get(searchParams.get("pagina")) });
      const c = JSON.parse(init.body);
      if (init.method === "PUT") {
        guardadas.set(c.pagina, { ...guardadas.get(c.pagina), md: c.md, version: c.version + 1 });
        return Response.json({ pagina: guardadas.get(c.pagina) });
      }
      if (guardadas.has(c.pagina)) return Response.json({ codigo: "existe" }, { status: 409 });
      guardadas.set(c.pagina, { slug: c.pagina, titulo: c.titulo, md: `# ${c.titulo}\n`, autor: "edi", version: 1 });
      if (!cortar) return Response.json({ pagina: guardadas.get(c.pagina) }, { status: 201 });
      cortar = false;
      if (corte === "a medias") return new Response('{"pagina":{"slug":"al', { status: 201 });
      return new Response(new ReadableStream({ start: (ctl) => ctl.error(new TypeError("network error")) }), { status: 201 });
    };
    const plan = analizar({ entradas: [{ ruta: "a.md", bytes: new TextEncoder().encode("# Alfa\n\nTexto.\n") }], existentes: [] });
    const imp = crearImportacion({ plan, proyecto: "uuv", disciplina: "electronica", fetch, esperar: async () => {}, uuid: () => ID });
    let e = await imp.ejecutar();
    if (corte === "red") {
      assert.deepEqual([e.detenido?.causa, e.paginas[0].estado], ["red", "pendiente"]);
      e = await imp.ejecutar();
    }
    assert.deepEqual([e.detenido, e.paginas[0].estado], [null, "hecha"], corte);
    assert.match(guardadas.get("alfa").md, /Texto\./);
  }
});
