// Lote O3a, revisión 1 (borradores sin conexión): pruebas de comportamiento que sustituyen a las garantías que solo se
// comprobaban con expresiones regulares sobre el fuente.
// - Lo que el editor pinta (MENSAJE_EN_COLA, MENSAJE_SESION o cualquier mensaje) entra como texto: `pintarTexto` de
//   src/lib/borradores.ts escribe `textContent` y nunca crea elementos ni toca innerHTML (doble de DOM).
// - Ninguna petición de la cola lleva Authorization, aunque el borrador, las dependencias o el entorno traigan datos raros.
// - Un borrador en «pendiente» o «conflicto» queda congelado: el autoguardado no cambia su md. Lo que se escribe después
//   va a una sesión nueva (id nuevo) en estado «local", y la cola solo publica lo que se confirmó con Guardar.
// - abrirAlmacen cierra la conexión con `versionchange`, para que un deleteDatabase desde otra pestaña (limpieza al
//   salir, O4) no quede bloqueado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const borr = () => import("../src/lib/borradores.ts");
const cola = () => import("../src/lib/borradores-cola.ts");
const T0 = Date.parse("2026-12-08T12:00:00Z");
const esperar = () => new Promise((r) => setTimeout(r, 5));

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

function resp(status, json = null) {
  return {
    status,
    ok: status >= 200 && status < 300,
    type: "basic",
    redirected: false,
    url: "https://docs.example/api/hardware/",
    headers: new Headers(),
    async json() {
      if (json === null) throw new SyntaxError("no es JSON");
      return json;
    },
  };
}

// ---------- 10. lo que se pinta entra como texto (doble de DOM) ----------

// Elemento falso: registra cualquier vía que interprete HTML o cree nodos.
function elementoFalso() {
  const registro = { html: [], nodos: [] };
  let texto = "";
  const doc = {
    createElement: (t) => (registro.nodos.push(["createElement", t]), elementoFalso().el),
    createRange: () => ({ createContextualFragment: (h) => (registro.html.push(["createContextualFragment", h]), {}) }),
  };
  const el = {
    hidden: true,
    children: [],
    childNodes: [],
    ownerDocument: doc,
    get textContent() {
      return texto;
    },
    set textContent(v) {
      texto = String(v);
    },
    get innerText() {
      return texto;
    },
    set innerText(v) {
      texto = String(v);
    },
    set innerHTML(v) {
      registro.html.push(["innerHTML", v]);
    },
    get innerHTML() {
      return "";
    },
    set outerHTML(v) {
      registro.html.push(["outerHTML", v]);
    },
    insertAdjacentHTML: (p, h) => registro.html.push(["insertAdjacentHTML", h]),
    setHTMLUnsafe: (h) => registro.html.push(["setHTMLUnsafe", h]),
    append: (...n) => registro.nodos.push(["append", ...n]),
    appendChild: (n) => registro.nodos.push(["appendChild", n]),
    prepend: (...n) => registro.nodos.push(["prepend", ...n]),
    replaceChildren: (...n) => registro.nodos.push(["replaceChildren", ...n]),
    insertAdjacentElement: (p, n) => registro.nodos.push(["insertAdjacentElement", n]),
  };
  return { el, registro };
}

const XSS = `<img src=x onerror="alert(document.cookie)"><script>alert(1)</script>`;

test("o3a r1 · pintarTexto: un mensaje con HTML termina en textContent tal cual, sin innerHTML ni elementos nuevos", async () => {
  const { pintarTexto } = await borr();
  assert.equal(typeof pintarTexto, "function", "src/lib/borradores.ts exporta pintarTexto(el, texto)");
  const { el, registro } = elementoFalso();
  const docAntes = globalThis.document;
  const creados = [];
  globalThis.document = { createElement: (t) => (creados.push(t), elementoFalso().el), cookie: "docs_session=no-tocar" };
  try {
    pintarTexto(el, XSS);
  } finally {
    if (docAntes === undefined) delete globalThis.document;
    else globalThis.document = docAntes;
  }
  assert.equal(el.textContent, XSS, "el texto se ve tal cual, como texto");
  assert.equal(el.hidden, false, "con texto, el aviso se muestra");
  assert.deepEqual(registro.html, [], "nada pasa por innerHTML, outerHTML ni insertAdjacentHTML");
  assert.deepEqual(registro.nodos, [], "no se crean ni se insertan nodos");
  assert.deepEqual(creados, [], "no usa document.createElement");
});

test("o3a r1 · pintarTexto con MENSAJE_EN_COLA y MENSAJE_SESION (los mensajes de la cola): texto exacto; vacío lo oculta", async () => {
  const { pintarTexto, MENSAJE_EN_COLA, MENSAJE_SESION } = await borr();
  for (const m of [MENSAJE_EN_COLA, MENSAJE_SESION]) {
    const { el, registro } = elementoFalso();
    pintarTexto(el, m);
    assert.equal(el.textContent, m);
    assert.equal(el.hidden, false);
    assert.deepEqual(registro, { html: [], nodos: [] });
  }
  const { el, registro } = elementoFalso();
  pintarTexto(el, XSS);
  pintarTexto(el, "");
  assert.equal(el.textContent, "");
  assert.equal(el.hidden, true, "sin texto, el aviso se oculta");
  assert.deepEqual(registro.html, []);
});

test("o3a r1 · pintarTexto nunca lanza y no interpreta lo que no es texto", async () => {
  const { pintarTexto } = await borr();
  assert.doesNotThrow(() => pintarTexto(null, "x"));
  assert.doesNotThrow(() => pintarTexto(undefined, "x"));
  const roto = {
    set textContent(v) {
      throw new Error("DOM roto");
    },
  };
  assert.doesNotThrow(() => pintarTexto(roto, "x"));
  for (const raro of [null, undefined, 7, { toString: () => XSS }, ["<b>x</b>"]]) {
    const { el, registro } = elementoFalso();
    pintarTexto(el, raro);
    assert.equal(el.textContent, "", `lo que no es una cadena no se pinta: ${String(raro).slice(0, 20)}`);
    assert.equal(el.hidden, true);
    assert.deepEqual(registro.html, []);
  }
});

test("o3a r1 · el aviso del editor (errorEditor, donde sale MENSAJE_EN_COLA) pasa por pintarTexto", () => {
  const src = readFileSync(new URL("../src/scripts/hardware-editor.ts", import.meta.url), "utf8");
  assert.ok(/import\s*\{[^}]*\bpintarTexto\b[^}]*\}\s*from "\.\.\/lib\/borradores"/.test(src), "el editor importa pintarTexto de ../lib/borradores");
  assert.ok(/function errorEditor\(texto: string\)\s*\{\s*pintarTexto\(errEditor, texto\);\s*conEnlaceSesion\(errEditor\);\s*\}/.test(src), "errorEditor delega en pintarTexto");
});

// ---------- 11. ninguna petición de la cola lleva Authorization ----------

function revisarPeticiones(llamadas) {
  assert.ok(llamadas.length > 0, "hubo peticiones que revisar");
  for (const { url, init } of llamadas) {
    assert.equal(url, "/api/hardware/", "URL relativa y fija");
    const cab = new Headers(init.headers);
    assert.equal(cab.has("authorization"), false, "sin Authorization");
    assert.deepEqual([...cab.keys()], ["content-type"], "solo content-type");
    assert.equal(init.credentials, "same-origin");
    const propias = Object.keys(init).filter((k) => !["method", "credentials", "cache", "redirect", "headers", "body", "signal"].includes(k));
    assert.deepEqual(propias, [], `sin opciones de más en init: ${propias}`);
    const texto = `${url} ${JSON.stringify({ ...init, signal: undefined })}`;
    for (const x of ["Bearer", "vts_", "docs_session", "authorization", "Authorization", "otro.example"]) assert.ok(!texto.includes(x), `no lleva ${x}`);
    assert.deepEqual(Object.keys(JSON.parse(init.body)).sort(), ["disciplina", "md", "pagina", "proyecto", "usuario", "version"]);
  }
}

test("o3a r1 · ninguna petición de la cola lleva Authorization, aunque el borrador, las dependencias o el entorno traigan datos raros", async () => {
  const { procesarCola, crearCola } = await cola();
  const raros = {
    authorization: "Bearer robado",
    Authorization: "Bearer robado",
    headers: { Authorization: "Bearer robado", cookie: "docs_session=x" },
    init: { headers: { authorization: "Bearer robado" }, credentials: "include" },
    token: "vts_robado",
    credentials: "include",
    url: "https://otro.example/api/hardware/",
  };
  const entornoAntes = { ls: globalThis.localStorage, ss: globalThis.sessionStorage, doc: globalThis.document };
  const proto = ["authorization", "Authorization", "headers"];
  // Entorno raro: un token en el almacenamiento, una cookie legible y un Object.prototype contaminado.
  globalThis.localStorage = { getItem: () => "vts_robado", token: "vts_robado" };
  globalThis.sessionStorage = { getItem: () => "Bearer robado" };
  globalThis.document = { cookie: "docs_session=robada" };
  for (const k of proto) Object.defineProperty(Object.prototype, k, { value: k === "headers" ? { Authorization: "Bearer robado" } : "Bearer robado", configurable: true, writable: true, enumerable: false });
  try {
    const llamadas = [];
    const respuestas = [resp(200, { pagina: { version: 4 } }), resp(503, { error: "x" }), resp(409, { codigo: "version", version: 9 }), resp(200, { pagina: { version: 5 } })];
    const f = async (url, init) => {
      llamadas.push({ url, init });
      return respuestas.shift() ?? resp(200, { pagina: { version: 6 } });
    };
    const a = almacenMemoria([
      borrador({ id: "r1", creado: 1, ...raros }),
      borrador({ id: "r2", pagina: "potencia", usuario: " EDI ", creado: 2, ...raros }),
      borrador({ id: "r3", pagina: "motores", creado: 3, md: "Authorization: Bearer x", ...raros }),
    ]);
    await procesarCola({ almacen: a, usuario: "Edi", fetch: f, ahora: () => T0, enLinea: () => true, ...raros });
    await crearCola({ almacen: a, usuario: "edi", fetch: f, ahora: () => T0 + 864e5, enLinea: () => true, ...raros, locks: { request: async (n, o, fn) => fn({ name: n }) } }).ejecutar();
    // El md es contenido de la página: puede decir «Authorization» y va en el cuerpo, nunca como cabecera.
    for (const l of llamadas) {
      const cuerpo = JSON.parse(l.init.body);
      if (cuerpo.pagina === "motores") l.init = { ...l.init, body: JSON.stringify({ ...cuerpo, md: "" }) };
    }
    revisarPeticiones(llamadas);
    assert.ok(llamadas.length >= 3, "se enviaron los tres borradores");
  } finally {
    for (const k of proto) delete Object.prototype[k];
    for (const [k, v] of [["localStorage", entornoAntes.ls], ["sessionStorage", entornoAntes.ss], ["document", entornoAntes.doc]]) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

// ---------- 13 y 14. el borrador en cola o en conflicto queda congelado ----------

function intervaloFalso() {
  const r = { fn: null, parados: 0 };
  r.iniciar = (fn) => ((r.fn = fn), 1);
  r.parar = () => void r.parados++;
  return r;
}

async function montarAuto(almacen = almacenMemoria()) {
  const { crearAutoguardado } = await borr();
  const intervalo = intervaloFalso();
  let n = 0;
  let t = T0;
  const auto = crearAutoguardado({ almacen, usuario: "Edi", proyecto: "uuv", disciplina: "electronica", ahora: () => t, nuevoId: () => `ses-${++n}`, intervalo });
  return { auto, almacen, intervalo, avanzar: (ms) => (t += ms) };
}

test("o3a r1 · tras marcarPendiente el autoguardado no cambia el borrador en cola: lo nuevo va a otra sesión en estado local", async () => {
  const { auto, almacen, intervalo, avanzar } = await montarAuto();
  let texto = "v1 confirmado";
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => texto });
  assert.equal(await auto.marcarPendiente(), true);
  const congelado = structuredClone(almacen.m.get("ses-1"));
  assert.equal(congelado.estado, "pendiente");
  assert.notEqual(auto.id(), "ses-1", "la sesión pasa a un id nuevo");
  avanzar(5000);
  texto = "v2 sin confirmar";
  assert.equal(await auto.guardarYa(), true);
  intervalo.fn();
  await esperar();
  assert.deepEqual(almacen.m.get("ses-1"), congelado, "el pendiente no cambia: ni md ni actualizado");
  const nuevo = almacen.m.get(auto.id());
  assert.ok(nuevo, "lo escrito después está en la sesión nueva");
  assert.equal(nuevo.md, "v2 sin confirmar");
  assert.equal(nuevo.estado, "local");
  assert.equal(nuevo.versionOrigen, 3);
  assert.equal(nuevo.pagina, "pcb");
  assert.equal(nuevo.usuario, "edi");
  assert.equal([...almacen.m.values()].filter((b) => b.estado === "pendiente").length, 1);
});

test("o3a r1 · tras marcarPendiente, sin escribir nada más, no se crea una copia local; volver a la base no borra el pendiente", async () => {
  const { auto, almacen } = await montarAuto();
  let texto = "v1";
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => texto });
  await auto.marcarPendiente();
  assert.equal(await auto.guardarYa(), false, "mismo texto que el pendiente: nada que escribir");
  assert.deepEqual([...almacen.m.keys()], ["ses-1"]);
  texto = "v1 y algo";
  await auto.guardarYa();
  assert.equal(almacen.m.size, 2);
  texto = "";
  await auto.guardarYa();
  assert.deepEqual([...almacen.m.keys()], ["ses-1"], "se borra la copia local, no el pendiente");
  assert.equal(almacen.m.get("ses-1").md, "v1");
});

test("o3a r1 · tras marcarConflicto el borrador en conflicto tampoco cambia; lo nuevo va a otra sesión local", async () => {
  const { auto, almacen } = await montarAuto();
  let texto = "mío";
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => texto });
  await auto.marcarConflicto(5);
  const congelado = structuredClone(almacen.m.get("ses-1"));
  assert.equal(congelado.estado, "conflicto");
  texto = "mío y más";
  assert.equal(await auto.guardarYa(), true);
  assert.deepEqual(almacen.m.get("ses-1"), congelado);
  assert.equal(almacen.m.get(auto.id()).estado, "local");
  assert.equal(almacen.m.get(auto.id()).md, "mío y más");
});

test("o3a r1 · Guardar sin red otra vez en la misma sesión: el pendiente nuevo sustituye al anterior (no quedan dos que choquen)", async () => {
  const { auto, almacen } = await montarAuto();
  let texto = "v1";
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => texto });
  await auto.marcarPendiente();
  texto = "v2";
  await auto.guardarYa();
  await auto.marcarPendiente();
  const pendientes = [...almacen.m.values()].filter((b) => b.estado === "pendiente");
  assert.equal(pendientes.length, 1, "un solo pendiente por sesión");
  assert.equal(pendientes[0].md, "v2", "el último que se confirmó");
  assert.equal(almacen.m.has("ses-1"), false);
  assert.equal([...almacen.m.values()].filter((b) => b.estado === "local").length, 0, "la copia local pasó a ser el pendiente");
});

test("o3a r1 · ids() lista la sesión actual y las congeladas; terminar({ borrar: true }) las borra todas y con false las conserva", async () => {
  const { auto, almacen } = await montarAuto();
  let texto = "v1";
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => texto });
  await auto.marcarPendiente();
  texto = "v2";
  await auto.guardarYa();
  assert.equal(typeof auto.ids, "function");
  assert.deepEqual([...auto.ids()].sort(), [auto.id(), "ses-1"].sort());
  await auto.terminar({ borrar: true });
  assert.equal(almacen.m.size, 0, "guardado con éxito o «Descartar»: no queda nada de la sesión");
  assert.deepEqual([...auto.ids()], []);
  auto.iniciar({ pagina: "pcb", version: 4, base: "", leer: () => texto });
  texto = "v3";
  await auto.marcarPendiente();
  texto = "v4";
  await auto.guardarYa();
  await auto.terminar({ borrar: false });
  assert.equal(almacen.m.size, 2, "al cerrar sin borrar se conservan el pendiente y la copia local");
});

test("o3a r1 · la cola publica solo lo confirmado con Guardar, no lo autoguardado después", async () => {
  const { procesarCola } = await cola();
  const { auto, almacen } = await montarAuto();
  let texto = "v1 confirmado";
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => texto });
  await auto.marcarPendiente();
  texto = "v2 sin confirmar";
  await auto.guardarYa();
  const enviados = [];
  await procesarCola({ almacen, usuario: "edi", fetch: async (u, init) => (enviados.push(JSON.parse(init.body).md), resp(200, { pagina: { version: 4 } })), ahora: () => T0, enLinea: () => true });
  assert.deepEqual(enviados, ["v1 confirmado"]);
  assert.equal(almacen.m.get(auto.id()).md, "v2 sin confirmar", "lo no confirmado sigue local");
  assert.equal(almacen.m.get(auto.id()).estado, "local");
});

test("o3a r1 · procesarCola acepta en excluir() una lista de ids (la sesión abierta y las congeladas) y salta todas", async () => {
  const { procesarCola } = await cola();
  const a = almacenMemoria([borrador({ id: "a", creado: 1 }), borrador({ id: "b", pagina: "x", creado: 2 }), borrador({ id: "c", pagina: "y", creado: 3 })]);
  const enviados = [];
  await procesarCola({ almacen: a, usuario: "edi", fetch: async (u, init) => (enviados.push(JSON.parse(init.body).pagina), resp(200, { pagina: { version: 4 } })), ahora: () => T0, enLinea: () => true, excluir: () => ["a", "b"] });
  assert.deepEqual(enviados, ["y"]);
  assert.ok(a.m.has("a") && a.m.has("b"));
});

test("o3a r1 · el editor excluye de la cola todas las sesiones del autoguardado (ids())", () => {
  const src = readFileSync(new URL("../src/scripts/hardware-borradores.ts", import.meta.url), "utf8");
  assert.ok(/excluir:\s*\(\)\s*=>\s*auto\?\.ids\(\)/.test(src), "excluir: () => auto?.ids() ?? []");
});

// ---------- 15. versionchange cierra la conexión ----------

function idbConVersionchange({ cerrarLanza = false } = {}) {
  const bases = new Map();
  const abiertas = [];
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
      cierres: 0,
      objectStoreNames: { contains: (n) => bd.stores.has(n) },
      createObjectStore(n, o = {}) {
        bd.stores.set(n, { keyPath: o.keyPath, datos: new Map() });
      },
      close() {
        db.cierres++;
        db.cerrada = true;
        if (cerrarLanza) throw new Error("InvalidStateError");
      },
      transaction(nombres, modo = "readonly") {
        if (db.cerrada) throw new Error("InvalidStateError: la conexión está cerrada");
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
    abiertas,
    bases,
    open(nombre, version) {
      const r = objetivo({ result: undefined, error: null });
      tarde(() => {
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
    // Como el navegador: avisa con versionchange a las conexiones abiertas; si alguna sigue abierta, queda bloqueado.
    deleteDatabase(nombre) {
      const r = objetivo({ result: undefined, error: null });
      tarde(() => {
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

const borrarBd = (idb, nombre) =>
  new Promise((resolver) => {
    const r = idb.deleteDatabase(nombre);
    r.onsuccess = () => resolver("borrada");
    r.onblocked = () => resolver("bloqueada");
  });

test("o3a r1 · abrirAlmacen cierra la conexión con versionchange: el deleteDatabase de otra pestaña (salir) no queda bloqueado", async () => {
  const { abrirAlmacen, BD_BORRADORES, nuevoBorrador } = await borr();
  const idb = idbConVersionchange();
  const a = await abrirAlmacen(idb);
  assert.ok(a);
  await a.guardar(nuevoBorrador({ id: "s1", usuario: "edi", proyecto: "uuv", disciplina: "electronica", pagina: "pcb", md: "x", versionOrigen: 1 }, T0));
  const [, db] = idb.abiertas[0];
  assert.equal(typeof db.onversionchange, "function", "abrirAlmacen registra onversionchange en la conexión");
  assert.equal(db.cerrada, false, "hay conexión abierta");
  assert.equal(await borrarBd(idb, BD_BORRADORES), "borrada", "la conexión se cerró sola con versionchange");
  assert.equal(db.cierres, 1);
  assert.equal(idb.bases.has(BD_BORRADORES), false);
});

test("o3a r1 · tras versionchange el almacén cerrado no lanza: las operaciones fallan y el autoguardado devuelve false", async () => {
  const { abrirAlmacen, BD_BORRADORES, crearAutoguardado } = await borr();
  const idb = idbConVersionchange();
  const a = await abrirAlmacen(idb);
  await borrarBd(idb, BD_BORRADORES);
  await assert.rejects(a.leer("s1"), "con la conexión cerrada, leer rechaza (no se queda colgado)");
  const auto = crearAutoguardado({ almacen: a, usuario: "edi", proyecto: "uuv", disciplina: "electronica", ahora: () => T0, nuevoId: () => "k", intervalo: intervaloFalso() });
  auto.iniciar({ pagina: "pcb", version: 1, base: "", leer: () => "hola" });
  assert.equal(await auto.guardarYa(), false);
});

test("o3a r1 · si close() lanza en versionchange, nada se rompe", async () => {
  const { abrirAlmacen } = await borr();
  const idb = idbConVersionchange({ cerrarLanza: true });
  await abrirAlmacen(idb);
  const [, db] = idb.abiertas[0];
  assert.doesNotThrow(() => db._emitir("versionchange", { oldVersion: 1, newVersion: null }));
  assert.equal(db.cierres, 1);
});
