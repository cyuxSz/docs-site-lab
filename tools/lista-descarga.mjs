#!/usr/bin/env node
// Último paso del build (después de Pagefind): escribe dist/descarga.json con { version, urls, hardware }, la lista de
// lo que la página guarda en el dispositivo para leer sin conexión (src/lib/descarga.ts). La versión es un hash del
// contenido incluido: un despliegue sin cambios da la misma versión. Los proyectos restringidos quedan fuera, igual que
// de Pagefind. La lista es un archivo más de dist/: el Worker la deja detrás del login.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RESTRICTED, isRestricted } from "../access.config.js";

// Mismas expresiones que lib/hardware-core.mjs (allí no se exportan).
const ID_PROYECTO = /^[A-Za-z0-9_-]+$/;
const DISCIPLINA = /^[a-z0-9-]{1,30}$/;

// Archivos de la raíz que no entran (públicos de la PWA, la propia lista, la que solo lee el Worker, la página 404).
const RAIZ_EXCLUIDOS = new Set(["404.html", "sw.js", "manifest.webmanifest", "icono-192.png", "icono-512.png", "icono-maskable-512.png", "descarga.json", "archivos-software.json"]);
const CARPETAS_EXCLUIDAS = new Set(["auth", "api", "excalidraw"]);

function recorrer(dir, rel = []) {
  const salida = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const segs = [...rel, e.name];
    if (e.isDirectory()) salida.push(...recorrer(join(dir, e.name), segs));
    else if (e.isFile()) salida.push(segs);
  }
  return salida;
}

function incluido(segs, restringidos) {
  const nombre = segs[segs.length - 1];
  const primero = segs[0].toLowerCase();
  if (segs.length === 1 && RAIZ_EXCLUIDOS.has(nombre)) return false;
  if (CARPETAS_EXCLUIDAS.has(primero) || primero.startsWith("admin")) return false;
  // Ocultos (.*): fuera siempre, también dentro de _astro/. _*: fuera, salvo lo que cuelga de _astro/ (sus nombres pueden
  // empezar por _).
  if (segs.some((s) => s.startsWith("."))) return false;
  const revisar = segs[0] === "_astro" && segs.length > 1 ? [] : segs;
  if (revisar.some((s) => s.startsWith("_"))) return false;
  if (nombre.toLowerCase().endsWith(".map")) return false;
  if (nombre.toLowerCase().endsWith(".html") && nombre !== "index.html") return false;
  if (segs.length > 1 && isRestricted(segs[0], restringidos)) return false;
  return true;
}

function urlDe(segs) {
  const nombre = segs[segs.length - 1];
  const carpeta = nombre === "index.html" ? segs.slice(0, -1) : segs;
  const ruta = carpeta.map(encodeURIComponent).join("/");
  if (nombre === "index.html") return ruta ? `/${ruta}/` : "/";
  return `/${ruta}`;
}

const NOMBRADAS = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodificar(v) {
  return v.replace(/&(?:#([0-9]+)|#[xX]([0-9a-fA-F]+)|([A-Za-z][A-Za-z0-9]*));/g, (todo, dec, hex, nombre) => {
    if (nombre !== undefined) return Object.hasOwn(NOMBRADAS, nombre) ? NOMBRADAS[nombre] : todo;
    const n = dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex, 16);
    if (!Number.isFinite(n) || n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return "�";
    return String.fromCodePoint(n);
  });
}

// Atributos reales de una etiqueta de apertura (sin el «<» inicial ni el «>» final): nombre en minúsculas -> valor
// decodificado. El texto dentro del valor de un atributo nunca cuenta como atributo.
function atributos(cuerpo) {
  const mapa = new Map();
  const n = cuerpo.length;
  let i = 0;
  while (i < n && !/[\s/]/.test(cuerpo[i])) i++; // nombre de la etiqueta
  while (i < n) {
    while (i < n && /[\s/]/.test(cuerpo[i])) i++;
    const ini = i;
    while (i < n && !/[\s/=]/.test(cuerpo[i])) i++;
    const nombre = cuerpo.slice(ini, i).toLowerCase();
    while (i < n && /\s/.test(cuerpo[i])) i++;
    let valor = "";
    if (cuerpo[i] === "=") {
      i++;
      while (i < n && /\s/.test(cuerpo[i])) i++;
      const q = cuerpo[i];
      if (q === '"' || q === "'") {
        const fin = cuerpo.indexOf(q, i + 1);
        valor = cuerpo.slice(i + 1, fin === -1 ? n : fin);
        i = fin === -1 ? n : fin + 1;
      } else {
        const v0 = i;
        while (i < n && !/\s/.test(cuerpo[i])) i++;
        valor = cuerpo.slice(v0, i);
      }
    }
    if (nombre && !mapa.has(nombre)) mapa.set(nombre, decodificar(valor));
  }
  return mapa;
}

// Etiquetas de apertura respetando comillas: un «>» dentro de "…" o '…' no la corta.
// Salta comentarios HTML y el contenido de <script>/<style>, y se recupera si queda una comilla sin cerrar.
function* etiquetas(html) {
  const n = html.length;
  let i = 0;
  while (i < n) {
    const j = html.indexOf("<", i);
    if (j === -1) return;
    if (html.startsWith("<!--", j)) {
      const fin = html.indexOf("-->", j + 4);
      if (fin === -1) return;
      i = fin + 3;
      continue;
    }
    if (!/[A-Za-z]/.test(html[j + 1] ?? "")) {
      i = j + 1;
      continue;
    }
    let k = j + 1;
    let q = null;
    while (k < n) {
      const c = html[k];
      if (q) {
        if (c === q) q = null;
      } else if (c === '"' || c === "'") {
        // Solo abre comillas si va tras «=» (con espacios); si no, es texto suelto.
        let p = k - 1;
        while (p > j && /\s/.test(html[p])) p--;
        if (html[p] === "=") q = c;
      } else if (c === ">") break;
      k++;
    }
    if (k >= n) {
      if (q) {
        i = j + 1;
        continue;
      }
      return;
    }
    const cuerpo = html.slice(j + 1, k);
    yield cuerpo;
    i = k + 1;
    const mNombre = cuerpo.match(/^([A-Za-z][^\s/>]*)/);
    const nombre = mNombre ? mNombre[1].toLowerCase() : "";
    if (nombre === "script" || nombre === "style") {
      const reCierre = nombre === "script" ? /<\/script(?=[\s/>])[^>]*>/gi : /<\/style(?=[\s/>])[^>]*>/gi;
      reCierre.lastIndex = i;
      const cierre = reCierre.exec(html);
      if (!cierre) return;
      i = cierre.index + cierre[0].length;
    }
  }
}

function hardwareDe(html) {
  const salida = [];
  for (const etiqueta of etiquetas(html)) {
    const a = atributos(etiqueta);
    const proyecto = a.get("data-hw-proyecto");
    const disciplina = a.get("data-hw-disciplina");
    if (proyecto && disciplina && ID_PROYECTO.test(proyecto) && DISCIPLINA.test(disciplina)) salida.push({ proyecto, disciplina });
  }
  return salida;
}

const sha256 = (x) => createHash("sha256").update(x).digest("hex");

export function generarLista(dirDist, { restringidos = RESTRICTED } = {}) {
  const porUrl = new Map();
  const hardware = new Map();
  for (const segs of recorrer(dirDist)) {
    if (!incluido(segs, restringidos)) continue;
    const contenido = readFileSync(join(dirDist, ...segs));
    porUrl.set(urlDe(segs), sha256(contenido));
    if (segs[segs.length - 1] === "index.html") {
      for (const h of hardwareDe(contenido.toString("utf8"))) {
        if (isRestricted(h.proyecto, restringidos)) continue;
        hardware.set(`${h.proyecto}\0${h.disciplina}`, h);
      }
    }
  }
  const urls = [...porUrl.keys()].sort();
  const hash = createHash("sha256");
  for (const u of urls) hash.update(`${u}\0${porUrl.get(u)}\n`);
  const lista = [...hardware.keys()].sort().map((k) => hardware.get(k));
  return { version: hash.digest("hex").slice(0, 16), urls, hardware: lista };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
  const dir = resolve(process.argv[2] ?? join(raiz, "dist"));
  const lista = generarLista(dir);
  writeFileSync(join(dir, "descarga.json"), JSON.stringify(lista));
  console.log(`descarga.json: ${lista.urls.length} URLs, ${lista.hardware.length} disciplinas de hardware, versión ${lista.version}`);
}
