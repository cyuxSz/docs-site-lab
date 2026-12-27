// Códigos técnicos de una página de Electrónica o Mecánica, por sección. Sin DOM: lo usan el Worker (lib/buscar-hardware.mjs),
// el navegador sin conexión (src/lib/codigos-descargados.ts) y la página, que pone las mismas anclas a sus encabezados.
import { crearLector, localizarBloques } from "./bloques-md.ts";
import { pareceCodigo } from "./busqueda-codigos.ts";
import { extraerCodigosTecnicos } from "./busqueda-exacta.ts";
import { slugDeTitulo } from "./hardware-editor.ts";

export interface SeccionHardware {
  ancla: string;
  seccion: string;
  codigos: string[];
}
export interface CodigoHallado {
  ancla: string;
  seccion: string;
  codigo: string;
  igual: boolean;
}

// El prefijo separa las secciones de los id propios de la página y de los comentarios.
const PREFIJO = "s-";
// Celda de una lista de materiales que es una referencia de pieza: una sola palabra con letras y números («INA219», «LM2596-ADJ»).
const PIEZA = /^(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9][A-Za-z0-9._/+-]{2,59}$/;

/** Lo escrito como código en minúsculas, o null: una sola palabra que parece un código o la referencia de una pieza. */
export function codigoDeConsulta(texto: string): string | null {
  const t = texto.trim();
  return pareceCodigo(t) || PIEZA.test(t) ? t.toLowerCase() : null;
}

// Texto en línea como lo ve el lector. Dos códigos o enlaces seguidos quedan separados: juntos parecerían uno solo.
function textoDe(t: any): string {
  if (t.type === "br") return " ";
  if (t.type === "image") return "";
  const texto = Array.isArray(t.tokens) ? t.tokens.map(textoDe).join("") : String(t.text ?? "");
  return t.type === "codespan" || t.type === "link" ? ` ${texto} ` : texto;
}

// Recorre los bloques en el orden en que se pintan, también dentro de listas y citas.
function recorrer(tokens: any[], alEncabezado: (t: any) => void, alTexto: (texto: string, t: any) => void) {
  for (const t of tokens) {
    if (t.type === "heading") {
      alEncabezado(t);
      alTexto(textoDe(t), t);
    } else if (t.type === "list") for (const item of t.items) recorrer(item.tokens, alEncabezado, alTexto);
    else if (t.type === "blockquote") recorrer(t.tokens, alEncabezado, alTexto);
    else if (t.type === "table") for (const celda of [...t.header, ...t.rows.flat()]) alTexto(textoDe(celda), t);
    else if (t.type !== "space" && t.type !== "hr" && t.type !== "def") alTexto(textoDe(t), t);
  }
}

function crearAnclas() {
  const usadas = new Set<string>();
  return (titulo: string) => {
    const base = PREFIJO + (slugDeTitulo(titulo) || "seccion");
    let ancla = base;
    for (let n = 2; usadas.has(ancla); n++) ancla = `${base}-${n}`;
    usadas.add(ancla);
    return ancla;
  };
}
const limpio = (s: string) => s.replace(/\s+/g, " ").trim();

/** Ancla de cada encabezado, en orden. */
export function anclasDe(md: string): string[] {
  const siguiente = crearAnclas();
  const anclas: string[] = [];
  recorrer(crearLector().lexer(String(md)), (t) => anclas.push(siguiente(textoDe(t))), () => {});
  return anclas;
}

/** Pone el ancla a los encabezados ya pintados de ese Markdown (antes de añadirles nada). */
export function anclarEncabezados(raiz: ParentNode, md: string): void {
  const encabezados = raiz.querySelectorAll("h1, h2, h3, h4, h5, h6");
  const anclas = anclasDe(md);
  // Si no cuadran, ninguna: un enlace que no salta es mejor que uno que salta a otra sección.
  if (encabezados.length === anclas.length) encabezados.forEach((h, i) => (h.id = anclas[i]));
}

/** Códigos de la página por sección; los del título y los de antes del primer encabezado van sin ancla. */
export function seccionesDeHardware(titulo: string, md: string): SeccionHardware[] {
  const tokens = crearLector().lexer(String(md));
  const bloques = new Map(localizarBloques(String(md), tokens).map((b) => [b.token, b]));
  const siguiente = crearAnclas();
  const secciones: SeccionHardware[] = [];
  let vistos = new Set<string>();
  const abrir = (ancla: string, seccion: string) => {
    secciones.push({ ancla, seccion, codigos: [] });
    vistos = new Set();
  };
  const anotar = (codigos: string[]) => {
    for (const c of codigos) if (!vistos.has(c.toLowerCase())) vistos.add(c.toLowerCase()), secciones.at(-1)!.codigos.push(c);
  };
  abrir("", "");
  anotar(extraerCodigosTecnicos(titulo));
  recorrer(
    tokens,
    (t) => {
      const texto = limpio(textoDe(t));
      abrir(siguiente(texto), texto);
    },
    (texto, t) => {
      const b = bloques.get(t);
      if (!b) return anotar(extraerCodigosTecnicos(texto));
      // De un visor cuenta lo que se lee en él, no los identificadores de sus archivos.
      if (b.tipo === "bom") {
        for (const f of b.datos.filas) {
          const celdas = [f.referencia, f.descripcion, ...(f.extras ?? [])].map(String);
          anotar(celdas.flatMap((c) => [...extraerCodigosTecnicos(c), ...c.split(/[\s,;()]+/).filter((x) => PIEZA.test(x))]));
        }
      } else anotar(extraerCodigosTecnicos(b.tipo === "flujo" ? texto : String(b.datos.titulo ?? "")));
    },
  );
  return secciones.filter((s) => s.codigos.length);
}

/** La primera sección que nombra el código (en minúsculas) o, si ninguna, la primera con uno que empieza así. */
export function hallarCodigo(titulo: string, md: string, codigo: string): CodigoHallado | null {
  // Leer el Markdown cuesta: antes se mira si el texto está. El editor visual escribe «uuv\_control».
  if (!`${titulo}\n${md}`.replaceAll("\\", "").toLowerCase().includes(codigo) && !/[*~]|__|!\[|(?<![\p{L}\p{N}\\])_/u.test(md)) return null;
  let parecido: CodigoHallado | null = null;
  for (const { ancla, seccion, codigos } of seccionesDeHardware(titulo, md)) {
    for (const c of codigos) {
      const k = c.toLowerCase();
      if (k === codigo) return { ancla, seccion, codigo: c, igual: true };
      if (!parecido && k.startsWith(codigo)) parecido = { ancla, seccion, codigo: c, igual: false };
    }
  }
  return parecido;
}
