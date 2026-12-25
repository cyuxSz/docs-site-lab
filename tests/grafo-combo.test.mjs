// Campo de origen y destino del camino, montado con React sobre jsdom: qué pasa con lo escrito al salir de él.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";

const codigo = buildSync({
  stdin: {
    contents: `import { useState } from "react"; import { flushSync } from "react-dom"; import { createRoot } from "react-dom/client";
      import ComboNodo from "./src/components/ComboNodo.tsx";
      const items = [["n1", "camera_opener"], ["n2", "asmc"], ["n3", "repetido"], ["n4", "repetido"]].map(([id, label]) => ({ id, label, tipo: "nodo", paquete: "p", extra: "" }));
      function Campo({ elegidos }) {
        const [id, setId] = useState(null);
        return <ComboNodo id="origen" etiqueta="Origen" items={items} etiquetaValor={items.find((i) => i.id === id)?.label ?? ""} onElegir={(v) => { elegidos.push(v); setId(v); }} />;
      }
      window.montar = (el, elegidos) => { const r = createRoot(el); flushSync(() => r.render(<Campo elegidos={elegidos} />)); };`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    loader: "tsx",
  },
  bundle: true, write: false, format: "iife", platform: "browser", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
}).outputFiles[0].text;

test("camino: al salir del campo vale el nombre completo de un solo nodo; lo incompleto o repetido vuelve a lo elegido", async (t) => {
  const { window } = new JSDOM("<main></main>", { runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => window.close());
  window.eval(codigo);
  const elegidos = [];
  window.montar(window.document.querySelector("main"), elegidos);
  const campo = window.document.querySelector("input");
  const hasta = async (listo) => { for (let i = 0; i < 400 && !listo(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(listo()); };
  const escribirYSalir = async (texto) => {
    campo.focus();
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(campo, texto);
    campo.dispatchEvent(new window.Event("input", { bubbles: true }));
    // React atiende la escritura en un momento: sin esperar al valor pintado, el campo se cerraría con lo anterior.
    await hasta(() => campo.getAttribute("value") === texto);
    campo.blur();
    await hasta(() => campo.value !== texto);
    return campo.value;
  };
  assert.equal(await escribirYSalir("camera"), "");
  assert.equal(await escribirYSalir("repetido"), "", "con dos iguales no se adivina");
  assert.equal(await escribirYSalir(" Camera_Opener "), "camera_opener");
  assert.equal(await escribirYSalir("asm"), "camera_opener");
  assert.deepEqual(elegidos, ["n1"]);
});
