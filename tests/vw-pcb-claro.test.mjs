// Lote vw-pcb-claro: tema claro PROPIO para el visor de PCB de KiCanvas y botón «Fondo oscuro» también en la placa.
// Hechos comprobados leyendo public/vendor/kicanvas/kicanvas.js (que NO se modifica):
//   - <kc-board-viewer>.update_theme() hace `this.viewer.theme = this.themeObject.board`; `viewer.theme` es una propiedad normal.
//   - viewer.paint() lee el tema en ese momento: `renderer.background_color = theme.background` (→ canvas.style.backgroundColor =
//     background.to_css() y clearColor(...background.to_array())), crea las capas con `new LayerSet(board, theme)` (color_for lee
//     theme.copper.f/b/inN, theme.<capa>, via_hole, via_through, pad_through_hole, non_plated_hole, worksheet y background para
//     el hueco de los pads) y la cuadrícula con theme.grid / theme.grid_axes.
//   - Los colores son instancias de la clase Color del bundle: `new Color(r, g, b, a = 1)` con componentes 0–1 y el estático
//     `Color.from_css("rgb(r, g, b)" | "rgba(r, g, b, a)")`. El visor llama a to_css(), to_array(), with_alpha()… sobre ellos:
//     la paleta propia tiene que construirse con ESE constructor (p. ej. `viewer.theme.background.constructor`).
//   - ENMIENDA (visto en Chromium con el bundle real): lo anterior sobre el fondo NO basta en la placa. El visor de placa usa
//     WebGL2Renderer: setup() hace UNA vez getContext("webgl2",{alpha:!1}) y gl.clearColor(...background_color.to_array()) (negro
//     en ese momento) y clear_canvas() solo hace gl.clear(...). El setter background_color que usa paint() solo cambia
//     canvas.style.backgroundColor, invisible con alpha:false. Hay que fijar a mano el color de limpieza del contexto:
//     viewer.renderer.gl.clearColor(...viewer.theme.background.to_array()) tras paint() y antes de draw(). (C9)
// Por tanto la paleta clara se aplica así, sin tocar el bundle: v.theme = "kicad"; v.update_theme();
// v.viewer.theme = <objeto nuevo con las mismas claves>; v.viewer.paint();
// v.viewer.renderer.gl.clearColor(...v.viewer.theme.background.to_array()); v.viewer.draw().
// Los dobles siguen a tests/b-kicanvas-claro.test.mjs; aquí el visor de placa además imita el tema: update_theme() asigna
// viewer.theme y paint() exige colores con to_css() (como el renderer real).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const A = "3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a90";
const B = "7a1c2d3e-4f50-4a61-9b72-8c9d0e1f2a3b";
const C = "0b1c2d3e-4f50-4a61-9b72-8c9d0e1f2a3c";
const D = "1c2d3e4f-5061-4b72-8c83-9d0e1f2a3b4d";
const md = () => import("../src/lib/hardware-md.ts");
const fondo = () => import("../src/lib/kicad-fondo.ts");
const paletaClara = async () => (await import("../src/lib/kicad-pcb-claro.ts")).PALETA_PCB_CLARA;
const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const bloque = (cuerpo) => "```kicad\n" + cuerpo + "\n```\n";
const SCH = "(kicad_sch\n  (version 20251024)\n  (generator \"eeschema\")\n)\n";
const PCB = "(kicad_pcb (version 20251024) (generator \"pcbnew\"))\n";
const CLARO = "kicad";
const OSCURO = "witchhazel";
const PAPEL = [245, 244, 239];
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, mensaje, ms = 1500) {
  const fin = Date.now() + ms;
  for (;;) {
    const v = cond();
    if (v) return v;
    if (Date.now() > fin) assert.fail(`no ocurrió a tiempo: ${mensaje}`);
    await pausa(10);
  }
}

// ---------- Paleta de placa de un tema del bundle real, como datos {clave: [r, g, b, a], copper: {capa: [r, g, b, a]}} ----------

function cssADatos(css) {
  const n = css.slice(css.indexOf("(") + 1, -1).split(",").map((x) => parseFloat(x));
  return [n[0], n[1], n[2], n.length > 3 ? n[3] : 1];
}
function paletaBundle(nombre) {
  const js = leer("public/vendor/kicanvas/kicanvas.js");
  const ini = js.indexOf(`name:"${nombre}"`);
  assert.ok(ini >= 0, `el bundle trae el tema ${nombre}`);
  const a = js.indexOf("board:{", ini) + "board:{".length;
  const cuerpo = js.slice(a, js.indexOf("},schematic:{", a));
  const cobre = /copper:\{([^}]*)\}/.exec(cuerpo);
  assert.ok(cobre, "la paleta de placa trae copper:{…}");
  const hojas = (texto) => Object.fromEntries([...texto.matchAll(/(\w+):\w+\.from_css\("([^"]+)"\)/g)].map((m) => [m[1], cssADatos(m[2])]));
  return { ...hojas(cuerpo.replace(cobre[0], "")), copper: hojas(cobre[1]) };
}
const KICAD = paletaBundle("kicad");
const WITCH = paletaBundle("witchhazel");
const esHoja = (v) => Array.isArray(v);
// Recorre [ruta, valor] de todas las hojas (colores) de una paleta de datos.
const hojasDe = (p) => Object.entries(p).flatMap(([k, v]) => (esHoja(v) ? [[k, v]] : Object.entries(v).map(([c, w]) => [`${k}.${c}`, w])));
const alfa = (c) => (c.length > 3 ? c[3] : 1);
const normal = (p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, esHoja(v) ? [v[0], v[1], v[2], alfa(v)] : normal(v)]));

// ---------- Doble de la clase Color del bundle (constructor 0–1, from_css, to_css, to_array) ----------

function claseColor() {
  return class Color {
    static roto = false;
    constructor(r, g, b, a = 1) {
      if (Color.roto) throw new Error("constructor de color roto");
      this.r = r;
      this.g = g;
      this.b = b;
      this.a = a;
    }
    static from_css(css) {
      if (typeof css !== "string" || !css.startsWith("rgb")) throw new Error(`Unable to parse CSS color string ${css}`);
      const [r, g, b, a] = cssADatos(css);
      return new Color(r / 255, g / 255, b / 255, a);
    }
    to_css() {
      return `rgba(${Math.round(this.r * 255)}, ${Math.round(this.g * 255)}, ${Math.round(this.b * 255)}, ${this.a})`;
    }
    to_array() {
      return [this.r, this.g, this.b, this.a];
    }
    copy() {
      return new Color(this.r, this.g, this.b, this.a);
    }
    with_alpha(a) {
      const c = this.copy();
      c.a = a;
      return c;
    }
  };
}
// Temas del doble: como en el bundle, objetos compartidos por todos los visores de la página.
// variante "plano": los colores son objetos literales (su constructor es Object): no hay constructor de color utilizable.
function crearTemas(variante) {
  const Color = claseColor();
  const color = ([r, g, b, a]) =>
    variante === "plano"
      ? { r: r / 255, g: g / 255, b: b / 255, a, to_css() { return `rgba(${r}, ${g}, ${b}, ${a})`; }, to_array() { return [this.r, this.g, this.b, this.a]; } }
      : new Color(r / 255, g / 255, b / 255, a);
  const placa = (datos) => Object.fromEntries(Object.entries(datos).map(([k, v]) => [k, esHoja(v) ? color(v) : placa(v)]));
  const esquema = (papel, hilo) => ({ background: color([...papel, 1]), wire: color([...hilo, 1]) });
  const temas = {
    kicad: { name: "kicad", board: placa(KICAD), schematic: esquema(PAPEL, [0, 150, 0]) },
    witchhazel: { name: "witchhazel", board: placa(WITCH), schematic: esquema([63, 61, 78], [174, 129, 255]) },
  };
  return { Color, temas };
}
const hojasTema = (t) => Object.values(t).flatMap((v) => (v && typeof v === "object" && !("r" in v) ? Object.values(v) : [v]));
// Convierte un tema pintado (colores del doble) a datos [r, g, b, a] 0–255 para compararlo con la paleta.
const colorADatos = (c) => [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255), Math.round(c.a * 1000) / 1000];
const temaADatos = (t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, "r" in v ? colorADatos(v) : temaADatos(v)]));

// Doble del visor interno. Variantes del visor de placa:
//   "real"      → como el bundle: update_theme() asigna viewer.theme y los colores son instancias de Color.
//   "sinTheme"  → update_theme() no deja viewer.theme (bundle distinto).
//   "plano"     → viewer.theme existe pero sus colores no tienen constructor utilizable.
//   "sinRenderer" / "sinGl" / "sinClearColor" / "glLanza" → como "real", pero sin contexto WebGL con clearColor utilizable (C9).
// El visor de placa expone además viewer.renderer.gl.clearColor (WebGL2Renderer del bundle). Sus llamadas van a
// registro.limpiezas (argumentos) y registro.orden (secuencia completa); registro.llamadas sigue sin incluirlas.
// registro.lienzo es el color con el que draw() limpió el lienzo por última vez: [0, 0, 0, 1] (negro, el de setup()) hasta que
// alguien llame a gl.clearColor.
const VARIANTES_SIN_GL = ["sinRenderer", "sinGl", "sinClearColor", "glLanza"];
function crearVisor(win, { pcb = false, variante = "real" } = {}) {
  const el = win.document.createElement(pcb ? "kc-board-viewer" : "kc-schematic-viewer");
  const registro = { el, pcb, llamadas: [], pintados: [], dibujados: [], limpiezas: [], orden: [], lienzo: null };
  let colorLimpieza = [0, 0, 0, 1];
  const anotar = (cual) => {
    registro.llamadas.push(cual);
    registro.orden.push(cual);
  };
  const rama = pcb ? "board" : "schematic";
  el.theme = null;
  el.loaded = false;
  el.viewer = {
    paint() {
      anotar("paint");
      // Como el renderer real: canvas.style.backgroundColor = theme.background.to_css(), y cada capa usa su color.
      if (this.theme) for (const c of hojasTema(this.theme)) if (typeof c?.to_css !== "function") throw new TypeError("color sin to_css");
      registro.pintados.push(this.theme);
    },
    draw() {
      anotar("draw");
      registro.dibujados.push(this.theme);
      registro.lienzo = [...colorLimpieza];
    },
  };
  if (pcb && variante !== "sinRenderer") {
    const gl = {
      clearColor(...args) {
        registro.orden.push("clearColor");
        if (variante === "glLanza") throw new Error("contexto WebGL perdido");
        registro.limpiezas.push(args);
        colorLimpieza = args;
      },
    };
    if (variante === "sinClearColor") delete gl.clearColor;
    el.viewer.renderer = variante === "sinGl" ? {} : { gl };
  }
  const sinTheme = pcb && variante === "sinTheme";
  if (!sinTheme) el.viewer.theme = win.temas.kicad[rama]; // make_viewer() lo crea con el tema por defecto
  el.update_theme = () => {
    anotar("update_theme");
    if (!sinTheme) el.viewer.theme = (win.temas[el.theme] ?? win.temas.kicad)[rama];
  };
  return registro;
}
const cargar = (win, registro) => {
  registro.el.loaded = true;
  registro.el.dispatchEvent(new win.Event("kicanvas:load", { composed: true, bubbles: false }));
};
function definirDoble(win, { retraso = 5, variante = "real" } = {}) {
  const visores = [];
  win.customElements.define(
    "kicanvas-embed",
    class extends win.HTMLElement {
      connectedCallback() {
        if (this.shadowRoot) return;
        const raiz = this.attachShadow({ mode: "open" });
        setTimeout(() => {
          const pcb = /^\s*\(kicad_pcb/.test(this.querySelector("kicanvas-source")?.textContent ?? "");
          const app = win.document.createElement(pcb ? "kc-board-app" : "kc-schematic-app");
          const registro = crearVisor(win, { pcb, variante });
          registro.embed = this;
          app.attachShadow({ mode: "open" }).appendChild(registro.el);
          raiz.appendChild(app);
          visores.push(registro);
          setTimeout(() => cargar(win, registro), retraso);
        }, retraso);
      }
    },
  );
  return visores;
}
function ventana({ doble = {} } = {}) {
  const win = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://docs.example/uuv/electronica/" }).window;
  const { Color, temas } = crearTemas(doble.variante ?? "real");
  win.Color = Color;
  win.temas = temas;
  win.visores = definirDoble(win, doble);
  return win;
}
// Visor de placa suelto, ya cargado, para las pruebas unitarias de aplicarFondoPcbKicad.
function placaSuelta(variante = "real") {
  const win = ventana({ doble: { variante } });
  const v = crearVisor(win, { pcb: true, variante });
  v.el.loaded = true;
  return { win, v };
}

function falsoKicad(texto = SCH) {
  const llamadas = { script: 0, urls: [] };
  return {
    llamadas,
    kicad: {
      cargarScript: async () => {
        llamadas.script++;
      },
      leer: async (url) => {
        llamadas.urls.push(url);
        return typeof texto === "function" ? texto(url) : texto;
      },
      webgl2: () => true,
    },
  };
}
const porUrl = (url) => (url.includes(C) || url.includes(D) ? PCB : SCH); // A y B → esquemático; C y D → PCB
const opciones = (extra = {}) => ({ proyecto: "uuv", slug: "placa", vistaPrevia: false, descargar() {}, ...extra });
async function montar(win, texto, f = falsoKicad(porUrl), extra = {}) {
  const { crearRenderizador, montarVisores } = await md();
  win.document.body.replaceChildren(crearRenderizador(win, { proyecto: "uuv" }).fragmento(texto));
  await montarVisores(win.document.body, texto, opciones({ kicad: f.kicad, ...extra }));
  return f;
}
const figuras = (win) => [...win.document.querySelectorAll("figure.hw-kicad")];
const botones = (win) => [...win.document.querySelectorAll("figure.hw-kicad button")];
const pulsados = (win) => botones(win).map((b) => b.getAttribute("aria-pressed"));
const embeds = (win) => [...win.document.querySelectorAll("figure.hw-kicad kicanvas-embed")];
const vivos = (win) => embeds(win).map((e) => win.visores.find((v) => v.embed === e)).filter(Boolean);
const ultimo = (lista) => lista[lista.length - 1];
// El lienzo de la placa muestra la paleta propia: lo último pintado y dibujado es un objeto que no es del bundle y vale lo que la paleta.
function muestraPropia(win, v, paleta) {
  const t = ultimo(v.pintados);
  if (!t || t === win.temas.kicad.board || t === win.temas.witchhazel.board) return false;
  if (ultimo(v.dibujados) !== t || v.el.viewer.theme !== t) return false;
  try {
    assert.deepEqual(temaADatos(t), normal(paleta));
    return true;
  } catch {
    return false;
  }
}
const muestraBundle = (win, v, nombre) => v.el.theme === nombre && ultimo(v.pintados) === win.temas[nombre].board && ultimo(v.dibujados) === win.temas[nombre].board;
const lanzar = () => {
  throw new Error("interno roto");
};

// ---------- C1. La paleta clara son datos, con las mismas claves que la paleta de placa del tema «kicad» ----------

test("C1: src/lib/kicad-pcb-claro.ts exporta PALETA_PCB_CLARA con exactamente las claves de la placa del tema «kicad» del bundle (también las de copper)", async () => {
  const p = await paletaClara();
  assert.ok(p && typeof p === "object");
  assert.deepEqual(Object.keys(p).sort(), Object.keys(KICAD).sort(), "claves de primer nivel");
  assert.ok(p.copper && typeof p.copper === "object" && !Array.isArray(p.copper));
  assert.deepEqual(Object.keys(p.copper).sort(), Object.keys(KICAD.copper).sort(), "capas de cobre: f, b, in1…in30");
  assert.equal(Object.keys(p.copper).length, 32);
});

test("C1: cada color es una tripleta RGB(A) de datos: enteros 0–255 y, si hay cuarto valor, alfa entre 0 y 1", async () => {
  const p = await paletaClara();
  for (const [ruta, c] of hojasDe(p)) {
    assert.ok(Array.isArray(c) && (c.length === 3 || c.length === 4), `${ruta}: [r, g, b] o [r, g, b, a]`);
    for (const n of c.slice(0, 3)) assert.ok(Number.isInteger(n) && n >= 0 && n <= 255, `${ruta}: componente ${n}`);
    if (c.length === 4) assert.ok(typeof c[3] === "number" && c[3] > 0 && c[3] <= 1, `${ruta}: alfa ${c[3]}`);
  }
});

test("C1: el módulo de la paleta son solo datos (sin DOM, sin HTML, sin localStorage) y no se toca el bundle para aplicarla", () => {
  const fuente = leer("src/lib/kicad-pcb-claro.ts");
  assert.doesNotMatch(fuente, /document|createElement|innerHTML|localStorage|<\w+[\s>]/);
  const js = leer("public/vendor/kicanvas/kicanvas.js");
  assert.doesNotMatch(js, /PALETA_PCB_CLARA|kicad-pcb-claro/);
  assert.match(js, /update_theme\(\)\{this\.viewer\.theme=this\.themeObject\.board\}/);
  // El visor de placa lee del tema el fondo del lienzo y la cuadrícula al pintar: por eso basta cambiar viewer.theme antes de paint().
  assert.match(js, /this\.renderer\.background_color=this\.theme\.background/);
  assert.match(js, /this\.theme\.grid,this\.theme\.grid_axes/);
  assert.match(js, /constructor\(e,t,r,i=1\)\{this\.r=e;this\.g=t;this\.b=r;this\.a=i\}static\{c\(this,"Color"\)\}/);
});

// ---------- C2. Reglas de legibilidad de la paleta ----------

const lin = (v) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminancia = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const contraste = (a, b) => {
  const [x, y] = [luminancia(a), luminancia(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
function tono([r, g, b]) {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const max = Math.max(x, y, z);
  const min = Math.min(x, y, z);
  const d = max - min;
  if (!d) return { h: 0, s: 0 };
  const l = (max + min) / 2;
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === x ? ((y - z) / d + 6) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return { h: h * 60, s };
}

test("C2: el fondo es el papel del esquemático claro de KiCad, rgb(245, 244, 239), opaco", async () => {
  const p = await paletaClara();
  assert.deepEqual(p.background.slice(0, 3), PAPEL);
  assert.equal(alfa(p.background), 1);
  assert.match(leer("public/vendor/kicanvas/kicanvas.js"), /schematic:\{[^}]*background:\w+\.from_css\("rgb\(245, 244, 239\)"\)/, "es el mismo papel que el esquemático «kicad»");
});

test("C2: todo color opaco distinto del fondo contrasta ≥ 3:1 con el fondo (la cuadrícula, decorativa, ≥ 1.5:1)", async () => {
  const p = await paletaClara();
  const flojos = [];
  for (const [ruta, c] of hojasDe(p)) {
    if (ruta === "background" || alfa(c) < 1) continue;
    const minimo = ruta === "grid" ? 1.5 : 3;
    const r = contraste(c, p.background);
    if (r < minimo) flojos.push(`${ruta} rgb(${c.slice(0, 3).join(", ")}) → ${r.toFixed(2)}:1 (mínimo ${minimo}:1)`);
  }
  assert.deepEqual(flojos, [], "colores que no se leen sobre el papel");
});

test("C2: se reconocen las capas; F.Cu sigue siendo rojo y B.Cu azul, y son distintos entre sí", async () => {
  const p = await paletaClara();
  const f = tono(p.copper.f);
  const b = tono(p.copper.b);
  assert.ok((f.h <= 20 || f.h >= 340) && f.s >= 0.4, `F.Cu rojo (tono ${f.h.toFixed(0)}°, saturación ${f.s.toFixed(2)})`);
  assert.ok(b.h >= 200 && b.h <= 250 && b.s >= 0.4, `B.Cu azul (tono ${b.h.toFixed(0)}°, saturación ${b.s.toFixed(2)})`);
  assert.equal(alfa(p.copper.f), 1);
  assert.equal(alfa(p.copper.b), 1);
});

test("C2: lo que en «kicad» es semitransparente (máscaras, pasta, ratsnest, DRC) lo sigue siendo; lo opaco sigue opaco; ratsnest oscuro", async () => {
  const p = await paletaClara();
  const claves = new Map(hojasDe(p));
  for (const [ruta, c] of hojasDe(KICAD)) {
    const mio = claves.get(ruta);
    assert.ok(mio, ruta);
    if (alfa(c) < 1) assert.ok(alfa(mio) < 1, `${ruta}: semitransparente como en «kicad»`);
    else assert.equal(alfa(mio), 1, `${ruta}: opaco como en «kicad»`);
  }
  for (const k of ["f_mask", "b_mask", "f_paste", "b_paste", "ratsnest"]) assert.ok(alfa(p[k]) < 1, k);
  assert.ok(luminancia(p.ratsnest) < 0.3, "ratsnest oscuro sobre papel claro");
});

// ---------- C3. aplicarFondoPcbKicad(visor, fondo): paleta propia en claro, «witchhazel» en oscuro ----------

test("C3: aplicarFondoPcbKicad(visor, \"claro\") deja theme=\"kicad\", pone en viewer.theme la paleta propia con colores del constructor del bundle, y pinta una vez; devuelve true", async () => {
  const { aplicarFondoPcbKicad } = await fondo();
  assert.equal(typeof aplicarFondoPcbKicad, "function", "kicad-fondo.ts exporta aplicarFondoPcbKicad");
  const p = await paletaClara();
  const { win, v } = placaSuelta();
  assert.equal(aplicarFondoPcbKicad(v.el, "claro"), true);
  assert.equal(v.el.theme, CLARO, "el nombre del tema sigue siendo uno del bundle (themeObject no se rompe)");
  const t = v.el.viewer.theme;
  assert.notEqual(t, win.temas.kicad.board, "es un objeto propio, no la paleta del bundle");
  assert.deepEqual(Object.keys(t).sort(), Object.keys(KICAD).sort());
  assert.deepEqual(Object.keys(t.copper).sort(), Object.keys(KICAD.copper).sort());
  for (const c of hojasTema(t)) assert.ok(c instanceof win.Color, "cada color se crea con el constructor de color del bundle");
  assert.deepEqual(temaADatos(t), normal(p), "los colores pintados son los de PALETA_PCB_CLARA");
  assert.equal(t.background.to_css(), "rgba(245, 244, 239, 1)", "el fondo del lienzo será el papel");
  assert.deepEqual(v.llamadas, ["update_theme", "paint", "draw"], "update_theme → (asignar paleta) → paint → draw, una sola pintada");
  assert.deepEqual(v.pintados, [t], "nunca se pinta la placa azul marino del tema «kicad»");
  assert.deepEqual(v.dibujados, [t]);
});

test("C3: aplicar la paleta propia no modifica los objetos de tema del bundle (compartidos con otros visores)", async () => {
  const { aplicarFondoPcbKicad } = await fondo();
  assert.equal(typeof aplicarFondoPcbKicad, "function");
  const { win, v } = placaSuelta();
  const antes = JSON.stringify([temaADatos(win.temas.kicad.board), temaADatos(win.temas.witchhazel.board)]);
  assert.equal(aplicarFondoPcbKicad(v.el, "claro"), true);
  assert.equal(aplicarFondoPcbKicad(v.el, "oscuro"), true);
  assert.equal(aplicarFondoPcbKicad(v.el, "claro"), true);
  assert.equal(JSON.stringify([temaADatos(win.temas.kicad.board), temaADatos(win.temas.witchhazel.board)]), antes);
  assert.equal(win.temas.kicad.board.background.to_css(), "rgba(0, 16, 35, 1)");
});

test("C3: aplicarFondoPcbKicad(visor, \"oscuro\") es lo de hoy: theme=\"witchhazel\" con la paleta del bundle, update_theme → paint → draw; devuelve true", async () => {
  const { aplicarFondoPcbKicad } = await fondo();
  assert.equal(typeof aplicarFondoPcbKicad, "function");
  const { win, v } = placaSuelta();
  assert.equal(aplicarFondoPcbKicad(v.el, "oscuro"), true);
  assert.equal(v.el.theme, OSCURO);
  assert.equal(v.el.viewer.theme, win.temas.witchhazel.board, "en oscuro no hay paleta propia");
  assert.deepEqual(v.llamadas, ["update_theme", "paint", "draw"]);
  // Y de vuelta a claro vuelve la paleta propia, no la placa oscura de «kicad».
  assert.equal(aplicarFondoPcbKicad(v.el, "claro"), true);
  assert.equal(v.el.theme, CLARO);
  assert.equal(ultimo(v.pintados).background.to_css(), "rgba(245, 244, 239, 1)");
});

// ---------- C4. Tolerancia de aplicarFondoPcbKicad ----------

test("C4: visor sin cargar, sin update_theme o sin viewer.paint/draw → false sin tocar nada (igual que aplicarTemaVisorKicad)", async () => {
  const { aplicarFondoPcbKicad } = await fondo();
  assert.equal(typeof aplicarFondoPcbKicad, "function");
  const rotos = [
    ["sin cargar", (el) => { el.loaded = false; }],
    ["sin update_theme", (el) => { delete el.update_theme; }],
    ["sin viewer", (el) => { el.viewer = null; }],
    ["sin viewer.paint", (el) => { delete el.viewer.paint; }],
    ["viewer.draw no es función", (el) => { el.viewer.draw = 1; }],
  ];
  for (const f of ["claro", "oscuro"]) {
    for (const [nombre, romper] of rotos) {
      const { v } = placaSuelta();
      romper(v.el);
      assert.equal(aplicarFondoPcbKicad(v.el, f), false, `${nombre}, ${f}`);
      assert.equal(v.el.theme, null, `${nombre}, ${f}: theme intacto`);
      assert.deepEqual(v.llamadas, [], `${nombre}, ${f}: no llama a nada`);
    }
    assert.equal(aplicarFondoPcbKicad(null, f), false);
    assert.equal(aplicarFondoPcbKicad({}, f), false);
  }
});

test("C4: si el visor no ofrece viewer.theme o un constructor de color utilizable, devuelve false y la placa queda como hoy (tema del bundle, pintada)", async () => {
  const { aplicarFondoPcbKicad } = await fondo();
  assert.equal(typeof aplicarFondoPcbKicad, "function");
  for (const variante of ["sinTheme", "plano"]) {
    for (const [f, nombre] of [["claro", CLARO], ["oscuro", OSCURO]]) {
      const caso = `${variante}, ${f}`;
      const { win, v } = placaSuelta(variante);
      let r;
      assert.doesNotThrow(() => {
        r = aplicarFondoPcbKicad(v.el, f);
      }, caso);
      assert.equal(r, false, `${caso}: sin paleta propia posible no hay «éxito» (no habrá botón)`);
      assert.equal(v.el.theme, nombre, `${caso}: el tema del bundle se aplica como hoy`);
      assert.ok(v.llamadas.includes("paint") && v.llamadas.includes("draw"), `${caso}: se repinta como hoy`);
      if (variante === "plano") {
        assert.equal(v.el.viewer.theme, win.temas[nombre].board, `${caso}: queda la paleta del bundle, no una a medias`);
        assert.equal(ultimo(v.pintados), win.temas[nombre].board, caso);
      } else {
        assert.equal("theme" in v.el.viewer, false, `${caso}: no se inventa viewer.theme en un visor que no lo tiene`);
      }
    }
  }
});

test("C4: si el constructor de color lanza, no propaga el error: false y la placa queda pintada con el tema «kicad» del bundle", async () => {
  const { aplicarFondoPcbKicad } = await fondo();
  assert.equal(typeof aplicarFondoPcbKicad, "function");
  const { win, v } = placaSuelta();
  win.Color.roto = true;
  let r;
  assert.doesNotThrow(() => {
    r = aplicarFondoPcbKicad(v.el, "claro");
  });
  assert.equal(r, false);
  assert.equal(v.el.theme, CLARO);
  assert.equal(v.el.viewer.theme, win.temas.kicad.board, "sin paleta a medias");
  assert.equal(ultimo(v.pintados), win.temas.kicad.board);
  assert.equal(ultimo(v.dibujados), win.temas.kicad.board);
});

test("C4: si update_theme, paint o draw lanzan, aplicarFondoPcbKicad no propaga el error y devuelve false", async () => {
  const { aplicarFondoPcbKicad } = await fondo();
  assert.equal(typeof aplicarFondoPcbKicad, "function");
  for (const f of ["claro", "oscuro"]) {
    for (const cual of ["update_theme", "paint", "draw"]) {
      const { v } = placaSuelta();
      if (cual === "update_theme") v.el.update_theme = lanzar;
      else v.el.viewer[cual] = lanzar;
      let r;
      assert.doesNotThrow(() => {
        r = aplicarFondoPcbKicad(v.el, f);
      }, `${cual}, ${f}`);
      assert.equal(r, false, `${cual}, ${f}`);
    }
  }
});

// ---------- C5. En la página: PCB claro por defecto y con el mismo botón que los esquemáticos ----------

test("C5: sin preferencia, el PCB se monta con la paleta clara propia (no la placa oscura de «kicad») y no depende del tema del portal", async () => {
  const p = await paletaClara();
  for (const temaPortal of ["light", null]) {
    const win = ventana({ doble: { retraso: 30 } });
    if (temaPortal) win.document.documentElement.dataset.theme = temaPortal;
    await montar(win, bloque(`archivo: ${C}\ntitulo: Placa`));
    await hasta(() => vivos(win).length === 1 && muestraPropia(win, vivos(win)[0], p), `paleta propia en <kc-board-viewer> (portal ${temaPortal ?? "oscuro"})`);
    const [v] = vivos(win);
    assert.equal(v.pcb, true);
    assert.equal(v.el.theme, CLARO);
    assert.ok(!v.pintados.includes(win.temas.kicad.board), "no hay un primer pintado con el fondo azul marino");
    assert.equal(win.localStorage.getItem("kc:prefs"), null);
  }
});

test("C5: el PCB lleva el mismo botón que los esquemáticos: <button type=button class=btn> «Fondo oscuro», aria-pressed=false, tras los enlaces y antes del figcaption", async () => {
  const win = ventana();
  const texto = bloque(`archivo: ${C}\nrespaldo: ${B}\ntitulo: Placa`);
  const f = await montar(win, texto);
  await hasta(() => botones(win).length === 1, "botón en la figura del PCB");
  const { montarVisores } = await md();
  await montarVisores(win.document.body, texto, opciones({ kicad: f.kicad })); // idempotente
  await pausa(100);
  const [fig] = figuras(win);
  const bs = [...fig.querySelectorAll("button")];
  assert.equal(bs.length, 1, "un solo botón, también tras montar dos veces");
  const [b] = bs;
  assert.equal(b.parentElement, fig);
  assert.equal(b.getAttribute("type"), "button");
  assert.equal(b.className, "btn", "la misma clase que en los esquemáticos (estilos de src/styles/kicad.css)");
  assert.equal(b.textContent.trim(), "Fondo oscuro");
  assert.equal(b.getAttribute("aria-pressed"), "false");
  assert.equal(b.querySelector("svg, img, i"), null);
  assert.equal(b.previousElementSibling?.tagName, "A", "justo después del último enlace");
  assert.ok(b.compareDocumentPosition(fig.querySelector("figcaption")) & win.Node.DOCUMENT_POSITION_FOLLOWING, "antes del figcaption");
  assert.notEqual(b.getAttribute("tabindex"), "-1");
  assert.equal(b.disabled, false);
  assert.equal(fig.querySelectorAll("a").length, 2, "siguen los enlaces");
  assert.equal(f.llamadas.urls.length, 1);
  assert.match(fig.querySelector("[role=region]").getAttribute("aria-label"), /PCB de KiCad.*Placa/);
});

test("C5: el botón del PCB aparece solo cuando la paleta ya está en el lienzo", async () => {
  const p = await paletaClara();
  const win = ventana({ doble: { retraso: 60 } });
  await montar(win, bloque(`archivo: ${C}`));
  assert.equal(botones(win).length, 0, "mientras el visor interno no ha cargado no hay botón");
  await hasta(() => botones(win).length === 1, "botón tras aplicar la paleta");
  assert.ok(muestraPropia(win, vivos(win)[0], p), "cuando aparece el botón la paleta clara ya está pintada");
});

// ---------- C6. Alternar y recordar ----------

test("C6: pulsar el botón del PCB alterna paleta propia ↔ «witchhazel» en caliente, guarda vt:kicad-fondo y conserva foco, embed y descarga", async () => {
  const { leerFondoKicad, CLAVE_FONDO_KICAD } = await fondo();
  const p = await paletaClara();
  const win = ventana();
  const f = await montar(win, bloque(`archivo: ${C}`));
  const [b] = await hasta(() => (botones(win).length ? botones(win) : null), "botón del PCB");
  const [v] = vivos(win);
  const [embed] = embeds(win);
  b.focus();
  b.click();
  await hasta(() => muestraBundle(win, v, OSCURO), "witchhazel del bundle en la placa");
  assert.equal(b.getAttribute("aria-pressed"), "true");
  assert.equal(b.textContent.trim(), "Fondo oscuro");
  assert.equal(leerFondoKicad(win), "oscuro");
  assert.equal(win.localStorage.getItem(CLAVE_FONDO_KICAD), "oscuro");
  assert.equal(win.localStorage.getItem("kc:prefs"), null);
  assert.equal(win.document.activeElement, b, "el botón conserva el foco");
  b.click();
  await hasta(() => muestraPropia(win, v, p), "de vuelta a la paleta clara propia");
  assert.equal(b.getAttribute("aria-pressed"), "false");
  assert.equal(leerFondoKicad(win), "claro");
  assert.equal(embeds(win)[0], embed, "el embed no se recrea");
  assert.equal(win.visores.length, 1, "ni el visor interno");
  assert.equal(f.llamadas.urls.length, 1, "una sola descarga");
  assert.equal(embed.querySelector("kicanvas-source").textContent, PCB);
});

test("C6: con la preferencia oscura guardada, una página con solo PCB nace en «witchhazel» con el botón aria-pressed=true, y al pulsar pasa a la paleta clara", async () => {
  const { guardarFondoKicad } = await fondo();
  const p = await paletaClara();
  const win = ventana();
  guardarFondoKicad(win, "oscuro");
  await montar(win, bloque(`archivo: ${C}`));
  const [b] = await hasta(() => (botones(win).length ? botones(win) : null), "botón del PCB");
  const [v] = vivos(win);
  assert.ok(muestraBundle(win, v, OSCURO));
  assert.equal(b.getAttribute("aria-pressed"), "true");
  b.click();
  await hasta(() => muestraPropia(win, v, p), "paleta clara propia");
  assert.equal(b.getAttribute("aria-pressed"), "false");
});

test("C6: al repintar la página (visores nuevos) el PCB nace con la preferencia elegida", async () => {
  const win = ventana();
  await montar(win, bloque(`archivo: ${C}`));
  const [b] = await hasta(() => (botones(win).length ? botones(win) : null), "botón del PCB");
  b.click();
  await montar(win, `${bloque(`archivo: ${C}`)}\n${bloque(`archivo: ${D}`)}`);
  await hasta(() => vivos(win).length === 2 && vivos(win).every((v) => muestraBundle(win, v, OSCURO)), "los PCB nuevos en witchhazel");
  await hasta(() => botones(win).length === 2, "un botón por PCB");
  assert.deepEqual(pulsados(win), ["true", "true"]);
});

// ---------- C7. Sincronía con los demás visores de la página ----------

test("C7: esquemático + PCB: un botón en cada figura; cualquiera de los dos cambia ambos visores y ambos botones; el esquemático no cambia de comportamiento", async () => {
  const p = await paletaClara();
  const win = ventana();
  const f = await montar(win, `${bloque(`archivo: ${A}`)}\n${bloque(`archivo: ${C}`)}`);
  await hasta(() => botones(win).length === 2, "un botón por figura");
  const [esquema, placa] = vivos(win);
  assert.equal(placa.pcb, true);
  assert.deepEqual(figuras(win).map((fig) => fig.querySelectorAll("button").length), [1, 1]);
  assert.equal(esquema.el.theme, CLARO);
  assert.equal(esquema.el.viewer.theme, win.temas.kicad.schematic, "el esquemático usa el tema «kicad» del bundle tal cual");
  assert.ok(muestraPropia(win, placa, p));
  const nodos = embeds(win);
  botones(win)[1].click(); // el del PCB
  await hasta(() => esquema.el.theme === OSCURO && muestraBundle(win, placa, OSCURO), "los dos en witchhazel desde el botón del PCB");
  assert.deepEqual(pulsados(win), ["true", "true"]);
  assert.equal(esquema.el.viewer.theme, win.temas.witchhazel.schematic);
  botones(win)[0].click(); // el del esquemático
  await hasta(() => esquema.el.theme === CLARO && muestraPropia(win, placa, p), "los dos en claro desde el botón del esquemático");
  assert.deepEqual(pulsados(win), ["false", "false"]);
  assert.equal(esquema.el.viewer.theme, win.temas.kicad.schematic, "al esquemático nunca le llega la paleta de placa");
  assert.deepEqual(esquema.llamadas.slice(-3), ["update_theme", "paint", "draw"]);
  assert.deepEqual(embeds(win), nodos, "ningún embed se recrea");
  assert.equal(f.llamadas.urls.length, 2, "una descarga por archivo");
});

test("C7: varios PCB en la misma página: cada uno con su botón y su propia paleta; un botón los cambia todos", async () => {
  const p = await paletaClara();
  const win = ventana();
  await montar(win, `${bloque(`archivo: ${C}`)}\n${bloque(`archivo: ${D}`)}`);
  await hasta(() => botones(win).length === 2, "un botón por PCB");
  const [uno, dos] = vivos(win);
  assert.ok(muestraPropia(win, uno, p) && muestraPropia(win, dos, p));
  botones(win)[0].click();
  await hasta(() => muestraBundle(win, uno, OSCURO) && muestraBundle(win, dos, OSCURO), "los dos PCB en witchhazel");
  assert.deepEqual(pulsados(win), ["true", "true"]);
  botones(win)[1].click();
  await hasta(() => muestraPropia(win, uno, p) && muestraPropia(win, dos, p), "los dos PCB de vuelta en claro");
  assert.deepEqual(pulsados(win), ["false", "false"]);
});

test("C7: si un PCB con botón no se puede repintar al alternar, su botón conserva aria-pressed; los demás visores sí cambian y al reintentar se sincroniza", async () => {
  const win = ventana();
  await montar(win, `${bloque(`archivo: ${A}`)}\n${bloque(`archivo: ${C}`)}`);
  await hasta(() => botones(win).length === 2, "un botón por figura");
  const [esquema, placa] = vivos(win);
  const pintar = placa.el.viewer.paint;
  placa.el.viewer.paint = lanzar;
  assert.doesNotThrow(() => botones(win)[1].click());
  await hasta(() => esquema.el.theme === OSCURO, "el esquemático sí cambia");
  assert.deepEqual(pulsados(win), ["true", "false"], "el botón del PCB no dice «pulsado» con el lienzo sin cambiar");
  assert.equal(win.document.querySelector("figure.hw-kicad [role=status]"), null, "sin aviso de error");
  placa.el.viewer.paint = pintar;
  botones(win)[1].click();
  await hasta(() => muestraBundle(win, placa, OSCURO), "la placa en witchhazel tras reintentar");
  assert.deepEqual(pulsados(win), ["true", "true"]);
});

// ---------- C8. Tolerancia en la página: sin paleta propia posible, el PCB queda como hoy y SIN botón ----------

test("C8: si el visor de placa no ofrece viewer.theme o un constructor de color utilizable, el PCB muestra el tema «kicad» del bundle, sin botón y sin aviso", async () => {
  for (const variante of ["sinTheme", "plano"]) {
    const win = ventana({ doble: { variante } });
    await montar(win, bloque(`archivo: ${C}\nrespaldo: ${B}`));
    await hasta(() => vivos(win).length === 1 && vivos(win)[0].el.theme === CLARO && vivos(win)[0].llamadas.includes("draw"), `${variante}: tema kicad del bundle`);
    await pausa(150);
    const [v] = vivos(win);
    assert.equal(botones(win).length, 0, `${variante}: sin botón en la placa`);
    assert.equal(win.document.querySelector("figure.hw-kicad [role=status]"), null, `${variante}: no es un error para el lector`);
    assert.equal(figuras(win)[0].querySelectorAll("a").length, 2, `${variante}: siguen los enlaces`);
    if (variante === "plano") assert.equal(ultimo(v.pintados), win.temas.kicad.board, "queda la paleta del bundle");
  }
});

test("C8: un PCB sin paleta propia posible sigue al esquemático como hoy (kicad ↔ witchhazel del bundle) y nunca gana botón", async () => {
  const { guardarFondoKicad } = await fondo();
  const win = ventana({ doble: { variante: "plano" } });
  await montar(win, `${bloque(`archivo: ${A}`)}\n${bloque(`archivo: ${C}`)}`);
  await hasta(() => vivos(win).length === 2 && vivos(win).every((v) => v.el.theme === CLARO), "ambos en kicad");
  await hasta(() => botones(win).length === 1, "solo el botón del esquemático");
  const [, placa] = vivos(win);
  botones(win)[0].click();
  await hasta(() => muestraBundle(win, placa, OSCURO), "la placa pasa a witchhazel como hoy");
  await pausa(100);
  assert.deepEqual(figuras(win).map((fig) => fig.querySelectorAll("button").length), [1, 0]);
  assert.deepEqual(pulsados(win), ["true"]);
  botones(win)[0].click();
  await hasta(() => muestraBundle(win, placa, CLARO), "y de vuelta a kicad del bundle");
  assert.deepEqual(figuras(win).map((fig) => fig.querySelectorAll("button").length), [1, 0]);
  // Con la preferencia oscura guardada y solo PCB: witchhazel y sin botón (no se ofrece un «claro» que no se puede pintar).
  const win2 = ventana({ doble: { variante: "plano" } });
  guardarFondoKicad(win2, "oscuro");
  await montar(win2, bloque(`archivo: ${C}`));
  await hasta(() => vivos(win2).length === 1 && muestraBundle(win2, vivos(win2)[0], OSCURO), "witchhazel en la placa");
  await pausa(150);
  assert.equal(botones(win2).length, 0);
});

test("C8: si el constructor de color lanza al montar, la página no se rompe: PCB con el tema «kicad» del bundle y sin botón; el esquemático de al lado funciona", async () => {
  const win = ventana();
  win.Color.roto = true;
  await montar(win, `${bloque(`archivo: ${A}`)}\n${bloque(`archivo: ${C}`)}`);
  await hasta(() => botones(win).length === 1, "botón del esquemático");
  await hasta(() => vivos(win).length === 2 && muestraBundle(win, vivos(win)[1], CLARO), "la placa con el tema kicad del bundle");
  await pausa(100);
  assert.deepEqual(figuras(win).map((fig) => fig.querySelectorAll("button").length), [1, 0]);
  assert.equal(win.document.querySelector("figure.hw-kicad [role=status]"), null);
});

test("C8: los internos de KiCanvas siguen aislados en kicad-fondo.ts; hardware-md.ts no los toca, no usa innerHTML y el botón se crea con createElement", () => {
  const fuente = leer("src/lib/hardware-md.ts");
  assert.doesNotMatch(fuente, /update_theme|kc-schematic-viewer|kc-board-viewer|\.viewer\.(paint|draw|theme)|from_css/);
  assert.doesNotMatch(fuente, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.match(fuente, /aplicarFondoPcbKicad/, "hardware-md.ts aplica el fondo del PCB con aplicarFondoPcbKicad");
  const modulo = leer("src/lib/kicad-fondo.ts");
  assert.match(modulo, /export function aplicarFondoPcbKicad/);
  assert.match(modulo, /kicad-pcb-claro/, "la paleta se importa del módulo de datos");
  assert.doesNotMatch(modulo, /innerHTML|createElement/);
});

// ---------- C9 (enmienda). El lienzo de la placa es WebGL con alpha:false: hay que fijar el color de limpieza del contexto ----------

const cerca = (a, b) => Array.isArray(a) && a.length === 4 && b.length === 4 && a.every((x, i) => typeof x === "number" && Math.abs(x - b[i]) < 1e-6);
const PAPEL_GL = [245 / 255, 244 / 255, 239 / 255, 1];
const NEGRO_GL = [0, 0, 0, 1];
const fondoBundleGl = (win, nombre) => win.temas[nombre].board.background.to_array();

test("C9: forma del bundle: el visor de placa usa WebGL2 con alpha:false, fija clearColor una sola vez en setup() y clear_canvas() no lo repite", () => {
  const js = leer("public/vendor/kicanvas/kicanvas.js");
  assert.match(js, /getContext\("webgl2",\{alpha:!1\}\)/, "lienzo opaco: canvas.style.backgroundColor no se ve");
  assert.match(js, /this\.gl=t,[^;]*t\.clearColor\(\.\.\.this\.background_color\.to_array\(\)\)/, "setup() guarda el contexto en renderer.gl y fija ahí el color de limpieza");
  assert.equal(js.split(".clearColor(").length - 1, 1, "el bundle no vuelve a llamar a clearColor en ningún otro sitio");
  assert.match(js, /clear_canvas\(\)\{if\(this\.gl==null\)throw new Error\("Uninitialized"\);this\.update_canvas_size\(\),this\.gl\.clear\(/, "clear_canvas() del renderer WebGL solo limpia");
});

test("C9: en claro, tras paint() y antes de draw(), fija gl.clearColor con los 4 componentes 0–1 del fondo de la paleta propia (el papel)", async () => {
  const { aplicarFondoPcbKicad } = await fondo();
  const { v } = placaSuelta();
  assert.equal(aplicarFondoPcbKicad(v.el, "claro"), true);
  assert.deepEqual(v.orden, ["update_theme", "paint", "clearColor", "draw"], "update_theme → paint → gl.clearColor → draw");
  assert.equal(v.limpiezas.length, 1);
  assert.ok(cerca(v.limpiezas[0], PAPEL_GL), `clearColor(r, g, b, a) con el papel en 0–1; recibió ${JSON.stringify(v.limpiezas[0])}`);
  assert.ok(cerca(v.limpiezas[0], v.el.viewer.theme.background.to_array()), "es viewer.theme.background.to_array() del tema vigente");
  assert.ok(cerca(v.lienzo, PAPEL_GL), "el lienzo se dibuja ya sobre el papel, no sobre el negro de setup()");
});

test("C9: en oscuro fija gl.clearColor con el fondo de «witchhazel», y al volver de claro a oscuro el lienzo no se queda claro", async () => {
  const { aplicarFondoPcbKicad } = await fondo();
  const { win, v } = placaSuelta();
  const bruja = fondoBundleGl(win, OSCURO);
  assert.equal(aplicarFondoPcbKicad(v.el, "oscuro"), true);
  assert.deepEqual(v.orden, ["update_theme", "paint", "clearColor", "draw"]);
  assert.ok(cerca(v.limpiezas[0], bruja), `clearColor con el fondo de witchhazel; recibió ${JSON.stringify(v.limpiezas[0])}`);
  assert.equal(aplicarFondoPcbKicad(v.el, "claro"), true);
  assert.ok(cerca(v.lienzo, PAPEL_GL), "claro: lienzo papel");
  assert.equal(aplicarFondoPcbKicad(v.el, "oscuro"), true);
  assert.ok(cerca(v.lienzo, bruja), "de vuelta a oscuro: lienzo con el fondo de witchhazel, no el papel");
  assert.equal(v.limpiezas.length, 3, "una llamada a clearColor por cada cambio de fondo");
  assert.deepEqual(v.orden.slice(-4), ["update_theme", "paint", "clearColor", "draw"]);
});

test("C9: sin viewer.renderer.gl.clearColor utilizable (o si lanza) no hay éxito: false, sin propagar, y la placa queda pintada con el tema del bundle, nunca con la paleta propia", async () => {
  const { aplicarFondoPcbKicad } = await fondo();
  for (const variante of VARIANTES_SIN_GL) {
    for (const [f, nombre] of [["claro", CLARO], ["oscuro", OSCURO]]) {
      const caso = `${variante}, ${f}`;
      const { win, v } = placaSuelta(variante);
      let r;
      assert.doesNotThrow(() => {
        r = aplicarFondoPcbKicad(v.el, f);
      }, caso);
      assert.equal(r, false, `${caso}: sin garantizar el fondo del lienzo no hay «éxito» (no habrá botón)`);
      assert.equal(v.el.theme, nombre, `${caso}: tema del bundle`);
      assert.equal(v.el.viewer.theme, win.temas[nombre].board, `${caso}: queda la paleta del bundle, no la propia sobre un lienzo negro`);
      assert.equal(ultimo(v.pintados), win.temas[nombre].board, `${caso}: lo último pintado es el tema del bundle`);
      assert.equal(ultimo(v.dibujados), win.temas[nombre].board, `${caso}: y lo último dibujado`);
      assert.deepEqual(v.limpiezas, [], caso);
    }
  }
});

test("C9: en la página, el lienzo del PCB nace con el papel como color de limpieza y sigue al botón: claro → witchhazel → claro", async () => {
  const p = await paletaClara();
  const win = ventana();
  await montar(win, bloque(`archivo: ${C}`));
  const [b] = await hasta(() => (botones(win).length ? botones(win) : null), "botón del PCB");
  const [v] = vivos(win);
  assert.ok(muestraPropia(win, v, p));
  assert.ok(cerca(v.lienzo, PAPEL_GL), `cuando aparece el botón el lienzo ya es papel; es ${JSON.stringify(v.lienzo)}`);
  assert.ok(v.orden.indexOf("clearColor") >= 0 && v.orden.indexOf("clearColor") < v.orden.indexOf("draw"), "ningún dibujado previo sobre negro");
  b.click();
  await hasta(() => muestraBundle(win, v, OSCURO), "witchhazel en la placa");
  assert.equal(b.getAttribute("aria-pressed"), "true");
  assert.ok(cerca(v.lienzo, fondoBundleGl(win, OSCURO)), "pulsado ⇒ lienzo con el fondo de witchhazel");
  b.click();
  await hasta(() => muestraPropia(win, v, p), "paleta clara propia");
  assert.equal(b.getAttribute("aria-pressed"), "false");
  assert.ok(cerca(v.lienzo, PAPEL_GL), "sin pulsar ⇒ lienzo papel");
});

test("C9: con la preferencia oscura guardada el lienzo del PCB nace con el fondo de «witchhazel»", async () => {
  const { guardarFondoKicad } = await fondo();
  const win = ventana();
  guardarFondoKicad(win, "oscuro");
  await montar(win, bloque(`archivo: ${C}`));
  await hasta(() => botones(win).length === 1, "botón del PCB");
  const [v] = vivos(win);
  assert.ok(muestraBundle(win, v, OSCURO));
  assert.ok(cerca(v.lienzo, fondoBundleGl(win, OSCURO)), `lienzo con el fondo de witchhazel; es ${JSON.stringify(v.lienzo)}`);
});

test("C9: en la página, un PCB sin contexto WebGL utilizable queda con el tema «kicad» del bundle, SIN botón y sin aviso, y sigue al botón del esquemático", async () => {
  for (const variante of ["sinGl", "glLanza"]) {
    const win = ventana({ doble: { variante } });
    await montar(win, `${bloque(`archivo: ${A}`)}\n${bloque(`archivo: ${C}`)}`);
    await hasta(() => botones(win).length >= 1, `${variante}: botón del esquemático`);
    await hasta(() => vivos(win).length === 2 && muestraBundle(win, vivos(win)[1], CLARO), `${variante}: la placa con el tema kicad del bundle`);
    await pausa(100);
    const [, placa] = vivos(win);
    assert.deepEqual(figuras(win).map((fig) => fig.querySelectorAll("button").length), [1, 0], `${variante}: nunca un botón cuyo estado no coincida con el lienzo`);
    assert.equal(win.document.querySelector("figure.hw-kicad [role=status]"), null, `${variante}: no es un error para el lector`);
    assert.ok(cerca(placa.lienzo, NEGRO_GL), `${variante}: el lienzo sigue como lo dejó el bundle`);
    botones(win)[0].click();
    await hasta(() => muestraBundle(win, placa, OSCURO), `${variante}: la placa pasa a witchhazel del bundle`);
    await pausa(100);
    assert.deepEqual(figuras(win).map((fig) => fig.querySelectorAll("button").length), [1, 0]);
    assert.deepEqual(pulsados(win), ["true"]);
  }
});
