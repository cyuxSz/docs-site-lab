// Textos de «Archivos sin usar» (src/scripts/hardware-sin-usar.ts). Sin DOM. Lo cubre tests/archivos-sin-usar.test.mjs.
export interface ArchivoSinUsar {
  id: string;
  nombre: string;
  tamano: number;
  subidoPor: string;
  fecha: string;
}
const UNIDADES = ["B", "KB", "MB", "GB"];
export function tamanoLegible(bytes: number): string {
  let n = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  let i = 0;
  while (n >= 1024 && i < UNIDADES.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n < 10 && i > 0 ? (Math.round(n * 10) / 10).toString().replace(".", ",") : Math.round(n)} ${UNIDADES[i]}`;
}
export const notaSinUsar = (r: { ocupado: number; tope: number; dias: number }): string =>
  `Ninguna página los menciona. Los subidos en los últimos ${r.dias} días no aparecen: pueden estar en un borrador. El proyecto usa ${tamanoLegible(r.ocupado)} de ${tamanoLegible(r.tope)}.`;

export const SIN_COMPROBAR = "Ahora no se puede saber si la wiki de Software usa estos archivos, así que no se puede borrar ninguno. Vuelve a intentarlo cuando termine la publicación del sitio.";

// Qué hacer tras pedir el borrado. Sin `texto`, vale el mensaje general del estado.
export function avisoSinUsar(nombre: string, status: number, codigo?: string): { texto?: string; quitar?: boolean; confirmarHistorial?: boolean } {
  if (status === 200) return { texto: `«${nombre}» borrado.`, quitar: true };
  if (status === 404) return { texto: `«${nombre}» ya no estaba.`, quitar: true };
  if (status !== 409) return {};
  if (codigo === "pagina") return { texto: `«${nombre}» se usa en una página: no se borró.`, quitar: true };
  if (codigo === "software") return { texto: `«${nombre}» se usa en una página de Software: no se borró.`, quitar: true };
  if (codigo === "sin-comprobar") return { texto: SIN_COMPROBAR };
  if (codigo === "historial") return { texto: `«${nombre}» aparece en una versión anterior o en la papelera. Si lo borras, esa versión se quedará sin el archivo. Pulsa otra vez para borrarlo de todos modos.`, confirmarHistorial: true };
  return { texto: `«${nombre}» es reciente y puede estar en un borrador: no se borró.` };
}
