// Lote diag-flujo-animado, correcciones de revisión: figura enfocable, icono sin relleno, contraste del borde y ancho de caja.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const { parsearFlujo, construirFlujo } = await import("../src/lib/flujo.ts");
const { crearRenderizador, montarVisores } = await import("../src/lib/hardware-md.ts");
const { vistaBloque } = await import("../src/lib/editor-visual.ts");
const ventana = () => new JSDOM('<!doctype html><html><body><article></article></body></html>', { url: "https://docs.example/uuv/electronica/" }).window;

test("figura del diagrama: enfocable con teclado, región con nombre (lectura, vista previa y editor visual); el respaldo no cambia", async () => {
  const comprobar = (fig, donde) => {
    assert.equal(fig.getAttribute("tabindex"), "0", donde);
    assert.equal(fig.getAttribute("role"), "region", donde);
    assert.equal(fig.getAttribute("aria-label"), "Diagrama de flujo", donde);
  };
  for (const vistaPrevia of [false, true]) {
    const win = ventana();
    const md = "```flujo\nA -> B\n```\n\n```flujo\nno parsea\n```\n";
    const destino = win.document.querySelector("article");
    destino.replaceChildren(crearRenderizador(win, { proyecto: "uuv" }).fragmento(md));
    await montarVisores(destino, md, { proyecto: "uuv", slug: "electronica", vistaPrevia, descargar() {} });
    comprobar(destino.querySelector("figure.hw-flujo"), `montarVisores (vistaPrevia=${vistaPrevia})`);
    assert.equal(destino.querySelectorAll("figure").length, 1, "el que no parsea sigue siendo código, sin figura");
    assert.equal(destino.querySelector("pre > code.language-flujo")?.textContent.trim(), "no parsea");
  }
  const win = ventana();
  comprobar(vistaBloque((m) => m, "flujo", "A -> B", { editable: true, doc: win.document }), "vistaBloque");
  assert.equal(vistaBloque((m) => m, "flujo", "no parsea", { editable: true, doc: win.document }), null);
});

test("flujo.css: foco visible de la figura con tokens y borde de caja con más contraste (con el trazo --line de respaldo)", () => {
  const css = leer("src/styles/flujo.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\.hw-flujo:focus-visible\s*\{[^{}]*outline:\s*2px\s+solid\s+var\(--accent\)[^{}]*outline-offset:\s*2px/);
  assert.match(css, /\.flujo-caja\s+rect[^{}]*\{[^{}]*stroke:\s*color-mix\(in srgb,\s*var\(--line\)\s*45%,\s*var\(--text\)\)/);
  assert.match(css, /\.flujo-caja\s+rect[^{}]*\{[^{}]*stroke:\s*var\(--line\)/, "respaldo para navegadores sin color-mix");
});

test("icono del menú «/»: cada forma de dibujo lleva fill=\"none\" (Crepe rellena los svg de la lista por CSS)", () => {
  const fuente = leer("src/lib/editor-visual-crepe.ts");
  const icono = /const ICONO_FLUJO = '([^']*)'/.exec(fuente)?.[1];
  assert.ok(icono, "ICONO_FLUJO");
  const formas = icono.match(/<(rect|path|circle|line|polyline|polygon|ellipse)\b[^>]*>/g) ?? [];
  assert.ok(formas.length >= 3);
  for (const f of formas) assert.match(f, /\sfill="none"/, f);
});

test("ancho de caja: 9 px por carácter (28 caracteres, al menos 280) y el caso grande sigue cabiendo en la columna", () => {
  const doc = ventana().document;
  const svg = construirFlujo(doc, parsearFlujo(`${"W".repeat(28)} -> B`));
  const w = +svg.querySelector("g.flujo-caja rect").getAttribute("width");
  assert.ok(w >= 280 && w <= 320, `ancho ${w}`);
  const grande = construirFlujo(doc, parsearFlujo("Sensor -> Jetson: datos\nJetson -> Motores, Luces, Radio\nRadio -> Estación: telemetría"));
  assert.ok(+grande.getAttribute("viewBox").split(" ")[2] <= 680);
});
