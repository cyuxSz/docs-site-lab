import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";

function loadPreview() {
  const { outputFiles } = buildSync({
    entryPoints: [fileURLToPath(new URL("../src/components/U5CircuitPreview.tsx", import.meta.url))],
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["react"],
    loader: { ".css": "empty" },
    write: false,
  });
  const mod = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
  return mod.exports.default;
}

const nodes = [
  { id: "driver", label: "Control", group: "control" },
  { id: "vision", label: "Visión", group: "percepcion" },
  { id: "solo", label: "Sin conexiones", group: "externo" },
];

async function withPreview(props, check) {
  const Preview = loadPreview();
  const dom = new JSDOM('<main id="app"></main>', { pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = await import("react-dom/client");
  const app = document.querySelector("#app");
  const root = createRoot(app);
  try {
    await act(async () => root.render(createElement(Preview, { nodes, onSelect: () => {}, ...props })));
    await check(app, dom.window);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    delete globalThis.document;
    delete globalThis.window;
  }
}

const list = (app) => app.querySelector('ol[aria-label="Conexiones dirigidas"]');
const click = (button) => act(async () => button.click());
const findButton = (app, title) => [...app.querySelectorAll("button")].find((button) => button.textContent.trim() === title);

test("solo dibuja conexiones con extremos existentes, en el sentido y con la señal que trae ROS", async () => {
  const picked = [];
  await withPreview({
    onSelect: (id) => picked.push(id),
    edges: [
      { source: "driver", target: "vision", label: "/cmd", kind: "flow" },
      { source: "driver", target: "vision", label: "/estado", kind: "flow" },
      { source: "vision", target: "driver", label: "   ", kind: "flow" },
      { source: "ghost", target: "driver", label: "/fantasma", kind: "flow" },
      { source: "driver", target: "ghost", label: "/sin_destino", kind: "flow" },
    ],
  }, async (app) => {
    const [first, second, third] = list(app).children;
    assert.equal(list(app).children.length, 3);
    const tablero = app.querySelector(".u5-circuit-board");
    assert.equal(tablero.querySelectorAll("svg").length, 1);
    assert.equal(tablero.querySelectorAll(".u5-circuit-wire").length, 3);
    assert.equal(tablero.querySelectorAll(".u5-punto-nodo").length, 2);
    await act(async () => tablero.querySelector("button").focus());
    assert.equal(tablero.querySelectorAll("[data-resaltada]").length, 3);
    assert.deepEqual([...first.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")), [
      "Origen: Control, ver detalles", "Destino: Visión, ver detalles",
    ]);
    assert.match(first.textContent, /\/cmd/);
    assert.match(second.textContent, /\/estado/);
    assert.equal(third.querySelectorAll("code").length, 0);
    assert.equal(third.querySelector("button").getAttribute("aria-label"), "Origen: Visión, ver detalles");
    assert.doesNotMatch(app.textContent, /fantasma|sin_destino|Sin conexiones/);
    assert.match(app.textContent, /No es un esquema eléctrico/);
    assert.ok([...app.querySelectorAll("svg")].every((svg) => svg.getAttribute("aria-hidden") === "true"));
    await click(first.querySelector("button"));
    await click(first.querySelectorAll("button")[1]);
    assert.deepEqual(picked, ["driver", "vision"]);
  });
});

test("puede explorar listas grandes por página o buscar sin acentos y obtener un estado sin coincidencias", async () => {
  const edges = Array.from({ length: 44 }, (_, i) => ({
    source: "driver", target: "vision", label: "/sensor" + i, kind: "flow",
  }));
  await withPreview({ edges: [...edges, { source: "vision", target: "solo", label: "/última", kind: "flow" }] }, async (app, win) => {
    assert.ok(list(app).children.length > 1 && list(app).children.length < 20);
    assert.match(app.querySelector('[role="status"]').textContent, /de 45/);
    await click(findButton(app, "Siguiente"));
    assert.equal(list(app).firstElementChild.querySelector("code").textContent, "/sensor6");
    assert.match(app.querySelector('[role="status"]').textContent, /^Conexiones 7–12 de 45$/);

    const input = app.querySelector('input[type="search"]');
    assert.match(input.labels[0].textContent, /Buscar conexiones/);
    const type = (value) => act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value").set.call(input, value);
      input.dispatchEvent(new win.Event("input", { bubbles: true }));
    });
    await type(" ultima ");
    assert.equal(list(app).children.length, 1);
    assert.match(list(app).textContent, /\/última/);
    await type("no existe");
    assert.equal(list(app), null);
    assert.match(app.querySelector('[role="status"]').textContent, /No hay coincidencias/);
    await type("");
    assert.match(list(app).firstElementChild.textContent, /\/sensor0/);
  });
});

test("una vista sin aristas válidas explica el estado vacío sin presentar controles inertes", async () => {
  await withPreview({ edges: [{ source: "ghost", target: "driver", kind: "flow" }] }, async (app) => {
    assert.match(app.querySelector('[role="status"]').textContent, /No hay conexiones ROS/);
    assert.equal(app.querySelector("input, button, ol"), null);
  });
});