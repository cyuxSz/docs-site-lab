// Texto del estado de «Proponer cambio» para /admin/, a partir de GET /api/wiki/?estado=1.
export function textoEstadoWiki(json: unknown): string {
  const e = json as { activa?: unknown; faltan?: unknown; problema?: unknown } | null;
  if (!e || typeof e.activa !== "boolean") return "No se pudo comprobar. Recarga la página para intentarlo de nuevo.";
  if (e.activa) return "Activa: los editores ven «Proponer cambio» en las páginas de la wiki.";
  const faltan = Array.isArray(e.faltan) ? e.faltan.filter((x) => typeof x === "string") : [];
  const motivo = faltan.length ? `Falta configurar en Cloudflare: ${faltan.join(", ")}.` : typeof e.problema === "string" && e.problema ? `${e.problema}.` : "";
  return `Apagada. ${motivo} Mientras tanto, las páginas muestran «Editar en GitHub».`.replace(/ {2}/g, " ");
}
