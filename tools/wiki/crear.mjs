// «vanttec-wiki crear» y «vanttec-wiki actualizar»: preparan el repositorio, abren la IA, revisan y ofrecen el PR.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { leerDentro } from "../archivos.mjs";
import { splitFrontmatter } from "../frontmatter.mjs";
import { aplicarKitEnDir, archivosDelKit, detectarRamaPrincipal, validarId, validarNombre, validarRepo } from "../kit-proyecto.mjs";
import { pedir } from "./consola.mjs";
import { TAREAS, trabajarConIa } from "./ia.mjs";
import { ofrecerPr } from "./pr.mjs";
import { archivosDelRepo, datosDelProyecto, intentarGit, raizDelClon, repoDeOrigin } from "./repo.mjs";
import { revisarYMostrar } from "./revisar.mjs";
import { detectarTipos } from "./tipos.mjs";

function exigirTerminal(ctx, accion) {
  if (!ctx.interactivo) throw new Error(`«${accion}» hace preguntas: córrelo directamente en una terminal.`);
}

function validarResponsable(texto) {
  const usuario = String(texto ?? "").trim().replace(/^@/, "");
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(usuario)) throw new Error("Escribe un usuario de GitHub, por ejemplo @ana-perez.");
  return `@${usuario}`;
}

// Responsable que ya conste en el repositorio: la portada de la wiki, CODEOWNERS o la configuración de git.
function proponerResponsable(ctx, raiz, dePortada) {
  const codeowners = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"].map((r) => join(raiz, r)).find((r) => existsSync(r));
  const deCodeowners = codeowners && readFileSync(codeowners, "utf8").match(/^[^#\n]*\s@([A-Za-z0-9-]+)(?=\s|$)/m)?.[1];
  try {
    return validarResponsable(dePortada || deCodeowners || intentarGit(ctx, raiz, "config", "github.user"));
  } catch {
    return "";
  }
}

// Solo en una portada recién creada por el kit: las que ya existían no se tocan.
function anotarResponsable(raiz, responsable) {
  const portada = join(raiz, "openwiki", "index.md");
  writeFileSync(portada, readFileSync(portada, "utf8").replace(/^type: index(\r?\n)/m, `type: index$1owner: "${responsable}"$1`));
}

// ¿La portada tiene algo escrito por el equipo? Se compara con la del kit, sin mirar el encabezado ni los datos del proyecto.
function portadaPropia(raiz) {
  const cuerpo = (texto) => splitFrontmatter(texto.replaceAll("\r\n", "\n")).body.trim();
  const actual = cuerpo(leerDentro(raiz, join(raiz, "openwiki", "index.md")) ?? "");
  const delKit = cuerpo(readFileSync(new URL("../../plantillas/kit/openwiki/index.md", import.meta.url), "utf8"));
  const patron = delKit.split(/\{\{\w+\}\}/).map((t) => t.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("[^\\n]*");
  return actual !== "" && !new RegExp(`^${patron}$`).test(actual);
}

async function terminar(ctx, raiz, tarea, datos) {
  if (!(await trabajarConIa(ctx, raiz, tarea))) {
    ctx.decir("\nLa wiki queda pendiente y sin revisar. Cuando esté escrita, corre «vanttec-wiki actualizar»: la revisa y ofrece abrir el PR. Para ver solo el informe, corre «vanttec-wiki revisar».");
    return 0;
  }
  const sinErrores = revisarYMostrar(ctx, raiz);
  if (!sinErrores) {
    ctx.decir("\nCorrige los errores y vuelve a correr «vanttec-wiki revisar».");
    return 1;
  }
  await ofrecerPr(ctx, raiz, datos);
  return 0;
}

export async function crear(ctx) {
  exigirTerminal(ctx, "crear");
  const raiz = raizDelClon(ctx);
  const archivos = archivosDelRepo(ctx, raiz);

  const tipos = detectarTipos(archivos);
  ctx.decir(tipos.length ? "Tipo de proyecto detectado:" : "No se reconoció el tipo de proyecto; se usa el kit general.");
  for (const t of tipos) ctx.decir(`  - ${t.nombre}, porque existe ${t.archivo}`);

  ctx.decir("\nContesta estas preguntas. Enter acepta el valor entre corchetes.");
  const repo = repoDeOrigin(ctx, raiz) ?? (await pedir(ctx, "Repositorio de GitHub (dueño/nombre)", "", validarRepo));
  const propuesta = datosDelProyecto(raiz, repo);
  const nombre = await pedir(ctx, "Nombre del proyecto", propuesta.nombre, validarNombre);
  const id = await pedir(ctx, "Id en el portal (minúsculas, números y guiones)", propuesta.id, validarId);
  const responsable = await pedir(ctx, "Usuario de GitHub responsable", proponerResponsable(ctx, raiz, propuesta.responsable), validarResponsable);
  const rama = await detectarRamaPrincipal(ctx.ejecutar, raiz);
  const ros = tipos.some((t) => t.id === "ros");

  // Si ya había páginas propias, la IA actualiza la wiki en vez de empezarla de cero.
  const delKit = new Set(archivosDelKit({ ros: true }));
  const yaHabiaWiki = archivos.some((ruta) => /^openwiki\/.*\.md$/.test(ruta) && !delKit.has(ruta)) || (archivos.includes("openwiki/index.md") && portadaPropia(raiz));

  const kit = aplicarKitEnDir(raiz, { id, nombre, repo, rama, ros });
  if (kit.creados.includes("openwiki/index.md")) anotarResponsable(raiz, responsable);
  ctx.hecho.push(`kit copiado: ${kit.creados.length} archivo(s) nuevo(s), sin commit`);
  ctx.decir(`\nKit copiado: ${kit.creados.length} archivo(s) nuevo(s). No se hizo ningún commit.`);
  if (kit.omitidos.length) ctx.decir(`Ya existían y no se tocaron: ${kit.omitidos.join(", ")}`);

  return terminar(ctx, raiz, yaHabiaWiki ? "actualizar" : "crear", { id, repo: repoDeOrigin(ctx, raiz), rama });
}

export async function actualizar(ctx) {
  exigirTerminal(ctx, "actualizar");
  const raiz = raizDelClon(ctx);
  if (!existsSync(join(raiz, "openwiki"))) throw new Error("Este repositorio todavía no tiene openwiki/. Corre primero «vanttec-wiki crear».");
  if (!existsSync(join(raiz, TAREAS.actualizar.guia))) {
    throw new Error("Falta la skill actualizar-docs del kit. Corre «vanttec-wiki crear»: copia lo que falta sin tocar lo que ya tienes.");
  }
  const repo = repoDeOrigin(ctx, raiz);
  const rama = await detectarRamaPrincipal(ctx.ejecutar, raiz);
  return terminar(ctx, raiz, "actualizar", { id: datosDelProyecto(raiz, repo).id, repo, rama });
}
