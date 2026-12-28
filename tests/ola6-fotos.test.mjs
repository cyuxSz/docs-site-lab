// Ola 6 · Fotos del celular antes de subirlas. El dibujo en el lienzo se sustituye: aquí se prueba qué se decide con cada
// archivo y qué bytes salen. El resultado visual (orientación, HEIC en Safari) se comprueba a mano.
import { test } from "node:test";
import assert from "node:assert/strict";
import { analizarFoto, medidas, prepararFoto, MENSAJE_FOTO, MENSAJE_HEIC } from "../src/lib/foto.ts";

const u16 = (n) => [n >> 8, n & 255];
const u32 = (n) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const le32 = (n) => u32(n).reverse();
const txt = (s) => [...Buffer.from(s, "latin1")];
const tiff = (orientacion) => [...txt("MM"), 0, 42, ...u32(8), ...u16(1), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientacion), 0, 0, ...u32(0), ...txt("GPS 25.65,-100.29")];
const seg = (marca, datos) => [0xff, marca, ...u16(datos.length + 2), ...datos];
const jpeg = ({ ancho = 800, alto = 600, exif, xmp } = {}) =>
  Uint8Array.from([0xff, 0xd8, ...seg(0xe0, txt("JFIF\0")), ...(exif ? seg(0xe1, [...txt("Exif\0\0"), ...tiff(exif)]) : []), ...(xmp ? seg(0xe1, txt("http://ns.adobe.com/xap/1.0/\0GPS")) : []),
    ...seg(0xc4, [1, 2, 3]), ...seg(0xc0, [8, ...u16(alto), ...u16(ancho), 3]), ...seg(0xda, [0]), 1, 2, 3, 0xff, 0xd9]);
const trozo = (tipo, datos) => [...u32(datos.length), ...txt(tipo), ...datos, 0, 0, 0, 0];
const png = ({ ancho = 800, alto = 600, extra = [] } = {}) => Uint8Array.from([0x89, ...txt("PNG\r\n\x1a\n"), ...trozo("IHDR", [...u32(ancho), ...u32(alto), 8, 6, 0, 0, 0]), ...extra, ...trozo("IDAT", [7]), ...trozo("IEND", [])]);
const riff = (...ts) => { const c = ts.flat(); return Uint8Array.from([...txt("RIFF"), ...le32(c.length + 4), ...txt("WEBP"), ...c]); };
const parte = (tipo, datos) => [...txt(tipo), ...le32(datos.length), ...datos, ...(datos.length & 1 ? [0] : [])];
const vp8x = (banderas, ancho, alto) => parte("VP8X", [banderas, 0, 0, 0, ...le32(ancho - 1).slice(0, 3), ...le32(alto - 1).slice(0, 3)]);
const heic = Uint8Array.from([...u32(24), ...txt("ftypmif1"), 0, 0, 0, 0, ...txt("mif1heic"), 0, 0]);
const avif = Uint8Array.from([...u32(24), ...txt("ftypavif"), 0, 0, 0, 0, ...txt("mif1avif"), 0, 0]);

const archivo = (bytes, nombre, type = "") => new File([bytes], nombre, { type });
const bytesDe = async (f) => new Uint8Array(await f.arrayBuffer());
const contiene = (b, s) => Buffer.from(b).includes(s, 0, "latin1");
function lienzo(tipo) {
  const llamadas = [];
  const dibujar = async (_a, mime, maximo) => (llamadas.push([mime, maximo]), new Blob([new Uint8Array([1])], { type: tipo ?? mime }));
  return { llamadas, dibujar };
}

test("una foto grande se reduce a 2560 px de lado mayor, en su mismo formato", async () => {
  for (const [bytes, nombre, mime] of [[jpeg({ ancho: 4032, alto: 3024, exif: 6 }), "IMG_1.JPG", "image/jpeg"], [png({ ancho: 100, alto: 2561 }), "a.png", "image/png"], [riff(vp8x(0, 5000, 10)), "a.webp", "image/webp"]]) {
    const l = lienzo();
    const r = await prepararFoto(archivo(bytes, nombre), l);
    assert.deepEqual([r.ok, r.cambio, r.archivo.name, r.archivo.type, l.llamadas], [true, "reducida", nombre, mime, [[mime, 2560]]]);
  }
  assert.deepEqual(medidas(4032, 3024), { ancho: 2560, alto: 1920 });
  assert.deepEqual(medidas(3024, 4032), { ancho: 1920, alto: 2560 });
  assert.deepEqual(medidas(2560, 1), { ancho: 2560, alto: 1 }, "justo en el límite no cambia");
  assert.deepEqual(medidas(9000, 1), { ancho: 2560, alto: 1 });
});

test("una foto pequeña sin datos de la cámara no se toca: es el mismo archivo", async () => {
  for (const [bytes, nombre] of [[jpeg({ ancho: 2560, alto: 2560 }), "a.jpg"], [png(), "a.png"], [riff(vp8x(0, 10, 10), parte("VP8 ", [1, 2, 3])), "a.webp"]]) {
    const f = archivo(bytes, nombre);
    const l = lienzo();
    const r = await prepararFoto(f, l);
    assert.equal(r.archivo, f, nombre);
    assert.deepEqual(l.llamadas, []);
  }
});

test("una foto pequeña con ubicación la pierde sin volver a comprimirse; si está girada, se endereza", async () => {
  const l = lienzo();
  const j = await prepararFoto(archivo(jpeg({ exif: 1, xmp: true }), "a.jpg", "image/jpeg"), l);
  assert.equal(j.cambio, "limpia");
  assert.deepEqual(await bytesDe(j.archivo), jpeg(), "queda igual que la foto sin esos datos");
  const p = await prepararFoto(archivo(png({ extra: [...trozo("eXIf", tiff(1)), ...trozo("iTXt", txt("XML:com.adobe.xmp\0GPS"))] }), "a.png"), l);
  assert.deepEqual(await bytesDe(p.archivo), png());
  const w = await prepararFoto(archivo(riff(vp8x(0x0c, 10, 10), parte("VP8 ", [1, 2, 3]), parte("EXIF", tiff(1)), parte("XMP ", txt("GPS"))), "a.webp"), l);
  assert.deepEqual(await bytesDe(w.archivo), riff(vp8x(0, 10, 10), parte("VP8 ", [1, 2, 3])));
  assert.deepEqual(l.llamadas, [], "nada de esto pasa por el lienzo");
  const girada = await prepararFoto(archivo(jpeg({ exif: 6 }), "b.jpg"), l);
  assert.equal(girada.cambio, "limpia");
  assert.deepEqual(l.llamadas, [["image/jpeg", 2560]], "quitarle la orientación a secas la dejaría acostada");
  assert.ok(contiene(jpeg({ exif: 1 }), "GPS"), "la de prueba sí llevaba ubicación");
});

test("SVG, GIF, PDF, planos, imágenes animadas y lo que no se entiende salen igual", async () => {
  const casos = [
    [txt("<svg/>"), "a.svg", "image/svg+xml"], [txt("GIF89a..............................."), "a.gif", "image/gif"], [txt("%PDF"), "a.pdf", "application/pdf"], [txt("(kicad_pcb)"), "a.kicad_pcb", ""],
    [png({ ancho: 9000, extra: trozo("acTL", [0, 0, 0, 2, 0, 0, 0, 0]) }), "animada.png", ""], [riff(vp8x(2, 9000, 9000)), "animada.webp", ""],
    [txt("no soy una foto, solo lo parezco"), "a.png", ""], [avif, "a.jpg", ""], [[], "vacia.jpg", ""], [[0xff, 0xd8, 0xff], "cortada.jpg", ""],
  ];
  for (const [bytes, nombre, tipo] of casos) {
    const f = archivo(Uint8Array.from(bytes), nombre, tipo);
    const l = lienzo();
    assert.equal((await prepararFoto(f, l)).archivo, f, nombre);
    assert.deepEqual(l.llamadas, [], nombre);
  }
});

test("HEIC: se convierte a JPG si el navegador puede (aunque el nombre diga .jpg); si no, explica cómo guardarla", async () => {
  const l = lienzo();
  const r = await prepararFoto(archivo(heic, "IMG_2.HEIC"), l);
  assert.deepEqual([r.cambio, r.archivo.name, r.archivo.type], ["convertida", "IMG_2.jpg", "image/jpeg"]);
  assert.equal((await prepararFoto(archivo(heic, "x.jpg"), l)).cambio, "convertida");
  const no = await prepararFoto(archivo(heic, "IMG_2.HEIC"), { dibujar: async () => { throw new Error("no"); } });
  assert.deepEqual(no, { ok: false, error: MENSAJE_HEIC });
  assert.match(MENSAJE_HEIC, /JPG/);
});

test("«Subir original» deja la foto tal cual; una HEIC se convierte igual, sin reducirla", async () => {
  const f = archivo(jpeg({ ancho: 9000, exif: 6 }), "a.jpg");
  assert.equal((await prepararFoto(f, { original: true, ...lienzo() })).archivo, f);
  const l = lienzo();
  await prepararFoto(archivo(heic, "a.heic"), { original: true, ...l });
  assert.deepEqual(l.llamadas, [["image/jpeg", Infinity]]);
});

test("si el navegador no puede con la foto se avisa, y si devuelve otro formato el nombre lo dice", async () => {
  const mala = await prepararFoto(archivo(jpeg({ ancho: 9000 }), "a.jpg"), { dibujar: async () => { throw new Error("memoria"); } });
  assert.deepEqual(mala, { ok: false, error: MENSAJE_FOTO });
  const r = await prepararFoto(archivo(riff(vp8x(0, 5000, 10)), "a.webp"), lienzo("image/png"));
  assert.deepEqual([r.archivo.name, r.archivo.type], ["a.png", "image/png"]);
});

test("analizarFoto: archivos cortados no lanzan", () => {
  for (const b of [jpeg({ exif: 6 }), png(), riff(vp8x(0, 10, 10), parte("EXIF", tiff(1))), heic]) {
    for (let n = 0; n <= b.length; n++) assert.doesNotThrow(() => analizarFoto(b.slice(0, n)), `${n} bytes`);
  }
});

test("PNG: también pierde los datos de la cámara guardados como texto, y conserva el texto normal", async () => {
  const normal = trozo("tEXt", txt("Title\0Placa"));
  for (const [tipo, clave] of [["tEXt", "Raw profile type exif"], ["zTXt", "Raw profile type APP1"], ["iTXt", "Raw profile type xmp"], ["zTXt", "Raw profile type iptc"]]) {
    const con = archivo(png({ extra: [...normal, ...trozo(tipo, txt(`${clave}\0\0GPS 25.65`))] }), "a.png");
    const r = await prepararFoto(con, lienzo());
    assert.deepEqual(await bytesDe(r.archivo), png({ extra: normal }), `${tipo} ${clave}`);
    assert.equal((await prepararFoto(con, { ...lienzo(), original: true })).archivo, con, "«Subir original» no la toca");
  }
});
