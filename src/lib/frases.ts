/** Cierra una frase con punto solo si no termina ya en puntuación final (`.`, `?`, `!`, `…`). */
export function cerrarFrase(texto: string): string {
  const s = texto.trimEnd();
  if (!s) return "";
  return /[.?!…]$/.test(s) ? texto : `${texto}.`;
}
