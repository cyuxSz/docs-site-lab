// Lote U1b · Aviso de versión nueva de la PWA y opciones de prueba en Ajustes.
// 1-2. sw.js salta la espera solo con {type:"SKIP_WAITING"} exacto; su comentario ya no dice «siguiente navegación».
// 3-5. src/lib/pwa.ts vigilarVersionNueva: avisa con un SW en espera (no en la primera instalación), manda SKIP_WAITING al
//      aceptar y recarga una sola vez en controllerchange. Nunca lanza.
// 6-7. Chip «Hay una versión nueva» / «Recargar» (role=status) en Base.astro, estilo con los tokens del riel.
// 8-11. «Opciones de prueba» en Ajustes: Barra (riel/isla/avatar) y Vista (actual/tablero/lámina) en html[data-ui-*],
//      guardadas en vt:ui-barra / vt:ui-vista y aplicadas antes de pintar. Nunca data-barra (choca con barras.ts).
// 12. Las dos funciones nuevas entran en tools/no-perdida/funciones.json.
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
    fetch: async () => new Response(""),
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

test("u1b 1 · sw.js: install no llama a skipWaiting (la versión nueva espera al usuario)", () => {
  const sw = cargarSw();
  sw.manejadores.install({ waitUntil: (p) => Promise.resolve(p).catch(() => {}) });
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
// 8-11. Opciones de prueba
// =====================================================================================================================
const BARRA_ESPERADA = [["", "Riel"], ["isla", "Isla"], ["avatar", "Avatar"]];
const VISTA_ESPERADA = [["", "Actual"], ["tablero", "Tablero"], ["lamina", "Lámina"]];

test("u1b 8 · .topnav: <details> «Opciones de prueba» cerrado al final, con Barra y Vista", () => {
  const nav = TOPNAV();
  const i = nav.indexOf('<details class="aj-prueba"');
  assert.ok(i >= 0, 'falta <details class="aj-prueba"> en la .topnav');
  assert.ok(i > nav.indexOf("data-salir>"), "va después de «Cerrar sesión»");
  const det = nav.slice(i, nav.indexOf("</details>", i) + 10);
  assert.doesNotMatch(det.match(/<details[^>]*>/)[0], /\sopen\b/, "cerrado por defecto");
  assert.match(det, /<summary[^>]*>Opciones de prueba<\/summary>/);
  assert.match(nav.slice(nav.indexOf("</details>") + 10).trim(), /^<\/nav>$/, "es el último hijo del panel");
  assert.match(det, /<label for="ui-barra-select">Barra<\/label>/);
  assert.match(det, /<label for="ui-vista-select">Vista<\/label>/);
  const opciones = (id) => {
    const sel = det.match(new RegExp(`<select id="${id}"[^>]*>([\\s\\S]*?)</select>`));
    assert.ok(sel, `falta <select id="${id}">`);
    return [...sel[1].matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)].map((m) => [m[1], m[2]]);
  };
  assert.deepEqual(opciones("ui-barra-select"), BARRA_ESPERADA);
  assert.deepEqual(opciones("ui-vista-select"), VISTA_ESPERADA);
  assert.match(det, /<select id="ui-barra-select"[^>]*data-ui-barra-select/);
  assert.match(det, /<select id="ui-vista-select"[^>]*data-ui-vista-select/);
  assert.doesNotMatch(nav, /\{[^}]*\}/, "la .topnav sigue sin expresiones de Astro");
  // Lo de u1a sigue ahí.
  for (const gancho of ['id="tema"', "data-fx-select", "data-admin-enlace", "data-salir>", 'id="user"']) assert.ok(nav.includes(gancho), `se perdió ${gancho}`);
});

test("u1b 9 · riel.ts: claves y opciones de prueba", async () => {
  const m = await riel();
  assert.equal(m.CLAVE_UI_BARRA, "vt:ui-barra");
  assert.equal(m.CLAVE_UI_VISTA, "vt:ui-vista");
  assert.deepEqual(m.OPCIONES_BARRA, BARRA_ESPERADA);
  assert.deepEqual(m.OPCIONES_VISTA, VISTA_ESPERADA);
  assert.equal(typeof m.conectarOpcionesPrueba, "function");
});

function domPrueba() {
  const nav = TOPNAV();
  const i = nav.indexOf('<details class="aj-prueba"');
  const det = i >= 0 ? nav.slice(i, nav.indexOf("</details>", i) + 10) : "";
  return new JSDOM(`<!doctype html><html><body>${det}</body></html>`, { url: "https://docs.ejemplo/" });
}

test("u1b 9 · conectarOpcionesPrueba aplica html[data-ui-barra|vista], guarda y quita; nunca data-barra", async () => {
  const { conectarOpcionesPrueba } = await riel();
  const dom = domPrueba();
  const doc = dom.window.document;
  const html = doc.documentElement;
  const alm = dom.window.localStorage;
  conectarOpcionesPrueba(doc, () => alm);
  const barra = doc.querySelector("select[data-ui-barra-select]");
  const vista = doc.querySelector("select[data-ui-vista-select]");
  assert.ok(barra && vista, "los selects vienen del marcado de Base.astro");
  assert.equal(barra.value, "", "Riel por defecto");
  assert.equal(vista.value, "", "vista actual por defecto");
  const cambiar = (sel, v) => {
    sel.value = v;
    sel.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  };
  cambiar(barra, "isla");
  assert.equal(html.getAttribute("data-ui-barra"), "isla");
  assert.equal(alm.getItem("vt:ui-barra"), "isla");
  cambiar(barra, "avatar");
  assert.equal(html.getAttribute("data-ui-barra"), "avatar");
  cambiar(vista, "lamina");
  assert.equal(html.getAttribute("data-ui-vista"), "lamina");
  assert.equal(alm.getItem("vt:ui-vista"), "lamina");
  cambiar(vista, "tablero");
  assert.equal(html.getAttribute("data-ui-vista"), "tablero");
  cambiar(barra, "");
  cambiar(vista, "");
  assert.equal(html.hasAttribute("data-ui-barra"), false);
  assert.equal(html.hasAttribute("data-ui-vista"), false);
  assert.equal(alm.getItem("vt:ui-barra"), null);
  assert.equal(alm.getItem("vt:ui-vista"), null);
  // Valor fuera de lista (opción inyectada): no se aplica.
  const o = doc.createElement("option");
  o.value = "<script>";
  barra.append(o);
  cambiar(barra, "<script>");
  assert.equal(html.hasAttribute("data-ui-barra"), false);
  assert.equal(html.hasAttribute("data-barra"), false, "nunca data-barra (choca con barras.ts)");
  assert.equal(doc.querySelector("[data-barra]"), null);
});

test("u1b 9 · conectarOpcionesPrueba refleja lo ya aplicado y no lanza sin localStorage", async () => {
  const { conectarOpcionesPrueba } = await riel();
  const dom = domPrueba();
  const doc = dom.window.document;
  doc.documentElement.dataset.uiBarra = "avatar";
  doc.documentElement.dataset.uiVista = "tablero";
  assert.doesNotThrow(() =>
    conectarOpcionesPrueba(doc, () => {
      throw new Error("SecurityError");
    }),
  );
  const barra = doc.querySelector("select[data-ui-barra-select]");
  assert.equal(barra?.value, "avatar");
  assert.equal(doc.querySelector("select[data-ui-vista-select]")?.value, "tablero");
  barra.value = "isla";
  barra.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  assert.equal(doc.documentElement.dataset.uiBarra, "isla", "sin almacén igual se aplica");
  assert.doesNotThrow(() => conectarOpcionesPrueba(null));
});

test("u1b 9 · src/scripts/ajustes.ts llama a conectarOpcionesPrueba", () => {
  const src = leer("src/scripts/ajustes.ts");
  assert.match(src, /import\s*\{[^}]*\bconectarOpcionesPrueba\b[^}]*\}\s*from\s*"\.\.\/lib\/riel\.ts"/);
  assert.match(src, /conectarOpcionesPrueba\s*\(\s*document\s*,/);
});

function correrTemaInline(guardado) {
  const dom = new JSDOM(`<!doctype html><html><head><meta name="theme-color" content="#020830"></head><body></body></html>`, {
    url: "https://docs.ejemplo/",
    runScripts: "outside-only",
  });
  for (const [k, v] of Object.entries(guardado)) dom.window.localStorage.setItem(k, v);
  dom.window.eval(leer("src/scripts/tema-inline.js"));
  return dom.window.document.documentElement;
}

test("u1b 10 · tema-inline.js aplica vt:ui-barra y vt:ui-vista antes de pintar, con lista blanca", () => {
  assert.equal(correrTemaInline({ "vt:ui-barra": "isla" }).getAttribute("data-ui-barra"), "isla");
  assert.equal(correrTemaInline({ "vt:ui-barra": "avatar" }).getAttribute("data-ui-barra"), "avatar");
  assert.equal(correrTemaInline({ "vt:ui-vista": "tablero" }).getAttribute("data-ui-vista"), "tablero");
  assert.equal(correrTemaInline({ "vt:ui-vista": "lamina", "vt:fx": "crt" }).getAttribute("data-ui-vista"), "lamina");
  for (const basura of ["riel", "<script>", "ISLA", "barra"]) {
    const h = correrTemaInline({ "vt:ui-barra": basura, "vt:ui-vista": basura });
    assert.equal(h.hasAttribute("data-ui-barra"), false, `vt:ui-barra=${basura}`);
    assert.equal(h.hasAttribute("data-ui-vista"), false, `vt:ui-vista=${basura}`);
  }
  const h = correrTemaInline({ "vt:ui-barra": "isla" });
  assert.equal(h.hasAttribute("data-barra"), false, "nunca data-barra");
  const vacio = correrTemaInline({});
  assert.equal(vacio.hasAttribute("data-ui-barra") || vacio.hasAttribute("data-ui-vista"), false, "apagadas por defecto");
});

test("u1b 11 · ui-prueba.css: importado, todo depende de data-ui-*, nunca data-barra; isla, avatar, tablero y lámina", () => {
  assert.ok(existe("src/styles/ui-prueba.css"), "falta src/styles/ui-prueba.css");
  assert.match(BASE(), /import\s+"\.\.\/styles\/ui-prueba\.css"/);
  const css = leerSi("src/styles/ui-prueba.css");
  assert.doesNotMatch(css, /\[data-barra/, "no usar [data-barra]: choca con barras.ts");
  for (const r of reglas(css)) {
    for (const s of selectores(r)) {
      if (/^(from|to|\d+%)$/.test(s)) continue;
      assert.match(s, /\[data-ui-(barra|vista)=/, `«${s}» se aplicaría sin la opción de prueba`);
    }
  }
  const isla = reglasCon(css, /\[data-ui-barra="isla"\][^,]*\.riel$/).map((r) => r.cuerpo).join(";");
  assert.match(isla, /position:\s*fixed/, "isla: el riel es una píldora fija");
  const radio = Number((isla.match(/border-radius:\s*(\d+)px/) ?? [])[1] ?? 0);
  assert.ok(radio >= 20, "isla: radio de píldora (≥ 20 px)");
  assert.match(css, /\[data-ui-barra="isla"\][^{]*\{[^}]*--ancho-riel:\s*0(px)?/, "isla: el cuerpo deja de reservar la columna del riel");
  // U2b: el selector del riel es el propio logo, así que el avatar se aplica a .riel-logo.
  const avatar = reglasCon(css, /\[data-ui-barra="avatar"\][^,]*\.riel-logo$/).map((r) => r.cuerpo).join(";");
  assert.match(avatar, /width:\s*60px/);
  assert.match(avatar, /height:\s*60px/);
  assert.match(avatar, /border-radius:\s*50%/);
  assert.match(css, /\[data-ui-vista="tablero"\][^{]*\.tb-proy[^{]*\{[^}]*\}/, "tablero: la rejilla de proyectos");
  // Las dos vistas actúan sobre clases que la portada pinta de verdad.
  const portada = leer("src/pages/index.astro");
  for (const vista of ["tablero", "lamina"]) {
    const clases = new Set(reglas(css).flatMap(selectores).filter((s) => s.includes(`[data-ui-vista="${vista}"]`)).flatMap((s) => [...s.matchAll(/\.([\w-]+)/g)].map((m) => m[1])));
    assert.ok(clases.size > 0, vista);
    for (const c of clases) assert.match(portada, new RegExp(`["\\s]${c}["\\s]`), `${vista}: .${c} no está en la portada`);
  }
  assert.match(css, /\[data-ui-vista="tablero"\][^{]*\{[^}]*span 2/, "tablero: la primera tarjeta ocupa 2×2");
  assert.match(css, /\[data-ui-vista="lamina"\][^{]*\{[^}]*24px 24px/, "lámina: cuadrícula de 24 px");
});

// =====================================================================================================================
// 12. Inventario de funciones
// =====================================================================================================================
test("u1b 12 · funciones.json registra el aviso de versión y las opciones de prueba, con patrones presentes", () => {
  const inv = JSON.parse(leer("tools/no-perdida/funciones.json"));
  const esperadas = {
    "aviso-version-nueva": [["src/lib/pwa.ts", "export function vigilarVersionNueva("], ["src/layouts/Base.astro", "data-version-nueva"]],
    "opciones-prueba": [["src/lib/riel.ts", "export function conectarOpcionesPrueba("], ["src/layouts/Base.astro", "data-ui-barra-select"]],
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
