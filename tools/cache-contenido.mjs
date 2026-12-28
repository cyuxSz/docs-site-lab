// Lógica pura de la caché de .content en los despachos por proyecto (DOCS_SOLO_PROYECTO) de tools/fetch.mjs. Sin dependencias.

// Claves que el build añade a la entrada de un proyecto construido (no vienen del registro).
export const CLAVES_DERIVADAS = Object.freeze(["repoUrl", "sha", "pages", "claims", "citasRegistradas", "diagrams", "rosNodes", "updated"]);

// JSON con las claves de cada objeto en orden: dos valores iguales dan el mismo texto, vengan en el orden que vengan.
function canonico(v) {
  if (Array.isArray(v)) return `[${v.map((x) => canonico(x === undefined ? null : x)).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

// ¿La entrada pública actual del proyecto (sin editoresDocs) es la que se usó para construir la entrada cacheada?
// Compara en los dos sentidos: un campo añadido, cambiado o quitado da false.
export function mismosDatosPublicos(actual, cacheada) {
  if (!actual || typeof actual !== "object" || !cacheada || typeof cacheada !== "object") return false;
  const sinDerivadas = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !CLAVES_DERIVADAS.includes(k)));
  return canonico(sinDerivadas(actual)) === canonico(sinDerivadas(cacheada));
}

// De los nombres de un subdirectorio de .content, los que no son de ningún proyecto vigente. Con `sufijo` (".json" en
// data/) solo cuentan los nombres que lo llevan. Un nombre que solo difiere en mayúsculas de un id vigente se deja:
// en un disco que no las distingue sería el mismo directorio.
export function idsAPodar(nombres, idsVigentes, sufijo = "") {
  const vigentes = new Set([...idsVigentes].map((id) => String(id).toLowerCase()));
  return nombres.filter((n) => {
    if (typeof n !== "string" || !n.endsWith(sufijo) || n.length <= sufijo.length) return false;
    return !vigentes.has(n.slice(0, n.length - sufijo.length).toLowerCase());
  });
}

// Borra la entrada `ruta` de un subdirectorio de .content sin atravesar enlaces. `fs` trae lstatSync, rmSync, unlinkSync
// y rmdirSync (de node:fs en fetch.mjs). Si ya no existe (ENOENT) no hace nada; cualquier otro fallo de lstat (EACCES,
// EPERM…) se relanza para que la poda falle cerrada en vez de dar por quitado algo que sigue ahí.
export function quitarEntrada(ruta, fs) {
  let st;
  try {
    st = fs.lstatSync(ruta);
  } catch (err) {
    if (err && err.code === "ENOENT") return;
    throw err;
  }
  if (st.isDirectory() && !st.isSymbolicLink()) return fs.rmSync(ruta, { recursive: true, force: true });
  try {
    fs.unlinkSync(ruta);
  } catch {
    fs.rmdirSync(ruta); // junction de Windows: se quita el enlace, no su destino
  }
}
