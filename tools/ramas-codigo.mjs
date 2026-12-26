// Validación y normalización de projects.json → ramasCodigo.
// Autónomo dentro de tools/: sin dependencias externas (los tests de tools copian solo tools/).

const RE_ID = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const RE_ARCHIVO = /^ros-[A-Za-z0-9_-]+\.json$/;
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
const CLAVES_PERMITIDAS = new Set(["id", "etiqueta", "archivo", "principal"]);

const err = (motivo) => ({ ramas: null, avisos: [`ramasCodigo inválido (${motivo}); se ignora.`] });

/**
 * Valida y normaliza `ramasCodigo` de `projects.json`.
 * - `undefined`/`null` → `{ ramas: null, avisos: [] }`.
 * - Válido → `{ ramas, avisos: [] }`, conservando el orden y omitiendo `principal: false`.
 * - Inválido → `{ ramas: null, avisos: [...] }` con al menos un aviso que nombra `ramasCodigo`.
 */
export function normalizarRamasCodigo(v) {
  if (v === undefined || v === null) return { ramas: null, avisos: [] };
  if (!Array.isArray(v)) return err("debe ser una lista");
  if (v.length < 2 || v.length > 4) return err("debe tener entre 2 y 4 ramas");

  const ids = new Set();
  const archivos = new Set();
  const ramas = [];
  let principales = 0;

  for (let i = 0; i < v.length; i++) {
    const item = v[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return err(`entrada ${i + 1} no es un objeto`);
    }
    for (const k of Object.keys(item)) {
      if (!CLAVES_PERMITIDAS.has(k)) return err(`clave no permitida "${k}"`);
    }
    if (typeof item.id !== "string" || !RE_ID.test(item.id)) {
      return err(`id inválido en entrada ${i + 1}`);
    }
    const idMin = item.id.toLowerCase();
    if (ids.has(idMin)) return err(`id repetido "${item.id}"`);
    ids.add(idMin);

    if (typeof item.etiqueta !== "string" || CONTROL.test(item.etiqueta)) {
      return err(`etiqueta inválida en "${item.id}"`);
    }
    const etiqueta = item.etiqueta.trim();
    if (etiqueta.length < 1 || etiqueta.length > 60) {
      return err(`etiqueta fuera de rango (1-60) en "${item.id}"`);
    }

    if (typeof item.archivo !== "string" || (item.archivo !== "ros.json" && !RE_ARCHIVO.test(item.archivo))) {
      return err(`archivo inválido en "${item.id}"`);
    }
    const archivoMin = item.archivo.toLowerCase();
    if (archivos.has(archivoMin)) return err(`archivo repetido "${item.archivo}"`);
    archivos.add(archivoMin);

    if (item.principal !== undefined && typeof item.principal !== "boolean") {
      return err(`principal debe ser booleano en "${item.id}"`);
    }
    const esPrincipal = item.principal === true;
    if (esPrincipal) {
      principales += 1;
      if (item.archivo !== "ros.json") {
        return err(`la rama principal "${item.id}" debe usar "ros.json"`);
      }
    }

    const entrada = { id: item.id, etiqueta, archivo: item.archivo };
    if (esPrincipal) entrada.principal = true;
    ramas.push(entrada);
  }

  if (principales !== 1) return err("debe haber exactamente una rama principal");
  return { ramas, avisos: [] };
}
