import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";

test("Mapa por secciones: el plan en comparación solo conecta nodos que comparten configuración", async (t) => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../src/components/RoboticsGraph.tsx", import.meta.url))],
    bundle: true, platform: "node", format: "cjs", jsx: "automatic",
    external: ["react", "react/jsx-runtime"], loader: { ".css": "empty" }, write: false,
    plugins: [{
      name: "sin-webgl",
      setup(api) {
        api.onResolve({ filter: /^sigma$/ }, () => ({ path: "sigma", namespace: "stub" }));
        api.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: "export default class { graphToViewport(p) { return p; } on() {} kill() {} resize() {} refresh() {} setSetting() {} setCustomBBox() {} getCamera(){ return {setState(){}, on(){}, off(){}}; } }",
        }));
      },
    }],
  });
  const mod = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
  const dom = new JSDOM('<main id="app"></main>', {
    url: "https://docs.example/uuv/grafo/?config=all&comparar=a,b",
    pretendToBeVisual: true,
  });
  t.after(() => dom.window.close());
  const win = dom.window;
  win.HTMLCanvasElement.prototype.getContext = () => null;
  const globals = {
    window: win, document: win.document, location: win.location, history: win.history,
    localStorage: win.localStorage, MutationObserver: win.MutationObserver,
    HTMLElement: win.HTMLElement, Element: win.Element, innerWidth: 700, innerHeight: 800, devicePixelRatio: 1,
    matchMedia: (query) => ({ matches: query.includes("reduced-motion") }),
    requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
    getComputedStyle: win.getComputedStyle.bind(win),
    IntersectionObserver: class { observe() {} disconnect() {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const node = (id, group, configs) => ({ id, label: id, group, configs, kind: "node", status: "en_uso", x: 1, y: 1, size: 5 });
  const edge = (source, target) => ({ source, target, kind: "plan", label: null });
  const data = {
    view: "ros", title: "UUV", nodes: [node("Origen A", "origen", ["a"]), node("Solo B", "otro", ["b"]), node("Ambas", "comun", ["a", "b"])],
    edges: [], flowEdges: [], planFlowEdges: [edge("Origen A", "Solo B"), edge("Origen A", "Ambas")],
    groups: [{ id: "origen", label: "Origen", color: "#111" }, { id: "otro", label: "Destino exclusivo B", color: "#222" }, { id: "comun", label: "Destino compartido", color: "#333" }],
    configs: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
  };
  const requests = [];
  globals.fetch = async (url) => {
    requests.push(url);
    assert.equal(url, "/uuv/ros.json");
    return { ok: true, json: async () => data };
  };
  const prev = Object.fromEntries(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, val] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value: val, configurable: true, writable: true });
  }
  const { createRoot } = await import("react-dom/client");
  const app = win.document.querySelector("#app");
  const root = createRoot(app);
  const click = (el) => act(async () => el.click());
  const menu = () => app.querySelector('button[aria-haspopup="menu"][aria-controls="rg-menu-vista-uuv"]');
  const plan = () => [...app.querySelectorAll('[role="menuitemcheckbox"]')].find((el) => el.textContent.startsWith("Mostrar plan"));
  const destinos = () => [...app.querySelectorAll(".u5-map-links > li")].map((item) => item.textContent);
  try {
    await act(async () => root.render(createElement(mod.exports.default, {
      projectId: "uuv", views: [{ id: "ros", label: "Nodos ROS", url: "/uuv/ros.json" }], mapasV02: true,
    })));
    assert.deepEqual(requests, ["/uuv/ros.json"]);
    assert.ok(app.querySelector(".rg-comparar"), "el enlace abrió la comparación");
    assert.deepEqual(destinos(), []);
    assert.ok(menu(), "menú Vista");
    await click(menu());
    await click(plan());
    assert.deepEqual(destinos().map((d) => [d.includes("Destino compartido"), d.includes("prevista")]), [[true, true]]);
    await click([...app.querySelectorAll("button")].find((el) => el.textContent.trim() === "Salir de comparar"));
    assert.equal(destinos().length, 2, "fuera de comparación siguen visibles ambas conexiones previstas");
  } finally {
    try { await act(async () => root.unmount()); }
    finally {
      for (const [key, desc] of Object.entries(prev)) {
        if (desc) Object.defineProperty(globalThis, key, desc);
        else delete globalThis[key];
      }
    }
  }
});
