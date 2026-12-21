// Lógica pura de ramas del código de un proyecto (sin DOM ni acceso a disco).
import { conteoNodos, type ConteoNodos } from "./conteos.ts";
import type { RosGraph } from "./data";

export interface RamaCodigo {
  id: string;
  etiqueta: string;
  archivo: string;
  principal?: boolean;
}

export interface ProyectoConRamas {
  ramasCodigo?: RamaCodigo[] | unknown;
  ros?: RosGraph | null;
  rosNodes?: number;
  rosPorRama?: Record<string, RosGraph> | null;
}

/** Enlaza al dato del grafo que lo produjo, sin depender de la rama guardada del lector. */
export function hrefDatoGrafo(proyecto: string, tipo: "node" | "config", valor: string, rama?: string | null): string {
  const sufijo = rama ? "&rama=" + encodeURIComponent(rama) : "";
  return "/" + proyecto + "/grafo/?" + tipo + "=" + encodeURIComponent(valor) + sufijo;
}

export interface VistaGrafo {
  view: string;
  rama: string | null;
}

export interface EstadoRama {
  id: string;
  etiqueta: string;
  principal: boolean;
  conteo: ConteoNodos;
}

const esRamaObj = (r: unknown): r is RamaCodigo =>
  Boolean(r) &&
  typeof r === "object" &&
  !Array.isArray(r) &&
  typeof (r as RamaCodigo).id === "string" &&
  typeof (r as RamaCodigo).etiqueta === "string" &&
  typeof (r as RamaCodigo).archivo === "string";

/** Identidad del JSON principal aunque no haya alternativas para mostrar en el selector. */
export function principalPublicada(p: ProyectoConRamas | null | undefined): string | null {
  if (!p?.ros || !Array.isArray(p.ramasCodigo)) return null;
  return p.ramasCodigo.find((r) => esRamaObj(r) && r.principal === true)?.id ?? null;
}

/** Ramas de `p.ramasCodigo` que tienen grafo; si quedan menos de dos o falta la principal, devuelve `[]`. */
export function ramasDe(p: ProyectoConRamas | null | undefined): RamaCodigo[] {
  if (!p || typeof p !== "object" || !Array.isArray(p.ramasCodigo)) return [];
  const porRama =
    p.rosPorRama && typeof p.rosPorRama === "object" && !Array.isArray(p.rosPorRama)
      ? p.rosPorRama
      : null;

  const conGrafo: RamaCodigo[] = [];
  for (const r of p.ramasCodigo) {
    if (!esRamaObj(r)) continue;
    const tieneGrafo = r.principal
      ? Boolean(p.ros)
      : Boolean(porRama && Object.hasOwn(porRama, r.id) && porRama[r.id]);
    if (tieneGrafo) conGrafo.push(r);
  }
  if (conGrafo.length < 2 || !conGrafo.some((r) => Boolean(r.principal))) return [];
  return conGrafo;
}

/** Rama principal de `ramasDe(p)` o `null` si el proyecto no tiene ramas con grafo. */
export function ramaPrincipal(p: ProyectoConRamas | null | undefined): RamaCodigo | null {
  return ramasDe(p).find((r) => Boolean(r.principal)) ?? null;
}

/** Grafo ROS crudo de la rama pedida (o de la principal si no se indica `id`), o `null` si no existe. */
export function rosDeRama(p: ProyectoConRamas | null | undefined, id?: string): RosGraph | null {
  if (!p || typeof p !== "object") return null;
  const ramas = ramasDe(p);
  if (!ramas.length) {
    return id === undefined ? (p.ros ?? null) : null;
  }
  const principal = ramas.find((r) => Boolean(r.principal))!;
  if (id === undefined || id === principal.id) return p.ros ?? null;
  const rama = ramas.find((r) => r.id === id);
  if (!rama) return null;
  const porRama = p.rosPorRama;
  return porRama && Object.hasOwn(porRama, rama.id) ? (porRama[rama.id] ?? null) : null;
}

export const vistaDeRama = (r: Pick<RamaCodigo, "id" | "principal">): string =>
  r.principal ? "ros" : `ros-${r.id}`;

export const urlGrafoRama = (pid: string, r: Pick<RamaCodigo, "id" | "principal">): string =>
  `/${pid}/${vistaDeRama(r)}.json`;

/** Vistas JSON del grafo que debe publicar el build para el proyecto `p`. */
export function vistasGrafo(p: ProyectoConRamas | null | undefined): VistaGrafo[] {
  if (!p || typeof p !== "object") return [{ view: "paginas", rama: null }];
  const ramas = ramasDe(p);
  if (ramas.length) {
    return [
      ...ramas.map((r) => ({ view: vistaDeRama(r), rama: r.id })),
      { view: "paginas", rama: null },
    ];
  }
  const tieneRos = Boolean(p.ros) && (typeof p.rosNodes === "number" ? p.rosNodes > 0 : p.ros!.nodes.length > 0);
  return tieneRos
    ? [{ view: "ros", rama: null }, { view: "paginas", rama: null }]
    : [{ view: "paginas", rama: null }];
}

/** Conteo de nodos por rama (en el orden declarado), o `[]` si el proyecto no tiene ramas con grafo. */
export function estadosPorRama(p: ProyectoConRamas | null | undefined): EstadoRama[] {
  const ramas = ramasDe(p);
  if (!ramas.length) return [];
  return ramas.map((r) => {
    const g = rosDeRama(p, r.id);
    return {
      id: r.id,
      etiqueta: r.etiqueta,
      principal: Boolean(r.principal),
      conteo: conteoNodos(g?.nodes ?? []),
    };
  });
}
