// Lote R3 · Kit del proyecto (plantillas/kit/ y tools/kit-proyecto.mjs).
// Pruebas escritas en TDD: validan plantillas, parsing/seguridad de CLI, preservación de archivos,
// modo --seco y flujo git completo contra repos bare locales sin tocar red ni GitHub real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = fileURLToPath(new URL("../", import.meta.url));
const DIR_KIT = join(RAIZ, "plantillas", "kit");
const CLI = join(RAIZ, "tools", "kit-proyecto.mjs");

const modulo = () => import("../tools/kit-proyecto.mjs");

const ARCHIVOS_BASE_ESPERADOS = [
  ".claude/skills/actualizar-docs/SKILL.md",
  ".claude/skills/generar-wiki/SKILL.md",
  ".github/workflows/notify-docs-site.yml",
  ".github/workflows/wiki-claims.yml",
  "PROMPT-WIKI.md",
  "openwiki/COMPONENTES.md",
  "openwiki/INSTRUCTIONS.md",
  "openwiki/index.md",
  "tools/wiki_claims.py",
].sort();

const ARCHIVOS_ROS_ESPERADOS = [
  ".github/workflows/ros-graph.yml",
  "tools/ros_graph.config.json",
  "tools/ros_graph.py",
].sort();

const TODOS_LOS_ARCHIVOS_KIT = [...ARCHIVOS_BASE_ESPERADOS, ...ARCHIVOS_ROS_ESPERADOS].sort();

const PLACEHOLDERS_VALIDOS = new Set(["PROYECTO_ID", "PROYECTO_NOMBRE", "REPO", "RAMA"]);

function listarRelativos(dir, base = dir, out = []) {
  for (const nombre of readdirSync(dir)) {
    const ruta = join(dir, nombre);
    const st = statSync(ruta);
    if (st.isDirectory()) listarRelativos(ruta, base, out);
    else out.push(relative(base, ruta).split(sep).join("/"));
  }
  return out.sort();
}

function extraerFrontmatter(texto) {
  const m = texto.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  assert.ok(m, "debe iniciar con bloque frontmatter YAML cerrado con ---");
  const campos = {};
  for (const linea of m[1].split(/\r?\n/)) {
    assert.ok(!linea.includes("\t"), `frontmatter sin tabuladores: ${linea}`);
    if (!linea.trim() || linea.trim().startsWith("#")) continue;
    const kv = linea.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    assert.ok(kv, `línea YAML de frontmatter inválida: ${linea}`);
    const valor = kv[2].trim();
    if (valor.startsWith('"')) assert.ok(valor.endsWith('"') && valor.length >= 2, `comillas sin cerrar: ${linea}`);
    if (valor.startsWith("'")) assert.ok(valor.endsWith("'") && valor.length >= 2, `comillas sin cerrar: ${linea}`);
    campos[kv[1]] = valor.replace(/^["']|["']$/g, "");
  }
  return campos;
}

function validarSintaxisWorkflowYaml(texto, ruta) {
  const lineas = texto.split(/\r?\n/);
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    assert.ok(!l.includes("\t"), `${ruta}:${i + 1} no debe contener tabuladores`);
    if (!l.trim() || l.trim().startsWith("#")) continue;
    const sangria = l.match(/^ */)[0].length;
    assert.equal(sangria % 2, 0, `${ruta}:${i + 1} sangría múltiplo de 2`);
    const abreExpr = (l.match(/\$\{\{/g) ?? []).length;
    const cierraExpr = (l.match(/\}\}/g) ?? []).length;
    assert.ok(cierraExpr >= abreExpr, `${ruta}:${i + 1} expresión \${{ sin cerrar`);
  }
  assert.match(texto, /^name:\s+\S+/m, `${ruta} requiere name:`);
  assert.match(texto, /^on:/m, `${ruta} requiere on:`);
  assert.match(texto, /^permissions:\s*\r?\n\s+contents:\s*read/m, `${ruta} requiere permissions contents: read`);
  assert.match(texto, /^jobs:\s*\r?\n\s+[a-zA-Z0-9_-]+:/m, `${ruta} requiere jobs:`);
}

function placeholdersNoActions(texto) {
  // Ignora expresiones de GitHub Actions `${{ ... }}` y detecta cualquier `{{...}}`.
  const sinActions = texto.replace(/\$\{\{[\s\S]*?\}\}/g, "");
  return [...sinActions.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1]);
}

function encontrarPython() {
  for (const bin of ["python3", "python"]) {
    const res = spawnSync(bin, ["--version"], { encoding: "utf8" });
    if (res.status === 0) return bin;
  }
  return null;
}

function gitLocal(args, opts = {}) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...opts,
  });
}

function crearRepoBareConSemilla({ rama = "main", archivosExtra = {} } = {}) {
  const base = mkdtempSync(join(tmpdir(), "r3-kit-git-"));
  const bare = join(base, "remoto.git");
  const semilla = join(base, "semilla");
  gitLocal(["init", "--bare", "--initial-branch", rama, bare]);
  gitLocal(["clone", bare, semilla]);
  gitLocal(["-C", semilla, "config", "user.name", "Prueba Kit"]);
  gitLocal(["-C", semilla, "config", "user.email", "prueba@vanttec.local"]);
  gitLocal(["-C", semilla, "checkout", "-B", rama]);
  writeFileSync(join(semilla, "README.md"), "# Proyecto de prueba\n", "utf8");
  for (const [rel, contenido] of Object.entries(archivosExtra)) {
    const destino = join(semilla, rel);
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, contenido, "utf8");
  }
  gitLocal(["-C", semilla, "add", "."]);
  gitLocal(["-C", semilla, "commit", "-m", "chore: commit inicial"]);
  gitLocal(["-C", semilla, "push", "-u", "origin", rama]);
  // Asegurar que HEAD del repo bare apunta a la rama inicial esperada.
  gitLocal(["-C", bare, "symbolic-ref", "HEAD", `refs/heads/${rama}`]);
  return {
    base,
    bare,
    semilla,
    shaInicial: gitLocal(["-C", bare, "rev-parse", `refs/heads/${rama}`]).trim(),
  };
}

// ---------- A. Plantillas en plantillas/kit/ ----------

test("plantillas/kit/: contiene exactamente los 11 archivos esperados y ningún rastro de vercel/upstash", () => {
  assert.ok(existsSync(DIR_KIT), "debe existir plantillas/kit/");
  const reales = listarRelativos(DIR_KIT);
  assert.deepEqual(reales, TODOS_LOS_ARCHIVOS_KIT);
  for (const rel of reales) {
    const texto = readFileSync(join(DIR_KIT, rel), "utf8");
    assert.doesNotMatch(texto, /vercel|upstash/i, `${rel} no debe mencionar vercel ni upstash`);
    for (const ph of placeholdersNoActions(texto)) {
      assert.ok(PLACEHOLDERS_VALIDOS.has(ph), `${rel} usa un placeholder desconocido: {{${ph}}}`);
    }
  }
});

test("plantillas/kit/: frontmatter, workflows YAML, JSON y Python válidos (y cero placeholders sin resolver tras renderizar)", async () => {
  const { renderizarPlantilla } = await modulo();
  const vars = {
    id: "roboat-2026",
    nombre: "Roboat Autonomous",
    repo: "vanttec/roboat-core",
    rama: "release/v2",
  };

  for (const rel of TODOS_LOS_ARCHIVOS_KIT) {
    const crudo = readFileSync(join(DIR_KIT, rel), "utf8");
    const renderizado = renderizarPlantilla(crudo, vars);
    assert.deepEqual(placeholdersNoActions(renderizado), [], `${rel} dejó placeholders sin resolver`);

    if (rel === "openwiki/index.md" || rel === "openwiki/INSTRUCTIONS.md") {
      const fm = extraerFrontmatter(renderizado);
      assert.ok(fm.title, `${rel} requiere title`);
      assert.ok(fm.type, `${rel} requiere type`);
      assert.ok(fm.description, `${rel} requiere description`);
      assert.equal(fm.estado, "sin-auditar", `${rel} debe iniciar con estado sin-auditar`);
    }

    if (rel.endsWith("SKILL.md")) {
      const fm = extraerFrontmatter(renderizado);
      assert.ok(fm.name, `${rel} requiere name`);
      assert.ok(fm.description, `${rel} requiere description`);
      assert.ok(fm["argument-hint"], `${rel} requiere argument-hint`);
    }

    if (rel.endsWith(".yml")) {
      validarSintaxisWorkflowYaml(renderizado, rel);
    }

    if (rel.endsWith(".json")) {
      const parsed = JSON.parse(renderizado);
      assert.ok(parsed && typeof parsed === "object", `${rel} debe ser JSON válido`);
      assert.match(parsed._doc, /Roboat Autonomous \(roboat-2026\)/);
    }
  }

  const py = encontrarPython();
  if (py) {
    for (const pyRel of ["tools/wiki_claims.py", "tools/ros_graph.py"]) {
      const res = spawnSync(
        py,
        ["-c", "import ast, sys; ast.parse(open(sys.argv[1], encoding='utf-8').read())", join(DIR_KIT, pyRel)],
        { encoding: "utf8" }
      );
      assert.equal(res.status, 0, `${pyRel} tiene sintaxis Python inválida: ${res.stderr}`);
    }
  }
});

test("plantillas/kit/: PROMPT-WIKI.md y generar-wiki cubren openwiki/importado/, sin-auditar y wiki_claims.py", () => {
  const promptWiki = readFileSync(join(DIR_KIT, "PROMPT-WIKI.md"), "utf8");
  const skillWiki = readFileSync(join(DIR_KIT, ".claude/skills/generar-wiki/SKILL.md"), "utf8");
  for (const [nombre, texto] of [
    ["PROMPT-WIKI.md", promptWiki],
    ["generar-wiki/SKILL.md", skillWiki],
  ]) {
    assert.match(texto, /openwiki\/importado\//, `${nombre} debe respaldar docs previos en openwiki/importado/`);
    assert.match(texto, /estado:\s*sin-auditar/, `${nombre} debe marcar estado: sin-auditar`);
    assert.match(texto, /wiki_claims\.py/, `${nombre} debe validar con wiki_claims.py`);
  }
});

// ---------- B. parsearArgs y validación de seguridad ----------

test("parsearArgs: interpreta argumentos obligatorios y opcionales correctamente", async () => {
  const { parsearArgs } = await modulo();

  const minimo = parsearArgs(["vanttec/uuv_software", "--id", "uuv"]);
  assert.deepEqual(minimo, {
    ayuda: false,
    repo: "vanttec/uuv_software",
    id: "uuv",
    nombre: "uuv",
    rama: null,
    ros: false,
    seco: false,
    forzar: false,
    dir: null,
  });

  const completo = parsearArgs([
    "vanttec/usv_software",
    "--id=usv-2026",
    "--nombre",
    "USV VantTec",
    "--rama",
    "develop",
    "--ros",
    "--seco",
    "--forzar",
    "--dir",
    "/tmp/usv-clon",
  ]);
  assert.deepEqual(completo, {
    ayuda: false,
    repo: "vanttec/usv_software",
    id: "usv-2026",
    nombre: "USV VantTec",
    rama: "develop",
    ros: true,
    seco: true,
    forzar: true,
    dir: "/tmp/usv-clon",
  });
});

test("parsearArgs: infiere --id desde el repo cuando se omite y falla si el inferido es inválido o reservado", async () => {
  const { parsearArgs } = await modulo();

  assert.equal(parsearArgs(["vanttec/mi-submarino"]).id, "mi-submarino");
  assert.equal(parsearArgs(["vanttec/uuv_software"]).id, "uuv-software");
  assert.throws(() => parsearArgs(["vanttec/admin"]), /--id|reservado/i);
  assert.throws(() => parsearArgs(["vanttec/___"]), /--id/i);
  assert.throws(() => parsearArgs(["vanttec/" + "a".repeat(70)]), /--id/i);
});

test("parsearArgs: --help / -h solicita ayuda", async () => {
  const { parsearArgs } = await modulo();
  assert.equal(parsearArgs(["--help"]).ayuda, true);
  assert.equal(parsearArgs(["-h"]).ayuda, true);
});

test("parsearArgs: rechaza repositorios, ids, ramas, nombres o flags con traversal/inyección", async () => {
  const { parsearArgs, instalarKitProyecto } = await modulo();

  for (const repoMalo of [
    "",
    "solo-nombre",
    "a/b/c",
    "../otro/repo",
    "owner/../repo",
    "./repo",
    "owner/.",
    "owner/-repo",
    "owner/repo;rm -rf /",
    "owner/repo$(id)",
    "owner/repo\n",
    "owner\\repo",
  ]) {
    assert.throws(() => parsearArgs([repoMalo, "--id", "uuv"]), /repositorio/i, `repo inválido: ${JSON.stringify(repoMalo)}`);
  }
  assert.throws(() => parsearArgs(["-owner/repo", "--id", "uuv"]), /repositorio|desconocida/i);
  await assert.rejects(() => instalarKitProyecto({ repo: "-owner/repo", id: "uuv" }), /repositorio/i);

  for (const idMalo of [
    "",
    "../uuv",
    "UUV",
    "uuv_1",
    "-uuv",
    "uuv;id",
    "uuv\nx",
    "a".repeat(65),
    "admin",
    "acerca",
    "guia",
    "auth",
    "api",
    "pagefind",
    "_astro",
    "vendor",
    "excalidraw",
    "404",
  ]) {
    assert.throws(() => parsearArgs(["vanttec/uuv", "--id", idMalo]), /identificador|reservado/i, `id inválido: ${JSON.stringify(idMalo)}`);
  }

  for (const ramaMala of [
    "",
    "../main",
    "a..b",
    "a//b",
    "/main",
    "main/",
    "-main",
    "main.lock",
    "main@{0}",
    "main;rm",
    "main$(id)",
    "main\n",
    "docs/kit-portal",
  ]) {
    assert.throws(() => parsearArgs(["vanttec/uuv", "--id", "uuv", "--rama", ramaMala]), /rama/i, `rama inválida: ${JSON.stringify(ramaMala)}`);
  }

  for (const nombreMalo of ["", "   ", "a\nb", 'Proyecto "X"', "a\\b", "x".repeat(101)]) {
    assert.throws(() => parsearArgs(["vanttec/uuv", "--id", "uuv", "--nombre", nombreMalo]), /nombre/i, `nombre inválido: ${JSON.stringify(nombreMalo)}`);
  }

  assert.throws(() => parsearArgs([]), /repositorio/i);
  assert.throws(() => parsearArgs(["vanttec/a", "vanttec/b", "--id", "a"]), /repositorio|argumento/i);
  assert.throws(() => parsearArgs(["vanttec/a", "--id"]), /valor/i);
  assert.throws(() => parsearArgs(["vanttec/a", "--id", "a", "--desconocida"]), /desconocida/i);
  assert.throws(() => parsearArgs(["vanttec/a", "--id", "a", "--id", "b"]), /repetida/i);
});

test("parsearArgs: rechaza tokens en CLI y nunca repite secretos en mensajes de error", async () => {
  const { parsearArgs } = await modulo();
  const tokenFalso = "ghp_" + "AbCdEfGhIj1234567890";
  const patFalso = "github_pat_" + "SecretTokenExample99";

  for (const args of [
    ["vanttec/uuv", "--id", "uuv", "--token", tokenFalso],
    ["vanttec/uuv", "--id", "uuv", `--token=${tokenFalso}`],
    ["vanttec/uuv", "--id", "uuv", "--gh-token", patFalso],
    ["vanttec/uuv", "--id", tokenFalso],
  ]) {
    let error = null;
    try {
      parsearArgs(args);
    } catch (e) {
      error = e;
    }
    assert.ok(error, `debió rechazar: ${args.join(" ")}`);
    assert.ok(!error.message.includes(tokenFalso), "no debe imprimir ghp_ en el error");
    assert.ok(!error.message.includes(patFalso), "no debe imprimir github_pat_ en el error");
  }
});

test("parsearArgs: un token del portal (vts_ o cualquier otro vt?_) se rechaza como token y no se repite", async () => {
  const { parsearArgs } = await modulo();
  for (const prefijo of ["vts_", "vtx_", "vtq_"]) {
    const token = prefijo + "AbCdEf_-1234567890";
    for (const args of [
      ["vanttec/uuv", "--id", token],
      ["vanttec/uuv", "--id", "uuv", "--nombre", `Mi ${token}`],
      ["vanttec/uuv", "--id", "uuv", `--${token}`],
    ]) {
      assert.throws(
        () => parsearArgs(args),
        (e) => /No se aceptan tokens/.test(e.message) && !e.message.includes(token) && !e.message.includes(token.slice(4)),
        `${prefijo}: ${args.slice(-1)[0].slice(0, 8)}…`,
      );
    }
  }
});

// ---------- C. archivosDelKit, renderizarPlantilla y aplicarKitEnDir ----------

test("archivosDelKit: sin --ros omite archivos ROS y con --ros los incluye", async () => {
  const { archivosDelKit } = await modulo();
  const sinRos = archivosDelKit({ ros: false }).slice().sort();
  const conRos = archivosDelKit({ ros: true }).slice().sort();

  assert.deepEqual(sinRos, ARCHIVOS_BASE_ESPERADOS);
  for (const r of ARCHIVOS_ROS_ESPERADOS) {
    assert.ok(!sinRos.includes(r), `sin --ros no debe incluir ${r}`);
    assert.ok(conRos.includes(r), `con --ros debe incluir ${r}`);
  }
  assert.deepEqual(conRos, TODOS_LOS_ARCHIVOS_KIT);
});

test("renderizarPlantilla: sustituye en una sola pasada sin re-expansión y respeta ${{ ... }}", async () => {
  const { renderizarPlantilla } = await modulo();
  const entrada = "ID={{PROYECTO_ID}} NOMBRE={{PROYECTO_NOMBRE}} REPO={{REPO}} RAMA={{RAMA}} ENV=${{ secrets.DOCS_SITE_DISPATCH_TOKEN }}";
  const salida = renderizarPlantilla(entrada, {
    id: "uuv",
    nombre: "Proyecto {{RAMA}}",
    repo: "vanttec/uuv",
    rama: "main",
  });
  assert.equal(
    salida,
    "ID=uuv NOMBRE=Proyecto {{RAMA}} REPO=vanttec/uuv RAMA=main ENV=${{ secrets.DOCS_SITE_DISPATCH_TOKEN }}"
  );
});

test("aplicarKitEnDir: preserva archivos preexistentes no vacíos sin --forzar, rellena vacíos y sobrescribe con --forzar", async () => {
  const { aplicarKitEnDir } = await modulo();
  const dir = mkdtempSync(join(tmpdir(), "r3-kit-dir-"));
  try {
    mkdirSync(join(dir, "openwiki"), { recursive: true });
    writeFileSync(join(dir, "openwiki", "index.md"), "# Wiki propia del equipo\n", "utf8");
    writeFileSync(join(dir, "openwiki", "INSTRUCTIONS.md"), "   \n", "utf8");

    const r1 = aplicarKitEnDir(dir, {
      id: "asv",
      nombre: "ASV VantTec",
      repo: "vanttec/asv",
      rama: "main",
      ros: false,
      forzar: false,
    });

    assert.equal(readFileSync(join(dir, "openwiki", "index.md"), "utf8"), "# Wiki propia del equipo\n");
    assert.match(readFileSync(join(dir, "openwiki", "INSTRUCTIONS.md"), "utf8"), /ASV VantTec/);
    assert.ok(r1.omitidos.includes("openwiki/index.md"));
    assert.ok(r1.creados.includes("openwiki/INSTRUCTIONS.md"));
    assert.ok(!existsSync(join(dir, "tools", "ros_graph.py")), "sin ros no crea ros_graph.py");
    assert.ok(existsSync(join(dir, "tools", "wiki_claims.py")));
    assert.ok(existsSync(join(dir, "PROMPT-WIKI.md")));

    const r2 = aplicarKitEnDir(dir, {
      id: "asv",
      nombre: "ASV VantTec",
      repo: "vanttec/asv",
      rama: "main",
      ros: true,
      forzar: true,
    });

    assert.ok(r2.sobrescritos.includes("openwiki/index.md"));
    assert.match(readFileSync(join(dir, "openwiki", "index.md"), "utf8"), /ASV VantTec/);
    assert.ok(existsSync(join(dir, "tools", "ros_graph.py")));
    assert.ok(existsSync(join(dir, "tools", "ros_graph.config.json")));
    assert.ok(existsSync(join(dir, ".github", "workflows", "ros-graph.yml")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("aplicarKitEnDir: en modo seco no modifica disco; rechaza symlinks en destino", async (t) => {
  const { aplicarKitEnDir } = await modulo();
  const dir = mkdtempSync(join(tmpdir(), "r3-kit-seco-"));
  const fuera = mkdtempSync(join(tmpdir(), "r3-kit-fuera-"));
  try {
    const resSeco = aplicarKitEnDir(dir, {
      id: "usv",
      nombre: "USV",
      repo: "vanttec/usv",
      rama: "main",
      ros: false,
      seco: true,
    });
    assert.deepEqual(resSeco.creados.slice().sort(), ARCHIVOS_BASE_ESPERADOS);
    assert.deepEqual(readdirSync(dir), [], "modo seco no debe escribir en disco");

    try {
      symlinkSync(fuera, join(dir, "openwiki"), "junction");
    } catch (err) {
      if (err && (err.code === "EPERM" || err.code === "EACCES")) {
        t.skip(`el sistema no permite symlinks (${err.code})`);
        return;
      }
      throw err;
    }

    assert.throws(
      () =>
        aplicarKitEnDir(dir, {
          id: "usv",
          nombre: "USV",
          repo: "vanttec/usv",
          rama: "main",
        }),
      /simbólico|symlink/i
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(fuera, { recursive: true, force: true });
  }
});

// ---------- D. Flujo completo en instalarKitProyecto ----------

test("instalarKitProyecto --seco: no ejecuta push ni gh pr create y con --dir detecta rama sin modificar working tree", async () => {
  const { instalarKitProyecto } = await modulo();
  const { base, semilla } = crearRepoBareConSemilla({
    rama: "master",
    archivosExtra: { "PROMPT-WIKI.md": "# Prompt propio\n" },
  });
  try {
    const llamadas = [];
    const ejecutorLectura = (cmd, args, opts) => {
      llamadas.push([cmd, args]);
      assert.equal(cmd, "git", "en --seco no debe llamar gh");
      assert.ok(!args.includes("push") && !args.includes("commit"), `no debe mutar en --seco: ${args.join(" ")}`);
      return gitLocal(args, opts);
    };

    const resConDir = await instalarKitProyecto(
      { repo: "vanttec/drone", id: "drone", dir: semilla, seco: true },
      { ejecutar: ejecutorLectura }
    );
    assert.equal(resConDir.seco, true);
    assert.equal(resConDir.rama, "master");
    assert.equal(resConDir.prUrl, null);
    assert.ok(resConDir.omitidos.includes("PROMPT-WIKI.md"));
    assert.equal(readFileSync(join(semilla, "PROMPT-WIKI.md"), "utf8"), "# Prompt propio\n");
    assert.equal(existsSync(join(semilla, "openwiki", "index.md")), false, "--seco no crea archivos");

    const llamadasSinDir = [];
    const resSinDir = await instalarKitProyecto(
      { repo: "vanttec/drone", id: "drone", seco: true, ros: true },
      {
        ejecutar: (cmd, args) => {
          llamadasSinDir.push([cmd, args]);
          throw new Error("no debería invocar comandos externos en --seco sin --dir");
        },
      }
    );
    assert.equal(resSinDir.seco, true);
    assert.equal(resSinDir.rama, "main");
    assert.deepEqual(llamadasSinDir, []);
    assert.deepEqual(resSinDir.creados.slice().sort(), TODOS_LOS_ARCHIVOS_KIT);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("instalarKitProyecto flujo git real (sin --dir): clona, crea rama docs/kit-portal, nunca empuja a la rama base, abre PR y limpia tmpdir", async () => {
  const { instalarKitProyecto } = await modulo();
  const { base, bare, shaInicial } = crearRepoBareConSemilla({ rama: "master" });
  const comandos = [];
  let dirClonObservado = null;
  let prArgs = null;

  try {
    const res = await instalarKitProyecto(
      {
        repo: "vanttec/roboat",
        id: "roboat",
        nombre: "Roboat 2026",
        ros: true,
      },
      {
        ejecutar: (cmd, args, opts) => {
          comandos.push({ cmd, args, cwd: opts?.cwd });
          if (cmd === "gh" && args[0] === "repo" && args[1] === "clone") {
            const destino = args[3];
            dirClonObservado = destino;
            gitLocal(["clone", bare, destino]);
            gitLocal(["-C", destino, "config", "user.name", "Prueba Kit"]);
            gitLocal(["-C", destino, "config", "user.email", "prueba@vanttec.local"]);
            return "";
          }
          if (cmd === "gh" && args[0] === "pr" && args[1] === "create") {
            prArgs = args;
            return "https://github.com/vanttec/roboat/pull/42\n";
          }
          assert.equal(cmd, "git");
          return gitLocal(args, opts);
        },
      }
    );

    assert.equal(res.seco, false);
    assert.equal(res.rama, "master");
    assert.equal(res.ramaKit, "docs/kit-portal");
    assert.equal(res.prUrl, "https://github.com/vanttec/roboat/pull/42");
    assert.ok(dirClonObservado, "debió clonar a un directorio temporal");
    assert.equal(existsSync(dirClonObservado), false, "el directorio temporal debe limpiarse en finally");

    // Verificar que la rama base (master) NO cambió en el repo bare.
    const shaMasterDespues = gitLocal(["-C", bare, "rev-parse", "refs/heads/master"]).trim();
    assert.equal(shaMasterDespues, shaInicial, "jamás debe empujar a la rama base");

    // Verificar contenido en la rama remota docs/kit-portal.
    const archivosRamaKit = gitLocal(["-C", bare, "ls-tree", "-r", "--name-only", "refs/heads/docs/kit-portal"])
      .trim()
      .split(/\r?\n/)
      .sort();
    assert.deepEqual(archivosRamaKit, ["README.md", ...TODOS_LOS_ARCHIVOS_KIT].sort());

    const indexEnGit = gitLocal(["-C", bare, "show", "refs/heads/docs/kit-portal:openwiki/index.md"]);
    assert.match(indexEnGit, /Roboat 2026/);
    assert.match(indexEnGit, /vanttec\/roboat/);
    assert.match(indexEnGit, /rama `master`/);
    assert.deepEqual(placeholdersNoActions(indexEnGit), []);

    // Verificar argumentos exactos de gh pr create.
    assert.ok(prArgs);
    assert.equal(prArgs[prArgs.indexOf("--base") + 1], "master");
    assert.equal(prArgs[prArgs.indexOf("--head") + 1], "docs/kit-portal");
    assert.equal(prArgs[prArgs.indexOf("--repo") + 1], "vanttec/roboat");
    const cuerpoPr = prArgs[prArgs.indexOf("--body") + 1];
    assert.match(cuerpoPr, /DOCS_SITE_DISPATCH_TOKEN/);
    assert.match(cuerpoPr, /\/generar-wiki/);
    assert.match(cuerpoPr, /PROMPT-WIKI\.md/);

    // Verificar que todos los push apuntaron a docs/kit-portal.
    const pushes = comandos.filter((c) => c.cmd === "git" && c.args.includes("push"));
    assert.equal(pushes.length, 1);
    assert.ok(pushes[0].args.includes("docs/kit-portal"));
    assert.ok(!pushes[0].args.includes("master"));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("instalarKitProyecto: limpia tmpdir aunque falle gh pr create y con --dir respeta archivos existentes sin --forzar", async () => {
  const { instalarKitProyecto } = await modulo();

  // 1) Error en gh pr create limpia el temporal en finally.
  const repo1 = crearRepoBareConSemilla({ rama: "main" });
  let tmpClon = null;
  try {
    await assert.rejects(
      () =>
        instalarKitProyecto(
          { repo: "vanttec/fallo", id: "fallo" },
          {
            ejecutar: (cmd, args, opts) => {
              if (cmd === "gh" && args[0] === "repo" && args[1] === "clone") {
                tmpClon = args[3];
                gitLocal(["clone", repo1.bare, tmpClon]);
                gitLocal(["-C", tmpClon, "config", "user.name", "Prueba Kit"]);
                gitLocal(["-C", tmpClon, "config", "user.email", "prueba@vanttec.local"]);
                return "";
              }
              if (cmd === "gh" && args[0] === "pr" && args[1] === "create") {
                throw new Error("fallo simulado al abrir PR");
              }
              return gitLocal(args, opts);
            },
          }
        ),
      /fallo simulado/
    );
    assert.ok(tmpClon);
    assert.equal(existsSync(tmpClon), false, "el directorio temporal debe borrarse incluso si falla el PR");
  } finally {
    rmSync(repo1.base, { recursive: true, force: true });
  }

  // 2) Con --dir local existente, respeta archivo no vacío sin --forzar y conserva --dir.
  const repo2 = crearRepoBareConSemilla({
    rama: "main",
    archivosExtra: { "openwiki/index.md": "# Portada existente\n" },
  });
  try {
    const res = await instalarKitProyecto(
      { repo: "vanttec/local", id: "local", dir: repo2.semilla, ros: false, forzar: false },
      {
        ejecutar: (cmd, args, opts) => {
          // El origin real del clon es el bare local; se contesta la URL que tendría un clon de GitHub (cr83 #11).
          if (cmd === "git" && args.includes("remote") && args.includes("get-url")) {
            return "git@github.com:vanttec/local.git\n";
          }
          if (cmd === "gh" && args[0] === "pr" && args[1] === "create") {
            return "https://github.com/vanttec/local/pull/9\n";
          }
          assert.equal(cmd, "git");
          return gitLocal(args, opts);
        },
      }
    );
    assert.equal(existsSync(repo2.semilla), true, "--dir del usuario nunca se borra");
    assert.ok(res.omitidos.includes("openwiki/index.md"));
    const contenidoEnBare = gitLocal(["-C", repo2.bare, "show", "refs/heads/docs/kit-portal:openwiki/index.md"]);
    assert.equal(contenidoEnBare, "# Portada existente\n");
    assert.throws(
      () => gitLocal(["-C", repo2.bare, "show", "refs/heads/docs/kit-portal:tools/ros_graph.py"]),
      "sin --ros no debe subir ros_graph.py"
    );
  } finally {
    rmSync(repo2.base, { recursive: true, force: true });
  }
});

test("instalarKitProyecto: si todos los archivos ya existen iguales o protegidos, no intenta commit ni push ni PR", async () => {
  const { instalarKitProyecto } = await modulo();
  const repo = crearRepoBareConSemilla({ rama: "main" });
  try {
    let pushes = 0;
    let prs = 0;
    let prAbierto = null;
    const ejecutor = (cmd, args, opts) => {
      // El origin real del clon es el bare local; se contesta la URL que tendría un clon de GitHub (cr83 #11).
      if (cmd === "git" && args.includes("remote") && args.includes("get-url")) return "https://github.com/vanttec/x.git\n";
      if (cmd === "git" && args.includes("push")) pushes++;
      // Consultar si el PR ya existe no es abrir uno (cr83 #12): solo cuenta gh pr create.
      if (cmd === "gh" && args[0] === "pr" && args[1] === "list") return JSON.stringify(prAbierto ? [{ url: prAbierto }] : []);
      if (cmd === "gh" && args[0] === "pr") prs++;
      if (cmd === "gh" && args[0] === "pr" && args[1] === "create") {
        prAbierto = "https://github.com/vanttec/x/pull/1";
        return `${prAbierto}\n`;
      }
      return gitLocal(args, opts);
    };

    // Primera corrida crea los 8 archivos en docs/kit-portal.
    const r1 = await instalarKitProyecto({ repo: "vanttec/x", id: "x", dir: repo.semilla }, { ejecutar: ejecutor });
    assert.equal(pushes, 1);
    assert.equal(prs, 1);
    assert.equal(r1.sinCambiosRepo, false);

    // Segunda corrida sin cambios ni --forzar no debe volver a commitear ni abrir PR.
    const r2 = await instalarKitProyecto({ repo: "vanttec/x", id: "x", dir: repo.semilla }, { ejecutar: ejecutor });
    assert.equal(pushes, 1, "no debe hacer push si no hubo cambios");
    assert.equal(prs, 1, "no debe crear PR si no hubo cambios");
    assert.equal(r2.sinCambiosRepo, true);
    // prUrl en este caso pasa a ser la URL del PR ya abierto (cr83 #12); lo fija tests/cr83-kit.test.mjs.
    assert.equal(r2.prUrl, "https://github.com/vanttec/x/pull/1");
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

// ---------- E. Seguridad de código fuente y CLI real ----------

test("tools/kit-proyecto.mjs: sin shell, sin tokens ni process.env de tokens, sin vercel/upstash", () => {
  const src = readFileSync(CLI, "utf8");
  assert.doesNotMatch(src, /vercel|upstash/i);
  assert.doesNotMatch(src, /\bexec\s*\(|\bexecSync\s*\(/, "no usar exec/execSync con shell");
  assert.doesNotMatch(src, /shell\s*:\s*true/, "nunca shell: true");
  assert.doesNotMatch(src, /\b(DOCS_GITHUB_TOKEN|GH_TOKEN|GITHUB_TOKEN)\b/, "no leer ni manipular tokens");
  assert.match(src, /execFileSync/);
});

test("CLI: --help, --seco y errores limpios sin traza ni secretos", () => {
  const ayuda = spawnSync(process.execPath, [CLI, "--help"], { cwd: RAIZ, encoding: "utf8" });
  assert.equal(ayuda.status, 0, ayuda.stderr);
  assert.match(ayuda.stdout, /--id/);
  assert.match(ayuda.stdout, /--ros/);
  assert.match(ayuda.stdout, /--seco/);

  const seco = spawnSync(process.execPath, [CLI, "vanttec/uuv_software", "--id", "uuv", "--seco"], {
    cwd: RAIZ,
    encoding: "utf8",
  });
  assert.equal(seco.status, 0, seco.stderr);
  assert.match(seco.stdout, /docs\/kit-portal/);
  assert.match(seco.stdout, /openwiki\/index\.md/);
  assert.doesNotMatch(seco.stdout, /ros_graph\.py/);

  const secreto = "ghp_" + "SecretCliValue987654";
  const malo = spawnSync(process.execPath, [CLI, "vanttec/uuv", "--id", "uuv", "--token", secreto], {
    cwd: RAIZ,
    encoding: "utf8",
  });
  assert.equal(malo.status, 1);
  assert.doesNotMatch(malo.stdout + malo.stderr, new RegExp(secreto));
  assert.doesNotMatch(malo.stderr, /\n\s+at\s+/, "error limpio sin traza de pila");
});
