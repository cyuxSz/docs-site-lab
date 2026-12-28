// «¿Quizá buscabas…?»: títulos que se escriben casi igual que lo buscado. Solo se usa cuando no hay ningún resultado.
export const plegar = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Errores de tecleo entre dos palabras: letra de más, de menos, cambiada o dos vecinas al revés. */
function errores(a: string, b: string): number {
  let [anterior, fila]: number[][] = [[], Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const nueva = [i];
    for (let j = 1; j <= b.length; j++) {
      nueva[j] = Math.min(fila[j] + 1, nueva[j - 1] + 1, fila[j - 1] + Number(a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) nueva[j] = Math.min(nueva[j], anterior[j - 2] + 1);
    }
    [anterior, fila] = [fila, nueva];
  }
  return fila[b.length];
}

// Con palabras cortas, un error ya las confunde con otras.
const permitidos = (palabra: string): number => (palabra.length < 4 ? 0 : palabra.length < 8 ? 1 : 2);

/** Hasta `max` páginas cuyo título tiene todas las palabras de `buscados` (ya plegadas), primero las que menos cambian. */
export function titulosParecidos<T extends { titulo: string }>(paginas: readonly T[], buscados: readonly string[], max = 3): T[] {
  if (!buscados.length) return [];
  return paginas
    .flatMap((pagina) => {
      const titulo = plegar(pagina.titulo);
      const palabras = titulo.match(/[\p{L}\p{N}]+/gu) ?? [];
      let total = 0;
      for (const t of buscados) {
        if (titulo.includes(t)) continue;
        const tope = permitidos(t);
        const menos = Math.min(Infinity, ...palabras.filter((p) => Math.abs(p.length - t.length) <= tope).map((p) => errores(t, p)));
        if (menos > tope) return [];
        total += menos;
      }
      return [{ pagina, total }];
    })
    .sort((a, b) => a.total - b.total)
    .slice(0, max)
    .map(({ pagina }) => pagina);
}
