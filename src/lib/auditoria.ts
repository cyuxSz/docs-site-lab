// Lógica pura del estado de auditoría (sin DOM): la insignia de cada página y las listas de /<id>/auditoria/.
// La usan el build (.astro) y el navegador. Los estados salen de tools/auditoria.mjs, la fuente única.
// Lo que devuelve es texto y rutas internas ya comprobadas; quien pinta usa textContent.
import { ESTADOS_AUDITORIA, ETIQUETAS_AUDITORIA, esEstadoAuditoria } from "../../tools/auditoria.mjs";
import { enlaceHilo } from "./comentarios.ts";

export const ESTADOS: readonly string[] = ESTADOS_AUDITORIA;
const ETIQUETAS: Record<string, string> = ETIQUETAS_AUDITORIA;
const SIN_AUDITAR = "sin-auditar";
const EN_REVISION = "en-revision";

// Texto visible de la insignia, o null si el valor no es un estado conocido (no se pinta nada).
export function etiquetaEstado(estado: unknown): string | null {
  return esEstadoAuditoria(estado) ? ETIQUETAS[estado as string] : null;
}

// Clases de la insignia, o null si el valor no es un estado conocido.
export function claseEstado(estado: unknown): string | null {
  return esEstadoAuditoria(estado) ? `badge badge-${estado}` : null;
}

export const TEXTO_CAMBIO_AUDITORIA = "Cambió después de auditarse";
// Una página auditada conserva su estado aunque se edite; esto dice si se guardó algo después de auditarla.
// Sin fechas válidas no se afirma nada.
export function cambioTrasAuditoria(auditoria: unknown, actualizado: unknown): boolean {
  const a = auditoria as { estado?: unknown; cambiado?: unknown } | null | undefined;
  if (a?.estado !== "auditada" || typeof a.cambiado !== "string" || typeof actualizado !== "string") return false;
  return Date.parse(actualizado) > Date.parse(a.cambiado);
}

export interface Pendiente {
  titulo: string;
  href: string;
  origen: string;
}
export interface Pendientes {
  sinAuditar: Pendiente[];
  enRevision: Pendiente[];
}

const ID_PROYECTO = /^[A-Za-z0-9_-]+$/;
const DISCIPLINA = /^[a-z0-9-]{1,30}$/;
const SLUG = /^[a-z0-9-]{1,60}$/;
// Ruta interna de una página: empieza en una sola barra y no trae esquema, barras invertidas, espacios ni «..».
const RUTA_INTERNA = /^\/(?!\/)[^\s\\:?#]*\/$/;
// Página con comentarios: la misma forma que valida la API (/<proyecto>/<segmento>/.../).
const PAGINA = /^\/[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)+\/$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const porTitulo = (a: Pendiente, b: Pendiente) => a.titulo.localeCompare(b.titulo, "es", { sensitivity: "base" }) || (a.href < b.href ? -1 : a.href > b.href ? 1 : 0);

function repartir(items: { estado: string; pendiente: Pendiente }[]): Pendientes {
  return {
    sinAuditar: items.filter((x) => x.estado === SIN_AUDITAR).map((x) => x.pendiente).sort(porTitulo),
    enRevision: items.filter((x) => x.estado === EN_REVISION).map((x) => x.pendiente).sort(porTitulo),
  };
}

// Páginas de la wiki (pageList del build) que declaran «sin-auditar» o «en-revision». Las que no traen estado no cuentan.
export function pendientesSoftware(paginas: unknown): Pendientes {
  const items: { estado: string; pendiente: Pendiente }[] = [];
  if (Array.isArray(paginas)) {
    for (const p of paginas) {
      if (!p || typeof p !== "object") continue;
      const { estado, route, title } = p as { estado?: unknown; route?: unknown; title?: unknown };
      if (estado !== SIN_AUDITAR && estado !== EN_REVISION) continue;
      if (typeof route !== "string" || !RUTA_INTERNA.test(route) || route.includes("..")) continue;
      items.push({ estado, pendiente: { titulo: typeof title === "string" && title ? title : route, href: route, origen: "Software" } });
    }
  }
  return repartir(items);
}

// Índice de una disciplina (GET /api/hardware/): páginas en `paginas` y su estado en el mapa `auditoria`.
// Una página sin dato cuenta como sin auditar. Los slugs que no tienen la forma esperada se descartan.
export function pendientesHardware(resp: unknown, ctx: { proyecto: string; disciplina: string; etiqueta: string }): Pendientes {
  const items: { estado: string; pendiente: Pendiente }[] = [];
  const r = resp as { paginas?: unknown; auditoria?: unknown } | null;
  const valido = ctx && typeof ctx.proyecto === "string" && ID_PROYECTO.test(ctx.proyecto) && typeof ctx.disciplina === "string" && DISCIPLINA.test(ctx.disciplina);
  if (valido && r && typeof r === "object" && Array.isArray(r.paginas)) {
    const mapa = r.auditoria && typeof r.auditoria === "object" && !Array.isArray(r.auditoria) ? (r.auditoria as Record<string, unknown>) : {};
    const origen = typeof ctx.etiqueta === "string" && ctx.etiqueta ? ctx.etiqueta : ctx.disciplina;
    for (const p of r.paginas) {
      if (!p || typeof p !== "object") continue;
      const { slug, titulo } = p as { slug?: unknown; titulo?: unknown };
      if (typeof slug !== "string" || !SLUG.test(slug)) continue;
      const guardado = Object.hasOwn(mapa, slug) ? mapa[slug] : undefined;
      const estado = esEstadoAuditoria(guardado) ? (guardado as string) : SIN_AUDITAR;
      items.push({ estado, pendiente: { titulo: typeof titulo === "string" && titulo ? titulo : slug, href: `/${ctx.proyecto}/${ctx.disciplina}/?p=${slug}`, origen } });
    }
  }
  return repartir(items);
}

export interface RevisionAbierta {
  pagina: string;
  href: string;
  autor: string | null;
  extracto: string;
  creado: string;
}

// Hilos «revision» abiertos del listado del proyecto (GET /api/comentarios/?proyecto=), con el enlace al comentario.
// Se descartan las páginas y los ids que no tengan la forma esperada.
export function revisionesAbiertas(resp: unknown, disciplinas: string[] = []): RevisionAbierta[] {
  const out: RevisionAbierta[] = [];
  const paginas = (resp as { paginas?: unknown } | null)?.paginas;
  if (!Array.isArray(paginas)) return out;
  const discs = Array.isArray(disciplinas) ? disciplinas.filter((d) => typeof d === "string" && DISCIPLINA.test(d)) : [];
  for (const p of paginas) {
    if (!p || typeof p !== "object") continue;
    const { pagina, hilos } = p as { pagina?: unknown; hilos?: unknown };
    if (typeof pagina !== "string" || !PAGINA.test(pagina) || !Array.isArray(hilos)) continue;
    for (const h of hilos) {
      if (!h || typeof h !== "object") continue;
      const { id, tipo, autor, extracto, creado } = h as { id?: unknown; tipo?: unknown; autor?: unknown; extracto?: unknown; creado?: unknown };
      if (tipo !== "revision" || typeof id !== "string" || !UUID.test(id)) continue;
      out.push({
        pagina,
        href: enlaceHilo(pagina, id, discs),
        autor: typeof autor === "string" && autor ? autor : null,
        extracto: typeof extracto === "string" ? extracto : "",
        creado: typeof creado === "string" ? creado : "",
      });
    }
  }
  return out;
}

// Cuerpo del POST a /api/hardware/ que cambia el estado de una página (el permiso lo decide el servidor).
export const cuerpoAuditoria = (proyecto: string, disciplina: string, pagina: string, estado: string) => ({ proyecto, disciplina, accion: "auditoria", pagina, estado });
