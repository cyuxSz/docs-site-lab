// Lote O1a (PWA, offline seguro): la parte de la página. src/lib/pwa.ts registra el service worker, borra las cachés
// del portal al cerrar sesión (respaldo de Clear-Site-Data para los navegadores que no lo aplican) y al detectar que
// cambió el usuario (la caché es por dispositivo, no por usuario). Base.astro lo conecta y /sin-conexion/ es la página
// que el service worker precarga y sirve sin red cuando no hay copia.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";

const raiz = new URL("../", import.meta.url);
const leer = (rel) => readFileSync(new URL(rel, raiz), "utf8");
const existe = (rel) => existsSync(new URL(rel, raiz));
const cargar = () => import("../src/lib/pwa.ts");

// Cache API falsa a nivel de ventana: solo keys y delete, que es lo que usa la página.
function cachesFalsas(nombres) {
  const vivas = new Set(nombres);
  const borradas = [];
  return {
    borradas,
    vivas,
    async keys() {
      return [...vivas];
    },
    async delete(n) {
      borradas.push(n);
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

const TODAS = ["vtdocs-base-1", "vtdocs-paginas-1", "vtdocs-paginas-0", "otra-app", "pagefind"];

// ---------- constantes compartidas con public/sw.js ----------

test("o1a · pwa.ts usa los mismos prefijos de caché que public/sw.js", async () => {
  const pwa = await cargar();
  assert.equal(pwa.PREFIJO_CACHE, "vtdocs-");
  assert.equal(pwa.PREFIJO_PAGINAS, "vtdocs-paginas-");
  assert.equal(pwa.CLAVE_USUARIO, "vtdocs-usuario");
  assert.ok(existe("public/sw.js"), "falta public/sw.js");
  const ctx = { addEventListener() {}, location: new URL("https://docs.ejemplo.dev/sw.js"), caches: {}, URL, Request, Response, Headers };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(leer("public/sw.js"), ctx);
  assert.equal(vm.runInContext("PREFIJO", ctx), pwa.PREFIJO_CACHE);
  assert.ok(vm.runInContext("CACHE_PAGINAS", ctx).startsWith(pwa.PREFIJO_PAGINAS));
  assert.ok(!vm.runInContext("CACHE_BASE", ctx).startsWith(pwa.PREFIJO_PAGINAS), "la base no cae en la purga por cambio de usuario");
});

// ---------- registro ----------

test("o1a · registrarServiceWorker registra /sw.js con scope / y nunca lanza (sin soporte o en un documento aislado)", async () => {
  const { registrarServiceWorker } = await cargar();
  const llamadas = [];
  const nav = { serviceWorker: { register: (...a) => (llamadas.push(a), Promise.resolve({})) } };
  await registrarServiceWorker(nav);
  assert.deepEqual(llamadas, [["/sw.js", { scope: "/" }]]);
  await registrarServiceWorker({});
  const aislado = {};
  Object.defineProperty(aislado, "serviceWorker", {
    get() {
      throw new DOMException("sandbox", "SecurityError");
    },
  });
  await registrarServiceWorker(aislado);
  await registrarServiceWorker({ serviceWorker: { register: () => Promise.reject(new Error("http")) } });
});

// ---------- cambio de usuario ----------

test("o1a · debePurgar: solo con un login conocido y distinto del guardado (o sin guardado)", async () => {
  const { debePurgar } = await cargar();
  assert.equal(debePurgar("ana", "ana"), false);
  assert.equal(debePurgar("ana", "beto"), true);
  assert.equal(debePurgar(null, "beto"), true, "sin registro previo (p. ej. tras Clear-Site-Data) se purga por si acaso");
  assert.equal(debePurgar("ana", null), false, "sin sesión o sin red no se sabe quién es: no se toca nada");
  assert.equal(debePurgar("ana", ""), false);
  assert.equal(debePurgar("Ana", "ana"), false, "GitHub no distingue mayúsculas en el login");
});

test("o1a · comprobarUsuario: otro login borra las cachés de páginas (no la base ni las ajenas) y guarda el nuevo", async () => {
  const { comprobarUsuario, CLAVE_USUARIO } = await cargar();
  const caches = cachesFalsas(TODAS);
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana" });
  assert.equal(await comprobarUsuario("beto", { caches, almacen }), true);
  assert.deepEqual(caches.borradas.sort(), ["vtdocs-paginas-0", "vtdocs-paginas-1"]);
  assert.equal(almacen.getItem(CLAVE_USUARIO), "beto");

  const igual = cachesFalsas(TODAS);
  assert.equal(await comprobarUsuario("beto", { caches: igual, almacen }), false);
  assert.deepEqual(igual.borradas, []);

  const sinSesion = cachesFalsas(TODAS);
  assert.equal(await comprobarUsuario(null, { caches: sinSesion, almacen }), false);
  assert.deepEqual(sinSesion.borradas, []);
  assert.equal(almacen.getItem(CLAVE_USUARIO), "beto");
});

test("o1a · comprobarUsuario: si el borrado falla no se guarda el login nuevo (se reintenta en la siguiente página)", async () => {
  const { comprobarUsuario, CLAVE_USUARIO } = await cargar();
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana" });
  const rotas = {
    async keys() {
      return ["vtdocs-paginas-1"];
    },
    async delete() {
      throw new Error("cuota");
    },
  };
  await assert.doesNotReject(comprobarUsuario("beto", { caches: rotas, almacen }));
  assert.equal(almacen.getItem(CLAVE_USUARIO), "ana");
  // Sin Cache API (contexto no seguro) no hay nada que borrar: se guarda el login.
  assert.equal(await comprobarUsuario("beto", { caches: undefined, almacen }), true);
  assert.equal(almacen.getItem(CLAVE_USUARIO), "beto");
});

// ---------- cerrar sesión ----------

test("o1a · limpiarAlSalir borra todas las cachés del portal (base y páginas), no las ajenas, y olvida el login", async () => {
  const { limpiarAlSalir, CLAVE_USUARIO } = await cargar();
  const caches = cachesFalsas(TODAS);
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana", tema: "light" });
  await limpiarAlSalir({ caches, almacen });
  assert.deepEqual([...caches.vivas].sort(), ["otra-app", "pagefind"]);
  assert.equal(almacen.getItem(CLAVE_USUARIO), null);
});

test("o1a · limpiarAlSalir nunca bloquea la salida: resuelve con errores, sin Cache API o si tarda más del tope", async () => {
  const { limpiarAlSalir } = await cargar();
  const almacen = almacenFalso();
  await assert.doesNotReject(limpiarAlSalir({ caches: { keys: async () => { throw new Error("x"); } }, almacen }));
  await assert.doesNotReject(limpiarAlSalir({ caches: undefined, almacen }));
  const colgada = { keys: () => new Promise(() => {}), delete: async () => true };
  const t0 = Date.now();
  await limpiarAlSalir({ caches: colgada, almacen, maxMs: 30 });
  assert.ok(Date.now() - t0 < 1000, "respeta el tope");
});

// ---------- layout ----------

// Revisión 1: la lógica de «Salir» y de /auth/me vive en src/lib/pwa.ts (conectarSalir y alCargarUsuario) y se prueba
// arriba con un documento y eventos falsos. Base.astro solo la conecta y pone el aviso con role="status".
test("o1a · Base.astro: registra el service worker y conecta «Salir» y /auth/me a través de src/lib/pwa.ts", () => {
  const base = leer("src/layouts/Base.astro");
  assert.match(base, /from\s+["']\.\.\/lib\/pwa(\.ts)?["']/, "usa src/lib/pwa.ts");
  assert.match(base, /registrarServiceWorker\s*\(\s*navigator\s*\)/);
  assert.match(base, /conectarSalir\s*\(\s*document\s*,/);
  assert.match(base, /alCargarUsuario\s*\(/);
  assert.ok(!/limpiarAlSalir\s*\(|comprobarUsuario\s*\(/.test(base), "la lógica no se duplica en el layout: pasa por las funciones probadas");
  const aviso = base.match(/<[a-z]+\b[^>]*\bdata-salir-aviso\b[^>]*>/);
  assert.ok(aviso, "hay un aviso para «Salir» sin red");
  assert.match(aviso[0], /role="status"/);
  // El enlace sigue funcionando sin JavaScript: href real a /auth/logout, y data-salir para el manejador.
  const salir = base.match(/<a\b[^>]*href="\/auth\/logout"[^>]*>/);
  assert.ok(salir, "enlace de salir");
  assert.match(salir[0], /\bdata-salir\b/);
});

// ---------- página «Sin conexión» ----------

test("o1a · /sin-conexion/: layout del portal, título, aviso y botón Reintentar; nada más", () => {
  assert.ok(existe("src/pages/sin-conexion.astro"), "falta src/pages/sin-conexion.astro");
  const src = leer("src/pages/sin-conexion.astro");
  assert.match(src, /import\s+Base\s+from\s+["']\.\.\/layouts\/Base\.astro["']/);
  assert.match(src, /<main\b[^>]*id="contenido"/);
  assert.match(src, /<h1>\s*Sin conexión\s*<\/h1>/);
  assert.match(src, /no está guardada en este dispositivo/);
  const boton = src.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
  assert.equal(boton.length, 1, "un solo botón");
  assert.match(boton[0], /type="button"/);
  assert.match(boton[0], /Reintentar/);
  assert.match(src, /location\.reload\s*\(/);
  assert.ok(!/<form\b/i.test(src), "sin formularios");
  assert.ok(!/fetch\s*\(/.test(src), "sin peticiones propias");
  assert.ok(!/data-pagefind-body/.test(src), "fuera del buscador");
  assert.ok(!/project=\{/.test(src), "sin proyecto: el HTML precargado es igual para cualquier usuario");
});

// ---------- revisión 1, arreglo 1: al salir se da de baja el service worker y no se toca el resto ----------

// navigator falso: controlador que recibe mensajes y registros que se dan de baja.
function navFalso({ onLine = true, registros = 2, controlador = true } = {}) {
  const mensajes = [];
  const bajas = [];
  const regs = Array.from({ length: registros }, (_, i) => ({
    scope: `https://docs.ejemplo.dev/${i ? "x/" : ""}`,
    async unregister() {
      bajas.push(i);
      return true;
    },
  }));
  return {
    mensajes,
    bajas,
    onLine,
    serviceWorker: {
      controller: controlador ? { postMessage: (m) => mensajes.push(m) } : null,
      async getRegistrations() {
        return regs;
      },
    },
  };
}

test("o1a · limpiarAlSalir avisa al service worker, lo da de baja y deja el resto del almacenamiento (tema, vistas)", async () => {
  const { limpiarAlSalir, CLAVE_USUARIO } = await cargar();
  const caches = cachesFalsas(TODAS);
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana", tema: "light", "vistas-grafo": "[1]", "lectura:letra": "18" });
  const nav = navFalso();
  await limpiarAlSalir({ caches, almacen, nav });
  assert.deepEqual(nav.mensajes, [{ tipo: "salir" }], "el service worker deja de guardar");
  assert.deepEqual(nav.bajas.sort(), [0, 1], "todos los registros se dan de baja");
  assert.deepEqual([...caches.vivas].sort(), ["otra-app", "pagefind"]);
  assert.deepEqual([...almacen.m.keys()].sort(), ["lectura:letra", "tema", "vistas-grafo"], "solo se borra vtdocs-usuario");
});

test("o1a · limpiarAlSalir avisa al service worker antes de borrar las cachés", async () => {
  const { limpiarAlSalir } = await cargar();
  const orden = [];
  const caches = {
    async keys() {
      orden.push("keys");
      return ["vtdocs-paginas-1"];
    },
    async delete() {
      orden.push("delete");
      return true;
    },
  };
  const nav = navFalso();
  nav.serviceWorker.controller.postMessage = () => orden.push("mensaje");
  await limpiarAlSalir({ caches, almacen: almacenFalso(), nav });
  assert.equal(orden[0], "mensaje", orden.join(","));
});

test("o1a · limpiarAlSalir no lanza sin service worker, sin controlador, en un documento aislado o si la baja falla", async () => {
  const { limpiarAlSalir } = await cargar();
  const almacen = almacenFalso();
  const caches = cachesFalsas(TODAS);
  await assert.doesNotReject(limpiarAlSalir({ caches, almacen }));
  await assert.doesNotReject(limpiarAlSalir({ caches, almacen, nav: {} }));
  await assert.doesNotReject(limpiarAlSalir({ caches, almacen, nav: navFalso({ controlador: false }) }));
  const aislado = {};
  Object.defineProperty(aislado, "serviceWorker", {
    get() {
      throw new DOMException("sandbox", "SecurityError");
    },
  });
  await assert.doesNotReject(limpiarAlSalir({ caches, almacen, nav: aislado }));
  const rota = navFalso();
  rota.serviceWorker.getRegistrations = async () => {
    throw new Error("x");
  };
  await assert.doesNotReject(limpiarAlSalir({ caches, almacen, nav: rota }));
  const colgada = navFalso();
  colgada.serviceWorker.getRegistrations = () => new Promise(() => {});
  const t0 = Date.now();
  await limpiarAlSalir({ caches, almacen, nav: colgada, maxMs: 30 });
  assert.ok(Date.now() - t0 < 1000, "la baja también respeta el tope");
});

// ---------- revisión 1, arreglos 3 y 5: el enlace «Salir», probado con un documento y eventos falsos ----------

function elementoFalso(attrs = {}) {
  const a = new Map(Object.entries(attrs));
  const oyentes = {};
  return {
    oyentes,
    textContent: "",
    get href() {
      return new URL(a.get("href") ?? "", "https://docs.ejemplo.dev/uuv/").href;
    },
    getAttribute: (k) => (a.has(k) ? a.get(k) : null),
    setAttribute: (k, v) => void a.set(k, String(v)),
    removeAttribute: (k) => void a.delete(k),
    hasAttribute: (k) => a.has(k),
    addEventListener(tipo, fn) {
      (oyentes[tipo] ??= []).push(fn);
    },
  };
}

function docFalso() {
  const enlace = elementoFalso({ href: "/auth/logout", "data-salir": "" });
  const aviso = elementoFalso({ role: "status", "data-salir-aviso": "" });
  const usuario = elementoFalso({ id: "user" });
  const porSelector = { "a[data-salir]": enlace, "[data-salir]": enlace, "[data-salir-aviso]": aviso };
  return {
    enlace,
    aviso,
    usuario,
    querySelector: (sel) => porSelector[sel] ?? null,
    getElementById: (id) => (id === "user" ? usuario : null),
  };
}

function clic(enlace, mods = {}) {
  const e = {
    type: "click",
    button: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    currentTarget: enlace,
    target: enlace,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...mods,
  };
  const resultados = (enlace.oyentes.click ?? []).map((fn) => fn(e));
  return { e, hecho: Promise.all(resultados) };
}

// Cache API cuyo keys() espera a que el test la suelte: así se ve qué pasa mientras se limpia.
function cachesRetenidas(nombres) {
  const base = cachesFalsas(nombres);
  let soltar;
  const espera = new Promise((r) => (soltar = r));
  let llamadas = 0;
  return {
    ...base,
    soltar: () => soltar(),
    get llamadas() {
      return llamadas;
    },
    async keys() {
      llamadas++;
      await espera;
      return base.keys();
    },
  };
}

test("o1a · conectarSalir: el clic espera a la limpieza antes de navegar, al href del enlace", async () => {
  const { conectarSalir, CLAVE_USUARIO } = await cargar();
  const doc = docFalso();
  const caches = cachesRetenidas(TODAS);
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana", tema: "light" });
  const destinos = [];
  conectarSalir(doc, { caches, almacen, nav: navFalso(), navegar: (u) => destinos.push(u), maxMs: 5000 });
  const { e, hecho } = clic(doc.enlace);
  assert.equal(e.defaultPrevented, true, "la página toma el clic");
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(destinos, [], "no navega mientras limpia");
  assert.equal(doc.enlace.getAttribute("aria-disabled"), "true", "el enlace queda deshabilitado mientras limpia");
  caches.soltar();
  await hecho;
  assert.deepEqual(destinos, ["https://docs.ejemplo.dev/auth/logout"]);
  assert.deepEqual([...caches.vivas].sort(), ["otra-app", "pagefind"], "ya borró las cachés al navegar");
  assert.equal(almacen.getItem("tema"), "light");
});

// Criterio 18 (cambia la decisión del 15): el service worker ya no purga al ver /auth/logout, así que la salida con
// modificador o clic medio (que no se intercepta) también limpia desde la página, sin preventDefault ni navegar.
// El clic medio llega como auxclick en los navegadores actuales; se acepta también como click con button 1.
function evento(enlace, tipo, mods = {}) {
  const e = {
    type: tipo,
    button: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    currentTarget: enlace,
    target: enlace,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...mods,
  };
  const resultados = (enlace.oyentes[tipo] ?? []).map((fn) => fn(e));
  return { e, hecho: Promise.all(resultados) };
}

// O4b revisión 1 (cambia este criterio): «Salir» siempre lo borra todo o no sale (decisión del 8-dic-2026). Con
// modificador o clic medio ya no se deja abrir otra pestaña: se toma el clic y sigue el mismo flujo (aviso si hay
// cambios sin enviar, limpieza completa y navegación en esta pestaña).
test("o1a · conectarSalir: Ctrl, Cmd, Shift, Alt o clic medio también se toman: limpian y navegan en esta pestaña", async () => {
  const { conectarSalir, CLAVE_USUARIO } = await cargar();
  const casos = [["click", { ctrlKey: true }], ["click", { metaKey: true }], ["click", { shiftKey: true }], ["click", { altKey: true }], ["click", { button: 1 }], ["auxclick", { button: 1 }]];
  for (const [tipo, mods] of casos) {
    const doc = docFalso();
    const caches = cachesFalsas(TODAS);
    const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana", tema: "light" });
    const nav = navFalso();
    const destinos = [];
    conectarSalir(doc, { caches, almacen, nav, navegar: (u) => destinos.push(u) });
    const { e, hecho } = evento(doc.enlace, tipo, mods);
    assert.equal(e.defaultPrevented, true, `${tipo} ${JSON.stringify(mods)}: la página toma el clic (no abre otra pestaña)`);
    await hecho;
    const clave = `${tipo} ${JSON.stringify(mods)}`;
    assert.deepEqual([...caches.vivas].sort(), ["otra-app", "pagefind"], `${clave}: limpia lo guardado`);
    assert.equal(almacen.getItem(CLAVE_USUARIO), null, clave);
    assert.equal(almacen.getItem("tema"), "light", clave);
    assert.deepEqual(nav.mensajes, [{ tipo: "salir" }], `${clave}: avisa al service worker`);
    assert.deepEqual(destinos, ["https://docs.ejemplo.dev/auth/logout"], `${clave}: navega una vez, en esta pestaña`);
  }
});

test("o1a · conectarSalir: un clic ya cancelado o con el botón derecho no limpia ni navega", async () => {
  const { conectarSalir } = await cargar();
  for (const [tipo, mods] of [["click", { defaultPrevented: true }], ["auxclick", { button: 2 }], ["auxclick", { button: 1, defaultPrevented: true }]]) {
    const doc = docFalso();
    const caches = cachesFalsas(TODAS);
    const destinos = [];
    conectarSalir(doc, { caches, almacen: almacenFalso(), nav: navFalso(), navegar: (u) => destinos.push(u) });
    const { hecho } = evento(doc.enlace, tipo, mods);
    await hecho;
    const clave = `${tipo} ${JSON.stringify(mods)}`;
    assert.deepEqual(caches.borradas, [], `${clave}: no limpia`);
    assert.deepEqual(destinos, [], `${clave}: no navega`);
  }
});

test("o1a · conectarSalir: un segundo clic mientras limpia no lanza otra limpieza ni otra navegación", async () => {
  const { conectarSalir } = await cargar();
  const doc = docFalso();
  const caches = cachesRetenidas(TODAS);
  const destinos = [];
  conectarSalir(doc, { caches, almacen: almacenFalso(), nav: navFalso(), navegar: (u) => destinos.push(u), maxMs: 5000 });
  const uno = clic(doc.enlace);
  await new Promise((r) => setTimeout(r, 0));
  const dos = clic(doc.enlace);
  assert.equal(dos.e.defaultPrevented, true, "el segundo clic tampoco sigue el enlace");
  caches.soltar();
  await Promise.all([uno.hecho, dos.hecho]);
  assert.equal(caches.llamadas, 1, "una sola limpieza");
  assert.equal(destinos.length, 1, "una sola navegación");
});

test("o1a · conectarSalir sin red: limpia, no navega y avisa con role=status que hace falta conexión", async () => {
  const { conectarSalir, CLAVE_USUARIO } = await cargar();
  const doc = docFalso();
  const caches = cachesFalsas(TODAS);
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana" });
  const nav = navFalso({ onLine: false });
  const destinos = [];
  conectarSalir(doc, { caches, almacen, nav, navegar: (u) => destinos.push(u) });
  const { e, hecho } = clic(doc.enlace);
  await hecho;
  assert.equal(e.defaultPrevented, true);
  assert.deepEqual(destinos, [], "no navega a una página de error del navegador");
  assert.deepEqual([...caches.vivas].sort(), ["otra-app", "pagefind"], "lo guardado se borra igual");
  assert.deepEqual(nav.bajas.sort(), [0, 1]);
  // O4c revisión 1: sin red la sesión sigue viva, así que se recuerda el login (si no, la siguiente carga borraría los
  // borradores que se guarden después). Lo guardado ya se borró igual.
  assert.equal(almacen.getItem(CLAVE_USUARIO), "ana");
  assert.equal(doc.aviso.getAttribute("role"), "status");
  assert.match(doc.aviso.textContent, /conexión/i);
  assert.match(doc.aviso.textContent, /cerrar (la )?sesión/i);
  assert.match(doc.aviso.textContent, /ya se borr/i);
  assert.notEqual(doc.enlace.getAttribute("aria-disabled"), "true", "el enlace vuelve a estar disponible para reintentar");
});

test("o1a · conectarSalir sin enlace «Salir» en la página no lanza", async () => {
  const { conectarSalir } = await cargar();
  const doc = { querySelector: () => null, getElementById: () => null };
  assert.doesNotThrow(() => conectarSalir(doc, { caches: undefined, almacen: almacenFalso(), nav: {}, navegar() {} }));
});

// ---------- revisión 1, arreglo 3: /auth/me → comprobarUsuario ----------

test("o1a · alCargarUsuario: el login de /auth/me llega a comprobarUsuario y se muestra en la cabecera", async () => {
  const { alCargarUsuario, CLAVE_USUARIO } = await cargar();
  const doc = docFalso();
  const caches = cachesFalsas(TODAS);
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana" });
  assert.equal(await alCargarUsuario({ login: "beto", name: "Beto" }, { doc, caches, almacen }), true);
  assert.equal(doc.usuario.textContent, "@beto");
  assert.equal(almacen.getItem(CLAVE_USUARIO), "beto");
  assert.deepEqual(caches.borradas.sort(), ["vtdocs-paginas-0", "vtdocs-paginas-1"]);
});

test("o1a · alCargarUsuario sin sesión, sin red o con una respuesta rara no purga ni lanza", async () => {
  const { alCargarUsuario, CLAVE_USUARIO } = await cargar();
  for (const me of [null, undefined, {}, { login: "" }, { login: null }]) {
    const doc = docFalso();
    const caches = cachesFalsas(TODAS);
    const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana" });
    assert.equal(await alCargarUsuario(me, { doc, caches, almacen }), false, JSON.stringify(me));
    assert.deepEqual(caches.borradas, []);
    assert.equal(almacen.getItem(CLAVE_USUARIO), "ana");
    assert.equal(doc.usuario.textContent, "");
  }
  const sinCabecera = { querySelector: () => null, getElementById: () => null };
  await assert.doesNotReject(alCargarUsuario({ login: "beto" }, { doc: sinCabecera, caches: cachesFalsas(TODAS), almacen: almacenFalso() }));
});

// ---------- revisión 1, criterio 18: localStorage bloqueado no rompe «Salir» ni /auth/me ----------

// Con el almacenamiento bloqueado, leer `localStorage` lanza SecurityError. Base.astro pasa un acceso perezoso
// (`almacen: () => localStorage`) y pwa.ts lo resuelve dentro de try/catch.
const bloqueado = () => {
  throw Object.assign(new Error("The operation is insecure."), { name: "SecurityError" });
};

function almacenQueLanza() {
  return { getItem: bloqueado, setItem: bloqueado, removeItem: bloqueado };
}

test("o1a · pwa.ts acepta el almacén como función (acceso perezoso) y lo usa", async () => {
  const { conectarSalir, alCargarUsuario, CLAVE_USUARIO } = await cargar();
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana", tema: "light" });
  const doc = docFalso();
  const destinos = [];
  conectarSalir(doc, { caches: cachesFalsas(TODAS), almacen: () => almacen, nav: navFalso(), navegar: (u) => destinos.push(u) });
  await clic(doc.enlace).hecho;
  assert.equal(almacen.getItem(CLAVE_USUARIO), null, "olvida el login");
  assert.equal(almacen.getItem("tema"), "light");
  assert.deepEqual(destinos, ["https://docs.ejemplo.dev/auth/logout"]);

  const otro = almacenFalso({ [CLAVE_USUARIO]: "ana" });
  const caches = cachesFalsas(TODAS);
  assert.equal(await alCargarUsuario({ login: "beto" }, { doc: docFalso(), caches, almacen: () => otro }), true);
  assert.equal(otro.getItem(CLAVE_USUARIO), "beto");
  assert.deepEqual(caches.borradas.sort(), ["vtdocs-paginas-0", "vtdocs-paginas-1"]);
});

test("o1a · con localStorage bloqueado, «Salir» limpia las cachés y navega, y alCargarUsuario no lanza", async () => {
  const { conectarSalir, alCargarUsuario } = await cargar();
  for (const almacen of [bloqueado, () => almacenQueLanza(), almacenQueLanza()]) {
    const doc = docFalso();
    const caches = cachesFalsas(TODAS);
    const destinos = [];
    assert.doesNotThrow(() => conectarSalir(doc, { caches, almacen, nav: navFalso(), navegar: (u) => destinos.push(u) }));
    const { e, hecho } = clic(doc.enlace);
    await hecho;
    assert.equal(e.defaultPrevented, true);
    assert.deepEqual([...caches.vivas].sort(), ["otra-app", "pagefind"], "las cachés se borran igual");
    assert.deepEqual(destinos, ["https://docs.ejemplo.dev/auth/logout"]);

    const doc2 = docFalso();
    const r = await alCargarUsuario({ login: "beto" }, { doc: doc2, caches: cachesFalsas(TODAS), almacen });
    assert.equal(typeof r, "boolean");
    assert.equal(doc2.usuario.textContent, "@beto", "la cabecera muestra el login igual");
  }
});

test("o1a · Base.astro pasa localStorage de forma perezosa (no lo evalúa al llamar)", () => {
  const base = leer("src/layouts/Base.astro");
  assert.ok(!/almacen\s*:\s*(window\.)?localStorage\b/.test(base), "almacen: localStorage lanza antes de entrar en pwa.ts si está bloqueado");
  const perezosos = base.match(/almacen\s*:\s*\(\)\s*=>\s*(window\.)?localStorage\b/g) ?? [];
  assert.equal(perezosos.length, 2, "conectarSalir y alCargarUsuario reciben () => localStorage");
});
