// Resultados de Electrónica y Mecánica en el buscador. Lógica pura: valida la respuesta de /api/hardware?buscar= y da
// texto y rutas internas; quien pinta usa textContent.
import type { Coincidencias } from "./busqueda-codigos.ts";

export const MIN_LETRAS = 2;

const ID = /^[A-Za-z0-9_-]+$/;
const AREAS: Record<string, string> = { electronica: "Electrónica", mecanica: "Mecánica" };

export interface FilaHardware {
  titulo: string;
  href: string;
  origen: string;
  extracto: string;
}

/** null si la respuesta no sirve (error o sin conexión); una fila mal formada se descarta. */
export function filasHardware(respuesta: unknown): FilaHardware[] | null {
  const lista = (respuesta as { resultados?: unknown } | null)?.resultados;
  if (!Array.isArray(lista)) return null;
  return lista.flatMap((r) => {
    const base = filaBase(r);
    return base ? [{ ...base, extracto: typeof r.extracto === "string" ? r.extracto : "" }] : [];
  });
}

function filaBase(r: any): Omit<FilaHardware, "extracto"> | null {
  const validos = [r?.proyecto, r?.disciplina, r?.slug].every((x) => typeof x === "string" && ID.test(x));
  if (!validos) return null;
  const proyecto = typeof r.nombre === "string" && r.nombre ? r.nombre.split(" · ")[0] : r.proyecto;
  return {
    titulo: typeof r.titulo === "string" && r.titulo ? r.titulo : r.slug,
    href: `/${r.proyecto}/${r.disciplina}/?p=${r.slug}`,
    origen: `${proyecto} · ${Object.hasOwn(AREAS, r.disciplina) ? AREAS[r.disciplina] : r.disciplina}`,
  };
}

const ANCLA = /^s-[a-z0-9-]+$/;

/** Páginas con un título casi igual a lo escrito, que solo llegan cuando no hubo ningún resultado. */
export const filasParecidas = (respuesta: unknown): FilaHardware[] =>
  filasHardware({ resultados: (respuesta as { parecidas?: unknown } | null)?.parecidas }) ?? [];

/** Cuántas páginas de la wiki encontró Pagefind según lo que pintó; null mientras busca. */
export function contarWiki(caja: ParentNode): number | null {
  const lista = caja.querySelector(".pagefind-ui__results");
  if (!lista) return null;
  if (!lista.children.length) return 0;
  // Solo pinta las primeras; el total va al principio de su aviso.
  const total = /^[\d.,\s]+/.exec(caja.querySelector(".pagefind-ui__message")?.textContent ?? "")?.[0].replace(/\D/g, "");
  return Number(total) || lista.children.length;
}

/** Una sola cuenta cuando hay resultados en los dos lados. Con uno solo basta la suya. */
export function textoTotal(wiki: number | null, hardware: number, hayMas = false): string {
  if (!wiki || !hardware) return "";
  return `${hayMas ? "Más de " : ""}${wiki + hardware} resultados: ${wiki} en la wiki y ${hayMas ? "más de " : ""}${hardware} en Electrónica y Mecánica`;
}

/** Filas de «Coincidencias exactas» a partir de `codigos` de la respuesta. Lo mal formado se descarta. */
export function filasCodigoHardware(codigos: unknown): Coincidencias {
  const { paginas, total } = (codigos ?? {}) as { paginas?: unknown; total?: unknown };
  const filas = (Array.isArray(paginas) ? paginas : []).flatMap((r) => {
    const base = filaBase(r);
    if (!base || typeof r.codigo !== "string") return [];
    const seccion = typeof r.seccion === "string" && r.seccion !== base.titulo ? r.seccion : "";
    return [{
      titulo: base.titulo,
      href: base.href + (typeof r.ancla === "string" && ANCLA.test(r.ancla) ? `#${r.ancla}` : ""),
      origen: r.codigo,
      extracto: base.origen + (seccion ? ` · ${seccion}` : ""),
      igual: r.igual === true,
    }];
  });
  return { filas, total: Math.max(filas.length, Number.isInteger(total) ? (total as number) : 0) };
}

const AVISO_PARCIAL = " No se pudo revisar todo: puede haber más.";

export function estadoDescarga(parcial: boolean): string {
  return "Sin conexión solo se buscan códigos, en lo que descargaste." + (parcial ? AVISO_PARCIAL : "");
}

export function textoEstado(n: number | null, hayMas: boolean, parcial = false, codigos = 0): string {
  if (n === 0 && codigos) return "Solo en las coincidencias exactas." + (parcial ? AVISO_PARCIAL : "");
  if (n === null) return "No se pudo buscar en Electrónica y Mecánica.";
  if (parcial) {
    if (n === 0) return "No se pudo revisar todo y no encontramos nada en lo revisado. Prueba con otras palabras o más tarde.";
    return `${textoEstado(n, hayMas)}${hayMas ? "" : "."}${AVISO_PARCIAL}`;
  }
  if (n === 0) return "Sin resultados en Electrónica y Mecánica.";
  if (hayMas) return `Primeros ${n} resultados: escribe más para afinar.`;
  return n === 1 ? "1 resultado" : `${n} resultados`;
}
