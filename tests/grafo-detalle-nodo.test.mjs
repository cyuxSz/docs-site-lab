// Ficha del nodo elegido en el grafo, montada con React sobre jsdom: conexiones, plan, enlaces y botones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const codigo = buildSync({
  stdin: {
    contents: `import { createElement } from "react"; import { flushSync } from "react-dom"; import { createRoot } from "react-dom/client";
      import DetalleNodo from "./src/components/DetalleNodo.tsx";
      window.montar = (el) => { const raiz = createRoot(el); return (props) => flushSync(() => raiz.render(createElement(DetalleNodo, props))); };`,
    resolveDir: RAIZ,
    loader: "ts",
  },
  bundle: true, write: false, format: "iife", platform: "browser", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
}).outputFiles[0].text;

const nodo = (id, extra = {}) => ({ id, label: id, group: "control", kind: "node", configs: [], x: 0, y: 0, size: 1, ...extra });
const NODOS = [
  nodo("piloto", { configs: ["mar"], file: "src/piloto.py", line: 7, rosName: "/piloto", hwPagina: { href: "/uuv/electronica/", etiqueta: "Ver en Electrónica" } }),
  nodo("orden", { kind: "topic" }),
  nodo("sonar"),
  nodo("futuro", { kind: "topic" }),
];
const DATOS = {
  repoUrl: "https://example.com/repo", sha: "abc",
  groups: [{ id: "control", label: "Control", color: "#000" }],
  configs: [{ id: "mar", label: "En el mar" }],
  nodes: NODOS,
  edges: [
    { source: "piloto", target: "orden", label: "Twist", kind: "pub", file: "src/piloto.py", line: 12 },
    { source: "sonar", target: "piloto", kind: "sub" },
    { source: "piloto", target: "no-existe", kind: "pub" },
  ],
  planEdges: [{ source: "piloto", target: "futuro", label: "Meta", kind: "pub" }],
};

test("ficha del nodo: conexiones, plan solo si está activo, enlaces al código y botones", (t) => {
  const { window } = new JSDOM("<main></main>", { runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => window.close());
  window.eval(codigo);
  const el = window.document.querySelector("main");
  const pintar = window.montar(el);
  const llamadas = [];
  const props = {
    node: NODOS[0], data: DATOS, nodeById: new Map(NODOS.map((n) => [n.id, n])), planOn: false, aviso: "Enlace copiado",
    onCerrar: () => llamadas.push("cerrar"), onElegir: (id) => llamadas.push(`ir ${id}`), onCopiar: () => llamadas.push("copiar"),
  };
  const conexiones = () => [...el.querySelectorAll("h4")].map((h) => [h.textContent, [...h.parentElement.querySelectorAll(".rg-link")].map((b) => b.textContent)]);
  const enlaces = () => [...el.querySelectorAll("a")].map((a) => a.getAttribute("href"));

  pintar(props);
  assert.deepEqual(conexiones(), [["Publica / sirve", ["orden"]], ["Recibe de", ["sonar"]]], "lo que no existe en el grafo no sale");
  assert.match(el.textContent, /Se usa en: En el mar/);
  assert.match(el.textContent, /Nombre en ROS: \/piloto/);
  assert.deepEqual(enlaces(), ["https://example.com/repo/blob/abc/src/piloto.py#L12", "https://example.com/repo/blob/abc/src/piloto.py#L7", "/uuv/electronica/"]);
  assert.equal(el.querySelector(".rg-copied").textContent, "Enlace copiado");

  for (const b of el.querySelectorAll("button")) b.click();
  assert.deepEqual(llamadas, ["cerrar", "ir orden", "ir sonar", "copiar"]);

  pintar({ ...props, planOn: true });
  assert.deepEqual(conexiones()[0], ["Publica / sirve", ["orden", "futuro"]]);

  pintar({ ...props, node: NODOS[1] });
  assert.deepEqual(conexiones(), [["Viene de", ["piloto"]]], "al elegir otro nodo cambian las conexiones");
});
