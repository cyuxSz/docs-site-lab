// Lote O3b: cambios del almacén y del autoguardado (src/lib/borradores.ts) que pide la interfaz, y arreglos BAJA de O3a.
// - iniciar({ desde }) retoma un borrador guardado («Recuperar») en su mismo id, sin crear copias.
// - congelados() deja ver al editor si la sesión tiene algo en cola o en conflicto (aviso antes de «Descartar»).
// - descartarBorrador borra uno solo, y solo si es del usuario.
// - nuevoId nunca puede devolver un id ya usado en la sesión: si choca, la sesión deja de escribir.
// - El reemplazo de un pendiente por otro va dentro de navigator.locks con el mismo nombre que la cola.
// - abrirAlmacen(idb, { alCerrar }) avisa cuando otra pestaña borra la base o sube su versión.
import { test } from "node:test";
import assert from "node:assert/strict";

const borr = () => import("../src/lib/borradores.ts");
const cola = () => import("../src/lib/borradores-cola.ts");
const T0 = Date.parse("2026-12-08T12:00:00Z");
const esperar = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function almacenMemoria(inicial = [], { registro = null, locks = null } = {}) {
  const m = new Map(inicial.map((b) => [b.id, structuredClone(b)]));
  const anotar = (op, id) => registro?.push({ op, id, dentro: !!locks?.dentro });
  return {
    m,
    async leer(id) {
      anotar("leer", id);
      return m.has(id) ? structuredClone(m.get(id)) : null;
    },
    async guardar(b) {
      anotar("guardar", b.id);
      m.set(b.id, structuredClone(b));
    },
    async borrar(id) {
      anotar("borrar", id);
      m.delete(id);
    },
    async listar() {
      return [...m.values()].map((b) => structuredClone(b));
    },
  };
}

function intervaloFalso() {
  const r = { fn: null, parados: 0 };
  r.iniciar = (fn) => ((r.fn = fn), 1);
  r.parar = () => void r.parados++;
  return r;
}

const guardado = (extra = {}) => ({
  id: "viejo",
  usuario: "edi",
  proyecto: "uuv",
  disciplina: "electronica",
  pagina: "pcb",
  md: "recuperado",
  versionOrigen: 3,
  creado: T0 - 600_000,
  actualizado: T0 - 300_000,
  estado: "local",
  intentos: 0,
  proximoIntento: 0,
  ...extra,
});

async function montar({ almacen = almacenMemoria(), ids = null, locks } = {}) {
  const { crearAutoguardado } = await borr();
  let n = 0;
  const nuevoId = ids ? () => ids[n++] : () => `ses-${++n}`;
  const auto = crearAutoguardado({ almacen, usuario: "Edi", proyecto: "uuv", disciplina: "electronica", ahora: () => T0, nuevoId, intervalo: intervaloFalso(), locks });
  return { auto, almacen };
}

// ---------- «Recuperar»: iniciar({ desde }) ----------

test("o3b · iniciar({ desde }) retoma el borrador en su mismo id: sin cambios no reescribe; con cambios lo actualiza; terminar lo borra", async () => {
  const almacen = almacenMemoria([guardado()]);
  const { auto } = await montar({ almacen });
  let texto = "recuperado";
  auto.iniciar({ pagina: "pcb", version: 3, base: "# PCB\n", leer: () => texto, desde: guardado() });
  assert.equal(auto.id(), "viejo", "la sesión sigue en el id del borrador recuperado");
  assert.equal(await auto.guardarYa(), false, "lo recuperado ya está escrito");
  texto = "recuperado y más";
  assert.equal(await auto.guardarYa(), true);
  assert.equal(almacen.m.size, 1, "sin copias");
  const b = almacen.m.get("viejo");
  assert.equal(b.md, "recuperado y más");
  assert.equal(b.creado, T0 - 600_000, "conserva creado");
  assert.equal(b.versionOrigen, 3);
  assert.equal(b.estado, "local");
  await auto.terminar({ borrar: true });
  assert.equal(almacen.m.size, 0);
});

test("o3b · iniciar({ desde }) con un no enviable lo vuelve local al escribir (sin motivo)", async () => {
  const almacen = almacenMemoria([guardado({ estado: "no-enviable", motivo: "reintentos", intentos: 8 })]);
  const { auto } = await montar({ almacen });
  let texto = "recuperado";
  auto.iniciar({ pagina: "pcb", version: 3, base: "# PCB\n", leer: () => texto, desde: guardado({ estado: "no-enviable", motivo: "reintentos" }) });
  assert.equal(auto.id(), "viejo");
  texto = "recuperado, corregido";
  assert.equal(await auto.guardarYa(), true);
  const b = almacen.m.get("viejo");
  assert.equal(b.estado, "local");
  assert.equal(b.motivo, undefined);
  assert.equal(b.intentos, 0);
});

test("o3b · iniciar({ desde }) ignora un borrador ajeno, de otra página, de otra versión, en cola o en conflicto: sesión nueva y el guardado intacto", async () => {
  for (const [desc, desde] of [
    ["otro usuario", guardado({ usuario: "luis" })],
    ["otra página", guardado({ pagina: "bom" })],
    ["otra disciplina", guardado({ disciplina: "mecanica" })],
    ["otra versión", guardado({ versionOrigen: 2 })],
    ["en cola", guardado({ estado: "pendiente" })],
    ["en conflicto", guardado({ estado: "conflicto", versionServidor: 4 })],
    ["no es un objeto", "viejo"],
  ]) {
    const almacen = almacenMemoria([typeof desde === "object" ? desde : guardado()]);
    const { auto } = await montar({ almacen });
    auto.iniciar({ pagina: "pcb", version: 3, base: "# PCB\n", leer: () => "texto nuevo", desde });
    assert.equal(auto.id(), "ses-1", `${desc}: sesión nueva`);
    await auto.guardarYa();
    const antes = typeof desde === "object" ? desde : guardado();
    assert.deepEqual(almacen.m.get("viejo"), antes, `${desc}: el guardado no cambia`);
  }
});

// ---------- congelados() ----------

test("o3b · congelados() lista lo que la sesión tiene en cola o en conflicto (copia); sin sesión, vacío", async () => {
  const { auto } = await montar();
  assert.deepEqual(auto.congelados(), []);
  let texto = "a";
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => texto });
  assert.deepEqual(auto.congelados(), []);
  await auto.marcarConflicto(4);
  texto = "b";
  await auto.marcarPendiente();
  const c = auto.congelados();
  assert.deepEqual(c, [
    { id: "ses-1", estado: "conflicto" },
    { id: "ses-2", estado: "pendiente" },
  ]);
  c.push({ id: "x", estado: "pendiente" });
  c[0].estado = "local";
  assert.equal(auto.congelados().length, 2, "es una copia");
  assert.equal(auto.congelados()[0].estado, "conflicto");
  await auto.terminar({ borrar: false });
  assert.deepEqual(auto.congelados(), []);
});

// ---------- descartarBorrador ----------

test("o3b · descartarBorrador borra solo ese borrador y solo si es del usuario; nunca lanza", async () => {
  const { descartarBorrador } = await borr();
  assert.equal(typeof descartarBorrador, "function", "src/lib/borradores.ts exporta descartarBorrador(almacen, id, usuario)");
  const almacen = almacenMemoria([guardado(), guardado({ id: "ajeno", usuario: "luis" }), guardado({ id: "otro" })]);
  assert.equal(await descartarBorrador(almacen, "viejo", "EDI"), true);
  assert.equal(almacen.m.has("viejo"), false);
  assert.equal(almacen.m.has("otro"), true);
  assert.equal(await descartarBorrador(almacen, "ajeno", "edi"), false, "el de otra cuenta no se toca");
  assert.equal(almacen.m.has("ajeno"), true);
  assert.equal(await descartarBorrador(almacen, "no-existe", "edi"), false);
  assert.equal(await descartarBorrador(almacen, "otro", ""), false);
  assert.equal(await descartarBorrador(null, "otro", "edi"), false);
  const roto = { leer: async () => guardado({ id: "otro" }), borrar: async () => { throw new Error("cuota"); } };
  assert.equal(await descartarBorrador(roto, "otro", "edi"), false);
});

// ---------- nuevoId que choca con un id congelado (BAJA de O3a) ----------

test("o3b · si nuevoId devuelve un id ya congelado en la sesión, la sesión deja de escribir y el congelado no cambia", async () => {
  const almacen = almacenMemoria();
  // s1 al iniciar; s2 al congelar s1 (conflicto); al congelar s2 (pendiente), nuevoId repite s1.
  const { auto } = await montar({ almacen, ids: ["s1", "s2", "s1", "s3"] });
  let texto = "versión en conflicto";
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => texto });
  assert.equal(await auto.marcarConflicto(4), true);
  texto = "versión en cola";
  assert.equal(await auto.marcarPendiente(), true);
  texto = "lo que se escribe después";
  assert.equal(await auto.guardarYa(), false, "sin un id libre, el autoguardado no escribe");
  const s1 = almacen.m.get("s1");
  assert.equal(s1.estado, "conflicto");
  assert.equal(s1.md, "versión en conflicto", "el congelado en conflicto no se pisa");
  assert.equal(almacen.m.get("s2").md, "versión en cola");
  assert.equal(almacen.m.get("s2").estado, "pendiente");
});

// ---------- reemplazo del pendiente dentro de navigator.locks (BAJA de O3a) ----------

// Doble de navigator.locks: un candado por nombre; tomar() simula la cola de otra pestaña con el candado.
function locksFalso() {
  const l = { llamadas: [], dentro: false, ocupado: null };
  l.tomar = () => {
    let soltar;
    l.ocupado = new Promise((r) => (soltar = r));
    return () => {
      l.ocupado = null;
      soltar();
    };
  };
  l.request = async (nombre, opc, fn) => {
    if (typeof opc === "function") {
      fn = opc;
      opc = {};
    }
    l.llamadas.push({ nombre, opc: { ...opc } });
    if (opc?.ifAvailable && l.ocupado) return fn(null);
    while (l.ocupado) await l.ocupado;
    l.dentro = true;
    try {
      return await fn({ name: nombre });
    } finally {
      l.dentro = false;
    }
  };
  return l;
}

test("o3b · Guardar sin red otra vez: el reemplazo del pendiente anterior va dentro del candado de la cola (espera, no ifAvailable)", async () => {
  const { CANDADO_COLA } = await cola();
  const locks = locksFalso();
  const registro = [];
  const almacen = almacenMemoria([], { registro, locks });
  const { auto } = await montar({ almacen, locks });
  let texto = "primero";
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => texto });
  assert.equal(await auto.marcarPendiente(), true);
  texto = "segundo";
  registro.length = 0;
  assert.equal(await auto.marcarPendiente(), true);
  assert.ok(locks.llamadas.length >= 1, "pide el candado");
  for (const ll of locks.llamadas) {
    assert.equal(ll.nombre, CANDADO_COLA, "el mismo nombre que la cola");
    assert.notEqual(ll.opc?.ifAvailable, true, "espera al candado: el reemplazo no se salta");
  }
  const borrado = registro.find((r) => r.op === "borrar" && r.id === "ses-1");
  assert.ok(borrado, "el pendiente anterior se borra");
  assert.equal(borrado.dentro, true, "dentro del candado");
  const nuevo = registro.find((r) => r.op === "guardar" && r.id === "ses-2");
  assert.equal(nuevo?.dentro, true, "el pendiente nuevo se escribe dentro del candado");
  assert.equal([...almacen.m.values()].filter((b) => b.estado === "pendiente").length, 1);
});

test("o3b · si otra pestaña tiene el candado de la cola, el reemplazo espera a que lo suelte", async () => {
  const locks = locksFalso();
  const almacen = almacenMemoria([], { locks });
  const { auto } = await montar({ almacen, locks });
  let texto = "primero";
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => texto });
  await auto.marcarPendiente();
  const soltar = locks.tomar();
  texto = "segundo";
  let hecho = false;
  const p = auto.marcarPendiente().then((v) => ((hecho = true), v));
  await esperar(20);
  assert.equal(hecho, false, "espera al candado");
  assert.equal(almacen.m.get("ses-1")?.estado, "pendiente", "mientras la otra pestaña envía, el pendiente anterior sigue");
  soltar();
  assert.equal(await p, true);
  assert.equal(almacen.m.has("ses-1"), false);
  assert.equal(almacen.m.get("ses-2").md, "segundo");
});

test("o3b · si navigator.locks falla, Guardar sin red sigue funcionando (sin candado) y nada lanza", async () => {
  const locks = { request: () => { throw new Error("SecurityError"); } };
  const almacen = almacenMemoria();
  const { auto } = await montar({ almacen, locks });
  let texto = "primero";
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => texto });
  assert.equal(await auto.marcarPendiente(), true);
  texto = "segundo";
  assert.equal(await auto.marcarPendiente(), true);
  const pend = [...almacen.m.values()].filter((b) => b.estado === "pendiente");
  assert.deepEqual(pend.map((b) => b.md), ["segundo"]);
});

test("o3b · CANDADO_COLA vive en borradores.ts y la cola usa el mismo valor", async () => {
  const a = await borr();
  const c = await cola();
  assert.equal(a.CANDADO_COLA, "vtdocs-borradores-cola");
  assert.equal(c.CANDADO_COLA, a.CANDADO_COLA);
});

// ---------- abrirAlmacen(idb, { alCerrar }) (BAJA de O3a) ----------

function idbMinimo({ cerrarLanza = false } = {}) {
  const conexiones = [];
  const objetivo = (base) => {
    const oy = new Map();
    return Object.assign(base, {
      addEventListener: (t, fn) => oy.set(t, [...(oy.get(t) ?? []), fn]),
      removeEventListener: (t, fn) => oy.set(t, (oy.get(t) ?? []).filter((f) => f !== fn)),
      _emitir(t, ev = {}) {
        const e = { type: t, target: base, ...ev };
        base[`on${t}`]?.(e);
        for (const fn of oy.get(t) ?? []) fn(e);
      },
    });
  };
  return {
    conexiones,
    open() {
      const r = objetivo({ result: undefined, error: null });
      setTimeout(() => {
        const db = objetivo({
          cierres: 0,
          objectStoreNames: { contains: () => true },
          createObjectStore() {},
          close() {
            db.cierres++;
            if (cerrarLanza) throw new Error("InvalidStateError");
          },
          transaction() {
            throw new Error("no hace falta en este test");
          },
        });
        conexiones.push(db);
        r.result = db;
        r._emitir("success");
      }, 0);
      return r;
    },
  };
}

test("o3b · abrirAlmacen(idb, { alCerrar }): otra pestaña sube la versión → cierra y avisa con borrada: false; deleteDatabase → borrada: true", async () => {
  const { abrirAlmacen } = await borr();
  for (const [newVersion, borrada] of [
    [2, false],
    [null, true],
  ]) {
    const idb = idbMinimo();
    const avisos = [];
    const a = await abrirAlmacen(idb, { alCerrar: (info) => avisos.push(info) });
    assert.ok(a);
    const db = idb.conexiones[0];
    assert.equal(typeof db.onversionchange, "function");
    db._emitir("versionchange", { oldVersion: 1, newVersion });
    assert.equal(db.cierres, 1, "cierra la conexión");
    assert.deepEqual(avisos, [{ borrada }]);
  }
});

test("o3b · abrirAlmacen: alCerrar o close() que lanzan no rompen nada; sin opciones funciona como antes", async () => {
  const { abrirAlmacen } = await borr();
  const idb = idbMinimo({ cerrarLanza: true });
  await abrirAlmacen(idb, {
    alCerrar: () => {
      throw new Error("el editor falló");
    },
  });
  const db = idb.conexiones[0];
  assert.doesNotThrow(() => db._emitir("versionchange", { oldVersion: 1, newVersion: 2 }));
  assert.equal(db.cierres, 1);
  const idb2 = idbMinimo();
  assert.ok(await abrirAlmacen(idb2));
  assert.doesNotThrow(() => idb2.conexiones[0]._emitir("versionchange", { oldVersion: 1, newVersion: 2 }));
  assert.ok(await abrirAlmacen(idbMinimo(), null));
  assert.ok(await abrirAlmacen(idbMinimo(), { alCerrar: "no es una función" }));
});
