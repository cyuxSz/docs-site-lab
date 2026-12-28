// Comprobaciones de una página que no necesitan Python: frontmatter, enlaces e idea de cada sección.
// Cada una devuelve hallazgos { nivel, linea, que, hacer }.
import { posix } from "node:path";
import { leerEstado } from "../auditoria.mjs";
import { splitFrontmatter } from "../frontmatter.mjs";
import { resolverImagen } from "../imagenes-sitio.mjs";
import { enlacesInternos } from "./markdown.mjs";

const CAMPOS = ["title", "type", "description", "estado"];
const MAX_IDEA = 160;

// Lo que se admite en una línea «clave: valor». Es una parte de YAML: lo que no está aquí se marca como error, para que
// nada inválido pase por bueno.
const COMENTARIO = /(?:^|\s+)#.*$/;
const COMILLAS_DOBLES = /^"((?:[^"\\]|\\(?:[0abtnvfreNLP_ "\/\\]|x[\da-fA-F]{2}|u[\da-fA-F]{4}|U00(?:0[\da-fA-F]|10)[\da-fA-F]{4}))*)"(?:\s+#.*)?$/;
const COMILLAS_SIMPLES = /^'((?:[^']|'')*)'(?:\s+#.*)?$/;
const LISTA = /^\[([^[\]{}"']*)\](?:\s+#.*)?$/;
// Sin comillas no puede empezar por un signo de YAML ni llevar «: », que YAML lee como otro campo.
const SIN_COMILLAS_INVALIDO = /^[\][{}&*!|>'"%@`,#]|^[-?:](?:\s|$)|:(?:\s|$)/;
const ENTRE_COMILLAS = "Pon todo el valor entre comillas dobles y escribe \\\" y \\\\ si lleva comillas o barras invertidas.";

// Devuelve { valor } (null si está vacío) o { hacer } si la línea no es válida.
function leerValor(escrito) {
  const citado = escrito.match(COMILLAS_DOBLES) ?? escrito.match(COMILLAS_SIMPLES);
  if (citado) return { valor: citado[1] };
  const lista = escrito.match(LISTA);
  if (lista) {
    const partes = lista[1].split(",").map((parte) => parte.trim());
    if (!partes.at(-1)) partes.pop(); // [] o una coma final
    const mala = partes.some((parte) => !parte || SIN_COMILLAS_INVALIDO.test(parte) || /\s#/.test(parte));
    return mala ? { hacer: "Separa los elementos con una sola coma: [uno, dos]." } : { valor: partes };
  }
  const valor = escrito.replace(COMENTARIO, "");
  return SIN_COMILLAS_INVALIDO.test(valor) ? { hacer: ENTRE_COMILLAS } : { valor: valor || null };
}

export function revisarFrontmatter(texto) {
  const error = (linea, que, hacer) => ({ nivel: "error", linea, que, hacer });
  const lineas = texto.split(/\r?\n/);
  const fin = lineas[0] === "---" ? lineas.indexOf("---", 1) : -1;
  if (fin < 0) {
    return [error(1, "Falta el frontmatter o no está cerrado.", `Empieza la página con un bloque entre dos líneas «---» que tenga ${CAMPOS.join(", ")}.`)];
  }
  const hallazgos = [];
  const vistos = new Map();
  let anterior = null;
  lineas.slice(1, fin).forEach((texto, i) => {
    const linea = i + 2;
    const invalida = (hacer) => hallazgos.push(error(linea, `Línea de frontmatter no válida: ${texto}`, hacer));
    if (!texto.trim() || /^\s*#/.test(texto)) return;
    if (/^(\s|- )/.test(texto)) {
      // Solo se admite una lista debajo de un campo vacío, con un valor por línea y la misma sangría.
      if (anterior?.valor !== null || CAMPOS.includes(anterior.clave)) return void invalida("Escribe cada campo completo en una sola línea «clave: valor».");
      const [, sangria, escrito] = texto.match(/^( *)- +(\S.*)$/) ?? [];
      const elemento = escrito && leerValor(escrito.trim());
      if (!elemento?.valor || sangria !== (anterior.sangria ??= sangria)) invalida(elemento?.hacer ?? "Escribe la lista con un valor por línea y la misma sangría: «  - valor».");
      return;
    }
    const campo = texto.match(/^([\w-]+):(?:\s+(.*))?$/);
    anterior = null;
    if (!campo) return void invalida("Escríbela como «clave: valor».");
    const clave = campo[1];
    if (vistos.has(clave)) return void hallazgos.push(error(linea, `«${clave}» está repetido en el frontmatter.`, `Deja una sola línea «${clave}: …».`));
    const { valor, hacer } = leerValor((campo[2] ?? "").trim());
    anterior = { clave, linea, valor };
    vistos.set(clave, { linea, valor, fallo: hacer });
    if (hacer) invalida(hacer);
  });
  for (const nombre of CAMPOS) {
    const campo = vistos.get(nombre);
    if (campo?.fallo) continue;
    if (campo && Array.isArray(campo.valor)) {
      hallazgos.push(error(campo.linea, `«${nombre}» debe ser un texto, no una lista.`, "Pon todo el valor entre comillas dobles."));
    } else if (!campo?.valor?.trim()) {
      hallazgos.push(error(campo?.linea ?? 1, `Falta «${nombre}» en el frontmatter.`, `Agrega una línea «${nombre}: …». openwiki/INSTRUCTIONS.md explica cada campo.`));
    }
  }
  const estado = vistos.get("estado");
  if (typeof estado?.valor === "string") {
    // El valor tal como lo lee el portal, que sin comillas toma «# nota» como parte del estado.
    const { aviso } = leerEstado(splitFrontmatter(texto).fields.estado);
    if (aviso) hallazgos.push(error(estado.linea, `El ${aviso}.`, "Usa sin-auditar, en-revision o auditada, sin nada detrás."));
  }
  return hallazgos;
}

const decodificar = (ruta) => {
  try {
    return decodeURIComponent(ruta);
  } catch {
    return ruta;
  }
};

// Por qué no funciona un enlace, o null si está bien. `existentes`: archivos y carpetas del repositorio, con las
// mayúsculas reales (Windows no las distingue, pero GitHub y el portal sí).
function problemaDeEnlace(pagina, { destino, imagen }, existentes) {
  if (imagen) {
    const { ruta, motivo } = resolverImagen(pagina.replace(/^openwiki\//, ""), destino);
    if (!ruta) return `La imagen ${destino} no se puede publicar: ${motivo}.`;
    return existentes.has(ruta) ? null : `La imagen ${destino} no existe.`;
  }
  const ruta = posix.join(posix.dirname(pagina), decodificar(destino));
  if (ruta.startsWith("..")) return `El enlace ${destino} sale del repositorio.`;
  // Una carpeta de la wiki se abre por su index.md.
  if (ruta.startsWith("openwiki/") && ruta.endsWith("/")) {
    return existentes.has(`${ruta}index.md`) ? null : `El enlace ${destino} apunta a una carpeta sin index.md.`;
  }
  return ruta === "./" || existentes.has(ruta.replace(/\/$/, "")) ? null : `El enlace ${destino} no existe.`;
}

// Las citas al código las comprueba wiki_claims.py, salvo las que no reconoce: «[a]: ruta#L1» y las rutas con paréntesis.
const laCompruebaPython = ({ ancla, destino, referencia }) => /^#L\d+(?:-L\d+)?$/.test(ancla) && !referencia && !destino.includes(")");

export function revisarEnlaces(pagina, lineas, existentes) {
  return enlacesInternos(lineas)
    .filter((enlace) => !laCompruebaPython(enlace))
    .flatMap((enlace) => {
      const que = problemaDeEnlace(pagina, enlace, existentes);
      return que ? [{ nivel: "error", linea: enlace.linea, que, hacer: "Corrige la ruta (es relativa a esta página y distingue mayúsculas) o quita el enlace." }] : [];
    });
}

// Cada «## Título» lleva debajo «> **Idea:** una frase». Se admite una línea en blanco en medio.
export function revisarIdeas(texto, lineas) {
  const originales = texto.split(/\r?\n/);
  return lineas.flatMap((linea, i) => {
    const titulo = originales[i].replace(/^\s*#+\s*/, "").trim();
    if (!/^ {0,3}##\s/.test(linea) || !titulo) return [];
    const n = originales[i + 1]?.trim() ? i + 1 : i + 2;
    let idea = originales[n]?.match(/^>\s*\*\*Idea:?\*\*:?\s*(\S.*)$/i)?.[1].trim();
    // La frase puede seguir en las líneas siguientes de la cita: el portal muestra el párrafo entero.
    for (let j = n + 1; idea && /^ {0,3}>\s*[^\s#>]/.test(originales[j] ?? ""); j++) idea += ` ${originales[j].replace(/^\s*>\s*/, "").trim()}`;
    const aviso = (que, hacer) => [{ nivel: "aviso", linea: i + 1, que, hacer }];
    if (!idea) return aviso(`La sección «${titulo}» no tiene su línea de idea.`, `Escribe justo debajo «> **Idea:** una frase» que resuma la sección (${MAX_IDEA} caracteres como máximo).`);
    const largo = [...idea].length;
    return largo > MAX_IDEA ? aviso(`La idea de «${titulo}» tiene ${largo} caracteres.`, `Acórtala a ${MAX_IDEA} caracteres como máximo.`) : [];
  });
}
