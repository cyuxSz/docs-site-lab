// Lote O4b · «Salir» borra también los borradores sin conexión (IndexedDB «vtdocs-borradores») y avisa antes si hay
// cambios sin enviar (pendiente, conflicto o no-enviable). Tests de comportamiento con dobles de Cache API, de
// IndexedDB y de localStorage, y con un documento de jsdom para el diálogo. Ver .factory/spec.md (O4b).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const cargar = () => import("../src/lib/pwa.ts");

const BD = "vtdocs-borradores";
const TODAS = ["vtdocs-base-4", "vtdocs-paginas-4", "vtdocs-paginas-3", "vtdocs-descarga-abc-1700000000000", "vtdocs-sesion", "otra-app", "pagefind"];
const AJENAS = ["otra-app", "pagefind"];

// ---------- dobles ----------

function cachesFalsas(nombres) {
  const vivas = new Set(nombres);
  return {
    vivas,
    async keys() {
      return [...vivas];
    },
    async delete(n) {
      return vivas.delete(n);
    },
  };
}

function almacenFalso(inicial = {}) {
  const m = new Map(Object.entries(inicial));
  return {
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
  };
}

function navFalso({ onLine = true } = {}) {
  const mensajes = [];
  return {
    mensajes,
    onLine,
    serviceWorker: {
      controller: { postMessage: (m) => mensajes.push(m) },
      getRegistrations: async () => [{ unregister: async () => true }],
    },
  };
}

const borrador = (id, estado, usuario = "edi") => ({
  id,
  usuario,
  proyecto: "uuv",
  disciplina: "electronica",
  pagina: "pcb",
  md: `texto ${id}`,
  versionOrigen: 1,
  creado: 1,
  actualizado: 1,
  estado,
  intentos: 0,
  proximoIntento: 0,
});

// IndexedDB falsa con lo que usan abrirAlmacen y deleteDatabase. Como el navegador: deleteDatabase avisa con
// versionchange a las conexiones abiertas y, si alguna sigue abierta, queda bloqueado. Modos de fallo:
//   abrir: "lanza" | "error" | "cuelga"; borrarBd: "lanza" | "error" | "cuelga" | "bloquea".
function idbFalsa({ abrir = null, borrarBd = null } = {}) {
  const bases = new Map();
  const abiertas = [];
  const borradas = [];
  const tarde = (fn) => setTimeout(fn, 0);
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
  function crearDB(nombre, bd) {
    const db = objetivo({
      cerrada: false,
      objectStoreNames: { contains: (n) => bd.stores.has(n) },
      createObjectStore(n, o = {}) {
        bd.stores.set(n, { keyPath: o.keyPath, datos: new Map() });
      },
      close() {
        db.cerrada = true;
      },
      transaction() {
        if (db.cerrada) throw new Error("InvalidStateError");
        const tx = objetivo({ error: null });
        tx.objectStore = (n) => {
          const st = bd.stores.get(n);
          const op = (fn) => {
            const r = objetivo({ result: undefined });
            tarde(() => {
              r.result = fn();
              r._emitir("success");
              tarde(() => tx._emitir("complete"));
            });
            return r;
          };
          return {
            get: (k) => op(() => (st.datos.has(k) ? structuredClone(st.datos.get(k)) : undefined)),
            getAll: () => op(() => [...st.datos.values()].map((v) => structuredClone(v))),
            put: (v) => op(() => (st.datos.set(v[st.keyPath], structuredClone(v)), v[st.keyPath])),
            delete: (k) => op(() => void st.datos.delete(k)),
          };
        };
        return tx;
      },
    });
    abiertas.push([nombre, db]);
    return db;
  }
  return {
    bases,
    borradas,
    // Siembra registros en una base (la crea en versión 1 con el almacén «borradores»).
    sembrar(nombre, registros, almacen = "borradores") {
      const bd = { version: 1, stores: new Map([[almacen, { keyPath: "id", datos: new Map() }]]) };
      for (const r of registros) bd.stores.get(almacen).datos.set(r.id, structuredClone(r));
      bases.set(nombre, bd);
    },
    ids(nombre = BD) {
      return [...(bases.get(nombre)?.stores.get("borradores")?.datos.keys() ?? [])].sort();
    },
    open(nombre, version) {
      if (abrir === "lanza") throw new DOMException("bloqueado", "SecurityError");
      const r = objetivo({ result: undefined, error: null });
      if (abrir === "cuelga") return r;
      tarde(() => {
        if (abrir === "error") {
          r.error = new Error("InvalidStateError");
          r._emitir("error");
          return;
        }
        let bd = bases.get(nombre);
        if (!bd) bases.set(nombre, (bd = { version: 0, stores: new Map() }));
        r.result = crearDB(nombre, bd);
        if (version > bd.version) {
          const vieja = bd.version;
          bd.version = version;
          r._emitir("upgradeneeded", { oldVersion: vieja, newVersion: version });
        }
        r._emitir("success");
      });
      return r;
    },
    deleteDatabase(nombre) {
      borradas.push(nombre);
      if (borrarBd === "lanza") throw new DOMException("bloqueado", "SecurityError");
      const r = objetivo({ result: undefined, error: null });
      if (borrarBd === "cuelga") return r;
      tarde(() => {
        if (borrarBd === "error") {
          r.error = new Error("UnknownError");
          r._emitir("error");
          return;
        }
        if (borrarBd === "bloquea") {
          r._emitir("blocked");
          return;
        }
        const vivas = abiertas.filter(([n, db]) => n === nombre && !db.cerrada);
        for (const [, db] of vivas) db._emitir("versionchange", { oldVersion: 1, newVersion: null });
        if (abiertas.some(([n, db]) => n === nombre && !db.cerrada)) r._emitir("blocked");
        else {
          bases.delete(nombre);
          r._emitir("success");
        }
      });
      return r;
    },
  };
}

const MIXTOS = [
  borrador("l1", "local"),
  borrador("p1", "pendiente"),
  borrador("c1", "conflicto"),
  borrador("n1", "no-enviable"),
  borrador("p2", "pendiente", "otra-persona"),
  borrador("s1", "subido"),
];

// ---------- documento (jsdom) con la cabecera y el diálogo de Base.astro ----------

const HTML_BASE = `<!doctype html><html><body>
<header class="topbar"><nav class="topnav">
  <a href="/auth/logout" data-salir>Salir</a>
  <span class="salir-aviso" role="status" data-salir-aviso></span>
</nav></header>
<main><button id="otro">otro</button></main>
<dialog class="atajos-dialog" id="salir-borradores" aria-labelledby="salir-borradores-titulo" aria-describedby="salir-borradores-texto">
  <div class="atajos-bar"><h2 id="salir-borradores-titulo">Cerrar sesión</h2></div>
  <p class="atajos-nota" id="salir-borradores-texto" data-salir-borradores-texto></p>
  <div class="atajos-bar">
    <button type="button" data-salir-ok>Salir y borrarlos</button>
    <button type="button" data-salir-no>Cancelar</button>
  </div>
</dialog>
</body></html>`;

// jsdom no implementa showModal/close: se imitan como el navegador (close emite «close»; Escape emite «cancel» y, si
// nadie lo cancela, cierra).
function docJsdom({ sinDialogo = false, showModalLanza = false } = {}) {
  const dom = new JSDOM(sinDialogo ? HTML_BASE.replace(/<dialog[\s\S]*<\/dialog>/, "") : HTML_BASE, { url: "https://docs.ejemplo.dev/uuv/", virtualConsole: new VirtualConsole() });
  const w = dom.window;
  const proto = w.HTMLDialogElement.prototype;
  let aperturas = 0;
  proto.showModal = function () {
    if (showModalLanza) throw new w.DOMException("no", "InvalidStateError");
    aperturas++;
    this.open = true;
  };
  proto.close = function (rv) {
    if (!this.open) return;
    if (rv !== undefined) this.returnValue = rv;
    this.open = false;
    this.dispatchEvent(new w.Event("close"));
  };
  const doc = w.document;
  return {
    w,
    doc,
    enlace: doc.querySelector("a[data-salir]"),
    aviso: doc.querySelector("[data-salir-aviso]"),
    dlg: doc.getElementById("salir-borradores"),
    texto: doc.querySelector("[data-salir-borradores-texto]"),
    ok: doc.querySelector("[data-salir-ok]"),
    no: doc.querySelector("[data-salir-no]"),
    aperturas: () => aperturas,
    escape() {
      const dlg = doc.getElementById("salir-borradores");
      const ev = new w.Event("cancel", { cancelable: true });
      dlg.dispatchEvent(ev);
      if (!ev.defaultPrevented) dlg.close();
    },
  };
}

function clic(d, mods = {}) {
  const e = new d.w.MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...mods });
  d.enlace.dispatchEvent(e);
  return e;
}

async function esperar(cond, ms = 2000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error("tiempo de espera agotado");
    await new Promise((r) => setTimeout(r, 5));
  }
}
const pausa = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function escenario({ registros = [], idbOpts = {}, onLine = true, doc = {} } = {}) {
  const d = docJsdom(doc);
  const caches = cachesFalsas(TODAS);
  const almacen = almacenFalso({ "vtdocs-usuario": "edi", tema: "light" });
  const nav = navFalso({ onLine });
  const idb = idbFalsa(idbOpts);
  if (registros.length) idb.sembrar(BD, registros);
  idb.sembrar("otra-bd", [borrador("x1", "pendiente")]);
  const destinos = [];
  return { d, caches, almacen, nav, idb, destinos, deps: { caches, almacen, nav, idb, navegar: (u) => destinos.push(u), maxMs: 2000 } };
}

// ---------- 1. Constantes y funciones nuevas ----------

test("o4b c1 · pwa.ts exporta los estados que se conservan y las funciones de los borradores al salir", async () => {
  const pwa = await cargar();
  assert.deepEqual([...pwa.ESTADOS_A_CONSERVAR].sort(), ["conflicto", "local", "no-enviable", "pendiente"]);
  for (const f of ["contarBorradoresAConservar", "borrarBorradores", "textoAvisoSalir", "preguntarSalir"]) assert.equal(typeof pwa[f], "function", f);
});

// ---------- 2. Contar lo que se perdería ----------

test("o4b c2 · contarBorradoresAConservar cuenta pendiente, conflicto y no-enviable de cualquier usuario, sin borrar nada", async () => {
  const { contarBorradoresAConservar } = await cargar();
  const idb = idbFalsa();
  idb.sembrar(BD, MIXTOS);
  assert.equal(await contarBorradoresAConservar(idb), 5);
  assert.deepEqual(idb.ids(), ["c1", "l1", "n1", "p1", "p2", "s1"], "contar no borra");
  const vacia = idbFalsa();
  vacia.sembrar(BD, [borrador("s1", "subido")]);
  assert.equal(await contarBorradoresAConservar(vacia), 0);
});

// Revisión 1 (cambia): si hay IndexedDB pero falla o tarda, ya no es 0 sino null («no se sabe»), y «Salir» pregunta.
test("o4b c2 · contarBorradoresAConservar da 0 sin IndexedDB, null si falla o si tarda más del tope, y nunca lanza", async () => {
  const { contarBorradoresAConservar } = await cargar();
  const lanzaAlPedir = () => {
    throw new DOMException("aislado", "SecurityError");
  };
  for (const idb of [undefined, null, {}, lanzaAlPedir]) {
    assert.equal(await contarBorradoresAConservar(idb), 0);
  }
  for (const idb of [idbFalsa({ abrir: "lanza" }), idbFalsa({ abrir: "error" })]) {
    assert.equal(await contarBorradoresAConservar(idb), null);
  }
  const t0 = Date.now();
  assert.equal(await contarBorradoresAConservar(idbFalsa({ abrir: "cuelga" }), { maxMs: 30 }), null);
  assert.ok(Date.now() - t0 < 1000, "respeta el tope");
  const perezosa = idbFalsa();
  perezosa.sembrar(BD, MIXTOS);
  assert.equal(await contarBorradoresAConservar(() => perezosa), 5, "acepta una función que da la IndexedDB (acceso perezoso)");
});

// ---------- 3. Lo que borra limpiarAlSalir ----------

test("o4b c3 · limpiarAlSalir borra descarga, visitado, marca de sesión y la base vtdocs-borradores; no lo ajeno", async () => {
  const { limpiarAlSalir } = await cargar();
  const caches = cachesFalsas(TODAS);
  const almacen = almacenFalso({ "vtdocs-usuario": "edi", tema: "light" });
  const idb = idbFalsa();
  idb.sembrar(BD, MIXTOS);
  idb.sembrar("otra-bd", [borrador("x1", "pendiente")]);
  await limpiarAlSalir({ caches, almacen, nav: navFalso(), idb });
  assert.deepEqual([...caches.vivas].sort(), AJENAS, "sin vtdocs-descarga-*, vtdocs-paginas-*, vtdocs-sesion ni la base");
  assert.equal(almacen.getItem("vtdocs-usuario"), null);
  assert.equal(almacen.getItem("tema"), "light");
  assert.equal(idb.bases.has(BD), false, "la base de borradores ya no existe");
  assert.equal(idb.bases.has("otra-bd"), true, "otra base de IndexedDB no se toca");
  assert.ok(!idb.borradas.includes("otra-bd"));
});

// Revisión 1 (cambia): «Salir» siempre lo borra todo; la opción para conservar los cambios sin enviar desaparece.
test("o4b c3 · limpiarAlSalir no tiene forma de conservar borradores: con borradores: \"sobrantes\" borra igual la base", async () => {
  const { limpiarAlSalir } = await cargar();
  const caches = cachesFalsas(TODAS);
  const idb = idbFalsa();
  idb.sembrar(BD, MIXTOS);
  await limpiarAlSalir({ caches, almacen: almacenFalso(), nav: navFalso(), idb, borradores: "sobrantes" });
  assert.equal(idb.bases.has(BD), false);
  assert.deepEqual([...caches.vivas].sort(), AJENAS, "las cachés se borran igual");
});

// Revisión 1 (cambia): sin opción para conservar; siempre borra la base entera.
test("o4b c3 · borrarBorradores borra la base entera (sin opción para conservar) y nunca lanza", async () => {
  const { borrarBorradores } = await cargar();
  const a = idbFalsa();
  a.sembrar(BD, MIXTOS);
  assert.equal(await borrarBorradores(a, { conservar: true }), true);
  assert.equal(a.bases.has(BD), false, "conservar ya no existe: borra igual");
  const b = idbFalsa();
  b.sembrar(BD, MIXTOS);
  assert.equal(await borrarBorradores(b), true);
  assert.equal(b.bases.has(BD), false);
  for (const idb of [undefined, null, {}, idbFalsa({ borrarBd: "lanza" }), idbFalsa({ borrarBd: "error" })]) {
    assert.equal(await borrarBorradores(idb), false);
  }
  const t0 = Date.now();
  assert.equal(await borrarBorradores(idbFalsa({ borrarBd: "cuelga" }), { maxMs: 30 }), false);
  assert.ok(Date.now() - t0 < 1000);
});

test("o4b c3 · falla cerrado: si IndexedDB no existe, falla, se bloquea o se cuelga, las cachés se borran igual y respeta el tope", async () => {
  const { limpiarAlSalir } = await cargar();
  const lanzaAlPedir = () => {
    throw new DOMException("aislado", "SecurityError");
  };
  const casos = [undefined, lanzaAlPedir, idbFalsa({ abrir: "lanza" }), idbFalsa({ borrarBd: "lanza" }), idbFalsa({ borrarBd: "error" }), idbFalsa({ borrarBd: "bloquea" }), idbFalsa({ borrarBd: "cuelga" }), idbFalsa({ abrir: "cuelga" })];
  for (const [i, idb] of casos.entries()) {
    for (const borradores of ["todos", "sobrantes"]) {
      const caches = cachesFalsas(TODAS);
      const almacen = almacenFalso({ "vtdocs-usuario": "edi" });
      const t0 = Date.now();
      await assert.doesNotReject(limpiarAlSalir({ caches, almacen, nav: navFalso(), idb, borradores, maxMs: 50 }));
      assert.ok(Date.now() - t0 < 1000, `caso ${i} ${borradores}: respeta el tope`);
      assert.deepEqual([...caches.vivas].sort(), AJENAS, `caso ${i} ${borradores}: nunca deja copias`);
      assert.equal(almacen.getItem("vtdocs-usuario"), null);
    }
  }
});

// ---------- 4. Texto del aviso ----------

test("o4b c4 · textoAvisoSalir: dice cuántos, en singular y plural, y que se borran; vacío si no hay o no es un número", async () => {
  const { textoAvisoSalir } = await cargar();
  const uno = textoAvisoSalir(1);
  assert.match(uno, /\b1 cambio\b/);
  assert.doesNotMatch(uno, /cambios/);
  assert.match(uno, /se borra\b/);
  const tres = textoAvisoSalir(3);
  assert.match(tres, /\b3 cambios\b/);
  assert.match(tres, /se borran\b/);
  assert.match(tres, /sin enviar/);
  for (const t of [uno, tres]) {
    assert.ok(t.split(/\s+/).length <= 30, "una frase corta");
    assert.doesNotMatch(t, /[<>]/);
  }
  // Revisión 1: null («no se pudo comprobar») tiene su propio texto; ver tests/o4b-revision1.test.mjs.
  for (const n of [0, -1, 1.5, NaN, "2", undefined]) assert.equal(textoAvisoSalir(n), "", String(n));
});

// ---------- 5. El enlace «Salir» con el diálogo ----------

test("o4b c5 · sin borradores por conservar, «Salir» sale directo: sin diálogo, borra todo y navega", async () => {
  const { conectarSalir } = await cargar();
  const s = escenario({ registros: [borrador("s1", "subido")] });
  conectarSalir(s.d.doc, s.deps);
  const e = clic(s.d);
  assert.equal(e.defaultPrevented, true);
  await esperar(() => s.destinos.length === 1);
  assert.equal(s.d.aperturas(), 0, "no abre el diálogo");
  assert.deepEqual(s.destinos, ["https://docs.ejemplo.dev/auth/logout"]);
  assert.deepEqual([...s.caches.vivas].sort(), AJENAS);
  assert.equal(s.idb.bases.has(BD), false);
  assert.deepEqual(s.nav.mensajes, [{ tipo: "salir" }]);
});

test("«Salir» pregunta antes de borrar un texto autoguardado que nadie llegó a guardar", async () => {
  const { conectarSalir, textoAvisoSalir } = await cargar();
  const s = escenario({ registros: [borrador("l1", "local")] });
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.dlg.open || s.destinos.length);
  assert.deepEqual(s.destinos, [], "no sale sin preguntar");
  assert.equal(s.d.texto.textContent, textoAvisoSalir(1));
  assert.deepEqual(s.idb.ids(), ["l1"], "el borrador sigue ahí");
});

test("o4b c5 · con borradores por conservar abre el diálogo con cuántos, foco en «Cancelar», y no borra nada todavía", async () => {
  const { conectarSalir, textoAvisoSalir } = await cargar();
  const s = escenario({ registros: MIXTOS });
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.dlg.open);
  assert.equal(s.d.texto.textContent, textoAvisoSalir(5));
  assert.equal(s.d.texto.children.length, 0, "texto llano");
  assert.equal(s.d.doc.activeElement, s.d.no, "el foco empieza en «Cancelar» (lo que no borra)");
  await pausa();
  assert.deepEqual(s.destinos, []);
  assert.deepEqual(s.nav.mensajes, [], "no avisa al service worker antes de confirmar");
  assert.deepEqual([...s.caches.vivas].sort(), [...TODAS].sort(), "no borra cachés antes de confirmar");
  assert.equal(s.almacen.getItem("vtdocs-usuario"), "edi");
  assert.deepEqual(s.idb.ids(), ["c1", "l1", "n1", "p1", "p2", "s1"]);
});

test("o4b c5 · «Salir y borrarlos» borra cachés y borradores y navega", async () => {
  const { conectarSalir } = await cargar();
  const s = escenario({ registros: MIXTOS });
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.dlg.open);
  s.d.ok.click();
  await esperar(() => s.destinos.length === 1);
  assert.equal(s.d.dlg.open, false);
  assert.deepEqual([...s.caches.vivas].sort(), AJENAS);
  assert.equal(s.idb.bases.has(BD), false, "los borradores ya no están");
  assert.equal(s.idb.bases.has("otra-bd"), true);
  assert.equal(s.almacen.getItem("vtdocs-usuario"), null);
  assert.deepEqual(s.nav.mensajes, [{ tipo: "salir" }]);
});

test("o4b c5 · «Cancelar» y Escape no salen ni borran; el foco vuelve a «Salir» y se puede volver a intentar", async () => {
  const { conectarSalir } = await cargar();
  for (const como of ["cancelar", "escape"]) {
    const s = escenario({ registros: MIXTOS });
    conectarSalir(s.d.doc, s.deps);
    clic(s.d);
    await esperar(() => s.d.dlg.open);
    if (como === "cancelar") s.d.no.click();
    else s.d.escape();
    await esperar(() => s.d.enlace.getAttribute("aria-disabled") !== "true");
    await pausa();
    assert.equal(s.d.dlg.open, false, como);
    assert.deepEqual(s.destinos, [], `${como}: no navega`);
    assert.deepEqual(s.nav.mensajes, [], `${como}: el service worker sigue guardando`);
    assert.deepEqual([...s.caches.vivas].sort(), [...TODAS].sort(), `${como}: no borra cachés`);
    assert.deepEqual(s.idb.ids(), ["c1", "l1", "n1", "p1", "p2", "s1"], `${como}: no borra borradores`);
    assert.equal(s.almacen.getItem("vtdocs-usuario"), "edi", como);
    assert.equal(s.d.doc.activeElement, s.d.enlace, `${como}: el foco vuelve a «Salir»`);
    clic(s.d);
    await esperar(() => s.d.dlg.open);
    assert.equal(s.d.aperturas(), 2, `${como}: un segundo intento vuelve a preguntar`);
  }
});

test("o4b c5 · sin red y con borradores: tras confirmar borra todo, no navega y avisa que hace falta conexión", async () => {
  const { conectarSalir } = await cargar();
  const s = escenario({ registros: MIXTOS, onLine: false });
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.dlg.open);
  s.d.ok.click();
  await esperar(() => /conexión/i.test(s.d.aviso.textContent));
  assert.deepEqual(s.destinos, []);
  assert.deepEqual([...s.caches.vivas].sort(), AJENAS);
  assert.equal(s.idb.bases.has(BD), false);
});

// Revisión 1 (cambia): si IndexedDB existe pero falla, ahora pregunta (tests/o4b-revision1.test.mjs); sin IndexedDB sale directo.
test("o4b c5 · si IndexedDB no existe, «Salir» sale directo y borra las cachés", async () => {
  const { conectarSalir } = await cargar();
  const lanzaAlPedir = () => {
    throw new DOMException("aislado", "SecurityError");
  };
  for (const [i, idb] of [undefined, lanzaAlPedir].entries()) {
    const s = escenario();
    conectarSalir(s.d.doc, { ...s.deps, idb });
    clic(s.d);
    await esperar(() => s.destinos.length === 1);
    assert.equal(s.d.aperturas(), 0, `caso ${i}: sin diálogo`);
    assert.deepEqual([...s.caches.vivas].sort(), AJENAS, `caso ${i}`);
  }
});

test("o4b c5 · si el diálogo no está o no se puede abrir, cuenta como «Cancelar»: no borra los cambios sin enviar ni sale", async () => {
  const { conectarSalir } = await cargar();
  for (const doc of [{ sinDialogo: true }, { showModalLanza: true }]) {
    const s = escenario({ registros: MIXTOS, doc });
    conectarSalir(s.d.doc, s.deps);
    clic(s.d);
    await esperar(() => s.d.enlace.getAttribute("aria-disabled") !== "true");
    await pausa();
    assert.deepEqual(s.destinos, [], JSON.stringify(doc));
    assert.deepEqual(s.idb.ids(), ["c1", "l1", "n1", "p1", "p2", "s1"], JSON.stringify(doc));
  }
});

// Revisión 1 (cambia): con modificador o clic medio también se toma el clic y se pregunta; nada se conserva.
test("o4b c5 · con Ctrl/clic medio también se toma el clic y, con cambios sin enviar, se pregunta antes de borrar", async () => {
  const { conectarSalir } = await cargar();
  for (const mods of [{ ctrlKey: true }, { metaKey: true }]) {
    const s = escenario({ registros: MIXTOS });
    conectarSalir(s.d.doc, s.deps);
    const e = clic(s.d, mods);
    assert.equal(e.defaultPrevented, true, "no abre otra pestaña");
    await esperar(() => s.d.dlg.open);
    assert.deepEqual(s.idb.ids(), ["c1", "l1", "n1", "p1", "p2", "s1"], "no borra nada antes de confirmar");
    assert.deepEqual(s.destinos, []);
  }
  const s = escenario({ registros: MIXTOS });
  conectarSalir(s.d.doc, s.deps);
  const aux = new s.d.w.MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
  s.d.enlace.dispatchEvent(aux);
  assert.equal(aux.defaultPrevented, true);
  await esperar(() => s.d.dlg.open);
});

test("o4b c5 · un segundo clic mientras el diálogo está abierto no abre otro ni sale", async () => {
  const { conectarSalir } = await cargar();
  const s = escenario({ registros: MIXTOS });
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.dlg.open);
  const e2 = clic(s.d);
  assert.equal(e2.defaultPrevented, true);
  await pausa();
  assert.equal(s.d.aperturas(), 1);
  assert.deepEqual(s.destinos, []);
});

// ---------- 6. Base.astro: el diálogo y la conexión ----------

test("o4b c6 · Base.astro tiene el diálogo accesible de «Salir» con el patrón del editor y pasa la IndexedDB de forma perezosa", () => {
  const base = leer("src/layouts/Base.astro");
  const dlg = base.match(/<dialog\b[^>]*id="salir-borradores"[^>]*>[\s\S]*?<\/dialog>/)?.[0] ?? "";
  assert.ok(dlg, "falta <dialog id=\"salir-borradores\">");
  const apertura = dlg.match(/<dialog\b[^>]*>/)[0];
  assert.match(apertura, /class="atajos-dialog"/, "mismo estilo que los diálogos del editor");
  assert.match(apertura, /aria-labelledby="salir-borradores-titulo"/);
  assert.match(apertura, /aria-describedby="salir-borradores-texto"/);
  assert.match(dlg, /<h2 id="salir-borradores-titulo">[^<]+<\/h2>/);
  assert.match(dlg, /<p\b[^>]*id="salir-borradores-texto"[^>]*data-salir-borradores-texto[^>]*>\s*<\/p>/, "el texto lo pone el script con textContent");
  assert.match(dlg, /<button type="button" data-salir-ok>Salir y borrarlos<\/button>/);
  assert.match(dlg, /<button type="button" data-salir-no>Cancelar<\/button>/);
  assert.doesNotMatch(dlg, /\sstyle=|<style\b/);
  assert.match(base, /conectarSalir\(document,\s*\{[^}]*\bidb:\s*\(\)\s*=>\s*indexedDB\b/, "idb: () => indexedDB (leerla puede lanzar en un documento aislado)");
});

test("o4b c6 · pwa.ts pinta con textContent: sin innerHTML ni similares", () => {
  const s = leer("src/lib/pwa.ts");
  assert.doesNotMatch(s, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
});
