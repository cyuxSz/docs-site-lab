import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { claveDeCuenta } from "../src/lib/cuenta-lectura.ts";
import * as V from "../src/lib/vistas.ts";
import { comprobarDosPestanas } from "../tools/smoke-v01-navegador.mjs";

const { leerVistas } = V;
const claveVistas = (p) => claveDeCuenta("ana", V.claveVistas(p));
const claveRamasVistas = (p) => claveDeCuenta("ana", V.claveRamasVistas(p));

const bundle = build({
  entryPoints: [fileURLToPath(new URL("../src/components/RoboticsGraph.tsx", import.meta.url))],
  bundle: true, platform: "node", format: "cjs", jsx: "automatic",
  external: ["react", "react/jsx-runtime"], loader: { ".css": "empty" }, write: false,
  plugins: [{
    name: "sin-webgl",
    setup(api) {
      api.onResolve({ filter: /^sigma$/ }, () => ({ path: "sigma", namespace: "stub" }));
      api.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
        contents: `export default class {
          graphToViewport(p) { return p; } on() {} kill() {} resize() {} refresh() {} setSetting() {} setCustomBBox() {}
          getCamera() { return { setState() {}, getState() { return { x: 0.5, y: 0.5, ratio: 1 }; }, on() {}, off() {}, animate() {} }; }
          getNodeDisplayData() { return null; }
        }`,
      }));
    },
  }],
});

const reglas = [{ id: "actual", label: "Actual" }, { id: "anterior", label: "Anterior", legado: true }];
const vistas = [{ id: "ros", label: "Nodos ROS", url: "/uuv/ros.json" }];
const ramas = [
  { id: "a", etiqueta: "A", principal: true, url: vistas[0].url },
  { id: "b", etiqueta: "B", principal: false, url: "/uuv/ros-b.json" },
];
const plan = { source: "regular", target: "previsto", kind: "plan" };
const nodos = [
  { id: "regular", label: "Regular", kind: "node", group: "grupo", configs: ["actual", "anterior"], status: "en_uso", x: 1, y: 1, size: 5 },
  { id: "previsto", label: "Previsto", kind: "node", group: "grupo", configs: [], soloPlan: true, x: 2, y: 2, size: 5 },
];
const data = (title) => ({
  view: "ros", title, nodes: nodos, edges: [], flowEdges: [], planFlowEdges: [plan],
  groups: [{ id: "grupo", label: "Grupo", color: "#333" }], configs: reglas,
});

async function conGrafo(search, props, ejecutar, fixture = data) {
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
    projectId: "uuv", views: vistas, ...props, ...cambios, key: ++montaje,
  })));
  const raices = [root];
  // Otra instancia de la interfaz con el mismo almacenamiento; el <form> aísla su grupo de radios.
  const otraPestana = async () => {
    const otra = win.document.body.appendChild(win.document.createElement("form"));
    raices.push(createRoot(otra));
    await act(async () => raices.at(-1).render(createElement(mod.exports.default, { projectId: "uuv", views: vistas, ...props })));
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

test("el detalle devuelve el foco al disparador conectado y al grafo si ya desapareció", async () => {
  await conGrafo("?config=all", { mapasV02: true }, async ({ app, win, click, pintar }) => {
    const activo = () => win.document.activeElement;
    const boton = (selector) => app.querySelector(selector);
    const abrir = async () => {
      const origen = boton(".u5-map-nodes button");
      origen.closest("details").open = true;
      origen.focus();
      await click(origen);
      await pintar();
      assert.ok(activo() === boton('.rg-drawer button[aria-label="Cerrar"]'), "abrir enfoca el botón de cierre");
      return origen;
    };
    const cerrar = () => boton('.rg-drawer button[aria-label="Cerrar"]');
    const original = await abrir();
    await click(cerrar());
    assert.ok(activo() === original, "regresa al disparador conectado");

    for (const accion of ["botón", "Escape"]) {
      const anterior = await abrir();
      await click(boton(".u5-map-switch button:last-child"));
      assert.equal(anterior.isConnected, false);
      assert.ok(cerrar(), "cambiar formato no cierra el detalle");
      if (accion === "botón") await click(cerrar());
      else await act(async () => cerrar().dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
      assert.ok(!cerrar(), "el detalle se cierra");
      assert.ok(activo() === boton("#grafo-interactivo"), "recupera el foco con " + accion);
      await click(boton(".u5-map-switch button:first-child"));
    }
  });
});

test("el plan de un enlace inicial no pisa la configuración y el plan elegidos al cambiar de rama", async () => {
  await conGrafo("?rama=a&config=anterior&node=previsto", { ramas }, async ({ app, win, click, requests }) => {
    const vista = () => app.querySelector('button[aria-controls="rg-menu-vista-uuv"]');
    const controlPlan = () => [...app.querySelectorAll('[role="menuitemcheckbox"]')].find((el) => el.textContent.startsWith("Mostrar plan"));
    const configuracion = () => app.querySelector(".rg-field select");
    assert.equal(configuracion().value, "all", "el enlace al nodo previsto abandona la configuración legada al cargar");
    assert.ok(app.querySelector('.rg-drawer[aria-label="Detalle de Previsto"]'));
    await click(vista());
    assert.equal(controlPlan().getAttribute("aria-checked"), "true");
    await click(controlPlan());
    await act(async () => {
      configuracion().value = "actual";
      configuracion().dispatchEvent(new win.Event("change", { bubbles: true }));
    });
    assert.equal(configuracion().value, "actual");
    await click(app.querySelector('input[name="rg-rama-uuv"][value="b"]'));
    assert.deepEqual(requests, ["/uuv/ros.json", "/uuv/ros-b.json"]);
    if (!controlPlan()) await click(vista());
    assert.equal(configuracion().value, "actual", "no restaura el valor del enlace inicial al cambiar de rama");
    assert.equal(controlPlan().getAttribute("aria-checked"), "false", "respeta el plan apagado manualmente");
  });
});

test("copiar un enlace ROS explicita la rama principal aunque no haya selector", async (t) => {
  await conGrafo("?config=actual&node=regular#grafo-interactivo", { ramas: [], principalId: "a" },
    async ({ app, win, click, copiados }) => {
      assert.ok(!app.querySelector(".rama-selector"));
      const antes = win.location.href;
      const copiar = [...app.querySelectorAll(".rg-drawer button")]
        .find((b) => b.textContent === "Copiar enlace a este nodo");
      assert.ok(copiar);
      t.mock.timers.enable({ apis: ["setTimeout"] });
      await click(copiar);
      await act(async () => t.mock.timers.tick(2500));
      assert.equal(copiados.length, 1);
      const compartido = new URL(copiados[0]);
      assert.equal(compartido.searchParams.get("rama"), "a");
      assert.equal(compartido.searchParams.get("node"), "regular");
      assert.equal(compartido.searchParams.get("config"), "actual");
      assert.equal(compartido.hash, "#grafo-interactivo");
      assert.equal(win.location.href, antes, "copiar no reescribe la URL actual");
      assert.equal(win.localStorage.getItem("rama-codigo:uuv"), null, "copiar no guarda una preferencia");
    });
});

test("una vista ROS nueva identifica la principal sin selector y una vista antigua sigue la principal publicada", async () => {
  await conGrafo("?config=actual", { ramas: [], principalId: "a" }, async ({ app, win, click, requests, montar }) => {
    const canon = claveVistas("uuv");
    const lateral = claveRamasVistas("uuv");
    const antigua = { id: "antigua", nombre: "Antigua", creada: 1, estado: {
      vista: "ros", config: "all", seccion: null, legado: false, plan: false, ocultos: [], nodo: null,
    } };
    win.localStorage.setItem(canon, JSON.stringify([antigua]));
    await montar();
    assert.ok(!app.querySelector(".rama-selector"), "solo se publica la principal");
    assert.equal(win.localStorage.getItem(lateral), null);
    const menu = () => app.querySelector('button[aria-controls="rg-menu-vistas-uuv"]');
    await click(menu());
    await click(app.querySelector(".rg-vistas .rg-menu-panel > button"));
    const nombre = app.querySelector(".rg-vistas-form input");
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value").set.call(nombre, "Nueva");
      nombre.dispatchEvent(new win.Event("input", { bubbles: true }));
    });
    await click(app.querySelector('.rg-vistas-form button[type="submit"]'));
    assert.equal(app.querySelector(".rg-vistas-aviso").textContent, "Vista guardada");
    const [previa, nueva] = leerVistas(win.localStorage.getItem(canon), win.localStorage.getItem(lateral));
    assert.equal(nueva.estado.rama, "a");
    assert.ok(!Object.hasOwn(previa.estado, "rama"), "no inventa metadatos para la vista anterior");
    assert.deepEqual(JSON.parse(win.localStorage.getItem(lateral)), [[nueva.id, nueva.creada, "a"]]);

    await montar({ principalId: "b", ramas: [
      { ...ramas[1], principal: true, url: vistas[0].url },
      { ...ramas[0], principal: false, url: "/uuv/ros-a.json" },
    ] });
    const aplicar = async (nombre) => {
      await click(menu());
      await click([...app.querySelectorAll(".rg-vistas-nombre")].find((b) => b.textContent === nombre));
    };
    assert.equal(requests.at(-1), "/uuv/ros.json", "B pasó a ser la principal");
    await aplicar("Nueva");
    assert.equal(requests.at(-1), "/uuv/ros-a.json", "la vista nueva conserva la rama A");
    await aplicar("Antigua");
    assert.equal(requests.at(-1), "/uuv/ros.json", "la vista sin rama conserva el comportamiento anterior");
  });
});

const avisoRetirado = (app) => [...app.querySelectorAll(".rama-aviso")]
  .some((el) => el.textContent.includes("La rama de este enlace no está disponible"));
const botonVistas = (app) => app.querySelector('button[aria-controls="rg-menu-vistas-uuv"]');
const prefRama = "rama-codigo:uuv";
const vistaAnterior = { id: "anclada", nombre: "Anclada en A", creada: 1, estado: {
  vista: "ros", rama: "a", config: "actual", seccion: null, legado: false, sinUso: false, plan: false, ocultos: [], nodo: "regular",
} };

test("Todo el repo explícito no inicia el recorrido; el enlace sin config conserva la introducción", async () => {
  const conRecorrido = (url) => ({ ...data(url), tour: [{ node: "regular", text: "Paso sintético" }] });
  await conGrafo("?config=all", {}, ({ app }) => {
    assert.equal(app.querySelector(".rg-field select").value, "all");
    assert.ok(!app.querySelector(".rg-tour"), "config=all no abre el recorrido");
  }, conRecorrido);
  await conGrafo("", {}, ({ app }) => {
    assert.equal(app.querySelector(".rg-field select").value, "actual");
    assert.ok(app.querySelector(".rg-tour"), "se conserva la introducción por defecto");
  }, conRecorrido);
});

test("al activar la rama ya marcada se abandona el contexto retirado sin resucitar nodos", async () => {
  await conGrafo("?rama=retirada&node=regular&config=anterior&extra=1#grafo-interactivo", { ramas },
    async ({ app, win, click, montar }) => {
      win.localStorage.setItem(prefRama, "b");
      await montar();
      assert.ok(avisoRetirado(app));
      assert.ok(!app.querySelector(".rg-drawer"));
      assert.equal(win.localStorage.getItem(prefRama), "b", "la entrada neutral no cambia la preferencia");
      const principal = app.querySelector(".rama-selector input:checked");
      assert.equal(principal.value, "a");
      await click(principal);
      const q = new URLSearchParams(win.location.search);
      assert.ok(!avisoRetirado(app));
      assert.equal(q.get("rama"), null);
      assert.equal(q.get("node"), null);
      assert.equal(q.get("config"), "all");
      assert.equal(q.get("extra"), "1");
      assert.equal(win.location.hash, "#grafo-interactivo");
      assert.equal(win.localStorage.getItem(prefRama), "a", "el clic sí es deliberado");
    });
});

test("aplicar una vista de la principal confirma una rama retirada, con y sin selector", async () => {
  for (const opciones of [ramas, []]) {
    await conGrafo("?rama=retirada&node=regular&config=anterior&extra=1", { ramas: opciones, principalId: "a" },
      async ({ app, win, click, montar, requests }) => {
        win.localStorage.setItem(claveVistas("uuv"), JSON.stringify([vistaAnterior]));
        await montar();
        assert.ok(avisoRetirado(app));
        assert.ok(!app.querySelector(".rg-drawer"));
        await click(botonVistas(app));
        await click(app.querySelector(".rg-vistas-nombre"));
        const q = new URLSearchParams(win.location.search);
        assert.ok(!avisoRetirado(app));
        assert.equal(requests.at(-1), "/uuv/ros.json");
        assert.ok(app.querySelector('.rg-drawer[aria-label="Detalle de Regular"]'));
        assert.equal(q.get("rama"), null);
        assert.equal(q.get("config"), "actual");
        assert.equal(q.get("node"), "regular");
        assert.equal(q.get("extra"), "1");
      });
  }
});

const vistasWiki = [...vistas, { id: "paginas", label: "Páginas", url: "/uuv/paginas.json" }];
const fixtureWiki = (url) => url === vistasWiki[1].url ? {
  ...data(url), view: "paginas", configs: [],
  nodes: [{ ...nodos[0], id: "portada", label: "Portada", kind: "page", configs: [] }],
} : data(url);

test("la vista Páginas tolera un enlace antiguo con rama retirada y copia un enlace sin rama", async (t) => {
  await conGrafo("?vista=paginas&rama=retirada&node=portada#grafo-interactivo", { views: vistasWiki, ramas },
    async ({ app, win, click, copiados }) => {
      assert.ok(!avisoRetirado(app));
      assert.ok(app.querySelector('.rg-drawer[aria-label="Detalle de Portada"]'));
      assert.equal(new URLSearchParams(win.location.search).get("rama"), null);
      win.history.replaceState(null, "", "?vista=paginas&node=portada&rama=heredada#grafo-interactivo");
      const copiar = [...app.querySelectorAll(".rg-drawer button")].find((b) => b.textContent === "Copiar enlace a este nodo");
      t.mock.timers.enable({ apis: ["setTimeout"] });
      await click(copiar);
      await act(async () => t.mock.timers.tick(2500));
      assert.equal(copiados.length, 1);
      const url = new URL(copiados[0]);
      assert.equal(url.searchParams.get("rama"), null);
      assert.equal(url.searchParams.get("node"), "portada");
      assert.equal(url.searchParams.get("vista"), "paginas");
      assert.equal(url.hash, "#grafo-interactivo");
    }, fixtureWiki);
});

test("cambiar a Páginas y volver conserva un enlace ROS temporal sin sustituir la preferencia", async () => {
  await conGrafo("?rama=a&config=all", { views: vistasWiki, ramas }, async ({ app, win, click, montar, requests }) => {
    win.localStorage.setItem(prefRama, "b");
    await montar();
    const tab = (titulo) => [...app.querySelectorAll('[role="tab"]')].find((e) => e.textContent.trim() === titulo);
    assert.equal(requests.at(-1), "/uuv/ros.json");
    await click(tab("Páginas"));
    assert.equal(requests.at(-1), "/uuv/paginas.json");
    assert.equal(new URLSearchParams(win.location.search).get("rama"), null);
    await click(tab("Nodos ROS"));
    assert.equal(requests.at(-1), "/uuv/ros.json");
    assert.equal(new URLSearchParams(win.location.search).get("rama"), "a");
    assert.equal(win.localStorage.getItem(prefRama), "b");
  }, fixtureWiki);
});

test("volver de Páginas a un enlace ROS retirado restaura solo su rama y admite recarga", async () => {
  for (const opciones of [ramas, []]) {
    const search = "?rama=retirada&node=regular&config=anterior&q=buscar#grafo-interactivo";
    await conGrafo(search, { views: vistasWiki, ramas: opciones, principalId: "a" },
      async ({ app, win, click, montar, requests }) => {
        win.localStorage.setItem(prefRama, "b");
        await montar();
        const tab = (titulo) => [...app.querySelectorAll('[role="tab"]')].find((e) => e.textContent.trim() === titulo);
        const query = () => new URLSearchParams(win.location.search);
        assert.ok(avisoRetirado(app));
        assert.equal(win.location.search + win.location.hash, search);
        await click(tab("Páginas"));
        assert.ok(!avisoRetirado(app));
        assert.equal(requests.at(-1), "/uuv/paginas.json");
        assert.equal(query().get("vista"), "paginas");
        assert.equal(query().has("rama"), false);
        win.history.replaceState(null, "", win.location.pathname + win.location.search + "&node=portada" + win.location.hash);
        await click(tab("Nodos ROS"));
        assert.ok(avisoRetirado(app));
        assert.ok(!app.querySelector(".rg-drawer"));
        assert.equal(requests.at(-1), "/uuv/ros.json");
        assert.deepEqual([...query()], [["q", "buscar"], ["rama", "retirada"]]);
        assert.equal(win.location.hash, "#grafo-interactivo");
        assert.equal(win.localStorage.getItem(prefRama), "b");
        await montar();
        assert.ok(avisoRetirado(app), "al recargar se sigue en ROS con el mismo aviso");
        assert.equal(requests.at(-1), "/uuv/ros.json");
        assert.ok(!app.querySelector(".rg-drawer"));
      }, fixtureWiki);
  }
});

test("las vistas detectan una edición concurrente y recargan el menú sin pisarla", async () => {
  await conGrafo("?config=all", { ramas }, async ({ app, win, click, montar }) => {
    const clave = claveVistas("uuv");
    win.localStorage.setItem(clave, JSON.stringify([vistaAnterior]));
    await montar();
    const nueva = { ...vistaAnterior, nombre: "Renombrada en otra pestaña" };
    win.localStorage.setItem(clave, JSON.stringify([nueva]));
    await click(botonVistas(app));
    await click(app.querySelector('button[aria-label="Borrar Anclada en A"]'));
    assert.match(app.querySelector(".rg-vistas-aviso").textContent, /otra pestaña/);
    assert.equal(app.querySelector(".rg-vistas-nombre").textContent, nueva.nombre);
    assert.equal(JSON.parse(win.localStorage.getItem(clave))[0].nombre, nueva.nombre);
  });
});

for (const [modo, parametros, selector] of [
  ["comparar", "comparar=actual,anterior", ".rg-comparar"],
  ["camino", "desde=regular&hasta=previsto", ".rg-camino"],
]) {
  for (const [destino, url] of [["a", "/uuv/ros.json"], ["b", "/uuv/ros-b.json"]]) {
    test(`restaurar una vista en ${destino} sale del modo ${modo} y limpia su enlace`, async () => {
      await conGrafo(`?rama=a&config=all&${parametros}&extra=1#grafo-interactivo`, { ramas },
        async ({ app, win, click, montar, requests }) => {
          const guardada = { ...vistaAnterior, estado: { ...vistaAnterior.estado, rama: destino } };
          win.localStorage.setItem(claveVistas("uuv"), JSON.stringify([guardada]));
          await montar();
          assert.ok(app.querySelector(selector), "el modo estaba abierto en A");
          const n = requests.length;
          await click(botonVistas(app));
          await click(app.querySelector(".rg-vistas-nombre"));
          assert.deepEqual(requests.slice(n), destino === "a" ? [] : [url]);
          assert.ok(win.document.activeElement === botonVistas(app), "el menú cerrado devuelve el foco a Guardadas");
          assert.ok(!app.querySelector(selector), "la vista guardada no hereda el modo anterior");
          const q = new URLSearchParams(win.location.search);
          for (const k of ["comparar", "desde", "hasta"]) assert.equal(q.has(k), false, k);
          assert.equal(app.querySelector(".rg-field select").value, "actual");
          assert.ok(app.querySelector('.rg-drawer[aria-label="Detalle de Regular"]'));
          assert.equal(q.get("extra"), "1");
          assert.equal(win.location.hash, "#grafo-interactivo");
        });
    });
  }
}

for (const [modo, parametros] of [
  ["comparar", { comparar: "actual,anterior" }],
  ["camino", { desde: "regular", hasta: "previsto" }],
]) {
  test(`rechazar una vista de una rama retirada no cierra el modo ${modo}`, async () => {
    const busqueda = new URLSearchParams({ rama: "a", config: "all", ...parametros });
    await conGrafo(`?${busqueda}`, { ramas }, async ({ app, win, click, montar, requests }) => {
      const retirada = { ...vistaAnterior, estado: { ...vistaAnterior.estado, rama: "retirada" } };
      win.localStorage.setItem(claveVistas("uuv"), JSON.stringify([retirada]));
      await montar();
      const n = requests.length;
      await click(botonVistas(app));
      await click(app.querySelector(".rg-vistas-nombre"));
      assert.ok(app.querySelector(`.rg-${modo}`));
      const q = new URLSearchParams(win.location.search);
      for (const [clave, valor] of Object.entries(parametros)) assert.equal(q.get(clave), valor);
      assert.match(app.querySelector(".rg-vistas-aviso").textContent, /ya no está disponible/);
      assert.equal(requests.length, n);
    });
  });
}

for (const [comparacion, modo] of [["actual,anterior", "comparar"], ["actual,inexistente", "camino"]]) {
  test(`restaurar limpia un enlace con ambos modos que abrió ${modo}`, async () => {
    const consulta = `?rama=a&config=all&comparar=${comparacion}&desde=regular&hasta=previsto&extra=1#grafo-interactivo`;
    await conGrafo(consulta, { ramas }, async ({ app, win, click, montar, requests }) => {
      const guardada = { ...vistaAnterior, estado: { ...vistaAnterior.estado, rama: "b" } };
      win.localStorage.setItem(claveVistas("uuv"), JSON.stringify([guardada]));
      await montar();
      assert.ok(app.querySelector(`.rg-${modo}`));
      assert.equal(app.querySelectorAll(".rg-comparar, .rg-camino").length, 1);
      const antes = new URLSearchParams(win.location.search);
      assert.equal(antes.has("comparar"), modo === "comparar");
      assert.equal(antes.has("desde"), modo === "camino");
      assert.equal(antes.has("hasta"), modo === "camino");
      const n = requests.length;
      await click(botonVistas(app));
      await click(app.querySelector(".rg-vistas-nombre"));
      assert.deepEqual(requests.slice(n), ["/uuv/ros-b.json"]);
      assert.equal(app.querySelectorAll(".rg-comparar, .rg-camino").length, 0);
      const q = new URLSearchParams(win.location.search);
      for (const k of ["comparar", "desde", "hasta"]) assert.equal(q.has(k), false, k);
      assert.deepEqual([q.get("rama"), q.get("config"), q.get("extra"), win.location.hash],
        ["b", "actual", "1", "#grafo-interactivo"]);
    });
  });
}

test("restauraciones consecutivas respetan el último destino sin agregar entradas al historial", async () => {
  await conGrafo("?rama=a&config=all&comparar=actual,anterior&extra=1#grafo-interactivo", { ramas },
    async ({ app, win, click, montar, requests }) => {
      const otra = { id: "otra", nombre: "Ruta B", creada: 2,
        estado: { ...vistaAnterior.estado, rama: "b", config: "anterior", nodo: null } };
      win.localStorage.setItem(claveVistas("uuv"), JSON.stringify([vistaAnterior, otra]));
      await montar();
      const entradas = win.history.length;
      const n = requests.length;
      for (const [nombre, rama, config, nodo] of [
        [otra.nombre, "b", "anterior", null], [vistaAnterior.nombre, "a", "actual", "regular"],
      ]) {
        await click(botonVistas(app));
        const item = [...app.querySelectorAll(".rg-vistas-nombre")].find(b => b.textContent === nombre);
        assert.ok(item);
        await click(item);
        const q = new URLSearchParams(win.location.search);
        assert.equal(app.querySelector(".rama-selector input:checked").value, rama);
        // La rama principal se representa sin parámetro cuando se confirma la preferencia.
        assert.deepEqual([q.get("rama"), q.get("config"), q.get("node"), q.get("extra")], [rama === "a" ? null : rama, config, nodo, "1"]);
        assert.equal(win.location.hash, "#grafo-interactivo");
        assert.equal(win.history.length, entradas);
        assert.equal(app.querySelectorAll(".rg-comparar, .rg-camino").length, 0);
      }
      assert.deepEqual(requests.slice(n), ["/uuv/ros-b.json", "/uuv/ros.json"]);
    });
});

// Un fetch diferido permite navegar antes de que React vuelva a montar el botón Guardadas.
for (const fin of ["carga", "usuario navega", "error"]) {
  test(`restaurar con cambio de rama conserva el contexto de teclado: ${fin}`, async () => {
    const carga = Promise.withResolvers();
    await conGrafo("?rama=a&config=all", { ramas }, async ({ app, win, click, montar }) => {
      const otra = { ...vistaAnterior, estado: { ...vistaAnterior.estado, rama: "b" } };
      win.localStorage.setItem(claveVistas("uuv"), JSON.stringify([otra]));
      await montar();
      await click(botonVistas(app));
      await click(app.querySelector(".rg-vistas-nombre"));
      const barra = app.querySelector(".rg-toolbar");
      const radio = barra.querySelector("input:checked");
      assert.ok(win.document.activeElement === barra, "ancla estable mientras carga");
      assert.equal(barra.tabIndex, -1, "no añade una parada de Tab");
      assert.equal(radio.value, "b");

      if (fin === "usuario navega") radio.focus();
      await act(async () => {
        if (fin === "error") carga.reject(new Error("sin conexión"));
        else carga.resolve(data(ramas[1].url));
      });
      if (fin === "error") assert.match(app.querySelector(".rg-msg").textContent, /No se pudo cargar/);
      else assert.ok(botonVistas(app));
      const esperado = fin === "error" ? barra : fin === "usuario navega" ? radio : botonVistas(app);
      assert.ok(win.document.activeElement === esperado, "respeta el foco tras terminar la petición");
    }, url => url === ramas[1].url ? carga.promise : data(url));
  });
}

test("el selector muestra una sola etiqueta por rama antes y después de cambiarla", async () => {
  const opciones = ramas.map((r) => ({ ...r, etiqueta: "Rama " + r.id.toUpperCase() }));
  await conGrafo("?rama=a", { ramas: opciones }, async ({ app, click }) => {
    const selector = () => app.querySelector(".rama-selector");
    const comprobar = (elegida) => {
      const radios = [...selector().querySelectorAll('input[type="radio"]')];
      assert.deepEqual(radios.map((radio) => radio.labels[0].textContent.trim()), ["Rama A", "Rama B"]);
      assert.deepEqual(radios.filter((radio) => radio.checked).map((radio) => radio.value), [elegida]);
    };
    comprobar("a");
    await click(selector().querySelector('input[value="b"]'));
    comprobar("b");
  });
});

test("guardar, renombrar y borrar vistas esperan el candado del proyecto antes de escribir", async () => {
  await conGrafo("?config=all", { ramas }, async ({ app, win, click }) => {
    const clave = claveVistas("uuv");
    const nombres = () => leerVistas(win.localStorage.getItem(clave)).map((v) => v.nombre);
    const aviso = () => app.querySelector(".rg-vistas-aviso").textContent;
    const pedidos = [];
    let abrir;
    Object.defineProperty(win.navigator, "locks", { value: {
      async request(nombre, fn) {
        pedidos.push(nombre);
        await new Promise((resolve) => { abrir = resolve; });
        return fn();
      },
    } });
    const escribir = (input, valor) => act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value").set.call(input, valor);
      input.dispatchEvent(new win.Event("input", { bubbles: true }));
    });
    const soltar = () => act(async () => abrir());

    await click(botonVistas(app));
    await click(app.querySelector(".rg-vistas .rg-menu-panel > button"));
    await escribir(app.querySelector(".rg-vistas-form input"), "Uno");
    const enviar = app.querySelector('.rg-vistas-form button[type="submit"]');
    await click(enviar);
    await click(enviar);
    assert.deepEqual(pedidos, ["vanttec-vistas:uuv"], "un doble envío no pide otra escritura");
    assert.deepEqual(nombres(), []);
    assert.notEqual(aviso(), "Vista guardada", "no confirma antes de escribir");
    await soltar();
    assert.deepEqual(nombres(), ["Uno"]);
    assert.equal(aviso(), "Vista guardada");

    await click(app.querySelector('button[aria-label="Renombrar Uno"]'));
    const campo = app.querySelector('input[aria-label="Nuevo nombre de Uno"]');
    await escribir(campo, "Dos");
    await act(async () => campo.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    assert.deepEqual(nombres(), ["Uno"]);
    await soltar();
    assert.deepEqual(nombres(), ["Dos"]);

    await click(app.querySelector('button[aria-label="Borrar Dos"]'));
    assert.deepEqual(nombres(), ["Dos"]);
    await soltar();
    assert.deepEqual(nombres(), []);
    assert.equal(aviso(), "Vista borrada");
    assert.equal(pedidos.length, 3);
  });
});

// El smoke usa selectores reales: aquí actúa sobre el componente, sin navegador.
for (const sincroniza of [true, false]) {
  test(`smoke de dos pestañas: ${sincroniza ? "la segunda recibe la vista guardada" : "falla si la segunda no se actualiza"}`, async () => {
    await conGrafo("?config=all", { ramas }, async ({ app, win, click, otraPestana }) => {
      const pagina = (raiz) => {
        const locator = (selector, { hasText = "" } = {}) => {
          const el = () => [...raiz.querySelectorAll(selector)].find((e) => e.textContent.includes(hasText));
          const visible = () => {
            assert.ok(el() && !el().closest("[hidden]"), `no visible: ${selector} ${hasText}`);
            return el();
          };
          const pulsar = () => click(visible());
          return {
            first: () => locator(selector, { hasText }),
            getAttribute: async (nombre) => el().getAttribute(nombre),
            waitFor: async ({ state }) => { if (state === "visible") visible(); else assert.ok(el(), selector); },
            check: pulsar,
            click: pulsar,
            fill: (valor) => act(async () => {
              Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value").set.call(visible(), valor);
              el().dispatchEvent(new win.Event("input", { bubbles: true }));
            }),
          };
        };
        return { on() {}, goto: async () => {}, close: async () => {}, evaluate: async (fn) => fn(), locator };
      };
      const segunda = await otraPestana();
      if (sincroniza) {
        // El navegador avisa a las demás pestañas; en una sola ventana hay que emitir el evento.
        const { setItem } = win.Storage.prototype;
        win.Storage.prototype.setItem = function (key, valor) {
          setItem.call(this, key, valor);
          win.dispatchEvent(new win.StorageEvent("storage", { key }));
        };
      }
      const paginas = [pagina(app), pagina(segunda)];
      const r = await comprobarDosPestanas({ newPage: async () => paginas.shift() }, "https://docs.example");
      assert.deepEqual([r.ramaCambiada, r.vistaGuardada], [true, true], r.errores.join("\n"));
      assert.equal(app.querySelector(".rama-selector input:checked").value, "b");
      assert.equal(r.reflejada.visible, sincroniza);
      assert.equal(r.ok, sincroniza, r.errores.join("\n"));
    });
  });
}

test("vistas guardadas y recorrido: son de cada cuenta, y hasta saber cuál es no se enseñan ni se guardan", async () => {
  const conTour = (url) => ({ ...data(url), tour: [{ node: "regular", title: "Uno", text: "x" }, { node: "regular", title: "Dos", text: "y" }] });
  const VISTO = "recorrido-visto";
  for (const cuenta of ["ana", "beto"]) {
    await conGrafo("", { ramas }, async ({ app, win, click, montar }) => {
      const html = win.document.documentElement;
      const nombres = () => [...app.querySelectorAll(".rg-vistas-nombre")].map((x) => x.textContent);
      win.localStorage.clear();
      win.localStorage.setItem(claveVistas("uuv"), JSON.stringify([vistaAnterior]));
      win.localStorage.setItem(V.claveVistas("uuv"), JSON.stringify([{ ...vistaAnterior, id: "sin", nombre: "Sin cuenta" }]));
      win.localStorage.setItem(claveDeCuenta("ana", VISTO), "1");
      delete html.dataset.cuentaLectura;
      await montar();
      await click(botonVistas(app));
      assert.deepEqual(nombres(), []);
      const pasoActual = () => Object.keys(win.localStorage).filter((k) => k.includes("recorrido-paso"));
      assert.deepEqual(pasoActual(), []);
      await act(async () => {
        html.dataset.cuentaLectura = cuenta;
        win.document.dispatchEvent(new win.Event("vtdocs-usuario-comprobado"));
      });
      assert.deepEqual(nombres(), cuenta === "ana" ? [vistaAnterior.nombre] : []);
      assert.deepEqual(pasoActual(), cuenta === "ana" ? [] : [claveDeCuenta("beto", "recorrido-paso:uuv:ros:-")], "el recorrido se estrena una vez por cuenta");
    }, conTour);
  }
});

test("antes de saber la cuenta: elegir configuración cancela el estreno del recorrido y los pasos vistos se guardan", async () => {
  const conTour = (url) => ({ ...data(url), tour: ["Uno", "Dos", "Tres"].map((title) => ({ node: "regular", title, text: "x" })) });
  const CLAVE = claveDeCuenta("ana", "recorrido-paso:uuv:ros:-");
  const preparar = async ({ win, montar }) => {
    win.localStorage.clear();
    delete win.document.documentElement.dataset.cuentaLectura;
    await montar();
    return () => act(async () => {
      win.document.documentElement.dataset.cuentaLectura = "ana";
      win.document.dispatchEvent(new win.Event("vtdocs-usuario-comprobado"));
    });
  };
  const elegirTodo = (app, win) => act(async () => {
    const lista = [...app.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.textContent === "Todo el repo"));
    lista.value = "all";
    lista.dispatchEvent(new win.Event("change", { bubbles: true }));
  });
  const boton = (app, texto) => [...app.querySelectorAll("button")].find((b) => texto.test(b.textContent));
  await conGrafo("", { ramas }, async (ctx) => {
    const entrar = await preparar(ctx);
    await elegirTodo(ctx.app, ctx.win);
    await entrar();
    assert.equal(ctx.win.localStorage.getItem(CLAVE), null);
    assert.equal(boton(ctx.app, /^Saltar$/), undefined);
  }, conTour);
  await conGrafo("", { ramas }, async (ctx) => {
    const entrar = await preparar(ctx);
    await ctx.click(boton(ctx.app, /recorrido/i));
    await ctx.click(boton(ctx.app, /^Siguiente/));
    await elegirTodo(ctx.app, ctx.win); // deja el recorrido sin terminarlo
    assert.equal(ctx.win.localStorage.getItem(CLAVE), null);
    await entrar();
    assert.deepEqual(JSON.parse(ctx.win.localStorage.getItem(CLAVE)), { paso: 1, total: 3 });
  }, conTour);
});

test("elegir una rama disponible quita el aviso de copiar un enlace retirado", async () => {
  for (const id of ["a", "b"]) {
    await conGrafo("?rama=retirada", { ramas }, async ({ app, click, copiados }) => {
      const aviso = () => app.querySelector(".rg-aviso").textContent;
      await click(app.querySelector('button[aria-controls="rg-menu-mas-uuv"]'));
      await click([...app.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === "Copiar enlace"));
      assert.equal(aviso(), "Elige una rama disponible antes de copiar el enlace.");
      assert.equal(copiados.length, 0);
      await click(app.querySelector(`.rama-selector input[value="${id}"]`));
      assert.equal(aviso(), "", id);
    });
  }
});
