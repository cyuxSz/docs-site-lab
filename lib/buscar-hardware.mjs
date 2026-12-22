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
  let enBloque = false;
  const lineas = md.split("\n").filter((linea) => {
    if (/^\s*(```|~~~)/.test(linea)) enBloque = !enBloque;
    else if (!enBloque) return true;
    return false;
  });
  return lineas
    .join(" ")
    .replace(/\[([^[\]]{0,300})\]\([^()\s]{0,500}\)/g, "$1")
    .replace(/<[^<>]{1,300}>/g, " ")
    .replace(/[#*`>|!]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Fragmento alrededor de la primera coincidencia, cortado entre palabras.
function extracto(texto, terminos) {
  const primera = coincidencias(texto.slice(0, 20000), terminos)[0]?.[0] ?? 0;
  const ini = primera > ANTES ? texto.indexOf(" ", primera - ANTES) + 1 : 0;
  const limite = primera + DESPUES;
  const fin = limite < texto.length ? Math.max(texto.lastIndexOf(" ", limite), primera) : texto.length;
  return `${ini > 0 ? "…" : ""}${texto.slice(Math.min(ini, primera), fin)}${fin < texto.length ? "…" : ""}`;
}

/** Palabras de la consulta; 400 si no sirve. Va aparte para rechazarla sin tocar el almacén. */
export function terminosDeConsulta(consulta) {
  if (typeof consulta !== "string" || consulta.length > MAX_CONSULTA) throw new HttpError(400, "Búsqueda inválida");
  const terminos = terminosResaltado(limpiarTermino(consulta));
  if (!terminos.length) throw new HttpError(400, "Escribe al menos dos letras");
  return terminos;
}

/** `leerIndices(áreas)` y `leerMd(páginas)` leen del almacén y devuelven una lista en el mismo orden. */
export async function buscarHardware({ terminos, login, proyectos, restringidos, leerIndices, leerMd }) {
  const buscados = terminos.map(plegar);

  const areas = proyectos
    .filter((p) => p && canAccess(login, `/${p.id}/`, restringidos))
    .flatMap((p) => Object.keys(p.disciplinas ?? {}).map((disciplina) => ({ proyecto: p.id, nombre: String(p.name ?? p.id), disciplina })));
  const indices = await leerIndices(areas);
  const enTitulo = (p) => buscados.every((t) => plegar(p.titulo).includes(t));
  const todas = areas.flatMap((area, i) => indices[i].map((p) => ({ ...area, ...p })));
  // Las que coinciden en el título van primero.
  const paginas = [...todas.filter(enTitulo), ...todas.filter((p) => !enTitulo(p))].slice(0, MAX_PAGINAS);

  const hallados = [];
  for (let i = 0; i < paginas.length && hallados.length <= MAX_RESULTADOS; i += LOTE) {
    const lote = paginas.slice(i, i + LOTE);
    const textos = await leerMd(lote);
    lote.forEach((p, n) => {
      if (typeof textos[n] !== "string") return; // en el índice, pero ya borrada
      const texto = textoPlano(textos[n]);
      const donde = plegar(`${p.titulo} ${texto}`);
      if (buscados.every((t) => donde.includes(t))) hallados.push({ ...p, extracto: extracto(texto, terminos) });
    });
  }
  return { resultados: hallados.slice(0, MAX_RESULTADOS), hayMas: hallados.length > MAX_RESULTADOS };
}
