// Datos del repositorio donde se corre el comando.
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { splitFrontmatter } from "../frontmatter.mjs";
import { inferirIdDeRepo, validarId, validarRepo } from "../kit-proyecto.mjs";

// Salida de git, sin tomar bloqueos opcionales: consultar no debe tocar el índice.
export const git = (ctx, raiz, ...args) => String(ctx.ejecutar("git", ["-C", raiz, "--no-optional-locks", ...args]) ?? "");

export function intentarGit(ctx, raiz, ...args) {
  try {
    return git(ctx, raiz, ...args).trim();
  } catch {
    return null;
  }
}

// Las rutas que git separa con el carácter nulo (-z), sin repetir.
export const listaZ = (salida) => [...new Set(salida.split("\0").filter(Boolean))];

// Carpeta raíz del clon. El kit se copia en la raíz, así que en una subcarpeta se pide cambiar de lugar.
export function raizDelClon(ctx) {
  const raiz = intentarGit(ctx, ctx.cwd, "rev-parse", "--show-toplevel");
  if (!raiz) {
    throw new Error("Esta carpeta no es un clon de git (o git no está instalado). Clona tu proyecto con «git clone», entra en su carpeta y vuelve a correr el comando.");
  }
  if (git(ctx, ctx.cwd, "rev-parse", "--show-prefix").trim()) {
    throw new Error(`Estás en una subcarpeta del repositorio. Corre primero: cd "${raiz}"`);
  }
  return ctx.cwd;
}

// Archivos del repositorio que git ve (con y sin commit); los de .gitignore no cuentan.
export const archivosDelRepo = (ctx, raiz) =>
  listaZ(git(ctx, raiz, "ls-files", "-z", "--cached", "--others", "--exclude-standard")).filter((ruta) => existsSync(join(raiz, ruta)));

// «dueño/nombre» de una URL de GitHub, o null.
function repoDeUrl(url) {
  const m = url.match(/^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/(?:[^/@]+@)?github\.com\/)([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i);
  try {
    return m ? validarRepo(m[1]) : null;
  } catch {
    return null;
  }
}

// Todos los destinos a los que sube el remoto origin (puede tener varias URL): «dueño/nombre», o null si no es de GitHub.
export const destinosDeOrigin = (ctx, raiz) =>
  (intentarGit(ctx, raiz, "remote", "get-url", "--push", "--all", "origin") ?? "").split(/\r?\n/).filter(Boolean).map(repoDeUrl);

// «dueño/nombre» del remoto origin en GitHub, o null.
export const repoDeOrigin = (ctx, raiz) => destinosDeOrigin(ctx, raiz)[0] ?? null;

const leer = (raiz, ruta) => (existsSync(join(raiz, ruta)) ? readFileSync(join(raiz, ruta), "utf8") : "");

// Nombre, id y responsable: los que ya constan en la wiki o, si no hay, los que se deducen del repositorio.
export function datosDelProyecto(raiz, repo) {
  const idDelKit = leer(raiz, "openwiki/INSTRUCTIONS.md").match(/proyecto `([^`]+)` en el portal/)?.[1];
  const portada = splitFrontmatter(leer(raiz, "openwiki/index.md")).fields;
  let id = inferirIdDeRepo(repo ?? `local/${basename(raiz)}`) ?? "proyecto";
  try {
    if (idDelKit) id = validarId(idDelKit);
  } catch {
    // Un id escrito a mano que no es válido: se usa el del repositorio.
  }
  return { id, nombre: portada.title || (repo ? repo.split("/")[1] : basename(raiz)), responsable: portada.owner || "" };
}
