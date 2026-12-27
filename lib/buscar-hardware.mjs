// Búsqueda en las páginas de Electrónica y Mecánica (GET /api/hardware?buscar=<texto>).
// Primero se decide qué puede leer la persona y solo eso se consulta: ni los resultados ni «hay más» revelan que
// exista contenido en un proyecto restringido.
import { canAccess } from "../access.config.js";
import { HttpError } from "./api-comun.mjs";
import { lineasSinBloques } from "./texto-md.mjs";
import { MAX_CODIGOS } from "../src/lib/busqueda-codigos.ts";
import { codigoDeConsulta, hallarCodigo } from "../src/lib/codigos-hardware.ts";
import { coincidencias, limpiarTermino, terminosResaltado } from "../src/lib/lectura.ts";

export const MAX_CONSULTA = 80;
export const MAX_RESULTADOS = 8;
export const MAX_PAGINAS = 200; // solo sin la migración del índice
export const MAX_BUSQUEDAS = 30; // por minuto y persona: el buscador consulta en cada pausa al escribir
const LOTE = 20; // páginas leídas a la vez
const ANTES = 50; // letras del extracto antes y después de la coincidencia
const DESPUES = 110;

const SEPARADOR = /^[\s|:-]+$/; // «| --- | --- |», entre la cabecera y las filas de una tabla

export const plegar = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// Texto que ve el lector, sin marcas de Markdown ni bloques de código (ahí van los identificadores de adjuntos).
export function textoPlano(md) {
  return lineasSinBloques(md)
    .filter((linea) => !SEPARADOR.test(linea) || !linea.includes("|") || !linea.includes("-"))
    .join(" ")
    .replace(/\[([^[\]]{0,300})\]\([^()\s]{0,500}\)/g, "$1")
    .replace(/<[^<>]{1,300}>/g, " ")
    .replace(/\\(?=[!-/:-@[-`{-~])/g, "") // «uuv\_control», como lo guarda el editor visual
    .replace(/[#*`>|!]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const CERCO_VISOR = /^(`{3,}|~{3,})[ \t]*(bom|pdf|kicad|modelo)[ \t]*$/;

// Lo que se lee en los visores de la página: las filas de las listas de materiales y los títulos de los PDF, planos y modelos.
// `textoPlano` quita esos bloques porque también llevan los identificadores de los archivos.
export function textoVisores(md) {
  const partes = [];
  let cerco = "";
  let tipo = "";
  let cabecera = false;
  for (const linea of md.split(/\r?\n/)) {
    if (!cerco) {
      const m = CERCO_VISOR.exec(linea);
      if (!m) continue;
      [, cerco, tipo] = m;
      cabecera = true;
    } else if (linea.startsWith(cerco) && /^(`+|~+)\s*$/.test(linea)) cerco = "";
    else if (tipo !== "bom") {
      const titulo = /^\s*titulo\s*:(.*)$/.exec(linea)?.[1].trim();
      if (titulo) partes.push(titulo);
    } else if (cabecera && linea.trim()) cabecera = false;
    else partes.push(linea.replace(/https?:\/\/[^\s,"]+/g, "").replace(/"/g, "").replace(/,+/g, " · "));
  }
  return partes.join(" ").replace(/\s+/g, " ").trim();
}

export const textoDePagina = (md) => `${textoPlano(md)} ${textoVisores(md)}`.trim();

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
export function extracto(texto, terminos) {
  const primera = primeraCoincidencia(texto, terminos);
  const espacio = primera > ANTES ? texto.indexOf(" ", primera - ANTES) : -1;
  const ini = primera <= ANTES ? 0 : espacio >= 0 && espacio < primera ? espacio + 1 : primera;
  const limite = primera + DESPUES;
  const corte = texto.lastIndexOf(" ", limite);
  const fin = limite >= texto.length ? texto.length : corte > primera ? corte : limite;
  return `${ini > 0 ? "…" : ""}${texto.slice(ini, fin)}${fin < texto.length ? "…" : ""}`;
}

// ¿Se escribe igual salvo una letra de más, de menos, cambiada o dos vecinas al revés?
function casiIgual(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [ra, rb] = [a.slice(i), b.slice(i)];
  return ra.slice(1) === rb.slice(1) || ra.slice(1) === rb || ra === rb.slice(1)
    || (ra.length > 1 && ra[0] === rb[1] && ra[1] === rb[0] && ra.slice(2) === rb.slice(2));
}

const MAX_PARECIDAS = 3;

/**
 * Páginas cuyo título tiene todas las palabras buscadas con un error de tecleo como mucho en cada una. Es una sugerencia
 * para cuando no hay resultados. Las palabras de menos de cuatro letras tienen que estar tal cual: se parecen a demasiadas.
 */
export function titulosParecidos(paginas, buscados) {
  const parecida = ({ titulo }) => {
    const plegado = plegar(titulo);
    const palabras = plegado.match(/[\p{L}\p{N}]+/gu) ?? [];
    return buscados.every((t) => plegado.includes(t) || (t.length > 3 && palabras.some((p) => casiIgual(t, p))));
  };
  return paginas.filter(parecida).slice(0, MAX_PARECIDAS);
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
 * Con `consulta` igual a un solo código, `codigos` dice además qué página y qué sección lo nombran, también dentro de tablas,
 * listas de materiales y bloques de código, que el texto no mira. Sale de las mismas páginas: nada que no se pueda leer.
 * Sin ningún resultado, `parecidas` sugiere páginas con el título casi igual, de entre las que esa persona puede leer.
 * `incompleta`: no se pudieron leer todos los proyectos. La respuesta solo dice `parcial`, nunca qué falta.
 */
export async function buscarHardware({ terminos, consulta = "", login, proyectos, incompleta = false, restringidos, consultar, leerIndices, leerPaginas }) {
  const buscados = terminos.map(plegar);
  const codigo = codigoDeConsulta(consulta);

  const areas = proyectos
    .filter((p) => p && canAccess(login, `/${p.id}/`, restringidos))
    .flatMap((p) => Object.keys(p.disciplinas ?? {}).map((disciplina) => ({ proyecto: p.id, nombre: String(p.name ?? p.id), disciplina })));
  const indexada = await consultar?.(areas, { terminos, buscados, codigo });
  if (indexada) return { ...indexada, parcial: incompleta || indexada.parcial };

  const indices = await leerIndices(areas);
  const enTitulo = (p) => buscados.every((t) => plegar(p.titulo).includes(t));
  const todas = areas.flatMap((area, i) => (indices[i] ?? []).map((p) => ({ ...area, ...p })));
  // Las que coinciden en el título van primero.
  const paginas = [...todas.filter(enTitulo), ...todas.filter((p) => !enTitulo(p))].slice(0, MAX_PAGINAS);

  const hallados = [];
  const conCodigo = [];
  // Con un código se revisan todas: la que lo nombra igual puede ser la última.
  for (let i = 0; i < paginas.length && (codigo || hallados.length <= MAX_RESULTADOS); i += LOTE) {
    const lote = paginas.slice(i, i + LOTE);
    const versiones = await leerPaginas(lote);
    lote.forEach((p, n) => {
      if (!versiones[n]) return; // en el índice, pero ya borrada
      const { titulo, md } = versiones[n];
      const hallado = codigo && hallarCodigo(titulo, md, codigo);
      if (hallado) conCodigo.push({ proyecto: p.proyecto, nombre: p.nombre, disciplina: p.disciplina, slug: p.slug, titulo, ...hallado });
      if (hallados.length > MAX_RESULTADOS) return;
      const texto = textoDePagina(md);
      const donde = plegar(`${titulo} ${texto}`);
      if (buscados.every((t) => donde.includes(t))) hallados.push({ ...p, titulo, extracto: extracto(texto, terminos) });
    });
  }
  const hayMas = hallados.length > MAX_RESULTADOS;
  const parecidas = hallados.length || conCodigo.length ? [] : titulosParecidos(todas, buscados);
  const sinExaminar = (!hayMas || Boolean(codigo)) && todas.length > MAX_PAGINAS;
  return {
    resultados: hallados.slice(0, MAX_RESULTADOS),
    hayMas,
    parcial: incompleta || indices.includes(null) || sinExaminar,
    ...(parecidas.length && { parecidas }),
    ...(codigo && { codigos: { paginas: conCodigo.sort((a, b) => b.igual - a.igual).slice(0, MAX_CODIGOS), total: conCodigo.length } }),
  };
}
