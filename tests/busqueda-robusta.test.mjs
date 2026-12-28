// El buscador con páginas pesadas y cuando Pagefind no carga.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";
import { extraerCodigosTecnicos } from "../src/lib/busqueda-exacta.ts";
import { hallarCodigo } from "../src/lib/codigos-hardware.ts";

test("un texto largo sin espacios en un bloque de código no frena la búsqueda de códigos", () => {
  // Antes el tiempo crecía al cuadrado: decenas de segundos con el tamaño máximo de una página (200 KB).
  const md = `# Placa\n\nuuv_control\n\n\`\`\`\n${"iVBORw0KGgoAAA".repeat(14000)}\n\`\`\``;
  const inicio = performance.now();
  assert.equal(hallarCodigo("Placa", md, "uuv_cont")?.codigo, "uuv_control");
  assert.ok(performance.now() - inicio < 5000, "tarda demasiado");
});

test("la ruta de una URL sigue sin ser un tópico, también con esquemas largos", () => {
  for (const url of ["https://docs.example/uuv/pose", "https://docs.example/a_(b_(c))?t=/cmd_vel", "git+ssh://host/uuv/pose", `${"a".repeat(60)}://host/uuv/pose`]) {
    assert.deepEqual(extraerCodigosTecnicos(url).filter((c) => c.startsWith("/")), [], url);
  }
});

test("si Pagefind no carga y hay red, el buscador lo dice", async (t) => {
  const js = buildSync({ entryPoints: [fileURLToPath(new URL("../src/scripts/busqueda.ts", import.meta.url))], bundle: true, platform: "browser", format: "iife", write: false }).outputFiles[0].text;
  const { window: w } = new JSDOM(
    `<!doctype html><body><button data-search-open></button><dialog id="search"><button data-search-close></button><input data-busqueda-provisional><div id="pagefind"></div>
     <p data-busqueda-aviso></p><section data-busqueda-hw hidden><p data-busqueda-hw-estado></p><ul data-busqueda-hw-lista></ul></section></dialog></body>`,
    { url: "https://docs.ejemplo/", runScripts: "outside-only", pretendToBeVisual: true },
  );
  t.after(() => w.close());
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.fetch = async () => ({ ok: true, json: async () => ({ resultados: [] }) });
  w.eval(js);
  const d = w.document;
  d.querySelector("[data-search-open]").click();
  d.querySelector('script[src="/pagefind/pagefind-ui.js"]').dispatchEvent(new w.Event("error"));
  const campo = d.querySelector("[data-busqueda-provisional]");
  campo.value = "bomba";
  campo.dispatchEvent(new w.Event("input", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 600));
  const aviso = d.querySelector("[data-busqueda-aviso]");
  assert.match(aviso.textContent, /Recarga la página/);

  // Al reabrir se reintenta: si ahora carga, el aviso se va; si vuelve a fallar, sale sin tocar la consulta.
  const intento = (evento) => {
    d.querySelector("[data-search-open]").click();
    [...d.querySelectorAll('script[src="/pagefind/pagefind-ui.js"]')].at(-1).dispatchEvent(new w.Event(evento));
    return new Promise((r) => setTimeout(r, 600));
  };
  aviso.textContent = "";
  await intento("error");
  assert.match(aviso.textContent, /Recarga la página/);
  w.PagefindUI = class { triggerSearch() {} };
  await intento("load");
  assert.equal(aviso.textContent, "");
});

test("los segmentos de muchas rutas se descartan sin volver al comienzo por cada código", () => {
  const n = 500;
  let visitas = 0;
  const original = Array.prototype.some;
  let codigos;
  try {
    // Contamos comparaciones de intervalos para no depender de la velocidad del equipo.
    Array.prototype.some = function (fn, receptor) {
      if (typeof this[0]?.inicio !== "number") return original.call(this, fn, receptor);
      return original.call(this, (...args) => (++visitas, fn.apply(receptor, args)));
    };
    codigos = extraerCodigosTecnicos("/x/uuv_control ".repeat(n) + "0x1F motor_prueba");
  } finally {
    Array.prototype.some = original;
  }
  assert.deepEqual(codigos, ["/x/uuv_control", "0x1F", "motor_prueba"]);
  assert.ok(visitas < 10 * n);
});
