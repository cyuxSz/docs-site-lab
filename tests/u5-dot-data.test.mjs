import test from "node:test";
import assert from "node:assert/strict";
import { rosGraph } from "../src/lib/graph.ts";
import { projectData } from "./fixtures/ros-mini.mjs";
import { compartenConfiguracion, modeloDot } from "../src/lib/u5-dot.ts";

const lineasDot = (dot) => dot.split("\n").map((linea) => linea.trim());

test("U5a: agrupa las capas del grafo ROS que usa el portal sin inventar flechas", () => {
  const { nodes, edges } = rosGraph(projectData());
  const { bloques, enlaces, dot } = modeloDot(nodes, edges);
  assert.deepEqual(bloques.map((b) => b.id), [
    "hardware", "navegacion", "mision", "control", "visualizacion", "externo", "topic", "service",
  ]);
  assert.equal(bloques.flatMap((b) => b.nodos).length, nodes.length);
  assert.deepEqual(
    bloques.find((b) => b.id === "hardware").nodos,
    [{ id: "hw:zed", label: "ZED 2", group: "hardware" }],
  );
  assert.ok(enlaces.some((e) => e.source === "hardware" && e.target === "navegacion" && e.cantidad === 1));
  assert.ok(!enlaces.some((e) => e.source === "hardware" && e.target === "control"));
  assert.ok(!enlaces.some((e) => e.source === "navegacion" && e.target === "hardware"));
  const lineas = lineasDot(dot);
  const camara = lineas.find((l) => l.includes('label="ZED 2"')).split(" ")[0];
  const navegacion = lineas.find((l) => l.includes('label="camera_opener"')).split(" ")[0];
  assert.ok(lineas.some((l) => l.startsWith(`${camara} -> ${navegacion} [`) && l.includes('label="USB"')));
  assert.equal(lineas.filter((l) => l.startsWith("subgraph ")).length, bloques.length);
  assert.equal(lineas.filter((l) => /^\w+ -> \w+ /.test(l)).length, edges.length);
});

test("U5a: cuenta aristas exactas distintas por dirección, etiqueta y tipo, sin IDs inexistentes ni enlaces al mismo bloque", () => {
  const nodos = [
    { id: "a", label: "Zeta", group: "zeta" },
    { id: "b", label: "Beta", group: "alfa" },
    { id: "c", label: "Alfa", group: "zeta" },
  ];
  const ab = { source: "a", target: "b", label: "pose", kind: "pub" };
  const aristas = [
    ab, { ...ab }, { ...ab, label: "estado" }, { ...ab, kind: "otro" },
    { ...ab, source: "c" },
    { ...ab, source: "b", target: "a" },
    { ...ab, target: "c" }, { ...ab, target: "a" },
    { ...ab, target: "faltante" }, { ...ab, source: "faltante" },
  ];
  const modelo = modeloDot(nodos, aristas);
  assert.deepEqual(modelo.bloques.map(({ id, nodos }) => [id, nodos.map((n) => n.id)]), [
    ["alfa", ["b"]], ["zeta", ["c", "a"]],
  ]);
  assert.deepEqual(modelo.enlaces, [
    { source: "alfa", target: "zeta", cantidad: 1 },
    { source: "zeta", target: "alfa", cantidad: 4 },
  ]);
  assert.equal(lineasDot(modelo.dot).filter((l) => /^\w+ -> \w+ /.test(l)).length, 7);
  assert.doesNotMatch(modelo.dot, /faltante/);
  assert.deepEqual(modeloDot([...nodos].reverse(), [...aristas].reverse()), modelo);
});

test("U5a: genera DOT con Unicode y mantiene el texto hostil dentro de etiquetas entre comillas", () => {
  const datos = [
    { id: 'nodo:1/árbol"; -> peligro', label: 'Visión "ñ"\r\nRuta\\N <tag>', group: 'visión" } // ☃' },
    { id: 'nodo:2:puerto', label: "Otro\u0000nodo", group: "control" },
  ];
  const aristas = [{
    source: datos[0].id, target: datos[1].id,
    label: 'texto" ]; x -> y; //\nfinal',
    kind: 'pub" ]; //',
  }];
  const { dot } = modeloDot(datos, aristas);
  assert.match(dot, /^digraph \w+ \{/);
  const lineas = lineasDot(dot);
  assert.ok(lineas.some((l) => l.includes(String.raw`label="Visión \"ñ\"\nRuta\\N <tag>"`)));
  assert.ok(lineas.some((l) => l.includes(String.raw`label="visión\" } // ☃"`)));
  assert.ok(lineas.some((l) => l.includes(String.raw`label="texto\" ]; x -> y; //\nfinal"`)));
  assert.doesNotMatch(dot, /nodo:1\/árbol|nodo:2:puerto|[\u0000\r]/);
  assert.equal(lineas.filter((l) => /^\w+ -> \w+ /.test(l)).length, 1);
  assert.equal(lineas.at(-1), "}");
});

test("U5a: el grafo vacío sigue siendo DOT válido y no conserva flechas huérfanas", () => {
  const { bloques, enlaces, dot } = modeloDot([], [{ source: "x", target: "y", kind: "pub" }]);
  assert.deepEqual(bloques, []);
  assert.deepEqual(enlaces, []);
  assert.match(dot, /^digraph \w+ \{[\s\S]*\}\s*$/);
  assert.doesNotMatch(dot, /subgraph|->/);
});

test("U5a: conserva aristas sin etiqueta y distingue identificadores con separadores", () => {
  const nodos = [
    { id: "a", label: "a", group: "control" },
    { id: "a\u001cb", label: "ab", group: "control" },
    { id: "c", label: "c", group: "hardware" },
    { id: "b\u001cc", label: "bc", group: "hardware" },
  ];
  const aristas = [
    { source: "a\u001cb", target: "c", kind: "hw" },
    { source: "a", target: "b\u001cc", kind: "hw" },
    { source: "a", target: "b\u001cc", kind: "hw", label: null },
    { source: "a", target: "b\u001cc", kind: "hw", label: "" },
  ];
  const { enlaces, dot } = modeloDot(nodos, aristas);
  assert.deepEqual(enlaces, [{ source: "control", target: "hardware", cantidad: 4 }]);
  assert.equal(lineasDot(dot).filter((l) => /^\w+ -> \w+ /.test(l)).length, 4);
  assert.doesNotMatch(dot, /undefined|null|\u001c/);
});

test("distingue el plan en el resumen, los nodos y el archivo DOT", () => {
  const result = modeloDot([
    { id: "a", label: "A", group: "x" },
    { id: "b", label: "B", group: "y", soloPlan: true },
  ], [
    { source: "a", target: "b", kind: "topic", label: "real" },
    { source: "a", target: "b", kind: "plan", label: "futuro" },
  ]);
  assert.deepEqual(result.enlaces, [{ source: "x", target: "y", cantidad: 1, previstas: 1 }]);
  assert.match(result.dot, /label="B \(previsto\)", style=dashed/);
  assert.match(result.dot, /kind="plan", style=dashed, label="futuro \(prevista\)"/);
});

test("la comparación descarta conexiones entre extremos exclusivos de configuraciones distintas", () => {
  assert.equal(compartenConfiguracion("a", "b"), false);
  assert.equal(compartenConfiguracion("b", "a"), false);
  assert.equal(compartenConfiguracion("a", "ambas"), true);
  assert.equal(compartenConfiguracion("ambas", "b"), true);
  assert.equal(compartenConfiguracion("ambas", "ambas"), true);
  assert.equal(compartenConfiguracion(undefined, "ambas"), false);
});
