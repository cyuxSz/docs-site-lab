// Regla única de nombres de rama de git (equivale a `git check-ref-format --branch` para el alfabeto admitido).
// Sin dependencias: la importan lib/, src/ y el resto de tools/.
export const RE_RAMA = /^[A-Za-z0-9._/-]{1,100}$/;

export function ramaGitValida(rama) {
  if (typeof rama !== "string" || !RE_RAMA.test(rama)) return false;
  if (rama.includes("..") || rama.includes("//") || rama.startsWith("/") || rama.endsWith("/")) return false;
  if (rama.startsWith("-") || rama.endsWith(".")) return false;
  return rama.split("/").every((c) => !c.startsWith(".") && !c.endsWith(".lock"));
}
