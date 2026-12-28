// Lote «cola-reintento» (revisión 1): con la página abierta desde la caché y el Worker caído, la petición que dice quién
// es el usuario (la del índice, con `yo`; el equivalente de /auth/me) falla por red y la cola ni se armaba: no había
// ningún PUT hasta recargar. Ahora esperarSesion() la reintenta con la misma espera acotada de la cola (15 s a 5 min),
// también al volver «online» o a la pestaña visible, y solo cuando responde con sesión válida arma la cola.
// Todo con reloj falso y fetch falso.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sinComentarios } from "./fixtures/sin-comentarios.mjs";

const lib = () => import("../src/lib/borradores-cola.ts");
const T0 = Date.parse("2026-12-12T12:00:00Z");

const vaciar = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
};
function relojFalso(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: T0 });
  return async (ms) => {
    t.mock.timers.tick(ms);
    await vaciar();
  };
}

// Objetivo de eventos mínimo.
function objetivo(extra = {}) {
  const oyentes = new Map();
  return {
    ...extra,
    addEventListener(tipo, fn) {
      oyentes.set(tipo, [...(oyentes.get(tipo) ?? []), fn]);
    },
    removeEventListener(tipo, fn) {
      oyentes.set(tipo, (oyentes.get(tipo) ?? []).filter((f) => f !== fn));
    },
    async emitir(tipo) {
      for (const fn of oyentes.get(tipo) ?? []) fn({ type: tipo });
      await vaciar();
    },
  };
}

const SESION = { status: 200, json: { yo: "Edi", paginas: [] } };
const SIN_RED = { status: 0, json: null, fallo: "red" };
const TIMEOUT = { status: 0, json: null, fallo: "timeout" };

// pedir falso: responde en orden (la última se repite) y cuenta llamadas.
function pedirFalso(...respuestas) {
  const f = async () => {
    f.n++;
    return respuestas.length > 1 ? respuestas.shift() : respuestas[0];
  };
  f.n = 0;
  return f;
}

async function armar(t, pedir, extra = {}) {
  const { esperarSesion } = await lib();
  assert.equal(typeof esperarSesion, "function", "falta exportar esperarSesion en borradores-cola.ts");
  const avanzar = relojFalso(t);
  const ctl = new AbortController();
  const win = objetivo();
  const doc = objetivo({ visibilityState: "visible" });
  const usuarios = [];
  const h = esperarSesion({
    pedir,
    alSesion: (u) => usuarios.push(u),
    visible: () => doc.visibilityState === "visible",
    senal: ctl.signal,
    win,
    doc,
    ...extra,
  });
  return { avanzar, ctl, win, doc, usuarios, h };
}

test("cola-reintento-auth · 1 · red caída: reintenta con la espera de la cola y, al responder con sesión, avisa una sola vez", async (t) => {
  const pedir = pedirFalso(SIN_RED, TIMEOUT, { status: 503, json: null }, SESION);
  const { avanzar, usuarios, h } = await armar(t, pedir);
  await h.intentar();
  assert.equal(pedir.n, 1);
  await avanzar(14_999);
  assert.equal(pedir.n, 1, "antes de 15 s no hay otro intento");
  await avanzar(1);
  assert.equal(pedir.n, 2);
  await avanzar(29_999);
  assert.equal(pedir.n, 2, "la espera crece (30 s)");
  await avanzar(1);
  assert.equal(pedir.n, 3);
  await avanzar(60_000);
  assert.equal(pedir.n, 4, "1 min y responde");
  assert.deepEqual(usuarios, ["Edi"]);
  await avanzar(10 * 60_000);
  assert.equal(pedir.n, 4, "con sesión ya no se reintenta");
  assert.equal(usuarios.length, 1);
});

test("cola-reintento-auth · 2 · la espera se acota en 5 min", async (t) => {
  const pedir = pedirFalso(SIN_RED);
  const { avanzar, h } = await armar(t, pedir);
  await h.intentar();
  for (const ms of [15_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000]) await avanzar(ms);
  assert.equal(pedir.n, 8);
  await avanzar(299_999);
  assert.equal(pedir.n, 8);
  await avanzar(1);
  assert.equal(pedir.n, 9, "nunca se rinde ni pasa de 5 min");
});

test("cola-reintento-auth · 3 · un 401 real no arma nada ni reintenta; tampoco una respuesta sin sesión", async (t) => {
  for (const r of [{ status: 401, json: { error: "no" } }, { status: 403, json: null }, { status: 200, json: null }, { status: 200, json: { yo: "" } }]) {
    const pedir = pedirFalso(r);
    const { avanzar, usuarios, h } = await armar(t, pedir);
    await h.intentar();
    await avanzar(30 * 60_000);
    assert.equal(pedir.n, 1, `status ${r.status}: un solo intento`);
    assert.deepEqual(usuarios, []);
    t.mock.timers.reset();
  }
});

test("cola-reintento-auth · 4 · un 401 tras un fallo de red corta los reintentos", async (t) => {
  const pedir = pedirFalso(SIN_RED, { status: 401, json: null });
  const { avanzar, usuarios, h } = await armar(t, pedir);
  await h.intentar();
  await avanzar(15_000);
  assert.equal(pedir.n, 2);
  await avanzar(60 * 60_000);
  assert.equal(pedir.n, 2);
  assert.deepEqual(usuarios, []);
});

test("cola-reintento-auth · 5 · volver «online» o a la pestaña visible dispara un intento sin esperar y hay un solo temporizador", async (t) => {
  const pedir = pedirFalso(SIN_RED, SIN_RED, SIN_RED, SESION);
  const { avanzar, win, doc, usuarios, h } = await armar(t, pedir);
  await h.intentar();
  assert.equal(pedir.n, 1);
  await win.emitir("online");
  assert.equal(pedir.n, 2, "online");
  doc.visibilityState = "hidden";
  await doc.emitir("visibilitychange");
  assert.equal(pedir.n, 2, "oculta no intenta");
  doc.visibilityState = "visible";
  await doc.emitir("visibilitychange");
  assert.equal(pedir.n, 3, "visible");
  // El temporizador anterior se sustituyó: tras el último intento falta la espera completa y no se acumulan.
  await avanzar(60_000 - 1);
  assert.equal(pedir.n, 3);
  await avanzar(1);
  assert.equal(pedir.n, 4);
  assert.deepEqual(usuarios, ["Edi"]);
});

test("cola-reintento-auth · 6 · pestaña oculta: el temporizador no intenta y al volver se intenta una vez", async (t) => {
  const pedir = pedirFalso(SIN_RED);
  const { avanzar, doc, h } = await armar(t, pedir);
  await h.intentar();
  doc.visibilityState = "hidden";
  await avanzar(60 * 60_000);
  assert.equal(pedir.n, 1, "sin intentos con la pestaña oculta");
  doc.visibilityState = "visible";
  await doc.emitir("visibilitychange");
  assert.equal(pedir.n, 2);
  await avanzar(15_000 * 2);
  assert.equal(pedir.n, 3, "y sigue el ritmo");
});

test("cola-reintento-auth · 7 · dos eventos a la vez no lanzan dos peticiones", async (t) => {
  let suelta;
  let n = 0;
  const pedir = async () => {
    n++;
    return new Promise((r) => (suelta = r));
  };
  const { win, usuarios, h } = await armar(t, pedir);
  const p = h.intentar();
  await win.emitir("online");
  await win.emitir("online");
  assert.equal(n, 1);
  suelta(SESION);
  await p;
  assert.deepEqual(usuarios, ["Edi"]);
});

test("cola-reintento-auth · 8 · señal abortada o cancelar(): ni intentos pendientes, ni nuevos, ni arma nada", async (t) => {
  const pedir = pedirFalso(SIN_RED, SESION);
  const { avanzar, ctl, win, usuarios, h } = await armar(t, pedir);
  await h.intentar();
  ctl.abort();
  await avanzar(10 * 60_000);
  await win.emitir("online");
  assert.equal(pedir.n, 1);
  assert.deepEqual(usuarios, []);
  await h.intentar();
  assert.equal(pedir.n, 1, "abortada no pide");

  t.mock.timers.reset();
  const pedir2 = pedirFalso(SIN_RED, SESION);
  const b = await armar(t, pedir2);
  await b.h.intentar();
  b.h.cancelar();
  await b.avanzar(10 * 60_000);
  await b.win.emitir("online");
  assert.equal(pedir2.n, 1);
  assert.deepEqual(b.usuarios, []);
});

test("cola-reintento-auth · 9 · una respuesta que llega tras cancelar no arma nada", async (t) => {
  let suelta;
  const pedir = async () => new Promise((r) => (suelta = r));
  const { usuarios, h } = await armar(t, pedir);
  const p = h.intentar();
  h.cancelar();
  suelta(SESION);
  await p;
  assert.deepEqual(usuarios, []);
});

test("cola-reintento-auth · 10 · de punta a punta: red caída, vuelve el servidor, se arma la cola y sale el PUT", async (t) => {
  const { esperarSesion, crearCola, conReintento } = await lib();
  assert.equal(typeof esperarSesion, "function");
  const avanzar = relojFalso(t);
  const ctl = new AbortController();
  const doc = objetivo({ visibilityState: "visible" });
  const win = objetivo();
  const b = { id: "b1", usuario: "Edi", proyecto: "uuv", disciplina: "electronica", pagina: "pcb", md: "# PCB\nsin red", versionOrigen: 3, creado: T0 - 60_000, actualizado: T0 - 30_000, estado: "pendiente", intentos: 0, proximoIntento: 0 };
  const m = new Map([[b.id, b]]);
  const almacen = {
    leer: async (id) => (m.has(id) ? structuredClone(m.get(id)) : null),
    guardar: async (x) => void m.set(x.id, structuredClone(x)),
    borrar: async (id) => void m.delete(id),
    listar: async () => [...m.values()].map((x) => structuredClone(x)),
  };
  const puts = [];
  const fetchCola = async (url, init) => {
    puts.push({ url, init });
    return { status: 200, ok: true, type: "basic", redirected: false, url, headers: new Headers(), json: async () => ({ pagina: { version: 4 } }) };
  };
  let servidor = false;
  const pedir = async () => (servidor ? SESION : SIN_RED);
  let viva = null;
  const h = esperarSesion({
    pedir,
    alSesion: (usuario) => {
      const cola = crearCola({ almacen, usuario, fetch: fetchCola, enLinea: () => true });
      viva = conReintento(cola, { visible: () => true, senal: ctl.signal });
      void viva.ejecutar();
    },
    visible: () => true,
    senal: ctl.signal,
    win,
    doc,
  });
  await h.intentar();
  await avanzar(5 * 60_000);
  assert.equal(puts.length, 0, "con el servidor caído no hay PUT");
  servidor = true;
  await avanzar(5 * 60_000);
  await vaciar();
  assert.ok(viva, "se armó la cola");
  assert.equal(puts.length, 1, "sale el PUT sin recargar");
  assert.equal(puts[0].init.method, "PUT");
  assert.equal(m.has("b1"), false, "el borrador enviado se borra");
});

test("cola-reintento-auth · 11 · cableado: el editor reintenta la sesión cuando el índice falla por red y la cancela con la página y al cerrar el almacén", () => {
  const fuente = sinComentarios(readFileSync(new URL("../src/scripts/hardware-borradores.ts", import.meta.url), "utf8"));
  assert.match(fuente, /esperarSesion\(/);
  assert.match(fuente, /sesionViva\??\.cancelar\(\)/);
  const alCerrar = fuente.slice(fuente.indexOf("function alCerrarAlmacen"));
  assert.match(alCerrar.slice(0, 400), /sesionViva/);
});

test("cola-reintento-auth · 12 · tras un fallo ya ocurrido, programar() arma la primera espera sin intentar a mano ni eventos: a los 15 s sale la petición y al responder con yo se arma la cola", async (t) => {
  const pedir = pedirFalso(SIN_RED, SESION);
  const { avanzar, usuarios, h } = await armar(t, pedir);
  h.programar();
  assert.equal(pedir.n, 0, "no repite al instante la petición que acaba de fallar");
  await avanzar(14_999);
  assert.equal(pedir.n, 0);
  await avanzar(1);
  assert.equal(pedir.n, 1, "a los 15 s sale la petición");
  await avanzar(30_000);
  assert.equal(pedir.n, 2, "sigue el ritmo (30 s) y responde con sesión");
  assert.deepEqual(usuarios, ["Edi"]);
});

test("cola-reintento-auth · 13 · «online» con la pestaña oculta no intenta", async (t) => {
  const pedir = pedirFalso(SIN_RED);
  const { win, doc, h } = await armar(t, pedir);
  h.programar();
  doc.visibilityState = "hidden";
  await win.emitir("online");
  assert.equal(pedir.n, 0);
});

test("cola-reintento-auth · 14 · cableado: el editor arma la primera espera al crearla y suelta la referencia al cancelar", () => {
  const fuente = sinComentarios(readFileSync(new URL("../src/scripts/hardware-borradores.ts", import.meta.url), "utf8"));
  assert.match(fuente, /sesionViva\.programar\(\)/);
  assert.match(fuente, /sesionViva\?\.cancelar\(\);\s*sesionViva = null;/);
  const alCerrar = fuente.slice(fuente.indexOf("function alCerrarAlmacen"));
  assert.match(alCerrar.slice(0, 400), /sesionViva = null/);
});
