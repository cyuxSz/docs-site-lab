// Lote g2-kit-guia · Seis hallazgos de la revisión externa del PR de integración G2.
//  6. tools/kit-proyecto.mjs con --dir: la rama del kit se basa en origin/<rama> recién traída, nunca en la rama local.
//  7. Kit con --ros: `ros_graph.py --check` no falla cuando openwiki/.graph/ros.json aún no existe, y el PR lo dice.
// 10. Plantillas del kit: `description:` entre comillas dobles donde entra el nombre del proyecto.
// 11. Guía de instalar la app y README: la descarga completa ya existe en /leer-sin-conexion/.
// 13. Proyectos solo de hardware: ni pestañas de software ni enlaces a /grafo/, /software/ o /novedades/.
// 14. tools/importar-notion.mjs: el tope total del .zip se lleva mientras se descarga; sin --zip, cada imagen va a disco.
// Sin red ni GitHub real: repos bare locales, un ejecutor inyectado que contesta por gh y un pedirImagenFn falso.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
// Con core.autocrlf el árbol de trabajo puede traer CRLF: se normaliza para que los patrones valgan en los dos casos.
const leer = (rel) => readFileSync(join(RAIZ, rel), "utf8").replace(/\r\n/g, "\n");
const existe = (rel) => existsSync(join(RAIZ, rel));

const moduloKit = () => import("../tools/kit-proyecto.mjs");
const RAMA_KIT = "docs/kit-portal";
const REPO = "vanttec/proyecto";
const URL_PR = "https://github.com/vanttec/proyecto/pull/7";

function gitLocal(args, opts = {}) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
}

function configurarAutor(dir) {
  gitLocal(["-C", dir, "config", "user.name", "Prueba Kit"]);
  gitLocal(["-C", dir, "config", "user.email", "prueba@vanttec.local"]);
}

/** Bare local con `main` publicada y un clon (`semilla`) al día: el punto de partida de un --dir real. */
function crearRepo() {
  const base = mkdtempSync(join(tmpdir(), "g2-kit-"));
  const bare = join(base, "remoto.git");
  const semilla = join(base, "semilla");
  gitLocal(["init", "--bare", "--initial-branch", "main", bare]);
  gitLocal(["clone", bare, semilla]);
  configurarAutor(semilla);
  gitLocal(["-C", semilla, "checkout", "-B", "main"]);
  writeFileSync(join(semilla, "README.md"), "# Proyecto de prueba\n", "utf8");
  gitLocal(["-C", semilla, "add", "."]);
  gitLocal(["-C", semilla, "commit", "-m", "chore: commit inicial"]);
  gitLocal(["-C", semilla, "push", "-u", "origin", "main"]);
  gitLocal(["-C", bare, "symbolic-ref", "HEAD", "refs/heads/main"]);
  return { base, bare, semilla };
}

function commitEn(dir, rel, contenido, mensaje) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), contenido, "utf8");
  gitLocal(["-C", dir, "add", "--", rel]);
  gitLocal(["-C", dir, "commit", "-m", mensaje]);
}

function existeRef(gitDir, ref) {
  try {
    gitLocal(["-C", gitDir, "rev-parse", "--verify", "--quiet", ref]);
    return true;
  } catch {
    return false;
  }
}

const archivosEn = (gitDir, ref) => gitLocal(["-C", gitDir, "ls-tree", "-r", "--name-only", ref]).split(/\r?\n/).filter(Boolean);
const sha = (gitDir, ref) => gitLocal(["-C", gitDir, "rev-parse", ref]).trim();
const esFetch = (cmd, args) => cmd === "git" && args.includes("fetch");

/** git real contra el bare local; gh y la URL de origin se contestan aquí. `estado` simula fallos. */
function crearEjecutor(estado = {}) {
  estado.pushes ??= 0;
  estado.creates ??= 0;
  estado.prAbierto ??= null;
  estado.llamadas ??= [];
  estado.cuerposPr ??= [];
  const ejecutar = (cmd, args, opts) => {
    estado.llamadas.push([cmd, ...args]);
    if (cmd === "git" && args.includes("remote") && args.includes("get-url")) return `git@github.com:${REPO}.git\n`;
    if (cmd === "gh" && args[0] === "repo" && args[1] === "clone") {
      assert.ok(estado.bare, "el ejecutor necesita estado.bare para simular gh repo clone");
      gitLocal(["clone", estado.bare, args[3]]);
      configurarAutor(args[3]);
      return "";
    }
    if (cmd === "gh" && args[0] === "pr" && args[1] === "list") {
      return JSON.stringify(estado.prAbierto ? [{ url: estado.prAbierto }] : []);
    }
    if (cmd === "gh" && args[0] === "pr" && args[1] === "create") {
      estado.creates++;
      estado.cuerposPr.push(args[args.indexOf("--body") + 1]);
      estado.prAbierto = URL_PR;
      return `${URL_PR}\n`;
    }
    assert.equal(cmd, "git", `comando inesperado: ${cmd} ${args.join(" ")}`);
    if (esFetch(cmd, args) && estado.fallarFetch) throw new Error("fallo simulado de fetch");
    if (args.includes("push")) estado.pushes++;
    return gitLocal(args, opts);
  };
  return { ejecutar, estado };
}

const OPC = { repo: REPO, id: "proyecto" };

// ======================================================================
// 6 · --dir: la base del kit es origin/<rama>, no la rama local
// ======================================================================

test("g2 6 · --dir con main local por delante de origin/main: el commit sin subir no llega a docs/kit-portal ni al PR", async () => {
  const { instalarKitProyecto } = await moduloKit();
  const repo = crearRepo();
  try {
    commitEn(repo.semilla, "notas/secreto.txt", "clave a medias, sin subir\n", "wip: trabajo local sin subir");
    const localAntes = sha(repo.semilla, "refs/heads/main");

    const { ejecutar, estado } = crearEjecutor();
    const res = await instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar });

    assert.equal(res.prUrl, URL_PR);
    assert.equal(estado.pushes, 1);
    assert.equal(estado.creates, 1);
    assert.ok(existeRef(repo.bare, `refs/heads/${RAMA_KIT}`), "la rama del kit llega al remoto");
    const publicados = archivosEn(repo.bare, `refs/heads/${RAMA_KIT}`);
    assert.ok(!publicados.includes("notas/secreto.txt"), "el commit local sin subir no se publica en la rama del kit");
    assert.ok(publicados.includes("openwiki/index.md"), "el kit sí se publica");
    assert.equal(
      Number(gitLocal(["-C", repo.bare, "rev-list", "--count", `refs/heads/main..refs/heads/${RAMA_KIT}`]).trim()),
      1,
      "sobre main del remoto solo va el commit del kit"
    );
    assert.equal(sha(repo.bare, "refs/heads/main"), sha(repo.semilla, "refs/remotes/origin/main"), "main del remoto no cambia");
    assert.equal(sha(repo.semilla, "refs/heads/main"), localAntes, "la rama local de la persona queda como estaba");
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

test("g2 6 · --dir con origin/main atrasada: trae origin/<rama> antes de crear la rama y el kit sale de la punta publicada", async () => {
  const { instalarKitProyecto } = await moduloKit();
  const repo = crearRepo();
  try {
    // Otra persona publica en main; el clon del --dir todavía no lo sabe.
    const otro = join(repo.base, "otro");
    gitLocal(["clone", repo.bare, otro]);
    configurarAutor(otro);
    commitEn(otro, "src/nuevo.txt", "publicado por otra persona\n", "feat: cambio ya publicado");
    gitLocal(["-C", otro, "push", "origin", "main"]);
    const puntaRemota = sha(repo.bare, "refs/heads/main");
    assert.notEqual(sha(repo.semilla, "refs/remotes/origin/main"), puntaRemota, "el clon parte atrasado");

    const { ejecutar, estado } = crearEjecutor();
    const res = await instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar });

    assert.equal(res.prUrl, URL_PR);
    const fetches = estado.llamadas.filter(([cmd, ...args]) => esFetch(cmd, args));
    assert.ok(fetches.length >= 1, "con --dir se hace git fetch antes de preparar la rama");
    assert.ok(fetches.some((l) => l.includes("origin") && l.some((a) => a === "main" || a.includes("refs/heads/main"))), "el fetch trae la rama base de origin");
    const idxFetch = estado.llamadas.findIndex(([cmd, ...args]) => esFetch(cmd, args));
    const idxCheckout = estado.llamadas.findIndex(([cmd, ...args]) => cmd === "git" && args.includes("checkout"));
    assert.ok(idxFetch < idxCheckout, "el fetch va antes de crear o cambiar a la rama del kit");
    assert.equal(
      gitLocal(["-C", repo.bare, "merge-base", "refs/heads/main", `refs/heads/${RAMA_KIT}`]).trim(),
      puntaRemota,
      "la rama del kit sale de la punta publicada de main"
    );
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

test("g2 6 · --dir: una docs/kit-portal previa montada sobre un commit local sin subir se rechaza sin push ni PR", async () => {
  const { instalarKitProyecto, aplicarKitEnDir } = await moduloKit();
  const repo = crearRepo();
  try {
    // Estado que dejaba la versión anterior: la rama del kit creada desde la main local, con un commit sin subir debajo.
    commitEn(repo.semilla, "notas/secreto.txt", "clave a medias, sin subir\n", "wip: trabajo local sin subir");
    gitLocal(["-C", repo.semilla, "checkout", "-b", RAMA_KIT]);
    aplicarKitEnDir(repo.semilla, { id: "proyecto", nombre: "proyecto", repo: REPO, rama: "main" });
    gitLocal(["-C", repo.semilla, "add", "-A"]);
    gitLocal(["-C", repo.semilla, "commit", "-m", "docs: instalar kit de documentación del portal (proyecto)"]);
    gitLocal(["-C", repo.semilla, "checkout", "main"]);

    const { ejecutar, estado } = crearEjecutor();
    await assert.rejects(
      () => instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar }),
      (err) => {
        assert.match(err.message, /docs\/kit-portal/);
        assert.match(err.message, /no son del kit/i);
        assert.match(err.message, /notas\/secreto\.txt/);
        return true;
      }
    );
    assert.equal(estado.pushes, 0, "no se empuja nada");
    assert.equal(estado.creates, 0, "no se abre ningún PR");
    assert.equal(existeRef(repo.bare, `refs/heads/${RAMA_KIT}`), false, "nada llega al remoto");
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

test("g2 6 · --dir: si no se puede traer origin/<rama> se aborta con un mensaje claro, sin tocar el clon ni publicar", async () => {
  const { instalarKitProyecto } = await moduloKit();
  const repo = crearRepo();
  try {
    const { ejecutar, estado } = crearEjecutor({ fallarFetch: true });
    await assert.rejects(
      () => instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar }),
      (err) => {
        assert.match(err.message, /origin\/main/, "nombra la rama que no se pudo traer");
        assert.match(err.message, /--dir/, "dice que el problema está en el clon de --dir");
        return true;
      }
    );
    assert.equal(estado.pushes, 0);
    assert.equal(estado.creates, 0);
    assert.equal(gitLocal(["-C", repo.semilla, "symbolic-ref", "--short", "HEAD"]).trim(), "main", "el clon sigue en su rama");
    assert.equal(existeRef(repo.semilla, `refs/heads/${RAMA_KIT}`), false, "no se crea la rama del kit");
    assert.equal(existsSync(join(repo.semilla, "openwiki", "index.md")), false, "no se escribe el kit");
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

test("g2 6 · --dir con remote.origin.fetch restringido a otra rama y main local por delante: el commit sin subir no se publica", async () => {
  const { instalarKitProyecto } = await moduloKit();
  const repo = crearRepo();
  try {
    gitLocal(["-C", repo.semilla, "push", "origin", "main:otra"]);
    gitLocal(["-C", repo.semilla, "config", "remote.origin.fetch", "+refs/heads/otra:refs/remotes/origin/otra"]);
    gitLocal(["-C", repo.semilla, "update-ref", "-d", "refs/remotes/origin/main"]);
    commitEn(repo.semilla, "notas/secreto.txt", "clave a medias, sin subir\n", "wip: trabajo local sin subir");

    const { ejecutar, estado } = crearEjecutor();
    let error = null;
    let res = null;
    try {
      res = await instalarKitProyecto({ ...OPC, dir: repo.semilla, rama: "main" }, { ejecutar });
    } catch (e) {
      error = e;
    }
    if (error) {
      assert.match(error.message, /origin\/main/);
      assert.match(error.message, /--dir/);
      assert.equal(estado.pushes, 0);
    } else {
      assert.equal(res.prUrl, URL_PR);
    }
    if (existeRef(repo.bare, `refs/heads/${RAMA_KIT}`)) {
      assert.ok(!archivosEn(repo.bare, `refs/heads/${RAMA_KIT}`).includes("notas/secreto.txt"), "el commit local no se publica");
    }
    const fetches = estado.llamadas.filter(([cmd, ...args]) => esFetch(cmd, args));
    assert.ok(
      fetches.some((l) => l.includes("+refs/heads/main:refs/remotes/origin/main")),
      "el fetch lleva refspec explícito hacia refs/remotes/origin/<rama>"
    );
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

test("g2 6 (no regresión) · --dir con el clon al día instala el kit y abre el PR como antes", async () => {
  const { instalarKitProyecto } = await moduloKit();
  const repo = crearRepo();
  try {
    const { ejecutar, estado } = crearEjecutor();
    const res = await instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar });
    assert.equal(res.prUrl, URL_PR);
    assert.equal(res.sinCambiosRepo, false);
    assert.equal(estado.pushes, 1);
    assert.equal(estado.creates, 1);
    assert.equal(Number(gitLocal(["-C", repo.bare, "rev-list", "--count", `refs/heads/main..refs/heads/${RAMA_KIT}`]).trim()), 1);
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

// ======================================================================
// 7 · --ros: `ros_graph.py --check` sin ros.json y aviso en el PR
// ======================================================================

const ROS_GRAPH = join(RAIZ, "plantillas", "kit", "tools", "ros_graph.py");

function encontrarPython() {
  for (const bin of ["python3", "python"]) {
    const res = spawnSync(bin, ["--version"], { encoding: "utf8" });
    if (res.status === 0) return bin;
  }
  return null;
}
const PY = encontrarPython();

/** Repo mínimo con el ros_graph.py del kit y un paquete, como queda el PR del kit recién abierto. */
function repoRos(t) {
  const raiz = mkdtempSync(join(tmpdir(), "g2-ros-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  mkdirSync(join(raiz, "tools"), { recursive: true });
  cpSync(ROS_GRAPH, join(raiz, "tools", "ros_graph.py"));
  mkdirSync(join(raiz, "src", "pkg"), { recursive: true });
  writeFileSync(join(raiz, "src", "pkg", "package.xml"), "<package/>\n", "utf8");
  return raiz;
}

function correrRosGraph(raiz, args = []) {
  const res = spawnSync(PY, [join(raiz, "tools", "ros_graph.py"), ...args], {
    cwd: raiz,
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
  });
  return { status: res.status, out: `${res.stdout ?? ""}${res.stderr ?? ""}` };
}

test("g2 7 · ros_graph.py --check sin openwiki/.graph/ros.json termina bien y dice cómo generarlo", (t) => {
  if (!PY) return t.skip("no hay intérprete de Python (python3 ni python) en el PATH");
  const raiz = repoRos(t);
  const r = correrRosGraph(raiz, ["--check"]);
  assert.equal(r.status, 0, `sin ros.json el check no debe fallar: ${r.out}`);
  assert.match(r.out, /openwiki\/\.graph\/ros\.json/, "nombra el archivo que falta");
  assert.match(r.out, /todavía no existe|aún no existe|no existe todavía/i, "dice que todavía no existe");
  assert.match(r.out, /python3 tools\/ros_graph\.py/, "dice con qué comando se genera");
  assert.doesNotMatch(r.out, /ros\.json al día/, "no dice que está al día si no existe");
  assert.equal(existsSync(join(raiz, "openwiki", ".graph", "ros.json")), false, "--check nunca escribe el archivo");
});

test("g2 7 (no regresión) · ros_graph.py --check sigue fallando con un ros.json que no coincide y pasa con el recién generado", (t) => {
  if (!PY) return t.skip("no hay intérprete de Python (python3 ni python) en el PATH");
  const raiz = repoRos(t);
  assert.equal(correrRosGraph(raiz).status, 0, "genera ros.json");
  const alDia = correrRosGraph(raiz, ["--check"]);
  assert.equal(alDia.status, 0, alDia.out);
  assert.match(alDia.out, /ros\.json al día/);

  writeFileSync(join(raiz, "openwiki", ".graph", "ros.json"), '{"version": 0}\n', "utf8");
  const viejo = correrRosGraph(raiz, ["--check"]);
  assert.equal(viejo.status, 1, "un ros.json desfasado sigue rompiendo el check");
  assert.match(viejo.out, /no coincide/);

  // Un ros.json vacío no cuenta como «todavía no existe».
  writeFileSync(join(raiz, "openwiki", ".graph", "ros.json"), "", "utf8");
  assert.equal(correrRosGraph(raiz, ["--check"]).status, 1, "un ros.json vacío también rompe el check");
});

test("g2 7 · ros_graph.py: el caso «todavía no existe» está en el código de --check (sin depender de Python en el PATH)", () => {
  const src = leer("plantillas/kit/tools/ros_graph.py");
  const principal = src.slice(src.indexOf("def main():"));
  const check = principal.slice(principal.indexOf('"--check"'), principal.indexOf("OUT.parent.mkdir"));
  assert.match(check, /OUT\.exists\(\)/);
  assert.match(check, /todavía no existe|aún no existe|no existe todavía/i);
  assert.doesNotMatch(check, /else\s+""/, "ya no se compara contra una cadena vacía cuando falta el archivo");
});

test("g2 7 · el PR del kit con --ros avisa de que falta generar openwiki/.graph/ros.json y con qué comando", async () => {
  const { instalarKitProyecto } = await moduloKit();
  const repo = crearRepo();
  try {
    const { ejecutar, estado } = crearEjecutor();
    await instalarKitProyecto({ ...OPC, dir: repo.semilla, ros: true }, { ejecutar });
    assert.equal(estado.cuerposPr.length, 1);
    const cuerpo = estado.cuerposPr[0];
    assert.match(cuerpo, /openwiki\/\.graph\/ros\.json/, "el PR nombra el archivo del grafo");
    assert.match(cuerpo, /python3 tools\/ros_graph\.py/, "el PR dice con qué comando se genera");
    assert.match(cuerpo, /ros_graph\.config\.json/, "el PR recuerda ajustar antes la configuración");
    assert.ok(!archivosEn(repo.bare, `refs/heads/${RAMA_KIT}`).includes("openwiki/.graph/ros.json"), "el kit no sube un ros.json generado a ciegas");
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

test("g2 7 (no regresión) · el PR del kit sin --ros no habla del grafo ROS", async () => {
  const { instalarKitProyecto } = await moduloKit();
  const repo = crearRepo();
  try {
    const { ejecutar, estado } = crearEjecutor();
    await instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar });
    assert.equal(estado.cuerposPr.length, 1);
    assert.doesNotMatch(estado.cuerposPr[0], /ros\.json|ros_graph/);
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

// ======================================================================
// 10 · Plantillas: `description:` entre comillas con el nombre del proyecto
// ======================================================================

/**
 * Lector mínimo y estricto del frontmatter (el repo no tiene un parser YAML entre sus dependencias). Solo claves de
 * primer nivel con valor en la misma línea, que es lo que usan las plantillas. Sigue a YAML en lo que aquí importa:
 * un escalar sin comillas no admite «: » (lo tomaría por un mapa anidado) y « #» abre un comentario.
 */
function parsearFrontmatter(texto) {
  const m = texto.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) throw new Error("falta el frontmatter");
  const datos = {};
  for (const linea of m[1].split("\n")) {
    if (!linea.trim() || /^[\s#-]/.test(linea)) continue;
    const mm = linea.match(/^([A-Za-z_][\w-]*):(?:[ \t]+(.*))?$/);
    if (!mm) throw new Error(`línea de frontmatter no válida: ${linea}`);
    let valor = (mm[2] ?? "").trim();
    if (valor.startsWith('"')) {
      const q = /^"((?:[^"\\]|\\.)*)"[ \t]*(?:#.*)?$/.exec(valor);
      if (!q) throw new Error(`comillas dobles sin cerrar en «${mm[1]}»`);
      valor = JSON.parse(`"${q[1]}"`);
    } else if (valor.startsWith("'")) {
      const q = /^'((?:[^']|'')*)'[ \t]*(?:#.*)?$/.exec(valor);
      if (!q) throw new Error(`comillas simples sin cerrar en «${mm[1]}»`);
      valor = q[1].replace(/''/g, "'");
    } else {
      if (/:(\s|$)/.test(valor)) throw new Error(`«${mm[1]}»: un valor sin comillas no puede llevar «: »`);
      const comentario = valor.search(/\s#/);
      if (comentario >= 0) valor = valor.slice(0, comentario).trimEnd();
    }
    datos[mm[1]] = valor;
  }
  return datos;
}

test("g2 10 (control) · el lector de frontmatter se comporta como YAML con «: » y « #» fuera de comillas", () => {
  assert.throws(() => parsearFrontmatter("---\ndescription: Wiki de UUV: software.\n---\n"), /sin comillas/);
  assert.equal(parsearFrontmatter("---\ndescription: Wiki de UUV #1.\n---\n").description, "Wiki de UUV");
  assert.equal(parsearFrontmatter('---\ndescription: "Wiki de UUV: software #1."\n---\n').description, "Wiki de UUV: software #1.");
  assert.equal(parsearFrontmatter("---\nname: generar-wiki\nestado: sin-auditar\n---\n").estado, "sin-auditar");
});

const NOMBRE_DIFICIL = "UUV: software #1";
const CON_NOMBRE_EN_DESCRIPTION = ["openwiki/index.md", "openwiki/INSTRUCTIONS.md", ".claude/skills/generar-wiki/SKILL.md"];

test("g2 10 · con --nombre «UUV: software #1» el frontmatter de las plantillas sigue siendo YAML válido y conserva el nombre entero", async () => {
  const { aplicarKitEnDir, parsearArgs } = await moduloKit();
  assert.equal(parsearArgs([REPO, "--nombre", NOMBRE_DIFICIL]).nombre, NOMBRE_DIFICIL, "el nombre es válido para la CLI");

  const res = aplicarKitEnDir(null, { id: "uuv", nombre: NOMBRE_DIFICIL, repo: REPO, rama: "main", ros: true, seco: true });
  const porRuta = new Map(res.acciones.map((a) => [a.ruta, a.contenido]));
  const conFrontmatter = [...porRuta.keys()].filter((r) => r.endsWith(".md") && porRuta.get(r).startsWith("---"));
  for (const rel of CON_NOMBRE_EN_DESCRIPTION) assert.ok(conFrontmatter.includes(rel), `falta ${rel} entre las plantillas con frontmatter`);

  const fallos = [];
  for (const rel of conFrontmatter) {
    let fm;
    try {
      fm = parsearFrontmatter(porRuta.get(rel));
    } catch (err) {
      fallos.push(`${rel}: ${err.message}`);
      continue;
    }
    if (!fm.description) fallos.push(`${rel}: sin description`);
    else if (CON_NOMBRE_EN_DESCRIPTION.includes(rel) && !fm.description.includes(NOMBRE_DIFICIL)) {
      fallos.push(`${rel}: la description perdió parte del nombre («${fm.description.slice(-40)}»)`);
    }
  }
  assert.deepEqual(fallos, []);
  assert.equal(parsearFrontmatter(porRuta.get("openwiki/index.md")).title, NOMBRE_DIFICIL);
});

test("g2 10 · en las plantillas, toda línea `description:` del frontmatter que lleva {{PROYECTO_NOMBRE}} va entre comillas dobles", () => {
  for (const rel of CON_NOMBRE_EN_DESCRIPTION) {
    const src = leer(`plantillas/kit/${rel}`);
    const fm = src.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? "";
    const linea = fm.split("\n").find((l) => l.startsWith("description:")) ?? "";
    assert.match(linea, /\{\{PROYECTO_NOMBRE\}\}/, `${rel}: la description nombra el proyecto`);
    assert.match(linea, /^description: "[^"]*"$/, `${rel}: description entre comillas dobles y sin comillas dentro`);
  }
});

// ======================================================================
// 11 · Guía de instalar la app y README: la descarga completa ya existe
// ======================================================================

const GUIA = "src/pages/guia/instalar-app.astro";
const LSC = "/leer-sin-conexion/";
const PROMESA = /otra versión|una versión (posterior|futura|nueva)|más adelante|cuando llegue|próximamente|pronto\b/i;

function seccionGuia(id) {
  const cuerpo = leer(GUIA).replace(/^---[\s\S]*?\n---\s*\n/, "");
  const parte = cuerpo.split(/(?=<h2\b)/).find((p) => new RegExp(`^<h2\\b[^>]*\\bid="${id}"`).test(p));
  assert.ok(parte, `falta la sección #${id} en ${GUIA}`);
  return parte;
}

test("g2 11 · la guía de instalar la app enlaza /leer-sin-conexion/ para la descarga completa y ya no la promete para después", () => {
  assert.ok(existe("src/pages/leer-sin-conexion.astro"), "la página de la descarga existe");
  const s = seccionGuia("sin-conexion");
  const enlace = s.match(/<a\b[^>]*href="\/leer-sin-conexion\/"[^>]*>([\s\S]*?)<\/a>/);
  assert.ok(enlace, `la sección «sin conexión» enlaza ${LSC}`);
  assert.doesNotMatch(enlace[0], /class="[^"]*\bbtn\b/, "enlace de texto, no botón");
  assert.ok(enlace[1].replace(/<[^>]+>/g, "").trim().length > 0, "el enlace lleva texto");
  assert.match(s, /descarg/i, "nombra la descarga");
  assert.doesNotMatch(s.replace(/<[^>]+>/g, " "), PROMESA, "sin promesas de versiones futuras");
});

test("g2 11 · README «App (PWA offline)»: la descarga completa apunta a `/leer-sin-conexion/` y deja de estar pendiente", () => {
  const r = leer("README.md");
  const i = r.search(/^## App \(PWA offline\)\s*$/m);
  assert.ok(i >= 0, "falta la sección «## App (PWA offline)»");
  const fin = r.indexOf("\n## ", i + 1);
  const s = r.slice(i, fin < 0 ? undefined : fin);
  const linea = s.split("\n").find((l) => /^- \*\*Descarga completa\*\*/.test(l));
  assert.ok(linea, "se conserva la viñeta «Descarga completa»");
  assert.match(linea, /`\/leer-sin-conexion\/`/, "nombra la página de la descarga");
  assert.doesNotMatch(s, PROMESA, "sin promesas de versiones futuras");
  assert.doesNotMatch(s, /queda para/i);
});

// ======================================================================
// 13 · Proyectos solo de hardware: sin pestañas ni enlaces de software
// ======================================================================

const BASE = "src/layouts/Base.astro";
const SIDENAV = "src/components/SideNav.astro";
const COMENTARIOS = "src/pages/[project]/comentarios.astro";
const dataMod = await import("../src/lib/data.ts").catch((err) => ({ __error: err }));

const TEMA = { accent: "#00aabb", deep: "#001122", warm: "#ffaa00" };
// Fixtures con la forma de ProjectData que usa projectNav.
const SOLO_HARDWARE = {
  id: "brazo",
  name: "Brazo Robótico",
  summary: "Solo mecánica y electrónica.",
  repo: "",
  soloHardware: true,
  theme: TEMA,
  disciplinas: { mecanica: { plantilla: "mecanica", editores: [] }, electronica: { plantilla: "electronica", editores: [] } },
  lastUpdate: null,
  pageList: [],
  diagramList: [],
  links: [],
  ros: null,
};
const CON_REPO = { ...SOLO_HARDWARE, id: "uuv", name: "UUV", repo: "vanttec/uuv_software", soloHardware: false, repoUrl: "https://github.com/vanttec/uuv_software" };

function projectNav(p) {
  assert.equal(typeof dataMod.projectNav, "function", `no se pudo cargar src/lib/data.ts → projectNav (${dataMod.__error?.message ?? ""})`);
  return dataMod.projectNav(p);
}

/** Evalúa la definición real de `pestanasSoftware` de Base.astro con un `project` y un `current` dados. */
function pestanasSoftwareDe(project, current) {
  const def = leer(BASE).match(/const pestanasSoftware = ([^;\n]*);/)?.[1];
  assert.ok(def, "Base.astro define `const pestanasSoftware = …;` en una línea");
  const esDisciplina = current === "electronica" || current === "mecanica";
  return Boolean(new Function("project", "current", "esDisciplina", `return (${def});`)(project, current, esDisciplina));
}

test("g2 13 · projectNav dice si el proyecto tiene software: false sin repo (solo hardware), true con repo", () => {
  assert.equal(projectNav(SOLO_HARDWARE).software, false, "solo hardware: sin software");
  assert.equal(projectNav({ ...SOLO_HARDWARE, soloHardware: undefined }).software, false, "repo vacío: sin software");
  assert.equal(projectNav({ ...SOLO_HARDWARE, repo: undefined }).software, false, "sin repo: sin software, igual que las rutas /software/ y /grafo/");
  assert.equal(projectNav(CON_REPO).software, true, "con repo: con software");
});

test("g2 13 · Base.astro no pinta las pestañas de software (Resumen, Grafo) en un proyecto solo de hardware", () => {
  const src = leer(BASE);
  assert.match(src, /software\?:\s*boolean/, "Props.project admite `software?: boolean`");
  assert.match(src, /\{project && pestanasSoftware\b[^{}\n]* && \(\s*<nav class="ptabs"/, "las pestañas siguen dependiendo de pestanasSoftware aunque otra vista las oculte");

  const hw = projectNav(SOLO_HARDWARE);
  // /<id>/auditoria/ llama a Base sin `current`; /<id>/comentarios/ con current="wiki".
  assert.equal(pestanasSoftwareDe(hw, undefined), false, "auditoría de un proyecto solo de hardware: sin pestañas");
  assert.equal(pestanasSoftwareDe(hw, "wiki"), false, "comentarios de un proyecto solo de hardware: sin pestañas");
  assert.equal(pestanasSoftwareDe(hw, "caratula"), false);
  assert.equal(pestanasSoftwareDe(hw, "mecanica"), false);
});

test("g2 13 (no regresión) · con repo las pestañas de software siguen en auditoría, wiki, resumen y grafo, y no en carátula ni disciplinas", () => {
  const sw = projectNav(CON_REPO);
  for (const current of [undefined, "wiki", "resumen", "grafo"]) assert.equal(pestanasSoftwareDe(sw, current), true, `current=${current}`);
  for (const current of ["caratula", "electronica", "mecanica"]) assert.equal(pestanasSoftwareDe(sw, current), false, `current=${current}`);
  // Quien llame a Base sin el dato (project sin `software`) conserva las pestañas.
  const { software: _omitido, ...sinDato } = sw;
  assert.equal(pestanasSoftwareDe(sinDato, "wiki"), true, "sin el dato se conserva el comportamiento anterior");
});

test("g2 13 · SideNav: Novedades, Grafo y Diagramas solo se enlazan si el proyecto tiene software, y comentarios.astro se lo dice", () => {
  const nav = leer(SIDENAV);
  assert.match(nav.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? "", /software\s*=\s*true/, "SideNav recibe `software` (por defecto true)");
  for (const destino of ["/novedades/", "/grafo/", "/software/#diagramas"]) {
    const lineas = nav.split("\n").filter((l) => l.includes("href=") && l.includes(`\${projectId}${destino}`));
    assert.ok(lineas.length >= 1, `SideNav conserva el enlace a ${destino}`);
    for (const l of lineas) assert.match(l, /\{\s*software\s*&&/, `el enlace a ${destino} va dentro de {software && …}`);
  }
  // Lo que también existe en un proyecto solo de hardware se sigue enlazando sin condición de software.
  const comentarios = nav.split("\n").find((l) => l.includes("href=") && l.includes("${projectId}/comentarios/")) ?? "";
  assert.ok(comentarios, "SideNav conserva «Comentarios abiertos»");
  assert.doesNotMatch(comentarios, /software\s*&&/);

  const pag = leer(COMENTARIOS);
  const uso = pag.match(/<SideNav\b[^>]*\/>/)?.[0] ?? "";
  assert.ok(uso, "comentarios.astro sigue usando SideNav");
  assert.match(uso, /\bsoftware=\{[^}]+\}/, "comentarios.astro pasa `software` a SideNav");
  assert.match(pag, /getStaticPaths\(\)\s*\{\s*return builtProjects\(\)\.map\(/, "la página de comentarios sigue existiendo para todos los proyectos");
});

// ======================================================================
// 14 · importar-notion: tope total mientras se descarga y escritura inmediata sin --zip
// ======================================================================

let notion = null;
let notionError = null;
try {
  notion = await import("../tools/importar-notion.mjs");
} catch (err) {
  notionError = err;
}
function fnNotion(nombre) {
  assert.ok(notion, `falta tools/importar-notion.mjs (${notionError?.message ?? "no cargado"})`);
  assert.equal(typeof notion[nombre], "function", `falta exportar ${nombre} en tools/importar-notion.mjs`);
  return notion[nombre];
}

const MB = 1024 * 1024;
const TOKEN_PRUEBA = "secret_TestTokenNoDebeFiltrarseNunca123456";
const ID_PAGINA = "88888888-8888-8888-8888-888888888888";
const TITULO = "Con Muchas Imagenes";
const PUBLICA = [{ address: "93.184.216.34", family: 4 }];
const AVISO_TOPE = "Se alcanzó el límite de 100 MB del archivo .zip; algunas imágenes quedaron con enlace externo.";

function rt(texto) {
  return {
    type: "text",
    plain_text: texto,
    href: null,
    annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: "default" },
    text: { content: texto, link: null },
  };
}
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const urlImagen = (i) => `https://imagenes.invalid/foto-${String(i).padStart(2, "0")}.png`;

/**
 * Página de Notion con `cuantas` imágenes externas de `tamano` bytes y un pedirImagenFn falso que no sale a la red.
 * Todas las respuestas comparten un mismo búfer de ceros (no se copian) y declaran su Content-Length.
 * `alPedir(n, url)` se llama al empezar cada petición.
 */
function montarImagenes({ cuantas, tamano, alPedir = () => {} }) {
  const cuerpo = new ArrayBuffer(tamano);
  const bloques = [
    { id: "p1", type: "paragraph", paragraph: { rich_text: [rt("Texto antes de las imágenes.")] } },
    ...Array.from({ length: cuantas }, (_, i) => ({ id: `i${i + 1}`, type: "image", image: { type: "external", external: { url: urlImagen(i + 1) }, caption: [rt("Foto")] } })),
    { id: "p2", type: "paragraph", paragraph: { rich_text: [rt("Texto después.")] } },
  ];
  const cuenta = { pedidas: [], leidas: 0, fugas: [] };
  const opciones = {
    paginas: [ID_PAGINA],
    token: TOKEN_PRUEBA,
    fetchFn: async (url) => {
      const u = String(url);
      if (u === `https://api.notion.com/v1/pages/${ID_PAGINA}`) {
        return json({ object: "page", id: ID_PAGINA, properties: { title: { id: "title", type: "title", title: [rt(TITULO)] } } });
      }
      if (u === `https://api.notion.com/v1/blocks/${ID_PAGINA}/children?page_size=100`) {
        return json({ object: "list", results: bloques, next_cursor: null, has_more: false });
      }
      if (u.startsWith("https://api.notion.com/")) return json({ object: "error", message: `No mockeado: ${u}` }, 404);
      cuenta.fugas.push(u);
      return new Response("no", { status: 500 });
    },
    resolverFn: async () => PUBLICA,
    pedirImagenFn: async (url) => {
      cuenta.pedidas.push(url);
      alPedir(cuenta.pedidas.length, url);
      const cabeceras = new Map([
        ["content-type", "image/png"],
        ["content-length", String(tamano)],
      ]);
      return {
        status: 200,
        ok: true,
        headers: { get: (n) => cabeceras.get(String(n).toLowerCase()) ?? null },
        arrayBuffer: async () => {
          cuenta.leidas++;
          return cuerpo;
        },
      };
    },
  };
  return { opciones, cuenta };
}

test("g2 14 · --zip con 15 imágenes de 9 MB: deja de descargar antes de pasar de 100 MB, avisa y el .zip sale con las que caben", { timeout: 180_000 }, async (t) => {
  const exportarNotion = fnNotion("exportarNotion");
  const LIMITES = notion.LIMITES;
  assert.equal(LIMITES.totalZip, 100 * MB, "el tope total del .zip sigue siendo 100 MB");
  const dir = mkdtempSync(join(tmpdir(), "g2-notion-zip-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const { opciones, cuenta } = montarImagenes({ cuantas: 15, tamano: 9 * MB });
  const rutaZip = join(dir, "notion.zip");
  const res = await exportarNotion({ ...opciones, rutaZip });

  assert.deepEqual(cuenta.fugas, [], "las imágenes no pasan por fetchFn");
  assert.equal(res.paginas.length, 1);
  // 11 × 9 MB = 99 MB caben; la número 12 pasaría de 100 MB.
  assert.equal(res.imagenes.length, 11, res.avisos.join("; "));
  assert.ok(cuenta.pedidas.length <= 12, `no se siguen pidiendo imágenes tras llegar al tope (se pidieron ${cuenta.pedidas.length})`);
  assert.ok(cuenta.leidas <= 11, `con Content-Length declarado no se lee el cuerpo de la que ya no cabe (se leyeron ${cuenta.leidas})`);
  const total = res.archivos.reduce((acc, a) => acc + a.bytes.length, 0);
  assert.ok(total <= LIMITES.totalZip, `lo que entra al .zip no pasa del tope (${total} bytes)`);
  assert.deepEqual(res.avisos, [AVISO_TOPE], "un solo aviso, el del tope total");

  const md = res.paginas[0].md;
  assert.equal((md.match(/!\[Foto\]\(imagenes\//g) ?? []).length, 11, "11 imágenes locales");
  for (let i = 12; i <= 15; i++) assert.ok(md.includes(`![Foto](${urlImagen(i)})`), `la imagen ${i} queda con su enlace externo`);
  assert.ok(md.includes("Texto antes de las imágenes.") && md.includes("Texto después."), "el texto de la página se conserva");

  assert.ok(res.zipBytes instanceof Uint8Array && res.zipBytes.length > 0, "se construye el .zip");
  assert.ok(existsSync(rutaZip), "y se escribe en disco");
});

test("g2 14 · --zip por la CLI con 15 imágenes de 9 MB: código 0, cuenta lo exportado y el aviso sale por stderr", { timeout: 180_000 }, async (t) => {
  const main = fnNotion("main");
  const dir = mkdtempSync(join(tmpdir(), "g2-notion-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { opciones, cuenta } = montarImagenes({ cuantas: 15, tamano: 9 * MB });
  const stdout = [];
  const stderr = [];
  const codigo = await main(["--pagina", ID_PAGINA, "--zip", join(dir, "notion.zip")], {
    env: { NOTION_TOKEN: TOKEN_PRUEBA },
    fetchFn: opciones.fetchFn,
    resolverFn: opciones.resolverFn,
    pedirImagenFn: opciones.pedirImagenFn,
    stdout: (s) => stdout.push(s),
    stderr: (s) => stderr.push(s),
  });
  assert.equal(codigo, 0, stderr.join("\n"));
  assert.match(stdout.join("\n"), /Exportadas 1 página\(s\) y 11 imagen\(es\)\./);
  assert.deepEqual(stderr, [`Aviso: ${AVISO_TOPE}`]);
  assert.ok(cuenta.pedidas.length <= 12);
  assert.ok(existsSync(join(dir, "notion.zip")));
});

test("g2 14 · sin --zip, cada imagen se escribe en --salida al descargarla (antes de pedir la siguiente) y no se guarda en memoria", { timeout: 60_000 }, async (t) => {
  const exportarNotion = fnNotion("exportarNotion");
  const dir = mkdtempSync(join(tmpdir(), "g2-notion-dir-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const TAMANO = 256 * 1024;
  const enDiscoAlPedir = [];
  const { opciones, cuenta } = montarImagenes({
    cuantas: 4,
    tamano: TAMANO,
    alPedir: (n) => {
      const anterior = join(dir, "imagenes", `foto-${String(n - 1).padStart(2, "0")}.png`);
      if (n > 1) enDiscoAlPedir.push(existsSync(anterior));
    },
  });
  const res = await exportarNotion({ ...opciones, salidaDir: dir });

  assert.equal(cuenta.pedidas.length, 4);
  assert.deepEqual(enDiscoAlPedir, [true, true, true], "al pedir cada imagen, la anterior ya está en disco");
  assert.deepEqual(res.avisos, [], "sin --zip no hay tope total ni avisos");
  assert.deepEqual(res.imagenes.map((i) => i.ruta), ["imagenes/foto-01.png", "imagenes/foto-02.png", "imagenes/foto-03.png", "imagenes/foto-04.png"]);
  for (const img of res.imagenes) {
    const destino = join(dir, ...img.ruta.split("/"));
    assert.ok(existsSync(destino), `${img.ruta} está en disco`);
    assert.equal(readFileSync(destino).length, TAMANO, `${img.ruta} conserva su tamaño`);
    assert.ok(res.escritos.some((e) => e === destino), `${img.ruta} figura en «escritos»`);
    assert.ok(!img.bytes || img.bytes.length === 0, `${img.ruta}: los bytes no se quedan en memoria`);
  }
  assert.ok(existsSync(join(dir, "con-muchas-imagenes.md")), "la página también se escribe");
  assert.equal((res.paginas[0].md.match(/!\[Foto\]\(imagenes\//g) ?? []).length, 4);
  assert.equal(res.zipBytes, null);
});

test("g2 14 · si una imagen no se puede escribir en --salida, avisa y la página conserva su enlace original, no uno local roto", { timeout: 60_000 }, async (t) => {
  const exportarNotion = fnNotion("exportarNotion");
  const dir = mkdtempSync(join(tmpdir(), "g2-notion-disco-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Un directorio donde iría foto-02.png: escribir ese archivo falla (EISDIR).
  mkdirSync(join(dir, "imagenes", "foto-02.png"), { recursive: true });
  const { opciones } = montarImagenes({ cuantas: 3, tamano: 1024 });
  const res = await exportarNotion({ ...opciones, salidaDir: dir });

  assert.deepEqual(res.imagenes.map((i) => i.ruta), ["imagenes/foto-01.png", "imagenes/foto-03.png"]);
  assert.equal(res.avisos.length, 1, res.avisos.join("; "));
  assert.match(res.avisos[0], /No se pudo guardar una imagen/);
  const md = res.paginas[0].md;
  assert.ok(md.includes(`![Foto](${urlImagen(2)})`), "la imagen que no se escribió queda con su enlace externo");
  assert.ok(!md.includes("imagenes/foto-02.png"), "y no con un enlace local a un archivo que no existe");
  assert.equal((md.match(/!\[Foto\]\(imagenes\//g) ?? []).length, 2);
  assert.ok(!res.escritos.some((e) => e.endsWith("foto-02.png")), "no figura en «escritos»");
});

test("g2 14 (no regresión) · en modo seco, sin --zip, no se escribe ninguna imagen y los bytes siguen en el resultado", async (t) => {
  const exportarNotion = fnNotion("exportarNotion");
  const dir = mkdtempSync(join(tmpdir(), "g2-notion-seco-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { opciones } = montarImagenes({ cuantas: 2, tamano: 1024 });
  const res = await exportarNotion({ ...opciones, salidaDir: dir, seco: true, descargarImagenes: true });
  assert.equal(res.imagenes.length, 2);
  assert.deepEqual(res.escritos, []);
  assert.equal(existsSync(join(dir, "imagenes")), false, "en seco no se toca el disco");
  for (const img of res.imagenes) assert.equal(img.bytes.length, 1024);
});
