// Lógica pura de la rama del código elegida (sin DOM ni APIs del navegador).
import { conteoNodos, type ConteoNodos } from "./conteos.ts";
import { ramasDe, rosDeRama, urlGrafoRama, type ProyectoConRamas } from "./ramas.ts";

export interface OpcionRama {
  id: string;
  etiqueta: string;
  principal: boolean;
  url: string;
}

export interface AvisoRama {
  texto: string;
  enlace: string;
  principal: string;
}

export interface NodoPaqueteRama {
  id: string;
  label: string;
  status?: string;
}

export interface PaqueteRama {
  id: string;
  etiqueta: string;
  principal: boolean;
  nodos: NodoPaqueteRama[];
}

export interface ChipEstado {
  estado: "en_uso" | "legado" | "sin_uso" | "roto";
  clase: string;
  texto: string;
  n: number;
}

type OpcionMin = Pick<OpcionRama, "id" | "etiqueta" | "principal">;

/** Opciones del selector de rama para un proyecto con varias ramas con grafo, en el orden declarado. */
export function opcionesRama(p: (ProyectoConRamas & { id: string }) | null | undefined): OpcionRama[] {
  if (!p || typeof p.id !== "string" || !p.id) return [];
  return ramasDe(p).map((r) => ({
    id: r.id,
    etiqueta: r.etiqueta,
    principal: Boolean(r.principal),
    url: urlGrafoRama(p.id, r),
  }));
}

/** Clave de localStorage por proyecto para recordar la rama elegida entre la wiki y el grafo. */
export const claveRama = (pid: string): string => `rama-codigo:${pid}`;

/** Rama activa: ?rama= exacto > valor guardado exacto > rama principal; null si no hay opciones. */
export function ramaElegida(
  opciones: readonly Pick<OpcionRama, "id" | "principal">[],
  search: string,
  guardada: string | null,
): string | null {
  if (!opciones.length) return null;
  const esValida = (v: string | null): v is string => typeof v === "string" && opciones.some((o) => o.id === v);
  const deUrl = new URLSearchParams(search ?? "").get("rama");
  if (esValida(deUrl)) return deUrl;
  if (esValida(guardada)) return guardada;
  return (opciones.find((o) => o.principal) ?? opciones[0]).id;
}

export const AVISO_RAMA_NO_DISPONIBLE = "La rama de este enlace no está disponible. No se aplicó su selección al grafo actual.";

/** La principal puede publicarse sola, sin opciones de selector. */
export function ramaExplicitaNoDisponible(
  opciones: readonly Pick<OpcionRama, "id">[], search: string, principalId: string | null = null,
): boolean {
  const id = new URLSearchParams(search).get("rama");
  return id !== null && id !== principalId && !opciones.some((r) => r.id === id);
}

/** Quita solo parámetros que identificarían elementos en la rama retirada. */
export function sinContextoRama(search: string): string {
  const q = new URLSearchParams(search);
  for (const k of ["rama", "node", "config", "seccion", "comparar", "desde", "hasta", "legado", "sinuso"]) q.delete(k);
  const s = q.toString();
  return s ? "?" + s : "";
}

/** Query string con ?rama=<id> solo cuando la rama es válida y no es la principal; conserva el resto. */
export function buscarConRama(
  search: string,
  opciones: readonly Pick<OpcionRama, "id" | "principal">[],
  id: string,
): string {
  const q = new URLSearchParams(search ?? "");
  const op = opciones.find((o) => o.id === id);
  if (!op || op.principal) q.delete("rama");
  else q.set("rama", op.id);
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Los enlaces a datos de una rama deben ganar a cualquier preferencia del destinatario. */
export function buscarConRamaExplicita(
  search: string, opciones: readonly Pick<OpcionRama, "id">[], id: string,
): string {
  const q = new URLSearchParams(search ?? "");
  if (opciones.some((o) => o.id === id)) q.set("rama", id);
  const s = q.toString();
  return s ? "?" + s : "";
}

const rolDe = (etiqueta: string): string | null => {
  const i = etiqueta.indexOf(":");
  if (i <= 0) return null;
  const rol = etiqueta.slice(0, i).trim().toLowerCase();
  return rol || null;
};

/** Aviso para la rama no principal, o null si la activa es la principal, es desconocida o no hay opciones. */
export function avisoRama(opciones: readonly OpcionMin[], id: string): AvisoRama | null {
  if (!opciones.length) return null;
  const activa = opciones.find((o) => o.id === id);
  if (!activa || activa.principal) return null;
  const principal = opciones.find((o) => o.principal);
  if (!principal) return null;
  const rolActiva = rolDe(activa.etiqueta);
  const rolPrincipal = rolDe(principal.etiqueta);
  const texto =
    rolActiva && rolPrincipal
      ? `Estás viendo ${activa.id}, la rama de ${rolActiva}. El ${rolPrincipal} corre ${principal.id}.`
      : `Estás viendo ${activa.id}. La rama principal es ${principal.id}.`;
  return { texto, enlace: `Ver ${principal.id}`, principal: principal.id };
}

/** Conteo de nodos del repo (kind === "node", sin soloPlan) sobre un GraphData ya armado. */
export function conteoDeGrafo(
  g: { nodes?: readonly { kind: string; status?: string; soloPlan?: boolean }[] } | null | undefined,
): ConteoNodos {
  const nodos = (g?.nodes ?? [])
    .filter((n) => n.kind === "node" && !n.soloPlan)
    .map((n) => ({ category: "ros2_node", status: n.status }));
  return conteoNodos(nodos);
}

/** Nodos ros2_node de un paquete en cada rama (orden declarado); [] si no hay ramas o ninguna tiene nodos. */
export function nodosPaqueteRamas(
  p: ProyectoConRamas | null | undefined,
  pkg: string | null | undefined,
): PaqueteRama[] {
  if (!pkg) return [];
  const ramas = ramasDe(p);
  if (!ramas.length) return [];
  const bloques = ramas.map((r) => {
    const ros = rosDeRama(p, r.id);
    const nodos = (ros?.nodes ?? [])
      .filter((n) => n.category === "ros2_node" && n.package === pkg)
      .map((n) => ({ id: n.id, label: n.label, status: n.status }));
    return {
      id: r.id,
      etiqueta: r.etiqueta,
      principal: Boolean(r.principal),
      nodos,
    };
  });
  return bloques.some((b) => b.nodos.length > 0) ? bloques : [];
}

const ORDEN_CHIPS = [
  ["en_uso", "enUso", "En uso"],
  ["legado", "legado", "Legado"],
  ["sin_uso", "sinUso", "Sin uso"],
  ["roto", "rotos", "Roto"],
] as const;

/** Chips de resumen por estado (solo los que tienen n > 0), en orden fijo. */
export function chipsEstado(conteo: ConteoNodos): ChipEstado[] {
  const out: ChipEstado[] = [];
  for (const [estado, clave, texto] of ORDEN_CHIPS) {
    const n = conteo[clave];
    if (n > 0) out.push({ estado, clase: `badge-${estado}`, texto, n });
  }
  return out;
}
