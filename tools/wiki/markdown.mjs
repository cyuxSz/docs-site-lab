// Lectura de una página de la wiki línea por línea, con el número de línea real del archivo.

// Las líneas con el código borrado (bloques ``` o ~~~ y `código en línea`) para no confundir ejemplos con contenido.
// El frontmatter también queda en blanco.
export function lineasSinCodigo(texto) {
  let bloque = null;
  const lineas = texto.split(/\r?\n/);
  const finFrontmatter = lineas[0] === "---" ? lineas.indexOf("---", 1) : -1;
  const sinBloques = lineas.map((linea, i) => {
    if (i <= finFrontmatter) return "";
    const marca = linea.match(/^ {0,3}(`{3,}(?!`)(?!.*`)|~{3,})(.*)$/);
    if (bloque) {
      if (marca && marca[1].startsWith(bloque) && !marca[2].trim()) bloque = null;
      return "";
    }
    if (marca) {
      bloque = marca[1];
      return "";
    }
    return linea;
  });
  // El código en línea puede seguir en la línea siguiente, pero no pasa de su párrafo, su celda ni su elemento de lista.
  const grupos = [];
  for (const linea of sinBloques) {
    if (!grupos.length || !linea.trim() || !grupos.at(-1).at(-1).trim() || /^\s*(?:#{1,6}\s|\||[-+*]\s|\d+[.)]\s)/.test(linea) || /^\s*#{1,6}\s/.test(grupos.at(-1).at(-1))) grupos.push([linea]);
    else grupos.at(-1).push(linea);
  }
  return grupos.flatMap((g) => g.join("\n").replace(/(?<!`)(`+)(?!`)([^]*?)(?<!`)\1(?!`)/g, (codigo) => codigo.replace(/[^\n]/g, " ")).split("\n"));
}

// Enlaces e imágenes con destino dentro del repositorio: { linea, destino, ancla, imagen }.
export function enlacesInternos(lineas) {
  const enlaces = [];
  const anotar = (linea, destino, imagen) => {
    // Con esquema (https:, mailto:, grafo:) o «//» es externo; «#seccion» es la misma página.
    if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(destino)) return;
    const corte = destino.indexOf("#");
    enlaces.push({ linea, destino: corte < 0 ? destino : destino.slice(0, corte), ancla: corte < 0 ? "" : destino.slice(corte), imagen });
  };
  lineas.forEach((linea, i) => {
    for (const m of linea.matchAll(/(!\[[^\]]*)?\]\(\s*(?:<([^<>]+)>|((?:\\.|\([^()\s<>]*\)|[^()\s<>\\])+))(?:\s+["'][^)]*)?\s*\)/g)) anotar(i + 1, (m[2] ?? m[3]).replace(/\\([!-/:-@[-`{-~])/g, "$1"), Boolean(m[1]));
    const referencia = linea.match(/^ {0,3}\[[^\]^][^\]]*\]:\s*(?:<([^<>]+)>|([^\s<>]+))/);
    if (referencia) anotar(i + 1, referencia[1] ?? referencia[2], false);
  });
  return enlaces;
}
