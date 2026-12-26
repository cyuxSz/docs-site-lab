// Lote O3a (borradores sin conexión): el servidor y la conexión con el editor de hardware.
// - lib/hardware-core.mjs ya responde 409 { codigo: "version", version } si la versión de origen no coincide (guardas
//   en verde). Nuevo: el PUT acepta `usuario` (el login para el que se guardó el borrador). Si no coincide con el de la
//   sesión, 403 { codigo: "usuario" } sin escribir: un borrador de una cuenta nunca se publica con la sesión de otra.
// - src/scripts/hardware-editor.ts conecta el autoguardado y la cola (src/lib/borradores*.ts) sin tocar el layout,
//   el service worker ni el Worker.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { almacenMemoria as fakeRedis } from "./fixtures/almacen-memoria.mjs";
import { DEMO } from "./fixtures/acceso-demo.mjs";
import { sinLoPermitidoO4b } from "./fixtures/permitido-o4b.mjs";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

const SECRET = "s".repeat(40);
const ORIGIN = "https://docs.example";
const URL_API = `${ORIGIN}/api/hardware/`;
const T0 = Date.parse("2026-12-08T12:00:00Z");
const PLANTILLAS = { electronica: [{ slug: "pcb", titulo: "PCB", md: "# PCB\n" }] };
const PROYECTOS = [{ id: "uuv", disciplinas: { electronica: { plantilla: "electronica", editores: ["edi", "Luis"] } } }];
const BASE = { proyecto: "uuv", disciplina: "electronica" };

beforeEach(() => {
  process.env.SESSION_SECRET = SECRET;
});

function cookieDe(login) {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`)}`;
}
const instantanea = (redis) =>
  JSON.stringify([...redis.data].filter(([k]) => !k.includes(":rl:")).map(([k, v]) => [k, v instanceof Map ? [...v] : v instanceof Set ? [...v] : v]));

async function montar() {
  const { crearHandler } = await import("../lib/hardware-core.mjs");
  const redis = fakeRedis();
  const handler = crearHandler({ env: { SESSION_SECRET: SECRET }, redis, proyectos: PROYECTOS, restringidos: DEMO, plantillas: PLANTILLAS, ahora: () => T0 });
  const pedir = (method, login, body) =>
    handler(new Request(URL_API, { method, headers: { cookie: cookieDe(login), origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ ...BASE, ...body }) }));
  assert.equal((await pedir("POST", "edi", { accion: "inicializar" })).status, 201);
  return { handler, redis, pedir };
}

// ---------- servidor ----------

test("o3a · PUT con usuario de otra cuenta: 403 { codigo: usuario } y no escribe nada", async () => {
  const { redis, pedir } = await montar();
  const antes = instantanea(redis);
  const res = await pedir("PUT", "Luis", { pagina: "pcb", md: "# de edi", version: 1, usuario: "edi" });
  assert.equal(res.status, 403);
  const j = await res.json();
  assert.equal(j.codigo, "usuario");
  assert.equal(typeof j.error, "string");
  assert.equal(instantanea(redis), antes, "no cambia el almacén");
});

test("o3a · PUT con el usuario de la sesión (sin distinguir mayúsculas): 200 como siempre", async () => {
  const { pedir } = await montar();
  const res = await pedir("PUT", "Luis", { pagina: "pcb", md: "# nuevo", version: 1, usuario: "luis" });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).pagina.version, 2);
});

test("o3a · PUT con usuario que no es una cadena válida: 400", async () => {
  const { pedir } = await montar();
  for (const usuario of [5, "", null, ["edi"], "x".repeat(200), "edi\n"]) {
    assert.equal((await pedir("PUT", "edi", { pagina: "pcb", md: "# x", version: 1, usuario })).status, 400, JSON.stringify(usuario));
  }
});

test("o3a · guarda: PUT sin usuario sigue igual (200; el editor actual no lo manda)", async () => {
  const { pedir } = await montar();
  assert.equal((await pedir("PUT", "edi", { pagina: "pcb", md: "# x", version: 1 })).status, 200);
});

test("o3a · guarda: versión de origen vieja → 409 { codigo: version, version } también con usuario; el texto del servidor no cambia", async () => {
  const { pedir, handler } = await montar();
  assert.equal((await pedir("PUT", "edi", { pagina: "pcb", md: "# uno", version: 1 })).status, 200);
  const res = await pedir("PUT", "edi", { pagina: "pcb", md: "# dos", version: 1 });
  assert.equal(res.status, 409);
  const j = await res.json();
  assert.equal(j.codigo, "version");
  assert.equal(j.version, 2);
  const pag = await handler(new Request(`${URL_API}?proyecto=uuv&disciplina=electronica&pagina=pcb`, { headers: { cookie: cookieDe("edi") } }));
  assert.equal((await pag.json()).pagina.md, "# uno");
});

test("o3a · guarda: el permiso de edición se vuelve a comprobar al enviar (lectora → 403 sin codigo usuario)", async () => {
  const { pedir } = await montar();
  const res = await pedir("PUT", "ana", { pagina: "pcb", md: "# x", version: 1, usuario: "ana" });
  assert.equal(res.status, 403);
  assert.notEqual((await res.json()).codigo, "usuario");
});

// ---------- editor ----------

test("o3a · el editor de hardware conecta el autoguardado y la cola", () => {
  const src = leer("src/scripts/hardware-editor.ts") + leer("src/scripts/hardware-borradores.ts") + leer("src/scripts/hardware-conflicto.ts");
  assert.match(src, /from "\.\.\/lib\/borradores"/);
  assert.match(src, /from "\.\.\/lib\/borradores-cola"/);
  for (const f of ["abrirAlmacen(", "crearAutoguardado(", "crearCola(", "conectarCola(", ".guardarYa(", ".marcarPendiente(", ".marcarConflicto(", ".terminar("]) {
    assert.ok(src.includes(f), `falta ${f}`);
  }
  assert.match(src, /\.yo\b/, "el usuario sale de la respuesta de la API (yo)");
  assert.match(src, /indexedDB/);
  assert.match(src, /navigator\.locks/);
  assert.match(src, /"offline"/, "al perder la red se guarda al momento");
  assert.match(src, /MENSAJE_EN_COLA/);
  assert.match(src, /excluir/, "la cola no envía la sesión abierta en el editor");
});

test("o3a · el editor sigue sin innerHTML y los archivos compartidos con otros lotes no cambian de forma", () => {
  const src = leer("src/scripts/hardware-editor.ts") + leer("src/scripts/hardware-borradores.ts") + leer("src/scripts/hardware-conflicto.ts");
  assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML/);
  // Lo de O3 vive en módulos propios: ni el layout, ni el service worker, ni pwa.ts, ni el Worker los importan.
  // O4b: «Salir» (pwa.ts y su diálogo en Base.astro) borra la base de borradores; solo eso se admite (ver la fixture).
  for (const rel of ["src/layouts/Base.astro", "public/sw.js", "src/lib/pwa.ts", "worker/index.mjs"]) {
    assert.doesNotMatch(sinLoPermitidoO4b(rel, leer(rel)), /borradores/, rel);
  }
});
