// «Publicar» en /<proyecto>/auditoria/ y /admin/proyectos/: peticiones a /api/proyectos/publicar, traducción de sus respuestas y
// seguimiento de la publicación (seguirPublicacion). Solo pintarPublicacion toca el DOM.
// Quién puede publicar lo decide siempre el servidor.
import { mensajeErrorProyectos } from "./admin-proyectos.ts";

export const URL_PUBLICAR = "/api/proyectos/publicar";

const AVISO_POR_DEFECTO = "Se publicará en el próximo despliegue.";

/** URL de la consulta GET que dice si la sesión actual puede publicar el proyecto. */
export function urlPuedePublicar(id: string): string {
  return `${URL_PUBLICAR}?${new URLSearchParams({ proyecto: id })}`;
}

/** URL de la consulta GET que dice si la sesión actual edita algo del proyecto. */
export function urlPuedeEditar(id: string): string {
  return `${URL_PUBLICAR}?${new URLSearchParams({ proyecto: id, editar: "1" })}`;
}

/** El enlace del menú solo se muestra con un 200 que diga exactamente `puedeEditar: true`. */
export function puedeMostrarAuditoria(status: number, json: unknown): boolean {
  return status === 200 && (json as { puedeEditar?: unknown } | null)?.puedeEditar === true;
}

/** URL de la consulta GET del estado de la publicación pedida en `desde`. */
export function urlEstadoPublicar(id: string, desde: string): string {
  return `${URL_PUBLICAR}?${new URLSearchParams({ proyecto: id, desde })}`;
}

/** Cuerpo JSON del POST de publicar. */
export function cuerpoPublicar(id: string): { proyecto: string } {
  return { proyecto: id };
}

/** El botón solo se muestra con un 200 que diga exactamente `puedePublicar: true`. */
export function puedeMostrarPublicar(status: number, json: unknown): boolean {
  return status === 200 && (json as { puedePublicar?: unknown } | null)?.puedePublicar === true;
}

export interface ResultadoPublicar {
  tipo: "aviso" | "exito" | "error";
  texto: string;
}

/** Traduce la respuesta del POST: un despacho es un aviso (todavía no está publicado), nunca un éxito. */
export function resultadoPublicar(status: number | "red", data: unknown, retryAfter?: string | null): ResultadoPublicar {
  const d = data && typeof data === "object" ? (data as { publicado?: unknown; mensaje?: unknown; error?: unknown }) : null;
  if (typeof status === "number" && status >= 200 && status < 300) {
    if (d?.publicado === true) return { tipo: "exito", texto: "Proyecto publicado." };
    const mensaje = typeof d?.mensaje === "string" ? d.mensaje.trim() : "";
    return { tipo: "aviso", texto: mensaje || AVISO_POR_DEFECTO };
  }
  return {
    tipo: "error",
    texto: mensajeErrorProyectos(status, { servidor: d?.error, retryAfter, contexto: "publicar" }),
  };
}

// ---------- seguimiento ----------

export const ESPERA_ESTADO_MS = 15_000;
const TOPE_SEGUIMIENTO_MS = 40 * 60_000;
const FALLOS_SEGUIDOS = 3;
const DESDE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/** Una publicación despachada: desde cuándo mirar y la página de GitHub con sus ejecuciones. */
export interface Publicacion {
  desde: string;
  ejecuciones: string | null;
}

export interface VistaPublicacion {
  texto: string;
  hora: string | null;
  enlace: string | null;
  tono: "aviso" | "exito" | "error";
}

const enlaceGithub = (x: unknown): string | null => (typeof x === "string" && x.startsWith("https://github.com/") ? x : null);

/** La publicación de una respuesta del POST o de lo recordado; null si no hubo despacho o el dato no sirve. */
export function publicacionDe(data: unknown): Publicacion | null {
  const d = data && typeof data === "object" ? (data as { despachado?: unknown; desde?: unknown; ejecuciones?: unknown }) : null;
  if (d?.despachado !== true || typeof d.desde !== "string" || !DESDE.test(d.desde)) return null;
  return { desde: d.desde, ejecuciones: enlaceGithub(d.ejecuciones) };
}

type Almacen = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const clavePublicacion = (id: string) => `publicacion:${id}`;

// La última publicación de esta pestaña, por proyecto. Con el almacenamiento bloqueado no se recuerda y ya está.
export function recordarPublicacion(almacen: () => Almacen, id: string, p: Publicacion | null): void {
  try {
    if (p) almacen().setItem(clavePublicacion(id), JSON.stringify({ despachado: true, ...p }));
    else almacen().removeItem(clavePublicacion(id));
  } catch {
    /* sin almacenamiento */
  }
}
export function publicacionRecordada(almacen: () => Almacen, id: string): Publicacion | null {
  try {
    return publicacionDe(JSON.parse(almacen().getItem(clavePublicacion(id)) ?? "null"));
  } catch {
    return null;
  }
}

/** Traduce la respuesta 200 del estado; null si no se entiende. */
export function vistaPublicacion(json: unknown, respaldo: string | null): VistaPublicacion | null {
  const d = json && typeof json === "object" ? (json as { estado?: unknown; hora?: unknown; ejecuciones?: unknown }) : null;
  const hora = typeof d?.hora === "string" && Number.isFinite(Date.parse(d.hora)) ? d.hora : null;
  const enlace = enlaceGithub(d?.ejecuciones) ?? respaldo;
  if (d?.estado === "en-curso") return { texto: "Publicación en curso", hora, enlace: null, tono: "aviso" };
  if (d?.estado === "termino") return { texto: "La publicación terminó", hora, enlace: null, tono: "exito" };
  if (d?.estado === "fallo") return { texto: "La publicación falló", hora, enlace, tono: "error" };
  if (d?.estado === "sin-comprobar") return sinComprobar(enlace);
  return null;
}
const sinComprobar = (enlace: string | null): VistaPublicacion => ({ texto: "No se pudo comprobar la publicación", hora: null, enlace, tono: "aviso" });

interface Seguimiento {
  proyecto: string;
  publicacion: Publicacion;
  /** Recién despachada: se dice «en curso» sin esperar a la primera respuesta. */
  nueva: boolean;
  pedir: (url: string, init: RequestInit) => Promise<Response>;
  /** null: no hay nada que mostrar. Solo se llama cuando algo cambia. */
  pintar: (vista: VistaPublicacion | null) => void;
  /** La publicación ya no sirve (400): hay que olvidarla. */
  olvidar: () => void;
  /** Ya no se pregunta más. */
  alTerminar?: () => void;
}

/** Pregunta por la publicación hasta un estado final o el tope de tiempo. Devuelve cómo detenerlo. */
export function seguirPublicacion({ proyecto, publicacion, nueva, pedir, pintar, olvidar, alTerminar }: Seguimiento): () => void {
  const url = urlEstadoPublicar(proyecto, publicacion.desde);
  let vivo = true;
  let fallos = 0;
  let espera: ReturnType<typeof setTimeout> | undefined;
  let tope: ReturnType<typeof setTimeout> | undefined;
  const corte = new AbortController();
  let pintada = "";
  const mostrar = (v: VistaPublicacion | null) => {
    const clave = JSON.stringify(v);
    if (clave === pintada) return;
    pintada = clave;
    pintar(v);
  };
  const parar = () => {
    vivo = false;
    clearTimeout(espera);
    clearTimeout(tope);
    corte.abort();
  };
  const acabar = (v: VistaPublicacion | null) => {
    parar();
    mostrar(v);
    alTerminar?.();
  };
  const preguntar = async () => {
    let status = 0;
    let json: unknown = null;
    try {
      const res = await pedir(url, { cache: "no-store", credentials: "same-origin", signal: corte.signal });
      status = res.status;
      json = await res.json();
    } catch {
      /* sin red o sin JSON: se decide con el código */
    }
    if (!vivo) return;
    if (status === 400) {
      olvidar();
      return acabar(null);
    }
    if (status === 401) return acabar({ texto: "Tu sesión caducó. Entra de nuevo para saber si la publicación terminó.", hora: null, enlace: null, tono: "error" });
    if (status === 403) return acabar({ texto: "Ya no tienes permiso para ver el estado de esta publicación.", hora: null, enlace: null, tono: "error" });
    const vista = status === 200 ? vistaPublicacion(json, publicacion.ejecuciones) : null;
    if (vista) {
      fallos = 0;
      if ((json as { estado: string }).estado !== "en-curso") return acabar(vista);
      mostrar(vista);
    } else if (++fallos >= FALLOS_SEGUIDOS) {
      return acabar(sinComprobar(publicacion.ejecuciones));
    }
    espera = setTimeout(() => void preguntar(), ESPERA_ESTADO_MS);
  };
  if (nueva) mostrar(vistaPublicacion({ estado: "en-curso", hora: publicacion.desde }, null));
  // El tope corre aparte: vale también si una consulta se queda sin respuesta.
  tope = setTimeout(() => acabar(sinComprobar(publicacion.ejecuciones)), TOPE_SEGUIMIENTO_MS);
  void preguntar();
  return parar;
}

const CLASE_TONO = { aviso: "admin-aviso", exito: "admin-exito", error: "admin-error" } as const;

/** Pinta el estado en `caja` (con role="status"): texto, hora local y enlace a GitHub. */
export function pintarPublicacion(caja: HTMLElement, vista: VistaPublicacion | null): void {
  const doc = caja.ownerDocument;
  caja.hidden = !vista;
  if (!vista) return caja.replaceChildren();
  caja.className = CLASE_TONO[vista.tono];
  const partes: Node[] = [doc.createTextNode(vista.texto)];
  if (vista.hora) {
    const time = doc.createElement("time");
    time.setAttribute("datetime", vista.hora);
    time.textContent = new Date(vista.hora).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" });
    partes.push(doc.createTextNode(" · "), time);
  }
  if (vista.enlace) {
    const a = doc.createElement("a");
    a.href = vista.enlace;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = "Ver en GitHub";
    partes.push(doc.createTextNode(" · "), a);
  }
  caja.replaceChildren(...partes);
}
