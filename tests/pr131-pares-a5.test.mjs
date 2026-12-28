import assert from "node:assert/strict";
import test from "node:test";
import { rosGraph } from "../src/lib/graph.ts";
import { planProjectData } from "./fixtures/ros-plan.mjs";

test("el grafo no confunde dos pares distintos con una flecha en sus identificadores", () => {
  const nodes = ["a→b", "c", "a", "b→c"].map(id => ({
    id, label: id, category: "ros2_node", layer: "control", status: "en_uso", configs: [],
  }));
  const edge = (source, target, label) => ({ source, target, kind: "hw", label });
  const edges = [edge("a→b", "c", "uno"), edge("a", "b→c", "dos"), edge("a→b", "c", "tres")];
  const graph = rosGraph(planProjectData({ ros: { nodes, edges, configs: [], launches: [] } }));
  assert.deepEqual(graph.flowEdges.map(({ source, target, label }) => [source, target, label]), [
    ["a→b", "c", "uno, tres"], ["a", "b→c", "dos"],
  ]);
});
