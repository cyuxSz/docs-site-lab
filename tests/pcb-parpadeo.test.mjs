// Lote pcb-parpadeo: el visor de KiCad no se enseña hasta el primer cuadro ya pintado con el fondo correcto.
// Hechos medidos en Chromium con el bundle real (que NO se modifica):
//   - <kicanvas-embed> trae `:host { background-color: aqua }`: durante la carga se ve un recuadro cian.
//   - El visor de placa nace con el lienzo WebGL en negro y solo tras esperarVisorKicad se le aplica la paleta (≈150 ms después).
//   - viewer.draw() del bundle NO dibuja en el acto: `draw(){this.viewport&&window.requestAnimationFrame(()=>{this.on_draw()})}`.
//     Por eso el visor se descubre en un requestAnimationFrame pedido DESPUÉS de aplicar el fondo (corre tras on_draw, en el mismo cuadro).
// Contrato (todo con atributos; los colores viven en src/styles/kicad-lienzo.css):
//   figure.hw-kicad[data-kicad-fondo="claro"|"oscuro"]   → fondo de la región = el del lienzo que toca
//   figure.hw-kicad[data-kicad-estado="cargando"|"listo"] → "cargando" oculta el <kicanvas-embed> (visibility: hidden)
//   div[role=region][aria-busy="true"] mientras carga.
// Los dobles siguen a tests/vw-pcb-claro.test.mjs; aquí draw() de la placa pide un cuadro como el bundle real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const A = "3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a90";
const C = "0b1c2d3e-4f50-4a61-9b72-8c9d0e1f2a3c";
const md = () => import("../src/lib/hardware-md.ts");
const fondo = () => import("../src/lib/kicad-fondo.ts");
const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const bloque = (cuerpo) => "```kicad\n" + cuerpo + "\n```\n";
const SCH = "(kicad_sch\n  (version 20251024)\n  (generator \"eeschema\")\n)\n";
const PCB = "(kicad_pcb (version 20251024) (generator \"pcbnew\"))\n";
const RUTA_CSS = "src/styles/kicad-lienzo.css";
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

// ---------- Fondos de los temas del bundle real ----------

function fondoBundle(nombre, rama) {
  const js = leer("public/vendor/kicanvas/kicanvas.js");
  const ini = js.indexOf(`name:"${nombre}"`);
  assert.ok(ini >= 0, `el bundle trae el tema ${nombre}`);
  const a = js.indexOf(`${rama}:{`, ini);
  const m = /[,{]background:\w+\.from_css\("rgba?\(([^)]+)\)"\)/.exec(js.slice(a));
  assert.ok(m, `fondo de ${nombre}.${rama}`);
  return m[1].split(",").slice(0, 3).map((x) => parseInt(x, 10));
}

// ---------- Dobles ----------

class Color {
  constructor(r, g, b, a = 1) {
    Object.assign(this, { r, g, b, a });
  }
  to_css() {
    return `rgba(${Math.round(this.r * 255)}, ${Math.round(this.g * 255)}, ${Math.round(this.b * 255)}, ${this.a})`;
  }
  to_array() {
    return [this.r, this.g, this.b, this.a];
  }
}
const color = ([r, g, b]) => new Color(r / 255, g / 255, b / 255, 1);
const TEMAS = {
  kicad: { board: { background: color([0, 16, 35]) }, schematic: { background: color([245, 244, 239]) } },
  witchhazel: { board: { background: color([19, 18, 24]) }, schematic: { background: color([19, 18, 24]) } },
};
// variante "sinGl": la placa no ofrece contexto WebGL ⇒ aplicarFondoPcbKicad devuelve false (PCB sin botón).
function crearVisor(win, { pcb, variante }) {
  const el = win.document.createElement(pcb ? "kc-board-viewer" : "kc-schematic-viewer");
  const registro = { el, pcb, orden: [] };
  const rama = pcb ? "board" : "schematic";
  el.theme = null;
  el.loaded = false;
  el.viewer = {
    theme: TEMAS.kicad[rama],
    paint() {
      registro.orden.push("paint");
    },
    // Como el bundle: el dibujado real (on_draw) ocurre en el siguiente cuadro, si la ventana tiene requestAnimationFrame.
    draw() {
      registro.orden.push("draw");
      if (typeof win.requestAnimationFrame === "function") win.requestAnimationFrame(() => registro.orden.push("on_draw"));
      else registro.orden.push("on_draw");
    },
  };
  if (pcb && variante !== "sinGl") el.viewer.renderer = { gl: { clearColor: () => registro.orden.push("clearColor") } };
  el.update_theme = () => {
    registro.orden.push("update_theme");
    el.viewer.theme = (TEMAS[el.theme] ?? TEMAS.kicad)[rama];
  };
  return registro;
}
const atributos = (embed) => {
  const fig = embed.closest("figure");
  return {
    fondo: fig?.getAttribute("data-kicad-fondo") ?? null,
    estado: fig?.getAttribute("data-kicad-estado") ?? null,
    ocupado: embed.parentElement?.getAttribute("aria-busy") ?? null,
  };
};
// "kicanvas-embed" como el real: shadow root abierto al conectarse y, dentro, <kc-*-app> con el visor interno, que carga después.
// `alConectar` guarda los atributos de la figura en el instante en que el embed entra en el documento (primer cuadro visible).
function definirDoble(win, { retraso = 5, variante = "real", nuncaCarga = false, sinShadow = false } = {}) {
  const visores = [];
  win.customElements.define(
    "kicanvas-embed",
    class extends win.HTMLElement {
      connectedCallback() {
        if (this.alConectar) return;
        this.alConectar = atributos(this);
        if (sinShadow) return;
        const raiz = this.attachShadow({ mode: "open" });
        setTimeout(() => {
          const pcb = /^\s*\(kicad_pcb/.test(this.querySelector("kicanvas-source")?.textContent ?? "");
          const app = win.document.createElement(pcb ? "kc-board-app" : "kc-schematic-app");
          const registro = crearVisor(win, { pcb, variante });
          registro.embed = this;
          app.attachShadow({ mode: "open" }).appendChild(registro.el);
          raiz.appendChild(app);
          visores.push(registro);
          if (nuncaCarga) return;
          setTimeout(() => {
            registro.el.loaded = true;
            registro.el.dispatchEvent(new win.Event("kicanvas:load", { composed: true, bubbles: false }));
          }, retraso);
        }, retraso);
      }
    },
  );
  return visores;
}
// `cuadros: true` instala un requestAnimationFrame manual: los cuadros solo corren con pasarCuadro(win).
function ventana({ doble = {}, cuadros = false } = {}) {
  const win = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://docs.example/uuv/electronica/" }).window;
  win.visores = definirDoble(win, doble);
  if (cuadros) {
    win.cola = [];
    win.requestAnimationFrame = (f) => win.cola.push(f);
    win.cancelAnimationFrame = () => {};
  }
  return win;
}
// Corre los callbacks pendientes de un cuadro, en orden. Devuelve, por figura que pasó a "listo" en este cuadro, lo que su visor
// llevaba hecho en ese instante.
function pasarCuadro(win) {
  const descubiertos = [];
  const antes = new Map(figuras(win).map((f) => [f, estado(f)]));
  for (const f of win.cola.splice(0)) {
    f(0);
    for (const fig of figuras(win)) {
      if (estado(fig) === "listo" && antes.get(fig) !== "listo") {
        antes.set(fig, "listo");
        const v = win.visores.find((x) => x.embed === fig.querySelector("kicanvas-embed"));
        descubiertos.push({ fig, orden: v ? [...v.orden] : [] });
      }
    }
  }
  return descubiertos;
}
const porUrl = (url) => (url.includes(C) ? PCB : SCH); // A → esquemático; C → PCB
function falsoKicad(extra = {}) {
  return { cargarScript: async () => {}, leer: async (url) => porUrl(url), webgl2: () => true, ...extra };
}
async function montar(win, texto, kicad = falsoKicad()) {
  const { crearRenderizador, montarVisores } = await md();
  win.document.body.replaceChildren(crearRenderizador(win, { proyecto: "uuv" }).fragmento(texto));
  await montarVisores(win.document.body, texto, { proyecto: "uuv", slug: "placa", vistaPrevia: false, descargar() {}, kicad });
}
const figuras = (win) => [...win.document.querySelectorAll("figure.hw-kicad")];
const botones = (win) => [...win.document.querySelectorAll("figure.hw-kicad button")];
const embedDe = (fig) => fig.querySelector("kicanvas-embed");
const regionDe = (fig) => fig.querySelector("[role=region]");
const estado = (fig) => fig.getAttribute("data-kicad-estado");
const fondoDe = (fig) => fig.getAttribute("data-kicad-fondo");
const UNO_Y_OTRO = `${bloque(`archivo: ${A}`)}\n${bloque(`archivo: ${C}`)}`;

// ---------- CSS: reglas hoja (también las de dentro de @media) ----------

const sinComentarios = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
function reglas(css) {
  return [...sinComentarios(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((m) =>
    m[1].split(",").map((s) => ({ selector: s.trim().replace(/\s+/g, " ").replace(/'/g, '"'), cuerpo: m[2] })),
  );
}
const declaracion = (cuerpo, ...props) => {
  for (const d of cuerpo.split(";")) {
    const i = d.indexOf(":");
    if (i > 0 && props.includes(d.slice(0, i).trim().toLowerCase())) return d.slice(i + 1).trim().toLowerCase();
  }
  return null;
};
function rgbDe(valor) {
  const hex = /#([0-9a-f]{6})\b/.exec(valor ?? "");
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16));
  const m = /rgb\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*\)/.exec(valor ?? "");
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
const css = () => {
  assert.ok(existsSync(new URL(`../${RUTA_CSS}`, import.meta.url)), `falta ${RUTA_CSS}`);
  return leer(RUTA_CSS);
};
const reglaFondo = (valor) =>
  reglas(css()).find(
    (r) => /^figure\.hw-kicad\[data-kicad-fondo="?(\w+)"?\]/.exec(r.selector)?.[1] === valor && /\[role="?region"?\]$/.test(r.selector) && declaracion(r.cuerpo, "background", "background-color"),
  );

// ---------- C1. Sin cian: el fondo lo pone el portal, con el color del lienzo que toca ----------

test("C1: src/styles/kicad-lienzo.css existe y se carga desde Base.astro; kicad.css sigue con solo tokens", () => {
  css();
  assert.match(leer("src/layouts/Base.astro"), /import\s+["']\.\.\/styles\/kicad-lienzo\.css["']/);
  assert.doesNotMatch(leer("src/styles/kicad.css"), /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
});

test("C1: el <kicanvas-embed> de la página no hereda el cian del bundle: figure.hw-kicad kicanvas-embed { background-color: transparent }", () => {
  assert.match(leer("public/vendor/kicanvas/kicanvas.js"), /background-color:\s*aqua/, "el cian sigue viniendo de :host del bundle, que no se toca");
  const r = reglas(css()).find((x) => /^figure\.hw-kicad\b/.test(x.selector) && /kicanvas-embed$/.test(x.selector) && !/data-kicad-/.test(x.selector) && declaracion(x.cuerpo, "background", "background-color"));
  assert.ok(r, "regla sin condiciones de data-kicad-* para figure.hw-kicad … kicanvas-embed con background");
  assert.equal(declaracion(r.cuerpo, "background", "background-color"), "transparent");
});

test("C1: con data-kicad-fondo=\"claro\" la región tiene de fondo el papel de PALETA_PCB_CLARA (que es también el del esquemático «kicad»)", async () => {
  const { PALETA_PCB_CLARA } = await import("../src/lib/kicad-pcb-claro.ts");
  const papel = PALETA_PCB_CLARA.background.slice(0, 3);
  assert.deepEqual(fondoBundle("kicad", "schematic"), papel, "mismo papel en el esquemático claro del bundle");
  const r = reglaFondo("claro");
  assert.ok(r, 'regla figure.hw-kicad[data-kicad-fondo="claro"] [role="region"] con background');
  assert.deepEqual(rgbDe(declaracion(r.cuerpo, "background", "background-color")), papel);
});

test("C1: con data-kicad-fondo=\"oscuro\" la región tiene de fondo el de «witchhazel» (placa y esquemático coinciden)", () => {
  const oscuro = fondoBundle("witchhazel", "board");
  assert.deepEqual(fondoBundle("witchhazel", "schematic"), oscuro);
  const r = reglaFondo("oscuro");
  assert.ok(r, 'regla figure.hw-kicad[data-kicad-fondo="oscuro"] [role="region"] con background');
  assert.deepEqual(rgbDe(declaracion(r.cuerpo, "background", "background-color")), oscuro);
});

// ---------- C2. Oculto mientras carga ----------

test("C2: con data-kicad-estado=\"cargando\" el <kicanvas-embed> lleva visibility: hidden (conserva su hueco; no display:none)", () => {
  const r = reglas(css()).find((x) => /^figure\.hw-kicad\[data-kicad-estado="?cargando"?\]/.test(x.selector) && /kicanvas-embed$/.test(x.selector));
  assert.ok(r, 'regla figure.hw-kicad[data-kicad-estado="cargando"] … kicanvas-embed');
  assert.equal(declaracion(r.cuerpo, "visibility"), "hidden");
  assert.doesNotMatch(sinComentarios(css()), /display\s*:\s*none/);
});

test("C2: si la hoja añade transición o animación, la anula con prefers-reduced-motion: reduce", () => {
  const texto = sinComentarios(css());
  if (/\b(transition|animation)\b/.test(texto)) assert.match(texto, /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
});

test("C2: el embed entra en el documento ya marcado: figura con data-kicad-fondo=preferencia y data-kicad-estado=\"cargando\", región con aria-busy=\"true\" (PCB y esquemático)", async () => {
  const win = ventana({ doble: { retraso: 40 } });
  await montar(win, UNO_Y_OTRO);
  assert.equal(figuras(win).length, 2);
  for (const fig of figuras(win)) {
    assert.deepEqual(embedDe(fig).alConectar, { fondo: "claro", estado: "cargando", ocupado: "true" }, "atributos puestos antes de insertar la región");
    assert.equal(estado(fig), "cargando", "sigue oculto mientras el visor interno no carga");
  }
});

test("C2: con la preferencia oscura guardada (vt:kicad-fondo) nace con data-kicad-fondo=\"oscuro\", sin depender del tema del portal", async () => {
  const { guardarFondoKicad } = await fondo();
  for (const temaPortal of ["light", "dark"]) {
    const win = ventana({ doble: { retraso: 40 } });
    win.document.documentElement.dataset.theme = temaPortal;
    guardarFondoKicad(win, "oscuro");
    await montar(win, bloque(`archivo: ${C}`));
    assert.deepEqual(embedDe(figuras(win)[0]).alConectar, { fondo: "oscuro", estado: "cargando", ocupado: "true" });
  }
});

test("C2: si la preferencia cambia mientras el visor carga, al terminar la figura sincroniza data-kicad-fondo con el fondo aplicado", async () => {
  const { guardarFondoKicad } = await fondo();
  const win = ventana({ doble: { retraso: 40 } });
  await montar(win, bloque(`archivo: ${C}`));
  const [fig] = figuras(win);
  assert.equal(fondoDe(fig), "claro");
  guardarFondoKicad(win, "oscuro"); // como pulsar «Fondo oscuro» en otra figura ya cargada
  await hasta(() => botones(win).length === 1, "botón del PCB");
  assert.equal(fondoDe(fig), "oscuro", "el hueco de la región no se queda con el color anterior");
});

test("C2: nada de estilos en línea: figura, región y embed no llevan atributo style", async () => {
  const win = ventana();
  await montar(win, bloque(`archivo: ${C}`));
  await hasta(() => botones(win).length === 1, "botón del PCB");
  const [fig] = figuras(win);
  for (const el of [fig, regionDe(fig), embedDe(fig)]) assert.equal(el.hasAttribute("style"), false);
});

// ---------- C3. Se descubre con el primer cuadro ya pintado ----------

test("C3: PCB: tras aplicar el fondo sigue «cargando» hasta el siguiente cuadro; al descubrirse, el lienzo ya se pintó, limpió y dibujó (on_draw)", async () => {
  const win = ventana({ cuadros: true });
  await montar(win, bloque(`archivo: ${C}`));
  await hasta(() => botones(win).length === 1, "botón del PCB (fondo aplicado)");
  const [fig] = figuras(win);
  await pausa(30);
  assert.equal(estado(fig), "cargando", "draw() del bundle dibuja en el siguiente cuadro: aún no se enseña");
  assert.equal(regionDe(fig).getAttribute("aria-busy"), "true");
  let visto = [];
  for (let i = 0; i < 3 && !visto.length; i++) visto = pasarCuadro(win);
  assert.equal(estado(fig), "listo", "se descubre en un requestAnimationFrame (como mucho 3 cuadros)");
  assert.equal(visto.length, 1);
  for (const paso of ["update_theme", "paint", "clearColor", "draw", "on_draw"]) assert.ok(visto[0].orden.includes(paso), `al descubrirse ya ocurrió ${paso}: ${visto[0].orden.join(" → ")}`);
  assert.equal(regionDe(fig).hasAttribute("aria-busy"), false, "aria-busy se retira al descubrir");
  assert.equal(fondoDe(fig), "claro");
});

test("C3: esquemático: mismo contrato (oculto hasta el cuadro siguiente a aplicar el tema)", async () => {
  const win = ventana({ cuadros: true });
  await montar(win, bloque(`archivo: ${A}`));
  await hasta(() => botones(win).length === 1, "botón del esquemático");
  const [fig] = figuras(win);
  assert.equal(estado(fig), "cargando");
  let visto = [];
  for (let i = 0; i < 3 && !visto.length; i++) visto = pasarCuadro(win);
  assert.equal(estado(fig), "listo");
  assert.ok(visto[0].orden.includes("on_draw"));
  assert.equal(regionDe(fig).hasAttribute("aria-busy"), false);
});

test("C3: sin requestAnimationFrame en la ventana se descubre igualmente tras aplicar el fondo (no se queda oculto)", async () => {
  const win = ventana();
  assert.equal(typeof win.requestAnimationFrame, "undefined");
  await montar(win, UNO_Y_OTRO);
  await hasta(() => figuras(win).every((f) => estado(f) === "listo"), "ambos visores descubiertos");
  for (const fig of figuras(win)) {
    assert.equal(regionDe(fig).hasAttribute("aria-busy"), false);
    const v = win.visores.find((x) => x.embed === embedDe(fig));
    assert.ok(v.orden.includes("draw"), "descubierto después de dibujar");
  }
  assert.equal(botones(win).length, 2);
});

// ---------- C4. Nunca un hueco vacío para siempre ----------

test("C4: si la espera del visor vence, se descubre igual: «listo», sin aria-busy, sin botón y sin aviso", async () => {
  const win = ventana({ doble: { nuncaCarga: true }, cuadros: true });
  await montar(win, bloque(`archivo: ${C}`), falsoKicad({ esperaVisorMs: 60 }));
  const [fig] = figuras(win);
  assert.equal(estado(fig), "cargando");
  await pausa(150);
  for (let i = 0; i < 3; i++) pasarCuadro(win);
  assert.equal(estado(fig), "listo", "plazo vencido ⇒ se enseña lo que haya");
  assert.equal(regionDe(fig).hasAttribute("aria-busy"), false);
  assert.equal(botones(win).length, 0);
  assert.equal(fig.querySelector("[role=status]"), null);
});

test("C4: si el embed no abre shadow root (bundle distinto), se descubre sin esperar al plazo", async () => {
  const win = ventana({ doble: { sinShadow: true } });
  await montar(win, bloque(`archivo: ${C}`));
  const [fig] = figuras(win);
  await hasta(() => estado(fig) === "listo", "descubierto sin visor interno", 500);
  assert.equal(regionDe(fig).hasAttribute("aria-busy"), false);
  assert.equal(botones(win).length, 0);
});

test("C4: si el fondo no se puede aplicar (placa sin WebGL utilizable), se descubre igual y sigue sin botón", async () => {
  const win = ventana({ doble: { variante: "sinGl" }, cuadros: true });
  await montar(win, bloque(`archivo: ${C}`));
  const [fig] = figuras(win);
  await hasta(() => win.visores[0]?.orden.includes("draw"), "la placa queda pintada con el tema del bundle");
  await pausa(30);
  for (let i = 0; i < 3; i++) pasarCuadro(win);
  assert.equal(estado(fig), "listo");
  assert.equal(regionDe(fig).hasAttribute("aria-busy"), false);
  assert.equal(botones(win).length, 0);
  assert.equal(fig.querySelector("[role=status]"), null);
});

test("C4: si el visor no llega a montarse (sin WebGL2), la figura no queda en «cargando»: solo el aviso de hoy", async () => {
  const win = ventana();
  await montar(win, bloque(`archivo: ${C}`), falsoKicad({ webgl2: () => false }));
  const [fig] = figuras(win);
  assert.ok(fig.querySelector("[role=status]"));
  assert.equal(embedDe(fig), null);
  assert.notEqual(estado(fig), "cargando");
  assert.equal(fig.querySelector("[aria-busy]"), null);
});

test("C4: si la figura se retira antes de que cargue el visor, no hay errores ni atributos tardíos sobre el embed desconectado", async () => {
  const win = ventana({ doble: { retraso: 30 }, cuadros: true });
  const errores = [];
  const alRechazar = (e) => errores.push(e);
  process.on("unhandledRejection", alRechazar);
  try {
    await montar(win, bloque(`archivo: ${C}`));
    const [fig] = figuras(win);
    fig.remove();
    await pausa(150);
    for (let i = 0; i < 3; i++) pasarCuadro(win);
    assert.deepEqual(errores, []);
    assert.equal(fig.querySelectorAll("button").length, 0);
  } finally {
    process.off("unhandledRejection", alRechazar);
  }
});

// ---------- C5. Cambio en caliente ----------

test("C5: el botón «Fondo oscuro» cambia data-kicad-fondo de todas las figuras a la vez que el lienzo, sin volver a ocultar el visor", async () => {
  const win = ventana();
  await montar(win, UNO_Y_OTRO);
  await hasta(() => botones(win).length === 2 && figuras(win).every((f) => estado(f) === "listo"), "dos visores listos con botón");
  const estados = [];
  const obs = new win.MutationObserver((ms) => ms.forEach((m) => estados.push(m.target.getAttribute("data-kicad-estado"))));
  for (const fig of figuras(win)) obs.observe(fig, { attributes: true, attributeFilter: ["data-kicad-estado"] });
  botones(win)[1].click();
  assert.deepEqual(figuras(win).map(fondoDe), ["oscuro", "oscuro"], "el fondo de la región sigue al lienzo en el mismo clic");
  assert.equal(win.localStorage.getItem("vt:kicad-fondo"), "oscuro");
  botones(win)[0].click();
  assert.deepEqual(figuras(win).map(fondoDe), ["claro", "claro"]);
  await pausa(30);
  obs.disconnect();
  assert.deepEqual(estados, [], "alternar no pasa por «cargando»: no hay parpadeo al cambiar");
  assert.deepEqual(figuras(win).map(estado), ["listo", "listo"]);
});

test("C5: si un visor no se puede repintar al alternar, su figura conserva data-kicad-fondo (igual que su botón conserva aria-pressed)", async () => {
  const win = ventana();
  await montar(win, UNO_Y_OTRO);
  await hasta(() => botones(win).length === 2 && figuras(win).every((f) => estado(f) === "listo"), "dos visores listos con botón");
  const placa = win.visores.find((v) => v.pcb);
  placa.el.viewer.paint = () => {
    throw new Error("interno roto");
  };
  botones(win)[0].click();
  assert.deepEqual(figuras(win).map(fondoDe), ["oscuro", "claro"]);
  assert.deepEqual(botones(win).map((b) => b.getAttribute("aria-pressed")), ["true", "false"]);
});

// ---------- C6. Sin tocar el bundle y con los internos aislados ----------

test("C6: el bundle vendorizado no se modifica para esto y hardware-md.ts no escribe estilos ni HTML en línea", () => {
  const js = leer("public/vendor/kicanvas/kicanvas.js");
  assert.doesNotMatch(js, /data-kicad-|kicad-lienzo/);
  assert.match(js, /draw\(\)\{this\.viewport&&window\.requestAnimationFrame\(\(\)=>\{this\.on_draw\(\)/, "draw() del bundle sigue dibujando en el siguiente cuadro");
  const fuente = leer("src/lib/hardware-md.ts");
  assert.doesNotMatch(fuente, /innerHTML|insertAdjacentHTML|outerHTML|\.style\b|setAttribute\(\s*["']style["']|cssText/);
  assert.doesNotMatch(fuente, /update_theme|\.viewer\b|shadowRoot|clearColor/, "los internos de KiCanvas siguen en kicad-fondo.ts");
});
