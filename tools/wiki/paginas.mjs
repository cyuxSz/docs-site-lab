// Comprobaciones de una página que no necesitan Python: frontmatter, enlaces e idea de cada sección.
// Cada una devuelve hallazgos { nivel, linea, que, hacer }.
import { posix } from "node:path";
import { leerEstado } from "../auditoria.mjs";
import { splitFrontmatter } from "../frontmatter.mjs";
import { resolverImagen } from "../imagenes-sitio.mjs";
import { enlacesInternos } from "./markdown.mjs";

const CAMPOS = ["title", "type", "description", "estado"];
const MAX_IDEA = 160;

// Problema de sintaxis de una línea del frontmatter, o null.
function problemaDeYaml(linea) {
  const campo = linea.match(/^[\w-]+:(?:\s+(.*))?$/);
  // Comentarios, listas y texto con sangría también son YAML válido.
  if (!campo) return !linea.trim() || /^(\s|#|- )/.test(linea) ? null : "Escríbela como «clave: valor».";
  const valor = (campo[1] ?? "").trim();
  const comilla = valor.match(/^["']/)?.[0];
  // Sin comillas, YAML lee «# …» como comentario (campo vacío) y «[» o «{» como una lista u objeto que hay que cerrar.
  if (valor.startsWith("#")) return "Pon todo el valor entre comillas dobles.";
  const cierre = { "[": "]", "{": "}" }[valor[0]];
  if (cierre && !valor.endsWith(cierre)) return `Cierra el valor con «${cierre}» o ponlo entre comillas dobles.`;
  // Entre comillas solo puede seguir un comentario; dentro, la comilla se escribe \" o ''.
  const citado = comilla === '"' ? /^"(?:[^"\\]|\\.)*"(?:\s+#.*)?$/ : /^'(?:[^']|'')*'(?:\s+#.*)?$/;
  const malCitado = comilla ? !citado.test(valor) : /^[@`]|:\s/.test(valor);
  return malCitado ? "Pon todo el valor entre comillas dobles." : null;
}

export function revisarFrontmatter(texto) {
  const error = (linea, que, hacer) => ({ nivel: "error", linea, que, hacer });
  const lineas = texto.split(/\r?\n/);
  const fin = lineas[0] === "---" ? lineas.indexOf("---", 1) : -1;
  if (fin < 0) {
    return [error(1, "Falta el frontmatter o no está cerrado.", `Empieza la página con un bloque entre dos líneas «---» que tenga ${CAMPOS.join(", ")}.`)];
  }
  const hallazgos = lineas.slice(1, fin).flatMap((linea, i) => {
    const hacer = problemaDeYaml(linea);
    return hacer ? [error(i + 2, `Línea de frontmatter no válida: ${linea}`, hacer)] : [];
  });
  const vistos = new Set();
  lineas.slice(1, fin).forEach((linea, i) => {
    const clave = linea.match(/^([\w-]+):/)?.[1];
    if (!clave) return;
    if (vistos.has(clave)) hallazgos.push(error(i + 2, `«${clave}» está repetido en el frontmatter.`, `Deja una sola línea «${clave}: …».`));
    vistos.add(clave);
  });
  const { fields } = splitFrontmatter(texto);
  for (const campo of CAMPOS) {
    if (!fields[campo]?.trim()) hallazgos.push(error(1, `Falta «${campo}» en el frontmatter.`, `Agrega una línea «${campo}: …». openwiki/INSTRUCTIONS.md explica cada campo.`));
  }
  const { aviso } = leerEstado(fields.estado);
  if (aviso) hallazgos.push(error(lineas.findIndex((l) => l.startsWith("estado:")) + 1, `El ${aviso}.`, "Usa sin-auditar, en-revision o auditada."));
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

export function revisarEnlaces(pagina, lineas, existentes) {
  return enlacesInternos(lineas)
    .filter((enlace) => !/^#L\d/.test(enlace.ancla)) // las citas al código las comprueba wiki_claims.py
    .flatMap((enlace) => {
      const que = problemaDeEnlace(pagina, enlace, existentes);
      return que ? [{ nivel: "error", linea: enlace.linea, que, hacer: "Corrige la ruta (es relativa a esta página y distingue mayúsculas) o quita el enlace." }] : [];
    });
}

// Cada «## Título» lleva debajo «> Idea: una frase». Se admite una línea en blanco en medio.
export function revisarIdeas(texto, lineas) {
  const originales = texto.split(/\r?\n/);
  return lineas.flatMap((linea, i) => {
    const titulo = originales[i].replace(/^\s*#+\s*/, "").trim();
    if (!/^ {0,3}##\s/.test(linea) || !titulo) return [];
    const siguiente = originales[i + 1]?.trim() ? originales[i + 1] : (originales[i + 2] ?? "");
    const idea = siguiente.match(/^> Idea:\s*(\S.*)$/)?.[1].trim();
    const aviso = (que, hacer) => [{ nivel: "aviso", linea: i + 1, que, hacer }];
    if (!idea) return aviso(`La sección «${titulo}» no tiene su línea de idea.`, `Escribe justo debajo «> Idea: una frase» que resuma la sección (${MAX_IDEA} caracteres como máximo).`);
    const largo = [...idea].length;
    return largo > MAX_IDEA ? aviso(`La idea de «${titulo}» tiene ${largo} caracteres.`, `Acórtala a ${MAX_IDEA} caracteres como máximo.`) : [];
  });
}
