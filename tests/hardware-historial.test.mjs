// Historial del editor de hardware: la lista que llega tarde no se pinta sobre otra página.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

test("historial: si se abre otra página mientras carga, no se ofrecen las versiones de la anterior", async (t) => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../src/scripts/hardware-historial.ts", import.meta.url))],
    bundle: true, write: false, format: "iife", globalName: "historial", platform: "browser",
  });
  const w = new JSDOM(
    "<details data-hw-historial><p data-hw-historial-estado></p><ul data-hw-revisiones></ul></details><dialog id='hw-version'><h2 id='hw-version-titulo'></h2>" +
      ["nota", "lectura", "dif", "error"].map((x) => `<div data-hw-version-${x}></div>`).join("") +
      ["ver", "comparar", "restaurar"].map((x) => `<button data-hw-version-${x}></button>`).join("") + "<button data-hw-no></button></dialog>",
    { runScripts: "outside-only" },
  ).window;
  t.after(() => w.close());
  w.eval(outputFiles[0].text + ";window.historial = historial;");
  let pagina = { slug: "a", version: 2 };
  const respuestas = {};
  const nada = () => {};
  const { cargarHistorial } = w.historial.conectarHistorial({
    senal: new w.AbortController().signal, msg: () => "error", paginaActual: () => pagina, estaEditando: () => false, esEditable: () => true,
    api: (_m, { query }) => new Promise((r) => (respuestas[query.pagina] = (autor) => r({ status: 200, json: { revisiones: [{ n: 0, titulo: "T", autor, actualizado: "2026-12-03T00:00:00Z", version: 1 }] } }))),
    pintarMd: async () => true, mostrarEstado: nada, mostrarError: nada, alRestaurar: async () => {}, anularPintura: nada,
  });
  const lista = () => w.document.querySelector("[data-hw-revisiones]").textContent;
  const vieja = cargarHistorial();
  pagina = { slug: "b", version: 5 };
  const nueva = cargarHistorial();
  respuestas.b("bea");
  await nueva;
  respuestas.a("ana");
  await vieja;
  assert.match(lista(), /bea/);
  assert.doesNotMatch(lista(), /ana/);
  // La misma página, guardada mientras cargaba: vale la última consulta.
  const antes = cargarHistorial();
  const responderAntes = respuestas.b;
  const despues = cargarHistorial();
  respuestas.b("después de guardar");
  await despues;
  responderAntes("antes de guardar");
  await antes;
  assert.match(lista(), /después de guardar/);
});
