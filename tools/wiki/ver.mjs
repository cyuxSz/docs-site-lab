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

// La configuración del portal, con las cachés dentro de la copia y los diagramas e imágenes aislados como en el sitio
// publicado.
const CONFIGURACION_ASTRO = `import base from "./astro.config.mjs";
import { aislarArchivos } from "./tools/wiki/aislamiento.mjs";
export default {
  ...base,
  cacheDir: "./.cache/astro",
  vite: { cacheDir: "./.cache/vite", plugins: [aislarArchivos()] },
};
`;

// El sitio construido lo sirve Vite, porque «astro preview» no usa los complementos (ahí van las cabeceras).
const CONFIGURACION_VITE = `import astro from "./astro.ver.mjs";
export default { ...astro.vite, appType: "mpa" };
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
  // La CSP autoriza estos dos scripts por su hash, y el navegador lo compara con saltos de línea \n. Un clon del portal en
  // Windows puede traer \r\n.
  for (const nombre of ["tema-inline.js", "tablero-inline.js"]) {
    const script = join(dir, "src", "scripts", nombre);
    writeFileSync(script, readFileSync(script, "utf8").replaceAll("\r\n", "\n"));
  }
  symlinkSync(realpathSync(join(PORTAL, "node_modules")), join(dir, "node_modules"), "junction");
  const proyecto = entradaDelProyecto(ctx, raiz);
  writeFileSync(join(dir, "projects.json"), JSON.stringify([proyecto]));
  writeFileSync(join(dir, "astro.ver.mjs"), CONFIGURACION_ASTRO);
  writeFileSync(join(dir, "vite.ver.mjs"), CONFIGURACION_VITE);

  // fetch.mjs lee la carpeta de trabajo, no el último commit. Sin token no se conecta a GitHub.
  const env = { ...ctx.env, DOCS_LOCAL_REPOS: `${proyecto.id}=.`, DOCS_GITHUB_TOKEN: "", DOCS_SOLO_PROYECTO: "", DOCS_STRICT: "", GIT_OPTIONAL_LOCKS: "0" };
  const r = ctx.correr(process.execPath, [join(dir, "tools", "fetch.mjs")], { cwd: raiz, env });
  const avisos = String(r.stderr || r.error?.message || "").trim();
  if (r.status !== 0) throw new Error(`El portal no pudo leer la wiki: ${avisos}`);
  if (avisos) ctx.decir(avisos);

  // En el sitio publicado los copia postbuild.mjs; aquí llegan al sitio desde public/.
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

// Abre un programa de las dependencias del portal. `cierre` se cumple con su código de salida; `salida()` es lo último
// que escribió.
function abrirDependencia(ctx, dir, programa, args, cancelar) {
  const env = { ...ctx.env, ASTRO_TELEMETRY_DISABLED: "1" };
  const hijo = spawn(process.execPath, [join(dir, "node_modules", programa), ...args], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"], signal: cancelar });
  let salida = "";
  const guardar = (texto) => (salida = (salida + texto).slice(-4000));
  hijo.stdout.on("data", guardar);
  hijo.stderr.on("data", guardar);
  hijo.on("error", (err) => guardar(err.message));
  return { hijo, cierre: new Promise((resolver) => hijo.once("close", resolver)), salida: () => salida.trim() };
}

// Construye el sitio, lo sirve, imprime la dirección y espera a que `cancelar` (Ctrl+C) lo cierre.
// No usa «astro dev»: ahí las páginas salen sin la CSP que impide correr scripts metidos en el Markdown, y el servidor
// entrega como script cualquier archivo de la copia.
async function servirConstruido(ctx, dir, ruta, cancelar) {
  const construccion = abrirDependencia(ctx, dir, "astro/bin/astro.mjs", ["build", "--config", "astro.ver.mjs"], cancelar);
  const codigo = await construccion.cierre;
  if (cancelar.aborted) return;
  if (codigo !== 0) throw new Error(`El portal no pudo construir las páginas:\n${construccion.salida()}`);
  // El índice del buscador, como en el sitio publicado. Sin él la wiki se ve igual.
  const indice = await abrirDependencia(ctx, dir, "pagefind/lib/runner/bin.cjs", ["--site", "dist"], cancelar).cierre;
  if (cancelar.aborted) return;
  if (indice !== 0) ctx.decir("No se pudo preparar el buscador: en esta vista previa no funcionará.");

  const puerto = await puertoLibre();
  const direccion = `http://127.0.0.1:${puerto}${ruta}`;
  // Con el cargador «native», Vite no escribe archivos temporales en node_modules, que es el del portal.
  const args = ["preview", "--config", "vite.ver.mjs", "--configLoader", "native", "--host", "127.0.0.1", "--port", String(puerto), "--strictPort"];
  const { hijo, cierre, salida } = abrirDependencia(ctx, dir, "vite/bin/vite.js", args, cancelar);
  let cerrado = false;
  cierre.then(() => (cerrado = true));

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
    if (!cancelar.aborted) throw new Error(`El portal local ${listo ? "se cerró solo" : "no arrancó"}:\n${salida()}`);
  } finally {
    hijo.kill();
    await cierre;
  }
}

export async function ver(ctx, { portal = PORTAL, servir = servirConstruido } = {}) {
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
