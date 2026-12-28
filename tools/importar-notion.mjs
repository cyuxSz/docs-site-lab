#!/usr/bin/env node
// Importador local de Notion a Markdown (openwiki/importado/) y/o paquete .zip para hardware.
// Solo módulos estándar de Node y la lista de tipos de archivo que admite el portal (lib/archivos-nombre.mjs). Nunca acepta el token por CLI ni lo imprime.
import dns from "node:dns";
import { mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { dirname, posix, resolve, sep } from "node:path";
import { Duplex, pipeline } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { constants as zlibConstantes, crc32, createBrotliDecompress, createGunzip, createInflate, createInflateRaw, deflateRawSync, inflate, inflateRaw } from "node:zlib";
import { extension, sanearNombre, TIPOS } from "../lib/archivos-nombre.mjs";

export const NOTION_API_BASE = "https://api.notion.com/v1";
export const NOTION_VERSION = "2022-06-28";

const KB = 1024;
const MB = 1024 * KB;

export const LIMITES = Object.freeze({
  zip: 50 * MB,
  entradasZip: 500,
  md: 200 * KB,
  imagen: 10 * MB,
  totalZip: 100 * MB,
  paginasHardware: 50,
  profundidadPorDefecto: 6,
  maxProfundidad: 10,
  paginasPorDefecto: 200,
  maxPaginas: 500,
  maxBloquesPorPagina: 5000,
  maxSolicitudes: 1000,
  maxProfundidadBloques: 10,
});

const EXT_IMAGEN_PERMITIDAS = new Set(["png", "jpg", "jpeg", "webp", "svg"]);
const MIME_A_EXT = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/jpg", "jpg"],
  ["image/webp", "webp"],
  ["image/svg+xml", "svg"],
]);

// Descarga de imágenes: solo http/https hacia direcciones de alcance global, con el socket fijado a la dirección validada.
const ESTADOS_REDIRECCION = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECCIONES_IMAGEN = 20; // el mismo tope que aplicaba fetch al seguirlas por su cuenta
const ESPERA_IMAGEN_MS = 300_000; // el mismo margen de inactividad que daba fetch
const PLAZO_DESCARGA_MS = 600_000; // tope de una descarga entera, con el DNS y las redirecciones, aunque no deje de llegar algo
// Redes IPv4 que no son de alcance global (loopback, privadas, enlace local, CGNAT, documentación, multidifusión…).
const REDES_IPV4_NO_PUBLICAS = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];
const REDES_NO_PUBLICAS = new BlockList();
for (const [red, bits] of REDES_IPV4_NO_PUBLICAS) {
  REDES_NO_PUBLICAS.addSubnet(red, bits, "ipv4");
  // La misma red dentro de IPv6: NAT64 (64:ff9b::/96, IPv4 en los últimos 32 bits) y 6to4 (2002::/16, IPv4 tras el prefijo).
  const [a, b, c, d] = red.split(".").map(Number);
  const hex = `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  REDES_NO_PUBLICAS.addSubnet(`64:ff9b::${hex}`, 96 + bits, "ipv6");
  REDES_NO_PUBLICAS.addSubnet(`2002:${hex}::`, 16 + bits, "ipv6");
}
// Bloques de 2000::/3 que no son de alcance global: asignaciones IETF (Teredo…) y documentación.
for (const [red, bits] of [["2001::", 23], ["2001:db8::", 32], ["3fff::", 20]]) {
  REDES_NO_PUBLICAS.addSubnet(red, bits, "ipv6");
}
// En IPv6 solo se admite lo que está aquí: unicast global y NAT64 (::1, ::, fc00::/7, fe80::/10, ff00::/8, ::ffff:… quedan fuera).
const REDES_IPV6_PUBLICAS = new BlockList();
REDES_IPV6_PUBLICAS.addSubnet("2000::", 3, "ipv6");
REDES_IPV6_PUBLICAS.addSubnet("64:ff9b::", 96, "ipv6");

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const RESERVADOS_WINDOWS = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
const UUID_GUIONES = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})$/i;
const UUID_HEX = /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/i;
const TOKEN_NOTION_RE = /\b(?:secret|ntn)_[A-Za-z0-9_-]{8,}\b/g;
// Sin /g: .test() con una regex global arrastra lastIndex entre llamadas.
const TOKEN_NOTION_ARG_RE = /\b(?:secret|ntn)_[A-Za-z0-9_-]{8,}\b/;

const AYUDA = `importar-notion: exporta páginas o bases de datos de Notion a Markdown o .zip de hardware.

Uso:
  node tools/importar-notion.mjs --pagina <id|url> [--salida <dir>] [--zip <archivo.zip>] [--seco]
  node tools/importar-notion.mjs --db <id|url> [--salida <dir>] [--zip <archivo.zip>] [--seco]

Opciones:
  --pagina <id|url>   ID o URL de una página de Notion (se puede repetir)
  --db <id|url>       ID o URL de una base de datos de Notion (se puede repetir). Cada página lleva sus
                      propiedades en una tabla y la base completa sale además en un .csv
  --salida <dir>      Carpeta destino para los .md (p. ej. openwiki/importado)
  --zip <ruta.zip>    Archivo .zip compatible con el importador de hardware
  --profundidad <n>   Profundidad máxima de subpáginas (1-${LIMITES.maxProfundidad}, por defecto ${LIMITES.profundidadPorDefecto})
  --sin-imagenes      No descarga imágenes; conserva las URLs externas seguras
  --sin-archivos      No descarga PDF ni otros archivos; quedan como enlace a la página de Notion
  --seco              Simula la exportación sin escribir archivos en disco
  --help, -h          Muestra esta ayuda

Autenticación:
  Configura NOTION_TOKEN en las variables de entorno. Nunca pases el token como argumento.`;

const textoABytes = (texto) => new TextEncoder().encode(texto);

/**
 * Redacta cualquier aparición del token o patrones de token de Notion antes de mostrar mensajes o errores.
 */
export function ocultarSecretos(texto, token = "") {
  let s = String(texto ?? "");
  if (typeof token === "string" && token.trim().length >= 4) {
    s = s.split(token.trim()).join("[oculto]");
  }
  return s
    .replace(TOKEN_NOTION_RE, "[oculto]")
    .replace(/(Bearer\s+)[^\s"']+/gi, "$1[oculto]");
}

function limpiarLinea(texto, max = 300) {
  return String(texto ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(CONTROL, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, max);
}

function formatearUuid(m) {
  return `${m[1]}-${m[2]}-${m[3]}-${m[4]}-${m[5]}`.toLowerCase();
}

/**
 * Extrae y normaliza un UUID de Notion (8-4-4-4-12 en minúsculas) desde un ID o URL oficial de Notion.
 * En URLs de base de datos con `?v=...`, toma el ID del pathname e ignora el parámetro de vista.
 */
export function parsearIdNotion(entrada) {
  if (typeof entrada !== "string") return null;
  const crudo = entrada.trim();
  if (!crudo) return null;

  const directoGuiones = UUID_GUIONES.exec(crudo);
  if (directoGuiones) return formatearUuid(directoGuiones);
  const directoHex = UUID_HEX.exec(crudo);
  if (directoHex) return formatearUuid(directoHex);

  if (!/^https?:\/\//i.test(crudo)) return null;
  let url;
  try {
    url = new URL(crudo);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  const esNotion =
    host === "notion.so" ||
    host.endsWith(".notion.so") ||
    host === "notion.site" ||
    host.endsWith(".notion.site");
  if (!esNotion) return null;

  const segmentos = url.pathname.split("/").filter(Boolean);
  if (!segmentos.length) return null;
  const ultimo = segmentos[segmentos.length - 1];

  const conGuiones = /([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})$/i.exec(ultimo);
  if (conGuiones) return formatearUuid(conGuiones);
  const sinGuiones = /([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/i.exec(ultimo);
  if (sinGuiones) return formatearUuid(sinGuiones);
  return null;
}

/**
 * Convierte un título arbitrario en un slug de archivo seguro (sin path traversal, control ni reservados Windows).
 */
export function sanitizarSlug(texto, respaldo = "pagina") {
  const base = String(texto ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(CONTROL, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");

  let slug = base;
  if (!slug) {
    slug =
      String(respaldo ?? "pagina")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(CONTROL, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 56) || "pagina";
  }
  if (RESERVADOS_WINDOWS.test(slug)) slug = `${slug.slice(0, 56)}-pag`;
  return slug;
}

/**
 * Sanea un nombre de archivo de imagen manteniendo una extensión permitida y sin segmentos de ruta.
 */
export function sanitizarNombreArchivo(nombre, respaldo = "imagen.png") {
  let s = String(nombre ?? "").replace(CONTROL, "");
  s = s.slice(Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\")) + 1);
  s = s.replace(/[^A-Za-z0-9._-]/g, "-").replace(/-{2,}/g, "-").replace(/\.{2,}/g, ".").replace(/^[.-]+/, "");
  if (s.length > 80) {
    const punto = s.lastIndexOf(".");
    const ext = punto > 0 && s.length - punto <= 12 ? s.slice(punto) : "";
    s = s.slice(0, 80 - ext.length).replace(/\.+$/, "") + ext;
  }
  if (!s) s = respaldo;
  const punto = s.lastIndexOf(".");
  const base = (punto > 0 ? s.slice(0, punto) : s).toLowerCase();
  if (RESERVADOS_WINDOWS.test(base)) {
    s = punto > 0 ? `${s.slice(0, punto)}-img${s.slice(punto)}` : `${s}-img`;
  }
  return s;
}

function validarUrlSegura(raw, { permitirMailto = false } = {}) {
  if (typeof raw !== "string") return null;
  const limpio = raw.trim();
  if (!limpio || CONTROL.test(limpio)) return null;
  try {
    const u = new URL(limpio);
    const permitidos = permitirMailto ? ["https:", "http:", "mailto:"] : ["https:", "http:"];
    if (!permitidos.includes(u.protocol)) return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Genera el bloque YAML de frontmatter con valores serializados de forma segura.
 */
export function generarFrontmatterNotion({ title, description = "", origen }) {
  const tituloLimpio = limpiarLinea(title, 200) || "Sin título";
  const descLimpia = limpiarLinea(description, 300);
  const origenSeguro = validarUrlSegura(origen);
  if (!origenSeguro) {
    throw new Error("La URL de origen de la página de Notion no es válida o usa un protocolo no permitido.");
  }
  return [
    "---",
    `title: ${JSON.stringify(tituloLimpio)}`,
    `description: ${JSON.stringify(descLimpia)}`,
    "estado: sin-auditar",
    `origen: ${JSON.stringify(origenSeguro)}`,
    "---",
  ].join("\n");
}

function textoPlanoRichText(richText) {
  if (!Array.isArray(richText)) return "";
  return richText.map((item) => String(item?.plain_text ?? item?.text?.content ?? "")).join("");
}

function escaparTextoEnlace(texto) {
  return String(texto ?? "").replace(/([[\]\\])/g, "\\$1");
}

function escaparDestinoEnlace(destino) {
  return String(destino ?? "").replace(/[()<>\\\s]/g, (c) => encodeURIComponent(c));
}

function formatearCodeSpan(texto) {
  const s = String(texto ?? "");
  const rachas = s.match(/`+/g) ?? [];
  const maxRacha = rachas.reduce((m, r) => Math.max(m, r.length), 0);
  const delim = "`".repeat(maxRacha + 1);
  const necesitaEspacio = s.startsWith("`") || s.endsWith("`") || (s.startsWith(" ") && s.endsWith(" ") && /\S/.test(s));
  return necesitaEspacio ? `${delim} ${s} ${delim}` : `${delim}${s}${delim}`;
}

function envolverFormato(texto, marcador) {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(texto);
  if (!m || !m[2]) return texto;
  return `${m[1]}${marcador}${m[2]}${marcador}${m[3]}`;
}

function resolverDestinoPagina(rawHref, ctx) {
  if (!rawHref || !ctx?.rutasPorId?.size) return null;
  const id = parsearIdNotion(rawHref) ?? (ctx.rutasPorId.has(rawHref) ? rawHref : null);
  if (!id) return null;
  const destino = ctx.rutasPorId.get(id);
  if (!destino) return null;
  const carpetaActual = ctx.rutaActual ? posix.dirname(ctx.rutaActual) : "";
  const desde = carpetaActual === "." ? "" : carpetaActual;
  const rel = posix.relative(desde, destino);
  return rel || posix.basename(destino);
}

/**
 * Convierte un arreglo `rich_text` de Notion a Markdown en línea seguro.
 */
export function richTextAMarkdown(richText, ctx = {}) {
  if (!Array.isArray(richText) || !richText.length) return "";
  return richText
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      if (item.type === "equation" && item.equation?.expression) {
        return `$${String(item.equation.expression).replace(/\r?\n/g, " ")}$`;
      }
      const crudo = String(item.plain_text ?? item.text?.content ?? "");
      if (!crudo) return "";
      const ann = item.annotations ?? {};
      let contenido = ann.code ? formatearCodeSpan(crudo) : crudo;
      if (ann.bold) contenido = envolverFormato(contenido, "**");
      if (ann.italic) contenido = envolverFormato(contenido, "*");
      if (ann.strikethrough) contenido = envolverFormato(contenido, "~~");

      const mentionId = item.type === "mention" && item.mention?.type === "page" ? item.mention.page?.id : null;
      const hrefCrudo = item.href ?? item.text?.link?.url ?? null;
      const rutaInterna = resolverDestinoPagina(mentionId || hrefCrudo, ctx);
      if (rutaInterna) {
        return `[${escaparTextoEnlace(contenido)}](${escaparDestinoEnlace(rutaInterna)})`;
      }
      if (hrefCrudo) {
        const segura = validarUrlSegura(hrefCrudo, { permitirMailto: true });
        if (segura) {
          return `[${escaparTextoEnlace(contenido)}](${escaparDestinoEnlace(segura)})`;
        }
      }
      return contenido;
    })
    .join("");
}

function prefijarCita(texto) {
  return String(texto ?? "")
    .split(/\r?\n/)
    .map((linea) => (linea ? `> ${linea}` : ">"))
    .join("\n");
}

function indentarBloque(texto, espacios) {
  const pad = " ".repeat(espacios);
  return String(texto ?? "")
    .split(/\r?\n/)
    .map((linea) => (linea ? `${pad}${linea}` : ""))
    .join("\n");
}

function renderTabla(bloque, ctx) {
  const filas = Array.isArray(bloque.children) ? bloque.children.filter((c) => c?.type === "table_row") : [];
  if (!filas.length) return "";
  const ancho = Math.max(
    Number(bloque.table?.table_width) || 0,
    ...filas.map((f) => (Array.isArray(f.table_row?.cells) ? f.table_row.cells.length : 0)),
  );
  if (ancho <= 0) return "";

  const formatearFila = (celdas) => {
    const cols = [];
    for (let i = 0; i < ancho; i++) {
      const md = richTextAMarkdown(celdas?.[i] ?? [], ctx)
        .replace(/\r?\n/g, " ")
        .replace(/\|/g, "\\|")
        .trim();
      cols.push(md || " ");
    }
    return `| ${cols.join(" | ")} |`;
  };

  const separador = `| ${Array.from({ length: ancho }, () => "---").join(" | ")} |`;
  const tieneCabecera = Boolean(bloque.table?.has_column_header);
  const lineas = [];
  if (tieneCabecera) {
    lineas.push(formatearFila(filas[0].table_row?.cells));
    lineas.push(separador);
    for (const f of filas.slice(1)) lineas.push(formatearFila(f.table_row?.cells));
  } else {
    lineas.push(`| ${Array.from({ length: ancho }, () => " ").join(" | ")} |`);
    lineas.push(separador);
    for (const f of filas) lineas.push(formatearFila(f.table_row?.cells));
  }
  return lineas.join("\n");
}

function categoriaLista(tipo) {
  if (tipo === "bulleted_list_item" || tipo === "numbered_list_item" || tipo === "to_do") return tipo;
  return null;
}

/**
 * Convierte un árbol de bloques de Notion a Markdown limpio y compatible con Astro/satteri y hardware.
 */
export function bloquesAMarkdown(bloques, ctx = {}) {
  if (!Array.isArray(bloques) || !bloques.length) return "";
  const fragmentos = [];
  let contadorNumerada = 0;

  for (const bloque of bloques) {
    if (!bloque || typeof bloque !== "object") continue;
    const tipo = bloque.type;
    if (tipo === "numbered_list_item") contadorNumerada += 1;
    else contadorNumerada = 0;

    let texto = "";
    const hijos = Array.isArray(bloque.children) && bloque.children.length ? bloquesAMarkdown(bloque.children, ctx) : "";

    switch (tipo) {
      case "paragraph": {
        const p = richTextAMarkdown(bloque.paragraph?.rich_text, ctx).trimEnd();
        texto = hijos ? (p ? `${p}\n\n${hijos}` : hijos) : p;
        break;
      }
      case "heading_1":
      case "heading_2":
      case "heading_3": {
        const nivel = tipo === "heading_1" ? "#" : tipo === "heading_2" ? "##" : "###";
        const titulo = richTextAMarkdown(bloque[tipo]?.rich_text, ctx).replace(/\r?\n/g, " ").trim();
        const encabezado = titulo ? `${nivel} ${titulo}` : "";
        texto = hijos ? (encabezado ? `${encabezado}\n\n${hijos}` : hijos) : encabezado;
        break;
      }
      case "bulleted_list_item": {
        const linea = `- ${richTextAMarkdown(bloque.bulleted_list_item?.rich_text, ctx).replace(/\r?\n/g, " ").trim()}`;
        texto = hijos ? `${linea}\n${indentarBloque(hijos, 2)}` : linea;
        break;
      }
      case "numbered_list_item": {
        const linea = `${contadorNumerada}. ${richTextAMarkdown(bloque.numbered_list_item?.rich_text, ctx).replace(/\r?\n/g, " ").trim()}`;
        texto = hijos ? `${linea}\n${indentarBloque(hijos, 3)}` : linea;
        break;
      }
      case "to_do": {
        const marca = bloque.to_do?.checked ? "x" : " ";
        const linea = `- [${marca}] ${richTextAMarkdown(bloque.to_do?.rich_text, ctx).replace(/\r?\n/g, " ").trim()}`;
        texto = hijos ? `${linea}\n${indentarBloque(hijos, 2)}` : linea;
        break;
      }
      case "code": {
        const codigo = textoPlanoRichText(bloque.code?.rich_text);
        const rachas = codigo.match(/`+/g) ?? [];
        const maxTicks = rachas.reduce((m, r) => Math.max(m, r.length), 2);
        const cerca = "`".repeat(Math.max(3, maxTicks + 1));
        const langRaw = String(bloque.code?.language ?? "").trim().toLowerCase();
        const lang = langRaw === "plain text" ? "" : langRaw.replace(/[^a-z0-9_+-]/g, "");
        const cap = richTextAMarkdown(bloque.code?.caption, ctx).trim();
        const cuerpo = `${cerca}${lang}\n${codigo}\n${cerca}`;
        texto = cap ? `${cuerpo}\n\n*${cap}*` : cuerpo;
        break;
      }
      case "quote": {
        const q = richTextAMarkdown(bloque.quote?.rich_text, ctx).trim();
        const unido = hijos ? (q ? `${q}\n\n${hijos}` : hijos) : q;
        texto = unido ? prefijarCita(unido) : "";
        break;
      }
      case "callout": {
        const icono = bloque.callout?.icon?.type === "emoji" ? `${limpiarLinea(bloque.callout.icon.emoji, 16)} ` : "";
        const c = richTextAMarkdown(bloque.callout?.rich_text, ctx).trim();
        const principal = `${icono}${c}`.trim();
        const unido = hijos ? (principal ? `${principal}\n\n${hijos}` : hijos) : principal;
        texto = unido ? prefijarCita(unido) : "";
        break;
      }
      case "divider":
        texto = "---";
        break;
      case "image": {
        const imgObj = bloque.image ?? {};
        const urlOriginal = imgObj.type === "external" ? imgObj.external?.url : imgObj.file?.url;
        const alt = textoPlanoRichText(imgObj.caption).replace(/[\[\]\r\n]/g, " ").trim() || "imagen";
        const rutaLocal = urlOriginal && ctx.imagenesPorUrl?.get(urlOriginal);
        if (rutaLocal) {
          const carpetaActual = ctx.rutaActual ? posix.dirname(ctx.rutaActual) : "";
          const desde = carpetaActual === "." ? "" : carpetaActual;
          const rel = posix.relative(desde, rutaLocal);
          texto = `![${alt}](${escaparDestinoEnlace(rel)})`;
        } else {
          const urlSegura = validarUrlSegura(urlOriginal);
          texto = urlSegura ? `![${alt}](${escaparDestinoEnlace(urlSegura)})` : "";
        }
        break;
      }
      case "bookmark": {
        const urlSegura = validarUrlSegura(bloque.bookmark?.url);
        if (urlSegura) {
          const label = richTextAMarkdown(bloque.bookmark?.caption, ctx).replace(/\r?\n/g, " ").trim() || urlSegura;
          texto = `[${escaparTextoEnlace(label)}](${escaparDestinoEnlace(urlSegura)})`;
        }
        break;
      }
      case "child_page": {
        const titulo = limpiarLinea(bloque.child_page?.title, 200) || "Subpágina";
        const rutaRel = resolverDestinoPagina(bloque.id, ctx);
        if (rutaRel) {
          texto = `- [${escaparTextoEnlace(titulo)}](${escaparDestinoEnlace(rutaRel)})`;
        } else {
          const idNorm = parsearIdNotion(bloque.id);
          const urlNotion = idNorm ? `https://www.notion.so/${idNorm.replace(/-/g, "")}` : null;
          texto = urlNotion ? `- [${escaparTextoEnlace(titulo)}](${urlNotion})` : `- ${titulo}`;
        }
        break;
      }
      case "child_database": {
        const titulo = limpiarLinea(bloque.child_database?.title, 200) || "Base de datos";
        const idNorm = parsearIdNotion(bloque.id);
        const urlNotion = resolverDestinoPagina(bloque.id, ctx) ?? (idNorm ? `https://www.notion.so/${idNorm.replace(/-/g, "")}` : null);
        texto = urlNotion ? `- Base de datos: [${escaparTextoEnlace(titulo)}](${urlNotion})` : `- Base de datos: ${titulo}`;
        break;
      }
      case "link_to_page": {
        const refId = bloque.link_to_page?.page_id ?? bloque.link_to_page?.database_id ?? "";
        const rutaRel = resolverDestinoPagina(refId, ctx);
        if (rutaRel) {
          texto = `[Ver página](${escaparDestinoEnlace(rutaRel)})`;
        } else {
          const idNorm = parsearIdNotion(refId);
          if (idNorm) texto = `[Ver en Notion](https://www.notion.so/${idNorm.replace(/-/g, "")})`;
        }
        break;
      }
      case "table":
        texto = renderTabla(bloque, ctx);
        break;
      case "toggle": {
        const t = richTextAMarkdown(bloque.toggle?.rich_text, ctx).replace(/\r?\n/g, " ").trim();
        const cabeza = t ? `**${t}**` : "";
        texto = hijos ? (cabeza ? `${cabeza}\n\n${hijos}` : hijos) : cabeza;
        break;
      }
      case "equation": {
        const expr = String(bloque.equation?.expression ?? "").trim();
        if (expr) texto = `$$\n${expr}\n$$`;
        break;
      }
      case "embed": {
        const url = validarUrlSegura(bloque.embed?.url);
        if (url) {
          const label = richTextAMarkdown(bloque.embed?.caption, ctx).replace(/\r?\n/g, " ").trim() || url;
          texto = `[${escaparTextoEnlace(label)}](${escaparDestinoEnlace(url)})`;
        }
        break;
      }
      case "video":
      case "file":
      case "pdf":
      case "audio": {
        const pie = richTextAMarkdown(bloque[tipo]?.caption, ctx).replace(/\r?\n/g, " ").trim();
        texto = enlaceArchivoNotion(archivoNotion(bloque[tipo]), ctx, pie);
        break;
      }
      case "column_list":
      case "column":
      case "synced_block":
        texto = hijos;
        break;
      case "table_of_contents":
      case "breadcrumb":
        break;
      default: {
        const rt = bloque[tipo]?.rich_text;
        const t = Array.isArray(rt) ? richTextAMarkdown(rt, ctx).trim() : "";
        texto = hijos ? (t ? `${t}\n\n${hijos}` : hijos) : t;
        break;
      }
    }

    if (texto) fragmentos.push({ tipo, texto });
  }

  if (!fragmentos.length) return "";
  let salida = fragmentos[0].texto;
  for (let i = 1; i < fragmentos.length; i++) {
    const prevCat = categoriaLista(fragmentos[i - 1].tipo);
    const currCat = categoriaLista(fragmentos[i].tipo);
    const sep = prevCat && prevCat === currCat ? "\n" : "\n\n";
    salida += sep + fragmentos[i].texto;
  }
  return salida;
}

function normalizarRutaZip(cruda) {
  const barras = String(cruda ?? "").replace(/\\/g, "/");
  if (!barras || CONTROL.test(barras) || barras.startsWith("/") || /^[A-Za-z]:/.test(barras)) {
    throw new Error(`Ruta inválida para el archivo .zip: ${barras}`);
  }
  const segs = barras.split("/");
  if (segs.includes("..")) throw new Error(`Ruta con traversal no permitida en .zip: ${barras}`);
  const limpios = segs.filter((s) => s !== "" && s !== ".");
  if (!limpios.length) throw new Error("Entrada vacía en .zip.");
  return limpios.join("/");
}

/**
 * Empaqueta entradas `{ ruta, bytes, metodo? }` en un .zip estándar (métodos 0/8, sin zip64),
 * 100% compatible con `src/lib/importar-zip.ts` y `src/lib/importar-plan.ts`.
 */
export function construirZip(entradas) {
  if (!Array.isArray(entradas)) throw new TypeError("Se esperaba un arreglo de entradas para el .zip.");
  if (entradas.length > LIMITES.entradasZip || entradas.length > 0xffff) {
    throw new Error(`Demasiadas entradas para el .zip (${entradas.length}; máximo ${LIMITES.entradasZip}).`);
  }

  const partes = [];
  const central = [];
  const vistas = new Set();
  let offset = 0;
  let totalDescomprimido = 0;

  for (const e of entradas) {
    const ruta = normalizarRutaZip(e?.ruta ?? e?.nombre);
    const clave = ruta.toLowerCase();
    if (vistas.has(clave)) throw new Error(`Ruta repetida en el .zip: ${ruta}`);
    vistas.add(clave);

    const nombreBytes = textoABytes(ruta);
    if (nombreBytes.length > 0xffff) throw new Error(`Nombre de ruta demasiado largo para .zip: ${ruta}`);

    const crudo = e?.bytes ?? e?.datos ?? new Uint8Array(0);
    const datos = typeof crudo === "string" ? textoABytes(crudo) : crudo instanceof Uint8Array ? crudo : new Uint8Array(crudo);
    totalDescomprimido += datos.length;
    if (totalDescomprimido > LIMITES.totalZip || datos.length > 0xffffffff) {
      throw new Error(`El contenido descomprimido supera el límite permitido para el .zip.`);
    }

    let metodo = e?.metodo;
    let comprimido;
    if (metodo === 0) {
      comprimido = datos;
    } else if (metodo === 8) {
      comprimido = new Uint8Array(deflateRawSync(datos, { level: 9 }));
    } else {
      const def = new Uint8Array(deflateRawSync(datos, { level: 9 }));
      if (def.length < datos.length) {
        metodo = 8;
        comprimido = def;
      } else {
        metodo = 0;
        comprimido = datos;
      }
    }

    if (comprimido.length > 0xffffffff || offset > 0xffffffff) {
      throw new Error("El archivo supera el formato .zip estándar de 32 bits.");
    }

    const suma = crc32(datos) >>> 0;
    const banderas = 0x800; // UTF-8
    const version = 20;

    const local = new Uint8Array(30 + nombreBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, version, true);
    lv.setUint16(6, banderas, true);
    lv.setUint16(8, metodo, true);
    lv.setUint32(14, suma, true);
    lv.setUint32(18, comprimido.length, true);
    lv.setUint32(22, datos.length, true);
    lv.setUint16(26, nombreBytes.length, true);
    local.set(nombreBytes, 30);

    const cd = new Uint8Array(46 + nombreBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, version, true);
    cv.setUint16(6, version, true);
    cv.setUint16(8, banderas, true);
    cv.setUint16(10, metodo, true);
    cv.setUint32(16, suma, true);
    cv.setUint32(20, comprimido.length, true);
    cv.setUint32(24, datos.length, true);
    cv.setUint16(28, nombreBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nombreBytes, 46);

    partes.push(local, comprimido);
    central.push(cd);
    offset += local.length + comprimido.length;
  }

  const tamCentral = central.reduce((acc, c) => acc + c.length, 0);
  if (offset + tamCentral + 22 > LIMITES.zip) {
    throw new Error(`El archivo .zip supera el límite de 50 MB.`);
  }

  const fin = new Uint8Array(22);
  const fv = new DataView(fin.buffer);
  fv.setUint32(0, 0x06054b50, true);
  fv.setUint16(8, entradas.length, true);
  fv.setUint16(10, entradas.length, true);
  fv.setUint32(12, tamCentral, true);
  fv.setUint32(16, offset, true);

  const todo = [...partes, ...central, fin];
  const salida = new Uint8Array(todo.reduce((acc, x) => acc + x.length, 0));
  let p = 0;
  for (const bloque of todo) {
    salida.set(bloque, p);
    p += bloque.length;
  }
  return salida;
}

function extraerTituloPagina(page) {
  if (page?.properties && typeof page.properties === "object") {
    const propTitle = Object.values(page.properties).find((p) => p && p.type === "title");
    if (propTitle && Array.isArray(propTitle.title)) {
      const t = limpiarLinea(textoPlanoRichText(propTitle.title), 200);
      if (t) return t;
    }
  }
  if (Array.isArray(page?.title)) {
    const t = limpiarLinea(textoPlanoRichText(page.title), 200);
    if (t) return t;
  }
  if (typeof page?.title === "string") {
    const t = limpiarLinea(page.title, 200);
    if (t) return t;
  }
  return "Sin título";
}

function extraerUrlPagina(page, idNormalizado) {
  for (const cand of [page?.public_url, page?.url]) {
    const segura = validarUrlSegura(cand);
    if (segura) return segura;
  }
  return `https://www.notion.so/${idNormalizado.replace(/-/g, "")}`;
}

function extraerDescripcionPagina(page, bloques) {
  if (page?.properties && typeof page.properties === "object") {
    for (const [clave, prop] of Object.entries(page.properties)) {
      if (prop?.type === "rich_text" && /^(description|descripci[oó]n|resumen|summary)$/i.test(clave.trim())) {
        const d = limpiarLinea(textoPlanoRichText(prop.rich_text), 180);
        if (d) return d;
      }
    }
  }
  for (const b of bloques ?? []) {
    if (!b || typeof b !== "object") continue;
    const rt = b.paragraph?.rich_text ?? b.callout?.rich_text ?? b.quote?.rich_text;
    if (Array.isArray(rt)) {
      const d = limpiarLinea(textoPlanoRichText(rt), 160);
      if (d) return d;
    }
  }
  return "";
}

const rutaRelativa = (ctx, destino) => posix.relative(ctx.rutaActual ? posix.dirname(ctx.rutaActual) : "", destino);

// Archivo de un bloque (file, pdf, video, audio) o de una propiedad «Archivos»; null si no lleva una dirección.
// `alojado`: lo guarda Notion y su dirección, firmada, caduca en una hora.
function archivoNotion(media) {
  const alojado = media?.type === "file" || (!media?.type && Boolean(media?.file?.url));
  const url = String((alojado ? media?.file?.url : media?.external?.url ?? media?.url) ?? "").trim();
  if (!url) return null;
  let deUrl = "";
  try {
    deUrl = decodeURIComponent(new URL(url).pathname.split("/").pop());
  } catch {}
  // Un archivo externo de una propiedad lleva como nombre su dirección.
  const nombre = limpiarLinea(media?.name, 150);
  return { url, alojado, nombre: (/^https?:/i.test(nombre) ? "" : nombre) || limpiarLinea(deUrl, 150) || "Archivo" };
}

// Enlace a un archivo: el descargado; si sigue en Notion, la página donde está; y si es externo, su dirección.
function enlaceArchivoNotion(archivo, ctx, etiqueta = "") {
  if (!archivo) return "";
  const local = ctx.archivosPorUrl?.get(archivo.url);
  const destino = local ? rutaRelativa(ctx, local) : (archivo.alojado && ctx.origen) || validarUrlSegura(archivo.url);
  const texto = `[${escaparTextoEnlace(etiqueta || archivo.nombre)}](${escaparDestinoEnlace(destino)})`;
  return !destino ? "" : archivo.alojado && !local && ctx.origen ? `${texto} (sigue en Notion)` : texto;
}

function recolectarArchivos(page, bloques) {
  const salida = Object.values(page?.properties ?? {}).flatMap((p) => (p?.type === "files" && Array.isArray(p.files) ? p.files : [])).map(archivoNotion);
  const recorrer = (lista) => {
    for (const b of lista ?? []) {
      if (["file", "pdf", "video", "audio"].includes(b?.type)) salida.push(archivoNotion(b[b.type]));
      if (Array.isArray(b?.children)) recorrer(b.children);
    }
  };
  recorrer(bloques);
  return salida.filter(Boolean);
}

// Tipos de propiedad sin un valor que mostrar.
const PROPIEDADES_SIN_VALOR = new Set(["button", "verification"]);
const fechaNotion = (f) => (f?.start ? (f.end ? `${f.start} a ${f.end}` : String(f.start)) : "");
const nombresDe = (lista) => (Array.isArray(lista) ? lista : []).map((x) => String(x?.name ?? "")).filter(Boolean).join(", ");

/**
 * Valor de una propiedad de Notion como texto; null si es de un tipo que el importador no conoce.
 * `titulos` da el nombre de las páginas relacionadas que también se exportan.
 */
export function valorPropiedad(prop, titulos = new Map()) {
  const v = prop?.[prop?.type];
  switch (prop?.type) {
    case "title":
    case "rich_text":
      return textoPlanoRichText(v);
    case "number":
    case "string":
    case "url":
    case "email":
    case "phone_number":
    case "created_time":
    case "last_edited_time":
      return v === null || v === undefined ? "" : String(v);
    case "checkbox":
    case "boolean":
      return v === true ? "Sí" : "No";
    case "select":
    case "status":
    case "created_by":
    case "last_edited_by":
      return String(v?.name ?? "");
    case "multi_select":
    case "people":
    case "files":
      return nombresDe(v);
    case "date":
      return fechaNotion(v);
    case "unique_id":
      return Number.isInteger(v?.number) ? `${v.prefix ? `${v.prefix}-` : ""}${v.number}` : "";
    case "relation": {
      const paginas = (Array.isArray(v) ? v : []).map((x) => {
        const id = parsearIdNotion(x?.id);
        return id ? titulos.get(id) ?? `https://www.notion.so/${id.replace(/-/g, "")}` : "";
      });
      // Notion entrega como mucho 25 relaciones por propiedad.
      return [...paginas.filter(Boolean), ...(prop.has_more ? ["…"] : [])].join(", ");
    }
    case "formula":
      return v ? valorPropiedad(v, titulos) : "";
    case "rollup":
      if (v?.type === "array") return (v.array ?? []).map((x) => valorPropiedad(x, titulos)).filter(Boolean).join(", ");
      return v ? valorPropiedad(v, titulos) : "";
    default:
      return PROPIEDADES_SIN_VALOR.has(prop?.type) ? "" : null;
  }
}

// Las propiedades de la página (menos el título) como tabla. Las vacías no salen; si no queda ninguna, no hay tabla.
function tablaPropiedades(page, ctx) {
  const celda = (t) => t.replace(CONTROL, " ").replace(/\s+/g, " ").trim().replace(/\|/g, "\\|");
  const filas = [];
  for (const [nombre, prop] of Object.entries(page?.properties ?? {})) {
    if (!prop || prop.type === "title") continue;
    const valor = celda(prop.type === "rich_text" ? richTextAMarkdown(prop.rich_text, ctx) : prop.type === "files" ? (prop.files ?? []).map((f) => enlaceArchivoNotion(archivoNotion(f), ctx)).filter(Boolean).join(", ") : valorPropiedad(prop, ctx.titulosPorId) ?? "");
    if (valor) filas.push(`| ${celda(nombre)} | ${valor} |`);
  }
  return filas.length ? ["| Propiedad | Valor |", "| --- | --- |", ...filas].join("\n") : "";
}

// Un número también puede llegar como resultado de una fórmula o de un rollup.
const esNumero = (prop) => prop?.type === "number" || (["formula", "rollup"].includes(prop?.type) && esNumero(prop[prop.type]));

/** CSV de una base: una fila por página y una columna por propiedad, con el título primero. */
export function csvDeBase(db, paginas, titulos = new Map()) {
  const tipos = new Map();
  for (const fuente of [db, ...paginas]) {
    for (const [nombre, prop] of Object.entries(fuente?.properties ?? {})) if (prop?.type && !tipos.has(nombre)) tipos.set(nombre, prop.type);
  }
  const columnas = [...tipos.keys()].sort((a, b) => (tipos.get(b) === "title") - (tipos.get(a) === "title"));
  // Un texto que empieza por = + - @ sería una fórmula al abrirlo en una hoja de cálculo: lleva un apóstrofo delante.
  // También tras «;», tabulador o salto: una hoja que separa con «;» parte ahí la celda, aunque vaya entre comillas.
  const celda = (t, numero = false) => `"${(numero ? t : t.replace(/(^|[;\t\r\n])(?=\s*[=+\-@])/g, "$1'")).replace(/"/g, '""')}"`;
  const filas = paginas.map((p) =>
    columnas.map((c) => celda(valorPropiedad(p?.properties?.[c], titulos) ?? "", esNumero(p?.properties?.[c]))).join(","));
  return `\ufeff${[columnas.map((c) => celda(c)).join(","), ...filas].join("\r\n")}\r\n`;
}

function asignarRutaUnica(carpeta, slugBase, rutasUsadas, ext = "md") {
  const dir = carpeta ? `${carpeta}/` : "";
  for (let n = 1; ; n++) {
    const sufijo = n === 1 ? "" : `-${n}`;
    const base = slugBase.slice(0, 60 - sufijo.length).replace(/-+$/, "") + sufijo;
    const candidato = `${dir}${base}.${ext}`;
    if (!rutasUsadas.has(candidato.toLowerCase())) {
      rutasUsadas.add(candidato.toLowerCase());
      return candidato;
    }
  }
}

function asignarNombreImagenUnico(carpeta, nombreBase, ext, rutasUsadas) {
  const limpio = sanitizarNombreArchivo(nombreBase, "imagen");
  const sinExt = limpio.replace(/\.[^.]+$/, "") || "imagen";
  for (let n = 1; ; n++) {
    const sufijo = n === 1 ? "" : `-${n}`;
    const candidato = `${carpeta}/${sinExt.slice(0, 64)}${sufijo}.${ext}`;
    if (!rutasUsadas.has(candidato.toLowerCase())) {
      rutasUsadas.add(candidato.toLowerCase());
      return candidato;
    }
  }
}

function recolectarUrlsImagenes(bloques, out = []) {
  for (const b of bloques ?? []) {
    if (!b || typeof b !== "object") continue;
    if (b.type === "image") {
      const img = b.image ?? {};
      const u = img.type === "external" ? img.external?.url : img.file?.url;
      if (typeof u === "string" && u.trim()) out.push(u.trim());
    }
    if (Array.isArray(b.children) && b.children.length) recolectarUrlsImagenes(b.children, out);
  }
  return out;
}

function recolectarBasesIncluidas(bloques, out = []) {
  for (const b of bloques ?? []) {
    if (b?.type === "child_database" && parsearIdNotion(b.id)) out.push(b);
    else if (Array.isArray(b?.children)) recolectarBasesIncluidas(b.children, out);
  }
  return out;
}

function recolectarChildPages(bloques, out = []) {
  for (const b of bloques ?? []) {
    if (!b || typeof b !== "object") continue;
    if (b.type === "child_page" && b.id) {
      out.push(b);
      continue;
    }
    if (Array.isArray(b.children) && b.children.length) recolectarChildPages(b.children, out);
  }
  return out;
}

function extensionImagenDe(contentType, url) {
  const mime = String(contentType ?? "").split(";")[0].trim().toLowerCase();
  if (MIME_A_EXT.has(mime)) return MIME_A_EXT.get(mime);
  try {
    const path = new URL(url).pathname;
    const m = /\.([a-z0-9]+)$/i.exec(path);
    const ext = m ? m[1].toLowerCase() : "";
    if (EXT_IMAGEN_PERMITIDAS.has(ext)) return ext;
  } catch {}
  return null;
}

/** La imagen no se descarga por su destino (`no-permitida`) o por exceso de saltos (`redirecciones`). */
class ImagenRechazadaError extends Error {
  constructor(motivo) {
    super(motivo);
    this.motivo = motivo;
  }
}

function esDireccionPublica(direccion, familia) {
  try {
    if (familia === 4) return !REDES_NO_PUBLICAS.check(direccion, "ipv4");
    if (familia === 6 && !direccion.includes("%")) {
      return REDES_IPV6_PUBLICAS.check(direccion, "ipv6") && !REDES_NO_PUBLICAS.check(direccion, "ipv6");
    }
  } catch {}
  return false;
}

/**
 * Direcciones públicas a las que se puede conectar para pedir `url` (un objeto URL): exige http/https sin
 * credenciales y descarta loopback, redes privadas, de enlace local y demás rangos no globales, tanto si el host
 * es una IP literal (no se consulta al DNS) como si es un nombre (se resuelve una sola vez).
 */
async function direccionesPublicasDe(url, resolverFn) {
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) {
    throw new ImagenRechazadaError("no-permitida");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const resueltas = isIP(host) ? [{ address: host }] : await resolverFn(host);
  const publicas = [];
  for (const d of Array.isArray(resueltas) ? resueltas : []) {
    const address = typeof d?.address === "string" ? d.address : "";
    const family = isIP(address);
    if (esDireccionPublica(address, family)) publicas.push({ address, family });
  }
  if (!publicas.length) throw new ImagenRechazadaError("no-permitida");
  return publicas;
}

// Solo para la detección ambigua: se acotan por separado el cuerpo comprimido y
// cada candidato. El margen de entrada admite el sobrecoste normal de la compresión.
const MARGEN_DEFLATE_AMBIGUO = 64 * KB;
const validarZlib = promisify(inflate);
const validarCrudo = promisify(inflateRaw);

/** Comprueba el espacio restante antes de incorporar un trozo al cuerpo ambiguo. */
export function sumarEntradaDeflateAmbigua(total, bytes, maximo = LIMITES.imagen) {
  if (bytes > maximo + MARGEN_DEFLATE_AMBIGUO - total) {
    throw Object.assign(new Error(`La entrada del DEFLATE ambiguo supera el límite de ${maximo / MB} MiB + 64 KiB.`), { code: "IMAGEN_GRANDE" });
  }
  return total + bytes;
}

function formatoDeflate(h) {
  const esZlib = h.length >= 2 && (h[0] & 0x0f) === 8 && (h[0] >>> 4) <= 7 && h.readUInt16BE(0) % 31 === 0;
  if (!esZlib) return "crudo";
  // Este mismo prefijo podría encabezar un bloque almacenado crudo solo cuando
  // sus campos LEN y NLEN son complementarios.
  if (h.length === 5 && (h.readUInt16LE(1) ^ h.readUInt16LE(3)) === 0xffff) return "ambiguo";
  return "zlib";
}

async function candidatoDeflate(validar, comprimido, maximo) {
  try {
    // La finalización estricta predeterminada exige un flujo completo. bytesWritten
    // comprueba que el decodificador no haya ignorado bytes después del final.
    const { buffer, engine } = await validar(comprimido, { info: true, maxOutputLength: maximo });
    return engine.bytesWritten === comprimido.length ? buffer : null;
  } catch (error) {
    // Z_NEED_DICT: Content-Encoding no admite diccionario, así que el cuerpo tampoco es un zlib válido.
    if (["Z_DATA_ERROR", "Z_BUF_ERROR", "Z_NEED_DICT"].includes(error.code)) return null;
    // Rebasar el tope no invalida el formato: rechazar la representación ambigua
    // sin intentar otro candidato ni publicar parte de la salida.
    if (error.code === "ERR_BUFFER_TOO_LARGE") {
      throw Object.assign(new Error(`La salida del DEFLATE ambiguo supera el límite de ${maximo / MB} MiB.`, { cause: error }), { code: "IMAGEN_GRANDE" });
    }
    throw error;
  }
}

// Todos los formatos cierran con FINISH: si el cuerpo llega cortado, la descarga falla en vez de entregar una
// imagen incompleta. El resto del tiempo se vacía por trozos, como fetch.
const OPCIONES_ZLIB = { flush: zlibConstantes.Z_SYNC_FLUSH, finishFlush: zlibConstantes.Z_FINISH };
const OPCIONES_BROTLI = { flush: zlibConstantes.BROTLI_OPERATION_FLUSH, finishFlush: zlibConstantes.BROTLI_OPERATION_FINISH };

/** Paso DEFLATE: RFC 1950 (zlib) o, por compatibilidad, RFC 1951 sin envoltura. */
function pasoDeflate(maximo) {
  return Duplex.from(async function* (fuente) {
    const trozos = fuente[Symbol.asyncIterator]();
    let cabecera = Buffer.alloc(5);
    let leidos = 0;
    let resto;
    let formato;
    let longitudAmbigua;
    while (leidos < cabecera.length) {
      const { value, done } = await trozos.next();
      if (done) break;
      const usados = value.copy(cabecera, leidos, 0, cabecera.length - leidos);
      leidos += usados;
      if (leidos === cabecera.length) {
        formato = formatoDeflate(cabecera);
        if (formato === "ambiguo") {
          // Validar el resto del primer trozo antes de conservar su referencia.
          longitudAmbigua = sumarEntradaDeflateAmbigua(leidos, value.length - usados, maximo);
        }
        resto = value.subarray(usados);
      }
    }
    if (!leidos) return;
    cabecera = cabecera.subarray(0, leidos);
    formato ??= formatoDeflate(cabecera);
    if (formato === "ambiguo") {
      const partes = [cabecera, resto];
      for (;;) {
        const { value, done } = await trozos.next();
        if (done) break;
        if (!value.length) continue;
        longitudAmbigua = sumarEntradaDeflateAmbigua(longitudAmbigua, value.length, maximo);
        partes.push(value);
      }
      const comprimido = Buffer.concat(partes, longitudAmbigua);
      partes.length = 0;
      resto = null;
      const salida = await candidatoDeflate(validarZlib, comprimido, maximo) ?? await candidatoDeflate(validarCrudo, comprimido, maximo);
      if (salida === null) throw new Error("Ningún formato DEFLATE coincide con el cuerpo completo.");
      yield salida; // No se emite salida de ningún candidato antes de validarlo entero.
      return;
    }
    const descompresor = formato === "zlib" ? createInflate(OPCIONES_ZLIB) : createInflateRaw(OPCIONES_ZLIB);
    const entrada = (async function* () {
      yield cabecera;
      if (resto?.length) yield resto;
      resto = null;
      for (;;) {
        const { value, done } = await trozos.next();
        if (done) return;
        yield value;
      }
    })();
    pipeline(entrada, descompresor, () => {});
    yield* descompresor;
  });
}

/** Cuerpo de la respuesta ya decodificado según `Content-Encoding` (gzip, deflate, br), como lo entregaba fetch. */
function decodificarCuerpo(res, maximo) {
  const codificaciones = String(res.headers["content-encoding"] ?? "")
    .split(",")
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean);
  // Mismo tope que fetch; se comprueba antes de crear ningún descompresor.
  if (codificaciones.length > 5) {
    res.destroy();
    throw new Error("La imagen trae demasiadas capas de Content-Encoding.");
  }
  const pasos = [];
  for (const [i, c] of codificaciones.reverse().entries()) {
    if (c === "gzip" || c === "x-gzip") {
      pasos.push(createGunzip(OPCIONES_ZLIB));
    } else if (c === "deflate") {
      // El tope es de la imagen, la última en salir: una capa intermedia sin comprimir pesa un poco más.
      pasos.push(pasoDeflate(i === codificaciones.length - 1 ? maximo : maximo + MARGEN_DEFLATE_AMBIGUO));
    } else if (c === "br") {
      pasos.push(createBrotliDecompress(OPCIONES_BROTLI));
    } else {
      // Codificación desconocida: se entrega tal cual, igual que fetch.
      for (const paso of pasos) paso.destroy();
      return res;
    }
  }
  return pasos.length ? pipeline(res, ...pasos, () => {}) : res;
}

/**
 * Transporte real de las imágenes: un solo GET por http o https que no sigue redirecciones y cuyo socket solo puede
 * conectarse a `direcciones` (ya validadas). El nombre del host no se vuelve a resolver: solo se usa para la
 * cabecera Host, el SNI y el certificado. Nunca envía Authorization, cabeceras de Notion ni cookies.
 * Devuelve lo que `exportarNotion` usa de un Response: `status`, `ok`, `headers.get()` y `arrayBuffer()`.
 */
export async function pedirImagenFijada(url, { direcciones, signal, maximo = LIMITES.imagen } = {}) {
  const destino = new URL(url);
  const pedir = destino.protocol === "https:" ? https.request : destino.protocol === "http:" ? http.request : null;
  if (!pedir) throw new Error("La imagen solo se puede pedir por http o https.");
  if (destino.username || destino.password) throw new Error("La URL de la imagen no puede llevar credenciales.");
  const fijadas = (Array.isArray(direcciones) ? direcciones : [])
    .filter((d) => d && (d.family === 4 || d.family === 6) && isIP(d.address) === d.family)
    .map((d) => ({ address: d.address, family: d.family }));
  if (!fijadas.length) throw new Error("Falta la dirección validada del host.");
  // A una IP literal se conecta sin pasar por `lookup`: tiene que ser una de las validadas.
  const host = destino.hostname.replace(/^\[|\]$/g, "");
  const familiaHost = isIP(host);
  if (familiaHost) {
    const validadas = new BlockList();
    for (const d of fijadas) validadas.addAddress(d.address, d.family === 6 ? "ipv6" : "ipv4");
    if (!validadas.check(host, familiaHost === 6 ? "ipv6" : "ipv4")) {
      throw new Error("El host de la URL no es una dirección validada.");
    }
  }
  return new Promise((resolver, rechazar) => {
    const req = pedir(destino, {
      method: "GET",
      agent: false, // sin reutilizar sockets abiertos por otra petición
      signal,
      timeout: ESPERA_IMAGEN_MS,
      // Las cabeceras básicas de fetch; nunca Authorization, cabeceras de Notion ni cookies.
      headers: { accept: "*/*", "accept-encoding": "br, gzip, deflate", "user-agent": "node" },
      // Resolución fijada: sea cual sea el nombre, solo se entregan las direcciones ya validadas.
      lookup: (_nombre, opciones, retorno) => {
        const entregar = typeof opciones === "function" ? opciones : retorno;
        const familiaPedida = typeof opciones === "number" ? opciones : opciones?.family;
        const familia = familiaPedida === 4 || familiaPedida === "IPv4" ? 4 : familiaPedida === 6 || familiaPedida === "IPv6" ? 6 : 0;
        const validas = fijadas.filter((d) => !familia || d.family === familia);
        process.nextTick(() => {
          if (!validas.length) {
            entregar(Object.assign(new Error("No hay una dirección validada de la familia pedida."), { code: "ENOTFOUND" }));
          } else if (typeof opciones === "object" && opciones?.all) {
            entregar(null, validas.map((d) => ({ address: d.address, family: d.family })));
          } else {
            entregar(null, validas[0].address, validas[0].family);
          }
        });
      },
    });
    req.on("error", rechazar);
    req.on("timeout", () => req.destroy(new Error("Tiempo de espera agotado al descargar la imagen.")));
    // Si el servidor corta sin dar una respuesta, que la promesa no se quede esperando.
    req.on("close", () => rechazar(new Error("La conexión se cerró sin una respuesta.")));
    req.on("response", (res) => {
      const status = res.statusCode ?? 0;
      const ok = status >= 200 && status <= 299;
      res.on("error", () => {});
      // El cuerpo solo se entrega en respuestas 2xx; el de una redirección o un error se suelta sin leerlo.
      let cuerpo = res;
      if (ok) {
        try {
          cuerpo = decodificarCuerpo(res, maximo);
        } catch (err) {
          res.destroy();
          rechazar(err);
          return;
        }
      } else {
        res.destroy();
      }
      resolver({
        status,
        ok,
        headers: {
          get: (nombre) => {
            const valor = res.headers[String(nombre).toLowerCase()];
            return valor === undefined ? null : String(valor);
          },
        },
        arrayBuffer: async () => {
          const partes = [];
          let total = 0;
          for await (const parte of cuerpo) {
            total += parte.length;
            if (total > maximo) {
              // Se corta la lectura: se destruye la respuesta y con ella toda la cadena de descompresión.
              cuerpo.destroy();
              res.destroy();
              throw Object.assign(new Error("La imagen pasa del límite de tamaño."), { code: "IMAGEN_GRANDE" });
            }
            partes.push(parte);
          }
          const todo = Buffer.concat(partes);
          return todo.buffer.slice(todo.byteOffset, todo.byteOffset + todo.byteLength);
        },
      });
    });
    req.end();
  });
}

// Rechaza en cuanto se aborta `signal`, aunque `promesa` (una consulta al DNS) no se pueda cancelar.
const hastaAbortar = (promesa, signal) => new Promise((resolver, rechazar) => {
  const cortar = () => rechazar(new Error("Descarga interrumpida."));
  if (signal?.aborted) cortar();
  signal?.addEventListener("abort", cortar, { once: true });
  promesa.then(resolver, rechazar);
});

/**
 * Pide una imagen validando cada salto: resuelve el host una vez, exige que la dirección sea pública, fija la
 * conexión a esa dirección y repite lo mismo con cada redirección en lugar de dejar que el cliente las siga solo.
 */
async function pedirImagenValidada(urlInicial, { resolverFn, pedirImagenFn, signal, maximo }) {
  let actual = new URL(urlInicial);
  for (let saltos = 0; ; saltos++) {
    const direcciones = await hastaAbortar(direccionesPublicasDe(actual, resolverFn), signal);
    const resp = await pedirImagenFn(actual.toString(), { direcciones, signal, ...(maximo ? { maximo } : {}) });
    const destino = ESTADOS_REDIRECCION.has(resp.status) ? resp.headers?.get?.("location") : null;
    if (!destino) return resp;
    if (saltos >= MAX_REDIRECCIONES_IMAGEN) throw new ImagenRechazadaError("redirecciones");
    try {
      actual = new URL(destino, actual);
    } catch {
      throw new ImagenRechazadaError("no-permitida");
    }
  }
}

function crearClienteNotion({ token, fetchFn, esperarFn, apiBase }) {
  let solicitudes = 0;

  async function pedirJson(ruta, { method = "GET", body } = {}) {
    const url = `${apiBase}${ruta}`;
    for (let intento = 0; intento <= 2; intento++) {
      solicitudes += 1;
      if (solicitudes > LIMITES.maxSolicitudes) {
        throw new Error(`Se superó el límite de seguridad de ${LIMITES.maxSolicitudes} solicitudes a Notion.`);
      }

      let res;
      try {
        res = await fetchFn(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            "Notion-Version": NOTION_VERSION,
            "User-Agent": "docs-site-lab-notion-importer",
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      } catch (err) {
        const msg = ocultarSecretos(err instanceof Error ? err.message : String(err), token);
        throw new Error(`Error de red al consultar Notion: ${limpiarLinea(msg, 240)}`);
      }

      if (res.status === 429 && intento < 2) {
        const ra = Number(res.headers?.get?.("retry-after"));
        const esperaMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5000) : 500 * (intento + 1);
        await esperarFn(esperaMs);
        continue;
      }

      if (!res.ok) {
        let detalle = "";
        try {
          const txt = await res.text();
          const parsed = JSON.parse(txt);
          detalle = parsed?.message ? `: ${limpiarLinea(ocultarSecretos(parsed.message, token), 200)}` : "";
        } catch {}
        if (res.status === 401) throw new Error("Token de Notion inválido o revocado (401). Verifica NOTION_TOKEN.");
        if (res.status === 403) throw new Error(`Permisos insuficientes en Notion (403)${detalle || ". Comparte la página con tu integración."}`);
        if (res.status === 404) throw new Error(`No se encontró el recurso en Notion (404)${detalle || "."}`);
        throw new Error(`Error HTTP ${res.status} de Notion${detalle}`);
      }

      try {
        return await res.json();
      } catch {
        throw new Error("La respuesta de Notion no es un JSON válido.");
      }
    }
    throw new Error("Notion rechazó la petición tras reintentar por límite de tasa (429).");
  }

  async function listarBloques(blockId) {
    const todos = [];
    let cursor = null;
    const cursoresVistos = new Set();

    while (true) {
      const qs = cursor ? `?page_size=100&start_cursor=${encodeURIComponent(cursor)}` : "?page_size=100";
      const data = await pedirJson(`/blocks/${blockId}/children${qs}`);
      const lote = Array.isArray(data?.results) ? data.results : [];
      for (const b of lote) {
        todos.push(b);
        if (todos.length >= LIMITES.maxBloquesPorPagina) return todos;
      }
      if (!data?.has_more || !data?.next_cursor) break;
      if (cursoresVistos.has(data.next_cursor)) {
        throw new Error("Paginación cíclica detectada en bloques de Notion.");
      }
      cursoresVistos.add(data.next_cursor);
      cursor = data.next_cursor;
    }
    return todos;
  }

  async function obtenerBloquesRecursivo(blockId, ancestros = new Set(), profundidadBloque = 0) {
    if (profundidadBloque > LIMITES.maxProfundidadBloques) return [];
    const bloques = await listarBloques(blockId);
    for (const b of bloques) {
      if (!b || !b.has_children) continue;
      if (b.type === "child_page" || b.type === "child_database") continue;
      const fuenteId =
        b.type === "synced_block" && b.synced_block?.synced_from?.block_id
          ? parsearIdNotion(b.synced_block.synced_from.block_id) ?? b.synced_block.synced_from.block_id
          : parsearIdNotion(b.id) ?? b.id;
      if (!fuenteId || ancestros.has(fuenteId)) continue;
      const siguientesAncestros = new Set(ancestros);
      siguientesAncestros.add(fuenteId);
      b.children = await obtenerBloquesRecursivo(fuenteId, siguientesAncestros, profundidadBloque + 1);
    }
    return bloques;
  }

  async function consultarDbPaginada(dbId) {
    const db = await pedirJson(`/databases/${dbId}`);
    const paginas = [];
    let cursor = null;
    let truncada = false;
    const cursoresVistos = new Set();

    while (true) {
      const body = cursor ? { page_size: 100, start_cursor: cursor } : { page_size: 100 };
      const data = await pedirJson(`/databases/${dbId}/query`, { method: "POST", body });
      const lote = Array.isArray(data?.results) ? data.results : [];
      paginas.push(...lote);
      if (!data?.has_more || !data?.next_cursor) break;
      if (paginas.length >= LIMITES.maxPaginas) {
        truncada = true;
        break;
      }
      if (cursoresVistos.has(data.next_cursor)) {
        throw new Error("Paginación cíclica detectada en base de datos de Notion.");
      }
      cursoresVistos.add(data.next_cursor);
      cursor = data.next_cursor;
    }
    return { db, paginas, truncada };
  }

  return {
    obtenerPagina: (id) => pedirJson(`/pages/${id}`),
    obtenerBloquesRecursivo,
    consultarDbPaginada,
  };
}

const AVISO_TOPE_ZIP = "Se alcanzó el límite de 100 MB del archivo .zip; algunas imágenes quedaron con enlace externo.";

function escribirArchivoEnDirectorio(salidaDir, archivo) {
  const raizAbs = resolve(salidaDir);
  const prefijo = raizAbs.endsWith(sep) ? raizAbs : raizAbs + sep;
  const destino = resolve(raizAbs, archivo.ruta);
  if (!destino.startsWith(prefijo)) {
    throw new Error(`Se bloqueó una escritura fuera del directorio de salida: ${archivo.ruta}`);
  }
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(destino, archivo.bytes);
  return destino;
}

function escribirArchivosEnDirectorio(salidaDir, archivos) {
  mkdirSync(resolve(salidaDir), { recursive: true });
  return archivos.map((archivo) => escribirArchivoEnDirectorio(salidaDir, archivo));
}

/**
 * Exporta páginas y/o bases de datos de Notion a Markdown y/o un `.zip` compatible con hardware.
 */
export async function exportarNotion(opciones = {}) {
  const token = typeof opciones.token === "string" ? opciones.token.trim() : "";
  if (!token) {
    throw new Error("Falta NOTION_TOKEN en las variables de entorno.");
  }

  const entradasPaginas = (Array.isArray(opciones.paginas) ? opciones.paginas : []).filter(Boolean);
  const entradasDbs = (Array.isArray(opciones.dbs) ? opciones.dbs : []).filter(Boolean);
  if (!entradasPaginas.length && !entradasDbs.length) {
    throw new Error("Debes indicar al menos una página (--pagina) o base de datos (--db).");
  }

  const fetchFn = opciones.fetchFn ?? globalThis.fetch;
  if (typeof fetchFn !== "function") throw new Error("fetch no está disponible en este entorno.");
  const esperarFn = opciones.esperarFn ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const apiBase = String(opciones.apiBase ?? NOTION_API_BASE).replace(/\/+$/, "");
  // Las imágenes no pasan por fetchFn: se resuelve el host y se pide con el socket fijado a la dirección validada.
  const resolverFn = opciones.resolverFn ?? ((nombre) => dns.promises.lookup(nombre, { all: true }));
  const pedirImagenFn = opciones.pedirImagenFn ?? pedirImagenFijada;

  const maxProfundidad = Math.min(
    LIMITES.maxProfundidad,
    Math.max(0, Number.isInteger(opciones.maxProfundidad) ? opciones.maxProfundidad : LIMITES.profundidadPorDefecto),
  );
  const maxPaginas = Math.min(
    LIMITES.maxPaginas,
    Math.max(1, Number.isInteger(opciones.maxPaginas) ? opciones.maxPaginas : LIMITES.paginasPorDefecto),
  );
  const seco = Boolean(opciones.seco);
  const descargarImagenes = opciones.descargarImagenes !== undefined ? Boolean(opciones.descargarImagenes) : !seco;

  const descargarArchivos = !seco && opciones.descargarArchivos !== false;
  const plazoDescarga = opciones.plazoDescargaMs ?? PLAZO_DESCARGA_MS;

  const cliente = crearClienteNotion({ token, fetchFn, esperarFn, apiBase });
  const avisos = [];
  const paginasVisitadas = new Set();
  const rutasUsadas = new Set();
  const registros = [];
  const bases = [];

  async function procesarPagina(pageOrId, { carpetaPadre = "", profundidad = 0, base = null } = {}) {
    if (registros.length >= maxPaginas) {
      avisos.push(`Se alcanzó el límite de ${maxPaginas} páginas; algunas subpáginas se omitieron.`);
      return;
    }

    const idNorm = typeof pageOrId === "string" ? parsearIdNotion(pageOrId) : parsearIdNotion(pageOrId?.id);
    if (!idNorm) throw new Error("Identificador o URL de página de Notion inválido.");
    if (paginasVisitadas.has(idNorm)) {
      // Ya se exportó como página suelta: solo falta decir de qué base es, para que enlace su CSV.
      const previa = base && registros.find((r) => r.id === idNorm);
      if (previa) previa.base ??= base;
      return;
    }
    paginasVisitadas.add(idNorm);

    const page = typeof pageOrId === "string" ? await cliente.obtenerPagina(idNorm) : pageOrId;
    if (page?.archived || page?.in_trash) {
      avisos.push(`Se omitió la página archivada o en papelera (${idNorm}).`);
      return;
    }

    const titulo = extraerTituloPagina(page);
    const slug = sanitizarSlug(titulo, `pagina-${idNorm.slice(0, 8)}`);
    const ruta = asignarRutaUnica(carpetaPadre, slug, rutasUsadas);
    const bloques = await cliente.obtenerBloquesRecursivo(idNorm);
    const origen = extraerUrlPagina(page, idNorm);

    registros.push({ id: idNorm, page, titulo, ruta, origen, bloques, base });

    if (profundidad < maxProfundidad) {
      const carpetaHijos = ruta.replace(/\.md$/, "");
      for (const b of recolectarChildPages(bloques)) {
        const hijoId = parsearIdNotion(b.id);
        if (hijoId && !paginasVisitadas.has(hijoId)) {
          await procesarPagina(hijoId, { carpetaPadre: carpetaHijos, profundidad: profundidad + 1 });
        }
      }
    }
  }

  for (const entrada of entradasPaginas) {
    const id = parsearIdNotion(entrada);
    if (!id) throw new Error(`ID o URL de página de Notion inválido.`);
    await procesarPagina(id, { carpetaPadre: "", profundidad: 0 });
  }

  for (const entrada of entradasDbs) {
    const dbId = parsearIdNotion(entrada);
    if (!dbId) throw new Error(`ID o URL de base de datos de Notion inválido.`);
    const { db, paginas, truncada } = await cliente.consultarDbPaginada(dbId);
    const tituloDb = limpiarLinea(textoPlanoRichText(db?.title), 120) || "base-de-datos";
    const carpetaDb = sanitizarSlug(tituloDb, `db-${dbId.slice(0, 8)}`);
    const base = { id: dbId, titulo: tituloDb, db, filas: paginas.filter((p) => !p?.archived && !p?.in_trash), ruta: asignarRutaUnica("", carpetaDb, rutasUsadas, "csv") };
    bases.push(base);
    if (truncada) avisos.push(`La base «${tituloDb}» tiene más de ${LIMITES.maxPaginas} filas: el CSV solo lleva las primeras ${paginas.length}.`);
    for (const fila of paginas) {
      if (registros.length >= maxPaginas) {
        avisos.push(`Se alcanzó el límite de ${maxPaginas} páginas al recorrer la base de datos.`);
        break;
      }
      await procesarPagina(fila, { carpetaPadre: carpetaDb, profundidad: 0, base });
    }
  }

  const rutasPorId = new Map([...bases, ...registros].map((r) => [r.id, r.ruta]));
  const titulosPorId = new Map(registros.map((r) => [r.id, r.titulo]));
  const csvs = bases.map((b) => ({ ruta: b.ruta, tipo: "csv", bytes: textoABytes(csvDeBase(b.db, b.filas, titulosPorId)) }));
  const sinConocer = new Set();
  for (const { page } of [...registros, ...bases.flatMap((b) => b.filas.map((page) => ({ page })))]) {
    for (const [nombre, prop] of Object.entries(page?.properties ?? {})) if (prop && valorPropiedad(prop) === null) sinConocer.add(limpiarLinea(nombre, 60));
  }
  if (sinConocer.size) avisos.push(`No se pudo leer el valor de estas propiedades: ${[...sinConocer].join(", ")}.`);
  for (const r of registros) {
    for (const b of recolectarBasesIncluidas(r.bloques)) {
      if (rutasPorId.has(parsearIdNotion(b.id))) continue;
      avisos.push(`La base «${limpiarLinea(b.child_database?.title, 120) || "sin título"}» de «${r.titulo}» no se exportó: añade --db ${parsearIdNotion(b.id)}.`);
    }
  }
  // Lo que va bajo el título: propiedades, enlace al CSV de su base y bloques.
  const cuerpoDe = (r, mapas) => {
    const ctx = { rutaActual: r.ruta, rutasPorId, titulosPorId, origen: r.origen, ...mapas };
    const base = r.base ? `Base de datos: [${escaparTextoEnlace(r.base.titulo)} (CSV)](${escaparDestinoEnlace(resolverDestinoPagina(r.base.id, ctx))})` : "";
    return [tablaPropiedades(r.page, ctx), base, bloquesAMarkdown(r.bloques, ctx)].filter(Boolean).join("\n\n");
  };
  const imagenesPorUrl = new Map();
  const imagenes = [];
  const escritos = [];
  // Sin .zip, con --salida y fuera de modo seco, cada imagen va a disco al descargarla y no se queda en memoria.
  const escribirImagenAlDescargar = Boolean(opciones.salidaDir) && !opciones.rutaZip && !seco;
  // Con .zip, el tope total cuenta imágenes y páginas: se reserva lo que ocuparán las páginas (con margen).
  let bytesImagenes = 0;
  let reservaPaginas = 0;
  if (opciones.rutaZip) {
    for (const r of registros) reservaPaginas += textoABytes(cuerpoDe(r, {})).length + 2048;
    for (const c of csvs) reservaPaginas += c.bytes.length;
  }
  const cabeImagen = (n) => !opciones.rutaZip || bytesImagenes + n + reservaPaginas <= LIMITES.totalZip;
  let topeAlcanzado = false;

  if (descargarImagenes) {
    for (const r of registros) {
      if (topeAlcanzado) break;
      const urls = recolectarUrlsImagenes(r.bloques);
      for (const rawUrl of urls) {
        if (imagenesPorUrl.has(rawUrl)) continue;
        const segura = validarUrlSegura(rawUrl);
        if (!segura) {
          avisos.push(`Se omitió una imagen que apunta a una dirección interna o no permitida en «${r.titulo}».`);
          continue;
        }
        if (imagenes.length + registros.length + csvs.length >= LIMITES.entradasZip && opciones.rutaZip) {
          avisos.push("Se alcanzó el límite de entradas para el archivo .zip; algunas imágenes quedaron con enlace externo.");
          break;
        }
        const descarga = new AbortController();
        const reloj = setTimeout(() => descarga.abort(), plazoDescarga);
        try {
          // Nunca enviar Authorization ni cabeceras de Notion al descargar imágenes externas / S3.
          const resp = await pedirImagenValidada(segura, { resolverFn, pedirImagenFn, signal: descarga.signal });
          if (!resp.ok) {
            avisos.push(`No se pudo descargar la imagen (${resp.status}) en «${r.titulo}».`);
            continue;
          }
          const contentLength = Number(resp.headers?.get?.("content-length") ?? 0);
          if (Number.isFinite(contentLength) && contentLength > LIMITES.imagen) {
            avisos.push(`Se omitió una imagen mayor a 10 MB en «${r.titulo}».`);
            continue;
          }
          if (Number.isFinite(contentLength) && contentLength > 0 && !cabeImagen(contentLength)) {
            avisos.push(AVISO_TOPE_ZIP);
            topeAlcanzado = true;
            break;
          }
          const ext = extensionImagenDe(resp.headers?.get?.("content-type"), segura);
          if (!ext) {
            avisos.push(`Se omitió una imagen con formato no admitido en «${r.titulo}».`);
            continue;
          }
          const bytes = new Uint8Array(await resp.arrayBuffer());
          if (!bytes.length || bytes.length > LIMITES.imagen) {
            avisos.push(`Se omitió una imagen vacía o mayor a 10 MB en «${r.titulo}».`);
            continue;
          }
          if (!cabeImagen(bytes.length)) {
            avisos.push(AVISO_TOPE_ZIP);
            topeAlcanzado = true;
            break;
          }
          const nombrePath = new URL(segura).pathname.split("/").pop() || `${r.ruta.replace(/\.md$/, "")}-img`;
          const rutaImg = asignarNombreImagenUnico("imagenes", nombrePath, ext, rutasUsadas);
          // Con --salida se escribe antes de enlazarla: si el disco falla, la página conserva el enlace original.
          let destino = null;
          if (escribirImagenAlDescargar) {
            try {
              destino = escribirArchivoEnDirectorio(opciones.salidaDir, { ruta: rutaImg, bytes });
            } catch {
              avisos.push(`No se pudo guardar una imagen de «${r.titulo}» en la carpeta de salida; la página conserva su enlace original.`);
              continue;
            }
          }
          imagenesPorUrl.set(rawUrl, rutaImg);
          bytesImagenes += bytes.length;
          const imagen = {
            ruta: rutaImg,
            nombre: posix.basename(rutaImg),
            bytes,
            origenUrl: segura,
          };
          if (destino) {
            escritos.push(destino);
            imagen.bytes = new Uint8Array(0);
            imagen.escrita = true;
          }
          imagenes.push(imagen);
        } catch (err) {
          if (err?.code === "IMAGEN_GRANDE") {
            avisos.push(`Se omitió una imagen mayor a 10 MB en «${r.titulo}».`);
          } else if (err instanceof ImagenRechazadaError && err.motivo === "redirecciones") {
            avisos.push(`Se omitió una imagen con más de ${MAX_REDIRECCIONES_IMAGEN} redirecciones en «${r.titulo}».`);
          } else if (err instanceof ImagenRechazadaError) {
            avisos.push(`Se omitió una imagen que apunta a una dirección interna o no permitida en «${r.titulo}».`);
          } else {
            avisos.push(`No se pudo descargar una imagen en «${r.titulo}».`);
          }
        } finally {
          // Suelta las conexiones de esta imagen que hayan quedado sin leer.
          clearTimeout(reloj);
          descarga.abort();
        }
      }
    }
  }

  // PDF y demás archivos: los que guarda Notion y los externos con una extensión que admite el portal. Lo que no se
  // pueda traer queda en `faltantes`, sin su dirección: la de Notion da acceso al archivo a quien la tenga.
  // La extensión sale del nombre y, si no la dice, de la dirección. undefined si el portal no admite ninguna de las dos.
  const tipoDeArchivo = ({ url, nombre }) => {
    const deUrl = URL.canParse(url) ? new URL(url).pathname : "";
    return [nombre, deUrl].map((n) => extension(sanearNombre(n))).find((e) => e && Object.hasOwn(TIPOS, e));
  };
  const archivosPorUrl = new Map();
  const adjuntos = [];
  const faltantes = [];
  const faltan = new Set();
  let bytesAdjuntos = 0;
  // Motivo por el que no se puede guardar, o "" si quedó guardado.
  const traerArchivo = async ({ url, nombre }) => {
    const segura = validarUrlSegura(url);
    if (!segura) return "su dirección no está permitida";
    const ext = tipoDeArchivo({ url: segura, nombre });
    if (!ext) return "el portal no admite este tipo de archivo";
    const maximo = TIPOS[ext].max;
    const grande = `pasa de ${maximo / MB} MB`;
    if (seco) return "";
    // El .zip no puede pasar de 50 MB y estos archivos casi no se comprimen: se cuentan enteros.
    const lleno = (n) => Boolean(opciones.rutaZip) && bytesImagenes + bytesAdjuntos + n + reservaPaginas + MB > LIMITES.zip;
    const sinSitio = "no cabe en el .zip; usa --salida";
    if (opciones.rutaZip && adjuntos.length + imagenes.length + registros.length + csvs.length >= LIMITES.entradasZip) return sinSitio;
    const descarga = new AbortController();
    const reloj = setTimeout(() => descarga.abort(), plazoDescarga);
    try {
      const resp = await pedirImagenValidada(segura, { resolverFn, pedirImagenFn, signal: descarga.signal, maximo });
      if (!resp.ok) return `la descarga respondió ${resp.status}`;
      const declarado = Number(resp.headers?.get?.("content-length")) || 0;
      if (declarado > maximo) return grande;
      if (lleno(declarado)) return sinSitio;
      if (/^text\/html\b/i.test(resp.headers?.get?.("content-type") ?? "")) return "en su lugar llegó una página web";
      const bytes = new Uint8Array(await resp.arrayBuffer());
      if (!bytes.length) return "está vacío";
      if (bytes.length > maximo) return grande;
      if (lleno(bytes.length)) return sinSitio;
      if (ext === "pdf" && !Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(1024, bytes.length)).includes("%PDF-")) return "no es un PDF válido";
      const ruta = asignarNombreImagenUnico("archivos", nombre, ext, rutasUsadas);
      if (opciones.salidaDir && !opciones.rutaZip) {
        escritos.push(escribirArchivoEnDirectorio(opciones.salidaDir, { ruta, bytes }));
        adjuntos.push({ ruta, bytes: new Uint8Array(0), escrita: true });
      } else adjuntos.push({ ruta, bytes });
      bytesAdjuntos += bytes.length;
      archivosPorUrl.set(url, ruta);
      return "";
    } catch (err) {
      if (err?.code === "IMAGEN_GRANDE") return grande;
      if (descarga.signal.aborted) return "la descarga tardó demasiado";
      return err instanceof ImagenRechazadaError ? "su dirección no está permitida" : "falló la descarga o el guardado";
    } finally {
      clearTimeout(reloj);
      descarga.abort();
    }
  };
  for (const r of registros) {
    for (const archivo of recolectarArchivos(r.page, r.bloques)) {
      if (archivosPorUrl.has(archivo.url) || faltan.has(archivo.url)) continue;
      // Un enlace a una web o a un tipo que el portal no guarda no es un archivo que falte: sigue como enlace.
      if (!archivo.alojado && !tipoDeArchivo(archivo)) continue;
      const motivo = descargarArchivos || seco ? await traerArchivo(archivo) : "no se pidió descargarlo";
      if (!motivo) continue;
      faltan.add(archivo.url);
      faltantes.push({ pagina: r.titulo, nombre: archivo.nombre, motivo });
    }
  }

  const paginasFinales = [];
  const archivos = [];

  for (const r of registros) {
    const fm = generarFrontmatterNotion({
      title: r.titulo,
      description: extraerDescripcionPagina(r.page, r.bloques),
      origen: r.origen,
    });
    const h1 = `# ${limpiarLinea(r.titulo, 200) || "Sin título"}`;
    const cuerpo = cuerpoDe(r, { imagenesPorUrl, archivosPorUrl });
    const md = cuerpo ? `${fm}\n\n${h1}\n\n${cuerpo}\n` : `${fm}\n\n${h1}\n`;
    const bytes = textoABytes(md);
    if (opciones.rutaZip && bytes.length > LIMITES.md) {
      avisos.push(`La página «${r.ruta}» supera 200 KB y el importador de hardware la omitirá.`);
    }
    paginasFinales.push({
      id: r.id,
      titulo: r.titulo,
      ruta: r.ruta,
      origen: r.origen,
      md,
    });
    archivos.push({ ruta: r.ruta, tipo: "md", bytes });
  }

  archivos.push(...csvs);
  for (const img of imagenes) {
    if (img.escrita) continue;
    archivos.push({ ruta: img.ruta, tipo: "imagen", bytes: img.bytes });
  }

  for (const a of adjuntos) if (!a.escrita) archivos.push({ ruta: a.ruta, tipo: "archivo", bytes: a.bytes });

  if (opciones.rutaZip && paginasFinales.length > LIMITES.paginasHardware) {
    avisos.push(
      `Se exportaron ${paginasFinales.length} páginas; el importador de hardware admite como máximo ${LIMITES.paginasHardware} por lote.`,
    );
  }

  let zipBytes = null;
  if (opciones.rutaZip) {
    zipBytes = construirZip(archivos);
  }

  if (!seco) {
    if (opciones.salidaDir) {
      escritos.push(...escribirArchivosEnDirectorio(opciones.salidaDir, archivos));
    }
    if (opciones.rutaZip && zipBytes) {
      const zipAbs = resolve(opciones.rutaZip);
      mkdirSync(dirname(zipAbs), { recursive: true });
      writeFileSync(zipAbs, zipBytes);
      escritos.push(zipAbs);
    }
  }

  return {
    paginas: paginasFinales,
    imagenes,
    adjuntos,
    faltantes,
    archivos,
    avisos,
    zipBytes,
    escritos,
    seco,
  };
}

function parsearArgumentos(argv) {
  for (const arg of argv) {
    if (arg === "--token" || arg === "-t" || arg.startsWith("--token=") || TOKEN_NOTION_ARG_RE.test(arg)) {
      throw new Error("El token no se debe pasar como argumento. Configura NOTION_TOKEN en el entorno.");
    }
  }

  const opts = {
    paginas: [],
    dbs: [],
    salidaDir: null,
    rutaZip: null,
    seco: false,
    descargarImagenes: true,
    descargarArchivos: true,
    profundidad: LIMITES.profundidadPorDefecto,
    ayuda: false,
  };

  const CON_VALOR = new Set(["--pagina", "--db", "--salida", "--zip", "--profundidad"]);
  const asignarOpcion = (clave, val) => {
    if (clave === "--pagina") opts.paginas.push(val);
    else if (clave === "--db") opts.dbs.push(val);
    else if (clave === "--salida") opts.salidaDir = val;
    else if (clave === "--zip") opts.rutaZip = val;
    else if (clave === "--profundidad") {
      const n = Number(val);
      if (!Number.isInteger(n) || n < 1 || n > LIMITES.maxProfundidad) {
        throw new Error(`--profundidad debe ser un entero entre 1 y ${LIMITES.maxProfundidad}.`);
      }
      opts.profundidad = n;
    }
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h" || a === "ayuda") {
      opts.ayuda = true;
      continue;
    }
    if (a === "--seco") {
      opts.seco = true;
      continue;
    }
    if (a === "--sin-imagenes") {
      opts.descargarImagenes = false;
      continue;
    }
    if (a === "--sin-archivos") {
      opts.descargarArchivos = false;
      continue;
    }
    const eq = a.indexOf("=");
    if (eq > 0 && CON_VALOR.has(a.slice(0, eq))) {
      const clave = a.slice(0, eq);
      const val = a.slice(eq + 1);
      if (!val) throw new Error(`La opción ${clave} requiere un valor.`);
      asignarOpcion(clave, val);
      continue;
    }
    if (CON_VALOR.has(a)) {
      const val = argv[i + 1];
      if (val === undefined || val.startsWith("--")) {
        throw new Error(`La opción ${a} requiere un valor.`);
      }
      i += 1;
      asignarOpcion(a, val);
      continue;
    }
    throw new Error(`Argumento u opción no reconocida: ${limpiarLinea(a, 40)}`);
  }

  return opts;
}

/**
 * Punto de entrada CLI con entorno, fetch y flujos de salida inyectables para pruebas.
 */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const env = deps.env ?? process.env;
  const stdout = deps.stdout ?? ((s) => process.stdout.write(`${s}\n`));
  const stderr = deps.stderr ?? ((s) => process.stderr.write(`${s}\n`));
  const token = typeof env?.NOTION_TOKEN === "string" ? env.NOTION_TOKEN.trim() : "";

  let opts;
  try {
    opts = parsearArgumentos(argv);
  } catch (err) {
    stderr(ocultarSecretos(err instanceof Error ? err.message : String(err), token));
    return 1;
  }

  if (opts.ayuda) {
    stdout(AYUDA);
    return 0;
  }

  if (!opts.paginas.length && !opts.dbs.length) {
    stderr("Debes especificar al menos --pagina <id|url> o --db <id|url>. Usa --help para ver el uso.");
    return 1;
  }

  if (!opts.seco && !opts.salidaDir && !opts.rutaZip) {
    stderr("Debes indicar --salida <dir> y/o --zip <archivo.zip> (o --seco para simular).");
    return 1;
  }

  if (!token) {
    stderr("Falta NOTION_TOKEN en las variables de entorno. Exporta NOTION_TOKEN antes de ejecutar.");
    return 1;
  }

  try {
    const res = await exportarNotion({
      paginas: opts.paginas,
      dbs: opts.dbs,
      token,
      salidaDir: opts.salidaDir,
      rutaZip: opts.rutaZip,
      seco: opts.seco,
      descargarImagenes: opts.descargarImagenes,
      descargarArchivos: opts.descargarArchivos,
      maxProfundidad: opts.profundidad,
      fetchFn: deps.fetchFn ?? globalThis.fetch,
      esperarFn: deps.esperarFn,
      apiBase: deps.apiBase,
      resolverFn: deps.resolverFn,
      pedirImagenFn: deps.pedirImagenFn,
    });

    const prefijo = res.seco ? "[seco] " : "";
    stdout(`${prefijo}Exportadas ${res.paginas.length} página(s) y ${res.imagenes.length} imagen(es).`);
    const csvs = res.archivos.filter((a) => a.tipo === "csv");
    if (csvs.length) stdout(`${prefijo}Bases de datos en CSV: ${csvs.map((c) => c.ruta).join(", ")}.`);
    if (res.adjuntos.length) stdout(`${prefijo}Descargados ${res.adjuntos.length} archivo(s) en archivos/.`);
    for (const p of res.paginas) stdout(`${prefijo}  - ${p.ruta} (${p.titulo})`);
    for (const aviso of res.avisos) stderr(`Aviso: ${ocultarSecretos(aviso, token)}`);
    if (res.faltantes.length) {
      stderr(`Faltan ${res.faltantes.length} archivo(s). Descárgalos a mano desde Notion:`);
      for (const f of res.faltantes) stderr(ocultarSecretos(`  - «${f.nombre}» en «${f.pagina}»: ${f.motivo}`, token));
    }
    return 0;
  } catch (err) {
    const msg = ocultarSecretos(err instanceof Error ? err.message : String(err), token);
    stderr(`Error al importar desde Notion: ${msg}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const code = await main();
  if (code) process.exit(code);
}
