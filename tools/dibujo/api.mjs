import { limpiarTexto, ocultarTokens } from "./texto.mjs";
// Peticiones al portal: Bearer, sin redirecciones, errores traducidos al español.
export class ErrorCli extends Error {
  constructor(mensaje, { uso = false } = {}) {
    super(mensaje);
    this.uso = uso;
  }
}

const TIEMPO_MS = 60_000;
const LIMITE_JSON = 2 * 1024 * 1024; // las páginas llegan a 200 KB de md; esto es solo un tope de cordura

export async function pedir(portal, ruta, { metodo = "GET", token, query, cuerpo, cabeceras = {} } = {}) {
  const url = new URL(ruta, portal);
  if (query) for (const [k, v] of Object.entries(query)) url.searchParams.append(k, v);
  let res;
  try {
    res = await fetch(url, {
      method: metodo,
      redirect: "manual",
      headers: { authorization: `Bearer ${token}`, ...cabeceras },
      body: cuerpo,
      signal: AbortSignal.timeout(TIEMPO_MS),
    });
  } catch {
    throw new ErrorCli(`No se pudo conectar con ${portal}.`);
  }
  const { texto, excedido } = await leerTexto(res, LIMITE_JSON);
  let json = null;
  try { json = JSON.parse(texto); } catch { /* no es JSON */ }
  return { status: res.status, json, grande: excedido, retryAfter: res.headers.get("retry-after") };
}

// Lee el cuerpo como texto hasta `limite` bytes; si se pasa, corta la lectura y devuelve excedido (sin texto).
async function leerTexto(res, limite) {
  const cl = res.headers.get("content-length");
  if (/^\d+$/.test(cl ?? "") && Number(cl) > limite) {
    try { await res.body?.cancel(); } catch { /* nada */ }
    return { texto: "", excedido: true };
  }
  const trozos = [];
  let total = 0;
  try {
    if (res.body) {
      for await (const t of res.body) {
        total += t.length;
        if (total > limite) return { texto: "", excedido: true };
        trozos.push(t);
      }
    }
  } catch { /* cuerpo ilegible o cortado */ }
  return { texto: Buffer.concat(trozos).toString("utf8"), excedido: false };
}

// Descarga binaria con tope de bytes (por Content-Length y contando lo que llega). Sin redirecciones.
// Devuelve { status, json, retryAfter, datos, disposicion }; datos solo si status 200.
export async function descargar(portal, ruta, { token, query, max }) {
  const url = new URL(ruta, portal);
  if (query) for (const [k, v] of Object.entries(query)) url.searchParams.append(k, v);
  let res;
  try {
    res = await fetch(url, {
      method: "GET",
      redirect: "manual",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIEMPO_MS),
    });
  } catch {
    throw new ErrorCli(`No se pudo conectar con ${portal}.`);
  }
  const retryAfter = res.headers.get("retry-after");
  if (res.status !== 200) {
    const { texto } = await leerTexto(res, 4096);
    let json = null;
    try { json = JSON.parse(texto); } catch { /* no es JSON */ }
    return { status: res.status, json, retryAfter, datos: null, disposicion: null };
  }
  const grande = () => new ErrorCli(`El archivo es demasiado grande: el tope es ${Math.floor(max / 1048576)} MB.`);
  const cl = res.headers.get("content-length");
  if (/^\d+$/.test(cl ?? "") && Number(cl) > max) {
    try { await res.body?.cancel(); } catch { /* nada */ }
    throw grande();
  }
  const trozos = [];
  let total = 0;
  try {
    if (res.body) {
      for await (const t of res.body) {
        total += t.length;
        if (total > max) throw grande();
        trozos.push(t);
      }
    }
  } catch (e) {
    if (e instanceof ErrorCli) throw e;
    throw new ErrorCli("Se cortó la conexión durante la descarga; no se guardó nada.");
  }
  return { status: 200, json: null, retryAfter, datos: Buffer.concat(trozos), disposicion: res.headers.get("content-disposition") };
}

export const MSG_401 = "El token caducó o fue revocado. Vuelve a ejecutar `entrar`.";

// Mensaje en español para una respuesta que no es éxito. contexto: "archivos" (por defecto) o "hardware".
export function mensajeHttp(r, contexto = "archivos") {
  const s = r.status;
  const crudo = typeof r.json?.error === "string" && r.json.error.length <= 200 ? r.json.error : null;
  const texto = crudo === null ? null : ocultarTokens(limpiarTexto(crudo));
  const codigo = r.json?.codigo;
  const hw = contexto === "hardware";
  if (s === 401) return `Error 401: ${MSG_401}`;
  if (s === 400 && hw && codigo === "adjunto") return "Error 400: el portal no aceptó los adjuntos subidos.";
  if (s === 400 && !hw && codigo === "contenido") return "Error 400: el contenido del archivo no corresponde a su tipo.";
  if (s === 400 && !hw && codigo === "tipo") return "Error 400: el portal no admite ese tipo de archivo.";
  if (s === 403) {
    if (codigo === "alcance") return "Error 403: este token de subida no permite esa operación.";
    return `Error 403: sin permiso en ese proyecto o disciplina${texto ? ` (${texto})` : ""}.`;
  }
  if (s === 404 && hw) return "Error 404: la página no existe (o el proyecto o la disciplina).";
  if (s === 409) {
    if (!hw) return "Error 409: el id del archivo ya existía; puedes reintentar la subida.";
    if (codigo === "bloque") return "Error 409: el bloque del diagrama no está o cambió en la página.";
    if (codigo === "candado") return "Error 409: hay otro guardado en curso; vuelve a intentarlo en unos segundos.";
    if (codigo === "version") return "Error 409: la página cambió mientras se subía.";
    return "Error 409: la página cambió.";
  }
  if (s === 413) return hw ? "Error 413: la página quedaría demasiado grande." : "Error 413: el archivo es demasiado grande para el portal.";
  if (s === 429) {
    const seg = /^\d{1,6}$/.test(r.retryAfter ?? "") ? ` Espera ${r.retryAfter} segundos.` : "";
    return `Error 429: ${hw ? "demasiadas escrituras" : "demasiadas subidas"}.${seg}`;
  }
  if (s >= 300 && s < 400) return `Respuesta inesperada del portal (código ${s}); no se siguen redirecciones.`;
  return `El portal respondió con el código ${s}.`;
}
