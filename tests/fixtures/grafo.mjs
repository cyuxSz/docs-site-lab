// Monta RoboticsGraph en jsdom con el código real y Sigma sustituido por un doble (no hay WebGL). `fixture(url)` da el JSON de la
// vista; `ejecutar` recibe la interfaz y lo que hizo falta para probarla.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";

const bundle = build({
  entryPoints: [fileURLToPath(new URL("../../src/components/RoboticsGraph.tsx", import.meta.url))],
  bundle: true, platform: "node", format: "cjs", jsx: "automatic",
  external: ["react", "react/jsx-runtime"], loader: { ".css": "empty" }, write: false,
  plugins: [{
    name: "sin-webgl",
    setup(api) {
      api.onResolve({ filter: /^sigma$/ }, () => ({ path: "sigma", namespace: "stub" }));
      api.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
        contents: `export default class {
          graphToViewport(p) { return p; } on() {} kill() {} resize() {} refresh() {} setSetting() {} setCustomBBox() {}
          getCamera() { return { setState(c) { window.camara = c; }, getState() { return { x: 0.5, y: 0.5, ratio: 1 }; }, on() {}, off() {}, animate(c) { window.animaciones?.push(c); }, animatedZoom() {}, animatedUnzoom() {}, animatedReset() {} }; }
          getNodeDisplayData() { return window.animaciones ? { x: 900, y: 900, size: 5 } : null; }
          getDimensions() { return { width: 600, height: 400 }; }
          framedGraphToViewport(p) { return p; }
          viewportToFramedGraph(p) { return p; }
          scaleSize(n) { return n; }
        }`,
      }));
    },
  }],
});

export async function conGrafo(search, props, ejecutar, fixture) {
  const { outputFiles } = await bundle;
  const mod = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
  const win = new JSDOM('<main id="app"></main>', { url: "https://docs.example/uuv/grafo/" + search }).window;
  win.document.documentElement.dataset.cuentaLectura = "ana";
  win.HTMLCanvasElement.prototype.getContext = () => null;
  const frames = new Map();
  let frameId = 0;
  const requests = [];
  const copiados = [];
  Object.defineProperty(win.navigator, "clipboard", { value: { writeText: async (url) => { copiados.push(url); } } });
  const globals = {
    window: win, document: win.document, location: win.location, history: win.history, navigator: win.navigator,
    localStorage: win.localStorage, MutationObserver: win.MutationObserver, CustomEvent: win.CustomEvent,
    HTMLElement: win.HTMLElement, Element: win.Element, innerWidth: 700, innerHeight: 800, devicePixelRatio: 1,
    matchMedia: (query) => ({ matches: query.includes("reduced-motion") }),
    requestAnimationFrame: (callback) => { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame: (id) => frames.delete(id),
    getComputedStyle: win.getComputedStyle.bind(win),
    IntersectionObserver: class { observe() {} disconnect() {} },
    fetch: async (url) => {
      requests.push(url);
      return { ok: true, json: async () => fixture(url) };
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const prev = Object.fromEntries(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, val] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value: val, configurable: true, writable: true });
  }
  const { createRoot } = await import("react-dom/client");
  const app = win.document.querySelector("#app");
  const root = createRoot(app);
  const click = (el) => act(async () => el.click());
  const pintar = () => act(async () => {
    const pendientes = [...frames.values()];
    frames.clear();
    for (const callback of pendientes) callback(1000);
  });
  let montaje = 0;
  const montar = (cambios = {}) => act(async () => root.render(createElement(mod.exports.default, {
    projectId: "uuv", ...props, ...cambios, key: ++montaje,
  })));
  const raices = [root];
  // Otra instancia de la interfaz con el mismo almacenamiento; el <form> aísla su grupo de radios.
  const otraPestana = async () => {
    const otra = win.document.body.appendChild(win.document.createElement("form"));
    raices.push(createRoot(otra));
    await act(async () => raices.at(-1).render(createElement(mod.exports.default, { projectId: "uuv", ...props })));
    return otra;
  };
  try {
    await montar();
    await ejecutar({ app, win, click, pintar, requests, copiados, montar, otraPestana });
  } finally {
    try { await act(async () => { for (const r of raices) r.unmount(); }); }
    finally {
      for (const [key, desc] of Object.entries(prev)) {
        if (desc) Object.defineProperty(globalThis, key, desc);
        else delete globalThis[key];
      }
      win.close();
    }
  }
}
