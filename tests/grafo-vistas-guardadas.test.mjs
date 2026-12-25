// Menú «Guardadas» del grafo montado con React sobre jsdom: nombre, avisos, renombrar, borrar y otra pestaña.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const codigo = buildSync({
  stdin: {
    contents: `import { useRef } from "react"; import { flushSync } from "react-dom"; import { createRoot } from "react-dom/client";
      import { useMenus } from "./src/components/MenuGrafo.tsx";
      import VistasGrafo, { useVistasGuardadas } from "./src/components/VistasGrafo.tsx";
      import { almacenSeguro } from "./src/lib/rutas.ts";
      const propio = almacenSeguro(() => localStorage);
      const estado = { vista: "ros", config: "all", seccion: null, legado: true, sinUso: false, plan: false, ocultos: ["control"], nodo: "a" };
      function Barra({ conSesion, aplicadas }) {
        const raiz = useRef(null);
        const guardadas = useVistasGuardadas(conSesion ? propio : null, "uuv", null);
        const menus = useMenus(raiz, "uuv", guardadas.limpiar);
        return <div ref={raiz}><VistasGrafo guardadas={guardadas} menus={menus} estadoActual={() => estado} onAplicar={(v) => aplicadas.push(v)} /></div>;
      }
      window.montar = (el, props) => { const r = createRoot(el); flushSync(() => r.render(<Barra {...props} />)); };`,
    resolveDir: RAIZ,
    loader: "tsx",
  },
  bundle: true, write: false, format: "iife", platform: "browser", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
}).outputFiles[0].text;

// Varias esperas cortas y no una sola: con el equipo cargado, un cuadro de jsdom puede llegar después de la primera.
const pausa = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 20)); };

async function montar(t, conSesion = true) {
  const { window } = new JSDOM("<main></main>", { runScripts: "outside-only", pretendToBeVisual: true, url: "https://portal.test/uuv/grafo/" });
  t.after(() => window.close());
  Object.defineProperty(window.navigator, "locks", { value: { request: async (_n, a, b) => (b ?? a)({}) } });
  window.eval(codigo);
  const aplicadas = [];
  window.montar(window.document.querySelector("main"), { conSesion, aplicadas });
  await pausa();
  const $ = (sel) => window.document.querySelector(sel);
  const click = async (el) => { el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true })); await pausa(); };
  const escribir = async (el, texto) => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(el, texto);
    el.dispatchEvent(new window.Event("input", { bubbles: true }));
    await pausa();
  };
  const tecla = async (el, key) => { el.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); await pausa(); };
  const abrir = () => click($('button[aria-haspopup="menu"]'));
  const nombres = () => [...window.document.querySelectorAll(".rg-vistas-nombre")].map((b) => b.textContent);
  const guardar = async (nombre) => {
    await click($('[role="menu"] > button'));
    await escribir($(".rg-vistas-form input"), nombre);
    await click($(".rg-vistas-form button"));
  };
  return { window, $, click, escribir, tecla, abrir, nombres, guardar, aviso: () => $(".rg-vistas-aviso").textContent, aplicadas };
}

test("guardadas: guarda el estado del momento, lo aplica, lo renombra y lo borra", async (t) => {
  const { window, $, click, escribir, tecla, abrir, nombres, guardar, aviso, aplicadas } = await montar(t);
  await abrir();
  assert.ok($(".rg-vistas-vacio"));
  await guardar("Control");
  assert.equal(aviso(), "Vista guardada");
  assert.deepEqual(nombres(), ["Control"]);
  assert.equal(window.document.activeElement.textContent, "Guardar vista…");
  await click($(".rg-vistas-nombre"));
  assert.equal(aplicadas[0].estado.nodo, "a");
  assert.equal(aplicadas[0].estado.ocultos.join(), "control");
  await click($('[aria-label="Renombrar Control"]'));
  const campo = $('[aria-label="Nuevo nombre de Control"]');
  assert.equal(window.document.activeElement, campo);
  await escribir(campo, "Mandos");
  await tecla(campo, "Enter");
  assert.deepEqual(nombres(), ["Mandos"]);
  await click($('[aria-label="Borrar Mandos"]'));
  assert.equal(aviso(), "Vista borrada");
  assert.deepEqual(nombres(), []);
});

test("guardadas: un nombre vacío avisa y Esc descarta el nombre sin cerrar el menú", async (t) => {
  const { window, $, tecla, abrir, nombres, guardar, aviso } = await montar(t);
  await abrir();
  await guardar("  ");
  assert.equal(aviso(), "Escribe un nombre para la vista");
  await tecla($(".rg-vistas-form input"), "Escape");
  assert.equal($(".rg-vistas-form"), null);
  assert.equal(aviso(), "");
  assert.equal($('[role="menu"]').hidden, false);
  assert.equal(window.document.activeElement.textContent, "Guardar vista…");
  assert.deepEqual(nombres(), []);
});

test("guardadas: sin cuenta comprobada no escribe y lo dice", async (t) => {
  const { window, abrir, nombres, guardar, aviso } = await montar(t, false);
  await abrir();
  await guardar("Control");
  assert.match(aviso(), /todavía no se ha comprobado tu sesión/);
  assert.deepEqual(nombres(), []);
  assert.equal(window.localStorage.length, 0);
});
