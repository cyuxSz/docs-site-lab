// Manifiesto <base>.vanttec.json junto a un .drawio: a qué página y fuente pertenece. Nunca lleva el token.
// Es entrada no confiable: se valida entero antes de usarlo.
import { lstatSync, readFileSync, writeFileSync, renameSync, rmSync, constants } from "node:fs";
import { basename, dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { validarPortal } from "./config.mjs";
import { ErrorCli } from "./api.mjs";
import { SLUG, UUID_MIN } from "./diagrama.mjs";

export const CLAVES = ["disciplina", "fuente", "pagina", "portal", "proyecto", "version"];
const MAX_BYTES = 4096;

export const baseDe = (ruta) => basename(ruta).replace(/\.[^.]*$/, "");
export const rutaManifiesto = (ruta) => join(dirname(ruta), `${baseDe(ruta)}.vanttec.json`);

const invalido = (nombre, motivo) => new ErrorCli(`El manifiesto ${nombre} no es válido (${motivo}). Bórralo o corrígelo.`);

// Lee y valida. null si no existe. Lanza ErrorCli si es un enlace, no es regular, es muy grande o tiene otra forma.
export function leerManifiesto(ruta) {
  const nombre = basename(ruta).replace(/[^\w.-]/g, "?").slice(0, 80);
  let st;
  try {
    st = lstatSync(ruta);
  } catch (e) {
    if (e?.code === "ENOENT" || e?.code === "ENOTDIR") return null;
    throw invalido(nombre, "no se pudo leer");
  }
  if (st.isSymbolicLink()) throw invalido(nombre, "es un enlace simbólico");
  if (!st.isFile()) throw invalido(nombre, "no es un archivo regular");
  if (st.size > MAX_BYTES) throw invalido(nombre, "pesa más de 4 KiB");
  let texto;
  try {
    texto = readFileSync(ruta, "utf8");
  } catch {
    throw invalido(nombre, "no se pudo leer");
  }
  if (Buffer.byteLength(texto) > MAX_BYTES) throw invalido(nombre, "pesa más de 4 KiB");
  let m;
  try {
    m = JSON.parse(texto);
  } catch {
    throw invalido(nombre, "no es JSON");
  }
  if (!m || typeof m !== "object" || Array.isArray(m)) throw invalido(nombre, "no es un objeto");
  if (Object.keys(m).sort().join() !== CLAVES.join()) throw invalido(nombre, "las claves no son exactamente portal, proyecto, disciplina, pagina, fuente y version");
  if (typeof m.proyecto !== "string" || !/^[A-Za-z0-9_-]+$/.test(m.proyecto)) throw invalido(nombre, "proyecto");
  if (typeof m.disciplina !== "string" || !/^[a-z0-9-]{1,30}$/.test(m.disciplina)) throw invalido(nombre, "disciplina");
  if (typeof m.pagina !== "string" || !SLUG.test(m.pagina)) throw invalido(nombre, "pagina");
  if (typeof m.fuente !== "string" || !UUID_MIN.test(m.fuente)) throw invalido(nombre, "fuente");
  if (!Number.isSafeInteger(m.version) || m.version < 1) throw invalido(nombre, "version");
  let portal;
  try {
    portal = validarPortal(m.portal);
  } catch {
    throw invalido(nombre, "portal");
  }
  return { portal, proyecto: m.proyecto, disciplina: m.disciplina, pagina: m.pagina, fuente: m.fuente, version: m.version };
}

export function serializar(m) {
  return JSON.stringify({ portal: m.portal, proyecto: m.proyecto, disciplina: m.disciplina, pagina: m.pagina, fuente: m.fuente, version: m.version }, null, 2) + "\n";
}

// El destino, si existe, tiene que ser un archivo regular (nunca un enlace): devuelve "no existe" o "regular", o lanza.
export function estadoDestino(ruta) {
  let st;
  try {
    st = lstatSync(ruta);
  } catch (e) {
    if (e?.code === "ENOENT" || e?.code === "ENOTDIR") return "no existe";
    throw new ErrorCli(`No se pudo comprobar ${basename(ruta)}.`);
  }
  if (st.isSymbolicLink()) throw new ErrorCli(`${basename(ruta)} es un enlace simbólico: no se escribe a través de enlaces.`);
  if (!st.isFile()) throw new ErrorCli(`${basename(ruta)} existe y no es un archivo regular.`);
  return "regular";
}

// Escribe en un temporal exclusivo de la misma carpeta; confirmar() lo renombra sobre el destino, descartar() lo borra.
export function prepararEscritura(ruta, datos) {
  const tmp = join(dirname(ruta), `.${baseDe(ruta).slice(0, 40)}.${randomBytes(6).toString("hex")}.tmp`);
  writeFileSync(tmp, datos, { flag: constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, mode: 0o644 });
  return {
    confirmar: () => {
      estadoDestino(ruta);
      renameSync(tmp, ruta);
    },
    descartar: () => {
      try { rmSync(tmp, { force: true }); } catch { /* nada */ }
    },
  };
}

// Reescribe un manifiesto existente (regular) de forma atómica.
export function escribirManifiesto(ruta, m) {
  estadoDestino(ruta);
  const e = prepararEscritura(ruta, serializar(m));
  try {
    e.confirmar();
  } catch (err) {
    e.descartar();
    throw err;
  }
}

// `abrir`: escribe el .drawio y su manifiesto. Si el manifiesto falla, no deja un .drawio nuevo sin manifiesto:
// se borra el recién escrito; si ya había uno (--forzar) no se puede devolver y el error lo dice.
export function guardarFuente(rutaDrawio, datos, rutaMan, texto, { preparar = prepararEscritura } = {}) {
  const nombreMan = basename(rutaMan);
  const habia = estadoDestino(rutaDrawio) === "regular";
  const escrituras = [];
  let drawioEscrito = false;
  try {
    escrituras.push(preparar(rutaDrawio, datos));
    escrituras.push(preparar(rutaMan, texto));
    escrituras[0].confirmar();
    drawioEscrito = true;
    escrituras[1].confirmar();
  } catch (e) {
    for (const x of escrituras) x.descartar();
    if (!drawioEscrito) throw e instanceof ErrorCli ? e : new ErrorCli("No se pudo escribir el archivo bajado.");
    if (!habia) {
      try { rmSync(rutaDrawio, { force: true }); } catch { /* nada */ }
      throw new ErrorCli(`No se pudo escribir el manifiesto ${nombreMan}; se deshizo el .drawio para no dejarlo sin manifiesto.`);
    }
    throw new ErrorCli(`No se pudo escribir el manifiesto ${nombreMan}: el .drawio nuevo ya reemplazó al anterior y el manifiesto sigue siendo el viejo. Corrige los permisos y repite con --forzar.`);
  }
}
