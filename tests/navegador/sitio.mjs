// Sitio de prueba para el recorrido en un navegador real: una wiki inventada, el build completo y el Worker con D1 y R2
// locales en una carpeta temporal. No toca `.wrangler/`, `.dev.vars` ni nada publicado; sí rehace `.content/` y `dist/`.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ROS, ROS_MAIN } from "./ros-inventado.mjs";
import { COOKIE, sign } from "../../lib/sesion.mjs";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PROYECTO = "uuv";
const PERSONA = "persona-de-prueba";
const LECTORA = "lectora-de-prueba";
const EDITORA = "editora-de-prueba";
const WRANGLER = join(RAIZ, "node_modules", "wrangler", "bin", "wrangler.js");
// El portal limita las escrituras por persona y minuto: cada prueba entra con otra, y lo que se prepara por la API se
// reparte entre las últimas.
const PERSONAS = [PERSONA, ...Array.from({ length: 80 }, (_, i) => `persona-${i + 1}`)];
const DE_API = 20;
// Archivos subidos: uno por cada caso que distingue «Archivos sin usar».
export const ARCHIVOS = {
  pagina: { id: "11111111-1111-4111-8111-111111111111", nombre: "foto-placa.png" },
  software: { id: "22222222-2222-4222-8222-222222222222", nombre: "manual-de-software.pdf" },
  libre: { id: "33333333-3333-4333-8333-333333333333", nombre: "nadie-lo-usa.pdf" },
  historial: { id: "44444444-4444-4444-8444-444444444444", nombre: "solo-en-una-version-vieja.pdf" },
  reciente: { id: "55555555-5555-4555-8555-555555555555", nombre: "recien-subido.pdf" },
};
const enlaceArchivo = (a) => `/api/archivos/?proyecto=${PROYECTO}&id=${a.id}`;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

const RELLENO = "Texto inventado para que la página sea más alta que la pantalla. ".repeat(4);
const parrafos = (n) => Array.from({ length: n }, () => RELLENO).join("\n\n");

const WIKI = {
  ".graph/ros.json": JSON.stringify(ROS),
  ".graph/ros-main.json": JSON.stringify(ROS_MAIN),
  "index.md": "# Vehículo inventado\n\nPortada de una wiki de prueba.\n\n- [Control](control.md)\n- [Visión](vision.md)\n",
  "control.md": `# Control inventado

El nodo \`uuv_control\` lee \`/pose\` y publica \`/forces\`. La señal llega por la [placa](/uuv/electronica/?p=placa#s-conexiones).

El [manual](${enlaceArchivo(ARCHIVOS.software)}) está subido al portal.

## Ganancias

${parrafos(3)}

| Parámetro | Valor | Unidad | De dónde sale | Quién lo midió |
|---|---|---|---|---|
| \`ganancia_proporcional_de_profundidad\` | 12.5 | N/m | Prueba inventada en la alberca | Nadie |

## Código

\`\`\`python
def publicar_fuerzas(self, fuerza_vertical, fuerza_lateral, fuerza_longitudinal, momento_de_guinada): return self.pub.publish(1)
\`\`\`

${parrafos(3)}
`,
  "vision.md": `# Visión inventada\n\nUsa \`/camera/right\`. Vuelve a [Control](control.md#ganancias).\n\n${parrafos(4)}\n`,
};

const PAGINAS = {
  electronica: {
    placa: {
      titulo: "Placa de potencia",
      md: `La placa reparte la batería. Lleva \`STM32F4\`.

## Alimentación

![Foto de la placa](${enlaceArchivo(ARCHIVOS.pagina)})

${parrafos(5)}

## Conexiones

| Señal | Tópico | Registro | Conector | Calibre | Notas |
|---|---|---|---|---|---|
| Posición | \`/pose\` | \`0x1F\` | J4 | 22 AWG | Señal inventada para la prueba |

${parrafos(5)}

## Materiales

\`\`\`bom
referencia,descripcion,cantidad,costo_unitario
U1,Sensor INA219 de corriente,1,5
\`\`\`
`,
    },
    red: { titulo: "Prueba sin red", md: "Texto de partida.\n" },
    cableado: { titulo: "Cableado", md: `Sale de la [placa](/uuv/electronica/?p=placa).\n\n## Arneses\n\n${parrafos(4)}\n` },
  },
  mecanica: {
    montaje: { titulo: "Montaje del casco", md: `El soporte \`SKF-6204\` sujeta la [placa](/uuv/electronica/?p=placa).\n\n## Tornillos\n\n${parrafos(4)}\n\n## Piezas\n\n\`\`\`bom\nreferencia,descripcion,cantidad,costo_unitario\nR1,Rodamiento SKF6204 inventado,2,3\n\`\`\`\n` },
  },
};

function crearWiki(carpeta) {
  for (const [ruta, texto] of Object.entries(WIKI)) {
    mkdirSync(dirname(join(carpeta, "openwiki", ruta)), { recursive: true });
    writeFileSync(join(carpeta, "openwiki", ruta), texto);
  }
  const git = (...a) => execFileSync("git", ["-C", carpeta, "-c", "user.name=Prueba", "-c", "user.email=prueba@example.com", "-c", "commit.gpgsign=false", ...a], { stdio: "pipe" });
  git("init", "--quiet", "-b", "main");
  git("add", "-A");
  git("commit", "--quiet", "-m", "inicio");
}

function correr(orden, args, env) {
  const r = spawnSync(orden, args, { cwd: RAIZ, env, encoding: "utf8", shell: process.platform === "win32", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${orden} ${args.join(" ")} terminó con ${r.status}\n${r.stdout}\n${r.stderr}`);
}

const puertoLibre = () =>
  new Promise((ok, mal) => {
    const s = createServer().once("error", mal).listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

// Wrangler lanza workerd. En Windows kill() puede dejar descendientes vivos.
function terminarArbol(hijo) {
  if (!hijo.pid || hijo.exitCode !== null || hijo.signalCode) return;
  try {
    if (process.platform === "win32") {
      execFileSync("taskkill.exe", ["/PID", String(hijo.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } else {
      process.kill(-hijo.pid, "SIGKILL");
    }
  } catch (e) {
    // Puede haber terminado antes de que Node reciba el evento de salida.
    if (e.code !== "ESRCH" && hijo.kill("SIGKILL")) console.warn("No se pudo confirmar el cierre de todos los procesos.");
  }
}

async function ejecutar(args, cwd, env, signal) {
  signal.throwIfAborted();
  const hijo = spawn(process.execPath, args, { cwd, env, detached: true, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let salida = "";
  for (const s of [hijo.stdout, hijo.stderr]) s.on("data", (d) => (salida = (salida + d).slice(-4000)));
  const parar = () => terminarArbol(hijo);
  signal.addEventListener("abort", parar, { once: true });
  try {
    const codigo = await new Promise((ok, mal) => hijo.once("error", mal).once("close", ok));
    signal.throwIfAborted();
    if (codigo !== 0) throw new Error(salida.trim() || `El proceso terminó con código ${codigo}`);
  } finally {
    signal.removeEventListener("abort", parar);
  }
}

export function npmLocal(args, signal, env = process.env) {
  return ejecutar([process.env.npm_execpath, ...args], RAIZ, env, signal);
}

/** Construye y levanta el sitio. Devuelve { origen, entrar, api, cortar, volver, cerrar }. */
export async function levantar({ manual = false, signal = new AbortController().signal, avisar = () => {} } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), "vtdocs-navegador-"));
  const borrar = () => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  try {
    return await prepararSitio(tmp, borrar, manual, signal, avisar);
  } catch (e) {
    borrar();
    throw e;
  }
}

async function prepararSitio(tmp, borrar, manual, signal, avisar) {
  const secreto = randomBytes(32).toString("hex");
  const env = { ...process.env, DOCS_LOCAL_REPOS: `${PROYECTO}=${join(tmp, "wiki")}`, CI: "1", WRANGLER_SEND_METRICS: "false" };
  for (const k of ["DOCS_GITHUB_TOKEN", "DOCS_SOLO_PROYECTO", "DOCS_STRICT"]) delete env[k];
  signal.throwIfAborted();
  avisar("Preparo la wiki inventada y construyo el portal.");
  crearWiki(join(tmp, "wiki"));
  if (manual) await npmLocal(["run", "build"], signal, env);
  else correr("npm", ["run", "build"], env);

  // `--env-file` sustituye a `.dev.vars`: nunca se usan las credenciales de quien corre la prueba.
  const permitidas = manual ? [...PERSONAS, LECTORA, EDITORA] : PERSONAS;
  writeFileSync(join(tmp, "vars"), `SESSION_SECRET=${secreto}\nGITHUB_CLIENT_ID=prueba\nGITHUB_CLIENT_SECRET=prueba\nALLOWED_USERS=${permitidas}\nADMIN_USERS=${PERSONAS}\n`);
  const estado = join(tmp, "estado");
  const d1 = (...args) => manual ? ejecutar([WRANGLER, "d1", ...args], RAIZ, env, signal) : correr("npx", ["wrangler", "d1", ...args], env);
  avisar("Creo la base de datos local.");
  await d1("migrations", "apply", "docs-site", "--local", "--persist-to", estado);
  const puerto = await puertoLibre();
  const origen = `http://localhost:${puerto}`;
  let worker = null;
  let salida = "";
  const vivo = () => worker && worker.exitCode === null && !worker.signalCode;
  const arrancar = async () => {
    if (vivo()) return;
    signal.throwIfAborted();
    avisar("Inicio el portal en localhost.");
    const w = (worker = spawn(process.execPath, [WRANGLER, "dev", "--port", String(puerto), "--persist-to", estado, "--env-file", join(tmp, "vars"), "--show-interactive-dev-session=false"], { cwd: RAIZ, detached: manual, windowsHide: manual, env, stdio: ["ignore", "pipe", "pipe"] }));
    let error;
    w.once("error", (e) => { error = e; });
    for (const s of [w.stdout, w.stderr]) s.on("data", (d) => (salida = (salida + d).slice(-20000)));
    for (let i = 0; ; i++) {
      signal.throwIfAborted();
      if (error) throw error;
      if (!vivo() || i > 240) throw new Error(`wrangler dev no arrancó\n${salida}`);
      const r = await fetch(`${origen}/manifest.webmanifest`, { signal }).catch(() => null);
      if (r?.ok) return;
      await new Promise((r) => setTimeout(r, 250));
    }
  };
  // Cortar la red es apagar el servidor: también se queda sin él el service worker, que no obedece a la emulación de la página.
  const cortar = async () => {
    if (!vivo()) return;
    const fin = new Promise((r) => worker.once("exit", r));
    if (manual) {
      terminarArbol(worker);
      return fin;
    }
    worker.kill("SIGTERM");
    if (!(await Promise.race([fin.then(() => true), new Promise((r) => setTimeout(r, 8000))]))) worker.kill("SIGKILL");
  };
  const cerrar = () => cortar().finally(borrar);
  try {
    await arrancar();
    let entradas = 0;
    const sesion = async (login) => ({ name: COOKIE, value: await sign({ login, iat: Date.now(), exp: Date.now() + 864e5 }, secreto) });
    const entrar = (lectura = false) => sesion(manual && lectura ? LECTORA : PERSONAS[entradas++ % (PERSONAS.length - DE_API)]);
    let llamadas = 0;
    const api = async (metodo, ruta, cuerpo, tipo = "application/json") => {
      const cookie = await sesion(manual ? PERSONA : PERSONAS.at(-1 - (llamadas++ % DE_API)));
      const r = await fetch(`${origen}${ruta}`, { signal, method: metodo, headers: { cookie: `${cookie.name}=${cookie.value}`, origin: origen, ...(cuerpo !== undefined && { "content-type": tipo }) }, body: cuerpo === undefined ? undefined : tipo === "application/json" ? JSON.stringify(cuerpo) : cuerpo });
      const json = await r.json().catch(() => null);
      if (!r.ok) throw new Error(`${metodo} ${ruta}: ${r.status} ${JSON.stringify(json)}`);
      return json;
    };
    const sql = (texto) => d1("execute", "docs-site", "--local", "--persist-to", estado, "--command", !manual && process.platform === "win32" ? `"${texto}"` : texto);
    avisar("Cargo páginas, archivos y permisos de prueba.");
    await sembrar(api, sql);
    if (manual) await sql(`INSERT INTO roles (login, rol, proyecto, disciplina, otorgado_por, creado) VALUES ('${EDITORA}', 'editor', '${PROYECTO}', 'electronica', '${PERSONA}', ${Date.now()})`);
    return { origen, entrar, api, cortar, volver: arrancar, cerrar };
  } catch (e) {
    await cortar();
    throw e;
  }
}

async function sembrar(api, sql) {
  for (const [disciplina, paginas] of Object.entries(PAGINAS)) {
    for (const [pagina, { titulo, md }] of Object.entries(paginas)) {
      const base = { proyecto: PROYECTO, disciplina, pagina };
      const { pagina: creada } = await api("POST", "/api/hardware/", { ...base, accion: "crear", titulo });
      let version = creada.version;
      // El archivo «historial» solo queda en una versión anterior.
      if (pagina === "cableado") version = (await api("PUT", "/api/hardware/", { ...base, titulo, version, md: `[plano](${enlaceArchivo(ARCHIVOS.historial)})\n` })).pagina.version;
      await api("PUT", "/api/hardware/", { ...base, titulo, version, md });
    }
  }
  for (const a of Object.values(ARCHIVOS)) {
    const q = new URLSearchParams({ proyecto: PROYECTO, disciplina: "electronica", id: a.id, nombre: a.nombre });
    await api("POST", `/api/archivos/?${q}`, a.nombre.endsWith(".png") ? PNG : PDF, "application/octet-stream");
  }
  // Un archivo de menos de siete días nunca sale como «sin usar»: todos menos «reciente» pasan a ser de hace un mes.
  const hace = new Date(Date.now() - 30 * 864e5).toISOString();
  await sql(`UPDATE hash SET v = json_set(v, '$.fecha', '${hace}') WHERE k = 'hw:arch:${PROYECTO}' AND campo <> '${ARCHIVOS.reciente.id}'`);
}
