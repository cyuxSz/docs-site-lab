// Menús de la barra del grafo montados con React sobre jsdom: apertura, teclado, foco y cierre.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const codigo = buildSync({
  stdin: {
    contents: `import { useRef } from "react"; import { flushSync } from "react-dom"; import { createRoot } from "react-dom/client";
      import MenuGrafo, { useMenus } from "./src/components/MenuGrafo.tsx";
      function Barra({ registro }) {
        const raiz = useRef(null);
        const menus = useMenus(raiz, "uuv", () => registro.push("limpiar"));
        const item = (k, texto, fn) => <button type="button" role="menuitem" {...menus.rv(k)} onClick={menus.accion(fn)}>{texto}</button>;
        return <div ref={raiz}>
          <MenuGrafo id="vista" menus={menus} etiqueta="Mostrar">
            {item("a", "A", () => registro.push("a"))}{item("b", "B", () => registro.push("b"))}{item("c", "C", () => registro.push("c"))}
          </MenuGrafo>
          <MenuGrafo id="mas" menus={menus} etiqueta="Más" clase="otra">{item("d", "D", () => registro.push("d"))}</MenuGrafo>
          <MenuGrafo id="vistas" menus={menus} etiqueta="Guardadas">{item("e", "E", () => {})}<form><input /><button>Guardar</button></form></MenuGrafo>
          <button id="fuera">Fuera</button>
        </div>;
      }
      window.montar = (el, registro) => flushSync(() => createRoot(el).render(<Barra registro={registro} />));`,
    resolveDir: RAIZ,
    loader: "tsx",
  },
  bundle: true, write: false, format: "iife", platform: "browser", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
}).outputFiles[0].text;

// Varias esperas cortas y no una sola: con el equipo cargado, un cuadro de jsdom puede llegar después de la primera.
const pausa = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 20)); };

async function montar(t) {
  const { window } = new JSDOM("<main></main>", { runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => window.close());
  window.eval(codigo);
  const registro = [];
  window.montar(window.document.querySelector("main"), registro);
  await pausa();
  const doc = window.document;
  const boton = (id) => doc.getElementById(`rg-menubtn-${id}-uuv`);
  const panel = (id) => doc.getElementById(`rg-menu-${id}-uuv`);
  const enfocado = () => doc.activeElement.textContent;
  const click = async (el) => { el.dispatchEvent(new window.MouseEvent("click", { bubbles: true })); await pausa(); };
  const tecla = async (key) => {
    const e = new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    doc.activeElement.dispatchEvent(e);
    await pausa();
    return e;
  };
  return { window, doc, registro, boton, panel, enfocado, click, tecla };
}

test("menús del grafo: el botón anuncia su panel y solo hay uno abierto", async (t) => {
  const { boton, panel, enfocado, click } = await montar(t);
  assert.equal(boton("vista").getAttribute("aria-controls"), panel("vista").id);
  assert.equal(panel("vista").getAttribute("aria-labelledby"), boton("vista").id);
  assert.equal(panel("vista").hidden, true);
  await click(boton("vista"));
  assert.equal(boton("vista").getAttribute("aria-expanded"), "true");
  assert.equal(enfocado(), "A");
  await click(boton("mas"));
  assert.equal(panel("vista").hidden, true);
  assert.equal(panel("mas").hidden, false);
  assert.equal(enfocado(), "D");
  assert.ok(panel("mas").parentElement.classList.contains("otra"));
});

test("menús del grafo: flechas abren y recorren; un ítem en el orden de Tab; Esc devuelve el foco", async (t) => {
  const { boton, panel, enfocado, tecla, registro, doc } = await montar(t);
  let globales = 0;
  doc.addEventListener("keydown", () => { globales += 1; });
  boton("vista").focus();
  await tecla("ArrowUp");
  assert.equal(enfocado(), "C", "flecha arriba abre por el último");
  await tecla("ArrowDown");
  assert.equal(enfocado(), "A", "da la vuelta");
  await tecla("End");
  assert.equal(enfocado(), "C");
  assert.deepEqual([...panel("vista").querySelectorAll("button")].map((b) => b.tabIndex), [-1, -1, 0]);
  const antes = globales;
  const esc = await tecla("Escape");
  assert.ok(esc.defaultPrevented);
  assert.equal(globales, antes, "Esc no llega a los atajos de la página");
  assert.equal(panel("vista").hidden, true);
  assert.equal(doc.activeElement, boton("vista"));
  assert.deepEqual(registro, ["limpiar"]);
});

test("menús del grafo: una acción cierra, devuelve el foco y se ejecuta; un toque fuera solo cierra", async (t) => {
  const { window, doc, boton, panel, click, registro } = await montar(t);
  await click(boton("vista"));
  await click(panel("vista").children[1]);
  assert.deepEqual(registro, ["limpiar", "b"]);
  assert.equal(doc.activeElement, boton("vista"));
  await click(boton("mas"));
  panel("mas").dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
  await pausa();
  assert.equal(panel("mas").hidden, false, "tocar el propio menú no lo cierra");
  doc.getElementById("fuera").dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
  await pausa();
  assert.equal(panel("mas").hidden, true);
  assert.deepEqual(registro, ["limpiar", "b", "limpiar"]);
});

test("menús del grafo: Tab dentro del formulario no cierra; al salir del panel sí", async (t) => {
  const { doc, boton, panel, click, registro } = await montar(t);
  const tab = async (de, a) => {
    de.focus();
    de.dispatchEvent(new (doc.defaultView.KeyboardEvent)("keydown", { key: "Tab", bubbles: true }));
    a.focus(); // jsdom no mueve el foco con Tab
    await pausa();
  };
  await click(boton("vistas"));
  const [campo, guardar] = [panel("vistas").querySelector("input"), panel("vistas").querySelector("form button")];
  await tab(campo, guardar);
  assert.equal(panel("vistas").hidden, false);
  assert.equal(doc.activeElement, guardar);
  await tab(guardar, doc.getElementById("fuera"));
  assert.equal(panel("vistas").hidden, true);
  assert.equal(doc.activeElement.id, "fuera", "no le quita el foco al control siguiente");
  assert.deepEqual(registro, ["limpiar"], "lo que estaba a medias se descarta");
});
