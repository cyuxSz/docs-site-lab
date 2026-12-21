import type { RosEdge, RosNode } from "./data";

export type FilaInventario = RosNode & { pubs: string[]; subs: string[] };

const ESTADOS = [
  ["en_uso", "En uso"],
  ["roto", "Roto"],
  ["legado", "Legado"],
  ["sin_uso", "Sin uso"],
  ["comentado", "Comentado"],
  ["sin_clasificar", "Sin clasificar"],
] as const;

/** Los datos de la tabla original. Recibe solo las conexiones y los nodos que existen hoy. */
export function filasInventario(nodes: readonly RosNode[], edges: readonly RosEdge[]): FilaInventario[] {
  const etiquetas = new Map(nodes.map((n) => [n.id, n.label]));
  const pubs = new Map<string, string[]>();
  const subs = new Map<string, string[]>();
  const sumar = (m: Map<string, string[]>, id: string, vecino: string) => {
    const valor = etiquetas.get(vecino) ?? vecino;
    const lista = m.get(id);
    if (lista) lista.push(valor);
    else m.set(id, [valor]);
  };
  for (const e of edges) {
    if (e.kind === "hw") continue;
    sumar(pubs, e.source, e.target);
    sumar(subs, e.target, e.source);
  }
  return nodes
    .filter((n) => n.category === "ros2_node" && n.status !== "externo")
    .sort((a, b) => (a.package ?? "").localeCompare(b.package ?? "") || a.label.localeCompare(b.label))
    .map((n) => ({ ...n, pubs: pubs.get(n.id) ?? [], subs: subs.get(n.id) ?? [] }));
}

export function agruparInventario(rows: readonly FilaInventario[]) {
  return ESTADOS.flatMap(([estado, etiqueta]) => {
    const filas = rows.filter((n) => estado === "sin_clasificar"
      ? !ESTADOS.some(([conocido]) => conocido !== "sin_clasificar" && n.status === conocido)
      : n.status === estado);
    return filas.length ? [{ estado, etiqueta, filas }] : [];
  });
}

export function hrefNodoInventario(n: Pick<RosNode, "id"> & { status?: string }, rama?: string): string {
  // Sin una configuración concreta, el grafo muestra también los nodos que no se lanzan hoy.
  const q = new URLSearchParams({ node: n.id, config: "all" });
  if (rama) q.set("rama", rama);
  if (n.status === "legado") q.set("legado", "1");
  if (n.status === "sin_uso") q.set("sinuso", "1");
  return "?" + q;
}
