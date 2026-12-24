// Lote O3a (borradores sin conexión): la cola de envío. src/lib/borradores-cola.ts sube los borradores en estado
// «pendiente» del usuario de la sesión al volver la red, al abrir la página o al volver a la pestaña. Siempre al mismo
// origen (`/api/hardware/`, relativa y fija), con la cookie de la sesión y el mismo mecanismo que el editor
// (application/json; el Origin lo pone el navegador), sin Authorization. Con 409 de versión guarda el borrador como
// conflicto; con 401 o una redirección espera sin tocar nada; con 403 lo deja como no enviable; y reintenta lo
// transitorio con espera creciente y tope.
//
// Al final, el envío pasa por el handler real de lib/hardware-core.mjs para comprobar el 409 de punta a punta.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { almacenMemoria as fakeRedis } from "./fixtures/almacen-memoria.mjs";
import { DEMO } from "./fixtures/acceso-demo.mjs";

const cola = () => import("../src/lib/borradores-cola.ts");
const borr = () => import("../src/lib/borradores.ts");

const T0 = Date.parse("2026-12-08T12:00:00Z");

function almacenMemoria(inicial = []) {
  const m = new Map(inicial.map((b) => [b.id, structuredClone(b)]));
  const ops = [];
  return {
    m,
    ops,
    async leer(id) {
      ops.push(["leer", id]);
      return m.has(id) ? structuredClone(m.get(id)) : null;
    },
    async guardar(b) {
      ops.push(["guardar", b.id]);
      m.set(b.id, structuredClone(b));
    },
    async borrar(id) {
      ops.push(["borrar", id]);
      m.delete(id);
    },
    async listar() {
      return [...m.values()].map((b) => structuredClone(b));
    },
  };
}

const borrador = (extra = {}) => ({
  id: "b1",
  usuario: "edi",
  proyecto: "uuv",
  disciplina: "electronica",
  pagina: "pcb",
  md: "# PCB\nsin red",
  versionOrigen: 3,
  creado: T0 - 60_000,
  actualizado: T0 - 30_000,
  estado: "pendiente",
  intentos: 0,
  proximoIntento: 0,
  ...extra,
});

// Respuesta falsa: como la de fetch, con status, type, redirected, url, headers y json().
function resp(status, json = null, { type = "basic", redirected = false, url = "https://docs.example/api/hardware/", headers = {} } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    type,
    redirected,
    url,
    headers: new Headers(headers),
    async json() {
      if (json === null) throw new SyntaxError("no es JSON");
      return json;
    },
  };
}

// fetch falso: responde en orden con lo que se le dé (una función recibe url e init); registra cada llamada.
function fetchFalso(...respuestas) {
  const llamadas = [];
  const f = async (url, init) => {
    llamadas.push({ url, init });
    const r = respuestas.length > 1 ? respuestas.shift() : respuestas[0];
    if (r instanceof Error) throw r;
    return typeof r === "function" ? r(url, init) : r;
  };
  f.llamadas = llamadas;
  return f;
}

async function procesar(almacen, fetch, extra = {}) {
  const { procesarCola } = await cola();
  return procesarCola({ almacen, usuario: "Edi", fetch, ahora: () => T0, enLinea: () => true, ...extra });
}

// ---------- la petición ----------

test("o3a · peticionEnvio: PUT a /api/hardware/ (relativa), mismo origen, JSON, sin Authorization ni cookies, redirect manual", async () => {
  const { peticionEnvio, URL_ENVIO } = await cola();
  assert.equal(URL_ENVIO, "/api/hardware/");
  const p = peticionEnvio(borrador());
  assert.equal(p.url, "/api/hardware/");
  assert.equal(p.init.method, "PUT");
  assert.equal(p.init.credentials, "same-origin");
  assert.equal(p.init.cache, "no-store");
  assert.equal(p.init.redirect, "manual", "una redirección al login no se sigue: se trata como sesión vencida");
  const cab = new Headers(p.init.headers);
  assert.equal(cab.get("content-type"), "application/json");
  assert.deepEqual([...cab.keys()], ["content-type"], "ninguna otra cabecera (ni Authorization ni Cookie)");
  assert.deepEqual(JSON.parse(p.init.body), { proyecto: "uuv", disciplina: "electronica", pagina: "pcb", md: "# PCB\nsin red", version: 3, usuario: "edi" });
});

test("o3a · peticionEnvio ignora campos de más del borrador y devuelve null si algo no es válido (no se envía nada raro)", async () => {
  const { peticionEnvio } = await cola();
  const p = peticionEnvio(borrador({ url: "https://otro.example/robar", origen: "https://otro.example", token: "vts_abc", headers: { authorization: "Bearer x" } }));
  assert.equal(p.url, "/api/hardware/");
  const texto = JSON.stringify(p);
  for (const x of ["otro.example", "vts_", "Bearer"]) assert.ok(!texto.includes(x), `no lleva ${x}`);
  for (const malo of [{ proyecto: "https://otro.example" }, { proyecto: "../admin" }, { disciplina: "a/b" }, { pagina: "../x" }, { versionOrigen: 0 }, { versionOrigen: "3" }, { md: null }, { usuario: "" }, { md: "á".repeat(110 * 1024) }]) {
    assert.equal(peticionEnvio(borrador(malo)), null, JSON.stringify(malo).slice(0, 50));
  }
});

// ---------- clasificar la respuesta ----------

test("o3a · clasificarRespuesta: tabla de respuestas", async () => {
  const { clasificarRespuesta } = await cola();
  const casos = [
    [resp(200, { pagina: { slug: "pcb", version: 4 } }), { tipo: "enviado", version: 4 }],
    [resp(409, { error: "La página cambió", codigo: "version", version: 5 }), { tipo: "conflicto", versionServidor: 5 }],
    [resp(409, { error: "Hay otro guardado en curso", codigo: "candado" }), { tipo: "reintentar" }],
    [resp(401, { error: "Sesión requerida" }), { tipo: "sesion" }],
    [resp(0, null, { type: "opaqueredirect" }), { tipo: "sesion" }],
    [resp(302, null), { tipo: "sesion" }],
    [resp(200, null, { redirected: true, url: "https://docs.example/auth/login" }), { tipo: "sesion" }],
    [resp(200, null), { tipo: "sesion" }], // 200 sin el JSON de la API (p. ej. HTML de login): no se da por enviado
    [resp(403, { error: "La sesión es de otra cuenta", codigo: "usuario" }), { tipo: "sesion" }],
    [resp(403, { error: "Solo los editores pueden escribir" }), { tipo: "bloqueado", motivo: "permiso" }],
    [resp(403, { error: "Origen no permitido" }), { tipo: "bloqueado", motivo: "permiso" }],
    [resp(404, { error: "Página no encontrada" }), { tipo: "bloqueado", motivo: "no-existe" }],
    [resp(400, { error: "Versión inválida" }), { tipo: "bloqueado", motivo: "invalido" }],
    [resp(413, { error: "Contenido demasiado grande" }), { tipo: "bloqueado", motivo: "invalido" }],
    [resp(415, { error: "Se requiere application/json" }), { tipo: "bloqueado", motivo: "invalido" }],
    [resp(503, { error: "Documentación no disponible" }), { tipo: "reintentar" }],
    [resp(500, null), { tipo: "reintentar" }],
    [null, { tipo: "reintentar" }], // sin red o tiempo agotado
  ];
  for (const [r, esperado] of casos) {
    const json = r ? await r.json().catch(() => null) : null;
    const c = clasificarRespuesta(r, json);
    for (const [k, v] of Object.entries(esperado)) assert.equal(c[k], v, `${r?.status ?? "sin red"} ${r?.type ?? ""} ${JSON.stringify(json)}: ${k}`);
  }
});

test("o3a · clasificarRespuesta: 429 reintenta respetando Retry-After", async () => {
  const { clasificarRespuesta } = await cola();
  const c = clasificarRespuesta(resp(429, { error: "Demasiadas escrituras" }, { headers: { "retry-after": "40" } }), { error: "Demasiadas escrituras" });
  assert.equal(c.tipo, "reintentar");
  assert.equal(c.retryAfterS, 40);
});

test("o3a · esperaReintento: crece al doble desde ESPERA_BASE_MS, con tope; Retry-After alarga pero no pasa del tope", async () => {
  const { esperaReintento, ESPERA_BASE_MS, ESPERA_TOPE_MS, MAX_INTENTOS } = await cola();
  assert.ok(ESPERA_BASE_MS >= 1000);
  assert.ok(ESPERA_TOPE_MS <= 60 * 60 * 1000 && ESPERA_TOPE_MS > ESPERA_BASE_MS);
  assert.ok(Number.isInteger(MAX_INTENTOS) && MAX_INTENTOS >= 3 && MAX_INTENTOS <= 20);
  assert.equal(esperaReintento(1), ESPERA_BASE_MS);
  assert.equal(esperaReintento(2), ESPERA_BASE_MS * 2);
  assert.equal(esperaReintento(3), ESPERA_BASE_MS * 4);
  assert.equal(esperaReintento(60), ESPERA_TOPE_MS);
  assert.equal(esperaReintento(1, 1e9), ESPERA_TOPE_MS);
  assert.equal(esperaReintento(1, (ESPERA_BASE_MS * 3) / 1000), ESPERA_BASE_MS * 3);
  assert.equal(esperaReintento(3, 1), ESPERA_BASE_MS * 4, "un Retry-After corto no acorta la espera");
});

// ---------- procesar la cola ----------

test("o3a · enviado (200): borra el borrador y cuenta uno enviado", async () => {
  const a = almacenMemoria([borrador()]);
  const f = fetchFalso(resp(200, { pagina: { slug: "pcb", version: 4, md: "# PCB\nsin red" } }));
  const r = await procesar(a, f);
  assert.equal(f.llamadas.length, 1);
  assert.equal(f.llamadas[0].url, "/api/hardware/");
  assert.equal(a.m.size, 0);
  assert.equal(r.enviados, 1);
  assert.equal(r.sesion, false);
  assert.equal(r.pendientes, 0);
});

test("o3a · enviado, pero el borrador cambió mientras tanto (otra pestaña): no se borra; pasa a la versión nueva y espera a que se confirme", async () => {
  const a = almacenMemoria([borrador()]);
  const f = fetchFalso(async () => {
    a.m.set("b1", { ...a.m.get("b1"), md: "# PCB\nmás texto", actualizado: T0 });
    return resp(200, { pagina: { slug: "pcb", version: 4 } });
  });
  await procesar(a, f);
  const b = a.m.get("b1");
  assert.ok(b, "no se pierde lo escrito después");
  assert.equal(b.md, "# PCB\nmás texto");
  assert.equal(b.versionOrigen, 4);
  assert.equal(b.estado, "local", "ese texto no se confirmó: la cola no lo envía sola");
  await procesar(a, f);
  assert.equal(f.llamadas.length, 1);
});

test("o3a · enviado, pero solo cambió el título: tampoco se publica sin confirmar", async () => {
  const a = almacenMemoria([borrador()]);
  const f = fetchFalso(async () => {
    a.m.set("b1", { ...a.m.get("b1"), titulo: "Sin confirmar" });
    return resp(200, { pagina: { slug: "pcb", version: 4 } });
  });
  await procesar(a, f);
  await procesar(a, f);
  const { titulo, versionOrigen, estado } = a.m.get("b1");
  assert.deepEqual([titulo, versionOrigen, estado, f.llamadas.length], ["Sin confirmar", 4, "local", 1]);
});

test("o3a · enviado, pero el registro ya partía de otra versión: es otro trabajo y no se toca", async () => {
  const a = almacenMemoria([borrador()]);
  const otro = { ...a.m.get("b1"), md: "otro", versionOrigen: 9, estado: "conflicto" };
  await procesar(a, fetchFalso(async () => {
    a.m.set("b1", otro);
    return resp(200, { pagina: { slug: "pcb", version: 4 } });
  }));
  assert.deepEqual(a.m.get("b1"), otro);
});

test("o3a · 409 de versión: el borrador se queda como conflicto con la versión del servidor y no se reintenta", async () => {
  const a = almacenMemoria([borrador()]);
  const f = fetchFalso(resp(409, { error: "La página cambió", codigo: "version", version: 6 }));
  const r = await procesar(a, f);
  const b = a.m.get("b1");
  assert.equal(b.estado, "conflicto");
  assert.equal(b.versionServidor, 6);
  assert.equal(b.md, "# PCB\nsin red", "el texto local no se pierde");
  assert.equal(b.versionOrigen, 3);
  assert.equal(r.conflictos, 1);
  await procesar(a, f);
  assert.equal(f.llamadas.length, 1, "un conflicto no se vuelve a enviar solo");
});

test("o3a · sesión vencida (401 o redirección): para la cola, no borra ni cuenta intentos, y avisa con sesion: true", async () => {
  for (const r0 of [resp(401, { error: "Sesión requerida" }), resp(0, null, { type: "opaqueredirect" }), resp(200, null, { redirected: true, url: "https://docs.example/auth/login" })]) {
    const inicial = [borrador({ id: "b1", creado: 1 }), borrador({ id: "b2", pagina: "potencia", creado: 2 })];
    const a = almacenMemoria(inicial);
    const f = fetchFalso(r0);
    const r = await procesar(a, f);
    assert.equal(r.sesion, true);
    assert.equal(f.llamadas.length, 1, "tras el primer 401 no se sigue enviando");
    assert.deepEqual([...a.m.values()], inicial, "nada cambia: los borradores esperan");
  }
});

test("o3a · 403 (sin permiso de edición): no enviable, sin reintentos, y la cola sigue con los demás", async () => {
  const a = almacenMemoria([borrador({ id: "b1", creado: 1 }), borrador({ id: "b2", pagina: "potencia", creado: 2 })]);
  const f = fetchFalso(resp(403, { error: "Solo los editores pueden escribir" }), resp(200, { pagina: { slug: "potencia", version: 4 } }));
  const r = await procesar(a, f);
  const b1 = a.m.get("b1");
  assert.equal(b1.estado, "no-enviable");
  assert.equal(b1.motivo, "permiso");
  assert.equal(b1.md, "# PCB\nsin red", "se conserva el texto");
  assert.equal(r.bloqueados, 1);
  assert.equal(r.enviados, 1);
  assert.equal(a.m.has("b2"), false);
  await procesar(a, f);
  assert.equal(f.llamadas.length, 2, "un no enviable no se reintenta");
});

test("o3a · transitorio (503, sin red, candado): intentos + 1 y próximo intento con espera; no se envía antes de tiempo", async () => {
  const { ESPERA_BASE_MS } = await cola();
  for (const r0 of [resp(503, { error: "x" }), new TypeError("Failed to fetch"), resp(409, { codigo: "candado" })]) {
    const a = almacenMemoria([borrador()]);
    const f = fetchFalso(r0);
    await procesar(a, f);
    const b = a.m.get("b1");
    assert.equal(b.estado, "pendiente");
    assert.equal(b.intentos, 1);
    assert.equal(b.proximoIntento, T0 + ESPERA_BASE_MS);
    await procesar(a, f, { ahora: () => T0 + ESPERA_BASE_MS - 1 });
    assert.equal(f.llamadas.length, 1, "antes de la espera no se reintenta");
    await procesar(a, f, { ahora: () => T0 + ESPERA_BASE_MS });
    assert.equal(f.llamadas.length, 2);
    assert.equal(a.m.get("b1").intentos, 2);
  }
});

test("o3a · reintentos con tope: al llegar a MAX_INTENTOS queda no enviable (motivo reintentos), sin bucle infinito", async () => {
  const { MAX_INTENTOS } = await cola();
  // Lote g2-offline: el tope se compara con intentosServidor (solo sube con respuesta), no con intentos.
  const a = almacenMemoria([borrador({ intentos: MAX_INTENTOS - 1, intentosServidor: MAX_INTENTOS - 1 })]);
  const f = fetchFalso(resp(503, { error: "x" }));
  await procesar(a, f);
  const b = a.m.get("b1");
  assert.equal(b.estado, "no-enviable");
  assert.equal(b.motivo, "reintentos");
  await procesar(a, f, { ahora: () => T0 + 10 * 24 * 3600e3 });
  assert.equal(f.llamadas.length, 1);
});

test("o3a · solo se envían los pendientes del usuario de la sesión: ni de otro usuario, ni locales, ni conflictos", async () => {
  const inicial = [
    borrador({ id: "otro", usuario: "ana" }),
    borrador({ id: "local", estado: "local" }),
    borrador({ id: "conf", estado: "conflicto", versionServidor: 9 }),
    borrador({ id: "bloq", estado: "no-enviable", motivo: "permiso" }),
  ];
  const a = almacenMemoria(inicial);
  const f = fetchFalso(resp(200, { pagina: { slug: "pcb", version: 4 } }));
  const r = await procesar(a, f);
  assert.equal(f.llamadas.length, 0);
  assert.deepEqual([...a.m.values()], inicial, "no se tocan");
  assert.equal(r.enviados, 0);
});

test("o3a · sin red (enLinea false), sin login o sin almacén: no hace ninguna petición", async () => {
  const a = almacenMemoria([borrador()]);
  const f = fetchFalso(resp(200, { pagina: { version: 4 } }));
  await procesar(a, f, { enLinea: () => false });
  await procesar(a, f, { usuario: "" });
  await procesar(a, f, { usuario: null });
  await procesar(null, f);
  assert.equal(f.llamadas.length, 0);
  assert.equal(a.m.size, 1);
});

test("o3a · orden por antigüedad, excluye la sesión abierta en el editor y vuelve a leer cada borrador antes de enviarlo", async () => {
  const a = almacenMemoria([borrador({ id: "nuevo", pagina: "b", creado: 3 }), borrador({ id: "viejo", pagina: "a", creado: 1 }), borrador({ id: "abierto", pagina: "c", creado: 2 })]);
  const f = fetchFalso((url, init) => resp(200, { pagina: { slug: JSON.parse(init.body).pagina, version: 4 } }));
  await procesar(a, f, { excluir: () => "abierto" });
  assert.deepEqual(f.llamadas.map((l) => JSON.parse(l.init.body).pagina), ["a", "b"]);
  assert.ok(a.m.has("abierto"));
  for (const id of ["viejo", "nuevo"]) assert.ok(a.ops.some(([op, x]) => op === "leer" && x === id), `relee ${id}`);
  // Si entre listar y enviar el borrador desaparece (enviado por otra pestaña), no se envía.
  const b = almacenMemoria([borrador()]);
  const lista = b.listar;
  b.listar = async () => {
    const l = await lista();
    b.m.clear();
    return l;
  };
  const g = fetchFalso(resp(200, { pagina: { version: 4 } }));
  await procesar(b, g);
  assert.equal(g.llamadas.length, 0);
});

test("o3a · borrador con datos inválidos en el almacén: no se envía y queda no enviable (inválido)", async () => {
  const a = almacenMemoria([borrador({ proyecto: "https://otro.example" })]);
  const f = fetchFalso(resp(200, { pagina: { version: 4 } }));
  await procesar(a, f);
  assert.equal(f.llamadas.length, 0);
  assert.equal(a.m.get("b1").estado, "no-enviable");
  assert.equal(a.m.get("b1").motivo, "invalido");
});

test("o3a · procesarCola nunca lanza: almacén que falla o fetch que lanza algo raro", async () => {
  const roto = { leer: async () => { throw new Error("x"); }, guardar: async () => { throw new Error("x"); }, borrar: async () => { throw new Error("x"); }, listar: async () => { throw new Error("x"); } };
  const r = await procesar(roto, fetchFalso(resp(200, {})));
  assert.equal(typeof r, "object");
  const a = almacenMemoria([borrador()]);
  await procesar(a, async () => { throw "cadena"; });
  assert.equal(a.m.get("b1").intentos, 1);
});

// ---------- una sola cola a la vez ----------

test("o3a · crearCola: una ejecución a la vez (la segunda llamada devuelve la misma promesa)", async () => {
  const { crearCola } = await cola();
  const a = almacenMemoria([borrador()]);
  let soltar;
  const f = fetchFalso(() => new Promise((r) => (soltar = () => r(resp(200, { pagina: { version: 4 } })))));
  const c = crearCola({ almacen: a, usuario: "edi", fetch: f, ahora: () => T0, enLinea: () => true });
  const p1 = c.ejecutar();
  const p2 = c.ejecutar();
  assert.equal(p1, p2);
  await new Promise((r) => setTimeout(r, 5));
  soltar();
  await p1;
  assert.equal(f.llamadas.length, 1);
  await c.ejecutar();
  assert.equal(f.llamadas.length, 1, "ya no queda nada");
});

test("o3a · crearCola usa navigator.locks (ifAvailable) para no enviar lo mismo desde dos pestañas", async () => {
  const { crearCola } = await cola();
  const pedidos = [];
  const ocupado = { request: async (nombre, opciones, fn) => (pedidos.push([nombre, opciones]), fn(null)) };
  const a = almacenMemoria([borrador()]);
  const f = fetchFalso(resp(200, { pagina: { version: 4 } }));
  await crearCola({ almacen: a, usuario: "edi", fetch: f, ahora: () => T0, enLinea: () => true, locks: ocupado }).ejecutar();
  assert.equal(pedidos[0][0], "vtdocs-borradores-cola");
  assert.equal(pedidos[0][1].ifAvailable, true);
  assert.equal(f.llamadas.length, 0, "con el candado en otra pestaña no envía");
  const libre = { request: async (n, o, fn) => fn({ name: n }) };
  await crearCola({ almacen: a, usuario: "edi", fetch: f, ahora: () => T0, enLinea: () => true, locks: libre }).ejecutar();
  assert.equal(f.llamadas.length, 1);
});

test("o3a · conectarCola: ejecuta con online y al volver a la pestaña (visible); devuelve cómo quitar los oyentes; nunca lanza", async () => {
  const { conectarCola } = await cola();
  const oyentes = (base = {}) => {
    const m = new Map();
    return Object.assign(base, {
      m,
      addEventListener: (t, fn) => m.set(t, fn),
      removeEventListener: (t, fn) => m.get(t) === fn && m.delete(t),
    });
  };
  const win = oyentes();
  const doc = oyentes({ visibilityState: "visible" });
  let n = 0;
  const quitar = conectarCola(win, doc, { ejecutar: async () => void n++ });
  win.m.get("online")();
  doc.m.get("visibilitychange")();
  doc.visibilityState = "hidden";
  doc.m.get("visibilitychange")();
  assert.equal(n, 2);
  quitar();
  assert.equal(win.m.size + doc.m.size, 0);
  assert.equal(typeof conectarCola(null, null, null), "function");
});

// ---------- de punta a punta con el handler real ----------

const SECRET = "s".repeat(40);
const ORIGIN = "https://docs.example";
const PLANTILLAS = { electronica: [{ slug: "pcb", titulo: "PCB", md: "# PCB\n" }] };
const PROYECTOS = [{ id: "uuv", disciplinas: { electronica: { plantilla: "electronica", editores: ["edi"] } } }];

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
  const ini = await handler(new Request(`${ORIGIN}/api/hardware/`, { method: "POST", headers: { cookie: cookieDe("edi"), origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ proyecto: "uuv", disciplina: "electronica", accion: "inicializar" }) }));
  assert.equal(ini.status, 201);
  // fetch del navegador simulado: resuelve la URL relativa contra el origen y añade la cookie y el Origin (como el navegador).
  const fetchNavegador = (login) => async (url, init) => {
    const destino = new URL(url, ORIGIN);
    assert.equal(destino.origin, ORIGIN, "la cola solo pide al mismo origen");
    const headers = new Headers(init.headers);
    if (login) headers.set("cookie", cookieDe(login));
    headers.set("origin", ORIGIN);
    return handler(new Request(destino, { ...init, headers }));
  };
  return { handler, fetchNavegador };
}

test("o3a · de punta a punta: el borrador se sube; el mismo borrador otra vez da 409 de versión y queda como conflicto", async () => {
  const { fetchNavegador } = await servidor();
  const a = almacenMemoria([borrador({ id: "x", versionOrigen: 1, md: "# PCB\ndesde el móvil" })]);
  const r1 = await procesar(a, fetchNavegador("edi"));
  assert.equal(r1.enviados, 1);
  assert.equal(a.m.size, 0);
  const b = almacenMemoria([borrador({ id: "y", versionOrigen: 1, md: "# PCB\ndesde la laptop" })]);
  const r2 = await procesar(b, fetchNavegador("edi"));
  assert.equal(r2.conflictos, 1);
  assert.equal(b.m.get("y").estado, "conflicto");
  assert.equal(b.m.get("y").versionServidor, 2);
  assert.equal(b.m.get("y").md, "# PCB\ndesde la laptop");
});

test("o3a · de punta a punta: sin sesión (401) espera; con la sesión de otra cuenta no escribe y espera; sin permiso queda no enviable", async () => {
  const { fetchNavegador, handler } = await servidor();
  const sin = almacenMemoria([borrador({ versionOrigen: 1 })]);
  assert.equal((await procesar(sin, fetchNavegador(null))).sesion, true);
  assert.equal(sin.m.get("b1").estado, "pendiente");
  // La pestaña cree que es «edi», pero la cookie ya es de otra cuenta editora: el servidor no escribe.
  const PROY2 = [{ id: "uuv", disciplinas: { electronica: { plantilla: "electronica", editores: ["edi", "luis"] } } }];
  const { crearHandler } = await import("../lib/hardware-core.mjs");
  const redis = fakeRedis();
  const h2 = crearHandler({ env: { SESSION_SECRET: SECRET }, redis, proyectos: PROY2, restringidos: DEMO, plantillas: PLANTILLAS, ahora: () => T0 });
  await h2(new Request(`${ORIGIN}/api/hardware/`, { method: "POST", headers: { cookie: cookieDe("edi"), origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ proyecto: "uuv", disciplina: "electronica", accion: "inicializar" }) }));
  const ajena = almacenMemoria([borrador({ versionOrigen: 1, md: "de edi" })]);
  const fLuis = async (url, init) => h2(new Request(new URL(url, ORIGIN), { ...init, headers: { ...init.headers, cookie: cookieDe("luis"), origin: ORIGIN } }));
  const r = await procesar(ajena, fLuis);
  assert.equal(r.sesion, true);
  assert.equal(ajena.m.get("b1").estado, "pendiente");
  const pag = await h2(new Request(`${ORIGIN}/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=pcb`, { headers: { cookie: cookieDe("luis") } }));
  assert.equal((await pag.json()).pagina.md, "# PCB\n", "no se escribió con la cuenta equivocada");
  // Lectora sin permiso de edición.
  const lectora = almacenMemoria([borrador({ usuario: "ana", versionOrigen: 1 })]);
  const r3 = await procesar(lectora, fetchNavegador("ana"), { usuario: "ana" });
  assert.equal(r3.bloqueados, 1);
  assert.equal(lectora.m.get("b1").estado, "no-enviable");
  // Ni el envío sin sesión (401) ni el de la lectora sin permiso (403) escribieron en el servidor real.
  const tras = await handler(new Request(`${ORIGIN}/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=pcb`, { headers: { cookie: cookieDe("edi") } }));
  assert.equal(tras.status, 200);
  const pagina = (await tras.json()).pagina;
  assert.equal(pagina.md, "# PCB\n", "la página sigue como la plantilla");
  assert.equal(pagina.version, 1, "sin versiones nuevas");
});

test("o3a · los módulos de borradores no usan Authorization, cookies, localStorage, URLs absolutas ni innerHTML", async () => {
  const { readFileSync } = await import("node:fs");
  for (const rel of ["../src/lib/borradores.ts", "../src/lib/borradores-cola.ts"]) {
    const src = readFileSync(new URL(rel, import.meta.url), "utf8");
    assert.doesNotMatch(src, /authorization/i, rel);
    assert.doesNotMatch(src, /document\.cookie|docs_session|vts_/, rel);
    assert.doesNotMatch(src, /localStorage|sessionStorage/, rel);
    assert.doesNotMatch(src, /https?:\/\//, rel);
    assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML/, rel);
  }
  const { BD_BORRADORES } = await borr();
  assert.equal(BD_BORRADORES, "vtdocs-borradores");
});
