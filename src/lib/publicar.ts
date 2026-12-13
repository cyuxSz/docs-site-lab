// Botón «Publicar» de /<proyecto>/auditoria/: lógica pura (sin DOM) de la ruta de editores /api/proyectos/publicar.
// Quién puede publicar lo decide siempre el servidor; aquí solo se arman las peticiones y se traducen las respuestas.
import { mensajeErrorProyectos } from "./admin-proyectos.ts";

export const URL_PUBLICAR = "/api/proyectos/publicar";

const AVISO_POR_DEFECTO = "Se publicará en el próximo despliegue.";

/** URL de la consulta GET que dice si la sesión actual puede publicar el proyecto. */
export function urlPuedePublicar(id: string): string {
  return `${URL_PUBLICAR}?${new URLSearchParams({ proyecto: id })}`;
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
