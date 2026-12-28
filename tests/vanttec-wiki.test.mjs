// Comando vanttec-wiki (tools/wiki/): repos temporales y programas simulados. Sin red y sin abrir ninguna IA real.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cabecerasDeVistaPrevia } from "../tools/wiki/aislamiento.mjs";
import { main } from "../tools/wiki/cli.mjs";
import { Cancelado } from "../tools/wiki/consola.mjs";
import { crearContexto } from "../tools/wiki/contexto.mjs";
import { buscarEnPath, comandoPara } from "../tools/wiki/programas.mjs";
import { enlacesInternos, lineasSinCodigo } from "../tools/wiki/markdown.mjs";
import { revisarEnlaces, revisarFrontmatter, revisarIdeas } from "../tools/wiki/paginas.mjs";
import { splitFrontmatter, valorEntreComillas } from "../tools/frontmatter.mjs";
import { validarWiki } from "../tools/validar-wiki.mjs";
import { destinosDeOrigin } from "../tools/wiki/repo.mjs";
import { ofrecerPr } from "../tools/wiki/pr.mjs";
import { analizar } from "../tools/wiki/revisar.mjs";
import { detectarTipos } from "../tools/wiki/tipos.mjs";
import { ver } from "../tools/wiki/ver.mjs";

const hayPython = ["python3", "python"].some((bin) => spawnSync(bin, ["-c", "import sys; sys.exit(sys.version_info < (3, 9))"]).status === 0);
const PORTAL = fileURLToPath(new URL("../", import.meta.url));
const REPO = "vanttec/demo";
const URL_PR = "https://github.com/vanttec/demo/pull/7";
const temporales = [];
after(() => temporales.forEach((dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 5 })));

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function carpeta() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "vw-prueba-")));
  temporales.push(dir);
  return dir;
}

function escribir(dir, archivos) {
  for (const [ruta, texto] of Object.entries(archivos)) {
    mkdirSync(dirname(join(dir, ruta)), { recursive: true });
    writeFileSync(join(dir, ruta), texto);
  }
}

// Clon con un commit publicado en un remoto local.
function clon(archivos = { "src/main.py": "uno\ndos\ntres\n" }) {
  const base = carpeta();
  const remoto = join(base, "remoto.git");
  const dir = join(base, "demo");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remoto]);
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
  for (const [clave, valor] of [["user.name", "Prueba"], ["user.email", "prueba@vanttec.local"], ["core.autocrlf", "false"]]) git(dir, "config", clave, valor);
  escribir(dir, archivos);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "inicial");
  git(dir, "remote", "add", "origin", remoto);
  git(dir, "push", "-q", "-u", "origin", "main");
  return { dir, remoto };
}

// Contexto con git real, y con la persona, gh y la IA simuladas. `respuestas` se consumen en orden; "" es Enter.
// `urls` son las URL a las que sube origin.
function contexto(dir, { respuestas = [], programas = {}, urls = [`https://github.com/${REPO}.git`], ...cambios } = {}) {
  const textos = [];
  const registro = { preguntas: [], gh: [], git: [], abiertos: [] };
  const ctx = crearContexto({
    cwd: dir,
    interactivo: true,
    decir: (t = "") => textos.push(t),
    preguntar: async (pregunta) => {
      registro.preguntas.push(pregunta);
      assert.ok(respuestas.length, `pregunta inesperada: ${pregunta}`);
      const respuesta = respuestas.shift();
      if (respuesta instanceof Error) throw respuesta;
      return respuesta;
    },
    ejecutar: (cmd, args, opciones = {}) => {
      registro[cmd].push(args);
      if (cmd === "gh") return args[1] === "create" ? `${URL_PR}\n` : "";
      if (args.includes("get-url")) return `${urls.join("\n")}\n`;
      return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opciones });
    },
    buscar: (nombre) => programas[nombre] ?? null,
    correr: () => assert.fail("no se esperaba correr nada"),
    abrir: async (ruta, args, opciones) => {
      registro.abiertos.push({ ruta, args, ...opciones });
      return 0;
    },
    ...cambios,
  });
  return { ctx, registro, salida: () => textos.join("\n") };
}

// Python simulado: contesta la versión y, al revisar, la salida dada.
const pythonSimulado = (stdout = "Todas las afirmaciones siguen respaldadas por el código.\n", status = 0, stderr = "") => ({
  programas: { python: "/bin/python" },
  correr: (_ruta, args) => (args[0] === "--version" ? { status: 0, stdout: "Python 3.12.0\n", stderr: "" } : { status, stdout, stderr }),
});

// El cuerpo empieza en la línea 9 del archivo.
const pagina = (cuerpo, frontmatter = 'title: "P"\ntype: page\ndescription: "d"\nestado: sin-auditar') => `---\n${frontmatter}\n---\n# P\n\n${cuerpo}\n`;
const SCRIPT = readFileSync(join(PORTAL, "plantillas/kit/tools/wiki_claims.py"), "utf8");
const DATOS = ["", "", "ana-perez"]; // nombre, id y responsable
const ESCRITA = "s"; // sin IA: «¿Ya está escrita la wiki?»
const estadoDe = (dir) => ({ estado: git(dir, "--no-optional-locks", "status", "--porcelain", "-uall"), indice: readFileSync(join(dir, ".git/index")), rama: git(dir, "branch", "-a") });

// ---------- Menú y ayuda ----------

test("sin terminal: sin argumentos muestra la ayuda y sale con código distinto de 0; --ayuda sale con 0", () => {
  const correr = (...args) => spawnSync(process.execPath, [join(PORTAL, "tools/vanttec-wiki.mjs"), ...args], { encoding: "utf8", cwd: tmpdir() });
  const sin = correr();
  assert.notEqual(sin.status, 0);
  for (const accion of ["crear", "actualizar", "revisar", "ver"]) assert.match(sin.stdout, new RegExp(`vanttec-wiki ${accion}`));
  assert.equal(correr("--ayuda").status, 0);
  assert.notEqual(correr("borrar").status, 0);
});

test("package.json publica el comando vanttec-wiki", () => {
  const { bin } = JSON.parse(readFileSync(join(PORTAL, "package.json"), "utf8"));
  assert.ok(existsSync(join(PORTAL, bin["vanttec-wiki"])));
});

test("en terminal, sin argumentos: el menú ofrece las cuatro acciones y corre la elegida", async () => {
  const { dir } = clon({ "openwiki/p.md": pagina("hola") });
  const { ctx, salida } = contexto(dir, { respuestas: ["9", "3"] });
  assert.equal(await main([], ctx), 0);
  for (const opcion of ["1. Crear", "2. Actualizar", "3. Revisar", "4. Ver"]) assert.ok(salida().includes(opcion));
  assert.match(salida(), /número del 1 al 4/, "una opción que no existe se vuelve a preguntar");
  assert.match(salida(), /Revisión de la wiki/);
});

// ---------- Detección ----------

test("detecta cada tipo, varios a la vez, y dice con qué archivo", () => {
  const ids = (...archivos) => detectarTipos(archivos).map((t) => t.id);
  assert.deepEqual(ids("src/nav/package.xml"), ["ros"]);
  assert.deepEqual(ids("platformio.ini"), ["firmware"]);
  assert.deepEqual(ids("web/package.json"), ["web"]);
  assert.deepEqual(ids("pcb/esc.kicad_pro"), ["electronica"]);
  assert.deepEqual(ids("cad/Casco.SLDPRT"), ["mecanica"]);
  assert.deepEqual(ids("README.md", "docs/index.html", "lib.3dshapes/usb.step"), []);
  assert.deepEqual(detectarTipos(["a/package.xml", "fw/m.ino"]).map((t) => t.archivo), ["a/package.xml", "fw/m.ino"]);
});

// ---------- crear ----------

test("crear: fuera de un clon, en una subcarpeta o sin terminal explica qué hacer y no escribe nada", async () => {
  const suelta = carpeta();
  const a = contexto(suelta);
  assert.equal(await main(["crear"], a.ctx), 1);
  assert.match(a.salida(), /no es un clon de git/);
  assert.deepEqual(readdirSync(suelta), []);

  const { dir } = clon();
  const b = contexto(join(dir, "src"));
  assert.equal(await main(["crear"], b.ctx), 1);
  assert.match(b.salida(), /subcarpeta/);

  const c = contexto(dir, { interactivo: false });
  assert.equal(await main(["crear"], c.ctx), 1);
  assert.equal(git(dir, "status", "--porcelain"), "");
});

test("crear: copia el kit con la parte ROS, sin sobrescribir ni hacer commit; sin IA dice qué hacer", async () => {
  const { dir } = clon({ "src/nav/package.xml": "<package/>", "PROMPT-WIKI.md": "mío\n", "openwiki/index.md": pagina("Portada propia") });
  const antes = git(dir, "rev-parse", "HEAD");
  const { ctx, registro, salida } = contexto(dir, { respuestas: ["Mi robot", "ID malo", "mi-robot", "@ana-perez", ""] });
  assert.equal(await main(["crear"], ctx), 0);
  assert.match(salida(), /ROS, porque existe src\/nav\/package\.xml/);
  assert.equal(readFileSync(join(dir, "PROMPT-WIKI.md"), "utf8"), "mío\n");
  assert.equal(readFileSync(join(dir, "openwiki/index.md"), "utf8"), pagina("Portada propia"));
  assert.match(salida(), /no se tocaron: PROMPT-WIKI\.md, openwiki\/index\.md/);
  assert.ok(existsSync(join(dir, "tools/ros_graph.py")));
  assert.match(readFileSync(join(dir, "openwiki/INSTRUCTIONS.md"), "utf8"), /Mi robot[\s\S]*`mi-robot`/);
  assert.equal(git(dir, "rev-parse", "HEAD"), antes);
  assert.equal(git(dir, "diff", "--cached", "--name-only"), "");
  assert.ok(salida().includes(join(dir, ".claude/skills/actualizar-docs/SKILL.md")), "la portada ya tiene contenido: se actualiza");
  assert.deepEqual(registro.abiertos, []);
});

test("crear: un kit recién copiado pasa la revisión sin errores ni avisos, y lleva el responsable", async () => {
  const { dir } = clon();
  const { ctx } = contexto(dir, { respuestas: [...DATOS, ""] });
  assert.equal(await main(["crear"], ctx), 0);
  assert.match(readFileSync(join(dir, "openwiki/index.md"), "utf8"), /^owner: "@ana-perez"\r?$/m);
  assert.ok(!existsSync(join(dir, "tools/ros_graph.py")), "sin ROS no copia su parte");
  const informe = analizar(contexto(dir, pythonSimulado()).ctx, dir);
  assert.deepEqual([...informe.errores, ...informe.avisos], []);
});

// ---------- IA ----------

test("IA: se elige entre las instaladas, se abre en el repo solo con la instrucción fija y después se revisa", async () => {
  const { dir } = clon();
  const programas = { claude: "/bin/claude", codex: "/bin/codex" };
  const { ctx, registro, salida } = contexto(dir, { respuestas: ["Nombre & calc", "demo", "ana", "2", ""], programas });
  assert.equal(await main(["crear"], ctx), 0);
  assert.equal(registro.abiertos.length, 1);
  const [{ ruta, args, cwd }] = registro.abiertos;
  assert.equal(ruta, "/bin/codex");
  assert.equal(cwd, dir);
  assert.equal(args.length, 1, "sin opciones: ni permisos ni sandbox");
  assert.match(args[0], /^Genera la wiki.*PROMPT-WIKI\.md/);
  assert.doesNotMatch(args[0], /--|calc/);
  for (const opcion of ["1. Claude Code", "2. Codex", "3. Ninguna"]) assert.ok(salida().includes(opcion));
  assert.ok(salida().indexOf("Se abre Codex") < salida().indexOf("Revisión de la wiki"));
});

test("IA: «Ninguna» no abre nada, y mientras la wiki no esté escrita no la revisa ni ofrece el PR", async () => {
  const { dir } = clon();
  const programas = { claude: "/bin/claude" };
  const pendiente = contexto(dir, { respuestas: [...DATOS, "2", ""], programas });
  assert.equal(await main(["crear"], pendiente.ctx), 0);
  assert.deepEqual(pendiente.registro.abiertos, []);
  assert.match(pendiente.registro.preguntas.at(-1), /Ya está escrita.*\[s\/N\]/);
  assert.match(pendiente.salida(), /pendiente y sin revisar[\s\S]*vanttec-wiki actualizar/);
  assert.doesNotMatch(pendiente.salida(), /Revisión de la wiki/);

  const escrita = contexto(dir, { respuestas: ["2", ESCRITA, ""], programas });
  assert.equal(await main(["actualizar"], escrita.ctx), 0);
  assert.match(escrita.salida(), /Revisión de la wiki/);
  assert.match(escrita.registro.preguntas.at(-1), /PR.*\[s\/N\]/);
});

test("crear con páginas propias y actualizar usan la skill actualizar-docs; actualizar exige openwiki/", async () => {
  const programas = { claude: "/bin/claude" };
  const vacio = contexto(clon().dir, { programas });
  assert.equal(await main(["actualizar"], vacio.ctx), 1);
  assert.match(vacio.salida(), /vanttec-wiki crear/);

  const { dir } = clon({ "openwiki/propia.md": pagina("hola") });
  const a = contexto(dir, { respuestas: [...DATOS, "1", ""], programas });
  assert.equal(await main(["crear"], a.ctx), 0);
  const b = contexto(dir, { respuestas: ["1", ""], programas });
  assert.equal(await main(["actualizar"], b.ctx), 0);
  for (const { registro } of [a, b]) assert.match(registro.abiertos[0].args[0], /actualizar-docs\/SKILL\.md/);
});

test("crear: una portada escrita por el equipo se actualiza; la del kit, sin tocar, se genera", async () => {
  const programas = { claude: "/bin/claude" };
  const { dir } = clon();
  assert.equal(await main(["crear"], contexto(dir, { respuestas: [...DATOS, ""] }).ctx), 0);
  git(dir, "add", "-A");
  const delKit = contexto(dir, { respuestas: [...DATOS, "1", ""], programas });
  assert.equal(await main(["crear"], delKit.ctx), 0);
  assert.match(delKit.registro.abiertos[0].args[0], /PROMPT-WIKI\.md/);
  const propia = contexto(clon({ "openwiki/index.md": pagina("Portada propia") }).dir, { respuestas: [...DATOS, "1", ""], programas });
  assert.equal(await main(["crear"], propia.ctx), 0);
  assert.match(propia.registro.abiertos[0].args[0], /actualizar-docs\/SKILL\.md/);
});

test("si la IA termina con error, crear sale con 1, lo dice y no ofrece el PR", async () => {
  const { ctx, registro, salida } = contexto(clon().dir, { respuestas: [...DATOS, "1"], programas: { claude: "/bin/claude" }, abrir: async () => 1 });
  assert.equal(await main(["crear"], ctx), 1);
  assert.match(salida(), /con un error \(código 1\)[\s\S]*vanttec-wiki actualizar/);
  assert.ok(!registro.preguntas.some((p) => p.includes("PR")));
});

// ---------- Programas y Windows ----------

test("PATH de Windows: prefiere .exe, acepta .cmd y se salta las carpetas relativas", () => {
  const con = (...rutas) => ({ env: { Path: ".;C:\\npm;C:\\bin" }, plataforma: "win32", existe: (r) => rutas.includes(r) });
  assert.equal(buscarEnPath("claude", con("C:\\npm\\claude.cmd", "C:\\bin\\claude.exe")), "C:\\npm\\claude.cmd");
  assert.equal(buscarEnPath("claude", con("C:\\npm\\claude.cmd", "C:\\npm\\claude.exe")), "C:\\npm\\claude.exe");
  assert.equal(buscarEnPath("claude", con("claude.cmd", ".\\claude.cmd", "C:\\npm\\claude")), null);
});

test("Windows: un .cmd va por cmd.exe con todo entre comillas y rechaza lo que no se puede citar; un .exe va directo", () => {
  const win = { env: { SystemRoot: "C:\\Windows" }, plataforma: "win32" };
  const c = comandoPara("C:\\Mis cosas\\claude.cmd", ["hola & calc | x"], win);
  assert.equal(c.archivo, "C:\\Windows\\System32\\cmd.exe");
  assert.equal(c.args.at(-1), '""C:\\Mis cosas\\claude.cmd" "hola & calc | x""');
  assert.equal(c.opciones.windowsVerbatimArguments, true);
  for (const malo of ['a" & calc', "%PATH%", "a\nb", "fin\\"]) assert.throws(() => comandoPara("C:\\claude.cmd", [malo], win), /segura/);
  assert.deepEqual(comandoPara("C:\\codex.exe", ['a" & b'], win), { archivo: "C:\\codex.exe", args: ['a" & b'], opciones: {} });
});

test("Windows de verdad: un .cmd como los de npm recibe el argumento intacto y no ejecuta nada más", { skip: process.platform !== "win32" }, () => {
  const dir = join(carpeta(), "con espacio & y");
  escribir(dir, { "eco.mjs": "console.log(JSON.stringify(process.argv.slice(2)));", "ia.cmd": `@echo off\r\n"${process.execPath}" "%~dp0eco.mjs" %*\r\n` });
  const texto = "Genera la wiki & echo INYECTADO > x.txt | más ^ (cosas) !PATH!";
  const r = crearContexto().correr(join(dir, "ia.cmd"), [texto], { cwd: dir });
  assert.deepEqual(JSON.parse(r.stdout), [texto]);
  assert.ok(!existsSync(join(dir, "x.txt")));
});

test("git y gh se abren por su ruta completa: si no están en el PATH no se busca en otro lado", () => {
  const ctx = crearContexto({ env: { PATH: "." } });
  for (const programa of ["git", "gh"]) assert.throws(() => ctx.ejecutar(programa, ["--version"]), new RegExp(`No se encontró '${programa}'`));
});

test("Windows de verdad: un git.exe dentro del repositorio no se ejecuta, ni desde aquí ni desde lo que se abre", { skip: process.platform !== "win32" }, () => {
  const dir = carpeta();
  copyFileSync(join(process.env.SystemRoot, "System32", "whoami.exe"), join(dir, "git.exe"));
  const variable = "NoDefaultCurrentDirectoryInExePath";
  const antes = process.env[variable];
  delete process.env[variable];
  try {
    const ctx = crearContexto();
    assert.match(ctx.ejecutar("git", ["--version"], { cwd: dir }), /^git version/);
    const hijo = 'process.stdout.write(require("child_process").execFileSync("git", ["--version"], { encoding: "utf8" }))';
    assert.match(ctx.correr(process.execPath, ["-e", hijo], { cwd: dir }).stdout, /^git version/);
  } finally {
    if (antes !== undefined) process.env[variable] = antes;
  }
});

// ---------- revisar ----------

function revisarPagina(texto, opciones = pythonSimulado(), extra = {}) {
  const { dir } = clon({ "openwiki/p.md": texto, "tools/wiki_claims.py": SCRIPT, "src/main.py": "uno\n", ...extra });
  return { dir, ...analizar(contexto(dir, opciones).ctx, dir) };
}

test("revisar: una página correcta no da errores ni avisos, y los ejemplos en código no cuentan", () => {
  const cuerpo = "## Uno\n> **Idea:** una frase\n\n[otra](sub/) y [código](../src/main.py) y [web](https://x.com)\n\n```md\n## Ejemplo\n[no](no.md)\n```\n\n`[no](no.md)`";
  const { errores, avisos, citasComprobadas } = revisarPagina(pagina(cuerpo), pythonSimulado(), { "openwiki/sub/index.md": pagina("hola") });
  assert.deepEqual([...errores, ...avisos], []);
  assert.equal(citasComprobadas, true);
});

test("revisar: frontmatter ausente, incompleto o inválido es error con su línea", () => {
  assert.match(revisarPagina("# Sin nada\n").errores[0].que, /Falta el frontmatter/);
  const { errores } = revisarPagina(pagina("x", "title: P\ntype: page\ndescription: uno: dos\nowner: @ana\nesto no\nestado: aprobada"));
  assert.deepEqual(errores.map((e) => e.linea), [4, 5, 6, 7]);
  assert.match(revisarPagina(pagina("x", "title: P\ntype: page\nestado: sin-auditar")).errores[0].que, /«description»/);
  const resto = "type: page\ndescription: d\nestado: sin-auditar";
  for (const [titulo, linea] of [["title: [sin cerrar", 2], ["title: {sin: cerrar", 2], ["title: # pendiente", 2], ["title: P\ntitle: Q", 3], ['title: "Motor" extra', 2], ["title: 'a' b", 2], ['title: "a\\q"', 2], ["title:   # nada", 2], ["title: *x", 2], ["title: [a, b]", 2], ["title: |\n  P", 2], ["title: P\n  sigue", 3], ["title: P\ntags: [a] b", 3], ["title: P\nrol: x: y", 3], ['title: "a\\T"', 2], ['title: "\\U0041"', 2], ["title: P\ntags: [a,,b]", 3], ["title: P\ntags: [a: b]", 3], ["title: P\ntags:\n  - [a, b", 4], ["title: P\ntags:\n  - a\n    - b", 5], ["title: P\ntags:\n  - \"a", 4], ["title: P\ntags:\n  suelto", 4]]) {
    const caso = revisarPagina(pagina("x", `${titulo}\n${resto}`));
    assert.ok(caso.errores.some((e) => e.linea === linea && e.hacer), titulo);
  }
  for (const titulo of ['"[P] # 1"', '"a \\"b\\" c"', "'d''e' # nota", "C# y a#b", "P\ntags:\n  - a\n  - b", "P\ntags: [a, b] # nota", "P\ntags: []", "P\ntags: [a, b,]", "P\ntags:\n- a\n- \"b: c\"", '"\\t\\N\\u00e1\\U0001F431"', "P\n# comentario\nfecha: 2026-12-21 10:30"]) assert.deepEqual(revisarPagina(pagina("x", `title: ${titulo}\n${resto}`)).errores, [], titulo);
});

test("revisar: enlaces rotos con archivo y línea, también por mayúsculas, carpeta sin índice, salida del repo e imagen", () => {
  const cuerpo = "[a](nada.md)\n[b](P.md)\n[c](vacia/)\n[d](../../fuera.md)\n![e](foto.png)\n[ref]: nada.md";
  const { errores } = revisarPagina(pagina(cuerpo), pythonSimulado(), { "openwiki/vacia/x.txt": "x" });
  assert.deepEqual(errores.map((e) => e.linea), [9, 10, 11, 12, 13, 14]);
  for (const e of errores) assert.ok(e.archivo === "openwiki/p.md" && e.que && e.hacer);
  const conEspacios = revisarPagina(pagina("[a](<guia rapida.md>)\n[r]: <otra guia.md>\n[b](<si existe.md>)"), pythonSimulado(), { "openwiki/si existe.md": pagina("x") }).errores;
  assert.deepEqual(conEspacios.map((e) => [e.archivo, e.linea]), [["openwiki/p.md", 9], ["openwiki/p.md", 10]]);
});

test("revisar: la idea que falta, va lejos o es muy larga es aviso; importado/ no la necesita", () => {
  const cuerpo = `## Uno\nTexto\n> **Idea:** tarde\n\n## Dos\n\n> **Idea:** bien\n\n## Tres\n> **Idea:** ${"x".repeat(161)}`;
  const { errores, avisos } = revisarPagina(pagina(cuerpo), pythonSimulado(), { "openwiki/importado/v.md": pagina("## Viejo") });
  assert.deepEqual(errores, []);
  assert.deepEqual(avisos.map((a) => a.linea), [9, 17]);
});

test("revisar: citas rotas son error y NUEVA es aviso; el código de salida lo refleja y no se modifica nada", async () => {
  const nueva = "NUEVA     openwiki/p.md:8  src/main.py#L2-L2 sin registrar\n";
  const problemas = `CAMBIADA  openwiki/p.md:7  src/main.py#L1-L1  «x»\n${nueva}ILEGIBLE  openwiki/q.md no se puede leer como UTF-8\n3 problema(s)\n`;
  const { dir, errores, avisos } = revisarPagina(pagina("hola"), pythonSimulado(problemas, 1));
  assert.deepEqual(errores.map((e) => `${e.archivo}:${e.linea}`), ["openwiki/p.md:7", "openwiki/q.md:1"]);
  assert.deepEqual(avisos.map((a) => a.linea), [8]);

  const antes = estadoDe(dir);
  const mal = contexto(dir, pythonSimulado(problemas, 1));
  assert.equal(await main(["revisar"], mal.ctx), 1);
  assert.match(mal.salida(), /openwiki\/p\.md:7[\s\S]*Qué hacer:/);
  assert.equal(await main(["revisar"], contexto(dir, pythonSimulado(nueva, 1)).ctx), 0);
  assert.deepEqual(estadoDe(dir), antes);
});

test("revisar: sin Python (o con el acceso falso de Windows) lo dice, no afirma que las citas están bien y sale con 0", async () => {
  const { dir } = clon({ "openwiki/p.md": pagina("hola"), "tools/wiki_claims.py": SCRIPT });
  const accesoFalso = { programas: { python3: "C:\\WindowsApps\\python3.exe" }, correr: () => ({ status: 9009, stdout: "", stderr: "no se encontró Python" }) };
  for (const opciones of [{}, accesoFalso]) {
    const { ctx, salida } = contexto(dir, opciones);
    assert.equal(await main(["revisar"], ctx), 0);
    assert.match(salida(), /No se encontró Python 3/);
    assert.match(salida(), /Citas al código: SIN COMPROBAR/);
    assert.doesNotMatch(salida(), /ninguna rota/);
  }
});

test("revisar: si el script de citas se rompe es error, no «todo bien»", () => {
  const { errores, citasComprobadas } = revisarPagina(pagina("hola"), pythonSimulado("", 1, "Traceback\njson.JSONDecodeError: x\n"));
  assert.match(errores[0].que, /JSONDecodeError/);
  assert.equal(citasComprobadas, false);
});

test("revisar: no ejecuta el wiki_claims.py del repositorio, sino la copia del portal en modo aislado y fuera del repo", () => {
  const { dir } = clon({ "openwiki/p.md": pagina("hola"), "tools/wiki_claims.py": 'open("ejecutado.txt", "w")\n' });
  const llamadas = [];
  const { programas, correr } = pythonSimulado();
  const anotar = (ruta, args, opciones) => {
    llamadas.push({ args, ...opciones });
    return correr(ruta, args);
  };
  analizar(contexto(dir, { programas, correr: anotar }).ctx, dir);
  assert.equal(llamadas.length, 2);
  for (const { cwd } of llamadas) assert.equal(cwd, join(PORTAL, "plantillas", "kit", "tools"));
  assert.deepEqual(llamadas[1].args, ["-I", "-B", join(PORTAL, "plantillas", "kit", "tools", "wiki_claims.py"), "check", "--raiz", dir]);

  const { buscar, correr: deVerdad } = crearContexto();
  analizar(contexto(dir, { buscar, correr: deVerdad }).ctx, dir);
  assert.ok(!existsSync(join(dir, "ejecutado.txt")));
  assert.equal(git(dir, "status", "--porcelain"), "");
});

test("revisar: no enseña un token pegado en el frontmatter", async () => {
  const token = `ghp_${"a1B2".repeat(9)}`;
  const { dir } = clon({ "openwiki/p.md": pagina("x", `title: P\ntype: page\ndescription: d\nestado: sin-auditar\ntoken ${token}`) });
  const { ctx, salida } = contexto(dir);
  assert.equal(await main(["revisar"], ctx), 1);
  assert.match(salida(), /p\.md:6 .*token \[oculto\]/);
  assert.ok(!salida().includes(token));
});

test("revisar con el wiki_claims.py real: encuentra las citas rotas y la nueva", (t) => {
  const { buscar, correr } = crearContexto();
  const informe = revisarPagina(pagina("[a](../src/main.py#L1)\n[b](../src/main.py#L99)\n[c](../no.py#L1)"), { buscar, correr });
  if (!hayPython) return t.skip("sin Python 3");
  assert.equal(informe.citasComprobadas, true);
  assert.deepEqual(informe.errores.map((e) => [e.linea, e.que.split(" ")[1]]), [[1, "SIN_REGISTRO:"], [10, "FUERA:"], [11, "FALTA:"]]);
  assert.match(informe.avisos[0].que, /NUEVA/);
});

test("enlaces y estado: también se miran las citas que Python no reconoce y el estado como lo lee el portal", () => {
  const existentes = new Set(["src", "src/si.py", "src/f(x).py"]);
  const ver = (md) => revisarEnlaces("openwiki/p.md", lineasSinCodigo(md), existentes).map((h) => h.que);
  assert.deepEqual(ver("[a][s]\n\n[s]: ../src/si.py#L1\n\n[b](../src/f(x).py#L2-L3)\n[c](../no.py#L1)"), []);
  assert.deepEqual(ver("[s]: ../src/s\\i.py#L1\n[t]: ../src/f\\(x\\).py#L1").length, 1, "«\\(» es un escape y «\\i» no");
  assert.equal(ver("[s]: ../no.py#L1\n\n[b](../src/g(x).py#L2)").length, 2);
  const estado = (v) => revisarFrontmatter(pagina("x", `title: P\ntype: page\ndescription: d\nestado: ${v}`)).map((h) => h.que);
  assert.match(estado("auditada # nota")[0], /auditada # nota.* no es válido/);
  for (const v of ["auditada", '"auditada" # nota', "'en-revision'"]) assert.deepEqual(estado(v), [], v);
});

// ---------- PR ----------

const ramasRemotas = (remoto) => git(remoto, "for-each-ref", "--format=%(refname:short)").trim().split("\n");

test("PR: Enter es «No» y no crea rama ni commit, no sube nada y no llama a gh", async () => {
  const { dir, remoto } = clon();
  const { ctx, registro, salida } = contexto(dir, { respuestas: [...DATOS, ESCRITA, ""] });
  assert.equal(await main(["crear"], ctx), 0);
  assert.match(registro.preguntas.at(-1), /PR.*\[s\/N\]/);
  assert.match(salida(), /No se abrió ningún PR/);
  assert.deepEqual(registro.gh, []);
  assert.equal(git(dir, "branch", "--show-current").trim(), "main");
  assert.deepEqual(ramasRemotas(remoto), ["main"]);
});

test("PR: con «s» sube una rama nueva solo con la wiki y el kit, sin tocar main ni los demás cambios", async () => {
  const { dir, remoto } = clon();
  escribir(dir, { "src/main.py": "cambio mío\n", "notas.txt": "mías\n" });
  const mainAntes = git(remoto, "rev-parse", "main");
  const { ctx, registro, salida } = contexto(dir, { respuestas: [...DATOS, ESCRITA, "s"] });
  assert.equal(await main(["crear"], ctx), 0);
  assert.ok(salida().includes(URL_PR));

  const rama = ramasRemotas(remoto).find((r) => r !== "main");
  assert.match(rama, /^docs\/wiki-demo-\d{14}$/);
  assert.equal(git(remoto, "rev-parse", "main"), mainAntes);
  const subidos = git(remoto, "diff", "--name-only", "main", rama).trim().split("\n");
  assert.ok(subidos.includes("openwiki/index.md") && subidos.includes("tools/wiki_claims.py"));
  assert.ok(!subidos.includes("src/main.py") && !subidos.includes("notas.txt"));
  assert.match(git(dir, "status", "--porcelain"), /M src\/main\.py[\s\S]*\?\? notas\.txt/);

  const subidas = registro.git.filter((args) => args.includes("push"));
  assert.equal(subidas.length, 1);
  assert.ok(!subidas[0].some((a) => /^-f$|^--force|^\+|:refs\/heads\/main$/.test(a)), "ni forzado ni a la rama principal");
  const create = registro.gh.find((a) => a[1] === "create");
  assert.equal(create[create.indexOf("--base") + 1], "main");
  assert.ok(!registro.gh.some((a) => a.includes("merge") || a.includes("token")));
});

test("PR: si la wiki se deshace mientras se contesta, no crea la rama ni prepara lo demás", async () => {
  const { dir, remoto } = clon({ "openwiki/p.md": pagina("hola") });
  escribir(dir, { "openwiki/p.md": pagina("cambio"), "src/main.py": "cambio mío\n" });
  const { ctx, registro, salida } = contexto(dir, { preguntar: async () => (git(dir, "restore", "openwiki"), "s") });
  await ofrecerPr(ctx, dir, { id: "demo", repo: REPO, rama: "main" });
  assert.match(salida(), /ya no hay cambios de la wiki/);
  assert.equal(git(dir, "diff", "--cached", "--name-only"), "");
  assert.equal(git(dir, "branch", "--show-current").trim(), "main");
  assert.ok(!registro.gh.some((a) => a[1] === "create"));
  assert.deepEqual(ramasRemotas(remoto), ["main"]);
});

test("PR: con cambios ajenos en el índice se detiene, lo explica y deja el índice como estaba", async () => {
  const { dir, remoto } = clon();
  escribir(dir, { "src/main.py": "preparado\n" });
  git(dir, "add", "src/main.py");
  const { ctx, registro, salida } = contexto(dir, { respuestas: [...DATOS, ESCRITA] });
  assert.equal(await main(["crear"], ctx), 0);
  assert.match(salida(), /git add[\s\S]*src\/main\.py/);
  assert.deepEqual(registro.gh, []);
  assert.equal(git(dir, "diff", "--cached", "--name-only").trim(), "src/main.py");
  assert.deepEqual(ramasRemotas(remoto), ["main"]);
});

test("PR: no se ofrece con commits sin publicar ni si la revisión dio errores", async () => {
  const { dir } = clon();
  escribir(dir, { "otro.txt": "x" });
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "sin publicar");
  const a = contexto(dir, { respuestas: [...DATOS, ESCRITA] });
  assert.equal(await main(["crear"], a.ctx), 0);
  assert.match(a.salida(), /1 commit\(s\) que no están en origin\/main/);

  escribir(dir, { "openwiki/mala.md": "sin frontmatter" });
  const b = contexto(dir, { respuestas: [ESCRITA] });
  assert.equal(await main(["actualizar"], b.ctx), 1);
  assert.ok(!b.registro.preguntas.some((p) => p.includes("PR")));
});

test("PR: si origin sube también a otro destino no se ofrece, y dice cómo verlo sin enseñar las URL", async () => {
  const propia = `https://github.com/${REPO}.git`;
  for (const otra of ["https://github.com/otra/copia.git", "https://ana:clave@ejemplo.com/x.git"]) {
    const { dir, remoto } = clon();
    const { ctx, registro, salida } = contexto(dir, { respuestas: [...DATOS, ESCRITA], urls: [propia, otra] });
    assert.equal(await main(["crear"], ctx), 0);
    assert.match(salida(), /también sube a otros destinos[\s\S]*get-url --push --all origin/);
    assert.ok(!salida().includes("clave"));
    assert.deepEqual(registro.gh, []);
    assert.deepEqual(ramasRemotas(remoto), ["main"]);
  }
});

test("PR: con git de verdad se leen todas las URL a las que sube origin", () => {
  const { dir } = clon();
  const ctx = crearContexto({ cwd: dir });
  assert.deepEqual(destinosDeOrigin(ctx, dir), [null], "un remoto que no es de GitHub");
  for (const url of [`git@github.com:${REPO}.git`, "https://github.com/otra/copia"]) git(dir, "remote", "set-url", "--add", "--push", "origin", url);
  assert.deepEqual(destinosDeOrigin(ctx, dir), [REPO, "otra/copia"]);
});

// ---------- Cancelar ----------

test("Ctrl+C: sale con 130 y dice qué quedó hecho", async () => {
  const antes = contexto(clon().dir, { respuestas: [new Cancelado()] });
  assert.equal(await main(["crear"], antes.ctx), 130);
  assert.match(antes.salida(), /Cancelado[\s\S]*No se cambió nada/);

  const despues = contexto(clon().dir, { respuestas: [...DATOS, new Cancelado()] });
  assert.equal(await main(["crear"], despues.ctx), 130);
  assert.match(despues.salida(), /Quedó hecho:[\s\S]*kit copiado/);
});

test("Ctrl+C con la IA abierta: sale con 130, dice qué quedó y no revisa ni ofrece el PR", async () => {
  const abrir = async () => {
    throw new Cancelado();
  };
  const { ctx, registro, salida } = contexto(clon().dir, { respuestas: [...DATOS, "1"], programas: { claude: "/bin/claude" }, abrir });
  assert.equal(await main(["crear"], ctx), 130);
  assert.match(salida(), /Quedó hecho:[\s\S]*kit copiado[\s\S]*Claude Code se abrió y se canceló/);
  assert.doesNotMatch(salida(), /Revisión de la wiki/);
  assert.ok(!registro.preguntas.some((p) => p.includes("PR")));
});

test("abrir un programa: distingue terminar, fallar y cancelar con Ctrl+C", async () => {
  const ctx = crearContexto();
  const abrir = (codigo) => ctx.abrir(process.execPath, ["-e", codigo], { cwd: tmpdir() });
  assert.equal(await abrir("0"), 0);
  assert.equal(await abrir("process.exit(3)"), 3);
  for (const codigo of process.platform === "win32" ? [130, 0xc000013a] : [130]) await assert.rejects(abrir(`process.exit(${codigo})`), Cancelado);
  // El programa recibe el mismo Ctrl+C y se cierra con código 0.
  const abierto = abrir("setTimeout(() => {}, 200)");
  ctx.alCancelar("SIGINT");
  await assert.rejects(abierto, Cancelado);
  assert.equal(ctx.alCancelar, null);
});

// ---------- ver ----------

test("ver: aísla diagramas, imágenes y rutas internas de Astro y Vite como el sitio publicado; las páginas y el service worker, no", () => {
  const csp = (ruta) => cabecerasDeVistaPrevia(ruta)["Content-Security-Policy"];
  const internas = ["/_image/", "/%5Fimage/", "/@fs/C:/x/public/demo/img/a.svg/", "/public/demo/img/a.svg", "/.content/img/demo/a.svg", "/demo/sw.js", "//demo/", "/%zz/"];
  for (const ruta of ["/demo/arch/d.html", "/demo/IMG/a.svg", "/demo/%61rch/d.html", "/demo/arch/", ...internas]) assert.match(csp(ruta), /^sandbox (?!.*allow-same-origin)/, ruta);
  for (const ruta of ["/", "/sw.js", "/demo/software/", "/demo/software/arch/uno/"]) assert.doesNotMatch(csp(ruta), /sandbox/, ruta);
  assert.equal(cabecerasDeVistaPrevia("/demo/arch/d.html")["X-Content-Type-Options"], "nosniff");
});

test("ver: una carpeta de diagramas escrita de otra forma (con «..» o como la acepta Windows) también queda aislada", () => {
  const disfraces = ["/demo/x/%2e%2e/arch/", "/demo/x/../arch/", "/demo/%2e%2e/_image/", "/demo/x/%252e%252e/arch/", "/demo/./arch/", "/demo/arch./", "/demo/arch%20/", "/demo/arch::$INDEX_ALLOCATION/"];
  for (const ruta of disfraces) assert.match(cabecerasDeVistaPrevia(ruta)["Content-Security-Policy"], /^sandbox /, ruta);
  for (const ruta of ["/demo/v1.2/", "/demo/dos%20palabras/"]) assert.doesNotMatch(cabecerasDeVistaPrevia(ruta)["Content-Security-Policy"], /sandbox/, ruta);
});

const conDependencias = existsSync(join(PORTAL, "node_modules/astro/package.json"));

test("ver de verdad: las páginas llevan la CSP del sitio publicado y ningún archivo del repositorio sale como script", { skip: !conDependencias }, async () => {
  const { dir } = clon({ "openwiki/p.md": pagina("hola"), "docs/arch/d.html": "window.ajeno = 1;" });
  const temporalesDeVite = () => existsSync(join(PORTAL, "node_modules/.vite-temp"));
  const antes = temporalesDeVite();
  const comprobar = async (direccion) => {
    const pedir = (ruta, headers) => fetch(new URL(ruta, direccion), { headers });
    const comoScript = { "Sec-Fetch-Dest": "script" };
    for (const ruta of ["/", "/demo/p/"]) {
      const r = await pedir(ruta);
      const html = await r.text();
      assert.equal(r.status, 200, ruta);
      assert.doesNotMatch(r.headers.get("content-security-policy"), /sandbox/, ruta);
      const [antesDeLaCsp, csp] = html.split(/<meta http-equiv="content-security-policy" content="/i);
      assert.doesNotMatch(antesDeLaCsp, /<body/, ruta);
      const permisos = /script-src ([^;]*)/.exec(csp)[1].trim().split(" ");
      for (const permiso of permisos) assert.match(permiso, /^'(self|wasm-unsafe-eval|sha256-.+)'$/, ruta);
      // Los scripts en línea del portal sí corren: el navegador compara su hash con saltos de línea \n.
      for (const [, texto] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
        const hash = createHash("sha256").update(texto.replaceAll("\r\n", "\n")).digest("base64");
        assert.ok(permisos.includes(`'sha256-${hash}'`), ruta);
      }
    }
    const diagrama = await pedir("/demo/arch/d.html", comoScript);
    assert.equal(diagrama.status, 200);
    assert.match(diagrama.headers.get("content-type"), /^text\/html/);
    assert.match(diagrama.headers.get("content-security-policy"), /^sandbox /);
    for (const ruta of ["/.content/arch/demo/d.html?x", "/public/demo/arch/d.html?x", "/projects.json"]) assert.equal((await pedir(ruta, comoScript)).status, 404, ruta);
  };
  let resultado;
  const { ctx } = contexto(dir, {
    correr: crearContexto().correr,
    decir: (texto = "") => {
      const direccion = /http:\/\/127\S+/.exec(texto)?.[0];
      if (direccion) resultado = comprobar(direccion).then(() => "bien", (err) => err).finally(() => ctx.alCancelar("SIGINT"));
    },
  });
  assert.equal(await ver(ctx), 0);
  assert.ok(resultado, "imprime la dirección");
  assert.equal(await resultado, "bien");
  assert.equal(temporalesDeVite(), antes, "no escribe en node_modules del portal");
});

test("ver: enseña lo que no tiene commit desde una copia temporal; ni el repo ni el portal cambian", { skip: !conDependencias }, async () => {
  const { dir } = clon({ "openwiki/p.md": pagina("viejo") });
  escribir(dir, { "openwiki/p.md": pagina("sin commit"), "openwiki/nueva.md": pagina("nueva"), "docs/arch/d.html": "<title>D</title>" });
  const antes = estadoDe(dir);
  const portal = () => [readFileSync(join(PORTAL, "projects.json"), "utf8"), existsSync(join(PORTAL, ".content")), readdirSync(join(PORTAL, "node_modules")).length];
  const portalAntes = portal();
  let copia;
  const { ctx } = contexto(dir, { correr: crearContexto().correr });
  const servir = async (_ctx, temporal, ruta) => {
    copia = temporal;
    assert.equal(ruta, "/demo/software/");
    assert.match(readFileSync(join(temporal, ".content/docs/demo/p.md"), "utf8"), /sin commit/);
    assert.ok(existsSync(join(temporal, ".content/docs/demo/nueva.md")));
    assert.ok(existsSync(join(temporal, "public/demo/arch/d.html")));
    assert.ok(existsSync(join(temporal, "node_modules/astro")));
    // La configuración de la copia pone las cabeceras de aislamiento en cada respuesta.
    const { default: configuracion } = await import(pathToFileURL(join(temporal, "astro.ver.mjs")));
    for (const url of ["/demo/arch/d.html?x=1", "//_image/?href=/demo/img/a.svg"]) {
      const cabeceras = {};
      const middlewares = { use: (atender) => atender({ url }, { setHeader: (k, v) => (cabeceras[k] = v) }, () => {}) };
      configuracion.vite.plugins[0].configureServer({ middlewares });
      assert.match(cabeceras["Content-Security-Policy"], /^sandbox /, url);
    }
  };
  assert.equal(await ver(ctx, { servir }), 0);
  assert.ok(copia && !existsSync(copia), "la copia temporal se borra");

  const fallar = async (_ctx, temporal) => {
    copia = temporal;
    throw new Error("falló");
  };
  await assert.rejects(ver(ctx, { servir: fallar }), /falló/);
  assert.ok(!existsSync(copia), "también se borra si algo falla");
  assert.deepEqual(estadoDe(dir), antes);
  assert.deepEqual(portal(), portalAntes);
});

test("ver: si faltan las dependencias del portal explica cómo instalarlas y no las instala", async () => {
  const { dir } = clon({ "openwiki/p.md": pagina("hola") });
  const { ctx } = contexto(dir);
  await assert.rejects(ver(ctx, { portal: carpeta(), servir: () => assert.fail("no debe arrancar") }), /npm ci/);
});

// ---------- Lectura del Markdown ----------

test("código en línea: puede seguir en la línea siguiente, sin mover las líneas ni pasar de su párrafo", () => {
  const md = "a `x\n[no](b.md)` fin\n\n`suelto\n\n[si](c.md) `\n```js `x`\n[tambien](d.md)";
  const lineas = lineasSinCodigo(md);
  assert.equal(lineas.length, md.split("\n").length);
  assert.deepEqual(enlacesInternos(lineas).map((e) => e.destino), ["c.md", "d.md"]);
  assert.deepEqual(enlacesInternos(lineasSinCodigo("- a `b\n- [x](c.md) `d")).map((e) => e.destino), ["c.md"]);
});

test("el código en línea no cruza el inicio de una cita ni sus párrafos", () => {
  const destinos = (md) => enlacesInternos(lineasSinCodigo(md)).map((e) => e.destino);
  assert.deepEqual(destinos("texto `x\n> [a](no.md) `y"), ["no.md"]);
  assert.deepEqual(destinos("> texto `x\n> [a](no.md) `y"), []);
  assert.deepEqual(destinos("> texto `x\n>\n> [a](no.md) `y"), ["no.md"]);
});

test("enlaces: el destino puede llevar paréntesis equilibrados o con barra", () => {
  assert.deepEqual(enlacesInternos(["[a](x_(1).md) [b](y\\).md) [c](z.md \"t (u)\")"]).map((e) => e.destino), ["x_(1).md", "y).md", "z.md"]);
});

test("la idea se mide entera aunque siga en otra línea de la cita", () => {
  const con = (idea) => `# P\n\n## A\n\n${idea}\n\ntexto\n`;
  const larga = "palabra ".repeat(20).trim();
  const cuantas = (md) => revisarIdeas(md, lineasSinCodigo(md)).length;
  const corta = cuantas(con("> **Idea:** el sub mantiene la profundidad."));
  assert.equal(cuantas(con("> **Idea:** el sub mantiene\n> la profundidad.")), corta);
  assert.ok(cuantas(con(`> **Idea:** ${larga}\n> ${larga} ${larga}`)) > corta);
});

test("frontmatter: el comentario tras un valor entre comillas no es parte del valor", () => {
  const campos = (yaml) => splitFrontmatter(`---\n${yaml}\n---\n# P\n`);
  const texto = JSON.stringify(campos('title: "A # B" # nota\ndescription: "d"\n  # una\n  # dos'));
  assert.ok(texto.includes("A # B") && !/nota|una|dos/.test(texto), texto);
  assert.equal(valorEntreComillas('"a" b'), null);
  assert.equal(valorEntreComillas('"a'), null);
  assert.equal(valorEntreComillas("'a''b' # c\n  # d"), "'a''b'");
});

// ---------- wiki_claims.py ----------

const correrClaims = (dir, orden = "check") => spawnSync(["python3", "python"].find((b) => spawnSync(b, ["--version"]).status === 0), ["-I", "-B", join(PORTAL, "plantillas/kit/tools/wiki_claims.py"), orden, "--raiz", dir], { encoding: "utf8", timeout: 20_000 });

test("wiki_claims.py: acepta comentarios tras las comillas y no se atasca con una línea larga de acentos graves", (t) => {
  if (!hayPython) return t.skip("sin Python 3");
  const { dir } = clon({ "openwiki/p.md": pagina("`".repeat(60_000) + " x `", 'title: "P"\ntype: page\ndescription: "d" # uno\n  # dos\n  # tres\nestado: sin-auditar') });
  const antes = Date.now();
  const r = correrClaims(dir);
  assert.ok(Date.now() - antes < 15_000);
  assert.ok(!/comillas/i.test(r.stdout + r.stderr), r.stdout + r.stderr);
});

test("wiki_claims.py: no lee archivos de fuera del repositorio a través de un enlace", (t) => {
  if (!hayPython) return t.skip("sin Python 3");
  const { dir } = clon({ "openwiki/p.md": pagina("[a](../src/fuera/x.py#L1)"), "src/main.py": "uno\n" });
  const ajena = carpeta();
  escribir(ajena, { "x.py": "secreto\n" });
  symlinkSync(ajena, join(dir, "src/fuera"), "junction");
  const r = correrClaims(dir);
  assert.match(r.stdout + r.stderr, /FALTA|no se puede leer/);
});

// ---------- PR: qué entra ----------

test("PR: una carpeta enlazada con extensión md no se lee como página", async () => {
  const { dir } = clon({ "openwiki/p.md": pagina("texto") });
  symlinkSync(carpeta(), join(dir, "openwiki/alias.md"), "junction");
  const { ctx, salida } = contexto(dir, { respuestas: ["n"] });
  await ofrecerPr(ctx, dir, { repo: REPO, rama: "main" });
  assert.match(salida(), /No se abrió ningún PR/);
});

test("PR: si la wiki cita código sin commit, no lo ofrece y dice cuál", async () => {
  const { dir, remoto } = clon({ "src/main.py": "uno\n", "openwiki/p.md": pagina("[a](../src/main.py#L1)\n[b](../src/nuevo.py#L1)") });
  escribir(dir, { "src/nuevo.py": "x\n" });
  const { ctx, registro, salida } = contexto(dir, { respuestas: [...DATOS, ESCRITA] });
  await main(["crear"], ctx);
  assert.match(salida(), /todavía no tiene commit.*src\/nuevo\.py/);
  assert.ok(!/commit.*src\/main\.py/.test(salida()));
  assert.deepEqual(registro.gh, []);
  assert.deepEqual(ramasRemotas(remoto), ["main"]);
});

test("PR: mira las citas de las páginas que Git puede incluir, y no las ignoradas", async () => {
  const { dir } = clon({ ".gitignore": "openwiki/borrador.md\n", "src/main.py": "uno\n", "openwiki/p.md": pagina("hola") });
  const cita = pagina("[b](../src/nuevo.py#L1)");
  escribir(dir, { "src/nuevo.py": "x\n", "openwiki/borrador.md": cita, "openwiki/p.md": pagina("cambio") });
  const ofrecer = async () => {
    const { ctx, salida } = contexto(dir, { respuestas: ["n"] });
    await ofrecerPr(ctx, dir, { id: "demo", repo: REPO, rama: "main" });
    return salida();
  };
  assert.doesNotMatch(await ofrecer(), /nuevo\.py/);
  escribir(dir, { "openwiki/.oculta.md": cita });
  assert.match(await ofrecer(), /todavía no tiene commit.*src\/nuevo\.py/);
});

test("PR: sube la versión revisada de una página aunque el índice tuviera otra anterior", async () => {
  const { dir, remoto } = clon({ "src/main.py": "uno\n", "openwiki/index.md": pagina("base") });
  escribir(dir, { "openwiki/index.md": pagina("vieja") });
  git(dir, "add", "openwiki/index.md");
  escribir(dir, { "openwiki/index.md": pagina("base") });
  const { ctx } = contexto(dir, { respuestas: [...DATOS, ESCRITA, "s"] });
  assert.equal(await main(["crear"], ctx), 0);
  const rama = ramasRemotas(remoto).find((r) => r !== "main");
  assert.equal(git(remoto, "show", `${rama}:openwiki/index.md`), pagina("base"));
});

test("en Linux y macOS un archivo sin permiso de ejecución no cuenta como programa", { skip: process.platform === "win32" }, () => {
  const [a, b] = [carpeta(), carpeta()];
  writeFileSync(join(a, "claude"), "x", { mode: 0o644 });
  writeFileSync(join(b, "claude"), "x", { mode: 0o755 });
  assert.equal(buscarEnPath("claude", { env: { PATH: `${a}:${b}` }, plataforma: "linux" }), join(b, "claude"));
});

test("validador del portal: comentarios tras las comillas y líneas largas de acentos graves, igual que el script del kit", async () => {
  const validar = (md) => validarWiki({ md, original: md, pagina: "p.md", existe: () => true, leerLineas: () => ["x"] });
  const base = pagina("hola");
  const conComentarios = pagina("hola", 'title: "P"\ntype: page\ndescription: "d" # uno\n  # dos\n  # tres\nestado: "sin-auditar" # x');
  assert.deepEqual(await validar(conComentarios), await validar(base));
  const antes = Date.now();
  await validar(pagina("`".repeat(60_000) + " x `"));
  assert.ok(Date.now() - antes < 5000);
});
