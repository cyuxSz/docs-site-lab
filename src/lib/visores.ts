// Visores de hardware (D1a): lógica pura de los bloques ```pdf, ```kicad, ```modelo y ```bom, sin dependencias (la usan el navegador, el renderizador y los tests).
//   ```pdf                            ```bom
//   archivo: <uuid>                   referencia,descripcion,cantidad[,costo_unitario][,proveedor][,enlace][,otras…]
//   titulo: Manual (opcional)         R1,Resistencia 10k,10,0.0032
//   ```                               ```
// ```kicad y ```modelo admiten además `revision` y `estado` (en uso, rota, repuesto, obsoleta).
import { limpiarTitulo, MAX_TITULO } from "./diagramas.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Líneas «clave: valor» de un bloque, o null si hay una clave desconocida, repetida o una línea sin clave.
function leerClaves(cuerpo: string, claves: Set<string>): Map<string, string> | null {
  const vistas = new Map<string, string>();
  for (const cruda of String(cuerpo ?? "").split(/\r\n|\r|\n/)) {
    const linea = cruda.trim();
    if (!linea) continue;
    const i = linea.indexOf(":");
    if (i < 1) return null;
    const clave = linea.slice(0, i).trim();
    if (!claves.has(clave) || vistas.has(clave)) return null;
    vistas.set(clave, linea.slice(i + 1).trim());
  }
  return vistas;
}

// ---------- Estado de una pieza (KiCad y modelo 3D) ----------
export const ESTADOS_PIEZA = ["en uso", "rota", "repuesto", "obsoleta"] as const;
export type EstadoPieza = (typeof ESTADOS_PIEZA)[number];
export const ETIQUETAS_PIEZA: Record<EstadoPieza, string> = { "en uso": "En uso", rota: "Rota", repuesto: "Repuesto", obsoleta: "Obsoleta" };
export const MAX_REVISION = 40;
// Las dos claves son opcionales: solo aparecen en los datos si el bloque las trae con valor.
export interface DatosPieza {
  revision?: string;
  estado?: EstadoPieza;
}

const estadoPieza = (v: string): EstadoPieza | null => ESTADOS_PIEZA.find((e) => e === v.toLowerCase().replace(/[\s_-]+/g, " ").trim()) ?? null;

// null: el bloque trae un estado desconocido o una revisión demasiado larga (se muestra como código, sin perder nada).
function leerPieza(vistas: Map<string, string>): DatosPieza | null {
  const datos: DatosPieza = {};
  const revision = vistas.get("revision") ?? "";
  if (revision.length > MAX_REVISION) return null;
  if (revision) datos.revision = revision;
  const texto = vistas.get("estado") ?? "";
  if (texto) {
    const estado = estadoPieza(texto);
    if (!estado) return null;
    datos.estado = estado;
  }
  return datos;
}

const limpiarRevision = (v: unknown): string => limpiarTitulo(String(v ?? "")).slice(0, MAX_REVISION).trim();
function lineasPieza(d: { revision?: string; estado?: string }): string {
  const revision = limpiarRevision(d.revision);
  const estado = d.estado ? estadoPieza(String(d.estado)) : null;
  if (d.estado && !estado) throw new Error("Estado de pieza no válido");
  return `${revision ? `revision: ${revision}\n` : ""}${estado ? `estado: ${estado}\n` : ""}`;
}

// Cambia solo las líneas `revision` y `estado` del cuerpo de un bloque; las demás quedan como estaban. Vacío quita la línea.
export function cambiarPieza(cuerpo: string, d: { revision: string; estado: string }): string {
  const nuevas = lineasPieza(d).split("\n").filter(Boolean);
  const otras = String(cuerpo ?? "").split("\n").filter((l) => !/^\s*(revision|estado)\s*:/.test(l));
  while (otras.length && !otras[otras.length - 1].trim()) otras.pop();
  return [...otras, ...nuevas].join("\n");
}

// ---------- PDF ----------
export interface DatosPdf {
  archivo: string;
  titulo: string;
}

const CLAVES_PDF = new Set(["archivo", "titulo"]);

// Cuerpo del bloque -> datos, o null si algo no cuadra (el bloque se muestra entonces como código normal).
export function parsearPdf(cuerpo: string): DatosPdf | null {
  const vistas = leerClaves(cuerpo, CLAVES_PDF);
  return vistas && archivoYTitulo(vistas);
}
function archivoYTitulo(vistas: Map<string, string>): DatosPdf | null {
  const archivo = vistas.get("archivo")?.toLowerCase();
  const titulo = vistas.get("titulo") ?? "";
  if (!archivo || !UUID.test(archivo) || titulo.length > MAX_TITULO) return null;
  return { archivo, titulo };
}

export function bloquePdf(d: { archivo: string; titulo?: string }): string {
  const archivo = String(d?.archivo ?? "").toLowerCase();
  if (!UUID.test(archivo)) throw new Error("Identificador de PDF no válido");
  const titulo = limpiarTitulo(d.titulo ?? "");
  return `\`\`\`pdf\narchivo: ${archivo}\n${titulo ? `titulo: ${titulo}\n` : ""}\`\`\`\n`;
}

// ---------- KiCad ----------
export interface DatosKicad extends DatosPieza {
  archivo: string;
  respaldo: string;
  titulo: string;
}

export const MAX_KICAD_VISOR = 20 * 1024 * 1024;
const CLAVES_KICAD = new Set(["archivo", "respaldo", "titulo", "revision", "estado"]);

export function parsearKicad(cuerpo: string): DatosKicad | null {
  const vistas = leerClaves(cuerpo, CLAVES_KICAD);
  const pieza = vistas && leerPieza(vistas);
  if (!vistas || !pieza) return null;
  const archivo = vistas.get("archivo")?.toLowerCase();
  const respaldo = vistas.get("respaldo")?.toLowerCase() ?? "";
  const titulo = vistas.get("titulo") ?? "";
  if (!archivo || !UUID.test(archivo) || titulo.length > MAX_TITULO) return null;
  if (vistas.has("respaldo") && (!UUID.test(respaldo) || respaldo === archivo)) return null;
  return { archivo, respaldo, titulo, ...pieza };
}

export function bloqueKicad(d: { archivo: string; respaldo?: string; titulo?: string; revision?: string; estado?: string }): string {
  const archivo = String(d?.archivo ?? "").toLowerCase();
  const respaldo = String(d?.respaldo ?? "").toLowerCase();
  if (!UUID.test(archivo)) throw new Error("Identificador de archivo de KiCad no válido");
  if (respaldo && !UUID.test(respaldo)) throw new Error("Identificador de respaldo no válido");
  const titulo = limpiarTitulo(d.titulo ?? "");
  return `\`\`\`kicad\narchivo: ${archivo}\n${respaldo ? `respaldo: ${respaldo}\n` : ""}${titulo ? `titulo: ${titulo}\n` : ""}${lineasPieza(d)}\`\`\`\n`;
}

// Esquemático o PCB por el prefijo S-expression, tras quitar BOM y espacios iniciales.
export function tipoKicad(texto: string): "esquematico" | "pcb" | null {
  const t = String(texto ?? "").replace(/^[\uFEFF\s]+/, "");
  if (/^\(kicad_sch(?=[\s()])/.test(t)) return "esquematico";
  if (/^\(kicad_pcb(?=[\s()])/.test(t)) return "pcb";
  return null;
}

type ArchivoLista = { name: string; size: number };
export function archivosKicad(
  lista: ArchivoLista[],
): { ok: true; kicad: ArchivoLista; respaldo?: ArchivoLista } | { ok: false; error: string } {
  const archivos = Array.from(lista ?? []);
  const kicad = archivos.filter((a) => /\.kicad_(sch|pcb)$/i.test(String(a?.name ?? "")));
  const respaldo = archivos.filter((a) => /\.(pdf|svg)$/i.test(String(a?.name ?? "")));
  if (kicad.length !== 1) return { ok: false, error: "Elige exactamente un archivo .kicad_sch o .kicad_pcb" };
  if (respaldo.length > 1) return { ok: false, error: "Como respaldo elige como máximo un PDF o SVG" };
  if (kicad.length + respaldo.length !== archivos.length) return { ok: false, error: "Solo se admiten un .kicad_sch o .kicad_pcb y, opcionalmente, un PDF o SVG de respaldo" };
  return respaldo.length ? { ok: true, kicad: kicad[0], respaldo: respaldo[0] } : { ok: true, kicad: kicad[0] };
}

// ---------- Modelo 3D ----------
// Bloque ```modelo: las claves de ```pdf (archivo, titulo) más revision y estado. El archivo es un STL o un GLB ya subido como adjunto.
export interface DatosModelo extends DatosPieza {
  archivo: string;
  titulo: string;
}

export const MAX_MODELO_VISOR = 20 * 1024 * 1024;
// Tope del chunk JSON de un GLB: por encima no se decodifica ni se parsea.
export const MAX_JSON_GLB = 4 * 1024 * 1024;
// Topes de complejidad: por encima el modelo no se muestra (queda el enlace de descarga). Los triángulos son la suma de todo
// lo que se dibuja; las texturas, el lado mayor de cada imagen y la suma de píxeles de las imágenes distintas.
export const MAX_TRIANGULOS_MODELO = 500_000;
export const MAX_LADO_TEXTURA_MODELO = 4096;
export const MAX_PIXELES_TEXTURAS_MODELO = 4 * 4096 * 4096;
// Presupuesto de memoria de un GLB: suma de los bytes que declaran todos sus accessors (count × componentes × bytes).
export const MAX_BYTES_ACCESSORS_GLB = 64 * 1024 * 1024;

const CLAVES_MODELO = new Set([...CLAVES_PDF, "revision", "estado"]);
export function parsearModelo(cuerpo: string): DatosModelo | null {
  const vistas = leerClaves(cuerpo, CLAVES_MODELO);
  const base = vistas && archivoYTitulo(vistas);
  const pieza = vistas && leerPieza(vistas);
  return base && pieza ? { ...base, ...pieza } : null;
}

export function bloqueModelo(d: { archivo: string; titulo?: string; revision?: string; estado?: string }): string {
  const archivo = String(d?.archivo ?? "").toLowerCase();
  if (!UUID.test(archivo)) throw new Error("Identificador de modelo no válido");
  const titulo = limpiarTitulo(d.titulo ?? "");
  return `\`\`\`modelo\narchivo: ${archivo}\n${titulo ? `titulo: ${titulo}\n` : ""}${lineasPieza(d)}\`\`\`\n`;
}

// Validación previa a la subida desde el menú «Insertar»: un solo .stl o .glb que el visor pueda cargar.
export function archivoModelo(lista: ArchivoLista[]): { ok: true; archivo: ArchivoLista } | { ok: false; error: string } {
  const archivos = Array.from(lista ?? []);
  if (archivos.length !== 1 || !/\.(stl|glb)$/i.test(String(archivos[0]?.name ?? ""))) return { ok: false, error: "Elige exactamente un archivo .stl o .glb" };
  const archivo = archivos[0];
  if (!Number.isFinite(archivo.size) || archivo.size > MAX_MODELO_VISOR) return { ok: false, error: 'El visor muestra modelos de hasta 20 MB. Súbelo con "Adjuntar archivos".' };
  return { ok: true, archivo };
}

const MAGIA_GLB = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"

// Tipo por contenido, no por extensión: magia glTF, STL binario (84 + 50·n bytes exactos) o STL ASCII (empieza por «solid»).
export function tipoModelo(bytes: ArrayBuffer): "glb" | "stl" | null {
  const largo = bytes?.byteLength ?? 0;
  if (largo < 5) return null;
  const v = new DataView(bytes);
  if (v.getUint32(0, true) === MAGIA_GLB) return "glb";
  if (largo >= 84 && 84 + 50 * v.getUint32(80, true) === largo) return "stl";
  const inicio = new TextDecoder().decode(new Uint8Array(bytes, 0, Math.min(largo, 512))).replace(/^[﻿\s]+/, "");
  return /^solid(?:\s|$)/.test(inicio) ? "stl" : null;
}

const COMPRESION_GLB = new Set(["KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_meshopt_compression", "KHR_texture_basisu"]);
// Las dos tablas de glTF 2 (las mismas que usa GLTFLoader). Map, para que «constructor» o «__proto__» no pasen por válidos.
const COMPONENTES_ACCESSOR = new Map<unknown, number>([["SCALAR", 1], ["VEC2", 2], ["VEC3", 3], ["VEC4", 4], ["MAT2", 4], ["MAT3", 9], ["MAT4", 16]]);
const BYTES_COMPONENTE = new Map<unknown, number>([[5120, 1], [5121, 1], [5122, 2], [5123, 2], [5125, 4], [5126, 4]]);
export type InspeccionGlb = { ok: true } | { ok: false; motivo: "formato" | "externo" | "comprimido" | "complejo" };

// Un GLB es contenido no confiable: se revisa antes de dárselo a GLTFLoader. Debe ser glTF 2 autocontenido (ninguna uri en
// buffers ni images: una relativa haría un GET con cookies al portal) y sin compresión que necesite decodificadores aparte.
export function inspeccionarGlb(bytes: ArrayBuffer): InspeccionGlb {
  const formato: InspeccionGlb = { ok: false, motivo: "formato" };
  const largo = bytes?.byteLength ?? 0;
  if (largo < 20) return formato;
  const v = new DataView(bytes);
  if (v.getUint32(0, true) !== MAGIA_GLB || v.getUint32(4, true) !== 2 || v.getUint32(8, true) !== largo) return formato;
  const largoJson = v.getUint32(12, true);
  if (v.getUint32(16, true) !== CHUNK_JSON || largoJson > MAX_JSON_GLB || 20 + largoJson > largo) return formato;
  // GLTFLoader recorre todos los chunks y se queda con el último JSON: aquí se admite uno solo, el primero, y el resto
  // (BIN o desconocidos) tiene que cubrir exactamente el archivo.
  for (let o = 20 + largoJson; o < largo; ) {
    if (largo - o < 8) return formato;
    const largoChunk = v.getUint32(o, true);
    if (v.getUint32(o + 4, true) === CHUNK_JSON || largoChunk > largo - o - 8) return formato;
    o += 8 + largoChunk;
  }
  let json: any;
  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes, 20, largoJson)));
  } catch {
    return formato;
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) return formato;
  for (const clave of ["buffers", "images", "extensionsUsed", "extensionsRequired"]) {
    if (json[clave] !== undefined && !Array.isArray(json[clave])) return formato;
  }
  for (const clave of ["buffers", "images"]) {
    for (const x of json[clave] ?? []) {
      if (!x || typeof x !== "object") return formato;
      if ("uri" in x) return { ok: false, motivo: "externo" };
    }
  }
  for (const clave of ["extensionsUsed", "extensionsRequired"]) {
    if ((json[clave] ?? []).some((e: unknown) => COMPRESION_GLB.has(e as string))) return { ok: false, motivo: "comprimido" };
  }
  // Tamaño declarado, lo último: GLTFLoader reserva `count` elementos por accessor (sin bufferView, un arreglo a ceros; si es
  // disperso, una copia), así que un JSON de pocos bytes puede pedir gigas antes de que se pueda medir nada. Dos topes: los
  // elementos de cada accessor y los bytes de todos juntos. Se recorren todos antes de decidir: uno mal formado gana.
  if (json.accessors !== undefined && !Array.isArray(json.accessors)) return formato;
  let complejo = false;
  let declarados = 0;
  for (const a of json.accessors ?? []) {
    if (!a || typeof a !== "object" || Array.isArray(a) || !Number.isInteger(a.count) || a.count < 0) return formato;
    const componentes = COMPONENTES_ACCESSOR.get(a.type);
    const porComponente = BYTES_COMPONENTE.get(a.componentType);
    if (componentes === undefined || porComponente === undefined) return formato;
    if (a.count > 3 * MAX_TRIANGULOS_MODELO) complejo = true;
    declarados += a.count * componentes * porComponente;
  }
  if (complejo || !(declarados <= MAX_BYTES_ACCESSORS_GLB)) return { ok: false, motivo: "complejo" };
  return { ok: true };
}

// ---------- BOM ----------
export const MAX_FILAS_BOM = 500;
export const MAX_CELDA_BOM = 200;
// La tabla es rectangular: unas pocas comas en una fila ensanchan todas las demás. Estos topes evitan que un CSV pequeño
// se convierta en millones de celdas en el navegador o en el Worker.
export const MAX_COLUMNAS_BOM = 100;
export const MAX_CELDAS_BOM = 20_000;
// Tope de todas las listas de una página juntas, en celdas ya dibujadas (celdasTablaBom): siempre cabe una lista en el límite.
export const MAX_CELDAS_BOM_PAGINA = 40_000;
export const MAX_BOM_BYTES = 64 * 1024;
const MAX_CANTIDAD = 1_000_000;

export interface FilaBom {
  referencia: string;
  descripcion: string;
  cantidad: number;
  // null: la fila no trae costo.
  costoUnitario: number | null;
  subtotal: number | null;
  proveedor?: string;
  enlace?: string;
  // Celdas de las columnas adicionales, en el orden de Bom.extras.
  extras?: string[];
}
export interface Bom {
  filas: FilaBom[];
  // costo: suma de lo que se conoce; si sinCosto > 0 el total está incompleto.
  totales: { cantidad: number; costo: number };
  opcionales: { proveedor: boolean; enlace: boolean };
  sinCosto: number;
  // Cabeceras de las columnas adicionales (fabricante, número de parte, huella…), tal como venían.
  extras: string[];
}
export type ResultadoBom = { ok: true; bom: Bom } | { ok: false; error: string };

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
const normalizarCabecera = (s: string) => sinAcentos(s).toLowerCase().replace(/[_\s]+/g, " ").trim();
const limpiarCelda = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();

// Otros nombres de cada columna: los que exporta KiCad y sus traducciones. El nombre propio del portal gana siempre, y
// dentro de cada lista gana el primero; las columnas que sobran se conservan como adicionales. Un «Price» o «Cost» a secas no
// dice si es por unidad: se muestra, pero no se suma. «Precio» sí se toma por unidad, si todas sus celdas son importes.
const ALIAS_BOM: Record<string, string[]> = {
  referencia: ["referencias", "reference", "references", "reference(s)", "ref", "refs", "designator", "designators"],
  descripcion: ["description", "designation", "value", "valor"],
  cantidad: ["qty", "qnty", "quantity", "quantity per pcb", "cant", "cant."],
  "costo unitario": ["precio unitario", "unit cost", "unit price"],
  proveedor: [],
  enlace: [],
};

// CSV (RFC 4180) -> registros. null si una comilla queda sin cerrar.
function leerCsv(texto: string, sep: string): string[][] | null {
  const filas: string[][] = [];
  let fila: string[] = [];
  let campo = "";
  let enComillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (enComillas) {
      if (c === '"') {
        if (texto[i + 1] === '"') {
          campo += '"';
          i++;
        } else enComillas = false;
      } else campo += c;
    } else if (c === '"' && campo === "") enComillas = true;
    else if (c === sep) {
      fila.push(campo);
      campo = "";
    } else if (c === "\r" || c === "\n") {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      fila.push(campo);
      filas.push(fila);
      fila = [];
      campo = "";
    } else campo += c;
  }
  if (enComillas) return null;
  if (campo !== "" || fila.length) {
    fila.push(campo);
    filas.push(fila);
  }
  return filas;
}

// La coma vale como decimal salvo con tres cifras detrás: «1,500» también puede ser mil quinientos.
const COSTO = /^\$?(\d{1,9})(?:\.(\d{1,4})|,(\d{1,2}|\d{4}))?$/;
const fallo = (e: string): { ok: false; error: string } => ({ ok: false, error: e });

function enlaceValido(v: string): boolean {
  if (!/^https?:\/\/[^\s]+$/i.test(v)) return false;
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

// Costo en diezmilésimos (entero), o null.
const costoEntero = (v: string): bigint | null => {
  const m = COSTO.exec(v);
  return m ? BigInt(m[1]) * 10000n + BigInt((m[2] ?? m[3] ?? "").padEnd(4, "0")) : null;
};

// Diezmilésimos -> pesos redondeados a centavos.
const centavos = (diezmilesimas: bigint): number => Number((diezmilesimas + 50n) / 100n) / 100;

// Separador de la cabecera: cuenta ",", ";" y tabulador solo fuera de comillas (misma regla que leerCsv: comillas dobladas, apertura al inicio del campo).
export function detectarSeparador(texto: string): "," | ";" | "\t" {
  let comas = 0;
  let puntos = 0;
  let tabuladores = 0;
  let enComillas = false;
  let inicioCampo = true;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (enComillas) {
      if (c === '"') {
        if (texto[i + 1] === '"') i++;
        else enComillas = false;
      }
      continue;
    }
    if (c === '"' && inicioCampo) {
      enComillas = true;
      inicioCampo = false;
    } else if (c === "\r" || c === "\n") break;
    else if (c === ",") {
      comas++;
      inicioCampo = true;
    } else if (c === ";") {
      puntos++;
      inicioCampo = true;
    } else if (c === "\t") {
      tabuladores++;
      inicioCampo = true;
    } else inicioCampo = false;
  }
  // En un empate gana el tabulador: una coma puede ser parte de un nombre de columna; un tabulador, no.
  if (tabuladores && tabuladores >= Math.max(comas, puntos)) return "\t";
  return puntos > comas ? ";" : ",";
}

export function parsearBom(csv: string): ResultadoBom {
  const texto = String(csv ?? "").replace(/^﻿/, "");
  if (!texto.trim()) return fallo("El CSV está vacío");
  const detectado = detectarSeparador(texto);
  let registros = leerCsv(texto, detectado);
  if (!registros) return fallo("El CSV tiene comillas sin cerrar");
  if (!registros.length) return fallo("El CSV no tiene registros");

  const columnasDe = (cabecera: string[]) => {
    const idx = new Map<string, number>();
    cabecera.forEach((h, i) => {
      const n = normalizarCabecera(h);
      if (!idx.has(n)) idx.set(n, i);
    });
    return (n: string) => [n, ...ALIAS_BOM[n]].map((x) => idx.get(x)).find((i) => i !== undefined);
  };
  let columna = columnasDe(registros[0]);
  let separador = detectado;
  const faltante = () => ["referencia", "descripcion", "cantidad"].find((n) => columna(n) === undefined);
  const falta = faltante();
  // «Ref,<tab>Value,<tab>Qty» empata: si con el separador detectado faltan columnas, vale otro con el que estén todas.
  for (const otro of falta ? ([",", ";", "\t"] as const).filter((s) => s !== detectado) : []) {
    const leidos = leerCsv(texto, otro);
    if (!leidos?.length) continue;
    columna = columnasDe(leidos[0]);
    if (faltante()) continue;
    registros = leidos;
    separador = otro;
    break;
  }
  if (falta && faltante()) return fallo(`Falta la columna obligatoria: ${falta}`);
  const iRef = columna("referencia")!;
  const iDes = columna("descripcion")!;
  const iCan = columna("cantidad")!;
  const iPrecio = registros[0].findIndex((h) => normalizarCabecera(h) === "precio");
  const precios = iPrecio < 0 ? [] : registros.slice(1).map((r) => limpiarCelda(r[iPrecio] ?? "")).filter(Boolean);
  const iCos = columna("costo unitario") ?? (precios.length && precios.every((v) => costoEntero(v) !== null) ? iPrecio : undefined);
  const iPro = columna("proveedor");
  const iEnl = columna("enlace");
  const usadas = [iRef, iDes, iCan, iCos, iPro, iEnl].filter((i): i is number => i !== undefined);
  // Lo demás se conserva: columnas con otro nombre y celdas sin cabecera. Solo se omite una columna sin nombre y sin datos.
  // Se recorren solo las celdas escritas (nunca columnas × registros), y los topes se comprueban antes de crear la tabla.
  const conTexto = new Set<number>();
  let conDatos = 0;
  registros.forEach((r, n) => {
    let vacia = true;
    r.forEach((c, i) => {
      if (!limpiarCelda(c)) return;
      vacia = false;
      conTexto.add(i);
    });
    if (n > 0 && !vacia) conDatos++;
  });
  if (conDatos > MAX_FILAS_BOM) return fallo(`El BOM admite como máximo ${MAX_FILAS_BOM} filas`);
  for (const i of usadas) conTexto.delete(i);
  const iExtras = [...conTexto].sort((a, b) => a - b);
  // El bloque guardado siempre lleva la columna de costo: se cuenta aunque no venga, para que lo importado se pueda volver a leer.
  const columnas = 4 + (iPro === undefined ? 0 : 1) + (iEnl === undefined ? 0 : 1) + iExtras.length;
  if (columnas > MAX_COLUMNAS_BOM) return fallo(`El BOM admite como máximo ${MAX_COLUMNAS_BOM} columnas (tiene ${columnas})`);
  if (columnas * conDatos > MAX_CELDAS_BOM) return fallo(`El BOM es demasiado grande: ${conDatos} filas por ${columnas} columnas (máximo ${MAX_CELDAS_BOM} celdas). Quita columnas o divídelo en varias listas`);
  const extras = iExtras.map((i) => limpiarCelda(registros[0][i] ?? "") || `Columna ${i + 1}`);

  const filas: FilaBom[] = [];
  let totalCantidad = 0;
  let totalCosto = 0n;
  let sinCosto = 0;
  for (let n = 1; n < registros.length; n++) {
    const reg = registros[n];
    if (reg.every((c) => !limpiarCelda(c))) continue; // línea en blanco
    const num = n + 1; // la cabecera es la fila 1
    const celda = (i: number | undefined) => limpiarCelda(i === undefined ? "" : (reg[i] ?? ""));
    for (const i of usadas) if (celda(i).length > MAX_CELDA_BOM) return fallo(`Fila ${num}: una celda supera ${MAX_CELDA_BOM} caracteres`);
    const referencia = celda(iRef);
    if (!referencia) return fallo(`Fila ${num}: referencia vacía`);
    const cantTexto = celda(iCan);
    const cantidad = /^\d{1,7}$/.test(cantTexto) ? Number(cantTexto) : -1;
    if (cantidad < 0 || cantidad > MAX_CANTIDAD) return fallo(`Fila ${num}: cantidad no válida`);
    const costoTexto = celda(iCos);
    const costo = costoTexto ? costoEntero(costoTexto) : null;
    if (/^\$?\d{1,3}(,\d{3})+(\.\d+)?$/.test(costoTexto)) return fallo(`Fila ${num}: costo unitario no válido: «${costoTexto}». Escribe los miles sin coma (1500) y los decimales con punto (1.5)`);
    if (costoTexto && costo === null) return fallo(`Fila ${num}: costo unitario no válido`);
    // «R1,x,2,1,50»: la coma decimal partió el costo en dos celdas y corrió las siguientes.
    if (separador === "," && iCos !== undefined && reg.length === registros[0].length + 1 && /^\$?\d+$/.test(costoTexto) && /^\d{1,2}$/.test(limpiarCelda(reg[iCos + 1] ?? ""))) {
      return fallo(`Fila ${num}: el costo parece llevar coma decimal, y la coma también separa columnas. Escríbelo con punto (1.50) o entre comillas ("1,50")`);
    }
    const enlace = celda(iEnl);
    if (enlace && !enlaceValido(enlace)) return fallo(`Fila ${num}: enlace no válido (solo http o https)`);
    const sub = costo === null ? null : BigInt(cantidad) * costo;
    const fila: FilaBom = { referencia, descripcion: celda(iDes), cantidad, costoUnitario: costo === null ? null : Number(costo) / 10000, subtotal: sub === null ? null : Number(sub) / 10000 };
    if (iPro !== undefined) fila.proveedor = celda(iPro);
    if (iEnl !== undefined) fila.enlace = enlace;
    if (extras.length) fila.extras = iExtras.map((i) => celda(i));
    filas.push(fila);
    totalCantidad += cantidad;
    if (sub === null) sinCosto++;
    else totalCosto += sub;
  }
  if (!filas.length) return fallo(`El BOM necesita entre 1 y ${MAX_FILAS_BOM} filas de datos`);
  return {
    ok: true,
    bom: { filas, totales: { cantidad: totalCantidad, costo: centavos(totalCosto) }, opcionales: { proveedor: iPro !== undefined, enlace: iEnl !== undefined }, sinCosto, extras },
  };
}

// Celdas de la tabla que dibuja hardware-md.ts: las columnas del bloque más Subtotal, y las filas más la cabecera y el total.
export const celdasTablaBom = (bom: Bom): number =>
  (5 + (bom.opcionales.proveedor ? 1 : 0) + (bom.opcionales.enlace ? 1 : 0) + bom.extras.length) * (bom.filas.length + 2);

// Celda del CSV canónico del bloque: entre comillas si hace falta; una celda que empiece por ` o ~ nunca puede cerrar el bloque.
const celdaBloque = (v: string) => (/[",;]|^[`~]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function bloqueBom(bom: Bom): string {
  const { proveedor, enlace } = bom.opcionales;
  const cab = ["referencia", "descripcion", "cantidad", "costo_unitario", ...(proveedor ? ["proveedor"] : []), ...(enlace ? ["enlace"] : []), ...bom.extras.map(celdaBloque)];
  const lineas = [cab.join(",")];
  for (const f of bom.filas) {
    const c = [celdaBloque(f.referencia), celdaBloque(f.descripcion), String(f.cantidad), f.costoUnitario === null ? "" : String(f.costoUnitario)];
    if (proveedor) c.push(celdaBloque(f.proveedor ?? ""));
    if (enlace) c.push(celdaBloque(f.enlace ?? ""));
    bom.extras.forEach((_, i) => c.push(celdaBloque(f.extras?.[i] ?? "")));
    lineas.push(c.join(","));
  }
  return `\`\`\`bom\n${lineas.join("\n")}\n\`\`\`\n`;
}

// Inyección de fórmulas (Excel, LibreOffice, Sheets): un apóstrofo delante si la celda empieza por = + - @ (aunque lleve espacios antes).
export const celdaSegura = (v: string): string => (/^\s*[=+\-@]/.test(v) ? `'${v}` : v);

export function csvBom(bom: Bom): string {
  const { proveedor, enlace } = bom.opcionales;
  const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const texto = (v: string | undefined) => q(celdaSegura(v ?? ""));
  const cab = ["Referencia", "Descripción", "Cantidad", "Costo unitario", ...(proveedor ? ["Proveedor"] : []), ...(enlace ? ["Enlace"] : [])];
  // Las cabeceras adicionales también vienen del archivo: llevan la misma protección contra fórmulas que las celdas.
  const lineas = [[...cab.map(q), ...bom.extras.map(texto)].join(",")];
  for (const f of bom.filas) {
    const c = [texto(f.referencia), texto(f.descripcion), q(String(f.cantidad)), q(f.costoUnitario === null ? "" : String(f.costoUnitario))];
    if (proveedor) c.push(texto(f.proveedor));
    if (enlace) c.push(texto(f.enlace));
    bom.extras.forEach((_, i) => c.push(texto(f.extras?.[i])));
    lineas.push(c.join(","));
  }
  return "﻿" + lineas.map((l) => l + "\r\n").join("");
}

export function nombreCsvBom(slug: string, i: number): string {
  const base = sinAcentos(String(slug ?? ""))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return `bom${base ? `-${base}` : ""}${i > 0 ? `-${i + 1}` : ""}.csv`;
}

const conMiles = (entero: string) => entero.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

// Dos decimales y separador de miles (es-MX).
export function formatoCosto(n: number): string {
  const [e, d] = Math.abs(n).toFixed(2).split(".");
  return `${n < 0 ? "-" : ""}${conMiles(e)}.${d}`;
}
export const formatoCantidad = (n: number): string => conMiles(String(Math.trunc(n)));
// Costo unitario: de 2 a 4 decimales, sin ceros de más.
export function formatoUnitario(n: number): string {
  const [e, d = ""] = n.toFixed(4).split(".");
  return `${conMiles(e)}.${d.replace(/0{1,2}$/, "").padEnd(2, "0")}`;
}

// ---------- Editor ----------
// Inserta el bloque en la posición del cursor separado por líneas en blanco del texto vecino.
export function insertarBloqueTexto(texto: string, cursor: number, bloque: string): { texto: string; cursor: number } {
  const c = Math.max(0, Math.min(cursor, texto.length));
  const antes = texto.slice(0, c);
  const despues = texto.slice(c);
  const prefijo = !antes || antes.endsWith("\n\n") ? "" : antes.endsWith("\n") ? "\n" : "\n\n";
  const sufijo = !despues || despues.startsWith("\n") ? "" : "\n";
  const nuevo = antes + prefijo + bloque + sufijo;
  return { texto: nuevo + despues, cursor: nuevo.length };
}

export const tituloDeArchivo = (nombre: string): string => limpiarTitulo(String(nombre ?? "").replace(/\.[^.]*$/, ""));

export function bomDeArchivo(archivo: { name: string; size: number }, texto: string): ResultadoBom {
  if (!/\.csv$/i.test(String(archivo?.name ?? ""))) return fallo("Solo se admiten archivos .csv");
  const contenido = String(texto ?? "");
  if (!Number.isFinite(archivo.size) || archivo.size > MAX_BOM_BYTES || new TextEncoder().encode(contenido).length > MAX_BOM_BYTES) {
    return fallo(`El archivo es demasiado grande (máximo ${MAX_BOM_BYTES / 1024} KB)`);
  }
  return parsearBom(contenido.replace(/^﻿/, ""));
}
