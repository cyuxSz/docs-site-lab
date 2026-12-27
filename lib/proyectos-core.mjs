// Gestión y registro visual de proyectos del portal sobre D1 (migrations/0004_proyectos.sql).
// Toda la configuración entra por el objeto env (corre en workerd).
import { clienteD1 } from "./almacen-d1.mjs";
import { HttpError, respuesta, leerCuerpo, exigirSesion, exigirEscritura, limitar, rechazarBearer } from "./api-comun.mjs";
import { sinBarraFinal } from "./normalizar-ruta.mjs";
import { canAccess } from "../access.config.js";
import { CLAVE_PETICION, CLAVE_PUBLICACION } from "./archivos-software.mjs";
import { validadaConBearer } from "./dispositivos-core.mjs";
import { loginValido, adminsDeEnv, esEditor, esEditorDeAlgunHardware, resolverProyectos } from "./roles-core.mjs";
import { ramaGitValida } from "../tools/rama-git.mjs";

export const RE_ID_PROYECTO = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const RE_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export { RE_RAMA } from "../tools/rama-git.mjs";
export const RE_HEX = /^#[0-9a-fA-F]{6}$/;
export const IDS_RESERVADOS = Object.freeze([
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
export const PLANTILLAS_VALIDAS = Object.freeze(["electronica", "mecanica"]);

const SET_RESERVADOS = new Set(IDS_RESERVADOS);
const SET_PLANTILLAS = new Set(PLANTILLAS_VALIDAS);
const RE_KIND = /^[a-z0-9-]{1,30}$/;
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
const DEFAULT_THEME = Object.freeze({ accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" });
const MAX_BODY = 16 * 1024;
const MAX_EDITORES = 50;
// Sin DELETE: desde la web ningún proyecto se borra de verdad. Mandarlo a la papelera va por /api/borrado.
const METODOS_PROYECTOS = ["GET", "POST", "PATCH"];
const METODOS_PUBLICAR_EDITORES = ["GET", "POST"];
// Mismo cuerpo para quien no pasa canAccess o no puede publicar: no revela si el proyecto existe ni su estado.
const SIN_PERMISO_PUBLICAR = "Solo los editores del proyecto pueden publicarlo";
// Candado de la papelera (migrations/0006_borrado.sql): acompaña a las escrituras de PATCH dentro de su batch.
const FUERA_DE_PAPELERA = "NOT EXISTS (SELECT 1 FROM proyectos_papelera pp WHERE pp.proyecto = ? AND pp.restaurado IS NULL)";
const ERROR_SOMBREADO = "Ese identificador lo usa un proyecto de projects.json; el registro no lo puede cambiar";
const ERROR_PAPELERA = "El proyecto está en la papelera; restáuralo antes de cambiarlo";
const ERROR_EDITORES = "Los editores del proyecto cambiaron mientras lo editabas; recarga y vuelve a intentarlo";
const ERROR_CAMBIO_EN_PARALELO = "El repositorio, la rama o las disciplinas del proyecto cambiaron mientras lo editabas; recarga y vuelve a intentarlo";
const USER_AGENT = "docs-site-lab";
// Estado de la última publicación (GET ?proyecto=&desde=): plazos y límite propio, aparte del de publicar.
const RE_DESDE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DESDE_MAX_MS = 24 * 60 * 60_000;
const DESDE_FUTURO_MS = 60_000;
const SIN_EJECUCION_MS = 2 * 60_000;
const ESPERA_GITHUB_MS = 8000;
const LIMITE_ESTADO = 30;
const RUNS_POR_PAGINA = 100;
const CAMPOS_EDITABLES = ["nombre", "resumen", "repo", "rama", "kind", "tagline", "theme", "disciplinas", "editores", "estado"];

const parsearJsonSeguro = (crudo, respaldo) => {
  if (typeof crudo !== "string") return crudo ?? respaldo;
  try {
    return JSON.parse(crudo);
  } catch {
    return respaldo;
  }
};

function validarId(id) {
  if (typeof id !== "string" || !RE_ID_PROYECTO.test(id)) throw new HttpError(400, "Identificador de proyecto inválido");
  if (SET_RESERVADOS.has(id)) throw new HttpError(400, "Ese identificador está reservado");
  return id;
}

function validarTexto(valor, { min, max, campo }) {
  if (typeof valor !== "string") throw new HttpError(400, `${campo} inválido`);
  const limpio = valor.trim();
  if (limpio.length < min || limpio.length > max || CONTROL.test(limpio)) {
    throw new HttpError(400, `${campo} inválido`);
  }
  return limpio;
}

function validarRepo(valor) {
  if (valor === undefined || valor === null || valor === "") return "";
  if (typeof valor !== "string") throw new HttpError(400, "Repositorio inválido");
  if (!RE_REPO.test(valor) || valor.includes("..")) throw new HttpError(400, "Repositorio inválido (usa propietario/nombre)");
  const [propietario, nombre] = valor.split("/");
  if (propietario === "." || nombre === "." || propietario.startsWith("-") || nombre.startsWith("-")) {
    throw new HttpError(400, "Repositorio inválido");
  }
  return valor;
}

function validarRama(valor, tieneRepo) {
  if (valor === undefined || valor === null || valor === "") return tieneRepo ? "main" : "";
  if (!ramaGitValida(valor)) throw new HttpError(400, "Rama inválida");
  return tieneRepo ? valor : "";
}

function validarKind(valor) {
  if (valor === undefined || valor === null || valor === "") return "generico";
  if (typeof valor !== "string" || !RE_KIND.test(valor)) throw new HttpError(400, "Tipo de proyecto inválido");
  return valor;
}

function validarTheme(valor) {
  if (valor === undefined || valor === null) return { ...DEFAULT_THEME };
  if (typeof valor !== "object" || Array.isArray(valor)) throw new HttpError(400, "Tema inválido");
  const { accent, deep, warm } = valor;
  if (
    typeof accent !== "string" || !RE_HEX.test(accent) ||
    typeof deep !== "string" || !RE_HEX.test(deep) ||
    typeof warm !== "string" || !RE_HEX.test(warm)
  ) {
    throw new HttpError(400, "Colores de tema inválidos (usa #RRGGBB)");
  }
  return { accent, deep, warm };
}

function validarEditores(valor) {
  if (valor === undefined || valor === null) return [];
  if (!Array.isArray(valor)) throw new HttpError(400, "Lista de editores inválida");
  if (valor.length > MAX_EDITORES) throw new HttpError(400, "Demasiados editores iniciales");
  const vistos = new Set();
  const out = [];
  for (const item of valor) {
    if (!loginValido(item)) throw new HttpError(400, "Login de editor inválido");
    const min = item.toLowerCase();
    if (vistos.has(min)) continue;
    vistos.add(min);
    out.push(item);
  }
  return out;
}

function validarEstado(valor, { defecto = null } = {}) {
  if ((valor === undefined || valor === null) && defecto !== null) return defecto;
  if (valor !== "borrador" && valor !== "activo") throw new HttpError(400, "Estado inválido");
  return valor;
}

/**
 * Normaliza la selección de disciplinas de hardware al formato `{ <id>: { plantilla, editores } }`.
 * Acepta un arreglo de ids válidos, un objeto por disciplina o null/undefined. Lanza HttpError(400) si hay valores inválidos.
 */
export function normalizarDisciplinas(valor) {
  if (valor === undefined || valor === null) return {};
  const mapa = new Map();
  if (Array.isArray(valor)) {
    for (const d of valor) {
      if (typeof d !== "string" || !SET_PLANTILLAS.has(d)) throw new HttpError(400, "Disciplina inválida");
      mapa.set(d, { plantilla: d, editores: [] });
    }
  } else if (typeof valor === "object") {
    for (const [d, conf] of Object.entries(valor)) {
      if (!SET_PLANTILLAS.has(d)) throw new HttpError(400, "Disciplina inválida");
      if (conf === false || conf === null || conf === undefined) continue;
      if (conf === true) {
        mapa.set(d, { plantilla: d, editores: [] });
        continue;
      }
      if (typeof conf !== "object" || Array.isArray(conf)) throw new HttpError(400, "Configuración de disciplina inválida");
      const plantilla = conf.plantilla === undefined || conf.plantilla === null || conf.plantilla === "" ? d : conf.plantilla;
      if (typeof plantilla !== "string" || !SET_PLANTILLAS.has(plantilla)) {
        throw new HttpError(400, "Plantilla de disciplina inválida");
      }
      mapa.set(d, { plantilla, editores: validarEditores(conf.editores) });
    }
  } else {
    throw new HttpError(400, "Disciplinas inválidas");
  }
  const out = {};
  for (const d of PLANTILLAS_VALIDAS) {
    if (mapa.has(d)) out[d] = mapa.get(d);
  }
  return out;
}

/**
 * Genera la checklist de pasos posteriores al alta o edición de un proyecto.
 */
export function checklistProyecto({ id, repo = "", disciplinas = {} } = {}) {
  const idSeguro = typeof id === "string" && RE_ID_PROYECTO.test(id) ? id : "mi-proyecto";
  const repoSeguro = typeof repo === "string" && RE_REPO.test(repo) && !repo.includes("..") ? repo : "";
  const listaDisc = Array.isArray(disciplinas)
    ? disciplinas.filter((d) => typeof d === "string" && SET_PLANTILLAS.has(d))
    : disciplinas && typeof disciplinas === "object"
      ? Object.keys(disciplinas).filter((d) => SET_PLANTILLAS.has(d))
      : [];

  const pasos = [];
  if (repoSeguro) {
    pasos.push({
      id: "kit",
      titulo: "Instalar el kit del portal en el repositorio",
      comando: `node tools/kit-proyecto.mjs ${repoSeguro} --id ${idSeguro}`,
      descripcion: "Clona el repo en local con gh autenticado, crea la rama docs/kit-portal con openwiki/, workflows y skills, y abre un PR.",
    });
    pasos.push({
      id: "wiki",
      titulo: "Generar la wiki inicial en local",
      comando: "/generar-wiki",
      descripcion: "Desde el clon local ejecuta /generar-wiki en Claude Code o pega PROMPT-WIKI.md en tu agente local para generar openwiki/.",
    });
  }
  if (listaDisc.length > 0) {
    pasos.push({
      id: "hardware",
      titulo: "Inicializar documentación de hardware",
      ruta: `/${idSeguro}/${listaDisc[0]}/`,
      descripcion: `Abre ${listaDisc.map((d) => `/${idSeguro}/${d}/`).join(" y ")} para crear las páginas desde la plantilla.`,
    });
  }
  pasos.push({
    id: "notion",
    titulo: "Importar páginas existentes desde Notion (opcional)",
    comando: "NOTION_TOKEN=... node tools/importar-notion.mjs",
    descripcion: "Si ya tienes documentación en Notion, expórtala con tools/importar-notion.mjs hacia openwiki/importado/ o en .zip para hardware.",
    opcional: true,
  });
  pasos.push({
    id: "auditoria",
    titulo: "Auditar páginas pendientes",
    ruta: `/${idSeguro}/auditoria/`,
    descripcion: `Revisa y valida páginas en estado sin-auditar o en-revision desde /${idSeguro}/auditoria/.`,
  });
  pasos.push({
    id: "editores",
    titulo: "Revisar editores y permisos",
    ruta: "/admin/",
    descripcion: "Ajusta editores por proyecto o disciplina desde el panel /admin/.",
  });
  return pasos;
}

function disciplinasDeFila(crudo) {
  const parsed = parsearJsonSeguro(crudo, {});
  try {
    return normalizarDisciplinas(parsed);
  } catch {
    return {};
  }
}

function editoresDeFila(crudo) {
  const parsed = parsearJsonSeguro(crudo, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((e) => loginValido(e));
}

function filaAProyectoRegistro(f) {
  return {
    id: f.id,
    nombre: f.nombre,
    resumen: f.resumen,
    repo: typeof f.repo === "string" ? f.repo : "",
    rama: typeof f.rama === "string" ? f.rama : "",
    kind: typeof f.kind === "string" && f.kind ? f.kind : "generico",
    tagline: typeof f.tagline === "string" ? f.tagline : "",
    theme: {
      accent: typeof f.theme_accent === "string" && RE_HEX.test(f.theme_accent) ? f.theme_accent : DEFAULT_THEME.accent,
      deep: typeof f.theme_deep === "string" && RE_HEX.test(f.theme_deep) ? f.theme_deep : DEFAULT_THEME.deep,
      warm: typeof f.theme_warm === "string" && RE_HEX.test(f.theme_warm) ? f.theme_warm : DEFAULT_THEME.warm,
    },
    disciplinas: disciplinasDeFila(f.disciplinas),
    editores: editoresDeFila(f.editores_docs),
    estado: f.estado,
    creadoPor: f.creado_por,
    creado: Number(f.creado),
    actualizado: Number(f.actualizado),
  };
}

function resumenEstatico(p) {
  return {
    id: p.id,
    nombre: typeof p.name === "string" && p.name ? p.name : typeof p.nombre === "string" && p.nombre ? p.nombre : p.id,
    resumen: typeof p.summary === "string" ? p.summary : typeof p.resumen === "string" ? p.resumen : "",
    repo: typeof p.repo === "string" ? p.repo : "",
    rama: typeof p.branch === "string" ? p.branch : typeof p.rama === "string" ? p.rama : "",
    kind: typeof p.kind === "string" && p.kind ? p.kind : "generico",
    tagline: typeof p.tagline === "string" ? p.tagline : "",
    theme: p.theme && typeof p.theme === "object" ? p.theme : null,
    disciplinas: p.disciplinas && typeof p.disciplinas === "object" ? Object.keys(p.disciplinas) : [],
    editores: Array.isArray(p.editoresDocs) ? p.editoresDocs.filter((e) => loginValido(e)) : [],
  };
}

/**
 * Combina en tiempo de ejecución la lista estática (`projects.json`) con las filas válidas de `proyectos_registro` en D1.
 * Falla de forma segura devolviendo `estaticos` intacto si falta `db`, no existe la tabla o la tabla está vacía.
 * `alFallar` se llama si la tabla no se pudo leer: la lista puede estar incompleta.
 */
export async function cargarProyectosRuntime(estaticos, db, { soloActivos = true, alFallar } = {}) {
  const base = Array.isArray(estaticos) ? estaticos : [];
  if (!db || typeof db.prepare !== "function") return base;
  let results;
  try {
    const sql = soloActivos
      ? "SELECT id, nombre, resumen, repo, rama, kind, tagline, theme_accent, theme_deep, theme_warm, disciplinas, estado FROM proyectos_registro WHERE estado = 'activo' ORDER BY creado ASC, id ASC"
      : "SELECT id, nombre, resumen, repo, rama, kind, tagline, theme_accent, theme_deep, theme_warm, disciplinas, estado FROM proyectos_registro ORDER BY creado ASC, id ASC";
    ({ results } = await db.prepare(sql).all());
  } catch {
    alFallar?.();
    return base;
  }
  if (!Array.isArray(results) || results.length === 0) return base;

  const vistos = new Set(base.filter((p) => p && typeof p.id === "string").map((p) => p.id));
  const extras = [];
  for (const f of results) {
    if (!f || typeof f.id !== "string" || !RE_ID_PROYECTO.test(f.id) || SET_RESERVADOS.has(f.id) || vistos.has(f.id)) continue;
    if (soloActivos && f.estado !== "activo") continue;
    if (!soloActivos && f.estado !== "borrador" && f.estado !== "activo") continue;
    const repo =
      typeof f.repo === "string" && (!f.repo || (RE_REPO.test(f.repo) && !f.repo.includes("..") && !/^-|\/-/.test(f.repo))) ? f.repo : null;
    if (repo === null) continue;
    const branch = repo ? (ramaGitValida(f.rama) ? f.rama : "main") : "";
    const disciplinas = disciplinasDeFila(f.disciplinas);
    if (!repo && Object.keys(disciplinas).length === 0) continue;
    vistos.add(f.id);
    extras.push({
      id: f.id,
      name: typeof f.nombre === "string" && f.nombre ? f.nombre : f.id,
      summary: typeof f.resumen === "string" ? f.resumen : "",
      repo,
      branch,
      kind: typeof f.kind === "string" && RE_KIND.test(f.kind) ? f.kind : "generico",
      tagline: typeof f.tagline === "string" ? f.tagline : "",
      theme: {
        accent: typeof f.theme_accent === "string" && RE_HEX.test(f.theme_accent) ? f.theme_accent : DEFAULT_THEME.accent,
        deep: typeof f.theme_deep === "string" && RE_HEX.test(f.theme_deep) ? f.theme_deep : DEFAULT_THEME.deep,
        warm: typeof f.theme_warm === "string" && RE_HEX.test(f.theme_warm) ? f.theme_warm : DEFAULT_THEME.warm,
      },
      disciplinas,
      estado: f.estado,
      origen: "d1",
    });
  }
  return extras.length ? [...base, ...extras] : base;
}

function validarAltaProyecto(body) {
  const id = validarId(body.id);
  const nombre = validarTexto(body.nombre, { min: 1, max: 100, campo: "Nombre" });
  const resumen = validarTexto(body.resumen, { min: 1, max: 300, campo: "Resumen" });
  const repo = validarRepo(body.repo);
  const rama = validarRama(body.rama, Boolean(repo));
  const kind = validarKind(body.kind);
  const tagline = validarTexto(body.tagline ?? "", { min: 0, max: 100, campo: "Texto de la frase corta" });
  const theme = validarTheme(body.theme);
  const disciplinas = normalizarDisciplinas(body.disciplinas);
  if (!repo && Object.keys(disciplinas).length === 0) {
    throw new HttpError(400, "Un proyecto sin repositorio requiere al menos una disciplina");
  }
  const editores = validarEditores(body.editores);
  const estado = validarEstado(body.estado, { defecto: "borrador" });
  return { id, nombre, resumen, repo, rama, kind, tagline, theme, disciplinas, editores, estado };
}

function validarEdicionProyecto(body, actual) {
  const hayCambios = CAMPOS_EDITABLES.some((k) => Object.hasOwn(body, k));
  if (!hayCambios) throw new HttpError(400, "No se especificaron cambios");

  const previo = filaAProyectoRegistro(actual);
  const nombre = Object.hasOwn(body, "nombre") ? validarTexto(body.nombre, { min: 1, max: 100, campo: "Nombre" }) : previo.nombre;
  const resumen = Object.hasOwn(body, "resumen") ? validarTexto(body.resumen, { min: 1, max: 300, campo: "Resumen" }) : previo.resumen;
  const repo = Object.hasOwn(body, "repo") ? validarRepo(body.repo) : previo.repo;
  const ramaEntrada = Object.hasOwn(body, "rama") ? body.rama : previo.rama;
  const rama = validarRama(ramaEntrada, Boolean(repo));
  const kind = Object.hasOwn(body, "kind") ? validarKind(body.kind) : previo.kind;
  const tagline = Object.hasOwn(body, "tagline") ? validarTexto(body.tagline ?? "", { min: 0, max: 100, campo: "Texto de la frase corta" }) : previo.tagline;
  const theme = Object.hasOwn(body, "theme") ? validarTheme(body.theme) : previo.theme;
  const disciplinas = Object.hasOwn(body, "disciplinas") ? normalizarDisciplinas(body.disciplinas) : previo.disciplinas;
  if (!repo && Object.keys(disciplinas).length === 0) {
    throw new HttpError(400, "Un proyecto sin repositorio requiere al menos una disciplina");
  }
  const editores = Object.hasOwn(body, "editores") ? validarEditores(body.editores) : previo.editores;
  const estado = Object.hasOwn(body, "estado") ? validarEstado(body.estado) : previo.estado;
  return {
    id: previo.id,
    nombre,
    resumen,
    repo,
    rama,
    kind,
    tagline,
    theme,
    disciplinas,
    editores,
    estado,
    editoresPrevios: previo.editores,
  };
}

// Quién puede publicar un proyecto: admin, editor global, editor de todo el proyecto (D1) o editoresDocs.
// Un editor de una sola disciplina no publica. Fail-closed ante fallos de D1.
// También cuentan los editores_docs de un proyecto activo del registro (un proyecto en la papelera queda en borrador),
// salvo que el id esté en projects.json: ahí manda su editoresDocs.
// Con { estricto: true } los fallos de D1 se propagan en vez de devolver false.
export async function puedePublicar(login, proyecto, { env = {}, db, proyectos = [], estricto = false } = {}) {
  if (await esEditor(login, proyecto, "", { env, db, proyectos, estricto })) return true;
  if (!loginValido(login) || typeof proyecto !== "string" || !proyecto) return false;
  let lista;
  try {
    lista = await resolverProyectos(proyectos, env);
  } catch {
    return false;
  }
  if (lista.some((p) => p && p.id === proyecto)) return false;
  const d1 = db !== undefined ? db : env?.DB ?? null;
  if (!d1 || typeof d1.prepare !== "function") return false;
  try {
    const fila = await d1
      .prepare("SELECT editores_docs FROM proyectos_registro WHERE id = ? AND estado = 'activo'")
      .bind(proyecto)
      .first();
    if (!fila) return false;
    const min = login.toLowerCase();
    return editoresDeFila(fila.editores_docs).some((e) => e.toLowerCase() === min);
  } catch (e) {
    if (estricto) throw e;
    return false;
  }
}

const segundoIso = (ms) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");

// Milisegundos de un `desde` con forma exacta y fecha real (sin 30 de febrero), o null.
function msDeDesde(valor) {
  if (typeof valor !== "string" || !RE_DESDE.test(valor)) return null;
  const ms = Date.parse(valor);
  return Number.isFinite(ms) && segundoIso(ms) === valor ? ms : null;
}

// Repositorio y rama del despliegue, con la página de GitHub donde se ven las ejecuciones.
function configDespliegue(env) {
  const repo = typeof env?.DEPLOY_REPO === "string" && env.DEPLOY_REPO.trim() ? env.DEPLOY_REPO.trim() : "cyuxSz/docs-site-lab";
  const ref = typeof env?.DEPLOY_REF === "string" && env.DEPLOY_REF.trim() ? env.DEPLOY_REF.trim() : "main";
  if (!RE_REPO.test(repo) || repo.includes("..") || !ramaGitValida(ref)) throw new HttpError(503, "Configuración de despliegue inválida");
  return {
    ref,
    api: `https://api.github.com/repos/${repo}/actions/workflows/deploy-cloudflare.yml`,
    ejecuciones: `https://github.com/${repo}/actions/workflows/deploy-cloudflare.yml`,
  };
}

const tokenDespliegue = (env) => (typeof env?.DEPLOY_DISPATCH_TOKEN === "string" ? env.DEPLOY_DISPATCH_TOKEN.trim() : "");

// { estado, hora } según la lista de ejecuciones de GitHub, o null si la respuesta no se entiende. Cuenta la más antigua creada
// desde el clic: GitHub no dice qué ejecución creó cada despacho.
function estadoDeEjecuciones(json, desde, ahoraMs) {
  const runs = json?.workflow_runs;
  if (!Array.isArray(runs)) return null;
  // Llegan de la más nueva a la más antigua: si hay más de una página, la que se busca no está aquí.
  if (Number(json.total_count) > runs.length && runs.length >= RUNS_POR_PAGINA) return null;
  const desdeMs = Date.parse(desde);
  let run = null;
  for (const r of runs) {
    const ms = Date.parse(r?.created_at);
    if (ms >= desdeMs && (!run || ms < Date.parse(run.created_at))) run = r;
  }
  if (!run) return ahoraMs - desdeMs > SIN_EJECUCION_MS ? null : { estado: "en-curso", hora: desde };
  if (typeof run.status !== "string") return null;
  const final = run.status === "completed";
  const hora = final ? run.updated_at : (run.run_started_at ?? run.created_at);
  if (typeof hora !== "string" || !Number.isFinite(Date.parse(hora))) return null;
  return { estado: !final ? "en-curso" : run.conclusion === "success" ? "termino" : "fallo", hora };
}

const esErrorUnico = (err) => /UNIQUE constraint failed|PRIMARY KEY/i.test(String(err?.message ?? ""));

/**
 * Crea el handler HTTP para `/api/admin/proyectos`, `/api/admin/proyectos/publicar` y `/api/proyectos/publicar`
 * (esta última para editores, solo con la cookie de sesión).
 */
export function crearHandler({ env = {}, db = null, redis = null, estaticos, proyectos = [], restringidos, fetchFn = fetch, ahora = Date.now } = {}) {
  const d1 = env?.DB ?? db ?? null;
  const almacen = redis ?? (d1 ? clienteD1(d1, { ahora }) : null);
  const fuenteEstaticos = estaticos ?? proyectos;

  async function listaEstaticos() {
    const lista = typeof fuenteEstaticos === "function" ? await fuenteEstaticos(env) : fuenteEstaticos;
    return Array.isArray(lista) ? lista : [];
  }

  // En administración un fallo de D1 propaga (503) en lugar de silenciarse.
  async function exigirAdmin(login) {
    if (!loginValido(login)) throw new HttpError(403, "Se requiere permiso de administrador");
    const min = login.toLowerCase();
    if (adminsDeEnv(env).includes(min)) return;
    const fila = await d1
      .prepare("SELECT 1 AS ok FROM roles WHERE lower(login) = ? AND rol = 'admin' LIMIT 1")
      .bind(min)
      .first();
    if (!fila) throw new HttpError(403, "Se requiere permiso de administrador");
  }

  // Ids de los proyectos en la papelera. Devuelve null si todavía no existe la tabla de la migración 0006:
  // el panel sigue funcionando con los estados de siempre.
  async function idsEnPapelera() {
    try {
      const { results } = await d1.prepare("SELECT proyecto FROM proyectos_papelera WHERE restaurado IS NULL").all();
      return new Set((results ?? []).map((f) => f.proyecto));
    } catch (e) {
      if (/no such table/i.test(String(e?.message ?? ""))) return null;
      throw e;
    }
  }

  // canAccess y puedePublicar, sin consultar si el proyecto existe ni su estado.
  async function permitePublicar(login, proyecto, est) {
    if (!canAccess(login, `/${proyecto}/`, restringidos)) return false;
    return await puedePublicar(login, proyecto, { env, db: d1, proyectos: est });
  }

  // Una petición rechazada deja escrito qué había antes. Mientras la dueña de la marca sea una rechazada, se retrocede a lo suyo:
  // así no queda la fecha de ninguna, se rechacen en el orden que sea.
  async function retirarMarca(peticion, anterior, anteriorPeticion) {
    const rechazada = (id) => `publicacion:rechazada:${id}`;
    // El almacén solo borra lo caducado al volver a pedirlo, y estas claves no se repiten.
    await d1.prepare("DELETE FROM claves WHERE k >= 'publicacion:rechazada:' AND k < 'publicacion:rechazada;' AND exp <= ?").bind(Number(ahora())).run();
    await almacen.exec([["SET", rechazada(peticion), JSON.stringify([anterior, anteriorPeticion]), "EX", 3600]]);
    for (let i = 0; i < 20; i++) {
      const [duena] = await almacen.exec([["GET", CLAVE_PETICION]]);
      const [previa] = duena ? await almacen.exec([["GET", rechazada(duena)]]) : [];
      if (!previa) return;
      await devolverMarca(duena, ...JSON.parse(previa));
    }
  }

  // Vuelven la fecha y su dueña, si la marca sigue siendo de esa petición.
  async function devolverMarca(peticion, anterior, anteriorPeticion) {
    const devolver = (clave, valor) => {
      const mia = "k = ? AND EXISTS (SELECT 1 FROM claves WHERE k = ? AND v = ?)";
      const params = [clave, CLAVE_PETICION, peticion];
      return typeof valor === "string"
        ? d1.prepare(`UPDATE claves SET v = ? WHERE ${mia}`).bind(valor, ...params)
        : d1.prepare(`DELETE FROM claves WHERE ${mia}`).bind(...params);
    };
    await d1.batch([devolver(CLAVE_PUBLICACION, anterior), devolver(CLAVE_PETICION, anteriorPeticion)]);
  }

  // Orden compartido por /api/admin/proyectos/publicar y /api/proyectos/publicar: permisos antes de revelar
  // existencia o estado, y el límite después de la autorización. La ruta de admin (ya pasó exigirAdmin) no aplica
  // canAccess, como antes, pero sigue llamando a puedePublicar; la de editores aplica los dos.
  async function manejarPublicar(request, login, { esAdmin = false } = {}) {
    exigirEscritura(request);
    const body = await leerCuerpo(request, MAX_BODY);
    const proyecto = validarId(body.proyecto);

    const est = await listaEstaticos();
    const permitido = esAdmin
      ? await puedePublicar(login, proyecto, { env, db: d1, proyectos: est, estricto: true })
      : await permitePublicar(login, proyecto, est);
    if (!permitido) throw new HttpError(403, SIN_PERMISO_PUBLICAR);

    const enEstaticos = est.some((p) => p && p.id === proyecto);
    if (!enEstaticos) {
      const fila = await d1.prepare("SELECT id, estado FROM proyectos_registro WHERE id = ?").bind(proyecto).first();
      if (!fila) throw new HttpError(404, "Proyecto no encontrado");
      if ((await idsEnPapelera())?.has(proyecto)) throw new HttpError(409, "El proyecto está en la papelera; restáuralo antes de publicarlo");
      if (fila.estado !== "activo") throw new HttpError(409, "Activa el proyecto antes de publicar");
    }

    await limitar(almacen, "publicar", login);

    const token = tokenDespliegue(env);
    if (!token) {
      return respuesta(200, { publicado: false, mensaje: "Se publicará en el próximo despliegue" });
    }

    const despliegue = configDespliegue(env);
    const desde = segundoIso(Number(ahora()));
    // Desde aquí la lista de archivos de la wiki desplegada puede quedarse vieja: hasta que llegue la nueva no se borran archivos
    // «sin usar». Va antes de pedirlo, para que nunca haya una publicación en marcha sin anotar.
    const marca = new Date(Number(ahora())).toISOString();
    const peticion = crypto.randomUUID();
    const [anterior, anteriorPeticion] = await almacen.exec([["GET", CLAVE_PUBLICACION], ["GET", CLAVE_PETICION], ["SET", CLAVE_PUBLICACION, marca], ["SET", CLAVE_PETICION, peticion]]);

    let res;
    try {
      res = await fetchFn(`${despliegue.api}/dispatches`, {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "User-Agent": USER_AGENT,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ref: despliegue.ref,
          inputs: { proyecto, origen: "portal", solicitante: login },
        }),
      });
    } catch {
      throw new HttpError(502, "No se pudo iniciar el despliegue en GitHub Actions");
    }
    await res.body?.cancel?.().catch(() => {});
    if (!res.ok) {
      // Con un 4xx GitHub no lanzó nada: vuelve la marca de antes, si nadie publicó entretanto. Con un 5xx o sin red no se sabe.
      if (res.status >= 400 && res.status < 500) await retirarMarca(peticion, anterior, anteriorPeticion).catch(() => {});
      throw new HttpError(502, "No se pudo iniciar el despliegue en GitHub Actions");
    }
    return respuesta(200, {
      publicado: false,
      despachado: true,
      mensaje: "Despliegue solicitado: GitHub Actions lo valida y lo publica en unos minutos",
      desde,
      ejecuciones: despliegue.ejecuciones,
    });
  }

  // Quién ve «Auditoría y publicar» en el menú: quien puede publicar o edita alguna disciplina de ese proyecto.
  async function permiteEditar(login, proyecto, est) {
    if (!canAccess(login, `/${proyecto}/`, restringidos)) return false;
    if (await puedePublicar(login, proyecto, { env, db: d1, proyectos: est })) return true;
    const p = (await cargarProyectosRuntime(est, d1)).find((x) => x && x.id === proyecto);
    return p ? await esEditorDeAlgunHardware(login, { env, db: d1, proyectos: [p], restringidos }) : false;
  }

  // Cómo va la publicación pedida en `desde`. Lo que GitHub no deje saber es «sin-comprobar»: nunca se devuelve su texto.
  async function estadoPublicacion(login, desde) {
    const desdeMs = msDeDesde(desde);
    const ahoraMs = Number(ahora());
    if (desdeMs === null || desdeMs - ahoraMs > DESDE_FUTURO_MS || ahoraMs - desdeMs > DESDE_MAX_MS) {
      throw new HttpError(400, "Fecha de la publicación inválida o demasiado antigua");
    }
    await limitar(almacen, "publicar-estado", login, { limite: LIMITE_ESTADO, aviso: "Demasiadas consultas" });
    const { api, ref, ejecuciones } = configDespliegue(env);
    const token = tokenDespliegue(env);
    let leido = null;
    if (token) {
      try {
        const q = new URLSearchParams({ event: "workflow_dispatch", branch: ref, created: `>=${desde}`, per_page: String(RUNS_POR_PAGINA) });
        const res = await fetchFn(`${api}/runs?${q}`, {
          headers: { Accept: "application/vnd.github+json", "User-Agent": USER_AGENT, Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(ESPERA_GITHUB_MS),
        });
        if (res.ok) leido = estadoDeEjecuciones(await res.json(), desde, ahoraMs);
        else await res.body?.cancel?.();
      } catch {
        leido = null;
      }
    }
    return respuesta(200, { ...(leido ?? { estado: "sin-comprobar", hora: null }), ejecuciones });
  }

  // GET ?proyecto=<id>, ?proyecto=<id>&editar=1 o ?proyecto=<id>&desde=<ISO>: esas claves y una vez cada una.
  // No mira si el proyecto existe.
  async function consultarPublicar(request, login) {
    const params = new URL(request.url).searchParams;
    const claves = [...params.keys()];
    const otra = claves.filter((k) => k !== "proyecto");
    const conEditar = otra[0] === "editar" && params.get("editar") === "1";
    if (claves.length - otra.length !== 1 || otra.length > 1 || (otra.length === 1 && !conEditar && otra[0] !== "desde")) {
      throw new HttpError(400, "Consulta inválida: usa ?proyecto=<id>");
    }
    const proyecto = validarId(params.get("proyecto"));
    const est = await listaEstaticos();
    if (conEditar) return respuesta(200, { puedeEditar: await permiteEditar(login, proyecto, est) });
    if (otra.length) {
      if (!(await permitePublicar(login, proyecto, est))) throw new HttpError(403, SIN_PERMISO_PUBLICAR);
      return await estadoPublicacion(login, params.get("desde"));
    }
    return respuesta(200, { puedePublicar: await permitePublicar(login, proyecto, est) });
  }

  // Ruta de editores (fuera de /api/admin): solo la cookie de sesión, sin exigirAdmin.
  async function atenderPublicarEditores(request) {
    if (!METODOS_PUBLICAR_EDITORES.includes(request.method)) {
      throw new HttpError(405, "Método no permitido", { allow: METODOS_PUBLICAR_EDITORES.join(", ") });
    }
    const login = await exigirSesion(request, env);
    if (validadaConBearer(request)) throw new HttpError(403, "Esta ruta solo admite la sesión del navegador");
    if (!d1 || !almacen) throw new HttpError(503, "Proyectos no configurados");
    if (request.method === "GET") return await consultarPublicar(request, login);
    return await manejarPublicar(request, login);
  }

  async function atender(request) {
    const ruta = sinBarraFinal(new URL(request.url).pathname);
    if (ruta === "/api/proyectos/publicar") return await atenderPublicarEditores(request);
    const esPublicar = ruta === "/api/admin/proyectos/publicar";
    if (!esPublicar && !METODOS_PROYECTOS.includes(request.method)) {
      throw new HttpError(405, "Método no permitido", { allow: METODOS_PROYECTOS.join(", ") });
    }
    if (esPublicar && request.method !== "POST") {
      throw new HttpError(405, "Método no permitido", { allow: "POST" });
    }

    // Administración: solo la cookie de sesión, también si la puerta de alcance dejara pasar un token.
    rechazarBearer(request);
    const login = await exigirSesion(request, env);
    if (!d1 || !almacen) throw new HttpError(503, "Proyectos no configurados");
    await exigirAdmin(login);

    if (esPublicar) return await manejarPublicar(request, login, { esAdmin: true });

    const metodo = request.method;
    if (metodo === "GET") {
      const est = await listaEstaticos();
      const { results } = await d1
        .prepare(
          "SELECT id, nombre, resumen, repo, rama, kind, tagline, theme_accent, theme_deep, theme_warm, disciplinas, editores_docs, estado, creado_por, creado, actualizado " +
            "FROM proyectos_registro ORDER BY creado ASC, id ASC",
        )
        .all();
      const tieneDispatchToken = Boolean(tokenDespliegue(env));
      const papelera = (await idsEnPapelera()) ?? new Set();
      return respuesta(200, {
        yo: login,
        proyectosRegistro: (results ?? []).map(filaAProyectoRegistro).map((p) => (papelera.has(p.id) ? { ...p, estado: "papelera" } : p)),
        proyectosEstaticos: est.filter((p) => p && typeof p.id === "string" && p.id).map(resumenEstatico),
        tieneDispatchToken,
      });
    }

    exigirEscritura(request);
    const body = await leerCuerpo(request, MAX_BODY);

    if (metodo === "POST") {
      const datos = validarAltaProyecto(body);
      const est = await listaEstaticos();
      if (est.some((p) => p && p.id === datos.id)) {
        throw new HttpError(409, "Ya existe un proyecto con ese identificador");
      }
      await limitar(almacen, "proyectos", login);

      const existente = await d1.prepare("SELECT 1 AS ok FROM proyectos_registro WHERE id = ?").bind(datos.id).first();
      if (existente) throw new HttpError(409, "Ya existe un proyecto con ese identificador");

      const ahoraMs = Number(ahora());
      const stmts = [
        d1
          .prepare(
            "INSERT INTO proyectos_registro " +
              "(id, nombre, resumen, repo, rama, kind, tagline, theme_accent, theme_deep, theme_warm, disciplinas, editores_docs, estado, creado_por, creado, actualizado) " +
              "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          )
          .bind(
            datos.id,
            datos.nombre,
            datos.resumen,
            datos.repo,
            datos.rama,
            datos.kind,
            datos.tagline,
            datos.theme.accent,
            datos.theme.deep,
            datos.theme.warm,
            JSON.stringify(datos.disciplinas),
            JSON.stringify(datos.editores),
            datos.estado,
            login,
            ahoraMs,
            ahoraMs,
          ),
        ...datos.editores.map((editorLogin) =>
          d1
            .prepare(
              "INSERT INTO roles (login, rol, proyecto, disciplina, nombre, avatar, otorgado_por, creado) " +
                "VALUES (?, 'editor', ?, '', '', '', ?, ?) ON CONFLICT DO NOTHING",
            )
            .bind(editorLogin, datos.id, login, ahoraMs),
        ),
      ];
      try {
        await d1.batch(stmts);
      } catch (e) {
        if (esErrorUnico(e)) throw new HttpError(409, "Ya existe un proyecto con ese identificador");
        throw e;
      }

      const proyecto = {
        id: datos.id,
        nombre: datos.nombre,
        resumen: datos.resumen,
        repo: datos.repo,
        rama: datos.rama,
        kind: datos.kind,
        tagline: datos.tagline,
        theme: datos.theme,
        disciplinas: datos.disciplinas,
        editores: datos.editores,
        estado: datos.estado,
        creadoPor: login,
        creado: ahoraMs,
        actualizado: ahoraMs,
      };
      return respuesta(201, {
        proyecto,
        checklist: checklistProyecto({ id: datos.id, repo: datos.repo, disciplinas: datos.disciplinas }),
      });
    }

    if (metodo === "PATCH") {
      const id = validarId(body.id);
      const actual = await d1
        .prepare(
          "SELECT id, nombre, resumen, repo, rama, kind, tagline, theme_accent, theme_deep, theme_warm, disciplinas, editores_docs, estado, creado_por, creado, actualizado " +
            "FROM proyectos_registro WHERE id = ?",
        )
        .bind(id)
        .first();
      if (!actual) throw new HttpError(404, "Proyecto no encontrado");
      // Fila sombreada: su id también está en projects.json, y sus roles son los del proyecto estático.
      if ((await listaEstaticos()).some((p) => p && p.id === id)) throw new HttpError(409, ERROR_SOMBREADO);

      // Un proyecto en la papelera no se toca, sea cual sea el cambio. Con la tabla presente el candado viaja además
      // en el SQL del batch, para que un paso a la papelera simultáneo no deje colarse la edición.
      const papelera = await idsEnPapelera();
      if (papelera?.has(id)) throw new HttpError(409, ERROR_PAPELERA);
      const conCandado = papelera !== null;
      const candado = conCandado ? " AND " + FUERA_DE_PAPELERA : "";
      const conId = (valores) => (conCandado ? [...valores, id] : valores);

      const datos = validarEdicionProyecto(body, actual);
      await limitar(almacen, "proyectos", login);

      const ahoraMs = Number(ahora());
      const cambiaEditores = Object.hasOwn(body, "editores");
      const cambiaInvariantes = ["repo", "rama", "disciplinas"].some((k) => Object.hasOwn(body, k));
      const previosMin = new Set(datos.editoresPrevios.map((e) => e.toLowerCase()));
      const nuevosEditores = cambiaEditores ? datos.editores.filter((e) => !previosMin.has(e.toLowerCase())) : [];
      // Quitar a alguien de la lista le quita también su rol de editor del proyecto, en el mismo batch.
      const actualesMin = new Set(datos.editores.map((e) => e.toLowerCase()));
      const quitadosMin = cambiaEditores ? [...previosMin].filter((e) => !actualesMin.has(e)) : [];

      // Solo se escriben las columnas de los campos que trae el cuerpo (lista fija en el código; los valores van enlazados).
      const sets = [];
      const valores = [];
      const poner = (col, v) => {
        sets.push(`${col} = ?`);
        valores.push(v);
      };
      if (Object.hasOwn(body, "nombre")) poner("nombre", datos.nombre);
      if (Object.hasOwn(body, "resumen")) poner("resumen", datos.resumen);
      if (Object.hasOwn(body, "repo")) poner("repo", datos.repo);
      if (Object.hasOwn(body, "repo") || Object.hasOwn(body, "rama")) poner("rama", datos.rama);
      if (Object.hasOwn(body, "kind")) poner("kind", datos.kind);
      if (Object.hasOwn(body, "tagline")) poner("tagline", datos.tagline);
      if (Object.hasOwn(body, "theme")) {
        poner("theme_accent", datos.theme.accent);
        poner("theme_deep", datos.theme.deep);
        poner("theme_warm", datos.theme.warm);
      }
      if (Object.hasOwn(body, "disciplinas")) poner("disciplinas", JSON.stringify(datos.disciplinas));
      if (cambiaEditores) poner("editores_docs", JSON.stringify(datos.editores));
      if (Object.hasOwn(body, "estado")) poner("estado", datos.estado);
      poner("actualizado", ahoraMs);

      // Si cambian los editores, todo el batch depende de que editores_docs siga valiendo lo leído. Los roles van antes que
      // el UPDATE (que cambia editores_docs) y comparan con una subconsulta; el UPDATE va al final con su propia comparación.
      // Igual con repo, rama o disciplinas: el cambio solo se aplica si repo, rama y disciplinas siguen valiendo lo leído, para que
      // dos ediciones en paralelo no dejen una fila sin repo ni disciplinas, o con rama y sin repo.
      const editoresLeidos = actual.editores_docs;
      const invariantesLeidas = [actual.repo, actual.rama, actual.disciplinas];
      const mismoEditores = " AND (SELECT editores_docs FROM proyectos_registro WHERE id = ?) = ?";
      const mismasInvariantes = " AND EXISTS (SELECT 1 FROM proyectos_registro WHERE id = ? AND repo IS ? AND rama IS ? AND disciplinas IS ?)";
      const guardaRoles = (cambiaEditores ? mismoEditores : "") + (cambiaInvariantes ? mismasInvariantes : "");
      const valoresGuardaRoles = [
        ...(cambiaEditores ? [datos.id, editoresLeidos] : []),
        ...(cambiaInvariantes ? [datos.id, ...invariantesLeidas] : []),
      ];
      const filtroRoles = (conCandado ? " WHERE " + FUERA_DE_PAPELERA : " WHERE 1") + guardaRoles;
      const stmtUpdate = d1
        .prepare(
          "UPDATE proyectos_registro SET " +
            sets.join(", ") +
            " WHERE id = ?" +
            candado +
            (cambiaEditores ? " AND editores_docs = ?" : "") +
            (cambiaInvariantes ? " AND repo IS ? AND rama IS ? AND disciplinas IS ?" : ""),
        )
        .bind(
          ...valores,
          datos.id,
          ...(conCandado ? [id] : []),
          ...(cambiaEditores ? [editoresLeidos] : []),
          ...(cambiaInvariantes ? invariantesLeidas : []),
        );
      const stmts = [
        ...nuevosEditores.map((editorLogin) =>
          d1
            .prepare(
              "INSERT INTO roles (login, rol, proyecto, disciplina, nombre, avatar, otorgado_por, creado) " +
                "SELECT ?, 'editor', ?, '', '', '', ?, ?" +
                filtroRoles +
                " ON CONFLICT DO NOTHING",
            )
            .bind(...[editorLogin, datos.id, login, ahoraMs], ...(conCandado ? [id] : []), ...valoresGuardaRoles),
        ),
        ...quitadosMin.map((editorMin) =>
          d1
            .prepare(
              "DELETE FROM roles WHERE rol = 'editor' AND proyecto = ? AND disciplina = '' AND lower(login) = ?" +
                candado +
                guardaRoles,
            )
            .bind(...conId([datos.id, editorMin]), ...valoresGuardaRoles),
        ),
        stmtUpdate,
      ];
      const resBatch = await d1.batch(stmts);
      if (Number(resBatch?.[stmts.length - 1]?.meta?.changes ?? 0) === 0) {
        // Sin cambios en la fila: o el proyecto pasó a la papelera, o los editores, el repo, la rama o las disciplinas cambiaron
        // desde que se leyeron.
        const optimista = cambiaEditores || cambiaInvariantes;
        if (conCandado && (optimista ? (await idsEnPapelera())?.has(id) : true)) throw new HttpError(409, ERROR_PAPELERA);
        if (cambiaEditores && cambiaInvariantes) {
          const ahoraFila = await d1.prepare("SELECT editores_docs FROM proyectos_registro WHERE id = ?").bind(id).first();
          throw new HttpError(409, ahoraFila?.editores_docs === editoresLeidos ? ERROR_CAMBIO_EN_PARALELO : ERROR_EDITORES);
        }
        if (cambiaEditores) throw new HttpError(409, ERROR_EDITORES);
        if (cambiaInvariantes) throw new HttpError(409, ERROR_CAMBIO_EN_PARALELO);
      }

      const proyecto = {
        id: datos.id,
        nombre: datos.nombre,
        resumen: datos.resumen,
        repo: datos.repo,
        rama: datos.rama,
        kind: datos.kind,
        tagline: datos.tagline,
        theme: datos.theme,
        disciplinas: datos.disciplinas,
        editores: datos.editores,
        estado: datos.estado,
        creadoPor: actual.creado_por,
        creado: Number(actual.creado),
        actualizado: ahoraMs,
      };
      return respuesta(200, {
        proyecto,
        checklist: checklistProyecto({ id: datos.id, repo: datos.repo, disciplinas: datos.disciplinas }),
      });
    }

    // No queda ningún otro método: METODOS_PROYECTOS ya respondió 405 a lo demás (DELETE incluido).
    throw new HttpError(405, "Método no permitido", { allow: METODOS_PROYECTOS.join(", ") });
  }

  return async function handler(request) {
    try {
      return await atender(request);
    } catch (e) {
      if (e instanceof HttpError) return respuesta(e.status, { error: e.message, ...e.extra }, e.headers);
      return respuesta(503, { error: "Proyectos no disponibles" });
    }
  };
}
