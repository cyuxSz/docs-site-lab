// Rutas de `abrir`: contención de --carpeta en el directorio actual y nombre del archivo bajado.
import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { sanearNombre } from "../../lib/archivos-nombre.mjs";
import { ErrorCli } from "./api.mjs";

const real = (r) => realpathSync.native(r);
const mismaRuta = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

function dentroDe(raiz, ruta) {
  if (mismaRuta(raiz, ruta)) return true;
  const rel = relative(raiz, ruta);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// Resuelve con realpath el ancestro existente más profundo de `ruta` y le añade el resto (que aún no existe).
// Lanza si un tramo existe pero no se puede resolver (p. ej. un enlace roto).
function resolverReal(ruta) {
  const resto = [];
  let actual = ruta;
  for (;;) {
    let existe = true;
    try {
      lstatSync(actual);
    } catch {
      existe = false;
    }
    if (existe) {
      const base = real(actual);
      return resto.length ? join(base, ...resto.reverse()) : base;
    }
    const padre = dirname(actual);
    if (padre === actual) return ruta;
    resto.push(actual.slice(padre.length).replace(/^[\\/]+/, ""));
    actual = padre;
  }
}

// Comprueba que `ruta` (aunque no exista del todo) queda dentro del directorio actual, siguiendo enlaces y uniones.
export function contenida(ruta, cwd) {
  try {
    return dentroDe(real(cwd), resolverReal(ruta));
  } catch {
    return false;
  }
}

// --carpeta: sin segmentos `..`, y dentro del directorio actual (también tras resolver enlaces). Devuelve la ruta absoluta.
export function resolverCarpeta(valor, cwd = process.cwd()) {
  const texto = valor === undefined ? "." : String(valor);
  if (!texto || texto.includes("\0")) throw new ErrorCli("--carpeta no es válida.");
  if (texto.split(/[\\/]+/).includes("..")) throw new ErrorCli("--carpeta no puede contener «..»: tiene que quedar dentro del directorio actual.");
  const abs = resolve(cwd, texto);
  if (!contenida(abs, cwd)) throw new ErrorCli("--carpeta tiene que quedar dentro del directorio actual (sin salir por un enlace o unión).");
  return abs;
}

// <carpeta>/<página> se comprueba igual: si ya existe y es un enlace que sale del directorio actual, no se escribe.
export function comprobarDestino(dir, cwd = process.cwd()) {
  if (!contenida(dir, cwd)) throw new ErrorCli("La carpeta de la página es un enlace (o pasa por uno) que sale del directorio actual; no se escribe ahí.");
}

const RESERVADO = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

// Nombre del .drawio según Content-Disposition: el texto entre comillas de filename="…" tal cual (filename* se ignora).
export function nombreDescarga(disposicion, pagina) {
  const m = typeof disposicion === "string" ? /(?:^|;)[ \t]*filename[ \t]*=[ \t]*"([^"]*)"/i.exec(disposicion) : null;
  let nombre = m ? sanearNombre(m[1]) : "";
  if (!/\.drawio$/i.test(nombre)) nombre = `${pagina}.drawio`;
  if (RESERVADO.test(nombre.split(".")[0])) nombre = `_${nombre}`;
  return nombre;
}
