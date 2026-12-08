// Lote O3b: elegir versión en un conflicto (src/lib/borradores-cola.ts → resolverConflicto). Nada se publica sin que la
// persona elija. «Usar la mía» vuelve a enviar su texto sobre la versión actual del servidor (la que acaba de ver); si el
// servidor cambió otra vez, es otro 409 y el borrador sigue en conflicto. «Usar la del servidor» borra el borrador.
// Mismas reglas de envío que la cola: misma ruta relativa, sin Authorization, redirect manual y usuario en el cuerpo.
// Al final, «Usar la mía» pasa por el handler real de lib/hardware-core.mjs.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { almacenMemoria as fakeRedis } from "./fixtures/almacen-memoria.mjs";
import { DEMO } from "./fixtures/acceso-demo.mjs";

const cola = () => import("../src/lib/borradores-cola.ts");
const T0 = Date.parse("2026-12-08T12:00:00Z");

function almacenMemoria(inicial = []) {
  const m = new Map(inicial.map((b) => [b.id, structuredClone(b)]));
  return {
    m,
    async leer(id) {
      return m.has(id) ? structuredClone(m.get(id)) : null;
    },
    async guardar(b) {
      m.set(b.id, structuredClone(b));
    },
    async borrar(id) {
      m.delete(id);
    },
    async listar() {
      return [...m.values()].map((b) => structuredClone(b));
    },
  };
}

const conflicto = (extra = {}) => ({
  id: "c1",
  usuario: "edi",
  proyecto: "uuv",
  disciplina: "electronica",
  pagina: "pcb",
  md: "# PCB\nla mía",
  versionOrigen: 1,
  creado: T0 - 60_000,
  actualizado: T0 - 30_000,
  estado: "conflicto",
  versionServidor: 2,
  intentos: 0,
  proximoIntento: 0,
  ...extra,
});

function resp(status, json = null, extra = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    type: "basic",
    redirected: false,
    headers: new Headers(),
    json: async () => {
      if (json === null) throw new SyntaxError("no es JSON");
      return json;
    },
    ...extra,
  };
}

function fetchFalso(respuesta) {
  const llamadas = [];
  const f = async (url, init) => {
    llamadas.push({ url, init });
    if (respuesta instanceof Error) throw respuesta;
    return typeof respuesta === "function" ? respuesta(url, init) : respuesta;
  };
  f.llamadas = llamadas;
  return f;
}

async function resolver(almacen, opciones) {
  const { resolverConflicto } = await cola();
  assert.equal(typeof resolverConflicto, "function", "src/lib/borradores-cola.ts exporta resolverConflicto(deps)");
  return resolverConflicto({ almacen, usuario: "Edi", id: "c1", enLinea: () => true, ...opciones });
}

test("o3b · «Usar la mía»: un PUT con el texto del borrador sobre la versión actual del servidor; enviado borra el borrador", async () => {
  const a = almacenMemoria([conflicto()]);
  const pagina = { slug: "pcb", titulo: "PCB", md: "# PCB\nla mía", version: 6, autor: "edi", actualizado: "2026-12-08T12:00:00Z" };
  const f = fetchFalso(resp(200, { pagina }));
  const r = await resolver(a, { eleccion: "mia", versionServidor: 5, fetch: f });
  assert.equal(r.tipo, "enviado");
  assert.equal(r.version, 6);
  assert.deepEqual(r.pagina, pagina, "devuelve la página para pintarla");
  assert.equal(a.m.size, 0);
  assert.equal(f.llamadas.length, 1);
  const { url, init } = f.llamadas[0];
  assert.equal(url, "/api/hardware/");
  assert.equal(init.method, "PUT");
  assert.equal(init.credentials, "same-origin");
  assert.equal(init.redirect, "manual");
  assert.deepEqual([...new Headers(init.headers).keys()], ["content-type"], "sin Authorization ni otras cabeceras");
  assert.deepEqual(JSON.parse(init.body), { proyecto: "uuv", disciplina: "electronica", pagina: "pcb", md: "# PCB\nla mía", version: 5, usuario: "edi" });
});

test("o3b · «Usar la mía» sin la versión actual del servidor no envía nada (nunca se sobrescribe a ciegas)", async () => {
  for (const v of [undefined, null, 0, -1, 2.5, "5", NaN]) {
    const a = almacenMemoria([conflicto()]);
    const f = fetchFalso(resp(200, { pagina: { version: 9 } }));
    const r = await resolver(a, { eleccion: "mia", versionServidor: v, fetch: f });
    assert.equal(r.tipo, "nada", `versionServidor ${String(v)}`);
    assert.equal(f.llamadas.length, 0);
    assert.deepEqual(a.m.get("c1"), conflicto(), "el borrador sigue igual");
  }
});

test("o3b · «Usar la mía» y el servidor cambió otra vez: 409 de versión, el borrador sigue en conflicto con la versión nueva", async () => {
  const a = almacenMemoria([conflicto()]);
  const f = fetchFalso(resp(409, { error: "x", codigo: "version", version: 7 }));
  const r = await resolver(a, { eleccion: "mia", versionServidor: 5, fetch: f });
  assert.deepEqual(r, { tipo: "conflicto", versionServidor: 7 });
  const b = a.m.get("c1");
  assert.equal(b.estado, "conflicto");
  assert.equal(b.versionServidor, 7);
  assert.equal(b.md, "# PCB\nla mía", "el texto se conserva");
});

test("o3b · «Usar la mía» con la sesión vencida u otra cuenta: no cambia nada y avisa", async () => {
  for (const res of [resp(401, { error: "x" }), resp(403, { codigo: "usuario" }), resp(0, null, { type: "opaqueredirect" }), resp(302)]) {
    const a = almacenMemoria([conflicto()]);
    const r = await resolver(a, { eleccion: "mia", versionServidor: 5, fetch: fetchFalso(res) });
    assert.deepEqual(r, { tipo: "sesion" });
    assert.deepEqual(a.m.get("c1"), conflicto());
  }
});

test("o3b · «Usar la mía» sin permiso o con la página borrada: queda no enviable con su motivo", async () => {
  for (const [res, motivo] of [
    [resp(403, { error: "sin permiso" }), "permiso"],
    [resp(404, { error: "no existe" }), "no-existe"],
  ]) {
    const a = almacenMemoria([conflicto()]);
    const r = await resolver(a, { eleccion: "mia", versionServidor: 5, fetch: fetchFalso(res) });
    assert.deepEqual(r, { tipo: "bloqueado", motivo });
    assert.equal(a.m.get("c1").estado, "no-enviable");
    assert.equal(a.m.get("c1").motivo, motivo);
    assert.equal(a.m.get("c1").md, "# PCB\nla mía");
  }
});

test("o3b · «Usar la mía» sin red (o fallo transitorio): queda en cola sobre la versión que eligió", async () => {
  for (const f of [fetchFalso(new TypeError("Failed to fetch")), fetchFalso(resp(503)), fetchFalso(resp(409, { codigo: "candado" }))]) {
    const a = almacenMemoria([conflicto()]);
    const r = await resolver(a, { eleccion: "mia", versionServidor: 5, fetch: f });
    assert.deepEqual(r, { tipo: "en-cola" });
    const b = a.m.get("c1");
    assert.equal(b.estado, "pendiente");
    assert.equal(b.versionOrigen, 5, "la cola lo enviará sobre la versión que vio");
    assert.equal(b.intentos, 0);
    assert.equal(b.proximoIntento, 0);
    assert.equal(b.versionServidor, undefined);
    assert.equal(b.md, "# PCB\nla mía");
  }
  const a = almacenMemoria([conflicto()]);
  const f = fetchFalso(resp(200, { pagina: { version: 9 } }));
  const r = await resolver(a, { eleccion: "mia", versionServidor: 5, fetch: f, enLinea: () => false });
  assert.deepEqual(r, { tipo: "en-cola" }, "sin red no se intenta");
  assert.equal(f.llamadas.length, 0);
  assert.equal(a.m.get("c1").estado, "pendiente");
});

test("o3b · «Usar la del servidor» borra el borrador sin enviar nada", async () => {
  const a = almacenMemoria([conflicto(), conflicto({ id: "otro" })]);
  const f = fetchFalso(resp(200, { pagina: { version: 9 } }));
  const r = await resolver(a, { eleccion: "servidor", fetch: f });
  assert.deepEqual(r, { tipo: "descartado" });
  assert.equal(a.m.has("c1"), false);
  assert.equal(a.m.has("otro"), true);
  assert.equal(f.llamadas.length, 0);
});

test("o3b · resolverConflicto no toca borradores ajenos, en cola, ausentes ni elecciones desconocidas; nunca lanza", async () => {
  const casos = [
    ["de otra cuenta", conflicto({ usuario: "luis" }), "mia"],
    ["de otra cuenta (servidor)", conflicto({ usuario: "luis" }), "servidor"],
    ["en cola", conflicto({ estado: "pendiente" }), "mia"],
    ["en cola (servidor)", conflicto({ estado: "pendiente" }), "servidor"],
    ["elección rara", conflicto(), "las dos"],
  ];
  for (const [desc, b, eleccion] of casos) {
    const a = almacenMemoria([b]);
    const f = fetchFalso(resp(200, { pagina: { version: 9 } }));
    const r = await resolver(a, { eleccion, versionServidor: 5, fetch: f });
    assert.deepEqual(r, { tipo: "nada" }, desc);
    assert.equal(f.llamadas.length, 0, desc);
    assert.deepEqual(a.m.get("c1"), b, desc);
  }
  const vacio = almacenMemoria();
  assert.deepEqual(await resolver(vacio, { eleccion: "mia", versionServidor: 5, fetch: fetchFalso(resp(200)) }), { tipo: "nada" });
  const { resolverConflicto } = await cola();
  for (const deps of [null, undefined, {}, { almacen: null, usuario: "edi", id: "c1", eleccion: "mia", versionServidor: 5 }]) {
    assert.deepEqual(await resolverConflicto(deps), { tipo: "nada" });
  }
  const roto = { leer: async () => { throw new Error("IDB"); }, guardar: async () => {}, borrar: async () => {}, listar: async () => [] };
  assert.deepEqual(await resolver(roto, { eleccion: "mia", versionServidor: 5, fetch: fetchFalso(resp(200)) }), { tipo: "nada" });
});

test("o3b · «Usar la mía» con un borrador local de una versión vieja (Recuperar → comparar) también se puede publicar", async () => {
  const a = almacenMemoria([conflicto({ estado: "local", versionServidor: undefined })]);
  const f = fetchFalso(resp(200, { pagina: { slug: "pcb", md: "# PCB\nla mía", version: 6 } }));
  const r = await resolver(a, { eleccion: "mia", versionServidor: 5, fetch: f });
  assert.equal(r.tipo, "enviado");
  assert.equal(JSON.parse(f.llamadas[0].init.body).version, 5);
  assert.equal(a.m.size, 0);
});

test("o3b · resolverConflicto no manda Authorization aunque el borrador, las dependencias o el entorno traigan datos raros", async () => {
  const a = almacenMemoria([conflicto({ authorization: "Bearer vts_x", headers: { authorization: "Bearer y" }, url: "https://otro.example/", token: "t" })]);
  const f = fetchFalso(resp(200, { pagina: { version: 6 } }));
  Object.prototype.authorization = "Bearer contaminado";
  try {
    await resolver(a, { eleccion: "mia", versionServidor: 5, fetch: f, headers: { authorization: "x" }, init: { headers: { authorization: "z" } } });
  } finally {
    delete Object.prototype.authorization;
  }
  const { url, init } = f.llamadas[0];
  assert.equal(url, "/api/hardware/");
  assert.deepEqual([...new Headers(init.headers).keys()], ["content-type"]);
  for (const k of Object.keys(init)) assert.ok(["method", "credentials", "cache", "redirect", "headers", "body", "signal"].includes(k), `opción de más: ${k}`);
});

// ---------- de punta a punta con el handler real ----------

const SECRET = "s".repeat(40);
const ORIGIN = "https://docs.example";
const PLANTILLAS = { electronica: [{ slug: "pcb", titulo: "PCB", md: "# PCB\n" }] };
const PROYECTOS = [{ id: "uuv", disciplinas: { electronica: { plantilla: "electronica", editores: ["edi", "luis"] } } }];

beforeEach(() => {
  process.env.SESSION_SECRET = SECRET;
});

function cookieDe(login) {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`)}`;
}

async function servidor() {
  const { crearHandler } = await import("../lib/hardware-core.mjs");
  const handler = crearHandler({ env: { SESSION_SECRET: SECRET }, redis: fakeRedis(), proyectos: PROYECTOS, restringidos: DEMO, plantillas: PLANTILLAS, ahora: () => T0 });
  const pedir = (login, metodo, cuerpo) =>
    handler(
      new Request(`${ORIGIN}/api/hardware/`, {
        method: metodo,
        headers: { cookie: cookieDe(login), origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ proyecto: "uuv", disciplina: "electronica", ...cuerpo }),
      }),
    );
  assert.equal((await pedir("edi", "POST", { accion: "inicializar" })).status, 201);
  const leer = async () => (await (await handler(new Request(`${ORIGIN}/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=pcb`, { headers: { cookie: cookieDe("edi") } }))).json()).pagina;
  const fetchNavegador = (login) => async (url, init) => {
    const destino = new URL(url, ORIGIN);
    assert.equal(destino.origin, ORIGIN, "solo al mismo origen");
    const headers = new Headers(init.headers);
    headers.set("cookie", cookieDe(login));
    headers.set("origin", ORIGIN);
    return handler(new Request(destino, { ...init, headers }));
  };
  return { pedir, leer, fetchNavegador };
}

test("o3b · de punta a punta: con la versión vieja da otro 409; con la versión actual que vio la persona se publica su texto", async () => {
  const { pedir, leer, fetchNavegador } = await servidor();
  // Luis guarda mientras edi no tenía red: la página pasa a la versión 2.
  assert.equal((await pedir("luis", "PUT", { pagina: "pcb", md: "# PCB\nde luis", version: 1 })).status, 200);
  const a = almacenMemoria([conflicto({ versionOrigen: 1, versionServidor: undefined })]);
  const viejo = await resolver(a, { eleccion: "mia", versionServidor: 1, fetch: fetchNavegador("edi") });
  assert.deepEqual(viejo, { tipo: "conflicto", versionServidor: 2 });
  assert.equal((await leer()).md, "# PCB\nde luis", "nada se sobrescribe sin la versión actual");
  const actual = (await leer()).version;
  const r = await resolver(a, { eleccion: "mia", versionServidor: actual, fetch: fetchNavegador("edi") });
  assert.equal(r.tipo, "enviado");
  const p = await leer();
  assert.equal(p.md, "# PCB\nla mía");
  assert.equal(p.version, 3);
  assert.equal(a.m.size, 0);
});

test("o3b · de punta a punta: «Usar la mía» con la sesión de otra cuenta no escribe y el conflicto sigue", async () => {
  const { pedir, leer, fetchNavegador } = await servidor();
  assert.equal((await pedir("luis", "PUT", { pagina: "pcb", md: "# PCB\nde luis", version: 1 })).status, 200);
  const a = almacenMemoria([conflicto()]);
  const r = await resolver(a, { eleccion: "mia", versionServidor: 2, fetch: fetchNavegador("luis") });
  assert.deepEqual(r, { tipo: "sesion" });
  assert.equal(a.m.get("c1").estado, "conflicto");
  const p = await leer();
  assert.equal(p.md, "# PCB\nde luis");
  assert.equal(p.version, 2);
});
