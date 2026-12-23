// Resultados de Electrónica y Mecánica en el buscador. Lógica pura: valida la respuesta de /api/hardware?buscar= y da
// texto y rutas internas; quien pinta usa textContent.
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
    const validos = [r?.proyecto, r?.disciplina, r?.slug].every((x) => typeof x === "string" && ID.test(x));
    if (!validos) return [];
    const proyecto = typeof r.nombre === "string" && r.nombre ? r.nombre.split(" · ")[0] : r.proyecto;
    return [{
      titulo: typeof r.titulo === "string" && r.titulo ? r.titulo : r.slug,
      href: `/${r.proyecto}/${r.disciplina}/?p=${r.slug}`,
      origen: `${proyecto} · ${Object.hasOwn(AREAS, r.disciplina) ? AREAS[r.disciplina] : r.disciplina}`,
      extracto: typeof r.extracto === "string" ? r.extracto : "",
    }];
  });
}

export function textoEstado(n: number | null, hayMas: boolean, parcial = false): string {
  if (n === null) return "No se pudo buscar en Electrónica y Mecánica.";
  if (parcial) {
    if (n === 0) return "No se pudo revisar todo y no encontramos nada en lo revisado. Prueba con otras palabras o más tarde.";
    return `${textoEstado(n, hayMas)}${hayMas ? "" : "."} No se pudo revisar todo: puede haber más.`;
  }
  if (n === 0) return "Sin resultados en Electrónica y Mecánica.";
  if (hayMas) return `Primeros ${n} resultados: escribe más para afinar.`;
  return n === 1 ? "1 resultado" : `${n} resultados`;
}
