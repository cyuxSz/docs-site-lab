// Dobles de tests/o4b-salir.test.mjs (Cache API, IndexedDB, localStorage, navigator y un documento de jsdom con el
// diálogo de «Salir»), compartidos con tests/o4b-revision1.test.mjs.
import { JSDOM, VirtualConsole } from "jsdom";

export const BD = "vtdocs-borradores";
export const TODAS = ["vtdocs-base-4", "vtdocs-paginas-4", "vtdocs-paginas-3", "vtdocs-descarga-abc-1700000000000", "vtdocs-sesion", "otra-app", "pagefind"];
export const AJENAS = ["otra-app", "pagefind"];

// ---------- dobles ----------

export function cachesFalsas(nombres) {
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

export function almacenFalso(inicial = {}) {
  const m = new Map(Object.entries(inicial));
  return {
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
  };
}

export function navFalso({ onLine = true } = {}) {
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

export const borrador = (id, estado, usuario = "edi") => ({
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
export function idbFalsa({ abrir = null, borrarBd = null } = {}) {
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

export const MIXTOS = [
  borrador("l1", "local"),
  borrador("p1", "pendiente"),
  borrador("c1", "conflicto"),
  borrador("n1", "no-enviable"),
  borrador("p2", "pendiente", "otra-persona"),
  borrador("s1", "subido"),
];

// ---------- documento (jsdom) con la cabecera y el diálogo de Base.astro ----------

export const HTML_BASE = `<!doctype html><html><body>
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
export function docJsdom({ sinDialogo = false, showModalLanza = false } = {}) {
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

export function clic(d, mods = {}) {
  const e = new d.w.MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...mods });
  d.enlace.dispatchEvent(e);
  return e;
}

export async function esperar(cond, ms = 2000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error("tiempo de espera agotado");
    await new Promise((r) => setTimeout(r, 5));
  }
}
export const pausa = (ms = 30) => new Promise((r) => setTimeout(r, ms));

export function escenario({ registros = [], idbOpts = {}, onLine = true, doc = {} } = {}) {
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

