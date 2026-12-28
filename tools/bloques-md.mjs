// Dónde termina un párrafo de Markdown y qué bloques no llevan su idea. Sin imports: lo usan el build (tools/fetch.mjs), el Worker
// y el navegador (lib/texto-md.mjs, src/lib/importar-plan.ts). La copia en Python está en plantillas/kit/tools/wiki_claims.py.
export function columnas(blancos, inicio = 0) {
  let columna = inicio;
  for (const c of blancos) columna += c === "\t" ? 4 - columna % 4 : 1;
  return columna - inicio;
}

export const RAYA = /^([-*_])(?:[ \t]*\1){2,}$/; // «- - -» es una raya, no una lista
export const ENCABEZADO = /^#{1,6}(?:\s|$)/;

/**
 * ¿Es un título, una raya o el subrayado («===» o «---») que convierte en título el párrafo anterior? Lo que sigue ya es otro bloque.
 * `texto` va sin blancos a los lados; quien llama comprueba la sangría. `parrafo`: la línea anterior es texto de un párrafo.
 */
export const cierraParrafo = (texto, parrafo) => RAYA.test(texto) || ENCABEZADO.test(texto) || (parrafo && /^(?:=+|-+)$/.test(texto));

// Títulos de los bloques (H2 con contenido) que no llevan su idea debajo: `> **Idea:** una frase.`
// Mismo criterio que src/lib/wiki-lectura.mjs. Solo sirve para avisar: la idea la escribe el autor.
export function bloquesSinIdea(md) {
  const lineas = [];
  let cerco = "";
  let parrafo = false;
  let lista = 0; // columna donde empieza el contenido de la lista abierta; 0 fuera de una lista
  for (const linea of String(md).split(/\r?\n/)) {
    const [, marca = "", resto = ""] = linea.match(/^ {0,3}(`{3,}(?!`)(?!.*`)|~{3,})([^]*)$/) ?? [];
    // Cierra el mismo carácter, al menos igual de largo y sin nada detrás.
    if (cerco ? marca.startsWith(cerco) && !resto.trim() : marca) cerco = cerco ? "" : marca;
    const sangria = columnas(linea.match(/^\s*/)[0]);
    const enLista = lista > 0 && sangria >= lista;
    const cierra = sangria <= 3 && cierraParrafo(linea.trim(), parrafo);
    if (linea.trim() && !enLista) {
      const [, sangrado, vineta, hueco] = (!cerco && !cierra && linea.match(/^( {0,3})([-+*]|\d{1,9}[.)])([ \t]+|$)/)) || [];
      const inicio = vineta ? sangrado.length + vineta.length : 0;
      const ancho = vineta ? columnas(hueco, inicio) : 0;
      // Solo el número 1 puede interrumpir un párrafo.
      lista = vineta && !(parrafo && /^\d/.test(vineta) && Number(vineta.slice(0, -1)) !== 1)
        ? inicio + (ancho >= 1 && ancho <= 4 ? ancho : 1) : 0;
    }
    // Lo que va dentro de una lista o de un bloque de código, con cerco o sangrado, es contenido: ni título ni idea.
    const contenido = cerco || marca || enLista || /^(?: {4}| {0,3}\t)/.test(linea);
    parrafo = !contenido && !lista && !cierra && Boolean(linea.trim()) && !/^ {0,3}>/.test(linea);
    lineas.push(contenido && linea.trim() ? "contenido" : linea.trim());
  }
  const conTexto = lineas.filter(Boolean);
  return conTexto.flatMap((linea, i) => {
    const titulo = linea.match(/^##\s+(.+?)\s*#*$/)?.[1];
    const sigue = conTexto[i + 1] ?? "";
    if (!titulo || !sigue || /^##?\s/.test(sigue)) return [];
    return /^>\s*\*\*Idea:?\*\*:?\s*\S/i.test(sigue) ? [] : [titulo];
  });
}
