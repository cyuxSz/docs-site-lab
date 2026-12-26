// Sitio de prueba para el recorrido en un navegador real: una wiki inventada, el build completo y el Worker con D1 y R2
// locales en una carpeta temporal. No toca `.wrangler/`, `.dev.vars` ni nada publicado; sí rehace `.content/` y `dist/`.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ROS, ROS_MAIN } from "../tests/navegador/ros-inventado.mjs";
import { COOKIE, sign } from "../lib/sesion.mjs";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const PROYECTO = "uuv";
const PERSONA = "persona-de-prueba";
// El portal limita las escrituras por persona y minuto: cada prueba entra con otra.
export const G = Number(process.env.GRANDE || 0);
const PERSONAS = [PERSONA, "miembro", "editora", "jefa", ...Array.from({ length: 40 }, (_, i) => `persona-${i + 1}`)];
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
  for (let i = 0; i < G; i++) WIKI[`tema-${i}.md`] = `# Tema inventado ${i}\n\nUsa \`/topico_${i}\`. Ver [otro](tema-${(i + 1) % G}.md).\n\n## Detalle\n\n${parrafos(6)}\n`;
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

/** Construye y levanta el sitio. Devuelve { origen, entrar, api, cortar, volver, cerrar }. */
export async function levantar() {
  const tmp = mkdtempSync(join(tmpdir(), "vtdocs-navegador-"));
  const secreto = randomBytes(32).toString("hex");
  const env = { ...process.env, DOCS_LOCAL_REPOS: `${PROYECTO}=${join(tmp, "wiki")}`, CI: "1", WRANGLER_SEND_METRICS: "false" };
  for (const k of ["DOCS_GITHUB_TOKEN", "DOCS_SOLO_PROYECTO", "DOCS_STRICT"]) delete env[k];
  crearWiki(join(tmp, "wiki"));
  correr("npm", ["run", "build"], env);

  // `--env-file` sustituye a `.dev.vars`: nunca se usan las credenciales de quien corre la prueba.
  writeFileSync(join(tmp, "vars"), `SESSION_SECRET=${secreto}\nGITHUB_CLIENT_ID=prueba\nGITHUB_CLIENT_SECRET=prueba\nALLOWED_USERS=${PERSONAS}\nADMIN_USERS=${PERSONA},jefa\n`);
  const estado = join(tmp, "estado");
  correr("npx", ["wrangler", "d1", "migrations", "apply", "docs-site", "--local", "--persist-to", estado], env);
  const puerto = await puertoLibre();
  const origen = `http://localhost:${puerto}`;
  let worker = null;
  let salida = "";
  const vivo = () => worker && worker.exitCode === null && !worker.signalCode;
  const arrancar = async () => {
    if (vivo()) return;
    const w = (worker = spawn(process.execPath, [join(RAIZ, "node_modules", "wrangler", "bin", "wrangler.js"), "dev", "--port", String(puerto), "--persist-to", estado, "--env-file", join(tmp, "vars"), "--show-interactive-dev-session=false"], { cwd: RAIZ, env, stdio: ["ignore", "pipe", "pipe"] }));
    for (const s of [w.stdout, w.stderr]) s.on("data", (d) => (salida = (salida + d).slice(-20000)));
    for (let i = 0; ; i++) {
      if (w.exitCode !== null || i > 240) throw new Error(`wrangler dev no arrancó\n${salida}`);
      const r = await fetch(`${origen}/manifest.webmanifest`).catch(() => null);
      if (r?.ok) return;
      await new Promise((r) => setTimeout(r, 250));
    }
  };
  // Cortar la red es apagar el servidor: también se queda sin él el service worker, que no obedece a la emulación de la página.
  const cortar = async () => {
    if (!vivo()) return;
    const fin = new Promise((r) => worker.once("exit", r));
    worker.kill("SIGTERM");
    if (!(await Promise.race([fin.then(() => true), new Promise((r) => setTimeout(r, 8000))]))) worker.kill("SIGKILL");
  };
  const cerrar = async () => {
    await cortar();
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    await arrancar();
    let entradas = 0;
    const entrar = async (quien) => ({ name: COOKIE, value: await sign({ login: quien ?? PERSONAS[entradas++ % PERSONAS.length], iat: Date.now(), exp: Date.now() + 864e5 }, secreto) });
    const cookieBase = await entrar(PERSONA);
    const api = async (metodo, ruta, cuerpo, tipo = "application/json", cookie = cookieBase) => {
      const r = await fetch(`${origen}${ruta}`, { method: metodo, headers: { cookie: `${cookie.name}=${cookie.value}`, origin: origen, ...(cuerpo !== undefined && { "content-type": tipo }) }, body: cuerpo === undefined ? undefined : tipo === "application/json" ? JSON.stringify(cuerpo) : cuerpo });
      const json = await r.json().catch(() => null);
      if (!r.ok) throw new Error(`${metodo} ${ruta}: ${r.status} ${JSON.stringify(json)}`);
      return json;
    };
    const sql = (texto) => correr("npx", ["wrangler", "d1", "execute", "docs-site", "--local", "--persist-to", estado, "--command", `"${texto}"`.slice(...(process.platform === "win32" ? [0] : [1, -1]))], env);
    await sembrar(api, sql);
    await api("POST", "/api/admin/roles/", { login: "editora", rol: "editor", proyecto: "uuv", disciplina: "electronica" });
    const archivoSql = (f) => correr("npx", ["wrangler", "d1", "execute", "docs-site", "--local", "--persist-to", estado, "--file", f], env);
    return { origen, entrar, api, sql, archivoSql, salida: () => salida, cortar, volver: arrancar, cerrar };
  } catch (e) {
    await cerrar();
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
  sql(`UPDATE hash SET v = json_set(v, '$.fecha', '${hace}') WHERE k = 'hw:arch:${PROYECTO}' AND campo <> '${ARCHIVOS.reciente.id}'`);
}
