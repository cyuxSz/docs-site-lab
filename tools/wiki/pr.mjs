// Ofrece abrir un PR con la wiki. Sube solo archivos del kit y openwiki/, siempre en una rama nueva.
import { leerDentro } from "../archivos.mjs";
import { join, posix } from "node:path";
import { archivosDelKit } from "../kit-proyecto.mjs";
import { confirmar } from "./consola.mjs";
import { enlacesInternos, lineasSinCodigo } from "./markdown.mjs";
import { archivosDelRepo, destinosDeOrigin, git, intentarGit, listaZ } from "./repo.mjs";

const DEL_KIT = new Set(archivosDelKit({ ros: true }));
const esDeLaWiki = (ruta) => ruta.startsWith("openwiki/") || DEL_KIT.has(ruta);

const preparados = (ctx, raiz) => listaZ(git(ctx, raiz, "diff", "--cached", "--name-only", "--no-renames", "-z"));

// Archivos de la wiki con cambios: los modificados o borrados y los nuevos.
const cambiados = (ctx, raiz) =>
  [
    ...listaZ(git(ctx, raiz, "diff", "HEAD", "--name-only", "--no-renames", "-z")),
    ...listaZ(git(ctx, raiz, "ls-files", "--others", "--exclude-standard", "-z")),
  ].filter(esDeLaWiki);

// Código que la wiki cita y que el PR no llevaría tal como está aquí: archivos nuevos o con cambios sin commit.
function citadosSinCommit(ctx, raiz) {
  const enCommit = new Set(listaZ(git(ctx, raiz, "ls-tree", "-r", "--name-only", "-z", "HEAD")));
  for (const ruta of listaZ(git(ctx, raiz, "diff", "HEAD", "--name-only", "--no-renames", "-z"))) enCommit.delete(ruta);
  // Las páginas que «git add» puede incluir: también las que empiezan por punto, y no las de .gitignore.
  const citados = archivosDelRepo(ctx, raiz)
    .filter((ruta) => ruta.startsWith("openwiki/") && ruta.endsWith(".md"))
    .flatMap((pagina) =>
      enlacesInternos(lineasSinCodigo(leerDentro(raiz, join(raiz, pagina)) ?? ""))
        .filter((e) => /^#L\d/.test(e.ancla))
        .map((e) => {
          try {
            return posix.join(posix.dirname(pagina), decodeURIComponent(e.destino));
          } catch {
            return posix.join(posix.dirname(pagina), e.destino);
          }
        }));
  return [...new Set(citados)].filter((ruta) => !esDeLaWiki(ruta) && !enCommit.has(ruta));
}

// Por qué no se puede abrir un PR limpio desde aquí, o null si se puede.
function impedimento(ctx, raiz, { repo, rama }) {
  if (!repo) return "el remoto origin no es un repositorio de GitHub.";
  // La rama se sube a todas las URL de origin, no solo a la que se le muestra a la persona.
  if (!destinosDeOrigin(ctx, raiz).every((destino) => destino?.toLowerCase() === repo.toLowerCase())) {
    return `el remoto origin también sube a otros destinos además de ${repo}. Míralos con «git remote get-url --push --all origin» y deja solo ese.`;
  }
  if (intentarGit(ctx, raiz, "rev-parse", "--verify", "HEAD") === null) return "el repositorio todavía no tiene ningún commit.";
  const ajenos = preparados(ctx, raiz).filter((ruta) => !esDeLaWiki(ruta));
  if (ajenos.length) {
    return `hay cambios preparados con «git add» que no son de la wiki: ${ajenos.slice(0, 5).join(", ")}${ajenos.length > 5 ? "…" : ""}. Haz commit de ellos o sácalos con «git restore --staged <archivo>».`;
  }
  const pendientes = citadosSinCommit(ctx, raiz);
  if (pendientes.length) {
    return `la wiki cita código que todavía no tiene commit, y el PR saldría con esas citas rotas: ${pendientes.slice(0, 5).join(", ")}${pendientes.length > 5 ? "…" : ""}. Publica antes esos cambios.`;
  }
  const sinPublicar = intentarGit(ctx, raiz, "rev-list", "--count", `refs/remotes/origin/${rama}..HEAD`);
  if (sinPublicar === null) return `no se encontró origin/${rama}. Corre «git fetch origin».`;
  if (sinPublicar !== "0") return `tu rama tiene ${sinPublicar} commit(s) que no están en origin/${rama} y entrarían en el PR. Haz el PR a mano o cámbiate a una rama al día con origin/${rama}.`;
  return null;
}

function hayGh(ctx, raiz) {
  try {
    ctx.ejecutar("gh", ["auth", "status", "--hostname", "github.com"], { cwd: raiz });
    return true;
  } catch {
    ctx.decir("No se abrió el PR: gh no está instalado o no tiene sesión. Instálalo desde https://cli.github.com, corre «gh auth login» y vuelve a intentarlo.");
    return false;
  }
}

function abrirPr(ctx, raiz, { id, repo, rama }) {
  const nueva = `docs/wiki-${id}-${new Date().toISOString().slice(0, 19).replace(/\D/g, "")}`;
  const titulo = `docs: actualizar la wiki de ${id}`;
  git(ctx, raiz, "switch", "-c", nueva);
  ctx.hecho.push(`rama ${nueva} creada (estás en ella)`);
  // openwiki/ se agrega como carpeta para no pasar del largo máximo de un comando en Windows.
  // También lo que ya estaba preparado: el índice puede tener una versión anterior a la que se revisó.
  const rutas = new Set([...cambiados(ctx, raiz), ...preparados(ctx, raiz).filter(esDeLaWiki)].map((ruta) => (ruta.startsWith("openwiki/") ? "openwiki" : ruta)));
  git(ctx, raiz, "add", "-A", "--", ...rutas);
  if (!preparados(ctx, raiz).every(esDeLaWiki)) throw new Error("Aparecieron cambios ajenos a la wiki en el índice. No se hizo commit.");
  git(ctx, raiz, "commit", "-m", titulo);
  ctx.hecho.push("commit de la wiki hecho");
  git(ctx, raiz, "push", "-u", "origin", `refs/heads/${nueva}:refs/heads/${nueva}`);
  ctx.hecho.push("rama subida a GitHub");
  const cuerpo = `Wiki del proyecto \`${id}\`. Incluye solo \`openwiki/\` y archivos del kit de documentación.\n\nAntes de aprobar, confirma las líneas «Idea» y compara cada página con el código.`;
  const url = String(ctx.ejecutar("gh", ["pr", "create", "--repo", repo, "--base", rama, "--head", nueva, "--title", titulo, "--body", cuerpo], { cwd: raiz })).trim();
  ctx.decir(`\nPR abierto: ${url}\nEstás en la rama ${nueva}. Para volver a la anterior: git switch -`);
}

export async function ofrecerPr(ctx, raiz, datos) {
  const motivo = impedimento(ctx, raiz, datos);
  if (motivo) return ctx.decir(`\nNo se ofrece abrir un PR: ${motivo}`);
  const total = cambiados(ctx, raiz).length;
  if (!total) return ctx.decir("\nNo hay cambios de la wiki para un PR.");
  ctx.decir(`\nLa wiki tiene ${total} archivo(s) con cambios.`);
  if (!(await confirmar(ctx, `¿Crear una rama, subirla y abrir un PR hacia ${datos.rama} en ${datos.repo}?`))) {
    return ctx.decir("No se abrió ningún PR. Tus cambios siguen en la carpeta, sin commit.");
  }
  // El índice pudo cambiar mientras se contestaba.
  const nuevoMotivo = impedimento(ctx, raiz, datos);
  if (nuevoMotivo) return ctx.decir(`\nNo se abrió el PR: ${nuevoMotivo}`);
  if (!hayGh(ctx, raiz)) return;
  // Sin rutas, «git add -A --» prepararía todo el repositorio.
  if (!cambiados(ctx, raiz).length) return ctx.decir("\nNo se abrió el PR: ya no hay cambios de la wiki.");
  abrirPr(ctx, raiz, datos);
}
