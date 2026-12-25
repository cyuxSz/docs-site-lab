// Líneas de un Markdown que no son código: fuera quedan los bloques con cerco y los sangrados, también dentro de listas.
// Lo usan la búsqueda en hardware y «Mencionada en».
const RAYA = /^([-*_])(?:[ \t]*\1){2,}$/; // «- - -» es una raya, no una lista
const VINETA = /^([-+*]|\d{1,9}[.)])([ \t]+|$)/;
const CERCO = /^(`{3,}(?!`)(?!.*`)|~{3,})/; // con más acentos graves en la línea es código en línea
const ABRE_BLOQUE = /^(?:#{1,6}(?:\s|$)|`{3}|~{3}|[-+*](?:\s|$)|\d{1,9}[.)](?:\s|$))/;
const ENCABEZADO = /^#{1,6}(?:\s|$)/;
const columnas = (blancos) => blancos.replace(/\t/g, "    ").length;

export function lineasSinBloques(md) {
  const listas = []; // columna donde empieza el contenido de cada lista abierta
  let cerco = "";
  let base = 0; // columna del contenedor donde se abrió el cerco
  let parrafo = false; // la línea anterior es texto: una sangrada la continúa, no es código
  return md.split(/\r?\n/).filter((linea) => {
    const texto = linea.trim();
    const sangria = columnas(linea.match(/^[ \t]*/)[0]);
    if (cerco && texto && sangria < base) cerco = ""; // terminó la lista que contenía el bloque
    if (cerco) {
      // Cierra el mismo carácter, al menos igual de largo, sin nada detrás y con la sangría de su contenedor.
      if (sangria - base <= 3 && texto.startsWith(cerco) && texto === cerco[0].repeat(texto.length)) cerco = "";
      return false;
    }
    if (!texto) {
      parrafo = false;
      return true;
    }
    if (!parrafo || ABRE_BLOQUE.test(texto)) while (listas.length && sangria < listas.at(-1)) listas.pop();
    if (sangria - (listas.at(-1) ?? 0) >= 4) return parrafo;
    let resto = texto;
    let columna = sangria;
    for (let m; !RAYA.test(resto) && (m = VINETA.exec(resto)); resto = resto.slice(m[0].length)) {
      const hueco = columnas(m[2]);
      columna += m[1].length + (hueco >= 1 && hueco <= 4 ? hueco : 1);
      listas.push(columna);
    }
    const abre = CERCO.exec(resto)?.[1];
    if (abre) [cerco, base] = [abre, listas.at(-1) ?? 0];
    parrafo = !abre && Boolean(resto) && !ENCABEZADO.test(resto);
    return !abre;
  });
}
