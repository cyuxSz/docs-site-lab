// Qué nodos del grafo se ven con los filtros actuales y qué resalta el camino entre dos nodos. Sin DOM ni React.
import type { GraphData, GraphNode, GraphSection } from "./graph.ts";
import type { compararConfigs } from "./comparar.ts";
import { aristasCamino } from "./camino.ts";
import { ocultoPorEstado, type FiltrosEstado } from "./estados.ts";

/** Lo que publica o consume: en la vista por capas solo esto se dibuja como nodo; topics y servicios van en la flecha. */
export const DUENOS = new Set(["node", "hardware", "page"]);

// Un topic o servicio solo se muestra si algún nodo visible lo usa, para que al ocultar el legado no queden topics
// sueltos. En la vista por capas los topics no son nodos.
export function nodosVisibles({ data, nodeById, config, ocultos, filtros, capas, seccion, comparacion }: {
  data: GraphData;
  nodeById: Map<string, GraphNode>;
  config: string;
  /** Capas apagadas en la leyenda. */
  ocultos: Set<string>;
  filtros: FiltrosEstado;
  capas: boolean;
  seccion?: Pick<GraphSection, "core" | "channels" | "context">;
  comparacion: ReturnType<typeof compararConfigs> | null;
}): Set<string> {
  const ids = new Set<string>();
  // Con sección: solo su núcleo, canales y contexto (la variante con legado si "mostrar legado" está activo).
  if (seccion) {
    const inSec = new Set([...seccion.core, ...seccion.channels, ...seccion.context]);
    for (const n of data.nodes) if (inSec.has(n.id) && !ocultos.has(n.group) && !ocultoPorEstado(n, filtros) && (!capas || DUENOS.has(n.kind))) ids.add(n.id);
    return ids;
  }
  if (comparacion) {
    for (const id of comparacion.lado.keys()) {
      const n = nodeById.get(id);
      if (n && !ocultos.has(n.group) && (!capas || DUENOS.has(n.kind))) ids.add(id);
    }
    return ids;
  }
  const passes = (n: GraphNode) => {
    if (ocultos.has(n.group) || n.soloPlan) return false;
    if (config === "all" && ocultoPorEstado(n, filtros)) return false;
    if (config !== "all" && !n.configs.includes(config)) return false;
    return true;
  };
  for (const n of data.nodes) if (DUENOS.has(n.kind) && passes(n)) ids.add(n.id);
  if (capas) return ids;
  for (const e of data.edges) {
    for (const [a, b] of [[e.source, e.target], [e.target, e.source]]) {
      const other = nodeById.get(b);
      if (ids.has(a) && other && !DUENOS.has(other.kind) && passes(other)) ids.add(b);
    }
  }
  return ids;
}

// Nodos y flechas del camino, con las claves «origen>destino» que usa el dibujo.
export function resalteDeRuta(pasos: string[], data: GraphData, nodeById: Map<string, GraphNode>, capas: boolean): { nodos: Set<string>; aristas: Set<string> } {
  const nodos = new Set(capas ? pasos.filter((id) => DUENOS.has(nodeById.get(id)?.kind ?? "")) : pasos);
  if (!capas) return { nodos, aristas: new Set(aristasCamino(pasos, data.edges)) };
  // Por capas las flechas van entre dueños: las de dueños consecutivos del camino.
  const flechas = new Set((data.flowEdges ?? []).map((e) => `${e.source}>${e.target}`));
  const duenos = pasos.filter((id) => nodos.has(id));
  const aristas = new Set<string>();
  for (let i = 0; i + 1 < duenos.length; i++) for (const k of [`${duenos[i]}>${duenos[i + 1]}`, `${duenos[i + 1]}>${duenos[i]}`]) if (flechas.has(k)) aristas.add(k);
  return { nodos, aristas };
}
