#!/usr/bin/env node
// Genera los iconos de la PWA (192, 512 y maskable 512) desde public/logo-mark.png.
// Uso: node tools/iconos-pwa.mjs [dirSalida]   (por defecto public/)
// sharp ya está en node_modules por Astro; no se declara en package.json. Los PNG resultantes se versionan.
// Nunca amplía el origen: el lado del logo se limita al de logo-mark.png (256 px). Para el 70 % en el icono de 512 hace falta
// un origen de al menos 358 px; mientras tanto el logo de icono-512.png se queda en 256 px y se avisa por consola.
// Fondo opaco = --bg del tema oscuro; el logo es una máscara alfa pintada con --brand-grad (como .brand-mark).
import sharp from "sharp";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOGO = join(RAIZ, "public", "logo-mark.png");
const FONDO = "#020830";
const DEGRADADO = ["#3b82f6", "#6366f1", "#06b6d4"];

const ICONOS = [
  { archivo: "icono-192.png", lado: 192, proporcion: 0.7 },
  { archivo: "icono-512.png", lado: 512, proporcion: 0.7 },
  // Maskable: el logo cabe en el círculo central de radio 40 % (zona segura).
  { archivo: "icono-maskable-512.png", lado: 512, proporcion: 0.5 },
];

async function logoConDegradado(l) {
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${l}" height="${l}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0">` +
      `<stop offset="0" stop-color="${DEGRADADO[0]}"/><stop offset="0.5" stop-color="${DEGRADADO[1]}"/><stop offset="1" stop-color="${DEGRADADO[2]}"/>` +
      `</linearGradient></defs><rect width="${l}" height="${l}" fill="url(#g)"/></svg>`,
  );
  const mascara = await sharp(LOGO).resize(l, l, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  return sharp(svg).composite([{ input: mascara, blend: "dest-in" }]).png().toBuffer();
}

const origen = (await sharp(LOGO).metadata()).width ?? 0;
const salida = resolve(process.argv[2] ?? join(RAIZ, "public"));
mkdirSync(salida, { recursive: true });
for (const { archivo, lado, proporcion } of ICONOS) {
  const deseado = Math.round(lado * proporcion);
  const l = Math.min(deseado, origen);
  if (l < deseado) {
    console.warn(
      `${archivo}: el logo se queda en ${l} px para no ampliar public/logo-mark.png (${origen} px); para el ${Math.round(proporcion * 100)} % hace falta un origen de al menos ${deseado} px.`,
    );
  }
  const logo = await logoConDegradado(l);
  await sharp({ create: { width: lado, height: lado, channels: 4, background: FONDO } })
    .composite([{ input: logo, gravity: "centre" }])
    .png()
    .toFile(join(salida, archivo));
  console.log(`${archivo} (${lado}x${lado})`);
}
