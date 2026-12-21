// Lógica pura de la vista previa de código (sin DOM): parseo de citas, filas con contexto,
// etiqueta de líneas, posicionamiento respecto al enlace y selección de modo panel/hoja.

export const ANCHO_HOJA = 640;

export const MENSAJE_SIN_COPIA =
  "No hay copia de este archivo sin conexión. Abre el enlace cuando vuelvas a tener red.";

export interface ClaveEnlace {
  file: string;
  start: number;
  end: number;
  key: string;
}

export interface DatosCitaVista {
  start: number;
  end: number;
  lines: string[];
  desde?: number;
  contexto?: string[];
}

export interface FilaVista {
  n: number;
  texto: string;
  citada: boolean;
}

export interface RectEnlace {
  top: number;
  bottom: number;
  left: number;
}

export interface Tamano {
  ancho: number;
  alto: number;
}

export interface PosicionVista {
  top: number;
  left: number;
  lado: "abajo" | "arriba";
}

const MARGEN_VISTA = 8;

/** Extrae archivo, rango ordenado y clave de una cita a github.com/<org>/<repo>/blob/<sha>/<ruta>#La[-Lb]. */
export function claveDeEnlace(href: string): ClaveEnlace | null {
  if (typeof href !== "string") return null;
  const m = href.match(/^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+)\/blob\/([^/?#]+)\/([^?#]+)#L(\d+)(?:-L(\d+))?$/);
  if (!m) return null;
  const [, org, repo, sha, rutaRaw, aStr, bStr] = m;
  if ([org, repo, sha].some((s) => !s || s === "." || s === "..")) return null;
  let file: string;
  try {
    file = decodeURIComponent(rutaRaw);
  } catch {
    return null;
  }
  if (!file || file.startsWith("/") || file.includes("\\") || file.split("/").some((s) => s === ".." || s === "." || s === "")) {
    return null;
  }
  const a = Number(aStr);
  const b = bStr === undefined ? a : Number(bStr);
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1) return null;
  const [start, end] = a <= b ? [a, b] : [b, a];
  return { file, start, end, key: `${file}#L${start}-L${end}` };
}

/** Numeración de filas a partir del contexto (o de las líneas citadas en caché vieja), marcando las citadas. */
export function filasVista(d: DatosCitaVista): FilaVista[] {
  const tieneContexto = Array.isArray(d.contexto);
  const base = tieneContexto ? d.contexto! : d.lines;
  const desde = tieneContexto ? (d.desde ?? d.start) : d.start;
  const noVacias = base.filter((l) => l.trim().length > 0);
  const sangria = noVacias.length
    ? Math.min(...noVacias.map((l) => l.match(/^ */)![0].length))
    : 0;
  return base.map((texto, i) => {
    const n = desde + i;
    const limpia = texto.trim().length === 0 ? "" : texto.slice(sangria);
    return { n, texto: limpia, citada: n >= d.start && n <= d.end };
  });
}

/** Etiqueta compacta para la cabecera del panel: «L42» o «L42–L45». */
export function etiquetaLineas(a: number, b: number): string {
  const [inicio, fin] = a <= b ? [a, b] : [b, a];
  return inicio === fin ? `L${inicio}` : `L${inicio}–L${fin}`;
}

/** Calcula top/left en coordenadas de ventana debajo del enlace (o arriba si no cabe) sin tapar el enlace. */
export function posicionVista(rectEnlace: RectEnlace, panel: Tamano, vista: Tamano): PosicionVista {
  const maxLeft = Math.max(MARGEN_VISTA, vista.ancho - panel.ancho - MARGEN_VISTA);
  const left = Math.max(MARGEN_VISTA, Math.min(rectEnlace.left, maxLeft));

  const topAbajo = rectEnlace.bottom + MARGEN_VISTA;
  const topArriba = rectEnlace.top - MARGEN_VISTA - panel.alto;
  const cabeAbajo = topAbajo + panel.alto <= vista.alto - MARGEN_VISTA;
  const cabeArriba = topArriba >= MARGEN_VISTA;

  let lado: "abajo" | "arriba";
  if (cabeAbajo) {
    lado = "abajo";
  } else if (cabeArriba) {
    lado = "arriba";
  } else {
    lado = vista.alto - rectEnlace.bottom >= rectEnlace.top ? "abajo" : "arriba";
  }

  return {
    top: lado === "abajo" ? topAbajo : topArriba,
    left,
    lado,
  };
}

/** Decide si se usa hoja inferior (< 640 px) o panel flotante. */
export function modoVista(ancho: number): "hoja" | "panel" {
  return ancho < ANCHO_HOJA ? "hoja" : "panel";
}
