// Qué nodos se ven con cada filtro y qué resalta el camino (src/lib/grafo-visibles.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { compararConfigs } from "../src/lib/comparar.ts";
import { nodosVisibles, resalteDeRuta } from "../src/lib/grafo-visibles.ts";

const n = (id, extra = {}) => ({ id, label: id, kind: "node", group: "control", configs: ["real"], status: "en_uso", ...extra });
const nodes = [
  n("a"), n("b", { group: "mision", configs: ["real", "sim"] }), n("viejo", { status: "legado", configs: ["sim"] }), n("suelto", { status: "sin_uso", configs: [] }),
  n("/pose", { kind: "topic", group: "topic", configs: ["real", "sim"] }), n("/viejo", { kind: "topic", group: "topic", configs: ["sim"] }), n("futuro", { soloPlan: true, configs: [] }),
];
const edges = [
  { source: "a", target: "/pose", kind: "pub" }, { source: "/pose", target: "b", kind: "sub" }, { source: "viejo", target: "/viejo", kind: "pub" },
];
const data = { nodes, edges, flowEdges: [{ source: "a", target: "b" }] };
const nodeById = new Map(nodes.map((x) => [x.id, x]));
const ver = (extra = {}) => [...nodosVisibles({ data, nodeById, config: "all", ocultos: new Set(), filtros: { legado: false, sinUso: false }, capas: false, comparacion: null, ...extra })];

test("visibles: los topics salen solo si los usa un nodo visible, y por capas no salen", () => {
  assert.deepEqual(ver(), ["a", "b", "/pose"]);
  assert.deepEqual(ver({ filtros: { legado: true, sinUso: false } }), ["a", "b", "viejo", "/pose", "/viejo"]);
  assert.deepEqual(ver({ filtros: { legado: false, sinUso: true } }), ["a", "b", "suelto", "/pose"]);
  assert.deepEqual(ver({ capas: true }), ["a", "b"]);
});

test("visibles: una configuración muestra también su legado, y las capas apagadas y lo solo planeado no salen", () => {
  assert.deepEqual(ver({ config: "sim" }), ["b", "viejo", "/pose", "/viejo"]);
  assert.deepEqual(ver({ ocultos: new Set(["mision", "topic"]) }), ["a"]);
  assert.equal(ver({ filtros: { legado: true, sinUso: true } }).includes("futuro"), false);
});

test("visibles: con sección, su núcleo, canales y contexto; comparando, la unión de las dos configuraciones", () => {
  const seccion = { core: ["a", "viejo"], channels: ["/pose"], context: ["b"] };
  assert.deepEqual(ver({ seccion }), ["a", "b", "/pose"]);
  assert.deepEqual(ver({ seccion, capas: true, filtros: { legado: true, sinUso: false } }), ["a", "b", "viejo"]);
  const comparacion = compararConfigs(nodes, edges, "real", "sim");
  assert.deepEqual(ver({ comparacion, capas: true }).sort(), ["a", "b", "viejo"]);
  assert.deepEqual(ver({ comparacion, capas: true, ocultos: new Set(["mision"]) }).sort(), ["a", "viejo"]);
});

test("camino: por capas resalta la flecha entre dueños, en el sentido en que existe; si no, cada tramo", () => {
  const pasos = ["b", "/pose", "a"];
  const capas = resalteDeRuta(pasos, data, nodeById, true);
  assert.deepEqual([...capas.nodos], ["b", "a"]);
  assert.deepEqual([...capas.aristas], ["a>b"]);
  const todo = resalteDeRuta(pasos, data, nodeById, false);
  assert.deepEqual([...todo.nodos], pasos);
  assert.equal(todo.aristas.size, 2);
});
