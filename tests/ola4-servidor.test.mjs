// Ola 4 · API de hardware: título con mensaje claro, plantillas al crear y contenido de una versión anterior solo para
// quien ya puede leer la página.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { almacenMemoria } from "./fixtures/almacen-memoria.mjs";
import { DEMO } from "./fixtures/acceso-demo.mjs";
import { crearHandler } from "../lib/hardware-core.mjs";
import { permitidaConSubida } from "../lib/alcance-subida.mjs";
import { mdDePlantilla, PLANTILLAS_PAGINA } from "../lib/plantillas-pagina.mjs";

const SECRET = "s".repeat(40);
const URL_API = "https://docs.example/api/hardware/";
const conf = { electronica: { plantilla: "electronica", editores: ["edi"] }, mecanica: { plantilla: "electronica", editores: ["edi"] } };
const PROYECTOS = [{ id: "uuv", disciplinas: conf }, { id: "restringido-demo", disciplinas: { electronica: { plantilla: "electronica", editores: ["cyuxSz"] } } }];
let h;
let redis;
let reloj;
beforeEach(() => {
  process.env.SESSION_SECRET = SECRET;
  redis = almacenMemoria();
  reloj = Date.parse("2026-12-01T00:00:00Z");
  h = crearHandler({ env: { SESSION_SECRET: SECRET }, redis, proyectos: PROYECTOS, restringidos: DEMO, plantillas: { electronica: [] }, ahora: () => (reloj += 1000) });
});
const cookie = (login) => {
  const b = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
  return `docs_session=${encodeURIComponent(`${b}.${createHmac("sha256", SECRET).update(b).digest("base64url")}`)}`;
};
const BASE = { proyecto: "uuv", disciplina: "electronica" };
async function pedir(metodo, datos, login = "edi") {
  const headers = login ? { cookie: cookie(login) } : {};
  const get = metodo === "GET";
  if (!get) Object.assign(headers, { "content-type": "application/json", origin: "https://docs.example" });
  const r = await h(new Request(get ? `${URL_API}?${new URLSearchParams({ ...BASE, ...datos })}` : URL_API, { method: metodo, headers, body: get ? undefined : JSON.stringify({ ...BASE, ...datos }) }));
  return { status: r.status, json: await r.json() };
}
const crear = (extra = {}, login) => pedir("POST", { accion: "crear", pagina: "placa", titulo: "Placa", ...extra }, login);
const guardar = (md, version, extra = {}) => pedir("PUT", { pagina: "placa", md, version, ...extra });

test("renombrar: cambia título e índice; slug, versión previa y texto quedan en su sitio", async () => {
  await crear();
  const r = await guardar("# Placa\nx", 1, { titulo: "  Placa de potencia  " });
  assert.equal(r.status, 200);
  assert.equal(r.json.pagina.titulo, "Placa de potencia");
  assert.equal(r.json.pagina.slug, "placa");
  assert.deepEqual((await pedir("GET", {})).json.paginas, [{ slug: "placa", titulo: "Placa de potencia" }]);
  assert.equal((await pedir("GET", { pagina: "placa", revision: "0", version: "1" })).json.revision.titulo, "Placa", "el nombre anterior queda en el historial");
});

test("renombrar: límites en el servidor con un motivo entendible, y no se escribe nada", async () => {
  await crear();
  for (const [titulo, motivo] of [["", /escribe un título/], ["   ", /escribe un título/], ["x".repeat(121), /máximo 120/], ["a\nb", /saltos de línea/], [7, /texto/], [null, /texto/]]) {
    const r = await guardar("otro", 1, { titulo });
    assert.equal(r.status, 400, String(titulo));
    assert.match(r.json.error, motivo);
    assert.equal(r.json.codigo, "titulo");
  }
  assert.equal((await pedir("GET", { pagina: "placa" })).json.pagina.version, 1);
  assert.equal((await guardar("otro", 1, { titulo: "x".repeat(120) })).status, 200, "120 justo vale");
});

test("versión anterior: contenido completo solo para editores; si alguien guardó mientras tanto se busca más atrás", async () => {
  await crear();
  await guardar("dos", 1);
  await guardar("tres", 2);
  const r = await pedir("GET", { pagina: "placa", revision: "0", version: "2" }, "edi");
  assert.equal(r.status, 200);
  assert.deepEqual({ ...r.json.revision, actualizado: "" }, { n: 0, titulo: "Placa", md: "dos", autor: "edi", actualizado: "", version: 2 });
  await guardar("cuatro", 3);
  assert.equal((await pedir("GET", { pagina: "placa", revision: "0", version: "2" }, "edi")).json.revision.md, "dos", "la posición 0 ya es la 3");
  const lectora = await pedir("GET", { pagina: "placa", revision: "1", version: "2" }, "lectora");
  assert.equal(lectora.status, 403, "un texto retirado no vuelve a salir para quien solo lee");
  assert.doesNotMatch(JSON.stringify(lectora.json), /dos/);
  const lista = (await pedir("GET", { pagina: "placa", revisiones: "1" }, "lectora")).json.revisiones;
  assert.deepEqual(lista.map((x) => [x.autor, "titulo" in x]), Array(3).fill(["edi", false]), "sigue viendo quién cambió y cuándo, sin títulos retirados");
  assert.equal((await pedir("GET", { pagina: "placa", revisiones: "1" })).json.revisiones[0].md, undefined, "la lista sigue sin contenido");
});

test("versión anterior: posiciones y versiones mal formadas, límites y ausentes", async () => {
  await crear();
  await guardar("dos", 1);
  for (const q of [{ revision: "", version: "1" }, { revision: "-1", version: "1" }, { revision: "0" }, { revision: "0", version: "0" }, { revision: "50", version: "1" }, { revision: "1.5", version: "1" }, { revision: "0", version: "1e3" }]) {
    assert.equal((await pedir("GET", { pagina: "placa", ...q })).status, 400, JSON.stringify(q));
  }
  assert.equal((await pedir("GET", { pagina: "placa", revision: "49", version: "1" })).status, 404);
  assert.equal((await pedir("GET", { pagina: "placa", revision: "0", version: "9" })).status, 404);
  assert.equal((await pedir("GET", { pagina: "otra", revision: "0", version: "1" })).status, 404);
});

test("versión anterior: un proyecto restringido no se filtra, ni sin sesión, ni con el token de subida, ni tras borrar la página", async () => {
  const demo = { proyecto: "restringido-demo" };
  assert.equal((await crear(demo, "cyuxSz")).status, 201);
  await pedir("PUT", { ...demo, pagina: "placa", md: "SECRETO dos", version: 1 }, "cyuxSz");
  await pedir("PUT", { ...demo, pagina: "placa", md: "tres", version: 2 }, "cyuxSz");
  const q = { ...demo, pagina: "placa", revision: "0", version: "2" };
  assert.match((await pedir("GET", q, "cyuxSz")).json.revision.md, /SECRETO/);
  for (const login of ["edi", null]) {
    const r = await pedir("GET", q, login);
    assert.equal(r.status, login ? 403 : 401);
    assert.doesNotMatch(JSON.stringify(r.json), /SECRETO|Placa/);
  }
  assert.equal(permitidaConSubida("GET", "/api/hardware", new URLSearchParams({ ...BASE, ...q })), false);
  await pedir("DELETE", { ...demo, pagina: "placa", version: 3 }, "cyuxSz");
  assert.equal((await pedir("GET", q, "cyuxSz")).status, 404);
  assert.equal((await pedir("GET", { ...q, proyecto: "uuv" }, "edi")).status, 404, "la revisión no se alcanza desde otro proyecto");
});

test("restaurar crea una versión nueva y conserva la que había", async () => {
  await crear();
  await guardar("dos", 1);
  const r = await pedir("POST", { accion: "restaurar", pagina: "placa", revision: 0, version: 2 });
  assert.equal(r.json.pagina.version, 3);
  const { revisiones } = (await pedir("GET", { pagina: "placa", revisiones: "1" })).json;
  assert.deepEqual(revisiones.map((x) => x.version), [2, 1]);
});

test("restaurar: solo publica la versión elegida; si esa posición ya es otra, 409 y no escribe nada", async () => {
  await crear();
  await guardar("dos", 1);
  await guardar("tres", 2);
  // La lista se vio con la versión 1 en la posición 0; ahora ahí está la 2.
  const pedido = { accion: "restaurar", pagina: "placa", revision: 0, version: 3 };
  const r = await pedir("POST", { ...pedido, versionRevision: 1 });
  assert.deepEqual([r.status, r.json.codigo], [409, "revision"]);
  for (const versionRevision of [0, -1, 1.5, "2", null]) assert.equal((await pedir("POST", { ...pedido, versionRevision })).status, 400, String(versionRevision));
  const { pagina } = (await pedir("GET", { pagina: "placa" })).json;
  assert.deepEqual([pagina.md, pagina.version], ["tres", 3]);
  assert.equal((await pedir("GET", { pagina: "placa", revisiones: "1" })).json.revisiones.length, 2);
  const bien = await pedir("POST", { ...pedido, versionRevision: 2 });
  assert.deepEqual([bien.status, bien.json.pagina.md, bien.json.pagina.version], [200, "dos", 4]);
});

test("plantillas: en blanco igual que siempre; las demás traen tablas y preguntas; una desconocida no crea nada", async () => {
  assert.equal((await crear()).json.pagina.md, "# Placa\n");
  const r = await crear({ pagina: "p2", plantilla: "pruebas" });
  for (const x of ["Fecha", "Revisión", "Resultado", "Evidencia"]) assert.ok(r.json.pagina.md.includes(x), x);
  assert.match(r.json.pagina.md, /^# Placa\n/);
  for (const plantilla of ["otra", "", null, "constructor", "__proto__", ["pinout"]]) {
    assert.equal((await crear({ pagina: "p3", plantilla })).status, 400, String(plantilla));
  }
  assert.equal((await pedir("GET", { pagina: "p3" })).status, 404);
  assert.deepEqual(PLANTILLAS_PAGINA, ["blanco", "pinout", "pruebas", "montaje"]);
  const pagina = readFileSync(new URL("../src/pages/[project]/[disciplina].astro", import.meta.url), "utf8");
  assert.deepEqual([...pagina.matchAll(/name="plantilla" value="(\w+)"/g)].map((m) => m[1]), PLANTILLAS_PAGINA, "el diálogo ofrece las mismas");
});

test("plantillas iniciales y de página: con tablas o preguntas, sin «Pendiente de documentar» ni datos inventados", () => {
  const paginas = ["electronica", "mecanica"].flatMap((n) => JSON.parse(readFileSync(new URL(`../plantillas/${n}.json`, import.meta.url), "utf8")));
  for (const md of [...paginas.map((p) => p.md), ...PLANTILLAS_PAGINA.filter((x) => x !== "blanco").map((x) => mdDePlantilla("T", x))]) {
    assert.doesNotMatch(md, /pendiente de documentar/i);
    assert.match(md, /^\||¿/m);
    // Las filas de datos de las tablas están vacías: la primera fila es la cabecera y la segunda el separador.
    for (const t of md.match(/(?:^\|.*\|\n?)+/gm) ?? []) for (const fila of t.trim().split("\n").slice(2)) assert.match(fila, /^[|\s]+$/);
  }
});
