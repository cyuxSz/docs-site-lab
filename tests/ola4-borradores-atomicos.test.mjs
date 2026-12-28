// Ola 4 · Dos pestañas sobre el mismo borrador: leer y escribir va en una sola transacción de IndexedDB, así que lo que otra
// pestaña guarda entre medias nunca se pisa ni se borra. El doble de IndexedDB serializa las transacciones como el navegador.
import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirAlmacen, cambiarBorrador, crearAutoguardado, descartarBorrador } from "../src/lib/borradores.ts";
import { procesarCola, resolverConflicto } from "../src/lib/borradores-cola.ts";

function idbSerie() {
  const datos = new Map();
  const cola = [];
  let activa = null;
  const idb = { datos, alLeer: null };
  const seguir = () => {
    if (activa || !cola.length) return;
    activa = cola.shift();
    setTimeout(paso, 0);
  };
  const terminar = (evento) => {
    const tx = activa;
    activa = null;
    tx[evento]?.();
    seguir();
  };
  function paso() {
    const tx = activa;
    if (tx.abortada) return terminar("onabort");
    const p = tx.pedidos.shift();
    if (!p) {
      for (const [k, v] of tx.cambios) v === undefined ? datos.delete(k) : datos.set(k, v);
      return terminar("oncomplete");
    }
    p.req.result = p.fn();
    p.req.onsuccess?.();
    if (p.lee) idb.alLeer?.(tx.modo);
    setTimeout(paso, 0);
  }
  const db = {
    objectStoreNames: { contains: () => true },
    close() {},
    transaction(_n, modo) {
      const tx = { modo, pedidos: [], cambios: new Map(), error: null, abort() { tx.abortada = true; } };
      const pedir = (fn, lee = false) => { const req = {}; tx.pedidos.push({ req, fn, lee }); return req; };
      tx.objectStore = () => ({
        get: (k) => pedir(() => structuredClone(tx.cambios.has(k) ? tx.cambios.get(k) : datos.get(k)), true),
        getAll: () => pedir(() => [...datos.values()].map((v) => structuredClone(v))),
        put: (v) => { const c = structuredClone(v); return pedir(() => void tx.cambios.set(c.id, c)); },
        delete: (k) => pedir(() => void tx.cambios.set(k, undefined)),
      });
      cola.push(tx);
      seguir();
      return tx;
    },
  };
  idb.open = () => { const r = { result: db }; setTimeout(() => r.onsuccess(), 0); return r; };
  return idb;
}

const base = (extra = {}) => ({ id: "b1", usuario: "ana", proyecto: "uuv", disciplina: "electronica", pagina: "pcb", md: "enviado", versionOrigen: 1, creado: 1, actualizado: 1, estado: "pendiente", intentos: 0, proximoIntento: 0, ...extra });
async function pestanas(borrador) {
  const idb = idbSerie();
  idb.datos.set(borrador.id, borrador);
  const [a, b] = [await abrirAlmacen(idb), await abrirAlmacen(idb)];
  let escrito = null;
  return {
    idb, a, b,
    // La otra pestaña guarda justo después de la siguiente lectura de esta.
    escribirTrasLeer(cambios) {
      idb.alLeer = () => {
        idb.alLeer = null;
        escrito = b.guardar({ ...borrador, ...cambios });
      };
    },
    async final() {
      assert.ok(escrito, "la otra pestaña llegó a escribir");
      await escrito;
      return idb.datos.get(borrador.id);
    },
  };
}
const resp = (status, json) => ({ status, headers: new Headers(), json: async () => json });

test("cola: lo que otra pestaña guarda mientras se cierra el envío no se pierde, con cualquier respuesta del servidor", async () => {
  const casos = { enviado: resp(200, { pagina: { version: 2 } }), conflicto: resp(409, { codigo: "version", version: 5 }), bloqueado: resp(403, {}), reintentar: resp(503, {}) };
  for (const [nombre, respuesta] of Object.entries(casos)) {
    for (const cambios of [{ md: "escrito en la otra pestaña" }, { titulo: "Otro título" }]) {
      const p = await pestanas(base());
      await procesarCola({ almacen: p.a, usuario: "ana", fetch: async () => (p.escribirTrasLeer(cambios), respuesta) });
      const fin = await p.final();
      assert.ok(fin, `${nombre}: el borrador sigue`);
      for (const [k, v] of Object.entries(cambios)) assert.equal(fin[k], v, `${nombre}: ${k}`);
    }
  }
});

test("conflicto: «Usar la mía» (con red y sin ella) y «Usar la del servidor» tampoco pisan lo de la otra pestaña", async () => {
  const cambios = { md: "escrito en la otra pestaña" };
  const casos = {
    enviado: { eleccion: "mia", respuesta: resp(200, { pagina: { version: 6 } }) },
    "otro conflicto": { eleccion: "mia", respuesta: resp(409, { codigo: "version", version: 7 }) },
    "vuelve a la cola": { eleccion: "mia", respuesta: resp(503, {}) },
  };
  for (const [nombre, { eleccion, respuesta }] of Object.entries(casos)) {
    const p = await pestanas(base({ estado: "conflicto" }));
    await resolverConflicto({ almacen: p.a, usuario: "ana", id: "b1", eleccion, versionServidor: 5, fetch: async () => (p.escribirTrasLeer(cambios), respuesta) });
    assert.equal((await p.final())?.md, cambios.md, nombre);
  }
  for (const eleccion of ["mia", "servidor"]) {
    const p = await pestanas(base({ estado: "conflicto" }));
    p.escribirTrasLeer(cambios);
    const r = await resolverConflicto({ almacen: p.a, usuario: "ana", id: "b1", eleccion, versionServidor: 5, enLinea: () => false });
    assert.equal((await p.final())?.md, cambios.md, `${eleccion} sin red`);
    assert.equal(r.tipo, "cambio", "ni «descartado» ni «en-cola» con un texto que nadie confirmó");
  }
});

test("conflicto: un texto que la persona no vio ni se envía, ni se encola, ni se borra", async () => {
  const visto = { md: "enviado" };
  const otro = { md: "escrito en la otra pestaña", estado: "conflicto" };
  // Cambió antes de elegir.
  for (const eleccion of ["mia", "servidor"]) {
    const p = await pestanas(base(otro));
    let envios = 0;
    const r = await resolverConflicto({ almacen: p.a, usuario: "ana", id: "b1", eleccion, versionServidor: 5, visto, fetch: async () => (envios++, resp(200, { pagina: { version: 6 } })) });
    assert.deepEqual([r.tipo, envios, p.idb.datos.get("b1").md, p.idb.datos.get("b1").estado], ["cambio", 0, otro.md, "conflicto"], eleccion);
  }
  // Cambió durante el envío y el servidor falló: no queda pendiente, así que la cola no lo publica.
  const p = await pestanas(base({ estado: "conflicto" }));
  const r = await resolverConflicto({ almacen: p.a, usuario: "ana", id: "b1", eleccion: "mia", versionServidor: 5, visto, fetch: async () => (await p.b.guardar(base(otro)), resp(503, {})) });
  assert.deepEqual([r.tipo, p.idb.datos.get("b1").estado], ["cambio", "conflicto"]);
  let publicados = 0;
  await procesarCola({ almacen: p.a, usuario: "ana", fetch: async () => (publicados++, resp(200, { pagina: { version: 6 } })) });
  assert.equal(publicados, 0);
});

test("cola: si la otra pestaña escribió durante el envío, queda sobre la versión nueva; si nadie tocó nada, se borra", async () => {
  const p = await pestanas(base());
  await procesarCola({ almacen: p.a, usuario: "ana", fetch: async () => (await p.b.guardar(base({ md: "más" })), resp(200, { pagina: { version: 2 } })) });
  assert.deepEqual([p.idb.datos.get("b1").md, p.idb.datos.get("b1").versionOrigen], ["más", 2]);
  const q = await pestanas(base());
  await procesarCola({ almacen: q.a, usuario: "ana", fetch: async () => resp(200, { pagina: { version: 2 } }) });
  assert.equal(q.idb.datos.size, 0);
});

test("autoguardado y «Descartar»: también deciden y escriben en una sola transacción", async () => {
  const p = await pestanas(base({ id: "s1", estado: "local" }));
  const auto = crearAutoguardado({ almacen: p.a, usuario: "ana", proyecto: "uuv", disciplina: "electronica", nuevoId: () => "s1", intervalo: { iniciar: () => 1, parar() {} }, ahora: () => 9 });
  auto.iniciar({ pagina: "pcb", version: 1, base: "x", leer: () => "mi texto" });
  p.escribirTrasLeer({ versionOrigen: 4 });
  assert.equal(await auto.guardarYa(), true);
  assert.equal((await p.final()).versionOrigen, 4, "la escritura de la otra pestaña va después, entera");
  const q = await pestanas(base());
  q.escribirTrasLeer({ md: "nuevo" });
  assert.equal(await descartarBorrador(q.a, "b1", "ana"), true);
  assert.equal((await q.final()).md, "nuevo");
  assert.equal(await descartarBorrador(q.a, "b1", "otra"), false, "de otra cuenta no se borra");
  assert.equal(q.idb.datos.size, 1);
});

test("dos pestañas con el mismo borrador: lo que una confirma no lo cambia ni lo borra la otra", async () => {
  const previo = base({ md: "viejo", estado: "local" });
  for (const antes of [true, false]) {
    const { a } = await pestanas(previo);
    let n = 0;
    const abrir = (leer) => {
      const auto = crearAutoguardado({ almacen: a, usuario: "ana", proyecto: "uuv", disciplina: "electronica", nuevoId: () => `n${antes}${++n}`, intervalo: { iniciar: () => 1, parar() {} } });
      auto.iniciar({ pagina: "pcb", version: 1, base: "base", leer, desde: previo });
      return auto;
    };
    let mia = "viejo";
    let otra = "viejo";
    const A = abrir(() => mia);
    const B = abrir(() => otra);
    if (antes) {
      otra = "otra uno";
      assert.equal(await B.guardarYa(), true);
    }
    mia = "confirmado";
    assert.equal(await A.marcarPendiente(), true);
    otra = "sin confirmar";
    assert.equal(await B.guardarYa(), true);
    await A.terminar({ borrar: false });
    assert.deepEqual((await a.listar()).map((b) => [b.md, b.estado]).sort(), [["confirmado", "pendiente"], ["sin confirmar", "local"]]);
    otra = "base"; // deshacer y descartar en la otra pestaña solo quitan lo suyo
    await B.guardarYa();
    await B.terminar({ borrar: true });
    const enviados = [];
    await procesarCola({ almacen: a, usuario: "ana", fetch: async (_u, i) => (enviados.push(JSON.parse(i.body).md), resp(200, { pagina: { version: 2 } })) });
    assert.deepEqual(enviados, ["confirmado"]);
  }
  // Descartar sin haber escrito nada desde que la otra confirmó.
  const { a } = await pestanas(base({ md: "viejo", estado: "local" }));
  const B = crearAutoguardado({ almacen: a, usuario: "ana", proyecto: "uuv", disciplina: "electronica", nuevoId: () => "x", intervalo: { iniciar: () => 1, parar() {} } });
  B.iniciar({ pagina: "pcb", version: 1, base: "base", leer: () => "viejo", desde: previo });
  await cambiarBorrador(a, "b1", (b) => ({ ...b, estado: "pendiente" }));
  await B.terminar({ borrar: true });
  assert.equal((await a.leer("b1")).estado, "pendiente");
});

test("cambiar: si la decisión falla se aborta y no cambia nada; undefined no toca nada; un id ausente llega como null", async () => {
  const { idb, a } = await pestanas(base());
  await assert.rejects(cambiarBorrador(a, "b1", () => { throw new Error("x"); }), /x/);
  assert.equal(await cambiarBorrador(a, "b1", () => undefined), undefined);
  assert.equal(idb.datos.get("b1").md, "enviado");
  let visto;
  await cambiarBorrador(a, "no-esta", (b) => { visto = b; return undefined; });
  assert.equal(visto, null);
  assert.equal(idb.datos.size, 1);
});

test("dos pestañas: descartar una oferta antigua no borra lo que la otra guardó después", async () => {
  const visto = base({ estado: "local", md: "inicial" });
  for (const nuevo of [{ md: "nuevo", estado: "pendiente" }, { md: "nuevo" }, { titulo: "Otro" }, { estado: "pendiente" }]) {
    const p = await pestanas({ ...visto, ...nuevo });
    assert.equal(await descartarBorrador(p.a, "b1", "ana", visto), false);
    assert.deepEqual(p.idb.datos.get("b1"), { ...visto, ...nuevo }, "queda tal como lo dejó la otra pestaña");
  }
  const p = await pestanas({ ...visto, actualizado: 9 });
  assert.equal(await descartarBorrador(p.a, "b1", "ana", visto), true, "el mismo texto sí se descarta");
});

test("dos pestañas: cancelar la que retomó un borrador no borra lo que la otra siguió escribiendo en él", async () => {
  for (const [cambios, queda] of [[{ md: "nuevo de la otra" }, true], [{ titulo: "Otro título" }, true], [{}, false]]) {
    const visto = base({ estado: "local", md: "inicial" });
    const p = await pestanas(visto);
    const auto = crearAutoguardado({ almacen: p.a, usuario: "ana", proyecto: "uuv", disciplina: "electronica", intervalo: { iniciar: () => 1, parar() {} } });
    auto.iniciar({ pagina: "pcb", version: 1, base: "publicado", leer: () => "inicial", desde: visto });
    await p.b.guardar({ ...visto, ...cambios });
    await auto.terminar({ borrar: true });
    assert.deepEqual(p.idb.datos.get("b1"), queda ? { ...visto, ...cambios } : undefined, JSON.stringify(cambios));
  }
});
