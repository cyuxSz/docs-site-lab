// Lógica pura de la portada de proyecto (/<p>/). Sin fs ni DOM: lo usan build y navegador.
import { novedades } from "./novedades.ts";
import type { Ruta } from "./rutas.ts";

interface AreaPortada { id: string; titulo: string; href?: string }

const AREAS_BASE: readonly AreaPortada[] = [
  { id: "software", titulo: "Software" },
  { id: "electronica", titulo: "Electrónica" },
  { id: "mecanica", titulo: "Mecánica" },
];

/** La plantilla siempre muestra las tres disciplinas base, sin inventar destinos ni ocultar áreas configuradas. */
export function areasDePortada(tarjetas: readonly AreaPortada[], tieneSoftware = true): AreaPortada[] {
  const porId = new Map(tarjetas.filter((area) => tieneSoftware || area.id !== "software").map((area) => [area.id, area]));
  const base = AREAS_BASE.map((area) => ({ ...(porId.get(area.id) ?? area) }));
  const idsBase = new Set(base.map((area) => area.id));
  return [...base, ...tarjetas.filter((area) => !idsBase.has(area.id))];
}

/** No enlazar rutas inventadas: la guía debe existir entre las páginas compiladas. */
export function rutaGuiadaDePortada(proyecto: string, paginas: readonly { route: string }[]): string | undefined {
  const ruta = `/${proyecto}/rutas/`;
  return paginas.find((pagina) => pagina.route === ruta)?.route;
}

export interface NovedadDestacada {
  route: string;
  titulo: string;
  iso: string;
  dia: number;
  mes: string;
}

interface PaginaFecha {
  route: string;
  title: string;
  type: string;
  updated?: string | null;
}

const PROHIBIDAS = new Set(["__proto__", "constructor", "prototype"]);
const FMT_MONTERREY = new Intl.DateTimeFormat("es-MX", {
  day: "numeric",
  month: "short",
  timeZone: "America/Monterrey",
});

/** Reparte las rutas reales por área en el orden dado; las de disciplina van a su área y el resto a `software`. */
export function rutasPorArea(rutas: unknown, areas: readonly string[] | unknown): Record<string, Ruta[]> {
  const out: Record<string, Ruta[]> = {};
  if (!Array.isArray(areas)) return out;
  for (const a of areas) {
    if (typeof a !== "string" || !a || PROHIBIDAS.has(a) || Object.hasOwn(out, a)) continue;
    out[a] = [];
  }
  if (!Array.isArray(rutas)) return out;
  const tieneSoftware = Object.hasOwn(out, "software");
  for (const r of rutas) {
    if (!r || typeof r !== "object") continue;
    const { id, nombre, pasos } = r as { id?: unknown; nombre?: unknown; pasos?: unknown };
    if (typeof id !== "string" || !id || PROHIBIDAS.has(id)) continue;
    const limpia: Ruta = {
      id,
      nombre: typeof nombre === "string" ? nombre : id,
      pasos: Array.isArray(pasos) ? (pasos as Ruta["pasos"]) : [],
    };
    if (Object.hasOwn(out, id)) out[id].push(limpia);
    else if (tieneSoftware) out.software.push(limpia);
  }
  return out;
}

/** Página más reciente (excluye `type: "meta"` y fechas inválidas) con día y mes corto en `America/Monterrey`. */
export function novedadDestacada(pageList: readonly unknown[] | unknown): NovedadDestacada | null {
  if (!Array.isArray(pageList)) return null;
  const candidatas = pageList.filter(
    (p): p is PaginaFecha =>
      Boolean(p) &&
      typeof p === "object" &&
      typeof (p as PaginaFecha).route === "string" &&
      typeof (p as PaginaFecha).title === "string" &&
      typeof (p as PaginaFecha).type === "string",
  );
  const [primera] = novedades(candidatas as Parameters<typeof novedades>[0], "", 1);
  if (!primera) return null;
  const fecha = new Date(primera.updated);
  const partes = FMT_MONTERREY.formatToParts(fecha);
  const dia = Number(partes.find((x) => x.type === "day")?.value ?? "");
  const mes = (partes.find((x) => x.type === "month")?.value ?? "").replace(/\.$/, "").toLowerCase();
  if (!Number.isFinite(dia) || !mes) return null;
  return {
    route: primera.route,
    titulo: primera.title,
    iso: primera.updated,
    dia,
    mes,
  };
}

/** Índice de la siguiente pestaña por teclado (`ArrowRight`, `ArrowLeft`, `Home`, `End`) o `null` si no aplica. */
export function siguientePestana(actual: number, total: number, key: string): number | null {
  if (!Number.isInteger(total) || total <= 0) return null;
  const base = Number.isInteger(actual) && actual >= 0 && actual < total ? actual : 0;
  if (key === "ArrowRight") return (base + 1) % total;
  if (key === "ArrowLeft") return (base - 1 + total) % total;
  if (key === "Home") return 0;
  if (key === "End") return total - 1;
  return null;
}
