// Combinación y validación de proyectos desde .registro-d1.json (exportado de D1 en CI) y projects.json.
// Autónomo dentro de tools/: sin dependencias externas ni imports de lib/ (los tests de tools copian solo tools/).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ramaGitValida } from "./rama-git.mjs";

export const RE_ID_PROYECTO = /^[a-z0-9][a-z0-9-]{0,63}$/;
const RE_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const RE_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const RE_HEX = /^#[0-9a-fA-F]{6}$/;
const RE_KIND = /^[a-z0-9-]{1,30}$/;
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
const IDS_RESERVADOS = new Set([
  "admin",
  "acerca",
  "guia",
  "borrado",
  "auth",
  "api",
  "pagefind",
  "_astro",
  "vendor",
  "excalidraw",
  "404",
  "sin-conexion",
  "leer-sin-conexion",
  "cdn-cgi",
]);
const PLANTILLAS_VALIDAS = new Set(["electronica", "mecanica"]);
const DEFAULT_THEME = { accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" };

const parsearJson = (crudo) => {
  if (typeof crudo !== "string") return crudo;
  try {
    return JSON.parse(crudo);
  } catch {
    return Symbol.for("json_invalido");
  }
};

const ramaValida = ramaGitValida;

function normalizarEditoresDocs(raw) {
  const crudo = raw === undefined || raw === null ? [] : parsearJson(raw);
  if (!Array.isArray(crudo)) return null;
  const vistos = new Set();
  const out = [];
  for (const l of crudo) {
    if (typeof l !== "string" || !RE_LOGIN.test(l)) return null;
    const min = l.toLowerCase();
    if (vistos.has(min)) continue;
    vistos.add(min);
    out.push(l);
  }
  return out;
}

function normalizarDisciplinasRegistro(raw) {
  if (raw === undefined || raw === null || raw === "") return {};
  const crudo = parsearJson(raw);
  if (crudo === Symbol.for("json_invalido")) return null;
  if (crudo === null || crudo === undefined) return {};
  const mapa = new Map();
  if (Array.isArray(crudo)) {
    for (const d of crudo) {
      if (typeof d !== "string" || !PLANTILLAS_VALIDAS.has(d)) return null;
      mapa.set(d, { plantilla: d, editores: [] });
    }
  } else if (typeof crudo === "object") {
    for (const [d, conf] of Object.entries(crudo)) {
      if (!PLANTILLAS_VALIDAS.has(d)) return null;
      if (conf === false || conf === null || conf === undefined) continue;
      if (conf === true) {
        mapa.set(d, { plantilla: d, editores: [] });
        continue;
      }
      if (typeof conf !== "object" || Array.isArray(conf)) return null;
      const plantilla = conf.plantilla === undefined || conf.plantilla === null || conf.plantilla === "" ? d : conf.plantilla;
      if (typeof plantilla !== "string" || !PLANTILLAS_VALIDAS.has(plantilla)) return null;
      const editores = normalizarEditoresDocs(conf.editores);
      if (editores === null) return null;
      mapa.set(d, { plantilla, editores });
    }
  } else {
    return null;
  }
  const out = {};
  for (const d of PLANTILLAS_VALIDAS) {
    if (mapa.has(d)) out[d] = mapa.get(d);
  }
  return out;
}

/**
 * Parsea la salida de `wrangler d1 execute --json` (`[{ results: [...] }]`), un arreglo plano o texto vacío/inválido.
 */
export function parsearRegistroD1(texto) {
  if (typeof texto !== "string" || !texto.trim()) return [];
  let parsed;
  try {
    parsed = JSON.parse(texto);
  } catch {
    return [];
  }
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return [];
    const filas = parsed.every((x) => x && typeof x === "object" && !Array.isArray(x) && Array.isArray(x.results))
      ? parsed.flatMap((x) => x.results)
      : parsed;
    return filas.filter((f) => f && typeof f === "object" && !Array.isArray(f));
  }
  if (parsed && typeof parsed === "object" && Array.isArray(parsed.results)) {
    return parsed.results.filter((f) => f && typeof f === "object" && !Array.isArray(f));
  }
  return [];
}

/**
 * ¿`texto` tiene la forma de una salida de `wrangler d1 execute --json`? Un objeto con `results` (array) o un array no
 * vacío donde cada elemento es un objeto con `results` (array); en ambos casos `success`, si viene, no puede ser `false`.
 * Vacío, no JSON, `[]`, `[{}]`, `[{ error }]`, un objeto sin `results` (un error de wrangler) o `success: false` no lo son.
 */
export function esExportacionD1(texto) {
  if (typeof texto !== "string" || !texto.trim()) return false;
  let parsed;
  try {
    parsed = JSON.parse(texto);
  } catch {
    return false;
  }
  const esResultado = (x) =>
    Boolean(x) && typeof x === "object" && !Array.isArray(x) && Array.isArray(x.results) && x.success !== false;
  if (Array.isArray(parsed)) return parsed.length > 0 && parsed.every(esResultado);
  return esResultado(parsed);
}

/**
 * Valida y normaliza una fila proveniente de `proyectos_registro` al esquema de `projects.json`.
 * Devuelve `null` si cualquier campo es inválido o el estado no es `activo`.
 */
export function normalizarEntradaRegistro(fila) {
  if (!fila || typeof fila !== "object" || Array.isArray(fila)) return null;
  const id = fila.id;
  if (typeof id !== "string" || !RE_ID_PROYECTO.test(id) || IDS_RESERVADOS.has(id)) return null;
  if (fila.estado !== undefined && fila.estado !== "activo") return null;

  const nombreCrudo = fila.nombre ?? fila.name;
  if (typeof nombreCrudo !== "string") return null;
  const nombre = nombreCrudo.trim();
  if (nombre.length < 1 || nombre.length > 100 || CONTROL.test(nombre)) return null;

  const resumenCrudo = fila.resumen ?? fila.summary;
  if (typeof resumenCrudo !== "string") return null;
  const resumen = resumenCrudo.trim();
  if (resumen.length < 1 || resumen.length > 300 || CONTROL.test(resumen)) return null;

  let repo = "";
  if (fila.repo !== undefined && fila.repo !== null && fila.repo !== "") {
    if (typeof fila.repo !== "string" || !RE_REPO.test(fila.repo) || fila.repo.includes("..")) return null;
    const [propietario, nombreRepo] = fila.repo.split("/");
    if (propietario === "." || nombreRepo === "." || propietario.startsWith("-") || nombreRepo.startsWith("-")) return null;
    repo = fila.repo;
  }

  const ramaCruda = fila.rama ?? fila.branch;
  let branch = "";
  if (ramaCruda !== undefined && ramaCruda !== null && ramaCruda !== "") {
    if (!ramaValida(ramaCruda)) return null;
    if (repo) branch = ramaCruda;
  } else if (repo) {
    branch = "main";
  }

  const kindCrudo = fila.kind === undefined || fila.kind === null || fila.kind === "" ? "generico" : fila.kind;
  if (typeof kindCrudo !== "string" || !RE_KIND.test(kindCrudo)) return null;

  const taglineCrudo = fila.tagline === undefined || fila.tagline === null ? "" : fila.tagline;
  if (typeof taglineCrudo !== "string") return null;
  const tagline = taglineCrudo.trim();
  if (tagline.length > 100 || CONTROL.test(tagline)) return null;

  const theme = {
    accent: fila.theme?.accent ?? fila.theme_accent ?? DEFAULT_THEME.accent,
    deep: fila.theme?.deep ?? fila.theme_deep ?? DEFAULT_THEME.deep,
    warm: fila.theme?.warm ?? fila.theme_warm ?? DEFAULT_THEME.warm,
  };
  if (
    typeof theme.accent !== "string" || !RE_HEX.test(theme.accent) ||
    typeof theme.deep !== "string" || !RE_HEX.test(theme.deep) ||
    typeof theme.warm !== "string" || !RE_HEX.test(theme.warm)
  ) {
    return null;
  }

  const disciplinas = normalizarDisciplinasRegistro(fila.disciplinas);
  if (disciplinas === null) return null;
  if (!repo && Object.keys(disciplinas).length === 0) return null;

  const editoresDocs = normalizarEditoresDocs(fila.editores_docs ?? fila.editoresDocs);
  if (editoresDocs === null) return null;

  return {
    id,
    name: nombre,
    summary: resumen,
    repo,
    branch,
    kind: kindCrudo,
    tagline,
    theme,
    disciplinas,
    editoresDocs,
  };
}

/**
 * Combina proyectos estáticos (`projects.json`) con entradas dinámicas ya parseadas,
 * descartando duplicados o entradas inválidas sin interrumpir el build.
 */
export function combinarProyectos(estaticos, dinamicos, { avisar } = {}) {
  const base = Array.isArray(estaticos) ? [...estaticos] : [];
  const vistos = new Set(base.filter((p) => p && typeof p.id === "string").map((p) => p.id));
  for (const fila of Array.isArray(dinamicos) ? dinamicos : []) {
    const norm = normalizarEntradaRegistro(fila);
    if (!norm) {
      avisar?.("⚠ Entrada inválida en .registro-d1.json descartada.");
      continue;
    }
    if (vistos.has(norm.id)) {
      avisar?.("⚠ Proyecto duplicado en .registro-d1.json descartado.");
      continue;
    }
    vistos.add(norm.id);
    base.push(norm);
  }
  return base;
}

/**
 * Lee `<root>/.registro-d1.json` si existe y lo combina de forma segura con `estaticos`.
 * Con `estricto` (DOCS_STRICT=1), un archivo que existe pero no se puede leer o no es una salida de wrangler lanza:
 * seguir solo con projects.json dejaría fuera (y la poda borraría) todos los proyectos de D1.
 */
export function cargarProyectos(root, estaticos, opts = {}) {
  const base = Array.isArray(estaticos) ? estaticos : [];
  const ruta = join(root, opts.archivo || ".registro-d1.json");
  if (!existsSync(ruta)) return [...base];
  let texto = "";
  try {
    texto = readFileSync(ruta, "utf8");
  } catch {
    if (opts.estricto) throw new Error("No se pudo leer .registro-d1.json (modo estricto).");
    opts.avisar?.("⚠ No se pudo leer .registro-d1.json; se continúa solo con projects.json.");
    return [...base];
  }
  if (opts.estricto && !esExportacionD1(texto)) {
    throw new Error(".registro-d1.json está vacío o no es una salida de «wrangler d1 execute --json» (modo estricto).");
  }
  const filas = parsearRegistroD1(texto);
  return combinarProyectos(base, filas, opts);
}
