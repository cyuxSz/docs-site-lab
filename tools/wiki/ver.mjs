// «vanttec-wiki ver»: muestra el repositorio actual, con sus cambios sin commit, en una copia temporal del portal.
// Trabajar en una copia evita tocar projects.json, .content/ y las cachés del portal.
import { spawn } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { quitarEntrada } from "../cache-contenido.mjs";
import { datosDelProyecto, intentarGit, raizDelClon, repoDeOrigin } from "./repo.mjs";

const PORTAL = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const COPIAR = ["src", "lib", "tools", "worker", "public", "plantillas", "astro.config.mjs", "access.config.js", "package.json", "tsconfig.json"];
const ESPERA_MAXIMA = 90_000;

// La configuración del portal, con las cachés dentro de la copia, permiso para leer las dependencias reales y los
// diagramas e imágenes aislados como en el sitio publicado.
const configuracion = (dependencias) => `import base from "./astro.config.mjs";
import { aislarArchivos } from "./tools/wiki/aislamiento.mjs";
export default {
  ...base,
  cacheDir: "./.cache/astro",
  vite: {
    cacheDir: "./.cache/vite",
    plugins: [aislarArchivos()],
    server: { fs: { allow: [".", ${JSON.stringify(dependencias)}] } },
  },
};
`;

// El proyecto tal como está en projects.json o, si no está, uno mínimo con los datos del repositorio.
function entradaDelProyecto(ctx, raiz) {
  const repo = repoDeOrigin(ctx, raiz);
  const registrados = JSON.parse(readFileSync(join(PORTAL, "projects.json"), "utf8"));
  const registrado = repo && registrados.find((p) => p.repo?.toLowerCase() === repo.toLowerCase());
  if (registrado) return registrado;
  const { id, nombre } = datosDelProyecto(raiz, repo);
  return { id, name: nombre, summary: "Vista previa local.", repo: repo ?? `local/${id}`, branch: "main", kind: "generico" };
}

// Llena la copia `dir` del portal con el proyecto de `raiz`. Devuelve la entrada del proyecto.
export function prepararPortal(ctx, raiz, dir) {
  for (const nombre of COPIAR) cpSync(join(PORTAL, nombre), join(dir, nombre), { recursive: true });
  const dependencias = realpathSync(join(PORTAL, "node_modules"));
  symlinkSync(dependencias, join(dir, "node_modules"), "junction");
  const proyecto = entradaDelProyecto(ctx, raiz);
  writeFileSync(join(dir, "projects.json"), JSON.stringify([proyecto]));
  writeFileSync(join(dir, "astro.ver.mjs"), configuracion(dependencias));

  // fetch.mjs lee la carpeta de trabajo, no el último commit. Sin token no se conecta a GitHub.
  const env = { ...ctx.env, DOCS_LOCAL_REPOS: `${proyecto.id}=.`, DOCS_GITHUB_TOKEN: "", DOCS_SOLO_PROYECTO: "", DOCS_STRICT: "", GIT_OPTIONAL_LOCKS: "0" };
  const r = ctx.correr(process.execPath, [join(dir, "tools", "fetch.mjs")], { cwd: raiz, env });
  const avisos = String(r.stderr || r.error?.message || "").trim();
  if (r.status !== 0) throw new Error(`El portal no pudo leer la wiki: ${avisos}`);
  if (avisos) ctx.decir(avisos);

  // En el sitio publicado los copia postbuild.mjs; el servidor local los toma de public/.
  for (const tipo of ["arch", "img"]) {
    const origen = join(dir, ".content", tipo, proyecto.id);
    if (existsSync(origen)) cpSync(origen, join(dir, "public", proyecto.id, tipo), { recursive: true });
  }
  return proyecto;
}

// Primero el enlace a node_modules, para que borrar la copia nunca alcance las dependencias del portal.
export function limpiarPortal(dir) {
  quitarEntrada(join(dir, "node_modules"), { lstatSync, rmSync, unlinkSync, rmdirSync });
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

const puertoLibre = () =>
  new Promise((resolver, rechazar) => {
    const servidor = createServer().once("error", rechazar);
    servidor.listen(0, "127.0.0.1", () => {
      const { port } = servidor.address();
      servidor.close(() => resolver(port));
    });
  });

const responde = (direccion) => fetch(direccion).then((r) => r.ok, () => false);

// Arranca el portal, imprime la dirección y espera a que `cancelar` (Ctrl+C) lo cierre.
async function servirConAstro(ctx, dir, ruta, cancelar) {
  const puerto = await puertoLibre();
  const direccion = `http://127.0.0.1:${puerto}${ruta}`;
  const astro = join(dir, "node_modules", "astro", "bin", "astro.mjs");
  const args = [astro, "dev", "--root", dir, "--config", "astro.ver.mjs", "--host", "127.0.0.1", "--port", String(puerto), "--ignore-lock"];
  const env = { ...ctx.env, ASTRO_TELEMETRY_DISABLED: "1" };
  const hijo = spawn(process.execPath, args, { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"], signal: cancelar });

  let salida = "";
  const guardar = (texto) => (salida = (salida + texto).slice(-4000));
  hijo.stdout.on("data", guardar);
  hijo.stderr.on("data", guardar);
  hijo.on("error", (err) => guardar(err.message));
  let cerrado = false;
  const cierre = new Promise((resolver) => hijo.once("close", () => resolver((cerrado = true))));

  try {
    const limite = Date.now() + ESPERA_MAXIMA;
    let listo = false;
    while (!listo && !cerrado && Date.now() < limite) {
      await esperar(300);
      listo = await responde(direccion);
    }
    if (listo) {
      ctx.decir(`\nTu wiki está en: ${direccion}`);
      ctx.decir("Si cambias algo, cierra y vuelve a correr «vanttec-wiki ver». Ctrl+C para cerrar.");
      await cierre;
    }
    if (!cancelar.aborted) throw new Error(`El portal local ${listo ? "se cerró solo" : "no arrancó"}:\n${salida.trim()}`);
  } finally {
    hijo.kill();
    await cierre;
  }
}

export async function ver(ctx, { portal = PORTAL, servir = servirConAstro } = {}) {
  const raiz = raizDelClon(ctx);
  if (!existsSync(join(raiz, "openwiki")) && !existsSync(join(raiz, "docs", "arch"))) {
    throw new Error("No hay openwiki/ ni docs/arch/ para mostrar. Corre «vanttec-wiki crear».");
  }
  if (intentarGit(ctx, raiz, "rev-parse", "--verify", "HEAD") === null) {
    throw new Error("El repositorio todavía no tiene ningún commit. Haz el primero y vuelve a intentarlo.");
  }
  if (!existsSync(join(portal, "node_modules", "astro", "package.json"))) {
    throw new Error(`Faltan las dependencias del portal. Instálalas una vez y vuelve a intentarlo:\n  cd "${portal}"\n  npm ci`);
  }
  ctx.decir("Preparando la vista previa…");
  const cancelar = new AbortController();
  ctx.alCancelar = () => cancelar.abort();
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "vanttec-wiki-")));
  try {
    const { id } = prepararPortal(ctx, raiz, dir);
    await servir(ctx, dir, `/${id}/software/`, cancelar.signal);
  } finally {
    limpiarPortal(dir);
    ctx.alCancelar = null;
  }
  ctx.decir("\nVista previa cerrada. La copia temporal se borró y tu repositorio no cambió.");
  return 0;
}
