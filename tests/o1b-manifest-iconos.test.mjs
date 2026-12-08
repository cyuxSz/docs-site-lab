// Lote O1b (PWA instalable): manifest, iconos, theme-color y el chip «Sin conexión» de la cabecera.
// - public/manifest.webmanifest: contrato de campos; colores iguales a los tokens de src/styles/global.css; nada privado.
// - Iconos PNG de 192, 512 y maskable de 512 generados por tools/iconos-pwa.mjs (sharp que ya trae Astro, sin
//   dependencias nuevas). El tamaño se lee de la cabecera PNG y los píxeles se decodifican aquí con zlib de Node.
// - Base.astro: <link rel="manifest">, un único <meta name="theme-color"> que sigue al tema elegido, y el chip.
// - src/lib/pwa.ts: conectarConexion (chip) y sincronizarThemeColor, probados con documento y ventana falsos.
// - public/sw.js: las rutas públicas de la PWA no se interceptan ni se guardan (estrategia "red").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const raiz = fileURLToPath(new URL("../", import.meta.url));
const ruta = (rel) => join(raiz, rel);
const leer = (rel) => readFileSync(ruta(rel), "utf8");
const existe = (rel) => existsSync(ruta(rel));
const cargarPwa = () => import("../src/lib/pwa.ts");

const ICONOS = [
  { archivo: "icono-192.png", lado: 192, purpose: "any" },
  { archivo: "icono-512.png", lado: 512, purpose: "any" },
  { archivo: "icono-maskable-512.png", lado: 512, purpose: "maskable" },
];
const RUTAS_PUBLICAS = ["/manifest.webmanifest", ...ICONOS.map((i) => `/${i.archivo}`)];

// ---------- tokens de color ----------

function bloque(css, selector) {
  const i = css.indexOf(selector);
  assert.ok(i >= 0, `falta ${selector} en global.css`);
  const ini = css.indexOf("{", i);
  return css.slice(ini + 1, css.indexOf("}", ini));
}
function tokenBg(selector) {
  const m = /--bg:\s*(#[0-9a-fA-F]{6})\s*;/.exec(bloque(leer("src/styles/global.css"), selector));
  assert.ok(m, `falta --bg en ${selector}`);
  return m[1].toLowerCase();
}
const BG_OSCURO = () => tokenBg(":root {");
const BG_CLARO = () => tokenBg(':root[data-theme="light"] {');
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

// ---------- PNG ----------

// Decodificador mínimo: PNG de 8 bits, RGB o RGBA, sin entrelazado (lo que sharp produce con .png() por defecto).
function leerPng(buf) {
  assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], "no es un PNG");
  let p = 8;
  let ihdr = null;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const tipo = buf.toString("latin1", p + 4, p + 8);
    const datos = buf.subarray(p + 8, p + 8 + len);
    if (tipo === "IHDR") ihdr = { ancho: datos.readUInt32BE(0), alto: datos.readUInt32BE(4), bits: datos[8], color: datos[9], entrelazado: datos[12] };
    if (tipo === "IDAT") idat.push(datos);
    if (tipo === "IEND") break;
    p += 12 + len;
  }
  assert.ok(ihdr, "PNG sin IHDR");
  return { ...ihdr, idat: Buffer.concat(idat) };
}

function pixeles(buf) {
  const png = leerPng(buf);
  assert.equal(png.bits, 8, "el icono debe ser de 8 bits");
  assert.ok(png.color === 6 || png.color === 2, "el icono debe ser RGB o RGBA (sin paleta)");
  assert.equal(png.entrelazado, 0, "el icono no debe ir entrelazado");
  const bpp = png.color === 6 ? 4 : 3;
  const fila = png.ancho * bpp;
  const crudo = inflateSync(png.idat);
  const out = Buffer.alloc(fila * png.alto);
  for (let y = 0; y < png.alto; y++) {
    const filtro = crudo[y * (fila + 1)];
    const src = crudo.subarray(y * (fila + 1) + 1, (y + 1) * (fila + 1));
    for (let x = 0; x < fila; x++) {
      const a = x >= bpp ? out[y * fila + x - bpp] : 0;
      const b = y > 0 ? out[(y - 1) * fila + x] : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * fila + x - bpp] : 0;
      let v = src[x];
      if (filtro === 1) v += a;
      else if (filtro === 2) v += b;
      else if (filtro === 3) v += (a + b) >> 1;
      else if (filtro === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * fila + x] = v & 255;
    }
  }
  return {
    ancho: png.ancho,
    alto: png.alto,
    en(x, y) {
      const i = y * fila + x * bpp;
      return [out[i], out[i + 1], out[i + 2], bpp === 4 ? out[i + 3] : 255];
    },
  };
}
const parecido = (px, col, tol = 3) => px[3] === 255 && col.every((c, i) => Math.abs(px[i] - c) <= tol);

// ---------- manifest ----------

function manifest() {
  assert.ok(existe("public/manifest.webmanifest"), "falta public/manifest.webmanifest");
  return JSON.parse(leer("public/manifest.webmanifest"));
}

test("o1b · manifest: nombre, short_name corto, lang es, standalone, start_url y scope /", () => {
  const m = manifest();
  assert.equal(m.name, "VantTec Docs");
  assert.equal(typeof m.short_name, "string");
  assert.ok(m.short_name.length > 0 && m.short_name.length <= 12, `short_name corto (≤12): ${m.short_name}`);
  assert.equal(m.lang, "es");
  assert.equal(m.display, "standalone");
  assert.equal(m.start_url, "/");
  assert.equal(m.scope, "/");
  if ("id" in m) assert.equal(m.id, "/");
  if ("dir" in m) assert.equal(m.dir, "ltr");
});

test("o1b · manifest: theme_color y background_color son el --bg del tema oscuro (el de por defecto)", () => {
  const m = manifest();
  assert.equal(String(m.theme_color).toLowerCase(), BG_OSCURO());
  assert.equal(String(m.background_color).toLowerCase(), BG_OSCURO());
});

test("o1b · manifest: iconos 192 y 512 «any» y un 512 «maskable», PNG versionados con su tamaño real", () => {
  const m = manifest();
  assert.ok(Array.isArray(m.icons));
  assert.equal(m.icons.length, 3, "exactamente tres iconos");
  for (const { archivo, lado, purpose } of ICONOS) {
    const ic = m.icons.find((i) => i.src === `/${archivo}`);
    assert.ok(ic, `falta /${archivo} en icons`);
    assert.equal(ic.sizes, `${lado}x${lado}`, archivo);
    assert.equal(ic.type, "image/png", archivo);
    assert.equal(ic.purpose ?? "any", purpose, archivo);
    assert.ok(existe(`public/${archivo}`), `falta public/${archivo}`);
    const png = leerPng(readFileSync(ruta(`public/${archivo}`)));
    assert.equal(png.ancho, lado, `${archivo}: ancho real`);
    assert.equal(png.alto, lado, `${archivo}: alto real`);
  }
});

test("o1b · manifest: no contiene nada privado (proyectos, rutas internas, logins, orígenes)", () => {
  assert.ok(existe("public/manifest.webmanifest"), "falta public/manifest.webmanifest");
  const texto = leer("public/manifest.webmanifest");
  const proyectos = JSON.parse(leer("projects.json"));
  const ids = (Array.isArray(proyectos) ? proyectos : Object.values(proyectos)).map((p) => p.id).filter(Boolean);
  assert.ok(ids.length > 0);
  for (const id of ids) assert.ok(!new RegExp(`\\b${id}\\b`, "i").test(texto), `nombra el proyecto ${id}`);
  for (const prohibido of [/\/admin/i, /\/api\b/i, /\/auth\b/i, /@/, /https?:/i, /github/i, /shortcuts/i, /related_applications/i]) {
    assert.ok(!prohibido.test(texto), `el manifest contiene ${prohibido}`);
  }
  // Solo rutas públicas: start_url, scope e iconos.
  const rutas = [...texto.matchAll(/"(\/[^"]*)"/g)].map((m) => m[1]);
  for (const r of rutas) assert.ok(r === "/" || RUTAS_PUBLICAS.includes(r), `ruta no pública en el manifest: ${r}`);
});

// ---------- iconos ----------

test("o1b · iconos: fondo opaco del --bg oscuro en las esquinas y el logo dibujado en el centro", () => {
  const fondo = rgb(BG_OSCURO());
  for (const { archivo, lado } of ICONOS) {
    assert.ok(existe(`public/${archivo}`), `falta public/${archivo}`);
    const img = pixeles(readFileSync(ruta(`public/${archivo}`)));
    for (const [x, y] of [[0, 0], [lado - 1, 0], [0, lado - 1], [lado - 1, lado - 1]]) {
      assert.ok(parecido(img.en(x, y), fondo), `${archivo}: esquina (${x},${y}) = ${img.en(x, y)}`);
    }
    let logo = 0;
    const c = lado / 2, r = lado * 0.2;
    for (let y = Math.floor(c - r); y < c + r; y++) for (let x = Math.floor(c - r); x < c + r; x++) if (!parecido(img.en(x, y), fondo, 12)) logo++;
    assert.ok(logo > (2 * r) ** 2 * 0.05, `${archivo}: no se ve el logo en el centro (${logo} píxeles)`);
  }
});

test("o1b · icono maskable: todo lo que queda fuera de la zona segura (círculo de radio 40 %) es fondo", () => {
  const archivo = "public/icono-maskable-512.png";
  assert.ok(existe(archivo), `falta ${archivo}`);
  const img = pixeles(readFileSync(ruta(archivo)));
  const fondo = rgb(BG_OSCURO());
  const c = (img.ancho - 1) / 2, radio = img.ancho * 0.4;
  let fuera = 0;
  for (let y = 0; y < img.alto; y++) {
    for (let x = 0; x < img.ancho; x++) {
      if (Math.hypot(x - c, y - c) <= radio + 1) continue;
      if (!parecido(img.en(x, y), fondo)) fuera++;
    }
  }
  assert.equal(fuera, 0, `${fuera} píxeles del logo fuera de la zona segura`);
});

test("o1b · tools/iconos-pwa.mjs genera los tres PNG desde public/logo-mark.png con sharp, en el directorio que se le pase", () => {
  assert.ok(existe("tools/iconos-pwa.mjs"), "falta tools/iconos-pwa.mjs");
  const fuente = leer("tools/iconos-pwa.mjs");
  assert.match(fuente, /from\s+["']sharp["']|import\(\s*["']sharp["']\s*\)/, "usa sharp");
  assert.match(fuente, /logo-mark\.png/, "parte de public/logo-mark.png");
  const dir = mkdtempSync(join(tmpdir(), "o1b-iconos-"));
  try {
    execFileSync(process.execPath, [ruta("tools/iconos-pwa.mjs"), dir], { cwd: raiz, timeout: 60_000, stdio: "pipe" });
    for (const { archivo, lado } of ICONOS) {
      assert.ok(existsSync(join(dir, archivo)), `no generó ${archivo}`);
      const png = leerPng(readFileSync(join(dir, archivo)));
      assert.deepEqual([png.ancho, png.alto], [lado, lado], archivo);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("o1b · sin dependencias nuevas: sharp no se declara en package.json", () => {
  const pkg = JSON.parse(leer("package.json"));
  for (const campo of ["dependencies", "devDependencies", "optionalDependencies"]) {
    assert.ok(!("sharp" in (pkg[campo] ?? {})), `sharp en ${campo}`);
  }
});

// ---------- layout ----------

const etiquetas = (html, nombre) => [...html.matchAll(new RegExp(`<${nombre}\\b[^>]*>`, "gi"))].map((m) => m[0]);

test("o1b · Base.astro: <link rel=manifest>, un único theme-color con el --bg oscuro y sin metas obsoletas", () => {
  const base = leer("src/layouts/Base.astro");
  const manifiestos = etiquetas(base, "link").filter((t) => /rel="manifest"/.test(t));
  assert.equal(manifiestos.length, 1, "un <link rel=manifest>");
  assert.match(manifiestos[0], /href="\/manifest\.webmanifest"/);
  const tc = etiquetas(base, "meta").filter((t) => /name="theme-color"/.test(t));
  assert.equal(tc.length, 1, "un solo <meta name=theme-color> (el tema lo elige el usuario, no prefers-color-scheme)");
  assert.match(tc[0], new RegExp(`content="${BG_OSCURO()}"`, "i"));
  assert.ok(!/media=/.test(tc[0]), "theme-color sin media: el portal no sigue prefers-color-scheme");
  assert.ok(etiquetas(base, "link").some((t) => /rel="apple-touch-icon"/.test(t)), "se conserva apple-touch-icon");
  assert.ok(!/apple-mobile-web-app-capable|msapplication-/i.test(base), "sin metas obsoletas");
  // theme-color va antes del script del tema en <head>.
  assert.ok(base.indexOf('name="theme-color"') < base.indexOf("set:html={temaScript}"));
});

test("o1b · Base.astro: el chip «Sin conexión» es un <span role=status data-sin-conexion> vacío y siempre presente en la cabecera", () => {
  const base = leer("src/layouts/Base.astro");
  const cab = base.slice(base.indexOf('<header class="topbar">'), base.indexOf("</header>"));
  const chips = etiquetas(cab, "span").filter((t) => /data-sin-conexion\b/.test(t));
  assert.equal(chips.length, 1, "un chip dentro de <header class=topbar>");
  const chip = chips[0];
  assert.match(chip, /role="status"/);
  assert.match(chip, /class="[^"]*\bbadge\b[^"]*\bbadge-sin-conexion\b[^"]*"/);
  assert.ok(!/\shidden\b|aria-hidden/.test(chip), "sin hidden: la región viva debe existir desde la carga");
  assert.ok(new RegExp(chip.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*</span>").test(cab), "el chip empieza vacío");
  // Convive con el aviso de Salir de O1a: los dos siguen y son elementos distintos.
  assert.equal(etiquetas(cab, "span").filter((t) => /data-salir-aviso/.test(t)).length, 1);
});

test("o1b · Base.astro conecta conectarConexion y sincronizarThemeColor (al cargar y con tema-cambio)", () => {
  const base = leer("src/layouts/Base.astro");
  assert.match(base, /import\s*\{[^}]*\bconectarConexion\b[^}]*\}\s*from\s*["']\.\.\/lib\/pwa["']/);
  assert.match(base, /import\s*\{[^}]*\bsincronizarThemeColor\b[^}]*\}\s*from\s*["']\.\.\/lib\/pwa["']/);
  assert.match(base, /conectarConexion\(\s*document\s*,\s*window\s*\)/);
  assert.match(base, /sincronizarThemeColor\(\s*document\s*\)/);
  assert.match(base, /addEventListener\(\s*["']tema-cambio["'][^)]*sincronizarThemeColor/);
});

// ---------- CSS del chip ----------

function reglas(css) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) out.push({ selector: m[1].trim(), cuerpo: m[2] });
  return out;
}

test("o1b · CSS del chip: --warn con .badge, sin display:none ni animación, y fuera del flujo en móvil", () => {
  const css = leer("src/styles/global.css");
  const propias = reglas(css).filter((r) => /sin-conexion/.test(r.selector));
  assert.ok(propias.length > 0, "faltan reglas .badge-sin-conexion");
  assert.ok(propias.some((r) => /color:\s*var\(--warn\)/.test(r.cuerpo)), "usa var(--warn)");
  for (const r of propias) {
    assert.ok(!/display:\s*none|visibility:\s*hidden/.test(r.cuerpo), `${r.selector}: no se oculta del árbol de accesibilidad`);
    assert.ok(!/animation|transition/.test(r.cuerpo), `${r.selector}: sin animaciones`);
  }
  assert.ok(propias.some((r) => /position:\s*absolute/.test(r.cuerpo)), "en pantallas estrechas no ocupa sitio en la cabecera (position: absolute)");
});

// ---------- chip: comportamiento ----------

function elementoFalso(texto = "") {
  let t = texto;
  const el = {
    escrituras: 0,
    atributos: new Map(),
    get textContent() {
      return t;
    },
    set textContent(v) {
      el.escrituras++;
      t = String(v);
    },
    setAttribute(k, v) {
      el.atributos.set(k, String(v));
    },
    removeAttribute(k) {
      el.atributos.delete(k);
    },
    hasAttribute(k) {
      return el.atributos.has(k);
    },
    getAttribute(k) {
      return el.atributos.has(k) ? el.atributos.get(k) : null;
    },
    toggleAttribute(k, f) {
      const on = f ?? !el.atributos.has(k);
      if (on) el.atributos.set(k, "");
      else el.atributos.delete(k);
      return on;
    },
    set hidden(v) {
      if (v) el.atributos.set("hidden", "");
      else el.atributos.delete("hidden");
    },
    get hidden() {
      return el.atributos.has("hidden");
    },
  };
  return el;
}

function docFalso(elementos) {
  return { querySelector: (sel) => elementos[sel] ?? null, querySelectorAll: (sel) => (elementos[sel] ? [elementos[sel]] : []) };
}

function ventanaFalsa(onLine) {
  const oyentes = new Map();
  const win = {
    navigator: { onLine },
    oyentes,
    addEventListener(tipo, fn) {
      if (!oyentes.has(tipo)) oyentes.set(tipo, new Set());
      oyentes.get(tipo).add(fn);
    },
    removeEventListener(tipo, fn) {
      oyentes.get(tipo)?.delete(fn);
    },
    emitir(tipo) {
      for (const fn of oyentes.get(tipo) ?? []) fn({ type: tipo });
    },
  };
  return win;
}

test("o1b · conectarConexion: al cargar muestra «Sin conexión» solo si navigator.onLine es false", async () => {
  const { conectarConexion } = await cargarPwa();
  assert.equal(typeof conectarConexion, "function", "falta conectarConexion en pwa.ts");
  for (const [onLine, esperado] of [[false, "Sin conexión"], [true, ""], [undefined, ""]]) {
    const chip = elementoFalso();
    conectarConexion(docFalso({ "[data-sin-conexion]": chip }), ventanaFalsa(onLine));
    assert.equal(chip.textContent, esperado, `onLine=${onLine}`);
    assert.ok(!chip.hasAttribute("hidden") && !chip.hasAttribute("aria-hidden"), "no se oculta con hidden");
  }
});

test("o1b · conectarConexion: los eventos offline y online cambian el chip según navigator.onLine", async () => {
  const { conectarConexion } = await cargarPwa();
  const chip = elementoFalso();
  const win = ventanaFalsa(true);
  conectarConexion(docFalso({ "[data-sin-conexion]": chip }), win);
  assert.ok(win.oyentes.get("online")?.size === 1 && win.oyentes.get("offline")?.size === 1, "escucha online y offline en la ventana");
  win.navigator.onLine = false;
  win.emitir("offline");
  assert.equal(chip.textContent, "Sin conexión");
  win.navigator.onLine = true;
  win.emitir("online");
  assert.equal(chip.textContent, "");
  // La verdad es navigator.onLine, no el tipo de evento.
  win.navigator.onLine = true;
  win.emitir("offline");
  assert.equal(chip.textContent, "");
});

test("o1b · conectarConexion: no reescribe el texto si el estado no cambia (no repite el anuncio)", async () => {
  const { conectarConexion } = await cargarPwa();
  const chip = elementoFalso();
  const win = ventanaFalsa(true);
  conectarConexion(docFalso({ "[data-sin-conexion]": chip }), win);
  const base = chip.escrituras;
  win.navigator.onLine = false;
  win.emitir("offline");
  win.emitir("offline");
  assert.equal(chip.escrituras - base, 1);
  win.emitir("online");
  assert.equal(chip.escrituras - base, 1, "online con onLine=false no cambia nada");
});

test("o1b · conectarConexion: devuelve una función que quita los oyentes", async () => {
  const { conectarConexion } = await cargarPwa();
  const chip = elementoFalso();
  const win = ventanaFalsa(true);
  const desconectar = conectarConexion(docFalso({ "[data-sin-conexion]": chip }), win);
  assert.equal(typeof desconectar, "function");
  desconectar();
  assert.equal(win.oyentes.get("online")?.size ?? 0, 0);
  assert.equal(win.oyentes.get("offline")?.size ?? 0, 0);
  win.navigator.onLine = false;
  win.emitir("offline");
  assert.equal(chip.textContent, "");
});

test("o1b · conectarConexion: nunca lanza (sin chip, sin navigator, navigator que lanza, sin ventana)", async () => {
  const { conectarConexion } = await cargarPwa();
  assert.doesNotThrow(() => conectarConexion(docFalso({}), ventanaFalsa(false)));
  assert.equal(typeof conectarConexion(docFalso({}), ventanaFalsa(false)), "function");
  const chip = elementoFalso();
  const rara = ventanaFalsa(true);
  Object.defineProperty(rara, "navigator", { get() { throw new Error("SecurityError"); } });
  assert.doesNotThrow(() => conectarConexion(docFalso({ "[data-sin-conexion]": chip }), rara));
  assert.equal(chip.textContent, "", "si no se puede leer navigator, se da por en línea");
  assert.doesNotThrow(() => rara.emitir("offline"));
  assert.doesNotThrow(() => conectarConexion(docFalso({ "[data-sin-conexion]": elementoFalso() }), null));
  assert.doesNotThrow(() => conectarConexion(null, ventanaFalsa(false)));
});

test("o1b · conectarConexion no toca el aviso de Salir (data-salir-aviso): los mensajes no se duplican ni se pisan", async () => {
  const { conectarConexion } = await cargarPwa();
  const chip = elementoFalso();
  const aviso = elementoFalso("Necesitas conexión para cerrar la sesión. Lo guardado en este dispositivo ya se borró.");
  const win = ventanaFalsa(false);
  conectarConexion(docFalso({ "[data-sin-conexion]": chip, "[data-salir-aviso]": aviso }), win);
  win.navigator.onLine = true;
  win.emitir("online");
  win.navigator.onLine = false;
  win.emitir("offline");
  assert.equal(aviso.escrituras, 0);
  assert.equal(chip.textContent, "Sin conexión");
  assert.ok(!/cerrar/i.test(chip.textContent));
});

// ---------- theme-color ----------

function docTema(theme, meta) {
  return {
    documentElement: { dataset: theme ? { theme } : {} },
    querySelector: (sel) => (/theme-color/.test(sel) ? meta : null),
  };
}

test("o1b · COLOR_TEMA de pwa.ts coincide con el --bg de cada tema en global.css", async () => {
  const { COLOR_TEMA } = await cargarPwa();
  assert.ok(COLOR_TEMA, "falta COLOR_TEMA en pwa.ts");
  assert.equal(COLOR_TEMA.oscuro.toLowerCase(), BG_OSCURO());
  assert.equal(COLOR_TEMA.claro.toLowerCase(), BG_CLARO());
});

test("o1b · sincronizarThemeColor: el meta sigue al tema elegido (data-theme), y nunca lanza", async () => {
  const { sincronizarThemeColor } = await cargarPwa();
  assert.equal(typeof sincronizarThemeColor, "function", "falta sincronizarThemeColor en pwa.ts");
  const meta = elementoFalso();
  sincronizarThemeColor(docTema("light", meta));
  assert.equal(meta.getAttribute("content")?.toLowerCase(), BG_CLARO());
  sincronizarThemeColor(docTema(undefined, meta));
  assert.equal(meta.getAttribute("content")?.toLowerCase(), BG_OSCURO());
  sincronizarThemeColor(docTema("dark", meta));
  assert.equal(meta.getAttribute("content")?.toLowerCase(), BG_OSCURO());
  assert.doesNotThrow(() => sincronizarThemeColor(docTema("light", null)));
  assert.doesNotThrow(() => sincronizarThemeColor(null));
});

// ---------- service worker ----------

function cargarSW() {
  const ctx = {
    console, URL, Request, Response, Headers, setTimeout, clearTimeout,
    location: new URL("https://docs.ejemplo.dev/sw.js"),
    caches: { async open() { return {}; }, async keys() { return []; } },
    fetch: async () => new Response("ok"),
    addEventListener() {},
    clients: { async claim() {}, async matchAll() { return []; } },
    registration: { scope: "https://docs.ejemplo.dev/" },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(leer("public/sw.js"), ctx, { filename: "sw.js" });
  return (n) => vm.runInContext(n, ctx);
}
const ORIGEN = "https://docs.ejemplo.dev";
const pet = (p, mode = "cors") => ({ url: ORIGEN + p, method: "GET", mode, headers: new Headers() });

test("o1b · service worker: el manifest, los iconos y /sw.js no se interceptan ni se guardan (estrategia red)", () => {
  const leerSW = cargarSW();
  const estrategiaPara = leerSW("estrategiaPara");
  const sePuedeGuardar = leerSW("sePuedeGuardar");
  for (const p of [...RUTAS_PUBLICAS, "/sw.js"]) {
    assert.equal(estrategiaPara(pet(p), ORIGEN), "red", p);
    const ok = new Response("x", { status: 200 });
    Object.defineProperty(ok, "type", { value: "basic" });
    assert.equal(sePuedeGuardar(pet(p), ok, ORIGEN), false, p);
  }
  // Lo demás no cambia.
  assert.equal(estrategiaPara(pet("/favicon-32.png"), ORIGEN), "red-primero");
  assert.equal(estrategiaPara(pet("/apple-touch-icon.png"), ORIGEN), "red-primero");
  assert.equal(estrategiaPara(pet("/_astro/x.css"), ORIGEN), "estatico");
  assert.equal(estrategiaPara(pet("/uuv/", "navigate"), ORIGEN), "navegacion");
});
