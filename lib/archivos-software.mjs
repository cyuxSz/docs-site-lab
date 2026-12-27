// Archivos subidos que enlaza la wiki de Software. Esas páginas no están en D1: el build deja en dist/archivos-software.json qué
// archivos nombran (tools/archivos-software.mjs) y el Worker lo consulta antes de listar o borrar «sin usar».
// La lista lleva huellas y no ids: quien abra ese archivo no ve qué usa un proyecto restringido.
import { createHash } from "node:crypto";

export const RUTA_LISTA = "/archivos-software.json";
/** Clave con el momento en que se pidió la última publicación desde el portal. */
export const CLAVE_PUBLICACION = "publicacion:pedida";
export const CLAVE_PETICION = "publicacion:peticion"; // de quién es la fecha de arriba: dos peticiones pueden coincidir en el milisegundo

export const huella = (id) => createHash("sha256").update(id.toLowerCase()).digest("hex");

/** Lector de la lista desplegada con este Worker; null si no está o no se entiende. */
export const crearLector = (assets) => async () => {
  try {
    const res = await assets.fetch(new Request(`https://assets.local${RUTA_LISTA}`));
    return res.status === 200 ? await res.json() : null;
  } catch {
    return null;
  }
};

/**
 * ¿Usa la wiki este archivo? Devuelve la función que lo dice, o null si no se puede saber: falta la lista, algún proyecto no se
 * pudo leer al construirla o es anterior a la última publicación pedida. Con null no se borra nada.
 */
export function consultaSoftware(lista, pedida) {
  if (!lista || lista.v !== 1 || lista.completa !== true || !Array.isArray(lista.archivos)) return null;
  const desde = Date.parse(lista.desde);
  if (!Number.isFinite(desde) || (pedida != null && !(desde >= Date.parse(pedida)))) return null;
  const huellas = new Set(lista.archivos);
  return (id) => huellas.has(huella(id));
}
