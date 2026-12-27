// Lote U1b · Aviso de versión nueva de la PWA.
// 1-2. sw.js salta la espera solo con {type:"SKIP_WAITING"} exacto; su comentario ya no dice «siguiente navegación».
// 3-5. src/lib/pwa.ts vigilarVersionNueva: avisa con un SW en espera (no en la primera instalación), manda SKIP_WAITING al
//      aceptar y recarga una sola vez en controllerchange. Nunca lanza.
// 6-7. Chip «Hay una versión nueva» / «Recargar» (role=status) en Base.astro, estilo con los tokens del riel.
// 8. Las «Opciones de prueba» de Ajustes se retiraron.
// 12. El aviso entra en tools/no-perdida/funciones.json.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";
import { JSDOM } from "jsdom";

const raiz = new URL("../", import.meta.url);
const leer = (rel) => readFileSync(new URL(rel, raiz), "utf8").replace(/\r\n/g, "\n");
const existe = (rel) => existsSync(new URL(rel, raiz));
const leerSi = (rel) => (existe(rel) ? leer(rel) : "");
const pwa = () => import("../src/lib/pwa.ts");
const riel = () => import("../src/lib/riel.ts");

// ---------- utilidades de CSS (las mismas que u1a) ----------
const sinComentarios = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
function bloqueMedia(css, condicion) {
  const partes = [];
  let i = css.indexOf(`@media ${condicion} {`);
  while (i >= 0) {
    const abre = css.indexOf("{", i);
    let prof = 0;
    let j = abre;
    for (; j < css.length; j++) {
      if (css[j] === "{") prof++;
      else if (css[j] === "}" && --prof === 0) break;
    }
    partes.push(css.slice(abre + 1, j));
    i = css.indexOf(`@media ${condicion} {`, j);
  }
  return partes.join(" ");
}
const reglas = (css) => [...sinComentarios(css).matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), cuerpo: m[2] }));
const selectores = (r) => r.sel.split(",").map((s) => s.trim());
const reglasCon = (css, re) => reglas(css).filter((r) => selectores(r).some((s) => re.test(s)));

// ---------- trozos de Base.astro ----------
const BASE = () => leer("src/layouts/Base.astro");
function trozo(src, inicio, cierre) {
  const i = src.indexOf(inicio);
  if (i < 0) return "";
  return src.slice(i, src.indexOf(cierre, i) + cierre.length);
}
const RIEL = () => trozo(BASE(), '<nav class="riel"', "</nav>");
const TOPNAV = () => trozo(BASE(), '<nav class="topnav"', "</nav>");
const CABECERA = () => trozo(BASE(), '<header class="topbar"', "</header>");
// El bloque del aviso termina en el segundo </div> (chip y contenedor).
function bloqueAviso() {
  const src = BASE();
  const i = src.indexOf('<div class="aviso-version"');
  if (i < 0) return "";
  const j = src.indexOf("</div>", src.indexOf("</div>", i) + 6);
  return src.slice(i, j + 6);
}

// ---------- dobles de navigator.serviceWorker ----------
function trabajador(state = "installing") {
  const t = new EventTarget();
  t.state = state;
  t.mensajes = [];
  t.postMessage = (m) => t.mensajes.push(m);
  t.pasarA = (s) => {
    t.state = s;
    t.dispatchEvent(new Event("statechange"));
  };
  return t;
}
function registro({ waiting = null, installing = null } = {}) {
  const r = new EventTarget();
  r.waiting = waiting;
  r.installing = installing;
  r.active = null;
  // Como en el navegador: un trabajador nuevo aparece en installing y luego updatefound.
  r.nuevo = (t) => {
    r.installing = t;
    r.dispatchEvent(new Event("updatefound"));
  };
  r.instalado = (t) => {
    r.installing = null;
    r.waiting = t;
    t.pasarA("installed");
  };
  return r;
}
function contenedor({ controlador = true } = {}) {
  const s = new EventTarget();
  s.controller = controlador ? { postMessage() {} } : null;
  s.cambiarControlador = () => s.dispatchEvent(new Event("controllerchange"));
  return s;
}
function espia() {
  const llamadas = [];
  const fn = (...a) => llamadas.push(a);
  fn.llamadas = llamadas;
  return fn;
}

// =====================================================================================================================
// 1-2. sw.js
// =====================================================================================================================
function cargarSw() {
  const manejadores = {};
  let saltos = 0;
  const ctx = {
    console,
    URL,
    Request,
    Response,
    Headers,
    setTimeout,
    clearTimeout,
    location: new URL("https://docs.ejemplo/sw.js"),
    caches: { open: async () => ({ put: async () => {}, match: async () => undefined, keys: async () => [], delete: async () => true }), keys: async () => [], delete: async () => true, match: async () => undefined },
    fetch: async () => Object.defineProperty(new Response(""), "type", { value: "basic" }), // como la da el navegador
    addEventListener(tipo, fn) {
      manejadores[tipo] = fn;
    },
    skipWaiting() {
      saltos++;
      return Promise.resolve();
    },
    clients: { async claim() {}, async matchAll() { return []; } },
    registration: { scope: "https://docs.ejemplo/" },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(leer("public/sw.js"), ctx, { filename: "sw.js" });
  const mensaje = (data) => manejadores.message({ data, origin: "https://docs.ejemplo", source: { id: "p" }, waitUntil: () => {} });
  return { mensaje, saltos: () => saltos, manejadores };
}

test("u1b 1 · sw.js: skipWaiting solo con {type:\"SKIP_WAITING\"} exacto; otros mensajes no", () => {
  for (const data of [null, "SKIP_WAITING", { type: "SKIP_WAITING", x: 1 }, { tipo: "SKIP_WAITING" }, { type: "skip_waiting" }, { type: "otro" }]) {
    const sw = cargarSw();
    sw.mensaje(data);
    assert.equal(sw.saltos(), 0, `no debe saltar la espera con ${JSON.stringify(data)}`);
  }
  const sw = cargarSw();
  sw.mensaje({ type: "SKIP_WAITING" });
  assert.equal(sw.saltos(), 1, "con {type:\"SKIP_WAITING\"} llama a self.skipWaiting() una vez");
});

test("u1b 1 · sw.js: install no llama a skipWaiting (la versión nueva espera al usuario)", async () => {
  const sw = cargarSw();
  let instalacion;
  sw.manejadores.install({ waitUntil: (p) => { instalacion = p; } });
  await instalacion;
  assert.equal(sw.saltos(), 0);
});

test("u1b 2 · el comentario de sw.js dice que la versión nueva espera a «Recargar», no a la siguiente navegación", () => {
  const cabecera = leer("public/sw.js").split("\nconst ")[0];
  assert.doesNotMatch(cabecera, /siguiente navegaci[oó]n/, "el comentario aún dice que toma el control en la siguiente navegación");
  assert.match(cabecera, /Recargar/, "el comentario explica que espera a que el usuario acepte «Recargar»");
});

// =====================================================================================================================
// 3-5. vigilarVersionNueva
// =====================================================================================================================
test("u1b 3 · TEXTO_VERSION_NUEVA y MENSAJE_SALTAR_ESPERA", async () => {
  const m = await pwa();
  assert.equal(m.TEXTO_VERSION_NUEVA, "Hay una versión nueva");
  assert.deepEqual(m.MENSAJE_SALTAR_ESPERA, { type: "SKIP_WAITING" });
  assert.equal(typeof m.vigilarVersionNueva, "function");
});

test("u1b 3 · avisa una vez si al cargar ya hay un SW en espera y la página tiene controlador", async () => {
  const { vigilarVersionNueva } = await pwa();
  const reg = registro({ waiting: trabajador("installed") });
  const sw = contenedor();
  const mostrar = espia();
  vigilarVersionNueva(reg, sw, { mostrar, recargar: espia() });
  assert.equal(mostrar.llamadas.length, 1);
  assert.equal(typeof mostrar.llamadas[0][0], "function", "mostrar recibe la función aceptar");
});

test("u1b 3 · la primera instalación (sin controlador) no avisa, ni al cargar ni después", async () => {
  const { vigilarVersionNueva } = await pwa();
  const t0 = trabajador("installed");
  const reg = registro({ waiting: t0 });
  const sw = contenedor({ controlador: false });
  const mostrar = espia();
  vigilarVersionNueva(reg, sw, { mostrar, recargar: espia() });
  const t = trabajador();
  reg.nuevo(t);
  reg.instalado(t);
  assert.equal(mostrar.llamadas.length, 0);
});

test("u1b 3 · tras updatefound y statechange a installed, con controlador, avisa una sola vez", async () => {
  const { vigilarVersionNueva } = await pwa();
  const reg = registro();
  const sw = contenedor();
  const mostrar = espia();
  vigilarVersionNueva(reg, sw, { mostrar, recargar: espia() });
  assert.equal(mostrar.llamadas.length, 0, "sin SW en espera no avisa al cargar");
  const t = trabajador();
  reg.nuevo(t);
  t.pasarA("installing");
  assert.equal(mostrar.llamadas.length, 0, "installing todavía no es una versión lista");
  reg.instalado(t);
  t.pasarA("installed");
  assert.equal(mostrar.llamadas.length, 1, "un mismo trabajador avisa una vez");
});

test("u1b 4 · aceptar manda {type:\"SKIP_WAITING\"} al SW en espera y recarga una sola vez en controllerchange", async () => {
  const { vigilarVersionNueva } = await pwa();
  const espera = trabajador("installed");
  const reg = registro({ waiting: espera });
  const sw = contenedor();
  const mostrar = espia();
  const recargar = espia();
  vigilarVersionNueva(reg, sw, { mostrar, recargar });
  const aceptar = mostrar.llamadas[0][0];
  aceptar();
  assert.deepEqual(espera.mensajes, [{ type: "SKIP_WAITING" }]);
  assert.equal(recargar.llamadas.length, 0, "no recarga antes de que cambie el controlador");
  sw.cambiarControlador();
  sw.cambiarControlador();
  assert.equal(recargar.llamadas.length, 1, "recarga exactamente una vez");
});

test("u1b 4 · sin aceptar, controllerchange no recarga", async () => {
  const { vigilarVersionNueva } = await pwa();
  const reg = registro({ waiting: trabajador("installed") });
  const sw = contenedor();
  const recargar = espia();
  vigilarVersionNueva(reg, sw, { mostrar: espia(), recargar });
  sw.cambiarControlador();
  assert.equal(recargar.llamadas.length, 0);
});

test("u1b 4 · aceptar sin trabajador al que mandarlo recarga directamente", async () => {
  const { vigilarVersionNueva } = await pwa();
  const espera = trabajador("installed");
  const reg = registro({ waiting: espera });
  const sw = contenedor();
  const mostrar = espia();
  const recargar = espia();
  vigilarVersionNueva(reg, sw, { mostrar, recargar });
  // Otra pestaña ya lo activó: no queda nada en espera ni el trabajador acepta mensajes.
  reg.waiting = null;
  espera.postMessage = () => {
    throw new Error("redundant");
  };
  mostrar.llamadas[0][0]();
  assert.equal(recargar.llamadas.length, 1);
});

test("u1b 4 · si otra pestaña ya activó la versión, aceptar recarga aunque el trabajador siga aceptando mensajes", async () => {
  const { vigilarVersionNueva } = await pwa();
  for (const estado of ["activating", "activated"]) {
    const espera = trabajador("installed");
    const reg = registro({ waiting: espera });
    const sw = contenedor();
    const mostrar = espia();
    const recargar = espia();
    vigilarVersionNueva(reg, sw, { mostrar, recargar });
    reg.waiting = null;
    espera.pasarA(estado);
    sw.cambiarControlador();
    assert.equal(recargar.llamadas.length, 0, "sin aceptar no recarga");
    mostrar.llamadas[0][0]();
    assert.equal(recargar.llamadas.length, 1, estado);
    assert.deepEqual(espera.mensajes, []);
  }
});

test("u1b 5 · vigilarVersionNueva no lanza con registro o contenedor ausentes o con getters que lanzan", async () => {
  const { vigilarVersionNueva } = await pwa();
  const deps = { mostrar: espia(), recargar: espia() };
  const malo = {};
  Object.defineProperty(malo, "waiting", { get: () => { throw new Error("x"); } });
  Object.defineProperty(malo, "addEventListener", { get: () => { throw new Error("x"); } });
  for (const [r, s] of [[undefined, undefined], [null, contenedor()], [registro(), null], [malo, contenedor()]]) {
    let limpiar;
    assert.doesNotThrow(() => (limpiar = vigilarVersionNueva(r, s, deps)));
    assert.equal(typeof limpiar, "function");
    assert.doesNotThrow(() => limpiar());
  }
});

test("u1b 5 · la función de limpieza quita los oyentes", async () => {
  const { vigilarVersionNueva } = await pwa();
  const reg = registro({ waiting: trabajador("installed") });
  const sw = contenedor();
  const mostrar = espia();
  const recargar = espia();
  const limpiar = vigilarVersionNueva(reg, sw, { mostrar, recargar });
  mostrar.llamadas[0][0]();
  limpiar();
  sw.cambiarControlador();
  assert.equal(recargar.llamadas.length, 0, "tras limpiar, controllerchange no recarga");
  const t = trabajador();
  reg.nuevo(t);
  reg.instalado(t);
  assert.equal(mostrar.llamadas.length, 1, "tras limpiar, updatefound no avisa");
});

test("u1b 5 · registrarServiceWorker devuelve el registro (y sigue sin lanzar)", async () => {
  const { registrarServiceWorker } = await pwa();
  const reg = registro();
  const r = await registrarServiceWorker({ serviceWorker: { register: async () => reg } });
  assert.equal(r, reg);
  assert.equal(await registrarServiceWorker({}), undefined);
  assert.equal(await registrarServiceWorker({ serviceWorker: { register: () => Promise.reject(new Error("http")) } }), undefined);
});

// =====================================================================================================================
// 6-7. Chip en Base.astro y su estilo
// =====================================================================================================================
test("u1b 6 · Base.astro: bloque del aviso con role=status fuera del riel, de la .topnav y de la cabecera", () => {
  const bloque = bloqueAviso();
  assert.ok(bloque, 'falta <div class="aviso-version" …> en Base.astro');
  assert.match(bloque, /^<div class="aviso-version"[^>]*role="status"/);
  assert.match(bloque, /data-version-nueva/);
  assert.match(bloque, /<div class="aviso-version-chip"[^>]*\shidden[\s>]/, "el chip empieza oculto");
  assert.match(bloque, /Hay una versión nueva/);
  assert.match(bloque, /<button type="button"[^>]*data-version-recargar[^>]*>Recargar<\/button>/);
  for (const [nombre, t] of [["riel", RIEL()], ["topnav", TOPNAV()], ["cabecera", CABECERA()]]) {
    assert.doesNotMatch(t, /data-version-nueva/, `el aviso no va dentro de ${nombre}`);
  }
});

test("u1b 6 · Base.astro conecta conectarAvisoVersion con el registro de registrarServiceWorker(navigator)", () => {
  const base = BASE();
  assert.match(base, /import\s*\{[^}]*\bconectarAvisoVersion\b[^}]*\}\s*from\s*"\.\.\/lib\/pwa"/);
  assert.match(base, /registrarServiceWorker\s*\(\s*navigator\s*\)\s*\.then\s*\(/);
  assert.match(base, /conectarAvisoVersion\s*\(\s*document\s*,/);
});

test("u1b 6 · conectarAvisoVersion muestra el chip, el botón manda el mensaje y la recarga ocurre una vez", async () => {
  const { conectarAvisoVersion } = await pwa();
  const bloque = bloqueAviso() || '<div class="aviso-version" role="status" data-version-nueva><div class="aviso-version-chip" hidden><span>Hay una versión nueva</span><button type="button" data-version-recargar>Recargar</button></div></div>';
  const dom = new JSDOM(`<!doctype html><html><body>${bloque}</body></html>`);
  const doc = dom.window.document;
  const chip = doc.querySelector(".aviso-version-chip");
  assert.equal(chip.hidden, true);
  const espera = trabajador("installed");
  const reg = registro({ waiting: espera });
  const sw = contenedor();
  const recargar = espia();
  assert.equal(typeof conectarAvisoVersion, "function");
  conectarAvisoVersion(doc, reg, sw, recargar);
  assert.equal(chip.hidden, false, "con un SW en espera el chip se ve");
  assert.match(doc.querySelector("[data-version-nueva]").textContent, /Hay una versión nueva/);
  const btn = doc.querySelector("[data-version-recargar]");
  btn.click();
  assert.deepEqual(espera.mensajes, [{ type: "SKIP_WAITING" }]);
  assert.equal(btn.getAttribute("aria-disabled"), "true");
  btn.click();
  assert.equal(espera.mensajes.length, 1, "un segundo clic no manda otro mensaje");
  sw.cambiarControlador();
  sw.cambiarControlador();
  assert.equal(recargar.llamadas.length, 1);
});

test("u1b 6 · conectarAvisoVersion sin controlador no muestra nada y nunca lanza", async () => {
  const { conectarAvisoVersion } = await pwa();
  const dom = new JSDOM(`<!doctype html><html><body><div class="aviso-version" role="status" data-version-nueva><div class="aviso-version-chip" hidden><button type="button" data-version-recargar>Recargar</button></div></div></body></html>`);
  const doc = dom.window.document;
  assert.equal(typeof conectarAvisoVersion, "function");
  conectarAvisoVersion(doc, registro({ waiting: trabajador("installed") }), contenedor({ controlador: false }), espia());
  assert.equal(doc.querySelector(".aviso-version-chip").hidden, true);
  assert.doesNotThrow(() => conectarAvisoVersion(null, undefined, undefined, undefined));
  assert.doesNotThrow(() => conectarAvisoVersion(new JSDOM("").window.document, registro(), contenedor(), espia()));
});

test("u1b 7 · riel.css: chip del aviso con radio 12, 44 px, tokens del riel, sin animación y sobre la barra móvil", () => {
  const css = leer("src/styles/riel.css");
  const chip = reglasCon(css, /\.aviso-version-chip\b/).map((r) => r.cuerpo).join(";");
  assert.ok(chip, "faltan reglas de .aviso-version-chip en riel.css");
  assert.match(chip, /position:\s*fixed/);
  assert.match(chip, /border-radius:\s*12px/);
  assert.match(chip, /(min-)?height:\s*44px/);
  assert.match(css, /#0b1a4a/i, "superficie del chip en oscuro");
  const claro = reglasCon(css, /\[data-theme="light"\][^,]*\.aviso-version-chip/).map((r) => r.cuerpo).join(";");
  assert.match(claro, /#fff\b|#ffffff/i, "superficie #fff en claro");
  assert.match(claro, /border/, "borde de línea en claro");
  const btn = reglasCon(css, /\.aviso-version-btn\b/).map((r) => r.cuerpo).join(";");
  assert.match(btn, /var\(--riel-foco\)/, "el botón usa el color de foco del riel");
  assert.match(btn, /(min-)?height:\s*44px/);
  const todo = reglasCon(css, /\.aviso-version/).map((r) => r.cuerpo).join(";");
  assert.doesNotMatch(todo, /animation/, "sin animación de entrada");
  const tr = todo.match(/transition:\s*([^;]+)/g) ?? [];
  for (const t of tr) {
    assert.match(t, /^transition:\s*opacity\b/, "solo se transiciona la opacidad");
    const ms = Number((t.match(/(\d+)ms/) ?? [])[1] ?? Number((t.match(/([\d.]+)s\b/) ?? [])[1] ?? 0) * 1000);
    assert.ok(ms <= 200, `la transición dura ${ms} ms (máx. 200)`);
  }
  if (tr.length) {
    const reducido = bloqueMedia(css, "(prefers-reduced-motion: reduce)");
    assert.match(reducido, /\.aviso-version[^{]*\{[^}]*transition:\s*none/, "con menos movimiento no hay transición");
  }
  const movil = bloqueMedia(css, "(max-width: 760px)");
  assert.match(movil, /\.aviso-version-chip[^{]*\{[^}]*bottom:\s*calc\([^;]*env\(safe-area-inset-bottom\)/, "a ≤760 px queda por encima de la barra inferior");
});

// =====================================================================================================================
// 8. Opciones de prueba (retiradas)
// =====================================================================================================================
test("u1b 8 · las opciones de prueba se retiraron: ni panel, ni estilos, ni efecto de una preferencia guardada antes", async () => {
  assert.doesNotMatch(BASE(), /Opciones de prueba|aj-prueba|data-ui-/);
  assert.equal(existe("src/styles/ui-prueba.css"), false);
  assert.equal("conectarOpcionesPrueba" in (await riel()), false);
  const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://docs.ejemplo/", runScripts: "outside-only" });
  dom.window.localStorage.setItem("vt:ui-barra", "isla");
  dom.window.localStorage.setItem("vt:ui-vista", "lamina");
  dom.window.eval(leer("src/scripts/tema-inline.js"));
  const html = dom.window.document.documentElement;
  assert.equal(html.hasAttribute("data-ui-barra") || html.hasAttribute("data-ui-vista"), false);
  // Lo demás de Ajustes sigue ahí.
  for (const gancho of ['id="tema"', "data-admin-enlace", "data-salir>", 'id="user"']) assert.ok(TOPNAV().includes(gancho), `se perdió ${gancho}`);
});

// =====================================================================================================================
// 12. Inventario de funciones
// =====================================================================================================================
test("u1b 12 · funciones.json registra el aviso de versión, con patrones presentes", () => {
  const inv = JSON.parse(leer("tools/no-perdida/funciones.json"));
  const esperadas = {
    "aviso-version-nueva": [["src/lib/pwa.ts", "export function vigilarVersionNueva("], ["src/layouts/Base.astro", "data-version-nueva"]],
  };
  for (const [id, patrones] of Object.entries(esperadas)) {
    const item = inv.find((x) => x.id === id);
    assert.ok(item, `falta la entrada ${id} en funciones.json`);
    for (const [archivo, patron] of patrones) {
      assert.ok(item.codigo.some((c) => c.archivo === archivo && c.patron === patron), `${id}: falta el patrón ${patron} en ${archivo}`);
      assert.ok(leerSi(archivo).includes(patron), `${id}: «${patron}» no aparece en ${archivo}`);
    }
  }
});
