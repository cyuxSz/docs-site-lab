#!/usr/bin/env node
// Paso del build después de Pagefind: escribe dist/pagefind/codigos.json, los códigos técnicos (tópicos, hexadecimales,
// piezas, paquetes) de cada sección, para «Coincidencias exactas» del buscador, y los títulos, para sugerir los parecidos. Lee lo mismo que Pagefind: solo
// data-pagefind-body, sin lo ignorado y sin proyectos restringidos. Vive en /pagefind/, detrás del mismo login.
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { isRestricted } from "../access.config.js";
import { extraerCodigosTecnicos } from "../src/lib/busqueda-exacta.ts";

const BLOQUES = "p, li, td, th, dt, dd, pre, summary, figcaption, h1, h2, h3, h4, h5, h6";

/** Secciones de una página: { ancla, seccion, codigos }. Sin zona indexable devuelve []. */
export function seccionesConCodigos(html) {
  if (!html.includes("data-pagefind-body")) return { titulo: "", rama: "", secciones: [] };
  const { document } = new JSDOM(html).window;
  if (document.body.getAttribute("data-pagefind-ignore") === "all") return { titulo: "", rama: "", secciones: [] };
  const titulo = (document.querySelector("h1")?.textContent ?? document.title).replace(/\s+/g, " ").trim();
  const rama = document.querySelector('meta[data-pagefind-meta^="rama_grafo"]')?.getAttribute("content") ?? "";
  const secciones = new Map();
  for (const cuerpo of document.querySelectorAll("[data-pagefind-body]")) {
    for (const x of cuerpo.querySelectorAll("[data-pagefind-ignore], script, style, svg")) x.remove();
    // Dos etiquetas seguidas («/pose» «/joy») no llevan espacio en el HTML: sin él parecerían un solo tópico. En un bloque de
    // código no se toca, porque ahí los colores parten las palabras.
    for (const x of cuerpo.querySelectorAll("code, a, br, button, div, span")) if (!x.closest("pre")) { x.before(" "); x.after(" "); }
    let actual = { ancla: "", seccion: "" };
    for (const el of cuerpo.querySelectorAll(BLOQUES)) {
      if (/^H[1-6]$/.test(el.tagName)) actual = { ancla: el.id, seccion: el.tagName === "H1" ? "" : el.textContent.replace(/\s+/g, " ").trim() };
      // Un bloque que contiene otros se lee en sus hijos, para que cada código quede una vez.
      const texto = el.querySelector(BLOQUES) ? [...el.childNodes].filter((n) => n.nodeType === 3 || !(n.matches?.(BLOQUES) || n.querySelector?.(BLOQUES))).map((n) => n.textContent).join(" ") : el.textContent;
      const clave = actual.ancla;
      if (!secciones.has(clave)) secciones.set(clave, { ...actual, codigos: new Map() });
      for (const c of extraerCodigosTecnicos(texto)) {
        const { codigos } = secciones.get(clave);
        if (!codigos.has(c.toLowerCase())) codigos.set(c.toLowerCase(), c);
      }
    }
  }
  return { titulo, rama, secciones: [...secciones.values()].map((s) => ({ ...s, codigos: [...s.codigos.values()] })).filter((s) => s.codigos.length) };
}

export function indiceCodigos(dist, restringidos) {
  const paginas = [];
  const titulos = [];
  for (const archivo of globSync("**/index.html", { cwd: dist }).map((a) => a.replaceAll("\\", "/")).sort()) {
    if (isRestricted(archivo.split("/")[0], restringidos)) continue;
    const { titulo, rama, secciones } = seccionesConCodigos(readFileSync(join(dist, archivo), "utf8"));
    const ruta = `/${archivo.slice(0, -"index.html".length)}${rama ? `?rama=${encodeURIComponent(rama)}` : ""}`;
    if (titulo) titulos.push([ruta, titulo]);
    if (!secciones.length) continue;
    paginas.push({ ruta, titulo, secciones: secciones.map((s) => [s.ancla, s.seccion, s.codigos]) });
  }
  return { v: 1, paginas, titulos };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
  if (!existsSync(join(dist, "pagefind"))) throw new Error("Falta dist/pagefind: ejecuta antes Pagefind");
  const indice = indiceCodigos(dist);
  writeFileSync(join(dist, "pagefind", "codigos.json"), JSON.stringify(indice));
  console.log(`codigos.json: ${indice.paginas.length} páginas, ${new Set(indice.paginas.flatMap((p) => p.secciones.flatMap((s) => s[2]))).size} códigos`);
}
