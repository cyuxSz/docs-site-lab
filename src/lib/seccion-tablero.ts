// Lógica pura del tablero de la sección /<p>/software/: grupos, objetivo de lectura por ruta y tramos.
import type { PageInfo } from "./data.ts";
import { comoEnNavegador } from "./progreso-lectura.ts";
import type { Ruta } from "./rutas.ts";

export interface GrupoSeccionInput {
  id: string;
  label: string;
  pages: PageInfo[];
}

export interface GrupoTablero {
  id: string;
  nombre: string;
  peso: 1 | 2;
  visibles: PageInfo[];
  resto: PageInfo[];
  rutas: string[];
}

export interface ObjetivoLectura {
  rutas: string[];
  ruta: string | null;
}

const VISIBLES_POR_GRUPO = 3;
const UMBRAL_PESO_DOBLE = 5;

/** Convierte la salida de `sections(pageList)` en grupos de tablero con 3 visibles, resto tras «+N» y peso 2 si >5 páginas. */
export function gruposTablero(grupos: readonly unknown[] | unknown): GrupoTablero[] {
  if (!Array.isArray(grupos)) return [];
  const salida: GrupoTablero[] = [];
  for (const item of grupos) {
    if (!item || typeof item !== "object") continue;
    const raw = item as { id?: unknown; label?: unknown; pages?: unknown };
    if (typeof raw.id !== "string" || !raw.id) continue;
    if (!Array.isArray(raw.pages)) continue;
    const paginas = raw.pages.filter(
      (p): p is PageInfo => Boolean(p) && typeof p === "object" && typeof (p as PageInfo).route === "string" && (p as PageInfo).route.length > 0,
    );
    if (paginas.length === 0) continue;
    const nombre = typeof raw.label === "string" && raw.label ? raw.label : raw.id;
    salida.push({
      id: raw.id,
      nombre,
      peso: paginas.length > UMBRAL_PESO_DOBLE ? 2 : 1,
      visibles: paginas.slice(0, VISIBLES_POR_GRUPO),
      resto: paginas.slice(VISIBLES_POR_GRUPO),
      rutas: paginas.map((p) => p.route),
    });
  }
  return salida;
}

/** Etiqueta del botón «+N» / «Menos». */
export function textoMasN(abierto: boolean, n: number): string {
  return abierto ? "Menos" : `+${n}`;
}

/** Páginas objetivo de lectura dentro de la sección: intersección con `ruta` (en el orden de la sección) o todas si falta o no cruza. */
export function objetivoLectura(rutasSeccion: readonly unknown[] | unknown, ruta: Ruta | null | undefined | unknown): ObjetivoLectura {
  if (!Array.isArray(rutasSeccion)) return { rutas: [], ruta: null };
  const todas = rutasSeccion.filter((r): r is string => typeof r === "string" && r.length > 0);
  if (!ruta || typeof ruta !== "object") return { rutas: todas, ruta: null };
  const r = ruta as { nombre?: unknown; id?: unknown; pasos?: unknown };
  if (!Array.isArray(r.pasos)) return { rutas: todas, ruta: null };
  const enRuta = new Set<string>();
  for (const paso of r.pasos) {
    if (!paso || typeof paso !== "object") continue;
    const route = (paso as { route?: unknown }).route;
    if (typeof route !== "string" || !route) continue;
    enRuta.add(route.split("#")[0]);
  }
  const cruce = todas.filter((x) => enRuta.has(x));
  if (cruce.length === 0) return { rutas: todas, ruta: null };
  const nombre = typeof r.nombre === "string" && r.nombre ? r.nombre : typeof r.id === "string" && r.id ? r.id : null;
  return { rutas: cruce, ruta: nombre };
}

/** Un booleano por página del grupo que entra en `objetivo`, indicando si consta en `leidas`. */
export function tramosGrupo(
  rutasGrupo: readonly unknown[] | unknown,
  objetivo: readonly unknown[] | unknown,
  leidas: readonly unknown[] | unknown,
): boolean[] {
  if (!Array.isArray(rutasGrupo) || !Array.isArray(objetivo)) return [];
  const objSet = new Set(objetivo.filter((x): x is string => typeof x === "string" && x.length > 0));
  const leidasSet = new Set(Array.isArray(leidas) ? leidas.filter((x): x is string => typeof x === "string" && x.length > 0).map(comoEnNavegador) : []);
  const out: boolean[] = [];
  for (const r of rutasGrupo) {
    if (typeof r === "string" && objSet.has(r)) out.push(leidasSet.has(comoEnNavegador(r)));
  }
  return out;
}

/** Texto del ámbito bajo el anillo de lectura de la sección. */
export function textoAmbito(nombreRuta: string | null | undefined): string {
  return nombreRuta ? `Según la ruta ${nombreRuta}` : "Todas las páginas de la sección";
}
