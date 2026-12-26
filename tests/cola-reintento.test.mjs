// Lote «cola-reintento»: la cola de borradores se reintenta sola. Antes solo corría al abrir la página, con el evento
// «online» y al volver a la pestaña: con el servidor caído y navigator.onLine en true, un borrador pendiente que falló
// por red no se volvía a intentar hasta recargar. Ahora cada ejecución dice en `reintentoMs` cuánto falta para el
// siguiente intento automático (null si no hay nada que reintentar solo) y conReintento() programa un único
// temporizador con esa espera. Todo con reloj falso: ningún test espera tiempo real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sinComentarios } from "./fixtures/sin-comentarios.mjs";

const cola = () => import("../src/lib/borradores-cola.ts");

const T0 = Date.parse("2026-12-12T12:00:00Z");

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

function resp(status, json = null, { type = "basic", redirected = false, headers = {} } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    type,
    redirected,
    url: "https://docs.example/api/hardware/",
    headers: new Headers(headers),
    async json() {
      if (json === null) throw new SyntaxError("no es JSON");
      return json;
    },
  };
}

// fetch falso: responde en orden (la última respuesta se repite); un Error se lanza; registra cada llamada.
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

const OK = () => resp(200, { pagina: { version: 4 } });
const SIN_RED = () => new TypeError("Failed to fetch");

async function procesar(almacen, fetch, extra = {}) {
  const { procesarCola } = await cola();
  return procesarCola({ almacen, usuario: "Edi", fetch, ahora: () => T0, enLinea: () => true, ...extra });
}

// Deja terminar todas las promesas encadenadas (setImmediate no está en el reloj falso).
const vaciar = async () => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
};

// Reloj falso de setTimeout y Date. avanzar() mueve el tiempo y deja terminar lo que se disparó.
function relojFalso(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: T0 });
  return async (ms) => {
    t.mock.timers.tick(ms);
    await vaciar();
  };
}

// Cola falsa: cada ejecución devuelve el siguiente resultado de la lista (el último se repite).
function colaFalsa(...resultados) {
  const c = {
    n: 0,
    async ejecutar() {
      c.n++;
      const r = resultados.length > 1 ? resultados.shift() : resultados[0];
      if (r instanceof Error) throw r;
      return typeof r === "function" ? r() : r;
    },
  };
  return c;
}

const res = (reintentoMs, extra = {}) => ({ enviados: 0, conflictos: 0, bloqueados: 0, sesion: false, pendientes: reintentoMs === null ? 0 : 1, reintentoMs, ...extra });

async function reintento(colaBase, opciones) {
  const { conReintento } = await cola();
  assert.equal(typeof conReintento, "function", "falta exportar conReintento en borradores-cola.ts");
  return conReintento(colaBase, opciones);
}

// ---------- 1. constantes ----------

test("cola-reintento · 1 · la espera va de 15 s a un tope de 5 min; MAX_INTENTOS sigue en 8", async () => {
  const { ESPERA_BASE_MS, ESPERA_TOPE_MS, MAX_INTENTOS, esperaReintento } = await cola();
  assert.equal(ESPERA_BASE_MS, 15_000);
  assert.equal(ESPERA_TOPE_MS, 5 * 60 * 1000);
  assert.equal(MAX_INTENTOS, 8);
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7, 20].map((n) => esperaReintento(n)),
    [15_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000, 300_000],
  );
  assert.equal(esperaReintento(1, 60), 60_000, "Retry-After alarga la espera");
  assert.equal(esperaReintento(1, 3600), 300_000, "pero nunca pasa del tope");
});

// ---------- 2. sin respuesta no agota los intentos ----------

test("cola-reintento · 2 · sin respuesta (sin red o tiempo agotado) el borrador nunca pasa a no enviable: sigue pendiente con la espera en el tope", async () => {
  const { MAX_INTENTOS, ESPERA_TOPE_MS } = await cola();
  for (const intentos of [MAX_INTENTOS - 1, MAX_INTENTOS, MAX_INTENTOS + 30]) {
    const a = almacenMemoria([borrador({ intentos })]);
    const r = await procesar(a, fetchFalso(SIN_RED()));
    const b = a.m.get("b1");
    assert.equal(b.estado, "pendiente", `con ${intentos} intentos previos sigue pendiente`);
    assert.equal(b.motivo, undefined);
    assert.equal(b.intentos, intentos + 1);
    assert.equal(b.proximoIntento, T0 + ESPERA_TOPE_MS);
    assert.equal(r.bloqueados, 0);
    assert.equal(r.pendientes, 1);
  }
});

test("cola-reintento · 2 · con respuesta del servidor (503, 429, 409 de candado) el tope de MAX_INTENTOS sigue: queda no enviable por reintentos", async () => {
  const { MAX_INTENTOS } = await cola();
  for (const r0 of [resp(503, { error: "x" }), resp(429, { error: "x" }, { headers: { "retry-after": "5" } }), resp(409, { codigo: "candado" })]) {
    // Lote g2-offline: el tope se compara con intentosServidor (solo sube con respuesta), no con intentos.
    const a = almacenMemoria([borrador({ intentos: MAX_INTENTOS - 1, intentosServidor: MAX_INTENTOS - 1 })]);
    const r = await procesar(a, fetchFalso(r0));
    assert.equal(a.m.get("b1").estado, "no-enviable");
    assert.equal(a.m.get("b1").motivo, "reintentos");
    assert.equal(r.reintentoMs, null, "lo que ya no es pendiente no pide reintento");
  }
});

// ---------- 3. reintentoMs de procesarCola ----------

test("cola-reintento · 3 · fallo transitorio: reintentoMs es lo que falta para el próximo intento (con Retry-After y con tope)", async () => {
  const { ESPERA_BASE_MS, ESPERA_TOPE_MS } = await cola();
  const casos = [
    [SIN_RED(), ESPERA_BASE_MS],
    [resp(503, { error: "x" }), ESPERA_BASE_MS],
    [resp(500, null), ESPERA_BASE_MS],
    [resp(409, { codigo: "candado" }), ESPERA_BASE_MS],
    [resp(429, { error: "x" }), ESPERA_BASE_MS],
    [resp(429, { error: "x" }, { headers: { "retry-after": "60" } }), 60_000],
    [resp(429, { error: "x" }, { headers: { "retry-after": "999999" } }), ESPERA_TOPE_MS],
  ];
  for (const [r0, espera] of casos) {
    const a = almacenMemoria([borrador()]);
    const r = await procesar(a, fetchFalso(r0));
    assert.equal(a.m.get("b1").estado, "pendiente");
    assert.equal(r.reintentoMs, espera, `respuesta ${r0 instanceof Error ? "sin red" : r0.status}`);
  }
});

test("cola-reintento · 3 · reintentoMs es el del pendiente que antes toca y cuenta también los que aún no vencen", async () => {
  const a = almacenMemoria([
    borrador({ id: "b1", intentos: 2, proximoIntento: T0 + 40_000 }),
    borrador({ id: "b2", pagina: "bom", intentos: 3, proximoIntento: T0 + 90_000 }),
  ]);
  const f = fetchFalso(OK());
  const r = await procesar(a, f);
  assert.equal(f.llamadas.length, 0, "ninguno ha vencido");
  assert.equal(r.reintentoMs, 40_000);
  const r2 = await procesar(a, f, { ahora: () => T0 + 40_000 });
  assert.equal(f.llamadas.length, 1);
  assert.equal(r2.reintentoMs, 50_000, "queda b2");
});

test("cola-reintento · 3 · reintentoMs es null si no hay nada que reintentar solo: cola vacía, enviado, 4xx de bloqueo, conflicto 409 de versión", async () => {
  assert.equal((await procesar(almacenMemoria([]), fetchFalso(OK()))).reintentoMs, null, "cola vacía");
  assert.equal((await procesar(almacenMemoria([borrador()]), fetchFalso(OK()))).reintentoMs, null, "enviado");
  for (const s of [403, 404, 400, 413, 415]) {
    const a = almacenMemoria([borrador()]);
    const r = await procesar(a, fetchFalso(resp(s, { error: "x" })));
    assert.equal(a.m.get("b1").estado, "no-enviable");
    assert.equal(r.reintentoMs, null, `${s} no se reintenta`);
  }
  const a = almacenMemoria([borrador()]);
  const r = await procesar(a, fetchFalso(resp(409, { codigo: "version", version: 9 })));
  assert.equal(a.m.get("b1").estado, "conflicto");
  assert.equal(r.reintentoMs, null, "el conflicto de versión no se reintenta");
});

test("cola-reintento · 3 · reintentoMs es null con la sesión vencida (401, redirección, 200 sin JSON), sin red declarada, sin login, sin almacén y con solo borradores excluidos o de otro estado", async () => {
  for (const r0 of [resp(401, { error: "x" }), resp(0, null, { type: "opaqueredirect" }), resp(302, null), resp(200, null), resp(403, { codigo: "usuario" })]) {
    const a = almacenMemoria([borrador()]);
    const r = await procesar(a, fetchFalso(r0));
    assert.equal(r.sesion, true);
    assert.equal(a.m.get("b1").estado, "pendiente");
    assert.equal(r.reintentoMs, null, "con la sesión vencida no se programa nada");
  }
  const a = almacenMemoria([borrador({ intentos: 1, proximoIntento: T0 + 15_000 })]);
  const f = fetchFalso(OK());
  assert.equal((await procesar(a, f, { enLinea: () => false })).reintentoMs, null, "sin red: lo relanza el evento online");
  assert.equal((await procesar(a, f, { usuario: "" })).reintentoMs, null, "sin login");
  assert.equal((await procesar(null, f)).reintentoMs, null, "sin almacén");
  assert.equal((await procesar(a, f, { excluir: () => ["b1"] })).reintentoMs, null, "el de la sesión abierta del editor no cuenta");
  const otros = almacenMemoria([borrador({ estado: "local" }), borrador({ id: "b2", estado: "conflicto" }), borrador({ id: "b3", estado: "no-enviable" }), borrador({ id: "b4", usuario: "otra" })]);
  assert.equal((await procesar(otros, f)).reintentoMs, null, "solo cuentan los pendientes del usuario");
  assert.equal(f.llamadas.length, 0);
});

test("cola-reintento · 3 · si la red se cae a mitad de la ejecución, reintentoMs es null", async () => {
  let enLinea = true;
  const a = almacenMemoria([borrador(), borrador({ id: "b2", pagina: "bom", creado: T0 - 1000 })]);
  const f = fetchFalso(() => {
    enLinea = false;
    throw new TypeError("Failed to fetch");
  });
  const r = await procesar(a, f, { enLinea: () => enLinea });
  assert.equal(f.llamadas.length, 1);
  assert.equal(r.pendientes, 2);
  assert.equal(r.reintentoMs, null);
});

// ---------- 4. candado ocupado ----------

test("cola-reintento · 4 · crearCola con el candado en otra pestaña: no envía y pide volver a mirar en ESPERA_BASE_MS (null si no hay red)", async () => {
  const { crearCola, ESPERA_BASE_MS } = await cola();
  const ocupado = { request: async (n, o, fn) => fn(null) };
  const a = almacenMemoria([borrador()]);
  const f = fetchFalso(OK());
  const r = await crearCola({ almacen: a, usuario: "edi", fetch: f, ahora: () => T0, enLinea: () => true, locks: ocupado }).ejecutar();
  assert.equal(f.llamadas.length, 0);
  assert.equal(r.reintentoMs, ESPERA_BASE_MS);
  const r2 = await crearCola({ almacen: a, usuario: "edi", fetch: f, ahora: () => T0, enLinea: () => false, locks: ocupado }).ejecutar();
  assert.equal(r2.reintentoMs, null);
  const roto = { request: async () => Promise.reject(new Error("locks roto")) };
  const r3 = await crearCola({ almacen: a, usuario: "edi", fetch: f, ahora: () => T0, enLinea: () => true, locks: roto }).ejecutar();
  assert.equal(r3.reintentoMs, null, "si el candado falla, no se programa nada");
});

// ---------- 5. el plazo libera aunque fetch no termine nunca ----------

test("cola-reintento · 5 · un envío que no termina nunca (fetch ignora la señal) se suelta a los PLAZO_ENVIO_MS: libera la ejecución en curso y el candado, y cuenta como fallo transitorio", async (t) => {
  const avanzar = relojFalso(t);
  const { crearCola, PLAZO_ENVIO_MS, ESPERA_BASE_MS } = await cola();
  let tomados = 0;
  let sueltos = 0;
  const locks = {
    request: async (n, o, fn) => {
      tomados++;
      try {
        return await fn({ name: n });
      } finally {
        sueltos++;
      }
    },
  };
  const a = almacenMemoria([borrador()]);
  const colgado = fetchFalso(() => new Promise(() => {}));
  let turno = 0;
  const f = (url, init) => (turno++ === 0 ? colgado(url, init) : Promise.resolve(OK()));
  const c = crearCola({ almacen: a, usuario: "edi", fetch: f, ahora: () => Date.now(), enLinea: () => true, locks });
  let r = null;
  const p1 = c.ejecutar();
  void p1.then((x) => (r = x));
  await vaciar();
  assert.equal(colgado.llamadas.length, 1);
  assert.ok(colgado.llamadas[0].init.signal instanceof AbortSignal, "el envío lleva señal para cortarlo");
  await avanzar(PLAZO_ENVIO_MS - 1);
  assert.equal(r, null, "antes del plazo sigue en curso");
  await avanzar(1);
  assert.ok(r, "al vencer el plazo la ejecución termina aunque fetch siga colgado");
  assert.equal(colgado.llamadas[0].init.signal.aborted, true);
  assert.equal(sueltos, 1, "el candado se libera");
  assert.equal(a.m.get("b1").estado, "pendiente");
  assert.equal(a.m.get("b1").intentos, 1);
  assert.equal(r.reintentoMs, ESPERA_BASE_MS);
  // La siguiente ejecución es nueva (no la promesa colgada) y envía.
  await avanzar(ESPERA_BASE_MS);
  const p2 = c.ejecutar();
  assert.notEqual(p2, p1);
  let r2 = null;
  void p2.then((x) => (r2 = x));
  await vaciar();
  assert.ok(r2, "la segunda ejecución termina");
  assert.equal(r2.enviados, 1);
  assert.equal(tomados, 2);
  assert.equal(sueltos, 2);
});

test("cola-reintento · 5 · también se suelta si lo que no termina es leer el cuerpo de la respuesta", async (t) => {
  const avanzar = relojFalso(t);
  const { crearCola, PLAZO_ENVIO_MS } = await cola();
  const a = almacenMemoria([borrador()]);
  const f = fetchFalso({ ...resp(200), json: () => new Promise(() => {}) });
  const c = crearCola({ almacen: a, usuario: "edi", fetch: f, ahora: () => Date.now(), enLinea: () => true });
  let r = null;
  void c.ejecutar().then((x) => (r = x));
  await avanzar(PLAZO_ENVIO_MS);
  assert.ok(r, "la ejecución termina");
  assert.equal(r.enviados, 0);
  assert.equal(a.m.get("b1").estado, "pendiente");
  assert.equal(a.m.get("b1").intentos, 1);
});

// ---------- 6. conReintento: un temporizador con la espera de la última ejecución ----------

test("cola-reintento · 6 · de punta a punta: el pendiente que falla por red se reintenta solo a los 15 s y a los 30 s, sin eventos online ni visibilitychange, y al subir no queda temporizador", async (t) => {
  const avanzar = relojFalso(t);
  const { crearCola, ESPERA_TOPE_MS } = await cola();
  const a = almacenMemoria([borrador()]);
  const f = fetchFalso(SIN_RED(), SIN_RED(), OK());
  const base = crearCola({ almacen: a, usuario: "edi", fetch: f, ahora: () => Date.now(), enLinea: () => true });
  const viva = await reintento(base, { visible: () => true });
  const r = await viva.ejecutar();
  assert.equal(r.pendientes, 1, "ejecutar devuelve el resultado de la cola");
  assert.equal(f.llamadas.length, 1);
  await avanzar(14_999);
  assert.equal(f.llamadas.length, 1, "antes de los 15 s no reintenta");
  await avanzar(1);
  assert.equal(f.llamadas.length, 2, "a los 15 s reintenta solo");
  assert.equal(a.m.get("b1").intentos, 2);
  await avanzar(29_999);
  assert.equal(f.llamadas.length, 2);
  await avanzar(1);
  assert.equal(f.llamadas.length, 3, "a los 30 s vuelve a intentar");
  assert.equal(a.m.size, 0, "subió y se borró");
  await avanzar(ESPERA_TOPE_MS * 3);
  assert.equal(f.llamadas.length, 3, "con la cola vacía no queda temporizador");
});

test("cola-reintento · 6 · un solo temporizador: varias ejecuciones seguidas programan un único reintento, y cada resultado sustituye al anterior", async (t) => {
  const avanzar = relojFalso(t);
  const c = colaFalsa(res(15_000));
  const viva = await reintento(c, { visible: () => true });
  await Promise.all([viva.ejecutar(), viva.ejecutar(), viva.ejecutar()]);
  await viva.ejecutar();
  assert.equal(c.n, 4);
  await avanzar(15_000);
  assert.equal(c.n, 5, "un solo reintento, no uno por ejecución");
  await avanzar(14_999);
  assert.equal(c.n, 5);
  await avanzar(1);
  assert.equal(c.n, 6);
  // Una ejecución a mitad de la espera (p. ej. por el evento online) reinicia el plazo con su propio resultado.
  await avanzar(10_000);
  await viva.ejecutar();
  assert.equal(c.n, 7);
  await avanzar(14_999);
  assert.equal(c.n, 7, "el temporizador viejo se canceló");
  await avanzar(1);
  assert.equal(c.n, 8);
});

test("cola-reintento · 6 · la espera se acota entre ESPERA_BASE_MS y ESPERA_TOPE_MS, y sin reintentoMs válido no se programa nada", async (t) => {
  const avanzar = relojFalso(t);
  const { ESPERA_BASE_MS, ESPERA_TOPE_MS } = await cola();
  const corta = colaFalsa(res(0), res(null));
  await (await reintento(corta, { visible: () => true })).ejecutar();
  await avanzar(ESPERA_BASE_MS - 1);
  assert.equal(corta.n, 1, "nunca antes de ESPERA_BASE_MS (sin bucle caliente)");
  await avanzar(1);
  assert.equal(corta.n, 2);
  await avanzar(ESPERA_TOPE_MS * 2);
  assert.equal(corta.n, 2, "con reintentoMs null se limpia");

  const larga = colaFalsa(res(24 * 3600e3), res(null));
  await (await reintento(larga, { visible: () => true })).ejecutar();
  await avanzar(ESPERA_TOPE_MS - 1);
  assert.equal(larga.n, 1);
  await avanzar(1);
  assert.equal(larga.n, 2, "nunca después de ESPERA_TOPE_MS");

  for (const raro of [undefined, null, "x", 7, {}, res(undefined), res("15000"), res(NaN), res(Infinity), res(-5), res(15_000, { sesion: true })]) {
    const c = colaFalsa(raro);
    const viva = await reintento(c, { visible: () => true });
    await viva.ejecutar();
    await avanzar(ESPERA_TOPE_MS * 2);
    assert.equal(c.n, 1, `sin programar con ${JSON.stringify(raro) ?? String(raro)}`);
  }
});

// ---------- 7. pestaña oculta, señal de la página, cancelar ----------

test("cola-reintento · 7 · con la pestaña oculta el temporizador no envía ni se reprograma; al volver, la siguiente ejecución lo retoma", async (t) => {
  const avanzar = relojFalso(t);
  const { ESPERA_TOPE_MS } = await cola();
  let visible = true;
  const c = colaFalsa(res(15_000));
  const viva = await reintento(c, { visible: () => visible });
  await viva.ejecutar();
  visible = false;
  await avanzar(15_000);
  assert.equal(c.n, 1, "oculta: no envía");
  await avanzar(ESPERA_TOPE_MS * 3);
  assert.equal(c.n, 1, "y no deja un temporizador girando en segundo plano");
  visible = true;
  await viva.ejecutar(); // lo que hace conectarCola con visibilitychange
  assert.equal(c.n, 2);
  await avanzar(15_000);
  assert.equal(c.n, 3, "de vuelta en la pestaña se reintenta solo otra vez");
  // Si visible() lanza, se trata como oculta: no envía.
  const c2 = colaFalsa(res(15_000));
  const viva2 = await reintento(c2, {
    visible: () => {
      throw new Error("x");
    },
  });
  await viva2.ejecutar();
  await avanzar(ESPERA_TOPE_MS);
  assert.equal(c2.n, 1);
});

test("cola-reintento · 7 · la señal de la página cancela el temporizador y, ya abortada, nunca se programa otro", async (t) => {
  const avanzar = relojFalso(t);
  const { ESPERA_TOPE_MS } = await cola();
  const ctl = new AbortController();
  const c = colaFalsa(res(15_000));
  const viva = await reintento(c, { visible: () => true, senal: ctl.signal });
  await viva.ejecutar();
  ctl.abort();
  await avanzar(ESPERA_TOPE_MS * 2);
  assert.equal(c.n, 1, "abortada: el temporizador pendiente no dispara");
  await viva.ejecutar();
  assert.equal(c.n, 2, "ejecutar a mano sigue pasando a la cola");
  await avanzar(ESPERA_TOPE_MS * 2);
  assert.equal(c.n, 2, "pero no vuelve a programar");

  // Abortada mientras hay una ejecución en curso: su resultado tampoco programa.
  const ctl2 = new AbortController();
  let soltar;
  const lenta = colaFalsa(() => new Promise((r) => (soltar = () => r(res(15_000)))));
  const viva2 = await reintento(lenta, { visible: () => true, senal: ctl2.signal });
  const p = viva2.ejecutar();
  await vaciar();
  ctl2.abort();
  soltar();
  await p;
  await avanzar(ESPERA_TOPE_MS * 2);
  assert.equal(lenta.n, 1);

  // Una señal ya abortada al crear: igual.
  const ya = AbortSignal.abort();
  const c3 = colaFalsa(res(15_000));
  await (await reintento(c3, { visible: () => true, senal: ya })).ejecutar();
  await avanzar(ESPERA_TOPE_MS * 2);
  assert.equal(c3.n, 1);
});

test("cola-reintento · 7 · cancelar() quita el temporizador y descarta el resultado de la ejecución en curso; una ejecución posterior vuelve a programar", async (t) => {
  const avanzar = relojFalso(t);
  const { ESPERA_TOPE_MS } = await cola();
  const c = colaFalsa(res(15_000));
  const viva = await reintento(c, { visible: () => true });
  await viva.ejecutar();
  viva.cancelar();
  viva.cancelar();
  await avanzar(ESPERA_TOPE_MS * 2);
  assert.equal(c.n, 1, "cancelado: no dispara");

  let soltar;
  const lenta = colaFalsa(
    () => new Promise((r) => (soltar = () => r(res(15_000)))),
    res(15_000),
  );
  const viva2 = await reintento(lenta, { visible: () => true });
  const p = viva2.ejecutar();
  await vaciar();
  viva2.cancelar();
  soltar();
  await p;
  await avanzar(ESPERA_TOPE_MS * 2);
  assert.equal(lenta.n, 1, "la ejecución que estaba en curso al cancelar no programa");
  await viva2.ejecutar();
  await avanzar(15_000);
  assert.equal(lenta.n, 3, "una ejecución nueva sí");
});

test("cola-reintento · 7 · conReintento nunca lanza: cola que falla, cola nula u opciones raras; sin visible() se toma como visible", async (t) => {
  const avanzar = relojFalso(t);
  const { conReintento, ESPERA_TOPE_MS } = await cola();
  assert.equal(typeof conReintento, "function", "falta exportar conReintento en borradores-cola.ts");
  const rota = colaFalsa(new Error("x"));
  const viva = conReintento(rota, { visible: () => true });
  const r = await viva.ejecutar();
  assert.deepEqual(r, { enviados: 0, conflictos: 0, bloqueados: 0, sesion: false, pendientes: 0, reintentoMs: null });
  await avanzar(ESPERA_TOPE_MS * 2);
  assert.equal(rota.n, 1, "una cola que falla no programa nada");
  for (const [c, o] of [[null, undefined], [undefined, null], [{}, {}], [{ ejecutar: 5 }, { visible: 5, senal: "x" }]]) {
    const v = conReintento(c, o);
    assert.equal((await v.ejecutar()).reintentoMs, null);
    v.cancelar();
  }
  const c = colaFalsa(res(15_000));
  await conReintento(c).ejecutar();
  await avanzar(15_000);
  assert.equal(c.n, 2, "sin opciones: visible por defecto");
});

// ---------- 8. cableado en el editor (guarda documental) ----------

test("cola-reintento · 8 · el editor envuelve la cola con conReintento (visibilidad y señal de la página) y la usa al abrir, en conectarCola y al terminar la sesión; al cerrarse el almacén cancela", () => {
  const src = sinComentarios(readFileSync(new URL("../src/scripts/hardware-borradores.ts", import.meta.url), "utf8"));
  assert.ok(/import\s*\{[^}]*\bconReintento\b[^}]*\}\s*from\s*"\.\.\/lib\/borradores-cola"/.test(src), "importa conReintento");
  const m = /(\w+)\s*=\s*conReintento\(\s*colaConAviso\s*,\s*\{([^}]*)\}/.exec(src);
  assert.ok(m, "nombre = conReintento(colaConAviso, { … })");
  const [, nombre, opciones] = m;
  assert.ok(/visible:\s*\(\)\s*=>\s*document\.visibilityState\s*===\s*"visible"/.test(opciones), 'visible: () => document.visibilityState === "visible"');
  assert.ok(/\bsenal\b/.test(opciones), "pasa la señal de la página");
  assert.ok(new RegExp(`conectarCola\\(\\s*conSenal\\(window\\)\\s*,\\s*conSenal\\(document\\)\\s*,\\s*${nombre}\\s*\\)`).test(src), "conectarCola recibe la cola con reintento");
  assert.ok(!/conectarCola\([^;]*colaConAviso\s*\)/.test(src), "conectarCola ya no recibe colaConAviso directamente");
  assert.ok(!/void\s+colaConAviso\.ejecutar\(\)/.test(src), "la ejecución al abrir pasa por la cola con reintento");
  assert.ok(new RegExp(`void\\s+${nombre}\\??\\.ejecutar\\(\\)`).test(src), "ejecuta al abrir");
  const cerrar = /function alCerrarAlmacen\([^)]*\)\s*\{([\s\S]*?)\n  \}/.exec(src);
  assert.ok(cerrar, "alCerrarAlmacen");
  assert.ok(new RegExp(`${nombre}\\??\\.cancelar\\(\\)`).test(cerrar[1]), "alCerrarAlmacen cancela el reintento");
  const terminar = /async function terminarSesion\([^)]*\)\s*\{([\s\S]*?)\n  \}/.exec(src);
  assert.ok(terminar, "terminarSesion");
  assert.ok(new RegExp(`${nombre}\\??\\.ejecutar\\(\\)`).test(terminar[1]), "al terminar la sesión del editor se ejecuta la cola (sus pendientes dejan de estar excluidos)");
});
