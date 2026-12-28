// Progreso de lectura de páginas por proyecto en localStorage. Puro: almacén inyectado, nunca lanza.
import type { Almacen } from "./rutas.ts";

export const claveLeidas = (p: string): string => `lectura:${p}:leidas`;
// Solo se usa para el ámbito del anillo de Software; no cambia el rol guardado.
export const claveRolOmitidoSoftware = (p: string): string => `lectura:${p}:rolOmitido`;

/**
 * La ruta como la da el navegador («operaci%C3%B3n»); el índice la trae sin codificar. Se puede repetir sin que cambie: lo que ya
 * lleva «%» se queda igual. Lo que va tras «?» no se toca.
 */
export const comoEnNavegador = (ruta: string): string =>
  ruta.replace(/^\/(?!\/)[^?]*/, (camino) => {
    try {
      return new URL(camino, "https://portal.invalid").pathname;
    } catch {
      return camino;
    }
  });

function normalizarRuta(p: string, ruta: unknown): string | null {
  if (!p || typeof p !== "string" || !/^[\w-]+$/.test(p)) return null;
  if (typeof ruta !== "string") return null;
  const sinHash = comoEnNavegador(ruta.split("#")[0]);
  if (!sinHash.startsWith(`/${p}/`)) return null;
  return sinHash;
}

/** Rutas únicas leídas por el usuario que pertenecen a `/<p>/`. */
export function leidas(alm: Almacen | null | undefined, p: string): string[] {
  if (!alm || !p || typeof p !== "string" || !/^[\w-]+$/.test(p)) return [];
  try {
    const raw = alm.get(claveLeidas(p));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const vistas = new Set<string>();
    const out: string[] = [];
    for (const item of parsed) {
      const limpia = normalizarRuta(p, item);
      if (limpia && !vistas.has(limpia)) {
        vistas.add(limpia);
        out.push(limpia);
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Registra una ruta como leída sin hash ni duplicados; ignora rutas externas o de otro proyecto. */
export function marcarLeida(alm: Almacen | null | undefined, p: string, ruta: string): void {
  const limpia = normalizarRuta(p, ruta);
  if (!alm || !limpia) return;
  try {
    const actuales = leidas(alm, p);
    if (actuales.includes(limpia)) return;
    alm.set(claveLeidas(p), JSON.stringify([...actuales, limpia]));
  } catch {}
}

/** Cuántas de `rutas` figuran en `leidasLista`. */
export function contarLeidas(leidasLista: readonly string[], rutas: readonly string[]): number {
  if (!Array.isArray(leidasLista) || !Array.isArray(rutas)) return 0;
  const vistas = new Set(leidasLista.map(comoEnNavegador));
  const unicas = new Set(rutas.map(comoEnNavegador));
  let total = 0;
  for (const r of unicas) {
    if (vistas.has(r)) total++;
  }
  return total;
}

/** Cuántas rutas únicas en `leidasLista` empiezan por `prefijo`. */
export function contarConPrefijo(leidasLista: readonly string[], prefijo: string): number {
  if (!Array.isArray(leidasLista) || typeof prefijo !== "string" || !prefijo) return 0;
  const vistas = new Set(leidasLista);
  let total = 0;
  for (const r of vistas) {
    if (typeof r === "string" && r.startsWith(prefijo)) total++;
  }
  return total;
}

/** Etiqueta accesible del anillo de lectura. */
export function etiquetaLectura(n: number, m: number): string {
  return `Has leído ${n} de ${m} ${m === 1 ? "página" : "páginas"}`;
}

const IDS_NO_PROYECTO = new Set([
  "admin",
  "acerca",
  "guia",
  "borrado",
  "auth",
  "api",
  "pagefind",
  "_astro",
  "vendor",
  "excalidraw",
  "404",
  "sin-conexion",
  "leer-sin-conexion",
  "cdn-cgi",
]);
const SEGS_NO_PAGINA = new Set(["software", "grafo", "limpieza", "novedades", "comentarios", "auditoria"]);
const DISCIPLINAS_HW = new Set(["electronica", "mecanica"]);

/**
 * Rutas de la wiki que se pueden registrar como leídas: ni las internas, ni la raíz (es el tablero de Software), ni las que
 * tapa una disciplina del proyecto.
 */
export function rutasLegibles(paginas: readonly { route: string; type?: string }[], disciplinas: readonly string[] = []): string[] {
  const tapada = (ruta: string) => disciplinas.includes(ruta.split("/").filter(Boolean).slice(1).join("/"));
  return paginas.filter((p) => p.type !== "meta" && !tapada(p.route) && rutaParaMarcar(p.route, "", true)?.ruta === p.route).map((p) => p.route);
}

/**
 * Normaliza la ruta a marcar como leída al abrir una página (wiki o hardware `?p=`); `null` fuera de página. `esWiki`: se sabe
 * que es de la wiki, donde puede haber un `electronica.md` si el proyecto no tiene esa disciplina.
 */
export function rutaParaMarcar(pathname: unknown, search: unknown, esWiki = false): { proyecto: string; ruta: string } | null {
  if (typeof pathname !== "string" || !pathname.startsWith("/")) return null;
  const path = pathname.split(/[?#]/)[0];
  const segs = path.split("/").filter(Boolean);
  if (segs.length < 2) return null;

  const proyecto = segs[0];
  if (!/^[\w-]+$/.test(proyecto) || IDS_NO_PROYECTO.has(proyecto.toLowerCase())) return null;

  const segundo = segs[1];
  if (segundo.toLowerCase() === "img") return null;
  if (segs.length === 2 && SEGS_NO_PAGINA.has(segundo)) return null;

  const consulta = typeof search === "string" ? search : "";
  const paramP = consulta ? new URLSearchParams(consulta).get("p") : null;
  const esHardware = !esWiki && segs.length === 2 && (DISCIPLINAS_HW.has(segundo) || paramP !== null);
  if (esHardware) {
    if (!paramP || !paramP.trim()) return null;
    return { proyecto, ruta: `/${proyecto}/${segundo}/?p=${encodeURIComponent(paramP)}` };
  }

  return { proyecto, ruta: path };
}
