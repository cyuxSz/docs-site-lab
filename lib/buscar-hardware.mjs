// Búsqueda en las páginas de Electrónica y Mecánica (GET /api/hardware?buscar=<texto>).
// Primero se decide qué puede leer la persona y solo eso se consulta: ni los resultados ni «hay más» revelan que
// exista contenido en un proyecto restringido.
import { canAccess } from "../access.config.js";
import { HttpError } from "./api-comun.mjs";
import { coincidencias, limpiarTermino, terminosResaltado } from "../src/lib/lectura.ts";

export const MAX_CONSULTA = 80;
export const MAX_RESULTADOS = 8;
export const MAX_PAGINAS = 200; // páginas revisadas por búsqueda
export const MAX_BUSQUEDAS = 30; // por minuto y persona: el buscador consulta en cada pausa al escribir
const LOTE = 20; // páginas leídas a la vez
const ANTES = 50; // letras del extracto antes y después de la coincidencia
const DESPUES = 110;

const plegar = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// Texto que ve el lector, sin marcas de Markdown ni bloques de código (ahí van los identificadores de adjuntos).
export function textoPlano(md) {
  let cerco = "";
  let enLista = false;
  let parrafo = false; // la línea anterior es texto: una sangrada la continúa, no es código
  const lineas = md.split(/\r?\n/).filter((linea) => {
    if (!cerco && /^\S/.test(linea) && (!parrafo || /^(?:#{1,6}\s|`{3}|~{3})/.test(linea))) enLista = false;
    // Misma regla que tools/auditoria.mjs: cierra el mismo carácter, al menos igual de largo y sin nada detrás. En una lista
    // el cerco va sangrado con su contenido.
    const [, sangria = "", marca = "", resto = ""] = linea.match(/^([ \t]*)(`{3,}|~{3,})([^]*)$/) ?? [];
    const esCerco = marca && (enLista || /^ {0,3}$/.test(sangria));
    const dentro = cerco || esCerco;
    if (cerco ? esCerco && marca.startsWith(cerco) && !resto.trim() : esCerco) cerco = cerco ? "" : marca;
    if (dentro) {
      parrafo = false;
      return false;
    }
    if (/^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.test(linea)) enLista = true;
    // Bloque de código sin cerco. Dentro de una lista la sangría es de sus elementos: ese texto sí se busca.
    if (!enLista && !parrafo && /^(?: {4}| {0,3}\t)/.test(linea)) return false;
    parrafo = Boolean(linea.trim()) && !/^ {0,3}#{1,6}(?:\s|$)/.test(linea);
    return true;
  });
  return lineas
    .join(" ")
    .replace(/\[([^[\]]{0,300})\]\([^()\s]{0,500}\)/g, "$1")
    .replace(/<[^<>]{1,300}>/g, " ")
    .replace(/[#*`>|!]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const TROZO = 20_000;
const SOLAPE = 400; // más que un término: una coincidencia partida entre dos trozos se ve entera en el primero

// Dónde empieza la primera coincidencia; 0 si no hay (está solo en el título). `coincidencias` va letra a letra: solo se usa
// en el trozo donde se sabe que hay algo.
function primeraCoincidencia(texto, terminos) {
  const buscados = terminos.map(plegar);
  for (let i = 0; i < texto.length; i += TROZO) {
    const trozo = texto.slice(i, i + TROZO + SOLAPE);
    const plegado = plegar(trozo);
    const m = buscados.some((t) => plegado.includes(t)) ? coincidencias(trozo, terminos)[0] : undefined;
    if (m) return i + m[0];
  }
  return 0;
}

// Fragmento alrededor de la primera coincidencia, cortado entre palabras (o por letras si la palabra es larguísima).
function extracto(texto, terminos) {
  const primera = primeraCoincidencia(texto, terminos);
  const espacio = primera > ANTES ? texto.indexOf(" ", primera - ANTES) : -1;
  const ini = primera <= ANTES ? 0 : espacio >= 0 && espacio < primera ? espacio + 1 : primera;
  const limite = primera + DESPUES;
  const corte = texto.lastIndexOf(" ", limite);
  const fin = limite >= texto.length ? texto.length : corte > primera ? corte : limite;
  return `${ini > 0 ? "…" : ""}${texto.slice(ini, fin)}${fin < texto.length ? "…" : ""}`;
}

/** Palabras de la consulta; 400 si no sirve. Va aparte para rechazarla sin tocar el almacén. */
export function terminosDeConsulta(consulta) {
  if (typeof consulta !== "string" || consulta.length > MAX_CONSULTA) throw new HttpError(400, "Búsqueda inválida");
  const terminos = terminosResaltado(limpiarTermino(consulta));
  if (!terminos.length) throw new HttpError(400, "Escribe al menos dos letras");
  return terminos;
}

/**
 * `leerIndices(áreas)` da la lista de páginas de cada área, o null si no se pudo leer. `leerPaginas(páginas)` da
 * { titulo, md } de la misma versión, o null si la página ya no existe. Los dos conservan el orden.
 * `incompleta`: no se pudieron leer todos los proyectos. La respuesta solo dice `parcial`, nunca qué falta.
 */
export async function buscarHardware({ terminos, login, proyectos, incompleta = false, restringidos, leerIndices, leerPaginas }) {
  const buscados = terminos.map(plegar);

  const areas = proyectos
    .filter((p) => p && canAccess(login, `/${p.id}/`, restringidos))
    .flatMap((p) => Object.keys(p.disciplinas ?? {}).map((disciplina) => ({ proyecto: p.id, nombre: String(p.name ?? p.id), disciplina })));
  const indices = await leerIndices(areas);
  const enTitulo = (p) => buscados.every((t) => plegar(p.titulo).includes(t));
  const todas = areas.flatMap((area, i) => (indices[i] ?? []).map((p) => ({ ...area, ...p })));
  // Las que coinciden en el título van primero.
  const paginas = [...todas.filter(enTitulo), ...todas.filter((p) => !enTitulo(p))].slice(0, MAX_PAGINAS);

  const hallados = [];
  for (let i = 0; i < paginas.length && hallados.length <= MAX_RESULTADOS; i += LOTE) {
    const lote = paginas.slice(i, i + LOTE);
    const versiones = await leerPaginas(lote);
    lote.forEach((p, n) => {
      if (!versiones[n]) return; // en el índice, pero ya borrada
      const { titulo, md } = versiones[n];
      const texto = textoPlano(md);
      const donde = plegar(`${titulo} ${texto}`);
      if (buscados.every((t) => donde.includes(t))) hallados.push({ ...p, titulo, extracto: extracto(texto, terminos) });
    });
  }
  const hayMas = hallados.length > MAX_RESULTADOS;
  const sinExaminar = !hayMas && todas.length > MAX_PAGINAS;
  return { resultados: hallados.slice(0, MAX_RESULTADOS), hayMas, parcial: incompleta || indices.includes(null) || sinExaminar };
}
