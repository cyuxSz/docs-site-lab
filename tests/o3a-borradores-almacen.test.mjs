// Lote O3a (borradores sin conexión del editor de hardware): el almacén. src/lib/borradores.ts guarda en IndexedDB
// (base «vtdocs-borradores», para que la limpieza al salir la alcance) un borrador por sesión de edición, con la
// versión de origen de la página y el login del usuario. Solo guarda una lista cerrada de campos: nunca tokens ni
// cookies. El autoguardado del editor escribe cada pocos segundos y al perder la red.
//
// IndexedDB se sustituye por un doble en memoria (sin dependencias): open/upgradeneeded, transaction, objectStore
// con get, put, delete y getAll. Los temporizadores se inyectan.
import { test } from "node:test";
import assert from "node:assert/strict";

const cargar = () => import("../src/lib/borradores.ts");

// ---------- doble de IndexedDB ----------
function objetivo(base = {}) {
  const oyentes = new Map();
  return Object.assign(base, {
    addEventListener(tipo, fn) {
      if (!oyentes.has(tipo)) oyentes.set(tipo, []);
      oyentes.get(tipo).push(fn);
    },
    removeEventListener(tipo, fn) {
      oyentes.set(tipo, (oyentes.get(tipo) ?? []).filter((f) => f !== fn));
    },
    _emitir(tipo, ev = {}) {
      const e = { type: tipo, target: base, ...ev };
      base[`on${tipo}`]?.(e);
      for (const fn of oyentes.get(tipo) ?? []) fn(e);
    },
  });
}

function idbFalso({ fallaAbrir = false, fallaEscribir = false } = {}) {
  const bases = new Map();
  const aperturas = [];
  const tarde = (fn) => setTimeout(fn, 0);
  function crearDB(bd) {
    const db = objetivo({
      objectStoreNames: { contains: (n) => bd.stores.has(n), get length() { return bd.stores.size; } },
      createObjectStore(nombre, opciones = {}) {
        bd.stores.set(nombre, { keyPath: opciones.keyPath, datos: new Map() });
        return {};
      },
      close() {},
      transaction(nombres, modo = "readonly") {
        let pendientes = 0;
        let hecho = false;
        const tx = objetivo({ mode: modo, error: null });
        const cerrar = () =>
          tarde(() => {
            if (pendientes === 0 && !hecho) {
              hecho = true;
              tx._emitir("complete");
            }
          });
        const op = (fn) => {
          pendientes++;
          const r = objetivo({ result: undefined, error: null, transaction: tx });
          tarde(() => {
            try {
              r.result = fn();
              pendientes--;
              r._emitir("success");
              cerrar();
            } catch (e) {
              pendientes--;
              r.error = e;
              tx.error = e;
              r._emitir("error");
              hecho = true;
              tx._emitir("error");
              tx._emitir("abort");
            }
          });
          return r;
        };
        tx.objectStore = (nombre) => {
          const st = bd.stores.get(nombre);
          if (!st) throw new Error(`NotFoundError: ${nombre}`);
          const escribir = (fn) => () => {
            if (modo !== "readwrite") throw new Error("ReadOnlyError");
            if (fallaEscribir) throw new Error("QuotaExceededError");
            return fn();
          };
          return {
            get: (k) => op(() => (st.datos.has(k) ? structuredClone(st.datos.get(k)) : undefined)),
            getAll: () => op(() => [...st.datos.values()].map((v) => structuredClone(v))),
            put: (v) => op(escribir(() => (st.datos.set(v[st.keyPath], structuredClone(v)), v[st.keyPath]))),
            delete: (k) => op(escribir(() => void st.datos.delete(k))),
          };
        };
        cerrar();
        return tx;
      },
    });
    return db;
  }
  return {
    bases,
    aperturas,
    datos(nombreBd = "vtdocs-borradores", almacen = "borradores") {
      return bases.get(nombreBd)?.stores.get(almacen)?.datos ?? new Map();
    },
    open(nombre, version) {
      aperturas.push([nombre, version]);
      const r = objetivo({ result: undefined, error: null });
      tarde(() => {
        if (fallaAbrir) {
          r.error = new Error("SecurityError");
          r._emitir("error");
          return;
        }
        let bd = bases.get(nombre);
        if (!bd) bases.set(nombre, (bd = { version: 0, stores: new Map() }));
        r.result = crearDB(bd);
        const nueva = version ?? Math.max(1, bd.version);
        if (nueva > bd.version) {
          const vieja = bd.version;
          bd.version = nueva;
          r.transaction = { objectStore: () => ({}) };
          r._emitir("upgradeneeded", { oldVersion: vieja, newVersion: nueva });
        }
        r._emitir("success");
      });
      return r;
    },
  };
}

const T0 = Date.parse("2026-12-08T12:00:00Z");
const CAMPOS = new Set(["id", "usuario", "proyecto", "disciplina", "pagina", "md", "versionOrigen", "creado", "actualizado", "estado", "intentos", "proximoIntento", "versionServidor", "motivo"]);
const datosBase = (extra = {}) => ({ id: "s1", usuario: "Edi", proyecto: "uuv", disciplina: "electronica", pagina: "pcb", md: "# PCB\nnuevo", versionOrigen: 3, ...extra });

// Almacén en memoria con la interfaz de abrirAlmacen (leer, guardar, borrar, listar).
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

// ---------- constantes y almacén ----------

test("o3a · la base se llama vtdocs-borradores (prefijo de la limpieza al salir) con el almacén «borradores»", async () => {
  const b = await cargar();
  assert.equal(b.BD_BORRADORES, "vtdocs-borradores");
  assert.ok(b.BD_BORRADORES.startsWith("vtdocs-"));
  assert.equal(b.ALMACEN_BORRADORES, "borradores");
  assert.ok(Number.isInteger(b.VERSION_BD) && b.VERSION_BD >= 1);
  assert.ok(b.AUTOGUARDADO_MS >= 2000 && b.AUTOGUARDADO_MS <= 10000, "cada pocos segundos");
});

test("o3a · abrirAlmacen crea el almacén con keyPath id y guarda, lee, lista y borra", async () => {
  const { abrirAlmacen, nuevoBorrador } = await cargar();
  const idb = idbFalso();
  const a = await abrirAlmacen(idb);
  assert.ok(a, "con IndexedDB devuelve el almacén");
  assert.deepEqual(idb.aperturas[0][0], "vtdocs-borradores");
  assert.equal(idb.bases.get("vtdocs-borradores").stores.get("borradores").keyPath, "id");
  const b = nuevoBorrador(datosBase(), T0);
  await a.guardar(b);
  assert.deepEqual(await a.leer("s1"), b);
  assert.equal((await a.listar()).length, 1);
  await a.borrar("s1");
  assert.equal(await a.leer("s1"), null, "leer de un id que no está da null");
  assert.deepEqual(await a.listar(), []);
  // Abrir otra vez no vuelve a crear el almacén ni pierde datos.
  await a.guardar(b);
  const a2 = await abrirAlmacen(idb);
  assert.equal((await a2.listar()).length, 1);
});

test("o3a · abrirAlmacen sin IndexedDB, con open que lanza o con error al abrir devuelve null y no lanza", async () => {
  const { abrirAlmacen } = await cargar();
  assert.equal(await abrirAlmacen(undefined), null);
  assert.equal(await abrirAlmacen(null), null);
  assert.equal(await abrirAlmacen({ open() { throw new Error("SecurityError"); } }), null);
  assert.equal(await abrirAlmacen(idbFalso({ fallaAbrir: true })), null);
});

test("o3a · nuevoBorrador: login en minúsculas, versión de origen fija, estado local y solo los campos de la lista", async () => {
  const { nuevoBorrador } = await cargar();
  const b = nuevoBorrador(datosBase({ token: "vts_x", cookie: "docs_session=abc", authorization: "Bearer x", url: "https://otro.example/" }), T0);
  assert.equal(b.usuario, "edi");
  assert.equal(b.versionOrigen, 3);
  assert.equal(b.estado, "local");
  assert.equal(b.intentos, 0);
  assert.equal(b.proximoIntento, 0);
  assert.equal(b.creado, T0);
  assert.equal(b.actualizado, T0);
  for (const k of Object.keys(b)) assert.ok(CAMPOS.has(k), `campo no permitido: ${k}`);
  const texto = JSON.stringify(b);
  for (const prohibido of ["vts_", "docs_session", "Bearer", "otro.example"]) assert.ok(!texto.includes(prohibido), `no guarda ${prohibido}`);
});

test("o3a · nuevoBorrador rechaza (null) datos inválidos: sin login, ids raros, versión no entera o md demasiado grande", async () => {
  const { nuevoBorrador } = await cargar();
  const malos = [
    { usuario: "" },
    { usuario: "   " },
    { usuario: 7 },
    { proyecto: "../uuv" },
    { proyecto: "uuv/x" },
    { disciplina: "Electrónica" },
    { pagina: "PCB" },
    { pagina: "a/b" },
    { pagina: "x".repeat(61) },
    { versionOrigen: 0 },
    { versionOrigen: 2.5 },
    { versionOrigen: "3" },
    { md: 5 },
    { md: "á".repeat(110 * 1024) }, // 220 KiB en UTF-8: pasa del tope del servidor (200 KiB)
    { id: "" },
  ];
  for (const m of malos) assert.equal(nuevoBorrador(datosBase(m), T0), null, JSON.stringify(m).slice(0, 60));
  assert.ok(nuevoBorrador(datosBase({ md: "" }), T0), "md vacío es válido");
});

test("o3a · borradoresDe solo devuelve los del usuario (sin distinguir mayúsculas); sin login, ninguno", async () => {
  const { borradoresDe, nuevoBorrador } = await cargar();
  const a = almacenMemoria([
    nuevoBorrador(datosBase({ id: "1", usuario: "edi" }), T0),
    nuevoBorrador(datosBase({ id: "2", usuario: "ana" }), T0),
    nuevoBorrador(datosBase({ id: "3", usuario: "EDI" }), T0 + 1),
  ]);
  assert.deepEqual((await borradoresDe(a, "Edi")).map((b) => b.id).sort(), ["1", "3"]);
  assert.deepEqual(await borradoresDe(a, ""), []);
  assert.deepEqual(await borradoresDe(a, null), []);
  assert.deepEqual(await borradoresDe(null, "edi"), [], "sin almacén, lista vacía");
  const roto = { ...a, listar: async () => { throw new Error("x"); } };
  assert.deepEqual(await borradoresDe(roto, "edi"), [], "nunca lanza");
});

// ---------- autoguardado del editor ----------

function intervaloFalso() {
  const r = { fn: null, ms: null, activos: 0, parados: 0 };
  r.iniciar = (fn, ms) => {
    r.fn = fn;
    r.ms = ms;
    r.activos++;
    return r.activos;
  };
  r.parar = () => {
    r.parados++;
  };
  return r;
}

async function montarAuto({ almacen = almacenMemoria(), usuario = "Edi" } = {}) {
  const { crearAutoguardado, AUTOGUARDADO_MS } = await cargar();
  const intervalo = intervaloFalso();
  let n = 0;
  let t = T0;
  const auto = crearAutoguardado({ almacen, usuario, proyecto: "uuv", disciplina: "electronica", ahora: () => t, nuevoId: () => `ses-${++n}`, intervalo });
  return { auto, almacen, intervalo, AUTOGUARDADO_MS, avanzar: (ms) => (t += ms) };
}

const esperar = () => new Promise((r) => setTimeout(r, 5));

test("o3a · autoguardado: al iniciar programa el intervalo; sin cambios no escribe; con cambios escribe con la versión de origen", async () => {
  const { auto, almacen, intervalo, AUTOGUARDADO_MS } = await montarAuto();
  let texto = "# PCB\n";
  auto.iniciar({ pagina: "pcb", version: 3, base: "# PCB\n", leer: () => texto });
  assert.equal(intervalo.ms, AUTOGUARDADO_MS);
  assert.equal(auto.id(), "ses-1");
  assert.equal(await auto.guardarYa(), false, "igual que la base: nada que guardar");
  assert.equal(almacen.m.size, 0);
  texto = "# PCB\nnuevo";
  intervalo.fn();
  await esperar();
  const b = almacen.m.get("ses-1");
  assert.ok(b, "el tick del intervalo escribe");
  assert.equal(b.md, "# PCB\nnuevo");
  assert.equal(b.versionOrigen, 3);
  assert.equal(b.usuario, "edi");
  assert.equal(b.estado, "local");
  assert.equal(await auto.guardarYa(), false, "mismo texto que lo ya escrito: no reescribe");
});

test("o3a · autoguardado: una nueva escritura conserva creado y versión de origen; volver a la base borra el borrador", async () => {
  const { auto, almacen, avanzar } = await montarAuto();
  let texto = "a";
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => texto });
  assert.equal(await auto.guardarYa(), true);
  const creado = almacen.m.get("ses-1").creado;
  avanzar(7000);
  texto = "ab";
  assert.equal(await auto.guardarYa(), true);
  const b = almacen.m.get("ses-1");
  assert.equal(b.creado, creado);
  assert.equal(b.actualizado, creado + 7000);
  assert.equal(b.versionOrigen, 3);
  texto = "";
  await auto.guardarYa();
  assert.equal(almacen.m.has("ses-1"), false, "sin cambios respecto a la página no queda borrador");
});

test("o3a · autoguardado: cada sesión de edición tiene su id; iniciar otra para el intervalo anterior y no pisa el borrador previo", async () => {
  const { auto, almacen, intervalo } = await montarAuto();
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => "uno" });
  await auto.guardarYa();
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => "dos" });
  assert.equal(intervalo.parados, 1, "el intervalo de la sesión anterior se para");
  assert.equal(auto.id(), "ses-2");
  await auto.guardarYa();
  assert.equal(almacen.m.get("ses-1").md, "uno", "el borrador anterior sigue");
  assert.equal(almacen.m.get("ses-2").md, "dos");
});

test("o3a · autoguardado: marcarPendiente (Guardar sin red) escribe lo último y lo deja en cola", async () => {
  const { auto, almacen } = await montarAuto();
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => "texto final" });
  await auto.marcarPendiente();
  const b = almacen.m.get("ses-1");
  assert.equal(b.md, "texto final");
  assert.equal(b.estado, "pendiente");
  assert.equal(b.intentos, 0);
  assert.equal(b.proximoIntento, 0);
});

test("o3a · autoguardado: marcarConflicto (409 al guardar) conserva el texto como conflicto con la versión del servidor", async () => {
  const { auto, almacen } = await montarAuto();
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => "mío" });
  await auto.marcarConflicto(5);
  const b = almacen.m.get("ses-1");
  assert.equal(b.md, "mío");
  assert.equal(b.estado, "conflicto");
  assert.equal(b.versionServidor, 5);
  assert.equal(b.versionOrigen, 3);
});

test("o3a · autoguardado: terminar({ borrar: true }) (guardado o descartado) para el intervalo y borra; con false lo conserva", async () => {
  const { auto, almacen, intervalo } = await montarAuto();
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => "x" });
  await auto.guardarYa();
  await auto.terminar({ borrar: true });
  assert.equal(intervalo.parados, 1);
  assert.equal(almacen.m.size, 0);
  assert.equal(auto.id(), null);
  assert.equal(await auto.guardarYa(), false, "sin sesión no escribe");
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => "y" });
  await auto.guardarYa();
  await auto.terminar({ borrar: false });
  assert.equal(almacen.m.get("ses-2").md, "y");
});

test("o3a · autoguardado: sin almacén, sin login o con el almacén roto no lanza y no escribe", async () => {
  for (const caso of [{ almacen: null }, { usuario: "" }, { usuario: null }]) {
    const { auto } = await montarAuto(caso);
    auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => "x" });
    assert.equal(await auto.guardarYa(), false);
    await auto.marcarPendiente();
    await auto.marcarConflicto(4);
    await auto.terminar({ borrar: true });
  }
  const roto = { leer: async () => { throw new Error("x"); }, guardar: async () => { throw new Error("QuotaExceededError"); }, borrar: async () => { throw new Error("x"); }, listar: async () => [] };
  const { auto, intervalo } = await montarAuto({ almacen: roto });
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => "x" });
  assert.equal(await auto.guardarYa(), false);
  intervalo.fn();
  await esperar();
  await auto.marcarPendiente();
  await auto.terminar({ borrar: true });
});

test("o3a · autoguardado con IndexedDB (doble): escribe en vtdocs-borradores y un fallo de cuota no lanza", async () => {
  const { abrirAlmacen, crearAutoguardado } = await cargar();
  const idb = idbFalso();
  const almacen = await abrirAlmacen(idb);
  const auto = crearAutoguardado({ almacen, usuario: "edi", proyecto: "uuv", disciplina: "electronica", ahora: () => T0, nuevoId: () => "k", intervalo: intervaloFalso() });
  auto.iniciar({ pagina: "pcb", version: 2, base: "", leer: () => "hola" });
  assert.equal(await auto.guardarYa(), true);
  assert.equal(idb.datos().get("k").md, "hola");
  const lleno = await abrirAlmacen(idbFalso({ fallaEscribir: true }));
  const auto2 = crearAutoguardado({ almacen: lleno, usuario: "edi", proyecto: "uuv", disciplina: "electronica", ahora: () => T0, nuevoId: () => "k", intervalo: intervaloFalso() });
  auto2.iniciar({ pagina: "pcb", version: 2, base: "", leer: () => "hola" });
  assert.equal(await auto2.guardarYa(), false);
});

test("o3a · MENSAJE_EN_COLA: texto llano que dice que se guardó en este dispositivo", async () => {
  const { MENSAJE_EN_COLA, MENSAJE_SESION } = await cargar();
  assert.match(MENSAJE_EN_COLA, /este dispositivo/);
  assert.match(MENSAJE_EN_COLA, /conexión.*guarda otra vez/);
  assert.doesNotMatch(MENSAJE_EN_COLA, /sal de la página|se enviará solo/);
  assert.ok(MENSAJE_EN_COLA.length <= 160, "corto");
  assert.match(MENSAJE_SESION, /inicia(r)? sesión|entra(r)? de nuevo/i);
  for (const t of [MENSAJE_EN_COLA, MENSAJE_SESION]) assert.doesNotMatch(t, /[<>]/);
});
