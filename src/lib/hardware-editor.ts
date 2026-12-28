// Lógica pura de la interfaz de hardware (Electrónica/Mecánica): slugs, URLs, reordenar, subida de archivos y mensajes.
// Sin DOM: la usa src/scripts/hardware-editor.ts y la cubren tests/hardware-ui-logica.test.mjs.
import { crearLector } from "./bloques-md.ts";
import { insertarBloqueTexto } from "./visores.ts";
import { extension, sanearNombre, TIPOS } from "../../lib/archivos-nombre.mjs";

export interface PaginaIndice {
  slug: string;
  titulo: string;
  /** Sección del tablero elegida a mano (secciones-hardware.ts). */
  seccion?: string;
}

const MAX_SLUG = 60;
const SLUG = /^[a-z0-9-]{1,60}$/;
const IMAGENES = new Set(["png", "jpg", "jpeg", "webp"]);

// "Placa de potencia v2" -> "placa-de-potencia-v2"; vacío si el título no tiene letras ni números.
export function slugDeTitulo(titulo: string): string {
  return String(titulo ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/, "");
}

// Si el slug ya existe añade -2, -3… recortando la base para no pasar de 60.
export function slugUnico(base: string, existentes: string[]): string {
  if (!existentes.includes(base)) return base;
  for (let n = 2; ; n++) {
    const sufijo = `-${n}`;
    const candidato = base.slice(0, MAX_SLUG - sufijo.length).replace(/-+$/, "") + sufijo;
    if (!existentes.includes(candidato)) return candidato;
  }
}

// Slug de ?p=: el pedido si está en el índice; sin ?p (o vacío) la primera; desconocido o inválido -> null.
export function paginaActual(search: string, indice: PaginaIndice[]): string | null {
  const p = new URLSearchParams(search).get("p");
  if (p === null || p === "") return indice[0]?.slug ?? null;
  return SLUG.test(p) && indice.some((x) => x.slug === p) ? p : null;
}

export const urlPagina = (proyecto: string, disciplina: string, slug: string): string => `/${proyecto}/${disciplina}/?p=${encodeURIComponent(slug)}`;
// Clave de comentarios de la página (la acepta validarPagina del servidor).
export const clavePagina = (proyecto: string, disciplina: string, slug: string): string => `/${proyecto}/${disciplina}/${slug}/`;

// Índice con el título de la página actualizado (sin mutar); si el slug no está, devuelve una copia igual.
export function actualizarTituloIndice(indice: PaginaIndice[], pagina: { slug: string; titulo: string }): PaginaIndice[] {
  return indice.map((p) => (p.slug === pagina.slug ? { ...p, titulo: pagina.titulo } : p));
}

/** Las páginas que devuelve el servidor al reordenar, con los títulos que se guardaron aquí mientras tanto (de `antes` a `ahora`), si su respuesta aún trae el anterior. */
export function conTitulosRecientes(confirmadas: PaginaIndice[], antes: PaginaIndice[], ahora: PaginaIndice[]): PaginaIndice[] {
  const titulo = (indice: PaginaIndice[], slug: string) => indice.find((p) => p.slug === slug)?.titulo;
  return confirmadas.map((p) => {
    const actual = titulo(ahora, p.slug);
    return actual !== undefined && p.titulo === titulo(antes, p.slug) ? { ...p, titulo: actual } : p;
  });
}

export function moverEnOrden(orden: string[], slug: string, delta: -1 | 1): string[] {
  const i = orden.indexOf(slug);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= orden.length) return [...orden];
  const copia = [...orden];
  [copia[i], copia[j]] = [copia[j], copia[i]];
  return copia;
}

// URL de la subida directa al Worker: el archivo va como cuerpo binario, los metadatos en la query.
export function urlSubidaDirecta(proyecto: string, disciplina: string, id: string, nombre: string): string {
  return `/api/archivos/?${new URLSearchParams({ proyecto, disciplina, id, nombre: sanearNombre(nombre) }).toString()}`;
}

// Qué decir a quien solo puede leer el área. `editores` llega de la API; sin lista (fallo o versión anterior) no se afirma que no haya nadie.
export function textoPermiso(editores: unknown): string {
  const pedir = "Para editarla, pide permiso a un administrador del portal.";
  if (!Array.isArray(editores)) return `Puedes leer esta área. ${pedir}`;
  const logins = editores.filter((x) => typeof x === "string" && /^[a-z0-9-]{1,39}$/i.test(x)).map((x) => `@${x}`);
  if (!logins.length) return `Puedes leer esta área; nadie la tiene asignada. ${pedir}`;
  return `Puedes leer esta área. ${logins.length === 1 ? "La edita" : "La editan"} ${new Intl.ListFormat("es").format(logins)}. ${pedir}`;
}

export const TIPOS_ADMITIDOS = Object.keys(TIPOS).join(", ");

const mb = (n: number): string => `${Math.round(n / (1024 * 1024))} MB`;

export type ResultadoArchivo = { ok: true; tipo: string; imagen: boolean } | { ok: false; error: string };

export function validarArchivo(archivo: { name: string; size: number }): ResultadoArchivo {
  const tipo = extension(sanearNombre(archivo.name));
  if (!tipo || !Object.hasOwn(TIPOS, tipo)) return { ok: false, error: `Tipo de archivo no permitido. Se admiten: ${TIPOS_ADMITIDOS}.` };
  if (!Number.isFinite(archivo.size) || archivo.size < 1) return { ok: false, error: "El archivo está vacío" };
  const max = (TIPOS as Record<string, { max: number }>)[tipo].max;
  if (archivo.size > max) return { ok: false, error: `El archivo es demasiado grande (máximo ${mb(max)})` };
  return { ok: true, tipo, imagen: IMAGENES.has(tipo) };
}

// Cómo empieza cada tipo. Un archivo cortado o con otra extensión se rechaza antes de subirlo: después nadie podría abrirlo.
const FOTO = /^(\x89PNG|\xff\xd8\xff|RIFF[^]{4}WEBP|GIF8|[^]{4}ftyp)/;
const COMIENZO: Record<string, RegExp> = {
  png: FOTO, jpg: FOTO, jpeg: FOTO, webp: FOTO,
  pdf: /%PDF-/, zip: /^PK/, "3mf": /^PK/, glb: /^glTF/,
  kicad_sch: /^(\xef\xbb\xbf)?\s*\(kicad_sch/, kicad_pcb: /^(\xef\xbb\xbf)?\s*\(kicad_pcb/,
};
/** ¿El contenido no es lo que dice la extensión? `inicio`: los primeros 1024 bytes. Un GLB lleva escrito cuánto mide. */
export function archivoDanado(tipo: string, inicio: Uint8Array, tamano = inicio.length): boolean {
  if (!Object.hasOwn(COMIENZO, tipo)) return false;
  if (!COMIENZO[tipo].test(String.fromCharCode(...inicio))) return true;
  return tipo === "glb" && (inicio.length < 12 || new DataView(inicio.buffer, inicio.byteOffset).getUint32(8, true) !== tamano);
}

// Markdown para el archivo subido. El texto visible sale del nombre saneado (sin corchetes ni paréntesis).
export function enlaceArchivo({ proyecto, id, nombre, imagen }: { proyecto: string; id: string; nombre: string; imagen: boolean }): string {
  const url = `/api/archivos/?proyecto=${encodeURIComponent(proyecto)}&id=${id}`;
  return `${imagen ? "!" : ""}[${sanearNombre(nombre)}](${url})`;
}

export function insertarEnTexto(texto: string, inicio: number, fin: number, insertar: string): { texto: string; cursor: number } {
  if (inicio === fin && fotoEnParrafo(texto, inicio, insertar)) {
    const salto = texto[inicio] === "\n" && texto[inicio + 1] !== "\n" ? "\n" : "";
    return insertarBloqueTexto(texto, inicio, insertar + salto);
  }
  return { texto: texto.slice(0, inicio) + insertar + texto.slice(fin), cursor: inicio + insertar.length };
}

// Subidas activas: mientras haya alguna, Guardar queda deshabilitado (el enlace aún no está en el Markdown).
// ¿La foto va en un párrafo nuevo? Sí al final de una línea de texto; no a mitad de línea ni en listas, citas, tablas o código.
export function fotoEnParrafo(texto: string, cursor: number, insertar: string): boolean {
  if (!insertar.startsWith("![")) return false;
  const linea = texto.slice(texto.lastIndexOf("\n", cursor - 1) + 1, cursor);
  const fin = cursor === texto.length || texto[cursor] === "\n";
  if (!fin || !/^[^\s|>`~]/.test(linea) || /^(?:[-*+]|\d+[.)])\s/.test(linea)) return false;
  // Una fila sin barras exteriores o el interior de un cerco parecen texto al mirar solo la línea.
  let pos = 0;
  for (const token of crearLector().lexer(texto)) {
    const inicio = texto.indexOf(token.raw, pos);
    if (inicio < 0) return false;
    pos = inicio + token.raw.length;
    if (inicio < cursor && cursor <= pos) return token.type === "paragraph";
  }
  return false;
}

export const AVISO_SUBIDAS = "Espera a que terminen las subidas";
export function estadoGuardar(subidasActivas: number, guardando: boolean, cargandoVisual = false): { deshabilitado: boolean; aviso: string } {
  const subiendo = subidasActivas > 0;
  return { deshabilitado: subiendo || guardando || cargandoVisual, aviso: subiendo ? AVISO_SUBIDAS : "" };
}

export const MENSAJE_CARGANDO_EDITOR = "Cargando editor…";
export const MENSAJE_FALLO_VISUAL = "No se pudo cargar el editor visual. Sigues en modo Markdown.";
// Adjuntar e Insertar quedan bloqueados mientras se guarda o mientras carga el editor visual.
export function insercionBloqueada(guardando: boolean, cargandoVisual: boolean): boolean {
  return guardando || cargandoVisual;
}

// Mientras hay un guardado en vuelo no se puede cancelar ni cerrar: la respuesta debe llegar a la misma sesión de edición.
export function estadoCancelar(guardando: boolean): { deshabilitado: boolean; ariaDisabled: "true" | "false" } {
  return { deshabilitado: guardando, ariaDisabled: guardando ? "true" : "false" };
}

export const MENSAJE_TITULO = "El título debe tener entre 1 y 120 caracteres, en una sola línea. Tu texto sigue aquí.";

// El título de la página también suele ser su primer encabezado. Si la primera línea con texto es «# <anterior>», pasa a
// «# <nuevo>»; en cualquier otro caso el Markdown vuelve igual. Con cuatro espacios o un tabulador delante es código, no encabezado.
// El editor visual guarda «*PCB*» como «\*PCB\*»: se compara también sin escapes, y si los llevaba, el nuevo los lleva.
export function cambiarEncabezado(md: string, anterior: string, nuevo: string): string {
  const m = /^((?:[^\S\r\n]*\r?\n)*\uFEFF? {0,3})#[ \t]+([^\r\n]*)/.exec(md);
  if (!m) return md;
  const actual = m[2].trim();
  const literal = actual !== anterior.trim();
  if (literal && actual.replace(/\\([!-/:-@[-`{-~])/g, "$1") !== anterior.trim()) return md;
  return `${m[1]}# ${literal ? nuevo.replace(/[\\`*_[\]<>~]|#(?=#*$)/g, "\\$&") : nuevo}${md.slice(m[0].length)}`;
}

// Cambia el primer encabezado de nivel 1 aunque lleve formato (`# **PCB**`) o vaya subrayado con `=`. Solo se usa cuando el
// editor visual ya comprobó que ese encabezado es el título; el resto queda byte a byte. `visual` es el Markdown de ese editor,
// ya renombrado: de ahí sale el encabezado, con los escapes que necesite.
export function reemplazarEncabezado(md: string, nuevo: string, visual = ""): string {
  const m = /^((?:[ \t]*\r?\n)* {0,3})(?:#[ \t]+[^\r\n]*|[^\r\n]+\r?\n {0,3}=+[ \t]*(?=\r?\n|$))/.exec(md);
  const titulo = /^\s*#[ \t]+([^\r\n]*)/.exec(visual)?.[1] ?? nuevo;
  return m ? `${m[1]}# ${titulo}${md.slice(m[0].length)}` : md;
}

export const MENSAJE_CANDADO = "Hay otro guardado en curso. Tu texto sigue aquí; intenta guardar de nuevo en unos segundos.";

export const MENSAJE_REVISION = "El historial cambió mientras lo veías. No se restauró nada: revisa la lista y vuelve a elegir la versión.";

export interface RespuestaApi {
  status: number;
  json: any;
  fallo?: "red" | "timeout";
}

// Mensaje según el estado: el 409 por candado (codigo "candado") invita a reintentar; el de historial (codigo "revision"), a
// elegir otra vez; el de versión pide recargar.
export function mensajeRespuesta(status: number, extra?: { json?: any; fallo?: string }): string {
  if (status === 409 && extra?.json?.codigo === "candado") return MENSAJE_CANDADO;
  if (status === 409 && extra?.json?.codigo === "revision") return MENSAJE_REVISION;
  if (status === 400 && extra?.json?.codigo === "titulo") return MENSAJE_TITULO;
  if (status === 0) return mensajeError(extra?.fallo === "timeout" ? "timeout" : "red");
  return mensajeError(status);
}

// Ante un 409 se conserva el texto del editor y se muestra el mensaje de conflicto.
export function resultadoGuardado(status: number, extra?: { json?: any; fallo?: string }): { conservarTexto: boolean; mensaje: string } {
  return { conservarTexto: status !== 200, mensaje: status === 200 ? "" : mensajeRespuesta(status, extra) };
}

// Lo que se dice al terminar de guardar. `archivosBorrados`: archivos de la página que alguien borró antes de que se guardara.
export function avisoGuardado(texto: string, pagina: unknown): string {
  const n = (pagina as { archivosBorrados?: unknown } | null | undefined)?.archivosBorrados;
  if (typeof n !== "number" || n < 1) return texto;
  return n === 1
    ? `${texto}, pero la página usa un archivo que ya se borró. Vuelve a subirlo.`
    : `${texto}, pero la página usa ${n} archivos que ya se borraron. Vuelve a subirlos.`;
}

export const MENSAJE_PAPELERA_EXISTE = "Ya hay una página con ese nombre. Renombra o borra la actual antes de restaurar esta.";
export const MENSAJE_PAPELERA_404 = "Esa entrada ya no está en la papelera (puede que otra persona la restaurara).";

export function resultadoRestaurarPapelera(status: number, extra?: { json?: any; fallo?: string }): { ok: boolean; mensaje: string } {
  if (status === 200) return { ok: true, mensaje: "" };
  if (status === 409 && extra?.json?.codigo === "existe") return { ok: false, mensaje: MENSAJE_PAPELERA_EXISTE };
  if (status === 404) return { ok: false, mensaje: MENSAJE_PAPELERA_404 };
  return { ok: false, mensaje: mensajeRespuesta(status, extra) };
}

export const MENSAJE_BORRADO_409 = "Alguien cambió la página; recárgala antes de borrar";

// Borrado: solo 200 quita la página del índice local; un 409 muestra su texto propio y no toca nada.
export function resultadoBorrado(status: number, extra?: { json?: any; fallo?: string }): { quitarDelIndice: boolean; mensaje: string } {
  if (status === 200) return { quitarDelIndice: true, mensaje: "" };
  return { quitarDelIndice: false, mensaje: status === 409 && extra?.json?.codigo !== "candado" ? MENSAJE_BORRADO_409 : mensajeRespuesta(status, extra) };
}

export function porcentaje(cargado: number, total: number): number {
  if (!(total > 0) || !(cargado > 0)) return 0;
  return Math.min(100, Math.round((cargado / total) * 100));
}

export function mensajeError(estado: number | string): string {
  switch (estado) {
    case 400: return "La solicitud no es válida.";
    case 401: return "Tu sesión caducó. Vuelve a iniciar sesión.";
    case 403: return "Solo los editores pueden hacer esto.";
    case 404: return "No se encontró la página.";
    case 409: return "Alguien cambió la página mientras editabas. Copia tu texto si lo necesitas y recarga la página para ver la versión nueva.";
    case 413: return "El contenido es demasiado grande.";
    case 429: return "Demasiadas acciones seguidas. Espera un momento y vuelve a intentarlo.";
    case 507: return "El proyecto llegó a su tope de espacio. Borra archivos en «Archivos sin usar» e inténtalo de nuevo.";
    case 503: return "El servicio no está disponible. Inténtalo más tarde.";
    case "timeout": return "El servidor tardó demasiado en responder (más de 20 s). Inténtalo de nuevo.";
    case "red": return "No hay conexión con el servidor. Revisa tu red e inténtalo de nuevo.";
    default: return "Algo salió mal. Inténtalo de nuevo.";
  }
}

// Ejecuta fn cuando la señal se aborta (o ya lo está). No sirve addEventListener(..., { signal: senal }) sobre la propia
// senal: la especificación DOM quita ese listener antes de despachar "abort", así que nunca se ejecutaría.
export function alAbortar(senal: AbortSignal, fn: () => void): void {
  if (senal.aborted) return fn();
  senal.addEventListener("abort", fn, { once: true });
}

export const TIMEOUT_API_MS = 20_000;

// fetch con plazo: un AbortController propio (que también obedece a la señal de la página) cubre la petición y la lectura
// del JSON. Nunca lanza: devuelve { status: 0, fallo } si no hay red o se agota el tiempo.
export async function pedirApi(
  fetchFn: (url: string, init: RequestInit) => Promise<any>,
  url: string,
  init: RequestInit = {},
  { timeoutMs = TIMEOUT_API_MS, senal }: { timeoutMs?: number; senal?: AbortSignal } = {},
): Promise<RespuestaApi> {
  const ctl = new AbortController();
  let agotado = false;
  const plazo = setTimeout(() => {
    agotado = true;
    ctl.abort();
  }, timeoutMs);
  if (senal) alAbortar(senal, () => ctl.abort());
  try {
    const res = await fetchFn(url, { ...init, signal: ctl.signal });
    let json: any = null;
    try {
      json = await res.json();
    } catch (e) {
      if (agotado) throw e;
      json = null;
    }
    return { status: res.status, json };
  } catch {
    return { status: 0, json: null, fallo: agotado ? "timeout" : "red" };
  } finally {
    clearTimeout(plazo);
  }
}

// Un solo guardado a la vez: mientras hay uno en curso, intentar() devuelve null y no llama a fn.
export function crearCerrojoGuardado(): { intentar: <T>(fn: () => Promise<T>) => Promise<T> | null; ocupado: () => boolean } {
  let ocupado = false;
  return {
    ocupado: () => ocupado,
    intentar<T>(fn: () => Promise<T>): Promise<T> | null {
      if (ocupado) return null;
      ocupado = true;
      return (async () => {
        try {
          return await fn();
        } finally {
          ocupado = false;
        }
      })();
    },
  };
}

// Ctrl+S / Cmd+S (también con Bloq Mayús); no con Alt (AltGr), Mayús ni durante una composición IME.
export function esAtajoGuardar(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean; isComposing?: boolean }): boolean {
  return !!(e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !e.isComposing && String(e.key).toLowerCase() === "s";
}

export function debeAvisarSalida({ editando, actual, base }: { editando: boolean; actual: string; base: string }): boolean {
  return editando && actual !== base;
}

export const TEXTO_SIN_GUARDAR = "Cambios sin guardar";
export function textoSinGuardar(c: { editando: boolean; actual: string; base: string }): string {
  return debeAvisarSalida(c) ? TEXTO_SIN_GUARDAR : "";
}

// Enlaces de «Mencionada en» a partir de la respuesta de la API; descarta lo que no tenga la forma esperada.
export function enlacesMencionada(proyecto: string, lista: unknown): { titulo: string; href: string }[] {
  if (!Array.isArray(lista)) return [];
  return lista.flatMap((p) =>
    p && typeof p.titulo === "string" && typeof p.slug === "string" && /^[a-z0-9-]{1,30}$/.test(p.disciplina) ? [{ titulo: p.titulo, href: urlPagina(proyecto, p.disciplina, p.slug) }] : [],
  );
}

// Enlace que navega dentro de la misma disciplina (mismo origen y ruta /<proyecto>/<disciplina>/), sin anclas.
export function esEnlaceDeLaDisciplina(href: string, actual: string, proyecto: string, disciplina: string): boolean {
  try {
    const destino = new URL(href, actual);
    const origen = new URL(actual);
    if (destino.origin !== origen.origin || destino.hash) return false;
    return destino.pathname === `/${proyecto}/${disciplina}/`;
  } catch {
    return false;
  }
}

export const MEDIA_LADO_A_LADO = "(min-width: 64rem)";
export const DEBOUNCE_PREVIA_MS = 150;

export function crearDebounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): ((...args: A) => void) & { cancelar: () => void } {
  let t: ReturnType<typeof setTimeout> | null = null;
  const d = ((...args: A) => {
    if (t !== null) clearTimeout(t);
    t = setTimeout(() => {
      t = null;
      fn(...args);
    }, ms);
  }) as ((...args: A) => void) & { cancelar: () => void };
  d.cancelar = () => {
    if (t !== null) clearTimeout(t);
    t = null;
  };
  return d;
}
