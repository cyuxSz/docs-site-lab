// Importar páginas desde .md o .zip: lógica pura del plan. De las entradas ya leídas sale qué páginas se crean, qué
// imágenes se suben y qué se omite (avisos). Sin DOM ni red: la usan importar-zip.ts, importar-cola.ts y
// src/scripts/hardware-importar.ts, y la cubre tests/c1-importar-plan.test.mjs.
import { bloquesDeCodigo, ocultarCodigoEnLinea } from "../../lib/texto-md.mjs";
import { sanearNombre, TIPOS } from "../../lib/archivos-nombre.mjs";
import { cierraParrafo } from "../../tools/bloques-md.mjs";
import { enlaceArchivo, slugDeTitulo, slugUnico, urlPagina } from "./hardware-editor.ts";

const KB = 1024;
const MB = 1024 * KB;
export const LIMITES = Object.freeze({ zip: 50 * MB, entradas: 500, md: 200 * KB, imagen: 10 * MB, total: 100 * MB, paginas: 50 });
export type Limites = { -readonly [K in keyof typeof LIMITES]: number };
export const EXT_IMAGEN = ["png", "jpg", "jpeg", "webp", "svg"];

export const MENSAJE_SELECCION = "Elige uno o varios .md, o un solo .zip.";
export const MENSAJE_EDICION_ABIERTA = "Guarda o cancela la edición antes de importar";

// "50 MB", "200 KB": para los mensajes de límite.
export const tamano = (bytes: number): string => (bytes >= MB ? `${Math.round(bytes / MB)} MB` : `${Math.round(bytes / KB)} KB`);

// Motivos por los que una entrada se omite. Los comparten la lectura del zip y el análisis.
export const MOTIVO = {
  ruta: "ruta no permitida",
  tipo: "tipo de archivo no admitido",
  repetido: "nombre repetido",
  utf8: "no está en UTF-8",
  grande: (limite: number) => `pasa de ${tamano(limite)}`,
  paginas: (limite: number) => `solo se importan ${limite} páginas a la vez`,
  suelto: "tipo de archivo no admitido fuera de una página: ninguna lo enlaza",
};

export interface Aviso {
  ruta: string;
  motivo: string;
}
export interface Entrada {
  ruta: string;
  bytes: Uint8Array;
}
export interface PaginaPlan {
  ruta: string;
  titulo: string;
  slug: string;
  md: string;
  imagenes: string[];
}
// Una imagen o un adjunto (PDF, CSV, STEP…): los dos se suben igual.
export interface ImagenPlan {
  ruta: string;
  nombre: string;
  bytes: Uint8Array;
}
export interface Plan {
  paginas: PaginaPlan[];
  imagenes: ImagenPlan[];
  avisos: Aviso[];
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const extensionDe = (nombre: string): string => {
  const i = nombre.lastIndexOf(".");
  return i > 0 ? nombre.slice(i + 1).toLowerCase() : "";
};
const nombreDe = (ruta: string): string => ruta.slice(ruta.lastIndexOf("/") + 1);
const carpetaDe = (ruta: string): string => ruta.slice(0, Math.max(0, ruta.lastIndexOf("/")));
// Notion añade al nombre de cada página un identificador de 32 cifras: no forma parte del título.
const ID_NOTION = /[ _-][0-9a-f]{32}$/i;
const sinExtensionMd = (ruta: string): string => {
  const nombre = nombreDe(ruta).replace(/\.md$/i, "");
  return nombre.replace(ID_NOTION, "") || nombre;
};

// Máximo de bytes de un adjunto (PDF, CSV, STEP…) o null si el portal no guarda ese tipo. Las imágenes van aparte.
export function topeAdjunto(ruta: string): number | null {
  const ext = extensionDe(nombreDe(ruta));
  return EXT_IMAGEN.includes(ext) || !Object.hasOwn(TIPOS, ext) ? null : (TIPOS as Record<string, { max: number }>)[ext].max;
}
export const esImagen = (nombre: string): boolean => EXT_IMAGEN.includes(extensionDe(nombre));

// Notion exporta una base como «Base <id>.csv» y sus páginas en la carpeta «Base/» o «Base <id>/», al lado.
const claveBase = (ruta: string): string => ruta.replace(/_all$/i, "").replace(ID_NOTION, "").toLowerCase();
export function esCsvDeBase(ruta: string, carpetas: Iterable<string>): boolean {
  if (!/\.csv$/i.test(ruta)) return false;
  const clave = claveBase(ruta.slice(0, -4));
  for (const c of carpetas) if (c && claveBase(c) === clave) return true;
  return false;
}
export { carpetaDe };

// ---------- selección y rutas ----------

export type Seleccion = { tipo: "sueltos" } | { tipo: "zip" } | { tipo: "error"; mensaje: string };

// Uno o varios .md, o un solo .zip. Cualquier otra combinación es un error.
export function clasificarSeleccion(nombres: string[]): Seleccion {
  const ext = nombres.map(extensionDe);
  if (ext.length === 1 && ext[0] === "zip") return { tipo: "zip" };
  if (ext.length >= 1 && ext.every((e) => e === "md")) return { tipo: "sueltos" };
  return { tipo: "error", mensaje: MENSAJE_SELECCION };
}

/** Datos que añade la descarga en .zip del portal. Al importar se salta sin aviso: no es contenido. */
export const MANIFIESTO = "manifiesto.json";
export type TipoRuta = "md" | "imagen" | "otro" | "ignorar" | "insegura";

// Ruta de una entrada: normalizada (\ → /, sin segmentos vacíos ni «.») y clasificada. «insegura» va antes que
// «ignorar»: un «..» o una ruta absoluta se avisan aunque estén en una carpeta oculta.
export function clasificarRuta(cruda: string): { tipo: TipoRuta; ruta: string } {
  const barras = String(cruda ?? "").replace(/\\/g, "/");
  const segmentos = barras.split("/");
  if (CONTROL.test(barras) || barras.startsWith("/") || /^[A-Za-z]:/.test(barras) || segmentos.includes("..")) return { tipo: "insegura", ruta: barras };
  const limpios = segmentos.filter((s) => s !== "" && s !== ".");
  const ruta = limpios.join("/");
  const esCarpeta = barras.endsWith("/");
  if (!limpios.length || esCarpeta || ruta === MANIFIESTO || limpios[0] === "__MACOSX" || limpios.some((s) => s.startsWith("."))) return { tipo: "ignorar", ruta };
  const ext = extensionDe(limpios[limpios.length - 1]);
  return { tipo: ext === "md" ? "md" : EXT_IMAGEN.includes(ext) ? "imagen" : "otro", ruta };
}

// ---------- texto del .md ----------

// UTF-8 estricto (no se adivina otra codificación). El decodificador ya quita el BOM; aquí solo se unifican los saltos.
export function decodificarMd(bytes: Uint8Array): { ok: true; texto: string } | { ok: false } {
  try {
    return { ok: true, texto: new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/\r\n/g, "\n") };
  } catch {
    return { ok: false };
  }
}

const MAX_TITULO = 120;
// Sin caracteres de control, sin espacios en los extremos y como mucho 120 (sin partir un par suplente).
function limpiarTitulo(texto: string): string {
  return texto
    .replace(/\t/g, " ")
    .replace(new RegExp(CONTROL.source, "g"), "")
    .trim()
    .slice(0, MAX_TITULO)
    .replace(/[\ud800-\udbff]$/, "")
    .trim();
}

const ESCAPES_YAML: Record<string, string> = {
  "0": "\0", a: "\x07", b: "\b", t: "\t", "\t": "\t", n: "\n", v: "\v", f: "\f", r: "\r", e: "\x1b",
  " ": " ", '"': '"', "/": "/", "\\": "\\", N: "\x85", _: "\xa0", L: "\u2028", P: "\u2029",
};

// Texto entre comillas dobles: YAML admite los escapes de JSON y otros, como \xF3. Uno desconocido se deja como está.
function sinEscapesYaml(texto: string): string {
  return texto.replace(/\\(?:x([\da-fA-F]{2})|u([\da-fA-F]{4})|U([\da-fA-F]{8})|([^]))/g, (todo, x, u, U, letra) => {
    if (letra !== undefined) return ESCAPES_YAML[letra] ?? todo;
    const codigo = parseInt(x ?? u ?? U, 16);
    return codigo <= 0x10ffff ? String.fromCodePoint(codigo) : todo;
  });
}

// Valor YAML de una línea: entre comillas dobles o simples, o sin ellas. Los textos de varias líneas (| y >) no se leen.
function valorYaml(crudo: string): string {
  // Tras un valor entre comillas puede venir un comentario: solo cuenta lo que va entre ellas.
  const v = crudo.trim().replace(/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')\s+#.*$/, "$1");
  if (v.startsWith('"')) {
    return sinEscapesYaml(v.replace(/^"|"$/g, ""));
  }
  if (v.startsWith("'")) return v.replace(/^'|'$/g, "").replace(/''/g, "'");
  // «title: # nota» no tiene valor: solo un comentario.
  return /^[|>#]/.test(v) ? "" : v.replace(/\s+#.*$/, "");
}

// Enlace a la página de origen, solo si es http(s). Los paréntesis se codifican para no cerrar el enlace antes de tiempo.
function enlaceOrigen(origen: string): string {
  if (!/^https?:\/\//i.test(origen)) return "";
  try {
    return `[Página original](${new URL(origen).href.replace(/\(/g, "%28").replace(/\)/g, "%29")})`;
  } catch {
    return "";
  }
}

// ¿Es una cabecera YAML sencilla? Claves «clave: valor», con sus líneas sangradas debajo, y listas solo bajo una clave sin
// valor. Bajo un texto largo («|» o «>») todo va sangrado con espacios, también las listas. «origen: taller» seguido de
// «- Desconectar» no es YAML: es texto entre dos rayas.
function esCabeceraYaml(lineas: string[]): boolean {
  let clave = ""; // última línea «clave: valor»
  for (const l of lineas) {
    if (!l.trim() || l.startsWith("#")) continue;
    // «Nota: [enlace](a.md)» es Markdown: en YAML no puede haber texto tras cerrar la lista.
    if (/^[\w-]+:\s+\[[^\]]*\]\s*[^\s#,\]]/.test(l)) return false;
    if (/^[\w-]+:(\s|$)/.test(l)) clave = l;
    else if (!clave) return false;
    else if (/^[\w-]+:\s*[|>][-+\d]*\s*(#.*)?$/.test(clave)) {
      if (!l.startsWith(" ")) return false;
    } else if (/^\s*-(\s|$)/.test(l) ? !/^[\w-]+:\s*(#.*)?$/.test(clave) : !/^\s/.test(l)) return false;
  }
  return clave !== "";
}

// Quita el frontmatter YAML del principio: devuelve su `title` y el texto con `origen` como enlace al final. Un «---» que
// no encierra una cabecera YAML es una raya normal y no se toca.
export function separarFrontmatter(md: string): { titulo: string; md: string } {
  const lineas = md.split("\n");
  const fin = lineas.findIndex((l, i) => i > 0 && /^---[ \t]*$/.test(l));
  const cabecera = lineas.slice(1, fin);
  if (!/^---[ \t]*$/.test(lineas[0]) || fin < 0 || !esCabeceraYaml(cabecera)) return { titulo: "", md };
  const campo = (clave: string) => valorYaml(cabecera.find((l) => l.startsWith(`${clave}:`))?.slice(clave.length + 1) ?? "");
  const titulo = limpiarTitulo(campo("title"));
  const enlace = enlaceOrigen(campo("origen"));
  // Sin un título o un origen válidos puede ser contenido, como «Nota: desconectar la batería»: no se quita nada.
  if (!titulo && !enlace) return { titulo: "", md };
  const cuerpo = lineas.slice(fin + 1).join("\n").replace(/^\n+/, "");
  const conEnlace = () => `${[cuerpo.trimEnd(), enlace].filter(Boolean).join("\n\n")}\n`;
  return { titulo, md: enlace ? conEnlace() : cuerpo };
}

// ---------- propiedades de Notion ----------

type Campo = [nombre: string, valor: string];

// Los demás campos del encabezado que quitó separarFrontmatter, para que no se pierdan. La descripción, solo si no
// repite el texto. Los que añade tools/importar-notion.mjs (siempre junto a `origen`) no son de la página.
function camposYaml(original: string, cuerpo: string): Campo[] {
  const lineas = original.split("\n");
  const campos: Campo[] = [];
  let hijos: string[] = [];
  let bloque = false;
  const cerrar = () => {
    if (hijos.length && campos.length) campos[campos.length - 1][1] ||= hijos.join(bloque ? " " : ", ");
    hijos = [];
  };
  for (const l of lineas.slice(1, lineas.findIndex((x, i) => i > 0 && /^---[ \t]*$/.test(x)))) {
    if (!l.trim() || l.startsWith("#")) continue;
    const m = /^([\w-]+):(.*)$/.exec(l);
    if (m) {
      cerrar();
      bloque = /^\s*[|>]/.test(m[2]);
      const lista = /^\s*\[(.*)\]\s*(?:#.*)?$/.exec(m[2]);
      campos.push([m[1], lista ? lista[1].trim() : valorYaml(m[2])]);
    } else hijos.push(valorYaml(l.trim().replace(/^-\s+/, "")) || l.trim());
  }
  cerrar();
  const plano = (t: string) => t.replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
  const generada = campos.some(([k]) => k === "origen");
  return campos.filter(([k, v]) => k !== "title" && k !== "origen" && !(generada && ["description", "estado", "type"].includes(k)) && !(k === "description" && plano(cuerpo).includes(plano(v).slice(0, 60))));
}

// Nombres de las columnas de un CSV: la primera fila, con comillas dobles.
function columnasCsv(bytes: Uint8Array): string[] {
  const leido = decodificarMd(bytes);
  if (!leido.ok) return [];
  const columnas: string[] = [];
  const celda = /(?:"((?:[^"]|"")*)"|([^",\n]*))(,|\n|$)/y;
  for (let m; (m = celda.exec(leido.texto)); ) {
    columnas.push((m[1]?.replace(/""/g, '"') ?? m[2]).trim());
    if (m[3] !== ",") break;
  }
  return columnas.filter(Boolean).sort((a, b) => b.length - a.length);
}

// Notion escribe las propiedades de una página de una base como «Nombre: valor» justo bajo el título. Con las columnas del
// CSV se sabe cuáles son; sin él, solo cuentan dos o más líneas seguidas en un archivo con identificador de Notion.
function propiedadesNotion(md: string, columnas: string[], conId: boolean): { md: string; campos: Campo[] } | null {
  const lineas = md.split("\n");
  let i = lineas.findIndex((l) => l.trim());
  if (i < 0 || !/^#[ \t]/.test(lineas[i])) return null;
  do i++;
  while (i < lineas.length && !lineas[i].trim());
  let fin = i;
  while (fin < lineas.length && lineas[fin].trim()) fin++;
  const bloque = lineas.slice(i, fin);
  const deColumna = (l: string): Campo | null => {
    const c = columnas.find((x) => l === `${x}:` || l.startsWith(`${x}: `));
    return c === undefined ? null : [c, l.slice(c.length + 1).trim()];
  };
  const campos: Campo[] = [];
  if (columnas.length) {
    for (const l of bloque) {
      const campo = deColumna(l);
      if (campo) campos.push(campo);
      else if (!campos.length) return null;
      else campos[campos.length - 1][1] += ` ${l.trim()}`; // valor de varias líneas
    }
  } else {
    if (!conId || bloque.length < 2) return null;
    for (const l of bloque) {
      const m = /^([^\s#>|*+`[<-][^:]{0,59}):(?: (.*))?$/.exec(l);
      if (!m) return null;
      campos.push([m[1].trim(), (m[2] ?? "").trim()]);
    }
  }
  return campos.length ? { md: [...lineas.slice(0, i), ...lineas.slice(fin)].join("\n"), campos } : null;
}

// Pone los campos como tabla debajo del título de la página, o al principio si no lo lleva.
function conTabla(md: string, campos: Campo[]): string {
  if (!campos.length) return md;
  const celda = (t: string) => t.replace(/\\?\|/g, "\\|").replace(/\s+/g, " ").trim();
  const tabla = ["| Propiedad | Valor |", "| --- | --- |", ...campos.map(([k, v]) => `| ${celda(k)} | ${celda(v)} |`)].join("\n");
  const m = /^\s*#[ \t][^\n]*(?:\n|$)/.exec(md);
  const cabeza = m ? `${m[0].trimEnd()}\n\n` : "";
  const resto = md.slice(m?.[0].length ?? 0).replace(/^\n+/, "");
  return `${cabeza}${tabla}\n${resto ? `\n${resto}` : ""}`;
}

// Notion exporta sus notas destacadas como <aside>…</aside>, que el portal enseñaría como texto: pasan a ser una cita.
// Fuera del código, y solo si la etiqueta está sola en su línea y se cierra.
export function notasACitas(md: string): string {
  const lineas = md.split("\n");
  const salida: string[] = [];
  const bloques = bloquesDeCodigo(lineas);
  for (let i = 0; i < lineas.length; i++) {
    const sangria = bloques[i] ? undefined : lineas[i].match(/^(\s*)<aside>\s*$/)?.[1];
    if (sangria === undefined) {
      salida.push(lineas[i]);
      continue;
    }
    let nivel = 1, fin = i;
    let anidada = false;
    while (nivel && ++fin < lineas.length) {
      if (bloques[fin]) continue;
      const etiqueta = lineas[fin].trim();
      if (etiqueta === "<aside>") {
        nivel++;
        anidada = true;
      } else if (etiqueta === "</aside>") nivel--;
    }
    if (nivel || anidada) {
      salida.push(lineas.slice(i, fin + 1).join("\n"));
      i = fin;
      continue;
    }
    let desde = i + 1, hasta = fin;
    while (desde < hasta && !lineas[desde].trim()) desde++;
    while (hasta > desde && !lineas[hasta - 1].trim()) hasta--;
    const dentro = lineas.slice(desde, hasta).map((l) => l.replace(/\r$/, "").replace(new RegExp(`^[ \\t]{0,${sangria.length}}`), ""));
    if (salida.length && salida.at(-1)!.trim()) salida.push("");
    salida.push(...dentro.map((l) => `${sangria}>${l.trim() && ` ${l}`}`));
    if (lineas[fin + 1]?.trim()) salida.push("");
    i = fin;
  }
  return salida.join("\n");
}

// Fórmulas $…$ y $$…$$ fuera del código. «cuesta $5 y $10» no lo es: hace falta algo propio de una fórmula.
function contarFormulas(md: string): number {
  let n = 0;
  for (const t of tramos(md)) {
    if (t.codigo) continue;
    const texto = t.texto.replace(/(`{1,8})[^`]*\1/g, "").replace(/\$\$([^$]+)\$\$/g, () => (n++, " "));
    for (const m of texto.matchAll(/(?<![\\\w$])\$(?=\S)([^$\n]*[^\s\\$])\$(?![\w$])/g)) if (/[\\^_{}=+*/<>]/.test(m[1]) || /^[A-Za-z]$/.test(m[1])) n++;
  }
  return n;
}

interface Tramo {
  texto: string;
  codigo: boolean;
}

// Unidos con "\n" dan el Markdown original. Los cercos contiguos pueden nombrar adjuntos distintos.
function tramos(md: string): Tramo[] {
  const lineas = md.split("\n");
  const bloques = bloquesDeCodigo(lineas);
  const salida: Tramo[] = [];
  let inicio = 0;
  for (let i = 1; i <= lineas.length; i++) {
    if (i === lineas.length || bloques[i] === "inicio" || bloques[i - 1] === "fin" || Boolean(bloques[i]) !== Boolean(bloques[inicio])) {
      salida.push({ texto: lineas.slice(inicio, i).join("\n"), codigo: Boolean(bloques[inicio]) });
      inicio = i;
    }
  }
  return salida;
}

// Título de la página: el primer encabezado «# » fuera de bloques de código; si no hay o queda vacío, el nombre del archivo.
export function tituloDeMd(md: string, archivo: string): string {
  const delArchivo = () => limpiarTitulo(sinExtensionMd(String(archivo ?? "").replace(/\\/g, "/"))) || "Página";
  for (const tramo of tramos(md)) {
    if (tramo.codigo) continue;
    for (const linea of tramo.texto.split("\n")) {
      const m = /^ {0,3}#[ \t]+(.*)$/.exec(linea);
      // Se quita la secuencia de cierre opcional («# Título #»).
      if (m) return limpiarTitulo(` ${m[1]}`.replace(/[ \t]+#+[ \t]*$/, "")) || delArchivo();
    }
  }
  return delArchivo();
}

// ---------- imágenes y enlaces ----------

// Un tramo de código en línea (acentos graves) o el principio de un enlace o imagen: «[texto](» o «![alt](».
const INICIO = /(`+)|(!?)\[([^\]\n]{0,1000})\]\(/g;
// Destino entre <…>, con título opcional, hasta el paréntesis de cierre.
const DESTINO_ANGULOS = /[ \t]*<([^<>\n]{0,2048})>(?:[ \t]+(?:"[^"\n]{0,2048}"|'[^'\n]{0,2048}'))?[ \t]*\)/y;
const TOPE_DESTINO = 2048;

interface Enlace {
  imagen: boolean;
  definicion?: boolean; // «[foto]: destino»: la usan enlaces e imágenes por referencia
  texto: string;
  destino: string;
  crudo: string; // tal como está escrito, con su título si lo lleva
}
type Cambio = (enlace: Enlace) => string | null;

// Busca `c` desde `desde` recordando el último resultado: como las consultas van hacia delante, el coste total es lineal.
function buscador(texto: string, c: string): (desde: number) => number {
  let visto = -2;
  return (desde) => (visto === -1 || visto >= desde ? visto : (visto = texto.indexOf(c, desde)));
}

// Recorre los enlaces e imágenes de un tramo de texto (nunca dentro de código en línea) y sustituye los que `cambio`
// devuelva distintos de null. El resto del texto queda idéntico.
function sustituir(texto: string, cambio: Cambio): string {
  const inicio = new RegExp(INICIO.source, "g");
  const cierre = buscador(texto, ")");
  const salto = buscador(texto, "\n");
  const parrafo = buscador(texto, "\n\n");

  // Destino sin <…>: hasta el «)» que cierra, con paréntesis emparejados dentro («foto (1).png») y sin el título final.
  const leerDestino = (desde: number): { destino: string; fin: number } | null => {
    DESTINO_ANGULOS.lastIndex = desde;
    const angulos = DESTINO_ANGULOS.exec(texto);
    if (angulos) return { destino: angulos[1].trim(), fin: DESTINO_ANGULOS.lastIndex };
    let nivel = 0;
    let i = desde;
    for (; i < texto.length && i - desde <= TOPE_DESTINO; i++) {
      const c = texto[i];
      if (c === "\n") return null;
      if (c === "(") nivel++;
      else if (c === ")" && nivel-- === 0) break;
    }
    if (i - desde > TOPE_DESTINO) {
      // Destino muy largo (una imagen data: incrustada): vale el primer «)» de la línea, sin más análisis.
      i = cierre(desde);
      const finLinea = salto(desde);
      if (i < 0 || (finLinea >= 0 && finLinea < i)) return null;
      return { destino: texto.slice(desde, i), fin: i + 1 };
    }
    if (i >= texto.length) return null;
    let destino = texto.slice(desde, i).trim();
    const comilla = destino[destino.length - 1];
    if (comilla === '"' || comilla === "'") {
      const abre = destino.lastIndexOf(comilla, destino.length - 2);
      if (abre > 0 && /[ \t]/.test(destino[abre - 1])) destino = destino.slice(0, abre).trimEnd();
    }
    return { destino, fin: i + 1 };
  };

  // Fin del código en línea que abre una racha de `n` acentos: la siguiente racha igual dentro del mismo párrafo.
  const finDeCodigo = (desde: number, n: number): number => {
    const limite = parrafo(desde) < 0 ? texto.length : parrafo(desde);
    const rachas = /`+/g;
    rachas.lastIndex = desde;
    for (let m; (m = rachas.exec(texto)) && m.index < limite; ) if (m[0].length === n) return rachas.lastIndex;
    return -1;
  };

  let salida = "";
  let copiado = 0;
  for (let m; (m = inicio.exec(texto)); ) {
    if (m[1]) {
      const fin = finDeCodigo(inicio.lastIndex, m[1].length);
      if (fin >= 0) inicio.lastIndex = fin;
      continue;
    }
    const leido = leerDestino(inicio.lastIndex);
    if (!leido) continue;
    inicio.lastIndex = leido.fin;
    const nuevo = cambio({ imagen: m[2] === "!", texto: m[3], destino: leido.destino, crudo: texto.slice(m.index, leido.fin) });
    if (nuevo === null) continue;
    salida += texto.slice(copiado, m.index) + nuevo;
    copiado = leido.fin;
  }
  return salida + texto.slice(copiado);
}

// Definición de un enlace por referencia, en su propia línea. Las notas al pie («[^1]: …») no lo son.
const DEFINICION = /^( {0,3}\[(?!\^)([^\]\n]{1,1000})\]:[ \t]*)(?:<([^<>\n]{1,2048})>|([^\s<]\S{0,2047}))/gm;
// Una definición no puede cortar un párrafo: solo lo es tras una línea vacía, otra definición, un encabezado o una raya. Ahí un acento grave no abre código.
function sinAcentosEnDefiniciones(lineas: string[]): string[] {
  let puede = true;
  return lineas.map((linea) => {
    const es = puede && linea.search(DEFINICION) === 0;
    puede = es || !linea.trim() || (/^ {0,3}\S/.test(linea) && cierraParrafo(linea.trim(), !puede));
    return es ? linea.replace(/`/g, " ") : linea;
  });
}
function sustituirDefiniciones(texto: string, cambio: Cambio): string {
  let visible: string | undefined; // el mismo texto con el código en línea en blanco: puede abarcar varias líneas
  return texto.replace(DEFINICION, (crudo, _inicio, nombre, angulos, suelto, desde) => {
    visible ??= ocultarCodigoEnLinea(sinAcentosEnDefiniciones(texto.split("\n"))).join("\n");
    if (visible[desde + crudo.indexOf("[")] !== "[") return crudo;
    return cambio({ imagen: false, definicion: true, texto: nombre, destino: angulos ?? suelto, crudo }) ?? crudo;
  });
}

// Aplica `cambio` a los enlaces e imágenes del md, también por referencia, saltando los bloques de código.
export function recorrer(md: string, cambio: Cambio): string {
  return tramos(md)
    .map((t) => (t.codigo ? t.texto : sustituirDefiniciones(sustituir(t.texto, cambio), cambio)))
    .join("\n");
}

// ---------- adjuntos de los bloques ```pdf, ```kicad, ```modelo y ```diagrama ----------

// Estos bloques nombran su archivo por identificador, no con un enlace. La descarga de una disciplina (exportar-zip.ts) guarda
// cada adjunto en una carpeta con ese identificador: así se sabe cuál es de cada bloque al volver a importar.
const BLOQUE_ADJUNTO = /^ {0,3}(?:`{3,}|~{3,})[ \t]*(?:pdf|kicad|modelo|diagrama)[ \t]*(?:\r?\n|$)/;
const CAMPO_ADJUNTO = /^([ \t]*(?:archivo|respaldo|fuente|svg)[ \t]*:[ \t]*)([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?=[ \t]*$)/gim;

// Cambia los identificadores de adjunto de esos bloques por lo que devuelva `cambio` (null: se queda). Lo demás no se toca.
export function recorrerBloques(md: string, cambio: (id: string) => string | null): string {
  return tramos(md)
    .map((t) => (t.codigo && BLOQUE_ADJUNTO.test(t.texto) ? t.texto.replace(CAMPO_ADJUNTO, (todo, campo, id) => `${campo}${cambio(id.toLowerCase()) ?? id}`) : t.texto))
    .join("\n");
}
export function adjuntosDeBloques(md: string): string[] {
  const ids = new Set<string>();
  recorrerBloques(md, (id) => (ids.add(id), null));
  return [...ids];
}
// Identificador de la carpeta donde está el archivo («adjuntos/<id>/plano.pdf»); null si no está en una así.
export const idDeCarpeta = (ruta: string): string | null =>
  /(?:^|\/)([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/[^/]+$/i.exec(ruta)?.[1].toLowerCase() ?? null;

const esExterna = (destino: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(destino) || destino.startsWith("//");

// Ruta dentro del lote a la que apunta un destino relativo a `carpeta`; null si sale de la raíz.
function resolver(carpeta: string, destino: string): string | null {
  let relativo = destino;
  try {
    relativo = decodeURIComponent(destino);
  } catch {
    // Un % suelto no es una secuencia válida: se toma el destino tal cual.
  }
  const pila = carpeta ? carpeta.split("/") : [];
  for (const segmento of relativo.replace(/\\/g, "/").split("/")) {
    if (segmento === "" || segmento === ".") continue;
    if (segmento !== "..") pila.push(segmento);
    else if (!pila.length) return null;
    else pila.pop();
  }
  return pila.join("/");
}

// Búsqueda de rutas del lote: coincidencia exacta y, si no, sin distinguir mayúsculas (gana la primera).
function indiceDeRutas(rutas: Iterable<string>): (ruta: string | null) => string | null {
  const exactas = new Set<string>();
  const minusculas = new Map<string, string>();
  for (const r of rutas) {
    exactas.add(r);
    if (!minusculas.has(r.toLowerCase())) minusculas.set(r.toLowerCase(), r);
  }
  return (ruta) => (ruta === null ? null : exactas.has(ruta) ? ruta : (minusculas.get(ruta.toLowerCase()) ?? null));
}

const MAX_DESTINO_AVISO = 80;
const abreviar = (destino: string): string => (destino.length > MAX_DESTINO_AVISO ? `${destino.slice(0, MAX_DESTINO_AVISO)}…` : destino);

// Archivo local al que apunta un enlace normal («plano.pdf»), sin ancla; null si es una página, una web o no lleva extensión.
const DOMINIOS = new Set(["com", "org", "net", "io", "dev", "mx", "edu", "gob", "html", "htm"]);
function archivoEnlazado(destino: string): string | null {
  if (!destino || esExterna(destino) || destino.startsWith("/") || destino.startsWith("#")) return null;
  const limpio = destino.replace(/[?#].*$/, "");
  const ext = extensionDe(nombreDe(limpio));
  return /^(?=.*[a-z])[a-z0-9_]{1,10}$/.test(ext) && ext !== "md" && !DOMINIOS.has(ext) ? limpio : null;
}

// Archivos que enlaza un .md, como rutas del lote en minúsculas: leerZip solo descomprime los adjuntos que alguien usa.
export function archivosEnlazados(ruta: string, bytes: Uint8Array): string[] {
  const md = decodificarMd(bytes);
  const salida: string[] = [];
  if (md.ok) {
    recorrer(md.texto, ({ imagen, destino }) => {
      const archivo = imagen ? null : archivoEnlazado(destino);
      const resuelta = archivo === null ? null : resolver(carpetaDe(ruta), archivo);
      if (resuelta) salida.push(resuelta.toLowerCase());
      return null;
    });
  }
  return salida;
}

// Identificadores que piden los bloques de un .md: leerZip descomprime también esos adjuntos.
export function idsDeBloques(bytes: Uint8Array): string[] {
  const md = decodificarMd(bytes);
  return md.ok ? adjuntosDeBloques(md.texto) : [];
}

// ---------- análisis ----------

// De las entradas (del zip o de .md sueltos) al plan. Vuelve a aplicar las reglas de ruta aunque el zip ya las pasó.
// Todos los títulos y slugs quedan decididos aquí, antes de la primera escritura.
export function analizar({ entradas, existentes, avisos: previos = [] }: { entradas: Entrada[]; existentes: string[]; avisos?: Aviso[] }): Plan {
  const avisos = [...previos];
  const vistas = new Set<string>();
  const imagenes = new Map<string, Uint8Array>();
  const adjuntos = new Map<string, Uint8Array>();
  let textos: { ruta: string; md: string }[] = [];

  for (const entrada of entradas) {
    const { tipo, ruta } = clasificarRuta(entrada.ruta);
    if (tipo === "ignorar") continue;
    const tope = tipo === "otro" ? topeAdjunto(ruta) : null;
    if (tipo === "insegura" || (tipo === "otro" && tope === null)) {
      avisos.push({ ruta, motivo: tipo === "insegura" ? MOTIVO.ruta : MOTIVO.tipo });
      continue;
    }
    if (vistas.has(ruta.toLowerCase())) {
      avisos.push({ ruta, motivo: MOTIVO.repetido });
      continue;
    }
    vistas.add(ruta.toLowerCase());
    const limite = tope ?? (tipo === "md" ? LIMITES.md : LIMITES.imagen);
    if (entrada.bytes.length > limite) {
      avisos.push({ ruta, motivo: MOTIVO.grande(limite) });
      continue;
    }
    if (tipo === "imagen") {
      imagenes.set(ruta, entrada.bytes);
      continue;
    }
    if (tipo === "otro") {
      adjuntos.set(ruta, entrada.bytes);
      continue;
    }
    const md = decodificarMd(entrada.bytes);
    if (md.ok) textos.push({ ruta, md: md.texto });
    else avisos.push({ ruta, motivo: MOTIVO.utf8 });
  }

  // Orden por unidades de código (sin locale): el mismo en cualquier navegador.
  textos.sort((a, b) => (a.ruta < b.ruta ? -1 : a.ruta > b.ruta ? 1 : 0));
  for (const sobra of textos.slice(LIMITES.paginas)) avisos.push({ ruta: sobra.ruta, motivo: MOTIVO.paginas(LIMITES.paginas) });
  textos = textos.slice(0, LIMITES.paginas);

  const buscarImagen = indiceDeRutas(imagenes.keys());
  const buscarArchivo = indiceDeRutas([...adjuntos.keys(), ...imagenes.keys()]);
  const porId = new Map([...adjuntos.keys(), ...imagenes.keys()].flatMap((r) => (idDeCarpeta(r) ? [[idDeCarpeta(r)!, r] as const] : [])));
  const yaAvisadas = new Set(avisos.map((a) => a.ruta.toLowerCase()));
  const columnas = new Map([...adjuntos].filter(([r]) => /\.csv$/i.test(r)).map(([r, b]) => [r, columnasCsv(b)]));
  const slugs = [...existentes];
  const usadas = new Set<string>();
  const paginas = textos.map(({ ruta, md: original }): PaginaPlan => {
    const { titulo: declarado, md: sinCabecera } = separarFrontmatter(original);
    const campos = sinCabecera === original ? [] : camposYaml(original, sinCabecera);
    const delCsv = [...columnas].filter(([r]) => esCsvDeBase(r, [carpetaDe(ruta)])).flatMap(([, c]) => c);
    const notion = propiedadesNotion(sinCabecera, delCsv.sort((a, b) => b.length - a.length), ID_NOTION.test(nombreDe(ruta).replace(/\.md$/i, "")));
    const md = notasACitas(conTabla(notion?.md ?? sinCabecera, [...campos, ...(notion?.campos ?? [])]));
    if (notion && !delCsv.length) avisos.push({ ruta, motivo: `las líneas bajo el título («${abreviar(notion.campos[0][0])}: …») se pusieron en una tabla de propiedades` });
    const formulas = contarFormulas(md);
    if (formulas) avisos.push({ ruta, motivo: `tiene ${formulas} ${formulas === 1 ? "fórmula" : "fórmulas"}: el portal no las dibuja y se verán como texto` });
    const titulo = declarado || tituloDeMd(md, ruta);
    const slug = slugUnico(slugDeTitulo(titulo) || slugDeTitulo(sinExtensionMd(ruta)) || "pagina", slugs);
    slugs.push(slug);
    const propias = new Set<string>();
    const avisadas = new Set<string>();
    const avisar = (destino: string, motivo: string) => {
      if (!avisadas.has(destino)) avisos.push({ ruta, motivo });
      avisadas.add(destino);
    };
    // Un bloque sin su archivo en el lote se queda como está: puede apuntar a uno que ya está en el portal.
    for (const id of adjuntosDeBloques(md)) {
      const hallado = porId.get(id);
      if (hallado === undefined) continue;
      propias.add(hallado);
      usadas.add(hallado);
    }
    recorrer(md, ({ imagen, definicion, destino }) => {
      const archivo = imagen ? null : archivoEnlazado(destino);
      if (archivo !== null) {
        const resuelta = resolver(carpetaDe(ruta), archivo);
        const hallado = buscarArchivo(resuelta) ?? (definicion ? buscarImagen(resuelta) : null);
        if (hallado !== null) {
          propias.add(hallado);
          usadas.add(hallado);
        } else if (!yaAvisadas.has((resuelta ?? "").toLowerCase())) avisar(destino, `el archivo «${abreviar(destino)}» no venía en lo que subiste`);
      }
      if (!imagen || !destino || destino.startsWith("#") || destino.startsWith("/api/archivos/")) return null;
      if (esExterna(destino)) {
        avisar(destino, `«${abreviar(destino)}»: las imágenes externas no se muestran`);
        return null;
      }
      const hallada = destino.startsWith("/") ? null : buscarImagen(resolver(carpetaDe(ruta), destino));
      if (hallada === null) avisar(destino, `la imagen «${abreviar(destino)}» no venía en el archivo`);
      else {
        propias.add(hallada);
        usadas.add(hallada);
      }
      return null;
    });
    return { ruta, titulo, slug, md, imagenes: [...propias] };
  });

  for (const ruta of adjuntos.keys()) if (!usadas.has(ruta)) avisos.push({ ruta, motivo: MOTIVO.suelto });
  return { paginas, imagenes: [...usadas].map((ruta) => ({ ruta, nombre: sanearNombre(ruta), bytes: (imagenes.get(ruta) ?? adjuntos.get(ruta))! })), avisos };
}

// ---------- reescritura ----------

export interface ContextoReescritura {
  ruta: string; // la del .md, para resolver los destinos relativos
  proyecto: string;
  disciplina: string;
  slugs: Map<string, string>; // ruta del .md → slug de su página
  subidas: Map<string, { id: string; nombre: string }>; // ruta de la imagen → adjunto ya subido
}

// En una definición solo cambia el destino, que es lo último; el nombre se queda.
function cambiarDestino(crudo: string, destino: string, nuevo: string): string {
  const i = crudo.lastIndexOf(destino);
  return crudo.slice(0, i) + nuevo + crudo.slice(i + destino.length);
}

// Cambia las imágenes ya subidas por su enlace de /api/archivos/ y los enlaces a otros .md del lote por la URL de su
// página. Lo demás (imágenes sin subir, externas, HTML, código) queda byte a byte como estaba.
export function reescribirMd(md: string, { ruta, proyecto, disciplina, slugs, subidas }: ContextoReescritura): string {
  const carpeta = carpetaDe(ruta);
  const buscarSubida = indiceDeRutas(subidas.keys());
  const buscarPagina = indiceDeRutas(slugs.keys());
  const nuevos = new Map([...subidas].flatMap(([r, s]) => (idDeCarpeta(r) ? [[idDeCarpeta(r)!, s.id] as const] : [])));
  return recorrer(recorrerBloques(md, (id) => nuevos.get(id) ?? null), ({ imagen, definicion, texto, destino, crudo }) => {
    if (!destino || esExterna(destino) || destino.startsWith("/") || destino.startsWith("#")) return null;
    if (imagen) {
      const hallada = buscarSubida(resolver(carpeta, destino));
      if (hallada === null) return null;
      const { id, nombre } = subidas.get(hallada)!;
      // El svg no se muestra en línea en el portal: queda como enlace normal, igual que al adjuntarlo a mano.
      const enlace = enlaceArchivo({ proyecto, id, nombre, imagen: !/\.svg$/i.test(nombre) });
      const alt = texto.replace(/[[\]\r\n]/g, "").trim();
      return alt ? enlace.replace(/\[[^\]]*\]/, () => `[${alt}]`) : enlace;
    }
    const archivo = archivoEnlazado(destino);
    const subido = archivo === null ? null : buscarSubida(resolver(carpeta, archivo));
    if (subido !== null) {
      const ancla = /#[\w=&%.,:/?@!$'*+;~-]+$/.exec(destino)?.[0] ?? ""; // p. ej. #page=2 en un PDF
      if (definicion) return cambiarDestino(crudo, destino, `/api/archivos/?proyecto=${encodeURIComponent(proyecto)}&id=${subidas.get(subido)!.id}${ancla}`);
      return enlaceArchivo({ proyecto, ...subidas.get(subido)!, imagen: false })
        .replace(/\[[^\]]*\]/, () => `[${texto || subidas.get(subido)!.nombre}]`)
        .replace(/\)$/, () => `${ancla})`);
    }
    const sinAncla = destino.replace(/#.*$/, "");
    if (!/\.md$/i.test(sinAncla)) return null;
    const hallada = buscarPagina(resolver(carpeta, sinAncla));
    if (hallada === null) return null;
    const url = urlPagina(proyecto, disciplina, slugs.get(hallada)!);
    return definicion ? cambiarDestino(crudo, destino, url) : `[${texto}](${url})`;
  });
}

// ---------- resumen de la revisión ----------

// Escrituras que hará la importación: crear y guardar cada página, y subir cada imagen.
export const escrituras = (plan: Pick<Plan, "paginas" | "imagenes">): number => plan.paginas.length * 2 + plan.imagenes.length;

// El servidor admite 10 escrituras por minuto: las 10 primeras no esperan y cada 10 más cuestan un minuto.
export const minutosEstimados = (n: number): number => Math.floor(Math.max(0, n - 1) / 10);
// Los archivos llevan su propia cuenta (MAX_SUBIDAS en lib/archivos-core.mjs) y corre a la vez que la de las páginas.
const minutosDelPlan = (paginas: number, archivos: number): number => Math.max(minutosEstimados(paginas * 2), Math.floor(Math.max(0, archivos - 1) / 60));

export function textoResumen(plan: Pick<Plan, "paginas" | "imagenes">): string {
  const paginas = plan.paginas.length;
  const archivos = plan.imagenes.filter((i) => i.nombre && !esImagen(i.nombre)).length;
  const imagenes = plan.imagenes.length - archivos;
  if (!paginas) return "No hay ninguna página para importar.";
  let texto = paginas === 1 ? "Se creará 1 página" : `Se crearán ${paginas} páginas`;
  const subidas = [imagenes && `${imagenes} ${imagenes === 1 ? "imagen" : "imágenes"}`, archivos && `${archivos} ${archivos === 1 ? "archivo" : "archivos"}`].filter(Boolean);
  if (subidas.length) texto += ` y se ${plan.imagenes.length === 1 ? "subirá" : "subirán"} ${subidas.join(" y ")}`;
  const minutos = minutosDelPlan(paginas, plan.imagenes.length);
  return minutos >= 2 ? `${texto}. Tardará unos ${minutos} min por el límite de escrituras.` : `${texto}.`;
}
