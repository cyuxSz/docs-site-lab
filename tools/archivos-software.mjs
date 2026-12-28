#!/usr/bin/env node
// Paso del build después de postbuild.mjs (ya están los diagramas): escribe dist/archivos-software.json con la huella de cada id de archivo que aparece en las
// páginas publicadas. Lo lee el Worker (lib/archivos-software.mjs). Mira todo dist/, también los proyectos restringidos y los
// diagramas: un id de más solo conserva un archivo.
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { huella, RUTA_LISTA } from "../lib/archivos-software.mjs";

const UUID = /(?=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}))/gi;
const caracter = (n) => (n < 128 ? String.fromCharCode(n) : " ");

/** Ids de un texto, también con entidades HTML (&#51;), en %xx o con «\-», que el navegador abre igual. */
export function idsEnTexto(texto) {
  const claro = texto
    .replaceAll("\\", "")
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => caracter(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d) => caracter(Number(d)))
    .replaceAll("&percnt;", "%")
    .replace(/%([0-9a-f]{2})/gi, (_, h) => caracter(parseInt(h, 16)));
  return new Set([texto, claro].flatMap((t) => [...t.matchAll(UUID)].map((m) => m[1].toLowerCase())));
}

/** `contenido`: .content/projects.json. Un proyecto con error no tiene sus páginas en dist/, así que la lista no está completa. */
export function listaSoftware(dist, contenido) {
  const ids = new Set();
  for (const archivo of globSync("**/*.{html,json,svg,xml,txt,md}", { cwd: dist })) {
    for (const id of idsEnTexto(readFileSync(join(dist, archivo), "utf8"))) ids.add(id);
  }
  return {
    v: 1,
    desde: contenido.leidoDesde,
    completa: Array.isArray(contenido.projects) && contenido.projects.every((p) => p && !p.error),
    archivos: [...ids].map(huella).sort(),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
  const lista = listaSoftware(join(raiz, "dist"), JSON.parse(readFileSync(join(raiz, ".content", "projects.json"), "utf8")));
  writeFileSync(join(raiz, "dist", RUTA_LISTA), JSON.stringify(lista));
  console.log(`archivos-software.json: ${lista.archivos.length} archivos${lista.completa ? "" : " (incompleta: hay proyectos con error)"}`);
}
