// Estado de auditoría de una página: fuente única de los valores, sus etiquetas visibles y su validación.
// Módulo puro y sin imports: lo usan el build (tools/fetch.mjs), el Worker (lib/hardware-core.mjs) y el navegador
// (src/lib/auditoria.ts).

export const ESTADOS_AUDITORIA = Object.freeze(["sin-auditar", "en-revision", "auditada"]);

export const ETIQUETAS_AUDITORIA = Object.freeze({
  "sin-auditar": "Sin auditar",
  "en-revision": "En revisión",
  auditada: "Auditada",
});

// Estado de una página que no tiene ninguno guardado (hardware) o cuyo valor guardado no se reconoce.
export const ESTADO_INICIAL = ESTADOS_AUDITORIA[0];

// Solo los tres valores exactos (sin recortar ni cambiar mayúsculas).
export const esEstadoAuditoria = (v) => typeof v === "string" && ESTADOS_AUDITORIA.includes(v);

const MAX_AVISO = 240;
const MAX_VALOR = 40;

// Lee el `estado` del frontmatter. Válido → { estado, aviso: null }; ausente o vacío → sin estado y sin aviso;
// cualquier otra cosa → sin estado y un aviso de una línea (sin caracteres de control, acotado) para el log del build.
export function leerEstado(v) {
  if (v === undefined || v === null) return { estado: null, aviso: null };
  const texto = typeof v === "string" ? v.trim() : v;
  if (texto === "") return { estado: null, aviso: null };
  if (esEstadoAuditoria(texto)) return { estado: texto, aviso: null };
  const limpio = String(typeof texto === "string" ? texto : JSON.stringify(texto) ?? typeof texto)
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const corto = limpio.length > MAX_VALOR ? `${limpio.slice(0, MAX_VALOR)}…` : limpio;
  const aviso = `estado «${corto}» no es válido y se ignora (valores válidos: ${ESTADOS_AUDITORIA.join(", ")})`;
  return { estado: null, aviso: aviso.slice(0, MAX_AVISO) };
}
