// Imágenes de la wiki que se copian al sitio (/<id>/img/<nombre>): resolución de la ruta, extensiones admitidas,
// comprobación del contenido por bytes mágicos y nombre público. Módulo puro, sin efectos al importarse.
import { createHash } from "node:crypto";
import { posix } from "node:path";

// Mismo tope que LIMITES.imagen del importador de Notion.
export const TOPE_IMAGEN = 10 * 1024 * 1024;
export const EXTENSIONES = ["png", "jpg", "jpeg", "gif", "webp", "svg"];

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

// Ruta en el repo (posix, bajo openwiki/) de la imagen `destino` usada en la página openwiki/<rel>, o { motivo }.
export function resolverImagen(rel, destino) {
  if (typeof destino !== "string" || !destino) return { motivo: "ruta vacía" };
  if (destino.includes("\\")) return { motivo: "ruta con barra invertida" };
  let ruta;
  try {
    ruta = decodeURIComponent(destino);
  } catch {
    return { motivo: "ruta mal codificada" };
  }
  if (CONTROL.test(ruta)) return { motivo: "ruta con caracteres de control" };
  if (ruta.includes("\\")) return { motivo: "ruta con barra invertida" };
  if (ruta.startsWith("/") || /^[A-Za-z]:/.test(ruta) || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(ruta)) return { motivo: "ruta absoluta" };
  const abs = posix.normalize(posix.join(posix.dirname(`openwiki/${rel}`), ruta));
  if (!abs.startsWith("openwiki/")) return { motivo: "ruta fuera de openwiki/" };
  const segs = abs.split("/");
  if (segs.some((s) => s === "" || s.startsWith("."))) return { motivo: "ruta con carpetas o archivos ocultos" };
  const ext = extension(abs);
  if (!EXTENSIONES.includes(ext)) return { motivo: "extensión no admitida" };
  return { ruta: abs, ext };
}

export function extension(ruta) {
  const base = ruta.split("/").pop() ?? "";
  const i = base.lastIndexOf(".");
  return i > 0 ? base.slice(i + 1).toLowerCase() : "";
}

const empieza = (bytes, firma) => bytes.length >= firma.length && firma.every((b, i) => bytes[i] === b);

// ¿El contenido corresponde a la extensión? PNG, JPEG, GIF y WEBP por bytes mágicos; SVG por `<svg` en los primeros 4 KB.
export function contenidoValido(ext, bytes) {
  if (!bytes || typeof bytes.length !== "number") return false;
  switch (ext) {
    case "png":
      return empieza(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "jpg":
    case "jpeg":
      return empieza(bytes, [0xff, 0xd8, 0xff]);
    case "gif": {
      const cab = Buffer.from(bytes.subarray(0, 6)).toString("latin1");
      return cab === "GIF87a" || cab === "GIF89a";
    }
    case "webp":
      return bytes.length >= 12 && Buffer.from(bytes.subarray(0, 4)).toString("latin1") === "RIFF" && Buffer.from(bytes.subarray(8, 12)).toString("latin1") === "WEBP";
    case "svg":
      return Buffer.from(bytes.subarray(0, 4096)).toString("utf8").includes("<svg");
    default:
      return false;
  }
}

// Nombre público plano y determinista: <base saneada>-<hash16 de la ruta en el repo>.<ext en minúsculas>.
export function nombrePublico(ruta) {
  const ext = extension(ruta);
  const archivo = ruta.split("/").pop() ?? "";
  const base =
    archivo
      .slice(0, archivo.length - ext.length - 1)
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^[^A-Za-z0-9]+/, "")
      .slice(0, 60)
      .replace(/[^A-Za-z0-9]+$/, "") || "imagen";
  const hash = createHash("sha256").update(ruta).digest("hex").slice(0, 16);
  return `${base}-${hash}.${ext}`;
}

export const NOMBRE_PUBLICO = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
