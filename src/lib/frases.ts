/** Cierra una frase con punto solo si no termina ya en puntuación final (`.`, `?`, `!`, `…`). */
export function cerrarFrase(texto: string): string {
  const s = texto.trimEnd();
  if (!s) return "";
  return /[.?!…]$/.test(s) ? texto : `${texto}.`;
}

/** «53 citas al código»: cuántas líneas de la página enlazan al código que las respalda. */
export const textoCitas = (n: number): string => `${n} ${n === 1 ? "cita" : "citas"} al código`;

/** Trozos de un nombre largo (`uuv_vision/launch`): entre ellos va un <wbr>, para no cortarlo a media palabra. */
export const partesNombre = (nombre: string): string[] => nombre.split(/(?<=[_/])(?=.)/);
