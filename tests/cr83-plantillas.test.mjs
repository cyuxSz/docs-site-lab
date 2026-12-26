// Lote cr83-plantillas · Defectos 6, 7 y 8 del PR 83 en las plantillas del kit (plantillas/kit/tools/).
// Las herramientas son Python: se ejecutan con el intérprete del sistema sobre copias en carpetas
// temporales (nunca sobre plantillas/kit/). Sin Python disponible, cada test se marca como omitido.
// bajas-servidor (al final): un bloque de código sin cerrar da SIN_CERRAR en check y bloquea stamp.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = fileURLToPath(new URL("../", import.meta.url));
const DIR_KIT = join(RAIZ, "plantillas", "kit");
const WIKI_CLAIMS = join(DIR_KIT, "tools", "wiki_claims.py");
const ROS_GRAPH = join(DIR_KIT, "tools", "ros_graph.py");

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

function correr(raiz, script, args = []) {
  const res = spawnSync(PY, [join(raiz, "tools", script), ...args], {
    cwd: raiz,
    encoding: "utf8",
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
  });
  return { status: res.status, out: `${res.stdout ?? ""}${res.stderr ?? ""}` };
}

/** Proyecto mínimo con solo wiki_claims.py copiado del kit. */
function proyectoClaims(t, archivos) {
  const raiz = tmp(t, "cr83-claims-");
  mkdirSync(join(raiz, "tools"), { recursive: true });
  cpSync(WIKI_CLAIMS, join(raiz, "tools", "wiki_claims.py"));
  escribir(raiz, archivos);
  return raiz;
}

/** Copia completa del kit, tal cual se instala en un proyecto. */
function kitLimpio(t) {
  const raiz = tmp(t, "cr83-kit-limpio-");
  cpSync(DIR_KIT, raiz, { recursive: true });
  return raiz;
}

const lineasProblema = (out, tipo) => out.split(/\r?\n/).filter((l) => l.startsWith(tipo));

// ---------- Defecto 6: los ejemplos de cita no son citas ----------

test("6 · check sobre el kit recién copiado sale con 0 y sin FALTA (los ejemplos de INSTRUCTIONS.md no cuentan)", (t) => {
  if (!conPython(t)) return;
  const raiz = kitLimpio(t);
  const r = correr(raiz, "wiki_claims.py", ["check"]);
  assert.deepEqual(lineasProblema(r.out, "FALTA"), [], `no debe haber FALTA en un kit limpio:\n${r.out}`);
  assert.equal(r.status, 0, `check debe salir con 0 en un kit limpio:\n${r.out}`);
});

test("6 · stamp sobre el kit recién copiado no se bloquea por los ejemplos", (t) => {
  if (!conPython(t)) return;
  const raiz = kitLimpio(t);
  const r = correr(raiz, "wiki_claims.py", ["stamp"]);
  assert.equal(r.status, 0, `stamp debe registrar sin bloquearse:\n${r.out}`);
  assert.match(r.out, /0 afirmaciones registradas/);
});

test("6 · los ejemplos en bloque de código o en código en línea se ignoran; la cita rota real sigue saliendo", (t) => {
  if (!conPython(t)) return;
  const raiz = proyectoClaims(t, {
    "src/a.py": "x = 1\ny = 2\n",
    "openwiki/guia.md": [
      "# Guía",
      "",
      "Ejemplo en línea: `[`ejemplo.py:16`](../ruta/ejemplo.py#L16)` o `[`m.cpp:10-24`](../../src/m.cpp#L10-L24)`.",
      "",
      "```markdown",
      "- Afirmación [`cercado.py:3`](../src/cercado.py#L3)",
      "```",
      "",
      "~~~",
      "- Otra [`tilde.py:1`](../src/tilde.py#L1)",
      "~~~",
      "",
      "- x vale 1 [`a.py:1`](../src/a.py#L1)",
      "- Cita rota de verdad [`borrado.py:2`](../src/borrado.py#L2)",
      "",
    ].join("\n"),
  });
  const r = correr(raiz, "wiki_claims.py", ["check"]);
  const faltas = lineasProblema(r.out, "FALTA");
  assert.equal(faltas.length, 1, `solo debe salir la cita rota real:\n${r.out}`);
  assert.match(faltas[0], /openwiki\/guia\.md:14\s+src\/borrado\.py/);
  // La cita real y válida (etiqueta entre comillas invertidas) sí se detecta: sale como NUEVA.
  assert.match(r.out, /NUEVA\s+openwiki\/guia\.md:13\s+src\/a\.py#L1-L1/);
  assert.doesNotMatch(r.out, /ejemplo\.py|m\.cpp|cercado\.py|tilde\.py/);
  assert.equal(r.status, 1);
});

test("6 · no regresión: una cita rota real en otra página del kit sigue dando FALTA y salida 1", (t) => {
  if (!conPython(t)) return;
  const raiz = kitLimpio(t);
  escribir(raiz, { "openwiki/modulo.md": "# Módulo\n\n- Hace algo [`nodo.py:4`](../src/nodo.py#L4)\n" });
  const r = correr(raiz, "wiki_claims.py", ["check"]);
  assert.ok(
    lineasProblema(r.out, "FALTA").some((l) => /openwiki\/modulo\.md:3\s+src\/nodo\.py/.test(l)),
    `la cita rota de openwiki/modulo.md debe salir como FALTA:\n${r.out}`
  );
  assert.equal(r.status, 1);
});

// ---------- Defecto 7: LaunchDescription([x]) en una línea ----------

const LAUNCH_CABECERA = "from launch import LaunchDescription\nfrom launch_ros.actions import Node\n\n\ndef generate_launch_description():\n";
const nodo = (vari, exe) => `    ${vari} = Node(\n        package='pkg',\n        executable='${exe}',\n    )\n`;

function grafo(t, launches) {
  const raiz = tmp(t, "cr83-ros-");
  mkdirSync(join(raiz, "tools"), { recursive: true });
  cpSync(ROS_GRAPH, join(raiz, "tools", "ros_graph.py"));
  const archivos = { "src/pkg/package.xml": "<package/>\n" };
  for (const [nombre, cuerpo] of Object.entries(launches)) archivos[`src/pkg/launch/${nombre}`] = LAUNCH_CABECERA + cuerpo;
  escribir(raiz, archivos);
  const r = correr(raiz, "ros_graph.py");
  assert.equal(r.status, 0, r.out);
  const g = JSON.parse(readFileSync(join(raiz, "openwiki", ".graph", "ros.json"), "utf8"));
  return Object.fromEntries(g.launches.map((l) => [l.path.replace("src/pkg/launch/", ""), l.nodes]));
}

test("7 · LaunchDescription([...]) escrito en una sola línea incluye sus nodos en el grafo", (t) => {
  if (!conPython(t)) return;
  const nodos = grafo(t, {
    "uno_launch.py": nodo("active", "active_node") + nodo("unused", "unused_node") + "    return LaunchDescription([active])\n",
    "dos_launch.py":
      nodo("uno", "uno_node") + nodo("dos", "dos_node") + nodo("tres", "tres_node") + "    ld = LaunchDescription([uno, dos])\n    return ld\n",
  });
  assert.deepEqual(nodos["uno_launch.py"], ["pkg/active_node"]);
  assert.deepEqual(nodos["dos_launch.py"], ["pkg/dos_node", "pkg/uno_node"]);
});

test("7 · no regresión: lista multilínea y add_action incluyen sus nodos; los definidos y no usados siguen fuera", (t) => {
  if (!conPython(t)) return;
  const nodos = grafo(t, {
    "multi_launch.py":
      nodo("active", "active_node") +
      nodo("other", "other_node") +
      nodo("unused", "unused_node") +
      "    return LaunchDescription([\n        active,\n        other,\n    ])\n",
    "accion_launch.py":
      nodo("a", "a_node") + nodo("b", "b_node") + "    ld = LaunchDescription()\n    ld.add_action(a)\n    return ld\n",
  });
  assert.deepEqual(nodos["multi_launch.py"], ["pkg/active_node", "pkg/other_node"]);
  assert.deepEqual(nodos["accion_launch.py"], ["pkg/a_node"]);
});

// ---------- Defecto 8: stamp con citas MOVIDA ----------

const PAGINA = "- y vale 2 [`a.py:2`](../src/a.py#L2)\n";
const CLAIMS = join("openwiki", ".claims", "claims.json");

/** Registra una cita a src/a.py#L2 y luego mete una línea arriba: la cita queda MOVIDA a L3. */
function citaMovida(t) {
  const raiz = proyectoClaims(t, { "src/a.py": "x = 1\ny = 2\nz = 3\n", "openwiki/p.md": PAGINA });
  assert.equal(correr(raiz, "wiki_claims.py", ["stamp"]).status, 0);
  writeFileSync(join(raiz, "src", "a.py"), "w = 0\nx = 1\ny = 2\nz = 3\n", "utf8");
  const c = correr(raiz, "wiki_claims.py", ["check"]);
  assert.match(c.out, /MOVIDA\s+openwiki\/p\.md:1/, `el escenario debe dar MOVIDA:\n${c.out}`);
  return raiz;
}

test("citas con espacios en la ruta o con título: check las comprueba y --fix-moved conserva cómo están escritas", (t) => {
  if (!conPython(t)) return;
  const pagina = ['- a [`m n.py:2`](<../src/m n.py#L2>)', '- b [`m n.py:2`](../src/m%20n.py#L2 "título")', ""].join("\n");
  const raiz = proyectoClaims(t, { "src/m n.py": "x = 1\ny = 2\n", "openwiki/p.md": pagina });
  assert.equal(correr(raiz, "wiki_claims.py", ["stamp"]).status, 0);
  writeFileSync(join(raiz, "src", "m n.py"), "w = 0\nx = 1\ny = 2\n", "utf8");
  correr(raiz, "wiki_claims.py", ["check", "--fix-moved"]);
  assert.equal(readFileSync(join(raiz, "openwiki", "p.md"), "utf8"), pagina.replace(/:2`/g, ":3`").replace(/#L2/g, "#L3"));
  rmSync(join(raiz, "src", "m n.py"));
  const r = correr(raiz, "wiki_claims.py", ["check"]);
  assert.equal(r.status, 1);
  assert.equal(lineasProblema(r.out, "FALTA").length, 2, r.out);
});

for (const args of [["stamp"], ["stamp", "--revisado"]]) {
  test(`8 · ${args.join(" ")} se niega con citas MOVIDA, no toca claims.json y pide check --fix-moved`, (t) => {
    if (!conPython(t)) return;
    const raiz = citaMovida(t);
    const antes = readFileSync(join(raiz, CLAIMS), "utf8");
    const r = correr(raiz, "wiki_claims.py", args);
    assert.notEqual(r.status, 0, `stamp no debe registrar con MOVIDA:\n${r.out}`);
    assert.match(r.out, /MOVIDA/);
    assert.match(r.out, /check --fix-moved/);
    assert.equal(readFileSync(join(raiz, CLAIMS), "utf8"), antes, "claims.json no debe cambiar");
    const c = correr(raiz, "wiki_claims.py", ["check"]);
    assert.equal(c.status, 1, `check debe seguir marcando la cita como MOVIDA:\n${c.out}`);
  });
}

test("8 · no regresión: check --fix-moved reescribe la cita y después stamp registra y check sale con 0", (t) => {
  if (!conPython(t)) return;
  const raiz = citaMovida(t);
  correr(raiz, "wiki_claims.py", ["check", "--fix-moved"]);
  assert.equal(readFileSync(join(raiz, "openwiki", "p.md"), "utf8"), "- y vale 2 [`a.py:3`](../src/a.py#L3)\n");
  assert.equal(correr(raiz, "wiki_claims.py", ["stamp"]).status, 0);
  const c = correr(raiz, "wiki_claims.py", ["check"]);
  assert.equal(c.status, 0, c.out);
});

test("8 · no regresión: stamp normal registra citas NUEVA y check queda limpio", (t) => {
  if (!conPython(t)) return;
  const raiz = proyectoClaims(t, { "src/a.py": "x = 1\ny = 2\n", "openwiki/p.md": PAGINA });
  assert.equal(correr(raiz, "wiki_claims.py", ["check"]).status, 1);
  const s = correr(raiz, "wiki_claims.py", ["stamp"]);
  assert.equal(s.status, 0, s.out);
  assert.match(s.out, /1 afirmaciones registradas/);
  assert.ok(existsSync(join(raiz, CLAIMS)));
  assert.equal(correr(raiz, "wiki_claims.py", ["check"]).status, 0);
});

test("8 · no regresión: CAMBIADA bloquea stamp y stamp --revisado la registra", (t) => {
  if (!conPython(t)) return;
  const raiz = proyectoClaims(t, { "src/a.py": "x = 1\ny = 2\n", "openwiki/p.md": PAGINA });
  assert.equal(correr(raiz, "wiki_claims.py", ["stamp"]).status, 0);
  writeFileSync(join(raiz, "src", "a.py"), "x = 1\ny = 20\n", "utf8");
  const bloqueado = correr(raiz, "wiki_claims.py", ["stamp"]);
  assert.equal(bloqueado.status, 1, bloqueado.out);
  assert.match(bloqueado.out, /CAMBIADA/);
  const revisado = correr(raiz, "wiki_claims.py", ["stamp", "--revisado"]);
  assert.equal(revisado.status, 0, revisado.out);
  assert.equal(correr(raiz, "wiki_claims.py", ["check"]).status, 0);
});

// ---------- bajas-servidor · 5. Bloque de código sin cerrar ----------

const PAGINA_SIN_CERRAR = [
  "# Guía",
  "",
  "```python",
  "x = 1",
  "",
  "- Cita rota que el bloque abierto esconde [`borrado.py:2`](../src/borrado.py#L2)",
  "",
].join("\n");

test("bs5 · check: un bloque de código sin cerrar da SIN_CERRAR con la página y la línea donde se abrió, y sale con 1", (t) => {
  if (!conPython(t)) return;
  const raiz = proyectoClaims(t, { "src/a.py": "x = 1\n", "openwiki/guia.md": PAGINA_SIN_CERRAR });
  const r = correr(raiz, "wiki_claims.py", ["check"]);
  const avisos = lineasProblema(r.out, "SIN_CERRAR");
  assert.equal(avisos.length, 1, `debe avisar del bloque sin cerrar:\n${r.out}`);
  assert.match(avisos[0], /openwiki\/guia\.md:3\b/, "página y línea donde se abrió el bloque");
  assert.equal(r.status, 1, `check debe fallar:\n${r.out}`);
});

test("bs5 · stamp se niega con un bloque sin cerrar y no escribe claims.json", (t) => {
  if (!conPython(t)) return;
  const raiz = proyectoClaims(t, { "src/a.py": "x = 1\n", "openwiki/guia.md": PAGINA_SIN_CERRAR });
  const r = correr(raiz, "wiki_claims.py", ["stamp"]);
  assert.equal(r.status, 1, `stamp debe negarse:\n${r.out}`);
  assert.ok(lineasProblema(r.out, "SIN_CERRAR").length === 1, r.out);
  assert.equal(existsSync(join(raiz, CLAIMS)), false, "no se registra nada");
});

test("bs5 · no regresión: bloques cerrados (``` y ~~~, también con más comillas al cerrar) no avisan y las citas siguientes se revisan", (t) => {
  if (!conPython(t)) return;
  const raiz = proyectoClaims(t, {
    "src/a.py": "x = 1\n",
    "openwiki/guia.md": ["# Guía", "", "```python", "x = 1", "````", "", "~~~", "y", "~~~", "", "- Rota [`borrado.py:2`](../src/borrado.py#L2)", ""].join("\n"),
  });
  const r = correr(raiz, "wiki_claims.py", ["check"]);
  assert.deepEqual(lineasProblema(r.out, "SIN_CERRAR"), [], r.out);
  assert.match(r.out, /FALTA\s+openwiki\/guia\.md:11\s+src\/borrado\.py/);
});
