// Fotos antes de subirlas: las grandes se reducen, se les quita la ubicación y las HEIC pasan a JPG. Todo en el navegador.
// El formato se mira en los bytes, no en el nombre: un «.jpg» del celular puede ser HEIC. Lo que no es una foto (SVG, GIF,
// PDF, planos, imágenes animadas) o no se entiende sale igual que entró. Lo cubre tests/ola6-fotos.test.mjs.

export const LADO_MAXIMO = 2560;
const CALIDAD = 0.9;

export const MENSAJE_HEIC =
  "este navegador no abre fotos HEIC. Guárdala en JPG: en el iPhone, Ajustes > Cámara > Formatos > «Más compatible»; si ya la tienes, ábrela y expórtala como JPG.";
export const MENSAJE_FOTO = "no se pudo preparar la foto. Marca «Subir original» si quieres subirla tal cual, con su ubicación.";

type Formato = "jpeg" | "png" | "webp" | "heic";
interface Tramo {
  inicio: number;
  fin: number;
}
export interface Analisis {
  formato: Formato;
  ancho: number; // 0 si no se sabe
  alto: number;
  animada: boolean;
  girada: boolean; // se ve derecha solo si se respeta su orientación
  datos: Tramo[]; // trozos del archivo con datos de la cámara: ubicación, modelo…
}
const vacio = (formato: Formato): Analisis => ({ formato, ancho: 0, alto: 0, animada: false, girada: false, datos: [] });

const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
const vistaDe = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const EXIF = "Exif\0\0";
// Texto de un PNG donde ImageMagick y otros guardan los datos de la cámara, a veces comprimidos.
const PERFIL_PNG = /^Raw profile type (?:exif|app1|xmp|iptc)\0/i;

// Orientación (1 a 8) de un bloque EXIF cuya cabecera TIFF empieza en `i`; 1 si no la dice.
function orientacion(b: Uint8Array, i: number): number {
  try {
    const v = vistaDe(b);
    const le = ascii(b, i, 2) === "II";
    const dir = i + v.getUint32(i + 4, le);
    for (let n = v.getUint16(dir, le), p = dir + 2; n > 0; n--, p += 12) if (v.getUint16(p, le) === 0x0112) return v.getUint16(p + 8, le);
  } catch {
    // EXIF cortado: no dice nada.
  }
  return 1;
}

function analizarJpeg(b: Uint8Array): Analisis {
  const v = vistaDe(b);
  const r = vacio("jpeg");
  for (let i = 2; i + 4 <= b.length && b[i] === 0xff; ) {
    const marca = b[i + 1];
    if (marca === 0xff) {
      i++; // relleno
      continue;
    }
    if (marca === 0xda || marca === 0xd9) break; // empieza la imagen
    const fin = i + 2 + v.getUint16(i + 2);
    if (marca >= 0xc0 && marca <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marca) && i + 9 <= b.length) {
      r.alto = v.getUint16(i + 5);
      r.ancho = v.getUint16(i + 7);
    }
    // APP1 (EXIF y XMP) y APP13 (IPTC): ahí van la ubicación y los datos de la cámara.
    if (marca === 0xe1 || marca === 0xed) {
      r.datos.push({ inicio: i, fin });
      if (ascii(b, i + 4, 6) === EXIF && orientacion(b, i + 10) > 1) r.girada = true;
    }
    i = fin;
  }
  return r;
}

function analizarPng(b: Uint8Array): Analisis {
  const v = vistaDe(b);
  const r = vacio("png");
  for (let i = 8; i + 12 <= b.length; ) {
    const tipo = ascii(b, i + 4, 4);
    const fin = i + 12 + v.getUint32(i);
    if (tipo === "IHDR" && i + 16 <= b.length) {
      r.ancho = v.getUint32(i + 8);
      r.alto = v.getUint32(i + 12);
    }
    if (tipo === "acTL") r.animada = true;
    const texto = tipo === "tEXt" || tipo === "zTXt" || tipo === "iTXt" ? ascii(b, i + 8, 26) : "";
    if (tipo === "eXIf" || (tipo === "iTXt" && texto.startsWith("XML:com.adobe.xmp")) || PERFIL_PNG.test(texto)) {
      r.datos.push({ inicio: i, fin });
      if (tipo === "eXIf" && orientacion(b, i + 8) > 1) r.girada = true;
    }
    i = fin;
  }
  return r;
}

function analizarWebp(b: Uint8Array): Analisis {
  const v = vistaDe(b);
  const r = vacio("webp");
  const u24 = (i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
  for (let i = 12; i + 8 <= b.length; ) {
    const tipo = ascii(b, i, 4);
    const largo = v.getUint32(i + 4, true);
    const d = i + 8;
    const fin = d + largo + (largo & 1);
    if (tipo === "VP8X" && d + 10 <= b.length) {
      r.animada = Boolean(b[d] & 2);
      r.ancho = u24(d + 4) + 1;
      r.alto = u24(d + 7) + 1;
    } else if (tipo === "VP8 " && !r.ancho && d + 10 <= b.length) {
      r.ancho = v.getUint16(d + 6, true) & 0x3fff;
      r.alto = v.getUint16(d + 8, true) & 0x3fff;
    } else if (tipo === "VP8L" && !r.ancho && d + 5 <= b.length) {
      const n = v.getUint32(d + 1, true);
      r.ancho = (n & 0x3fff) + 1;
      r.alto = ((n >>> 14) & 0x3fff) + 1;
    } else if (tipo === "EXIF" || tipo === "XMP ") {
      r.datos.push({ inicio: i, fin });
      if (tipo === "EXIF" && orientacion(b, ascii(b, d, 6) === EXIF ? d + 6 : d) > 1) r.girada = true;
    }
    i = fin;
  }
  return r;
}

const MARCAS_HEIC = /^(?:hei[cxmsf]|hev[cxms])$/;
function esHeic(b: Uint8Array): boolean {
  if (b.length < 16 || ascii(b, 4, 4) !== "ftyp") return false;
  const fin = Math.min(b.length, vistaDe(b).getUint32(0));
  const marcas = [ascii(b, 8, 4)];
  for (let i = 16; i + 4 <= fin; i += 4) marcas.push(ascii(b, i, 4));
  return marcas.some((m) => MARCAS_HEIC.test(m));
}

// null: no es una foto que se sepa leer.
export function analizarFoto(b: Uint8Array): Analisis | null {
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return analizarJpeg(b);
  if (b.length > 24 && b[0] === 0x89 && ascii(b, 1, 3) === "PNG") return analizarPng(b);
  if (b.length > 20 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return analizarWebp(b);
  return esHeic(b) ? vacio("heic") : null;
}

// La misma imagen, sin volver a comprimirla, sin los trozos con datos de la cámara.
function sinDatos(b: Uint8Array, r: Analisis): Uint8Array<ArrayBuffer> {
  const partes: Uint8Array[] = [];
  let i = 0;
  for (const t of r.datos) {
    partes.push(b.subarray(i, t.inicio));
    i = Math.min(t.fin, b.length);
  }
  partes.push(b.subarray(i));
  const salida = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of partes) {
    salida.set(p, o);
    o += p.length;
  }
  if (r.formato === "webp") {
    vistaDe(salida).setUint32(4, salida.length - 8, true);
    if (ascii(salida, 12, 4) === "VP8X") salida[20] &= ~0x0c; // ya no anuncia EXIF ni XMP
  }
  return salida;
}

export function medidas(ancho: number, alto: number, maximo = LADO_MAXIMO): { ancho: number; alto: number } {
  const escala = Math.min(1, maximo / Math.max(ancho, alto));
  return { ancho: Math.max(1, Math.round(ancho * escala)), alto: Math.max(1, Math.round(alto * escala)) };
}

export type Dibujar = (archivo: Blob, mime: string, maximo: number) => Promise<Blob>;

// El navegador ya endereza la foto al abrirla en un <img>, y un lienzo no lleva datos de la cámara.
export const dibujarEnLienzo: Dibujar = async (archivo, mime, maximo) => {
  const url = URL.createObjectURL(archivo);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const { ancho, alto } = medidas(img.naturalWidth, img.naturalHeight, maximo);
    const lienzo = document.createElement("canvas");
    lienzo.width = ancho;
    lienzo.height = alto;
    const c = lienzo.getContext("2d")!;
    c.imageSmoothingQuality = "high";
    c.drawImage(img, 0, 0, ancho, alto);
    const blob = await new Promise<Blob | null>((listo) => lienzo.toBlob(listo, mime, CALIDAD));
    lienzo.width = lienzo.height = 0; // suelta la memoria ya: en el celular hay poca
    if (!blob) throw new Error("sin imagen");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
};

const EXTENSION: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
function renombrar(nombre: string, mime: string): string {
  const actual = /\.([^.]+)$/.exec(nombre)?.[1].toLowerCase() ?? "";
  const ext = EXTENSION[mime] ?? actual;
  return (actual === "jpeg" ? "jpg" : actual) === ext ? nombre : `${nombre.replace(/\.[^.]+$/, "")}.${ext}`;
}

export type FotoLista = { ok: true; archivo: File; cambio: "" | "reducida" | "limpia" | "convertida" } | { ok: false; error: string };

const NOMBRE_FOTO = /\.(?:jpe?g|png|webp|hei[cf])$/i;
const TIPO_FOTO = /^image\/(?:jpeg|png|webp|hei[cf])$/;

export async function prepararFoto(archivo: File, { original = false, dibujar = dibujarEnLienzo }: { original?: boolean; dibujar?: Dibujar } = {}): Promise<FotoLista> {
  const igual: FotoLista = { ok: true, archivo, cambio: "" };
  if (!NOMBRE_FOTO.test(archivo.name) && !TIPO_FOTO.test(archivo.type)) return igual;
  const bytes = new Uint8Array(await archivo.arrayBuffer());
  const r = analizarFoto(bytes);
  const heic = r?.formato === "heic" || (!r && /\.hei[cf]$/i.test(archivo.name));
  const crear = (datos: BlobPart, nombre: string, type: string) => new File([datos], nombre, { type });
  try {
    if (heic) {
      // El portal no guarda HEIC: se convierte siempre, aunque se pida la original (entonces, sin reducirla).
      const jpg = await dibujar(archivo, "image/jpeg", original ? Infinity : LADO_MAXIMO);
      return { ok: true, archivo: crear(jpg, renombrar(archivo.name, jpg.type), jpg.type), cambio: "convertida" };
    }
    if (original || !r || r.animada) return igual;
    const grande = Math.max(r.ancho, r.alto) > LADO_MAXIMO;
    if (!grande && !r.datos.length) return igual;
    if (!grande && !r.girada) return { ok: true, archivo: crear(sinDatos(bytes, r), archivo.name, archivo.type), cambio: "limpia" };
    const foto = await dibujar(archivo, `image/${r.formato}`, LADO_MAXIMO);
    return { ok: true, archivo: crear(foto, renombrar(archivo.name, foto.type), foto.type), cambio: grande ? "reducida" : "limpia" };
  } catch {
    return { ok: false, error: heic ? MENSAJE_HEIC : MENSAJE_FOTO };
  }
}
