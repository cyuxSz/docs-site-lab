// «Revisar» cuando cambia el código: compara el hash de cada cita de openwiki/.claims/claims.json con las líneas de hoy.
// Misma normalización que plantillas/kit/tools/wiki_claims.py. Lógica pura: tools/fetch.mjs le pasa cómo leer cada archivo.
// Nunca dice «al día»: o hay citas cambiadas, o hay citas que no se pudieron comprobar, o no hay nada que decir.
import { createHash } from "node:crypto";
import { citasWiki, lineasDe } from "./validar-wiki.mjs";

// Lo que quita rstrip() de Python, que no es lo mismo que trimEnd() de JavaScript.
const FINAL = /[\t\n\v\f\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/;
export const hashLineas = (lineas) => createHash("sha256").update(lineas.map((l) => l.replace(FINAL, "")).join("\n"), "utf8").digest("hex");

// UTF-8 estricto y con el BOM, como read_text(encoding="utf-8"). null si no es texto.
export function lineasDeBytes(bytes) {
  try {
    return lineasDe(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return null;
  }
}

// Citas registradas, o null si claims.json no está o no se puede usar.
export function leerRegistro(texto) {
  if (texto === null) return null;
  try {
    const { claims } = JSON.parse(texto);
    if (!Array.isArray(claims)) return null;
    return claims.filter((c) => {
      const e = c?.evidence;
      return typeof c?.page === "string" && typeof e?.path === "string" && Array.isArray(e.lines) && e.lines.length === 2 && e.lines.every(Number.isInteger) && /^[0-9a-f]{64}$/.test(e.sha256);
    });
  } catch {
    return null;
  }
}

const MAX_BUSQUEDA = 2_000_000; // líneas que se recorren para saber si el código citado solo se movió

function motivoCambio(lineas, inicio, fin, hash) {
  // Aunque el archivo sea más corto, el bloque puede seguir entero más arriba.
  const perdido = fin > lineas.length ? `el archivo ahora tiene ${lineas.length} ${lineas.length === 1 ? "línea" : "líneas"}` : "el código cambió";
  if (fin <= lineas.length && hashLineas(lineas.slice(inicio - 1, fin)) === hash) return null;
  const largo = fin - inicio + 1;
  if (largo * lineas.length > MAX_BUSQUEDA) return perdido;
  const sitios = [];
  for (let i = 0; i + largo <= lineas.length && sitios.length < 2; i++) if (hashLineas(lineas.slice(i, i + largo)) === hash) sitios.push(i + 1);
  if (sitios.length !== 1) return perdido;
  return largo === 1 ? `el código se movió a la línea ${sitios[0]}` : `el código se movió a las líneas ${sitios[0]}-${sitios[0] + largo - 1}`;
}

// `leer(ruta)` → líneas del archivo, null si ya no existe, undefined si no se pudo leer.
// Devuelve { cambiadas: [{ archivo, inicio, fin, texto, motivo }], sinComprobar } de una página.
export function revisarPagina({ md, pagina, registro, leer }) {
  const cambiadas = new Map();
  const sinComprobar = new Set();
  const clave = (ruta, a, b) => `${ruta}#L${a}-L${b}`;
  const propias = (registro ?? []).filter((c) => c.page === pagina);
  const porTexto = new Map(propias.map((c) => [`${clave(c.evidence.path, ...c.evidence.lines)}|${c.statement}`, c.evidence.sha256]));
  // La misma cita con otro texto: la línea se editó y se compara con el código que estaba registrado.
  const porCita = new Map(propias.map((c) => [clave(c.evidence.path, ...c.evidence.lines), c.evidence.sha256]));
  for (const c of citasWiki(md, pagina)) {
    const k = clave(c.ruta ?? c.destino, c.inicio, c.fin);
    const hash = porTexto.get(`${k}|${c.texto}`) ?? porCita.get(k);
    const lineas = hash && c.ruta !== null && c.inicio >= 1 && c.fin >= c.inicio ? leer(c.ruta) : undefined;
    if (lineas === undefined) {
      sinComprobar.add(k);
      continue;
    }
    const motivo = lineas === null ? "el archivo ya no existe" : motivoCambio(lineas, c.inicio, c.fin, hash);
    if (motivo) cambiadas.set(k, { archivo: c.ruta, inicio: c.inicio, fin: c.fin, texto: c.texto.slice(0, 200), motivo });
  }
  return { cambiadas: [...cambiadas.values()], sinComprobar: sinComprobar.size };
}
