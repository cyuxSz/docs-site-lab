// Permisos y escrituras a la vez: qué pasa cuando otra persona escribe, o pierde el permiso, entre que el servidor mira y guarda.
// Todo pasa por el Worker con D1 de verdad (node:sqlite).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";
import { clienteD1 } from "../lib/almacen-d1.mjs";
import { crearHandler as crearComentarios } from "../lib/comentarios-core.mjs";
import { crearWorker } from "../worker/index.mjs";
import { piezasTablero } from "../src/lib/tablero.ts";

const SECRET = "s".repeat(40);
const ORIGIN = "https://docs.example";
const PAGINA = "/uuv/quickstart/";
const PROYECTOS = [{ id: "uuv", name: "UUV", disciplinas: { electronica: { plantilla: "electronica" } } }];
const ID = "3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a90";

function cookieDe(login) {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`)}`;
}
const peticion = (metodo, login, ruta, cuerpo, cabeceras = {}) =>
  new Request(`${ORIGIN}${ruta}`, {
    method: metodo,
    headers: { cookie: cookieDe(login), origin: ORIGIN, "content-type": "application/json", ...cabeceras },
    ...(cuerpo !== undefined && { body: cuerpo instanceof Uint8Array ? cuerpo : JSON.stringify(cuerpo) }),
  });

// ---------- comentarios ----------

// Dos personas a la vez: `enMedio` corre justo antes de la primera escritura de comentarios de `h`, cuando ya leyó.
function dosPersonas() {
  const DB = crearD1();
  const almacen = clienteD1(DB);
  let enMedio = null;
  const lento = {
    async exec(cmds) {
      if (enMedio && cmds.some(([c, k]) => /^(HSET|HSETSI|HDEL|HDELSI)$/.test(c) && k.startsWith("com:"))) {
        const f = enMedio;
        enMedio = null;
        await f();
      }
      return almacen.exec(cmds);
    },
  };
  const crear = (redis) => crearComentarios({ env: { SESSION_SECRET: SECRET, DB }, redis, proyectos: PROYECTOS });
  const [h, otra] = [crear(lento), crear(almacen)];
  const pedir = async (handler, metodo, login, cuerpo) => {
    const r = await handler(peticion(metodo, login, "/api/comentarios/", { pagina: PAGINA, ...cuerpo }));
    return { status: r.status, json: await r.json() };
  };
  return {
    antesDeEscribir: (f) => (enMedio = f),
    lenta: (...a) => pedir(h, ...a),
    otra: (...a) => pedir(otra, ...a),
    abrir: async (login, texto) => (await pedir(otra, "POST", login, { tipo: "duda", texto })).json.comentario.id,
    leer: async () => (await (await otra(new Request(`${ORIGIN}/api/comentarios/?pagina=${PAGINA}`, { headers: { cookie: cookieDe("ana") } }))).json()).comentarios,
  };
}

test("comentarios: resolver un hilo mientras su autor lo edita conserva las dos cosas", async () => {
  const m = dosPersonas();
  const id = await m.abrir("ana", "texto viejo");
  m.antesDeEscribir(async () => assert.equal((await m.otra("PATCH", "ana", { id, texto: "texto nuevo" })).status, 200));
  const r = await m.lenta("PATCH", "bea", { id, resuelto: true });
  assert.equal(r.status, 200);
  const [c] = await m.leer();
  assert.deepEqual([c.texto, c.resuelto, c.resueltoPor], ["texto nuevo", true, "bea"]);
  assert.equal(r.json.comentario.texto, "texto nuevo", "la respuesta trae lo que quedó guardado");
});

test("comentarios: resolver un hilo que su autor borra a la vez no lo devuelve", async () => {
  const m = dosPersonas();
  const id = await m.abrir("ana", "esto se borra");
  m.antesDeEscribir(async () => assert.equal((await m.otra("DELETE", "ana", { id })).status, 200));
  assert.equal((await m.lenta("PATCH", "bea", { id, resuelto: true })).status, 404);
  assert.deepEqual(await m.leer(), []);
});

test("comentarios: con respuestas, un hilo borrado a la vez tampoco recupera su texto ni su autor", async () => {
  const m = dosPersonas();
  const id = await m.abrir("ana", "esto se borra");
  await m.otra("POST", "bea", { tipo: "duda", texto: "respuesta", padre: id });
  m.antesDeEscribir(async () => assert.equal((await m.otra("DELETE", "ana", { id })).status, 200));
  assert.equal((await m.lenta("PATCH", "bea", { id, resuelto: true })).status, 403);
  const c = (await m.leer()).find((x) => x.id === id);
  assert.deepEqual([c.borrado, c.texto, c.autor], [true, "", null]);
});

test("comentarios: una respuesta que entra mientras se borra el hilo no se pierde", async () => {
  const m = dosPersonas();
  const id = await m.abrir("ana", "pregunta");
  m.antesDeEscribir(async () => assert.equal((await m.otra("POST", "bea", { tipo: "duda", texto: "respuesta", padre: id })).status, 201));
  assert.equal((await m.lenta("DELETE", "ana", { id })).status, 200);
  const lista = await m.leer();
  assert.equal(lista.find((c) => c.id === id)?.borrado, true, "queda el hueco del hilo");
  assert.equal(lista.find((c) => c.padre === id)?.texto, "respuesta");
});

test("comentarios: responder a un hilo que se borra a la vez avisa, y no deja una respuesta que nadie ve", async () => {
  const m = dosPersonas();
  const id = await m.abrir("ana", "pregunta");
  m.antesDeEscribir(async () => assert.equal((await m.otra("DELETE", "ana", { id })).status, 200));
  assert.equal((await m.lenta("POST", "bea", { tipo: "duda", texto: "respuesta", padre: id })).status, 400);
  assert.deepEqual(await m.leer(), []);
});

test("comentarios: el texto de otro comentario no impide borrar", async () => {
  const m = dosPersonas();
  const id = await m.abrir("ana", "uno");
  await m.abrir("bea", `"padre":"${id}"`);
  assert.equal((await m.otra("DELETE", "ana", { id })).status, 200);
  assert.deepEqual((await m.leer()).map((c) => c.autor), ["bea"]);
});

// ---------- hardware y archivos ----------

function portal({ alSubir = async () => {} } = {}) {
  const DB = crearD1();
  const rol = DB.sqlite.prepare("INSERT INTO roles (login, rol, proyecto, disciplina, nombre, avatar, otorgado_por, creado) VALUES (?, 'editor', 'uuv', 'electronica', '', '', 'x', 0)");
  for (const login of ["edi", "eva"]) rol.run(login);
  const objetos = new Map();
  const ARCHIVOS = {
    async put(clave, cuerpo) {
      objetos.set(clave, await new Response(cuerpo).arrayBuffer());
      await alSubir(DB);
    },
    async get(clave) {
      return objetos.has(clave) ? { body: new Response(objetos.get(clave)).body, size: objetos.get(clave).byteLength } : null;
    },
    async delete(clave) {
      objetos.delete(clave);
    },
  };
  const env = { DB, ARCHIVOS, SESSION_SECRET: SECRET, GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "cs", ASSETS: { fetch: async () => new Response("", { status: 404 }) } };
  const worker = crearWorker({ proyectos: PROYECTOS });
  return { DB, objetos, pedir: (...a) => worker.fetch(peticion(...a), env, {}) };
}

const subir = (m) =>
  m.pedir("POST", "edi", `/api/archivos/?proyecto=uuv&disciplina=electronica&id=${ID}&nombre=placa.png`, new Uint8Array([1, 2, 3]), { "content-type": "application/octet-stream", "content-length": "3" });
const listar = async (m) => (await (await m.pedir("GET", "eva", "/api/archivos/?proyecto=uuv&lista=1")).json()).archivos;

test("archivos: quien deja de ser editor durante la subida no guarda el archivo", async () => {
  const m = portal({ alSubir: async (DB) => DB.sqlite.exec("DELETE FROM roles WHERE login = 'edi'") });
  assert.equal((await subir(m)).status, 403);
  assert.deepEqual(await listar(m), []);
  assert.equal(m.objetos.size, 0, "tampoco queda el objeto suelto");
});

test("archivos: si el permiso no cambia, la subida se guarda igual que antes", async () => {
  const m = portal();
  assert.equal((await subir(m)).status, 201);
  assert.deepEqual((await listar(m)).map((a) => a.nombre), ["placa.png"]);
  assert.equal(m.objetos.size, 1);
});

test("auditoría: no se marca una versión que la persona no leyó", async () => {
  const m = portal();
  const base = { proyecto: "uuv", disciplina: "electronica" };
  const hw = (metodo, login, cuerpo) => m.pedir(metodo, login, "/api/hardware/", { ...base, ...cuerpo });
  assert.equal((await hw("POST", "edi", { accion: "crear", pagina: "placa", titulo: "Placa" })).status, 201);
  assert.equal((await hw("PUT", "eva", { pagina: "placa", md: "# Placa\n\nOtro texto", version: 1 })).status, 200);
  const r = await hw("POST", "edi", { accion: "auditoria", pagina: "placa", estado: "auditada", version: 1 });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).codigo, "version");
  const estado = async () => (await (await m.pedir("GET", "eva", "/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=placa")).json()).auditoria.estado;
  assert.equal(await estado(), "sin-auditar");
  assert.equal((await hw("POST", "edi", { accion: "auditoria", pagina: "placa", estado: "auditada", version: "2" })).status, 400);
  assert.equal((await hw("POST", "edi", { accion: "auditoria", pagina: "placa", estado: "auditada", version: 2 })).status, 200);
  assert.equal(await estado(), "auditada");
});

// ---------- portada ----------

test("portada: un proyecto restringido no dice por qué falló ni nombra su repositorio", () => {
  const opciones = { entrada: (p) => `/${p.id}/`, restringido: (id) => id === "privado" };
  for (const fallo of [{ error: true, causa: "sin-acceso" }, { empty: true, causa: "vacio" }, { pages: 0 }]) {
    const pieza = piezasTablero([{ id: "privado", name: "Privado", summary: "", ...fallo }], opciones).at(-1);
    assert.equal(pieza.estado, "restringido", JSON.stringify(fallo));
    assert.equal(pieza.conDocs, false);
    assert.equal(pieza.href, "/privado/");
  }
});
