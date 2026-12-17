#!/usr/bin/env node
// CLI R3: instala el kit inicial de documentación (plantillas/kit/) en el repositorio de un proyecto
// mediante gh y git en local, sobre la rama docs/kit-portal y abriendo un PR hacia la rama principal.
// Autónomo dentro de tools/: solo usa stdlib de Node.js y la sesión local autenticada de gh.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RE_RAMA, ramaGitValida } from "./rama-git.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIR_PLANTILLAS_DEFECTO = join(ROOT, "plantillas", "kit");
const RAMA_KIT = "docs/kit-portal";

export const RE_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const RE_ID_PROYECTO = /^[a-z0-9][a-z0-9-]{0,63}$/;
export { RE_RAMA };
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

const SET_RESERVADOS = new Set(IDS_RESERVADOS);
const ARCHIVOS_ROS = new Set([
  "tools/ros_graph.py",
  "tools/ros_graph.config.json",
  ".github/workflows/ros-graph.yml",
]);
const FLAGS_VALOR = new Set(["--id", "--nombre", "--rama", "--dir"]);
const FLAGS_BOOL = new Set(["--ros", "--seco", "--forzar"]);
const FLAGS_TOKEN = new Set(["--token", "--gh-token", "--github-token"]);
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
const CONTROL_O_COMILLA = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}"\\]/u;
const PATRON_TOKEN = /(?:gh[pousr]_|github_pat_|vt[a-z]_)[A-Za-z0-9_-]{6,}/;
const PATRON_TOKEN_GLOBAL = /(?:gh[pousr]_|github_pat_|vt[a-z]_)[A-Za-z0-9_-]{6,}|x-access-token:[^\s@]+/g;

const AYUDA = `kit-proyecto: instala el kit de documentación del portal en un repositorio mediante PR.

Uso:
  node tools/kit-proyecto.mjs <owner/repo> [opciones]

Opciones:
  --id <id>          Identificador del proyecto en el portal (^[a-z0-9][a-z0-9-]{0,63}$).
                     Si se omite, se intenta inferir del nombre del repositorio.
  --nombre <nombre>  Nombre legible del proyecto (por defecto usa --id).
  --rama <rama>      Rama base para el PR y las citas (por defecto la detectada en el clon o main).
  --ros              Incluye tools/ros_graph.py, tools/ros_graph.config.json y .github/workflows/ros-graph.yml.
  --seco             Modo seco: renderiza y muestra archivos y acciones sin ejecutar push ni gh pr create.
  --forzar           Sobrescribe archivos preexistentes no vacíos del kit en el repositorio destino.
  --dir <ruta>       Usa un directorio local existente (clon) en lugar de crear uno temporal.
  -h, --help         Muestra esta ayuda.

Autenticación:
  No recibe ni guarda tokens; utiliza únicamente la sesión local ya autenticada en gh.`;

function redactarSecretos(texto) {
  return String(texto).replace(PATRON_TOKEN_GLOBAL, "[oculto]");
}

function validarRepo(repo) {
  if (typeof repo !== "string" || !RE_REPO.test(repo) || repo.includes("..") || repo.includes("\\")) {
    throw new Error("Repositorio inválido (usa el formato owner/nombre sin '..').");
  }
  const [propietario, nombre] = repo.split("/");
  if (propietario === "." || nombre === "." || propietario.startsWith("-") || nombre.startsWith("-")) {
    throw new Error("Repositorio inválido (usa el formato owner/nombre sin '..').");
  }
  return repo;
}

function inferirIdDeRepo(repo) {
  const [, nombreRepo] = repo.split("/");
  const candidato = nombreRepo
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!RE_ID_PROYECTO.test(candidato) || SET_RESERVADOS.has(candidato)) return null;
  return candidato;
}

function validarId(id) {
  if (typeof id !== "string" || !RE_ID_PROYECTO.test(id)) {
    throw new Error("Identificador de proyecto inválido (usa minúsculas, números y guiones; 1 a 64 caracteres).");
  }
  if (SET_RESERVADOS.has(id)) {
    throw new Error("Ese identificador de proyecto está reservado en el portal.");
  }
  return id;
}

function validarNombre(nombre) {
  if (typeof nombre !== "string") throw new Error("Nombre de proyecto inválido.");
  const limpio = nombre.trim();
  if (limpio.length < 1 || limpio.length > 100 || CONTROL_O_COMILLA.test(limpio)) {
    throw new Error("Nombre de proyecto inválido.");
  }
  return limpio;
}

function validarRama(rama) {
  if (
    !ramaGitValida(rama) ||
    rama.includes("@{") ||
    rama === RAMA_KIT
  ) {
    throw new Error("Nombre de rama inválido.");
  }
  return rama;
}

function validarDir(dir) {
  if (typeof dir !== "string" || !dir.trim() || CONTROL.test(dir)) {
    throw new Error("Ruta de directorio inválida.");
  }
  return dir;
}

/**
 * Parsea y valida los argumentos de línea de comandos del kit de proyecto.
 */
export function parsearArgs(argv = []) {
  if (!Array.isArray(argv)) throw new Error("Argumentos inválidos.");

  for (const arg of argv) {
    if (typeof arg !== "string") throw new Error("Argumento inválido.");
    const clave = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
    if (FLAGS_TOKEN.has(clave) || PATRON_TOKEN.test(arg)) {
      throw new Error("No se aceptan tokens por CLI; usa la sesión local autenticada de gh.");
    }
  }

  if (argv.includes("--help") || argv.includes("-h")) {
    return { ayuda: true };
  }

  const opciones = {};
  const posicionales = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const idxEq = arg.indexOf("=");
      const tieneIgual = idxEq !== -1;
      const flag = tieneIgual ? arg.slice(0, idxEq) : arg;
      const valorInline = tieneIgual ? arg.slice(idxEq + 1) : undefined;

      if (FLAGS_BOOL.has(flag)) {
        if (tieneIgual) throw new Error(`La opción ${flag} no acepta valor.`);
        if (flag in opciones) throw new Error(`La opción ${flag} está repetida.`);
        opciones[flag] = true;
        continue;
      }

      if (FLAGS_VALOR.has(flag)) {
        if (flag in opciones) throw new Error(`La opción ${flag} está repetida.`);
        let valor = valorInline;
        if (!tieneIgual) {
          valor = argv[i + 1];
          if (valor === undefined || valor.startsWith("--")) {
            throw new Error(`La opción ${flag} necesita un valor.`);
          }
          i++;
        } else if (valor === "") {
          throw new Error(`La opción ${flag} necesita un valor.`);
        }
        opciones[flag] = valor;
        continue;
      }

      throw new Error(`Opción desconocida: ${redactarSecretos(flag.slice(0, 32))}.`);
    }

    if (arg.startsWith("-")) {
      throw new Error(`Opción desconocida: ${redactarSecretos(arg.slice(0, 32))}.`);
    }

    posicionales.push(arg);
  }

  if (posicionales.length === 0) {
    throw new Error("Falta el repositorio obligatorio (<owner/nombre>).");
  }
  if (posicionales.length > 1) {
    throw new Error("Argumento inesperado; solo se admite un repositorio (<owner/nombre>).");
  }

  const repo = validarRepo(posicionales[0]);
  const id = "--id" in opciones ? validarId(opciones["--id"]) : inferirIdDeRepo(repo);
  if (!id) {
    throw new Error("No se pudo inferir --id desde el repositorio; indícalo con --id <id>.");
  }

  const nombre = "--nombre" in opciones ? validarNombre(opciones["--nombre"]) : id;
  const rama = "--rama" in opciones ? validarRama(opciones["--rama"]) : null;
  const dir = "--dir" in opciones ? validarDir(opciones["--dir"]) : null;

  return {
    ayuda: false,
    repo,
    id,
    nombre,
    rama,
    ros: Boolean(opciones["--ros"]),
    seco: Boolean(opciones["--seco"]),
    forzar: Boolean(opciones["--forzar"]),
    dir,
  };
}

function recorrerPlantillas(dirActual, base, out) {
  for (const entrada of readdirSync(dirActual)) {
    const ruta = join(dirActual, entrada);
    const lst = lstatSync(ruta);
    if (lst.isSymbolicLink()) {
      throw new Error(`Se detectó un enlace simbólico inseguro en las plantillas: ${entrada}`);
    }
    if (lst.isDirectory()) {
      recorrerPlantillas(ruta, base, out);
    } else if (lst.isFile()) {
      out.push(relative(base, ruta).split(sep).join(posix.sep));
    }
  }
}

/**
 * Devuelve las rutas relativas POSIX de los archivos del kit que aplican según las opciones.
 */
export function archivosDelKit({ ros = false, dirPlantillas = DIR_PLANTILLAS_DEFECTO } = {}) {
  if (!existsSync(dirPlantillas) || !statSync(dirPlantillas).isDirectory()) {
    throw new Error("No se encontró el directorio de plantillas del kit.");
  }
  const todos = [];
  recorrerPlantillas(dirPlantillas, dirPlantillas, todos);
  todos.sort();
  return ros ? todos : todos.filter((rel) => !ARCHIVOS_ROS.has(rel));
}

/**
 * Sustituye los placeholders {{PROYECTO_ID}}, {{PROYECTO_NOMBRE}}, {{REPO}} y {{RAMA}} en una sola pasada.
 */
export function renderizarPlantilla(contenido, vars = {}) {
  if (typeof contenido !== "string") throw new Error("El contenido de la plantilla debe ser texto.");
  const id = vars.PROYECTO_ID ?? vars.id;
  const nombre = vars.PROYECTO_NOMBRE ?? vars.nombre ?? id;
  const repo = vars.REPO ?? vars.repo;
  const rama = vars.RAMA ?? vars.rama ?? "main";

  if (!id || !nombre || !repo || !rama) {
    throw new Error("Faltan variables requeridas para renderizar la plantilla.");
  }

  const mapa = {
    PROYECTO_ID: String(id),
    PROYECTO_NOMBRE: String(nombre),
    REPO: String(repo),
    RAMA: String(rama),
  };

  return contenido.replace(/\{\{(PROYECTO_ID|PROYECTO_NOMBRE|REPO|RAMA)\}\}/g, (_, clave) => mapa[clave]);
}

function esEnlace(ruta) {
  return lstatSync(ruta, { throwIfNoEntry: false })?.isSymbolicLink() === true;
}

/**
 * Indica si la URL de push de origin corresponde a github.com/<owner/repo> (SSH o HTTPS).
 */
export function urlOrigenEsRepo(url, repo) {
  if (typeof url !== "string" || typeof repo !== "string") return false;
  const limpia = url.trim();
  const m =
    limpia.match(/^git@github\.com:([^/\s:]+\/[^/\s:]+?)(?:\.git)?\/?$/i) ??
    limpia.match(/^ssh:\/\/git@github\.com\/([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i) ??
    limpia.match(/^https:\/\/github\.com\/([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i);
  return Boolean(m) && m[1].toLowerCase() === repo.toLowerCase();
}

function verificarDestinoSeguro(raizDestino, rutaRelativa) {
  const raizResuelta = resolve(raizDestino);
  const segmentos = rutaRelativa.split("/");
  let actual = raizDestino;

  if (esEnlace(actual)) {
    throw new Error("Se detectó un enlace simbólico inseguro en la ruta de destino.");
  }

  for (const seg of segmentos) {
    actual = join(actual, seg);
    if (esEnlace(actual)) {
      throw new Error(`Se detectó un enlace simbólico inseguro en el destino: ${rutaRelativa}`);
    }
  }

  const destinoResuelto = resolve(actual);
  if (!destinoResuelto.startsWith(raizResuelta + sep)) {
    throw new Error(`Ruta destino fuera del repositorio: ${rutaRelativa}`);
  }
  return actual;
}

/**
 * Renderiza y aplica (o simula en modo seco) las plantillas del kit dentro de un directorio destino.
 */
export function aplicarKitEnDir(
  dirDestino,
  {
    id,
    nombre,
    repo,
    rama = "main",
    ros = false,
    forzar = false,
    seco = false,
    dirPlantillas = DIR_PLANTILLAS_DEFECTO,
  } = {}
) {
  const idValido = validarId(id);
  const nombreValido = validarNombre(nombre ?? idValido);
  const repoValido = validarRepo(repo);
  const ramaValida = validarRama(rama);

  if (dirDestino !== null && dirDestino !== undefined) {
    const lst = lstatSync(dirDestino, { throwIfNoEntry: false });
    if (lst) {
      if (lst.isSymbolicLink()) {
        throw new Error("Se detectó un enlace simbólico inseguro en la ruta de destino.");
      }
      if (!lst.isDirectory()) {
        throw new Error("La ruta de destino no es un directorio.");
      }
    }
  } else if (!seco) {
    throw new Error("Se requiere un directorio de destino para escribir el kit.");
  }

  const rutas = archivosDelKit({ ros, dirPlantillas });
  const creados = [];
  const sobrescritos = [];
  const omitidos = [];
  const sinCambios = [];
  const acciones = [];

  for (const rel of rutas) {
    const rutaOrigen = join(dirPlantillas, ...rel.split("/"));
    const contenidoCrudo = readFileSync(rutaOrigen, "utf8");
    const renderizado = renderizarPlantilla(contenidoCrudo, {
      id: idValido,
      nombre: nombreValido,
      repo: repoValido,
      rama: ramaValida,
    });

    if (dirDestino === null || dirDestino === undefined) {
      creados.push(rel);
      acciones.push({ ruta: rel, estado: "creado", contenido: renderizado });
      continue;
    }

    const destino = verificarDestinoSeguro(dirDestino, rel);
    let estado = "creado";

    if (existsSync(destino)) {
      const st = lstatSync(destino);
      if (!st.isFile()) {
        throw new Error(`El destino ${rel} existe y no es un archivo regular.`);
      }
      const actual = readFileSync(destino, "utf8");
      if (actual.replace(/\r\n/g, "\n") === renderizado.replace(/\r\n/g, "\n")) {
        estado = "sin-cambios";
      } else if (actual.trim() === "") {
        estado = "creado";
      } else if (forzar) {
        estado = "sobrescrito";
      } else {
        estado = "omitido";
      }
    }

    if (!seco && (estado === "creado" || estado === "sobrescrito")) {
      mkdirSync(dirname(destino), { recursive: true });
      writeFileSync(destino, renderizado, "utf8");
    }

    if (estado === "creado") creados.push(rel);
    else if (estado === "sobrescrito") sobrescritos.push(rel);
    else if (estado === "omitido") omitidos.push(rel);
    else sinCambios.push(rel);

    acciones.push({ ruta: rel, estado, contenido: renderizado });
  }

  return { creados, sobrescritos, omitidos, sinCambios, acciones };
}

function ejecutarComandoPorDefecto(cmd, args, opts = {}) {
  try {
    return execFileSync(cmd, args, {
      cwd: opts.cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  } catch (err) {
    if (err && err.code === "ENOENT") {
      throw new Error(`No se encontró '${cmd}' en el sistema. Instálalo y verifica tu PATH.`);
    }
    const stderr = redactarSecretos(String(err?.stderr || err?.message || "").trim());
    const sub = args[0] ? ` ${args[0]}` : "";
    throw new Error(stderr ? `Falló '${cmd}${sub}': ${stderr}` : `Falló '${cmd}${sub}'.`);
  }
}

async function intentarEjecutar(ejecutar, cmd, args, opts) {
  try {
    return { ok: true, salida: String(await ejecutar(cmd, args, opts) ?? "").trim() };
  } catch {
    return { ok: false, salida: "" };
  }
}

async function detectarRamaPrincipal(ejecutar, repoDir) {
  const originHead = await intentarEjecutar(ejecutar, "git", [
    "-C",
    repoDir,
    "symbolic-ref",
    "--short",
    "refs/remotes/origin/HEAD",
  ]);
  if (originHead.ok && originHead.salida) {
    const candidata = originHead.salida.replace(/^origin\//, "");
    try {
      return validarRama(candidata);
    } catch {}
  }

  const headActual = await intentarEjecutar(ejecutar, "git", ["-C", repoDir, "symbolic-ref", "--short", "HEAD"]);
  if (headActual.ok && headActual.salida && headActual.salida !== RAMA_KIT) {
    try {
      return validarRama(headActual.salida);
    } catch {}
  }

  for (const candidata of ["main", "master"]) {
    const r = await intentarEjecutar(ejecutar, "git", [
      "-C",
      repoDir,
      "show-ref",
      "--verify",
      "--quiet",
      `refs/remotes/origin/${candidata}`,
    ]);
    if (r.ok) return candidata;
  }

  return "main";
}

async function prepararRamaKit(ejecutar, repoDir, ramaBase) {
  const tieneLocal = (await intentarEjecutar(ejecutar, "git", ["-C", repoDir, "show-ref", "--verify", "--quiet", `refs/heads/${RAMA_KIT}`])).ok;
  if (tieneLocal) {
    await ejecutar("git", ["-C", repoDir, "checkout", RAMA_KIT]);
  } else {
    const tieneRemota = (await intentarEjecutar(ejecutar, "git", ["-C", repoDir, "show-ref", "--verify", "--quiet", `refs/remotes/origin/${RAMA_KIT}`])).ok;
    if (tieneRemota) {
      await ejecutar("git", ["-C", repoDir, "checkout", "-b", RAMA_KIT, `origin/${RAMA_KIT}`]);
    } else {
      const baseLocal = (await intentarEjecutar(ejecutar, "git", ["-C", repoDir, "show-ref", "--verify", "--quiet", `refs/heads/${ramaBase}`])).ok;
      const baseRemota = (await intentarEjecutar(ejecutar, "git", ["-C", repoDir, "show-ref", "--verify", "--quiet", `refs/remotes/origin/${ramaBase}`])).ok;
      // La base es siempre la rama publicada: un commit local sin subir no entra en la rama del kit.
      const argsCheckout = baseRemota
        ? ["-C", repoDir, "checkout", "-b", RAMA_KIT, `origin/${ramaBase}`]
        : baseLocal
          ? ["-C", repoDir, "checkout", "-b", RAMA_KIT, ramaBase]
          : ["-C", repoDir, "checkout", "-b", RAMA_KIT];
      await ejecutar("git", argsCheckout);
    }
  }

  const actual = String(await ejecutar("git", ["-C", repoDir, "symbolic-ref", "--short", "HEAD"])).trim();
  if (actual !== RAMA_KIT) {
    throw new Error(`Se esperaba la rama '${RAMA_KIT}', pero el clon quedó en '${actual}'.`);
  }
}

async function contarCommits(ejecutar, repoDir, desde, hasta) {
  const r = await intentarEjecutar(ejecutar, "git", ["-C", repoDir, "rev-list", "--count", `${desde}..${hasta}`]);
  return r.ok ? Number(r.salida) || 0 : 0;
}

async function existeRef(ejecutar, repoDir, ref) {
  return (await intentarEjecutar(ejecutar, "git", ["-C", repoDir, "show-ref", "--verify", "--quiet", ref])).ok;
}

async function refBaseDe(ejecutar, workDir, rama) {
  if (await existeRef(ejecutar, workDir, `refs/remotes/origin/${rama}`)) return `refs/remotes/origin/${rama}`;
  if (await existeRef(ejecutar, workDir, `refs/heads/${rama}`)) return `refs/heads/${rama}`;
  return null;
}

// Aborta si no se resuelve la rama base o si algún commit de docs/kit-portal sobre ella toca rutas que no son del kit.
async function verificarRamaSoloKit(ejecutar, workDir, rama, dirPlantillas) {
  const refBase = await refBaseDe(ejecutar, workDir, rama);
  if (!refBase) {
    throw new Error(
      `No se encontró la referencia de la rama base '${rama}' (ni origin/${rama} ni ${rama}). No se publica nada para no arriesgar cambios ajenos en ${RAMA_KIT}.`
    );
  }
  const refKit = `refs/heads/${RAMA_KIT}`;
  const rutas = (salida) => String(salida).split("\0").filter(Boolean);
  // Se publica el historial además del árbol final. Incluye también cambios
  // introducidos únicamente al construir una fusión, incluso si se revierte después.
  const rango = `${refBase}..${refKit}`;
  const historial = new Set(rutas(await ejecutar("git", [
    "-C", workDir, "log", "--no-merges", "--name-only", "--format=",
    "--no-renames", "--ignore-submodules=none", "-z", rango, "--",
  ])));
  // Los commits de frontera (-sha) son los padres directos fuera de este
  // rango: ya están en el historial de la base. En una fusión con la base,
  // una ruta idéntica a la de un padre de frontera no nace en el kit.
  const grafo = String(await ejecutar("git", [
    "-C", workDir, "rev-list", "--no-abbrev-commit", "--parents", "--boundary", rango, "--",
  ])).trim().split(/\r?\n/).filter(Boolean).map((linea) => linea.split(" "));
  const base = new Set(grafo.filter(([sha]) => sha.startsWith("-")).map(([sha]) => sha.slice(1)));
  for (const [sha, ...padres] of grafo) {
    if (sha.startsWith("-") || padres.length < 2) continue;
    const padresBase = padres.filter((p) => base.has(p));
    if (padresBase.length === 0) {
      // Sin padre de la base mantenemos la revisión contra todos los padres.
      for (const ruta of rutas(await ejecutar("git", [
        "-C", workDir, "diff-tree", "-m", "-r", "--no-commit-id", "--name-only",
        "--no-renames", "--ignore-submodules=none", "-z", sha, "--",
      ]))) historial.add(ruta);
      continue;
    }
    let propias;
    for (const padre of padresBase) {
      const cambios = new Set(rutas(await ejecutar("git", [
        "-C", workDir, "diff-tree", "-r", "--no-commit-id", "--name-only",
        "--no-renames", "--ignore-submodules=none", "-z", padre, sha, "--",
      ])));
      propias = propias ? [...propias].filter((ruta) => cambios.has(ruta)) : cambios;
    }
    // Si difiere de todos los padres de la base, la ruta no es heredada.
    for (const ruta of propias) historial.add(ruta);
  }

  const diferencia = rutas(await ejecutar("git", [
    "-C", workDir, "diff", "--name-only", "--no-renames", "--ignore-submodules=none", "-z", `${refBase}...${refKit}`, "--",
  ]));
  const cambiadas = [...historial, ...diferencia];
  const permitidas = new Set(archivosDelKit({ ros: true, dirPlantillas }));
  const ajenas = [...new Set(cambiadas.filter((r) => !permitidas.has(r)))];
  if (ajenas.length === 0) return;
  const lista = ajenas.slice(0, 5).join(", ");
  const resto = ajenas.length > 5 ? ` y ${ajenas.length - 5} más` : "";
  throw new Error(
    `La rama ${RAMA_KIT} lleva cambios que no son del kit: ${lista}${resto}. No se publica nada. Mueve esos commits a otra rama o quítalos de ${RAMA_KIT} y vuelve a intentarlo.`
  );
}

// Reanuda push y PR pendientes de un intento anterior. Devuelve null si el kit no lleva commits sobre la base.
async function resolverPublicacionPendiente(ejecutar, workDir, repo, rama, id, dirPlantillas) {
  const refBase = await refBaseDe(ejecutar, workDir, rama);
  if (!refBase) return null;
  if ((await contarCommits(ejecutar, workDir, refBase, `refs/heads/${RAMA_KIT}`)) === 0) return null;
  await verificarRamaSoloKit(ejecutar, workDir, rama, dirPlantillas);

  const refRemota = `refs/remotes/origin/${RAMA_KIT}`;
  const hayRemota = await existeRef(ejecutar, workDir, refRemota);
  const sinSubir = !hayRemota || (await contarCommits(ejecutar, workDir, refRemota, `refs/heads/${RAMA_KIT}`)) > 0;
  if (sinSubir) {
    await ejecutar("git", ["-C", workDir, "push", "-u", "origin", RAMA_KIT]);
  }

  const listado = String(
    await ejecutar(
      "gh",
      ["pr", "list", "--repo", repo, "--head", RAMA_KIT, "--state", "open", "--json", "url"],
      { cwd: workDir }
    )
  ).trim();
  let abierto = null;
  try {
    const datos = JSON.parse(listado || "[]");
    if (Array.isArray(datos) && typeof datos[0]?.url === "string") abierto = datos[0].url;
  } catch {}

  if (abierto) {
    return { prUrl: abierto, prExistente: true, reanudado: sinSubir, sinCambiosRepo: !sinSubir };
  }

  const tituloPr = `docs: instalar kit de documentación del portal (${id})`;
  const cuerpo = `Este PR instala el kit inicial del portal para \`${id}\` desde \`${repo}\` apuntando a la rama base \`${rama}\`.`;
  const salida = String(
    await ejecutar(
      "gh",
      ["pr", "create", "--repo", repo, "--base", rama, "--head", RAMA_KIT, "--title", tituloPr, "--body", cuerpo],
      { cwd: workDir }
    )
  ).trim();
  return { prUrl: salida || null, prExistente: false, reanudado: true, sinCambiosRepo: false };
}

function construirCuerpoPr({ id, nombre, repo, rama, ros, resultadoKit }) {
  const instalados = [...resultadoKit.creados, ...resultadoKit.sobrescritos];
  const lineasArchivos = instalados.map((r) => `- \`${r}\``).join("\n");
  const bloqueOmitidos =
    resultadoKit.omitidos.length > 0
      ? `\n### Archivos existentes respetados (sin \`--forzar\`)\n${resultadoKit.omitidos.map((r) => `- \`${r}\``).join("\n")}\n`
      : "";
  const notaRos = ros
    ? "\nSe incluyeron los archivos opcionales de grafo ROS (`tools/ros_graph.py`, `tools/ros_graph.config.json` y `.github/workflows/ros-graph.yml`).\n"
    : "";

  return [
    `## Kit de documentación del portal (${nombre})`,
    "",
    `Este PR instala el kit inicial del portal para el proyecto **${nombre}** (\`${id}\`) desde \`${repo}\` apuntando a la rama base \`${rama}\`.`,
    "",
    "### Archivos instalados o actualizados",
    lineasArchivos,
    bloqueOmitidos,
    notaRos,
    "### Pasos manuales pendientes",
    `1. **Configurar el secret \`DOCS_SITE_DISPATCH_TOKEN\`**: crea un fine-grained personal access token con acceso únicamente al repositorio del portal (\`cyuxSz/docs-site-lab\` por defecto) y permiso **Actions: Read and write**, y guárdalo en \`${repo}\` en **Settings > Secrets and variables > Actions** con el nombre \`DOCS_SITE_DISPATCH_TOKEN\` (el propietario del token debe ser editor autorizado del proyecto en el portal).`,
    "2. **Generar la wiki inicial en local**: tras revisar o hacer merge de este PR, abre el clon local y ejecuta `/generar-wiki` en Claude Code (o copia el contenido de `PROMPT-WIKI.md` en tu agente local) para poblar `openwiki/` con citas verificables por `python3 tools/wiki_claims.py check`.",
    `3. **Revisar y auditar páginas**: todas las páginas generadas inician con \`estado: sin-auditar\` y pueden revisarse en \`/${id}/auditoria/\` dentro del portal.`,
    ...(ros
      ? [
          "4. **Generar el grafo ROS**: ajusta `tools/ros_graph.config.json`, ejecuta `python3 tools/ros_graph.py` y sube `openwiki/.graph/ros.json`. Hasta entonces `ros_graph.py --check` pasa y avisa de que el archivo todavía no existe.",
        ]
      : []),
  ]
    .filter((linea, idx, arr) => !(linea === "" && arr[idx - 1] === ""))
    .join("\n");
}

/**
 * Ejecuta el flujo completo (o en modo seco) para instalar el kit del portal en el repositorio destino.
 */
export async function instalarKitProyecto(opcionesCrudas, deps = {}) {
  if (!opcionesCrudas || typeof opcionesCrudas !== "object") {
    throw new Error("Se requieren las opciones del proyecto.");
  }

  const repo = validarRepo(opcionesCrudas.repo);
  const id =
    opcionesCrudas.id !== undefined && opcionesCrudas.id !== null && opcionesCrudas.id !== ""
      ? validarId(opcionesCrudas.id)
      : inferirIdDeRepo(repo);
  if (!id) {
    throw new Error("No se pudo inferir --id desde el repositorio; indícalo con --id <id>.");
  }

  const nombre =
    opcionesCrudas.nombre !== undefined && opcionesCrudas.nombre !== null && opcionesCrudas.nombre !== ""
      ? validarNombre(opcionesCrudas.nombre)
      : id;
  const ramaSolicitada = opcionesCrudas.rama ? validarRama(opcionesCrudas.rama) : null;
  const ros = Boolean(opcionesCrudas.ros);
  const seco = Boolean(opcionesCrudas.seco);
  const forzar = Boolean(opcionesCrudas.forzar);
  const dir = opcionesCrudas.dir ? validarDir(opcionesCrudas.dir) : null;
  const dirPlantillas = deps.dirPlantillas ?? DIR_PLANTILLAS_DEFECTO;
  const ejecutar = deps.ejecutar ?? ejecutarComandoPorDefecto;

  if (seco) {
    let rama = ramaSolicitada ?? "main";
    let destinoSeco = null;
    const lstSeco = dir ? lstatSync(dir, { throwIfNoEntry: false }) : undefined;
    if (dir && lstSeco) {
      if (lstSeco.isSymbolicLink() || !lstSeco.isDirectory()) {
        throw new Error("La ruta indicada en --dir no es un directorio válido.");
      }
      if (!ramaSolicitada && existsSync(join(dir, ".git"))) {
        rama = await detectarRamaPrincipal(ejecutar, dir);
      }
      destinoSeco = dir;
    }

    const resultadoKit = aplicarKitEnDir(destinoSeco, {
      id,
      nombre,
      repo,
      rama,
      ros,
      forzar,
      seco: true,
      dirPlantillas,
    });

    return {
      seco: true,
      repo,
      id,
      nombre,
      rama,
      ramaKit: RAMA_KIT,
      ros,
      forzar,
      prUrl: null,
      sinCambiosRepo: false,
      ...resultadoKit,
      comandosPlaneados: [
        dir ? `usar clon local en ${dir}` : `gh repo clone ${repo} <tmpDir>`,
        `git checkout -b ${RAMA_KIT}`,
        `git commit -m "docs: instalar kit de documentación del portal (${id})"`,
        `git push -u origin ${RAMA_KIT}`,
        `gh pr create --repo ${repo} --base ${rama} --head ${RAMA_KIT}`,
      ],
    };
  }

  let tmpDir = null;
  let workDir = dir;
  let necesitaClone = false;

  if (dir) {
    const lst = lstatSync(dir, { throwIfNoEntry: false });
    if (lst) {
      if (lst.isSymbolicLink() || !lst.isDirectory()) {
        throw new Error("La ruta indicada en --dir no es un directorio válido.");
      }
      if (!existsSync(join(dir, ".git"))) {
        if (readdirSync(dir).length > 0) {
          throw new Error("El directorio indicado en --dir existe, no está vacío y no es un repositorio git.");
        }
        necesitaClone = true;
      }
    } else {
      necesitaClone = true;
    }
  } else {
    tmpDir = mkdtempSync(join(tmpdir(), "kit-proyecto-"));
    workDir = join(tmpDir, "repo");
    necesitaClone = true;
  }

  try {
    if (necesitaClone) {
      await ejecutar("gh", ["repo", "clone", repo, workDir]);
    }

    if (dir && !necesitaClone) {
      const origen = await intentarEjecutar(ejecutar, "git", ["-C", workDir, "remote", "get-url", "--push", "--all", "origin"]);
      if (!origen.ok || !origen.salida) {
        throw new Error(
          `El clon indicado en --dir no tiene remoto origin. Usa un clon de ${repo} o quita --dir para que la herramienta lo clone en un directorio temporal.`
        );
      }
      const urlsOrigen = String(origen.salida)
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (urlsOrigen.length === 0 || !urlsOrigen.every((url) => urlOrigenEsRepo(url, repo))) {
        throw new Error(
          `El clon indicado en --dir no es de ${repo}: su remoto origin apunta a otro repositorio. Usa un clon de ${repo} o quita --dir para que la herramienta lo clone en un directorio temporal.`
        );
      }
      const preparados = String(await ejecutar("git", ["-C", workDir, "diff", "--cached", "--name-only"]))
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (preparados.length > 0) {
        const lista = preparados.slice(0, 5).join(", ");
        const resto = preparados.length > 5 ? ` y ${preparados.length - 5} más` : "";
        throw new Error(
          `El clon indicado en --dir tiene cambios preparados (git add) que no son del kit: ${lista}${resto}. Haz commit de ellos o sácalos del índice con 'git restore --staged <ruta>' y vuelve a intentarlo.`
        );
      }
    }

    const rama = ramaSolicitada ?? (await detectarRamaPrincipal(ejecutar, workDir));
    if (dir && !necesitaClone) {
      const traida = await intentarEjecutar(ejecutar, "git", ["-C", workDir, "fetch", "origin", "--", `+refs/heads/${rama}:refs/remotes/origin/${rama}`]);
      if (!traida.ok) {
        throw new Error(
          redactarSecretos(
            `No se pudo traer origin/${rama} en el clon de --dir. Comprueba la conexión y que la rama exista en GitHub, o quita --dir para clonar de nuevo.`
          )
        );
      }
    }
    if (dir && !necesitaClone && !(await existeRef(ejecutar, workDir, `refs/remotes/origin/${rama}`))) {
      throw new Error(
        `Tras traerla, el clon de --dir no tiene origin/${rama} (refs/remotes/origin/${rama}). Sin ella el kit saldría de una rama local con commits sin subir. Revisa el remoto origin y la rama en --dir, o quita --dir para clonar de nuevo.`
      );
    }
    await prepararRamaKit(ejecutar, workDir, rama);
    await verificarRamaSoloKit(ejecutar, workDir, rama, dirPlantillas);

    const resultadoKit = aplicarKitEnDir(workDir, {
      id,
      nombre,
      repo,
      rama,
      ros,
      forzar,
      seco: false,
      dirPlantillas,
    });

    const rutasTocadas = [...resultadoKit.creados, ...resultadoKit.sobrescritos];
    if (rutasTocadas.length === 0) {
      const pendiente = await resolverPublicacionPendiente(ejecutar, workDir, repo, rama, id, dirPlantillas);
      if (pendiente) {
        return {
          seco: false,
          repo,
          id,
          nombre,
          rama,
          ramaKit: RAMA_KIT,
          ros,
          forzar,
          ...pendiente,
          ...resultadoKit,
        };
      }
      return {
        seco: false,
        repo,
        id,
        nombre,
        rama,
        ramaKit: RAMA_KIT,
        ros,
        forzar,
        prUrl: null,
        sinCambiosRepo: true,
        ...resultadoKit,
      };
    }

    await ejecutar("git", ["-C", workDir, "add", "--", ...rutasTocadas]);
    const staged = String(await ejecutar("git", ["-C", workDir, "diff", "--cached", "--name-only"])).trim();
    if (!staged) {
      return {
        seco: false,
        repo,
        id,
        nombre,
        rama,
        ramaKit: RAMA_KIT,
        ros,
        forzar,
        prUrl: null,
        sinCambiosRepo: true,
        ...resultadoKit,
      };
    }

    const ramaActual = String(await ejecutar("git", ["-C", workDir, "symbolic-ref", "--short", "HEAD"])).trim();
    if (ramaActual !== RAMA_KIT) {
      throw new Error(`Operación abortada: la rama activa debe ser '${RAMA_KIT}'.`);
    }

    const tituloPr = `docs: instalar kit de documentación del portal (${id})`;
    await ejecutar("git", ["-C", workDir, "commit", "-m", tituloPr]);
    await ejecutar("git", ["-C", workDir, "push", "-u", "origin", RAMA_KIT]);

    const cuerpoPr = construirCuerpoPr({ id, nombre, repo, rama, ros, resultadoKit });
    const salidaPr = String(
      await ejecutar(
        "gh",
        [
          "pr",
          "create",
          "--repo",
          repo,
          "--base",
          rama,
          "--head",
          RAMA_KIT,
          "--title",
          tituloPr,
          "--body",
          cuerpoPr,
        ],
        { cwd: workDir }
      )
    ).trim();

    return {
      seco: false,
      repo,
      id,
      nombre,
      rama,
      ramaKit: RAMA_KIT,
      ros,
      forzar,
      prUrl: salidaPr || null,
      sinCambiosRepo: false,
      ...resultadoKit,
    };
  } finally {
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}

function formatearResumen(res) {
  const lineas = [];
  if (res.seco) {
    lineas.push(`Modo seco (--seco): no se ejecutó push ni gh pr create.`);
    lineas.push(`Proyecto: ${res.nombre} (${res.id}) · Repo: ${res.repo} · Rama base: ${res.rama} · Rama PR: ${res.ramaKit}`);
  } else if (res.sinCambiosRepo) {
    lineas.push(`Sin cambios por publicar para ${res.nombre} (${res.id}) en ${res.ramaKit}.`);
    if (res.prUrl) lineas.push(`PR ya abierto: ${res.prUrl}`);
  } else {
    if (res.reanudado) lineas.push(`Se reanudó la publicación pendiente en ${res.ramaKit}.`);
    else lineas.push(`Kit aplicado en ${res.repo} (rama ${res.ramaKit} -> ${res.rama}).`);
    if (res.prUrl) lineas.push(`${res.prExistente ? "PR ya abierto" : "PR creado"}: ${res.prUrl}`);
  }
  if (res.creados.length > 0) lineas.push(`Creados (${res.creados.length}): ${res.creados.join(", ")}`);
  if (res.sobrescritos.length > 0) lineas.push(`Sobrescritos (${res.sobrescritos.length}): ${res.sobrescritos.join(", ")}`);
  if (res.omitidos.length > 0) lineas.push(`Omitidos por existir (${res.omitidos.length}): ${res.omitidos.join(", ")}`);
  if (res.sinCambios.length > 0) lineas.push(`Sin cambios (${res.sinCambios.length}): ${res.sinCambios.join(", ")}`);
  if (res.seco && res.comandosPlaneados?.length > 0) {
    lineas.push(`Acciones planificadas:\n  - ${res.comandosPlaneados.join("\n  - ")}`);
  }
  return lineas.join("\n");
}

/**
 * Punto de entrada CLI del instalador del kit de proyecto.
 */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  try {
    const opciones = parsearArgs(argv);
    if (opciones.ayuda) {
      stdout.write(`${AYUDA}\n`);
      return 0;
    }
    const resultado = await instalarKitProyecto(opciones, deps);
    stdout.write(`${formatearResumen(resultado)}\n`);
    return 0;
  } catch (err) {
    const msg = redactarSecretos(err instanceof Error ? err.message : String(err));
    stderr.write(`Error: ${msg}\n`);
    return 1;
  }
}

if (process.argv[1]) {
  let rutaCli = resolve(process.argv[1]);
  try {
    rutaCli = realpathSync(rutaCli);
  } catch {}
  if (import.meta.url === pathToFileURL(rutaCli).href) {
    main().then((codigo) => {
      process.exitCode = codigo;
    });
  }
}
