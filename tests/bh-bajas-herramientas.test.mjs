// Lote bajas-herramientas · hallazgos BAJA de las herramientas de línea de comandos (tools/ y plantillas/kit/tools/).
// 1. tools/kit-proyecto.mjs: nunca empuja una rama docs/kit-portal que lleve cambios ajenos al kit.
// 2. plantillas/kit/tools/wiki_claims.py y ros_graph.py: sin coste cuadrático en líneas o archivos patológicos.
// 3. tools/iconos-pwa.mjs: el logo no se amplía por encima del tamaño de public/logo-mark.png.
// Sin red ni GitHub real: repos bare locales, un ejecutor inyectado para gh y la URL de origin,
// Python sobre copias en carpetas temporales y los iconos en un directorio temporal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

const RAIZ = fileURLToPath(new URL("../", import.meta.url));

// ======================================================================
// 1 · kit-proyecto: la rama del kit solo publica rutas del kit
// ======================================================================

const moduloKit = () => import("../tools/kit-proyecto.mjs");
const RAMA_KIT = "docs/kit-portal";
const REPO = "vanttec/proyecto";
const URL_PR = "https://github.com/vanttec/proyecto/pull/7";

function gitLocal(args, opts = {}) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
}

function crearRepo() {
  const base = mkdtempSync(join(tmpdir(), "bh-kit-"));
  const bare = join(base, "remoto.git");
  const semilla = join(base, "semilla");
  gitLocal(["init", "--bare", "--initial-branch", "main", bare]);
  gitLocal(["clone", bare, semilla]);
  gitLocal(["-C", semilla, "config", "user.name", "Prueba Kit"]);
  gitLocal(["-C", semilla, "config", "user.email", "prueba@vanttec.local"]);
  gitLocal(["-C", semilla, "checkout", "-B", "main"]);
  writeFileSync(join(semilla, "README.md"), "# Proyecto de prueba\n", "utf8");
  gitLocal(["-C", semilla, "add", "."]);
  gitLocal(["-C", semilla, "commit", "-m", "chore: commit inicial"]);
  gitLocal(["-C", semilla, "push", "-u", "origin", "main"]);
  gitLocal(["-C", bare, "symbolic-ref", "HEAD", "refs/heads/main"]);
  return { base, bare, semilla };
}

function existeRef(gitDir, ref) {
  try {
    gitLocal(["-C", gitDir, "rev-parse", "--verify", "--quiet", ref]);
    return true;
  } catch {
    return false;
  }
}

function commitEn(dir, rel, contenido, mensaje) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), contenido, "utf8");
  gitLocal(["-C", dir, "add", "--", rel]);
  gitLocal(["-C", dir, "commit", "-m", mensaje]);
}

/** git real contra el bare local; gh y la URL de origin se contestan aquí. */
function crearEjecutor(estado = {}) {
  estado.pushes ??= 0;
  estado.creates ??= 0;
  estado.prAbierto ??= null;
  const ejecutar = (cmd, args, opts) => {
    if (cmd === "git" && args.includes("remote") && args.includes("get-url")) return `git@github.com:${REPO}.git\n`;
    if (cmd === "gh" && args[0] === "pr" && args[1] === "list") {
      return JSON.stringify(estado.prAbierto ? [{ url: estado.prAbierto }] : []);
    }
    if (cmd === "gh" && args[0] === "pr" && args[1] === "create") {
      estado.creates++;
      estado.prAbierto = URL_PR;
      return `${URL_PR}\n`;
    }
    assert.equal(cmd, "git", `comando inesperado: ${cmd} ${args.join(" ")}`);
    if (args.includes("push")) {
      estado.pushes++;
      if (estado.fallarPush) {
        estado.fallarPush = false;
        throw new Error("fallo simulado de push");
      }
    }
    return gitLocal(args, opts);
  };
  return { ejecutar, estado };
}

const OPC = { repo: REPO, id: "proyecto" };

test("bh 1 · al reanudar, una rama del kit con un commit ajeno al kit no se empuja: error claro con la ruta y sin push ni PR", async () => {
  const { instalarKitProyecto } = await moduloKit();
  const repo = crearRepo();
  try {
    const { ejecutar, estado } = crearEjecutor({ fallarPush: true });
    await assert.rejects(() => instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar }), /fallo simulado de push/);
    assert.equal(gitLocal(["-C", repo.semilla, "symbolic-ref", "--short", "HEAD"]).trim(), RAMA_KIT);

    // La persona sigue trabajando en la misma rama con algo que no es del kit.
    commitEn(repo.semilla, "notas/secreto.txt", "no es del kit\n", "wip: notas propias");

    await assert.rejects(
      () => instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar }),
      (err) => {
        assert.match(err.message, /docs\/kit-portal/);
        assert.match(err.message, /no son del kit/i);
        assert.match(err.message, /notas\/secreto\.txt/);
        return true;
      }
    );
    assert.equal(estado.pushes, 1, "solo el push fallido del primer intento");
    assert.equal(estado.creates, 0, "no se abre ningún PR");
    assert.equal(existeRef(repo.bare, `refs/heads/${RAMA_KIT}`), false, "nada llega al remoto");
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

test("bh 1 · una rama docs/kit-portal previa con commits ajenos se rechaza antes del commit del kit, sin push ni PR", async () => {
  const { instalarKitProyecto } = await moduloKit();
  const repo = crearRepo();
  try {
    gitLocal(["-C", repo.semilla, "checkout", "-b", RAMA_KIT]);
    commitEn(repo.semilla, "privado.txt", "trabajo propio\n", "wip: trabajo propio");
    gitLocal(["-C", repo.semilla, "checkout", "main"]);

    const { ejecutar, estado } = crearEjecutor();
    await assert.rejects(
      () => instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar }),
      (err) => {
        assert.match(err.message, /docs\/kit-portal/);
        assert.match(err.message, /no son del kit/i);
        assert.match(err.message, /privado\.txt/);
        return true;
      }
    );
    assert.equal(estado.pushes, 0);
    assert.equal(estado.creates, 0);
    assert.equal(existeRef(repo.bare, `refs/heads/${RAMA_KIT}`), false);
    assert.equal(
      Number(gitLocal(["-C", repo.semilla, "rev-list", "--count", `main..${RAMA_KIT}`]).trim()),
      1,
      "no se añade el commit del kit encima del trabajo ajeno"
    );
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

test("bh 1 · no regresión: al reanudar, commits que solo tocan rutas del kit se empujan y se abre el PR", async () => {
  const { instalarKitProyecto } = await moduloKit();
  const repo = crearRepo();
  try {
    const { ejecutar, estado } = crearEjecutor({ fallarPush: true });
    await assert.rejects(() => instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar }), /fallo simulado de push/);

    // Retoque a mano de un archivo del kit antes de reintentar.
    commitEn(repo.semilla, "openwiki/index.md", "# Proyecto\n\nRetocado a mano.\n", "docs: retoque del índice");

    const res = await instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar });
    assert.equal(res.reanudado, true);
    assert.equal(res.prUrl, URL_PR);
    assert.equal(estado.pushes, 2);
    assert.equal(estado.creates, 1);
    assert.equal(existeRef(repo.bare, `refs/heads/${RAMA_KIT}`), true);
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

// ======================================================================
// 2 · wiki_claims.py y ros_graph.py sin coste cuadrático
// ======================================================================

const DIR_KIT = join(RAIZ, "plantillas", "kit");
const WIKI_CLAIMS = join(DIR_KIT, "tools", "wiki_claims.py");
const ROS_GRAPH = join(DIR_KIT, "tools", "ros_graph.py");
// Con el código lineal cada caso tarda muy por debajo de un segundo; con el cuadrático, decenas de segundos.
const LIMITE_MS = 5000;

function encontrarPython() {
  for (const bin of ["python3", "python"]) {
    const res = spawnSync(bin, ["--version"], { encoding: "utf8" });
    if (res.status === 0) return bin;
  }
  return null;
}
const PY = encontrarPython();

function conPython(t) {
  if (!PY) {
    t.skip("no hay intérprete de Python (python3 ni python) en el PATH");
    return false;
  }
  return true;
}

function tmp(t, prefijo) {
  const dir = mkdtempSync(join(tmpdir(), prefijo));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function escribir(raiz, archivos) {
  for (const [rel, contenido] of Object.entries(archivos)) {
    mkdirSync(dirname(join(raiz, rel)), { recursive: true });
    writeFileSync(join(raiz, rel), contenido, "utf8");
  }
}

function correrPy(raiz, args, timeout = LIMITE_MS) {
  const res = spawnSync(PY, args, {
    cwd: raiz,
    encoding: "utf8",
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
  });
  const agotado = res.error?.code === "ETIMEDOUT" || res.signal === "SIGTERM";
  return { status: res.status, agotado, out: `${res.stdout ?? ""}${res.stderr ?? ""}` };
}

function proyectoClaims(t, archivos) {
  const raiz = tmp(t, "bh-claims-");
  mkdirSync(join(raiz, "tools"), { recursive: true });
  cpSync(WIKI_CLAIMS, join(raiz, "tools", "wiki_claims.py"));
  escribir(raiz, archivos);
  return raiz;
}

test("bh 2 · wiki_claims check: una línea con muchas rachas de comillas invertidas sin pareja no dispara un coste cuadrático", (t) => {
  if (!conPython(t)) return;
  // Rachas de tamaños distintos (2..801) que nunca se cierran, seguidas de 250 000 rachas de una comilla.
  let sinPareja = "";
  for (let s = 2; s <= 801; s++) sinPareja += "`".repeat(s) + "a";
  const linea = sinPareja + "`a".repeat(250_000);
  const raiz = proyectoClaims(t, {
    "src/a.py": "x = 1\n",
    "openwiki/guia.md": ["# Guía", "", linea, "", "- x vale 1 [`a.py:1`](../src/a.py#L1)", ""].join("\n"),
  });
  const r = correrPy(raiz, [join(raiz, "tools", "wiki_claims.py"), "check"]);
  assert.equal(r.agotado, false, `check tardó más de ${LIMITE_MS} ms`);
  assert.match(r.out, /NUEVA\s+openwiki\/guia\.md:5\s+src\/a\.py#L1-L1/, r.out.slice(0, 2000));
});

test("bh 2 · wiki_claims check: muchos enlaces dentro de code spans en una línea se descartan sin recorrer todos los spans por enlace", (t) => {
  if (!conPython(t)) return;
  const linea = "`[x](../src/a.py#L1)` ".repeat(25_000);
  const raiz = proyectoClaims(t, {
    "src/a.py": "x = 1\n",
    "openwiki/guia.md": ["# Guía", "", linea, "", "- Rota [`borrado.py:2`](../src/borrado.py#L2)", ""].join("\n"),
  });
  const r = correrPy(raiz, [join(raiz, "tools", "wiki_claims.py"), "check"]);
  assert.equal(r.agotado, false, `check tardó más de ${LIMITE_MS} ms`);
  assert.doesNotMatch(r.out, /guia\.md:3\b/, "los enlaces dentro de código en línea no son citas");
  assert.match(r.out, /FALTA\s+openwiki\/guia\.md:5\s+src\/borrado\.py/);
  assert.equal(r.status, 1);
});

// Implementación anterior de code_spans: referencia para comprobar que la nueva da exactamente lo mismo.
const CODE_SPANS_REFERENCIA = `
import re
TICKS_REF = re.compile(r"\`+")
def referencia(line):
    runs = [(m.start(), m.end()) for m in TICKS_REF.finditer(line)]
    spans, i = [], 0
    while i < len(runs):
        size = runs[i][1] - runs[i][0]
        j = next((k for k in range(i + 1, len(runs)) if runs[k][1] - runs[k][0] == size), None)
        if j is None:
            i += 1
            continue
        spans.append((runs[i][0], runs[j][1]))
        i = j + 1
    return spans
`;

test("bh 2 · no regresión: code_spans da los mismos intervalos que la versión anterior en casos normales y aleatorios", (t) => {
  if (!conPython(t)) return;
  const raiz = proyectoClaims(t, {});
  const programa = [
    "import random, sys",
    `sys.path.insert(0, ${JSON.stringify(join(raiz, "tools"))})`,
    "import wiki_claims",
    CODE_SPANS_REFERENCIA,
    "casos = ['', 'sin código', '`a`', '``a`b``', '` `` `', '`a` y ``b`` y `c', '```x``` `y` ``', '`` a ` b `` c `d`',",
    "         'Ejemplo: `[`ejemplo.py:16`](../ruta/ejemplo.py#L16)`', '````', '`a``b`c``']",
    "rnd = random.Random(20261210)",
    "for _ in range(4000):",
    "    casos.append(''.join(rnd.choice('``` ab[]') for _ in range(rnd.randint(0, 60))))",
    "malos = [c for c in casos if list(wiki_claims.code_spans(c)) != referencia(c)]",
    "print('DISTINTOS', len(malos))",
    "for c in malos[:5]: print(repr(c))",
  ].join("\n");
  const r = correrPy(raiz, ["-c", programa], 60_000);
  assert.equal(r.agotado, false);
  assert.match(r.out, /DISTINTOS 0\b/, r.out);
});

const LAUNCH_CABECERA = "from launch import LaunchDescription\nfrom launch_ros.actions import Node\n\n\ndef generate_launch_description():\n";
const nodo = (vari, exe) => `    ${vari} = Node(\n        package='pkg',\n        executable='${exe}',\n    )\n`;

test("bh 2 · ros_graph: muchos «LaunchDescription([» sin «]» no disparan un coste cuadrático y el grafo no cambia", (t) => {
  if (!conPython(t)) return;
  const raiz = tmp(t, "bh-ros-");
  mkdirSync(join(raiz, "tools"), { recursive: true });
  cpSync(ROS_GRAPH, join(raiz, "tools", "ros_graph.py"));
  const cuerpo =
    nodo("active", "active_node") +
    nodo("unused", "unused_node") +
    "    return LaunchDescription([active])\n" +
    "# LaunchDescription([ sin cerrar\n".repeat(10_000);
  escribir(raiz, {
    "src/pkg/package.xml": "<package/>\n",
    "src/pkg/launch/grande_launch.py": LAUNCH_CABECERA + cuerpo,
  });
  const r = correrPy(raiz, [join(raiz, "tools", "ros_graph.py")]);
  assert.equal(r.agotado, false, `ros_graph tardó más de ${LIMITE_MS} ms`);
  assert.equal(r.status, 0, r.out);
  const g = JSON.parse(readFileSync(join(raiz, "openwiki", ".graph", "ros.json"), "utf8"));
  const lanzador = g.launches.find((l) => l.path === "src/pkg/launch/grande_launch.py");
  assert.ok(lanzador, "falta el launch en el grafo");
  assert.deepEqual(lanzador.nodes, ["pkg/active_node"], "el nodo usado sigue dentro y el no usado fuera");
});

// ======================================================================
// 3 · iconos-pwa: el logo nunca se amplía por encima del origen
// ======================================================================

function leerPng(buf) {
  assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], "no es un PNG");
  let p = 8;
  let ihdr = null;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const tipo = buf.toString("latin1", p + 4, p + 8);
    const datos = buf.subarray(p + 8, p + 8 + len);
    if (tipo === "IHDR") ihdr = { ancho: datos.readUInt32BE(0), alto: datos.readUInt32BE(4), bits: datos[8], color: datos[9], entrelazado: datos[12] };
    if (tipo === "IDAT") idat.push(datos);
    if (tipo === "IEND") break;
    p += 12 + len;
  }
  assert.ok(ihdr, "PNG sin IHDR");
  return { ...ihdr, idat: Buffer.concat(idat) };
}

function pixeles(buf) {
  const png = leerPng(buf);
  assert.equal(png.bits, 8);
  assert.ok(png.color === 6 || png.color === 2, "RGB o RGBA");
  assert.equal(png.entrelazado, 0);
  const bpp = png.color === 6 ? 4 : 3;
  const fila = png.ancho * bpp;
  const crudo = inflateSync(png.idat);
  const out = Buffer.alloc(fila * png.alto);
  for (let y = 0; y < png.alto; y++) {
    const filtro = crudo[y * (fila + 1)];
    const src = crudo.subarray(y * (fila + 1) + 1, (y + 1) * (fila + 1));
    for (let x = 0; x < fila; x++) {
      const a = x >= bpp ? out[y * fila + x - bpp] : 0;
      const b = y > 0 ? out[(y - 1) * fila + x] : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * fila + x - bpp] : 0;
      let v = src[x];
      if (filtro === 1) v += a;
      else if (filtro === 2) v += b;
      else if (filtro === 3) v += (a + b) >> 1;
      else if (filtro === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * fila + x] = v & 255;
    }
  }
  return {
    ancho: png.ancho,
    alto: png.alto,
    en(x, y) {
      const i = y * fila + x * bpp;
      return [out[i], out[i + 1], out[i + 2], bpp === 4 ? out[i + 3] : 255];
    },
  };
}

/** Ancho de la caja que encierra los píxeles que cumplen `dentro`. */
function anchoCaja(img, dentro) {
  let min = Infinity, max = -Infinity;
  for (let y = 0; y < img.alto; y++) {
    for (let x = 0; x < img.ancho; x++) {
      if (dentro(img.en(x, y))) {
        if (x < min) min = x;
        if (x > max) max = x;
      }
    }
  }
  return max >= min ? max - min + 1 : 0;
}

const leerRaiz = (rel) => readFileSync(join(RAIZ, rel));
const tokenBgOscuro = () => {
  const css = readFileSync(join(RAIZ, "src", "styles", "global.css"), "utf8");
  const i = css.indexOf(":root {");
  const m = /--bg:\s*#([0-9a-fA-F]{6})\s*;/.exec(css.slice(i, css.indexOf("}", i)));
  assert.ok(m, "falta --bg en :root");
  return [0, 2, 4].map((k) => parseInt(m[1].slice(k, k + 2), 16));
};
const noEsFondo = (fondo) => (px) => !fondo.every((c, i) => Math.abs(px[i] - c) <= 12);

function anchoLogoOrigen() {
  const logo = pixeles(leerRaiz("public/logo-mark.png"));
  return { lado: logo.ancho, caja: anchoCaja(logo, (px) => px[3] > 0) };
}

function generarIconos(t) {
  const dir = mkdtempSync(join(tmpdir(), "bh-iconos-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const res = spawnSync(process.execPath, [join(RAIZ, "tools", "iconos-pwa.mjs"), dir], { cwd: RAIZ, encoding: "utf8", timeout: 60_000 });
  assert.equal(res.status, 0, `${res.stdout}${res.stderr}`);
  return { dir, salida: `${res.stdout ?? ""}${res.stderr ?? ""}` };
}

test("bh 3 · iconos-pwa: en icono-512.png el logo no sale más ancho que en public/logo-mark.png (no se amplía)", (t) => {
  const { caja } = anchoLogoOrigen();
  const { dir } = generarIconos(t);
  const fondo = tokenBgOscuro();
  const ancho = anchoCaja(pixeles(readFileSync(join(dir, "icono-512.png"))), noEsFondo(fondo));
  assert.ok(ancho > 0, "no se ve el logo");
  assert.ok(ancho <= caja + 2, `el logo de icono-512.png mide ${ancho} px y en el origen ${caja} px: se amplió`);
});

test("bh 3 · iconos-pwa: avisa del tamaño de origen que haría falta para el 70 % de 512 (358 px)", (t) => {
  const { lado } = anchoLogoOrigen();
  const { salida } = generarIconos(t);
  if (lado >= 358) return; // con un origen grande no hay nada que avisar
  assert.match(salida, /logo-mark\.png/, salida);
  assert.match(salida, /\b358\b/, `debe decir el tamaño de origen necesario:\n${salida}`);
});

test("bh 3 · iconos-pwa: el icono-512.png versionado en public/ ya está regenerado sin ampliar el logo", () => {
  const { caja } = anchoLogoOrigen();
  const fondo = tokenBgOscuro();
  const ancho = anchoCaja(pixeles(leerRaiz("public/icono-512.png")), noEsFondo(fondo));
  assert.ok(ancho > 0, "no se ve el logo");
  assert.ok(ancho <= caja + 2, `public/icono-512.png: logo de ${ancho} px frente a ${caja} px en el origen`);
});

test("bh 3 · no regresión: icono-192.png sigue con el logo al 70 % del lado (no hacía falta ampliar)", (t) => {
  const { lado, caja } = anchoLogoOrigen();
  const { dir } = generarIconos(t);
  const ancho = anchoCaja(pixeles(readFileSync(join(dir, "icono-192.png"))), noEsFondo(tokenBgOscuro()));
  const esperado = (caja * Math.round(192 * 0.7)) / lado;
  assert.ok(Math.abs(ancho - esperado) <= 3, `icono-192.png: logo de ${ancho} px, se esperaban unos ${esperado.toFixed(1)} px`);
  assert.ok(existsSync(join(dir, "icono-maskable-512.png")));
});
