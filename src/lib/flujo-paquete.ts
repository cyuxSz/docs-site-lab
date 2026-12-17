// Resumen de interfaces registradas en el grafo de la rama, no un flujo de ejecución de un launch.
import type { RosGraph, RosNode } from "./data";

export interface GrupoFlujo {
  titulo: string;
  items: string[];
}

export interface FlujoPaquete {
  recibe: GrupoFlujo[];
  hace: string[];
  entrega: GrupoFlujo[];
}

const reglas = [
  { tipo: "sub", fase: "recibe", canal: "ros2_topic", titulo: "Tópicos a los que se suscribe" },
  { tipo: "cli", fase: "recibe", canal: "ros2_service", titulo: "Servicios que llama" },
  { tipo: "act_cli", fase: "recibe", canal: "ros2_action", titulo: "Acciones que solicita" },
  { tipo: "pub", fase: "entrega", canal: "ros2_topic", titulo: "Tópicos que publica" },
  { tipo: "srv", fase: "entrega", canal: "ros2_service", titulo: "Servicios que atiende" },
  { tipo: "act_srv", fase: "entrega", canal: "ros2_action", titulo: "Acciones que ofrece" },
] as const;

const ordenar = (items: ReadonlySet<string>) => [...items].sort((a, b) => a.localeCompare(b, "es"));

export function flujoPaquete(grafo: Pick<RosGraph, "nodes" | "edges"> | null | undefined, paquete: string): FlujoPaquete | null {
  if (!grafo) return null;
  const porId = new Map<string, RosNode>(grafo.nodes.map((n) => [n.id, n]));
  const activos = new Map(grafo.nodes
    .filter((n) => n.category === "ros2_node" && n.package === paquete && n.status === "en_uso" && !n.plan)
    .map((n) => [n.id, n]));
  if (activos.size === 0) return null;

  const flujo: FlujoPaquete = { recibe: [], hace: [], entrega: [] };
  const nodosConInterfaces = new Set<string>();
  for (const { tipo, fase, canal, titulo } of reglas) {
    const items = new Set<string>();
    for (const e of grafo.edges) {
      if (e.kind !== tipo) continue;
      const [idNodo, idCanal] = fase === "recibe" ? [e.target, e.source] : [e.source, e.target];
      const nodo = activos.get(idNodo);
      const interfaz = porId.get(idCanal);
      if (!nodo || interfaz?.category !== canal || interfaz.plan) continue;
      items.add(interfaz.label);
      nodosConInterfaces.add(nodo.label);
    }
    if (items.size) flujo[fase].push({ titulo, items: ordenar(items) });
  }
  flujo.hace = ordenar(nodosConInterfaces);
  return flujo.hace.length ? flujo : null;
}
