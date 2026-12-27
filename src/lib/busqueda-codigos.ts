// «Coincidencias exactas» del buscador: qué secciones nombran el código escrito. El índice lo escribe tools/indice-codigos.mjs.
import { buscarConPrecision, extraerCodigosTecnicos, type EntradaBusquedaExacta } from "./busqueda-exacta.ts";

export interface PaginaCodigos {
  ruta: string;
  titulo: string;
  secciones: [ancla: string, seccion: string, codigos: string[]][];
}
export interface FilaCodigo {
  titulo: string;
  href: string;
  origen: string;
  extracto: string;
  igual: boolean; // el código es el escrito, no uno que empieza así
}

export const MAX_CODIGOS = 6;
const codigoSolo = (texto: string) => texto.trim().toLowerCase();

/** ¿Lo escrito es un solo código? Una frase la resuelve mejor Pagefind. */
export function pareceCodigo(texto: string): boolean {
  const t = codigoSolo(texto);
  return t.length >= 3 && !/\s/.test(t) && (t.startsWith("/") || extraerCodigosTecnicos(t).some((c) => codigoSolo(c) === t));
}

/** null si el archivo no tiene la forma esperada (otra versión, o la página de entrada en vez del índice). */
export function leerIndice(datos: unknown): PaginaCodigos[] | null {
  const d = datos as { v?: unknown; paginas?: unknown } | null;
  return d?.v === 1 && Array.isArray(d.paginas) ? (d.paginas as PaginaCodigos[]) : null;
}

/** Títulos de todas las páginas de la wiki que se pueden buscar. */
export function leerTitulos(datos: unknown): { ruta: string; titulo: string }[] {
  const lista = (datos as { titulos?: unknown } | null)?.titulos;
  return (Array.isArray(lista) ? lista : []).flatMap((t) => (Array.isArray(t) && typeof t[0] === "string" && /^\/(?!\/)/.test(t[0]) && typeof t[1] === "string" ? [{ ruta: t[0], titulo: t[1] }] : []));
}

/** Una fila por página, con la primera sección que mejor coincide: primero los códigos iguales, luego los que empiezan así. */
export function buscarCodigos(paginas: readonly PaginaCodigos[], texto: string, max = MAX_CODIGOS): { filas: FilaCodigo[]; total: number } {
  const t = codigoSolo(texto);
  if (!pareceCodigo(t)) return { filas: [], total: 0 };
  const lugares = new Map<string, { pagina: PaginaCodigos; ancla: string; seccion: string }>();
  const entradas: EntradaBusquedaExacta[] = [];
  paginas.forEach((pagina, i) =>
    pagina.secciones.forEach(([ancla, seccion, codigos], j) => {
      const id = `${i}.${j}`;
      lugares.set(id, { pagina, ancla, seccion });
      entradas.push({ id, titulo: "", ruta: "", tipo: "wiki", codigos, texto: "" });
    }),
  );
  const vistas = new Set<PaginaCodigos>();
  const filas: FilaCodigo[] = [];
  for (const r of buscarConPrecision(entradas, t, { habilitada: true })) {
    const { pagina, ancla, seccion } = lugares.get(r.id)!;
    const codigo = r.codigos.find((c) => codigoSolo(c) === t) ?? r.codigos.find((c) => codigoSolo(c).startsWith(t));
    if (!codigo || vistas.has(pagina)) continue;
    vistas.add(pagina);
    filas.push({ titulo: pagina.titulo, href: pagina.ruta + (ancla ? `#${encodeURIComponent(ancla)}` : ""), origen: codigo, extracto: seccion === pagina.titulo ? "" : seccion, igual: codigoSolo(codigo) === t });
  }
  return { filas: filas.slice(0, max), total: filas.length };
}

export interface Coincidencias {
  filas: FilaCodigo[];
  total: number;
}
const RESERVA = 2;

/** Wiki y hardware en una lista: primero lo igual. Con muchas páginas de la wiki, el hardware conserva dos filas. */
export function unirCoincidencias(wiki: Coincidencias, hardware: Coincidencias, max = MAX_CODIGOS): Coincidencias {
  const [wi, wp, hi, hp] = [wiki, hardware].flatMap(({ filas }) => [filas.filter((f) => f.igual), filas.filter((f) => !f.igual)]);
  const libres = max - Math.min(RESERVA, hi.length);
  return { filas: [...wi.slice(0, libres), ...hi, ...wi.slice(libres), ...wp, ...hp].slice(0, max), total: wiki.total + hardware.total };
}
