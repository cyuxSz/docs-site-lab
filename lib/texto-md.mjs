// Líneas de un Markdown que no son código: fuera quedan los bloques con cerco y los sangrados, también dentro de listas.
// Lo usan la búsqueda en hardware y «Mencionada en».
import { cierraParrafo, columnas, RAYA } from "../tools/bloques-md.mjs";

const VINETA = /^([-+*]|\d{1,9}[.)])([ \t]+|$)/;
const CERCO = /^(`{3,}(?!`)(?!.*`)|~{3,})/; // con más acentos graves en la línea es código en línea
const ABRE_BLOQUE = /^(?:#{1,6}(?:\s|$)|`{3}|~{3}|[-+*](?:\s|$)|\d{1,9}[.)](?:\s|$))/;

const prefijoCita = (linea) => linea.match(/^(?: {0,3}>[ \t]?)*/)[0];

// Por línea: "" si no es código. Cada cerco va de "inicio" a "fin": así no se une a otro código que lo siga sin línea vacía.
export function bloquesDeCodigo(lineas) {
  let cita = 0;
  const listas = []; // columna donde empieza el contenido de cada lista abierta
  let cerco = "";
  let base = 0; // columna del contenedor donde se abrió el cerco
  let parrafo = false; // la línea anterior es texto: una sangrada la continúa, no es código
  return lineas.map((original) => {
    const prefijo = prefijoCita(original);
    const profundidad = prefijo.split(">").length - 1;
    // Dentro de un cerco, un «>» adicional es parte del ejemplo.
    if (cerco && profundidad > cita) return "codigo";
    if (profundidad !== cita) {
      cita = profundidad;
      listas.length = 0;
      parrafo = false;
      cerco = "";
    }
    const linea = original.slice(prefijo.length);
    const texto = linea.trim();
    const sangria = columnas(linea.match(/^[ \t]*/)[0]);
    if (cerco && texto && sangria < base) cerco = ""; // terminó la lista que contenía el bloque
    if (cerco) {
      // Cierra el mismo carácter, al menos igual de largo, sin nada detrás y con la sangría de su contenedor.
      if (sangria - base <= 3 && texto.startsWith(cerco) && texto === cerco[0].repeat(texto.length)) {
        cerco = "";
        return "fin";
      }
      return "codigo";
    }
    if (!texto) {
      parrafo = false;
      return "";
    }
    // Antes que las viñetas: un «-» solo bajo un párrafo lo convierte en título. Con menos sangría que su lista no es suyo.
    const cierra = cierraParrafo(texto, parrafo && sangria >= (listas.at(-1) ?? 0));
    if (!parrafo || ABRE_BLOQUE.test(texto)) while (listas.length && sangria < listas.at(-1)) listas.pop();
    if (sangria - (listas.at(-1) ?? 0) >= 4) return parrafo ? "" : "codigo";
    let resto = texto;
    let columna = sangria;
    for (let m; !cierra && !RAYA.test(resto) && (m = VINETA.exec(resto)); resto = resto.slice(m[0].length)) {
      const hueco = columnas(m[2], columna + m[1].length);
      columna += m[1].length + (hueco >= 1 && hueco <= 4 ? hueco : 1);
      listas.push(columna);
    }
    const abre = CERCO.exec(resto)?.[1];
    if (abre) [cerco, base] = [abre, listas.at(-1) ?? 0];
    parrafo = !abre && Boolean(resto) && !cierra && !cierraParrafo(resto, false);
    return abre ? "inicio" : "";
  });
}

export function lineasSinBloques(md) {
  const lineas = md.split(/\r?\n/);
  const bloques = bloquesDeCodigo(lineas);
  return lineas.filter((_, i) => !bloques[i]);
}

// El código en línea puede continuar dentro del párrafo, incluso dentro de una cita.
export function ocultarCodigoEnLinea(lineas) {
  const grupos = [];
  let anterior = "", cita = 0;
  let margen = 0; // columna del texto del grupo: con cuatro o más de sangría sobre ella, la línea continúa el párrafo
  let contenedor = 0; // columna de la lista que contiene el grupo
  let cerrado = false; // la línea anterior terminó su bloque
  for (const linea of lineas) {
    const prefijo = prefijoCita(linea);
    const profundidad = prefijo.split(">").length - 1;
    const texto = linea.slice(prefijo.length);
    const limpio = texto.trim();
    const sangria = columnas(texto.match(/^[ \t]*/)[0]);
    const abre = sangria - margen <= 3 && (/^(?:#{1,6}\s|\||[-+*]\s|\d+[.)]\s)/.test(limpio) || RAYA.test(limpio));
    // Con menos «>» el párrafo de la cita sigue; solo una cita más profunda empieza otro.
    if (!anterior.trim() || !limpio || profundidad > cita || abre || cerrado) {
      grupos.push([linea]);
      cita = profundidad;
      margen = sangria;
      let resto = limpio;
      for (let m; !RAYA.test(resto) && (m = VINETA.exec(resto)); resto = resto.slice(m[0].length)) { // «- - texto»
        const hueco = columnas(m[2], margen + m[1].length);
        margen += m[1].length + (hueco >= 1 && hueco <= 4 ? hueco : 1);
      }
      contenedor = resto !== limpio || margen > 3 ? margen : 0;
      cerrado = cierraParrafo(resto, false);
    } else {
      grupos.at(-1).push(linea);
      cerrado = profundidad === cita && sangria >= contenedor && sangria - contenedor <= 3 && cierraParrafo(limpio, true);
    }
    anterior = texto;
  }
  return grupos.flatMap((g) => g.join("\n").replace(/(?<!`)(`+)(?!`)([^]*?)(?<!`)\1(?!`)/g, (codigo) => codigo.replace(/[^\n]/g, " ")).split("\n"));
}
