// Lote B1a · tools/fetch.mjs con dos ramas del código: lee openwiki/.graph/<archivo> de cada rama declarada en
// ramasCodigo y lo deja en data/<id>.json como rosPorRama; sin ramasCodigo todo sale igual que hoy; las citas a
// src-main/ se resuelven igual que las de src/ (enlace al repo en el commit y vista previa de líneas).
// Sin red: copia tools/ a un directorio temporal y usa DOCS_LOCAL_REPOS con repos git creados aquí (como g2-servidor).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { grafoDeVista } from "../src/lib/graph.ts";
import { claveLayout } from "../src/lib/plan.ts";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
let T;
const SITIO = () => join(T, "sitio");
const OUT = () => join(SITIO(), ".content");

const RAMAS = [
  { id: "equipo-demo", etiqueta: "Vehículo: equipo-demo", archivo: "ros.json", principal: true },
  { id: "main", etiqueta: "Desarrollo: main", archivo: "ros-main.json" },
];
const nodo = (id, status) => ({ id, label: id.split("/").pop(), category: "ros2_node", package: id.split("/")[0], layer: "control", status, configs: [] });
const ROS = { version: 1, configs: [], launches: [], nodes: [nodo("ctl/control_demo", "en_uso"), nodo("ctl/viejo", "legado")], edges: [] };
const ROS_MAIN = { version: 1, configs: [], launches: [], nodes: [nodo("ctl/control_demo", "en_uso"), nodo("ctl/ajuste_demo", "sin_uso"), nodo("ctl/fantasma", "roto")], edges: [] };
const PAGINA = [
  "# U",
  "",
  "Vehículo: [control_demo](../src/ctl/control_demo.py#L1-L2).",
  "",
  "Desarrollo: [control_demo](../src-main/ctl/control_demo.py#L2-L3) y [carpeta](../src-main/ctl/).",
  "",
].join("\n");

const git = (dir, ...args) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=Prueba", "-c", "user.email=prueba@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function repo(nombre, archivos) {
  const dir = join(T, "repos", nombre);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "--quiet", "-b", "main", dir]);
  for (const [rel, contenido] of Object.entries(archivos)) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), typeof contenido === "string" ? contenido : JSON.stringify(contenido));
  }
  git(dir, "add", "-A");
  git(dir, "commit", "--quiet", "-m", "inicio");
  return dir;
}

// Repo con las dos raíces y los dos grafos; `sin` quita archivos (p. ej. el grafo de main).
const repoDosRamas = (nombre, sin = []) => {
  const archivos = {
    "openwiki/index.md": PAGINA,
    "openwiki/.graph/ros.json": ROS,
    "openwiki/.graph/ros-main.json": ROS_MAIN,
    "src/ctl/control_demo.py": "a = 1\nb = 2\nc = 3\n",
    "src-main/ctl/control_demo.py": "x = 1\ny = 2\nz = 3\n",
  };
  for (const s of sin) delete archivos[s];
  return repo(nombre, archivos);
};

function construir(proyectos, locales, { strict = false, solo } = {}) {
  if (!solo) rmSync(OUT(), { recursive: true, force: true });
  writeFileSync(join(SITIO(), "projects.json"), JSON.stringify(proyectos));
  const env = { ...process.env, DOCS_LOCAL_REPOS: Object.entries(locales).map(([id, d]) => `${id}=${d}`).join(",") };
  delete env.DOCS_GITHUB_TOKEN;
  delete env.DOCS_SOLO_PROYECTO;
  delete env.DOCS_STRICT;
  if (strict) env.DOCS_STRICT = "1";
  if (solo) env.DOCS_SOLO_PROYECTO = solo;
  return spawnSync(process.execPath, [join(SITIO(), "tools", "fetch.mjs")], { cwd: SITIO(), env, encoding: "utf8" });
}
const datos = (id) => JSON.parse(readFileSync(join(OUT(), "data", `${id}.json`), "utf8"));
const entrada = (id) => JSON.parse(readFileSync(join(OUT(), "projects.json"), "utf8")).projects.find((p) => p.id === id);
const base = (id, extra = {}) => ({ id, name: id.toUpperCase(), summary: `Proyecto ${id}`, repo: `local/${id}`, branch: "main", ...extra });

before(() => {
  T = mkdtempSync(join(tmpdir(), "b1-ramas-fetch-"));
  mkdirSync(SITIO(), { recursive: true });
  cpSync(join(RAIZ, "tools"), join(SITIO(), "tools"), { recursive: true });
  symlinkSync(join(RAIZ, "node_modules"), join(SITIO(), "node_modules"), process.platform === "win32" ? "junction" : "dir");
  writeFileSync(join(SITIO(), "package.json"), JSON.stringify({ type: "module", private: true }));
});

after(() => {
  try { unlinkSync(join(SITIO(), "node_modules")); } catch {}
  rmSync(T, { recursive: true, force: true });
});

test("3 · con ramasCodigo: data/<id>.json trae ros (principal) y rosPorRama.main (ros-main.json), en modo estricto", () => {
  const u = repoDosRamas("u");
  const r = construir([base("u", { ramasCodigo: RAMAS })], { u }, { strict: true });
  assert.equal(r.status, 0, r.stderr);
  const d = datos("u");
  assert.deepEqual(d.ramasCodigo, RAMAS);
  assert.deepEqual(d.ros.nodes.map((n) => n.id), ROS.nodes.map((n) => n.id), "ros sigue siendo la principal (ros.json)");
  assert.ok(d.rosPorRama && typeof d.rosPorRama === "object", "hay rosPorRama");
  assert.deepEqual(Object.keys(d.rosPorRama), ["main"], "solo las ramas no principales");
  assert.deepEqual(d.rosPorRama.main.nodes.map((n) => n.id), ROS_MAIN.nodes.map((n) => n.id));
  assert.equal(d.rosNodes, ROS.nodes.length, "rosNodes cuenta la principal");
  assert.deepEqual(entrada("u").ramasCodigo, RAMAS, ".content/projects.json lleva ramasCodigo tal cual");
});

test("5 · sin ramasCodigo: ni rosPorRama ni ramasCodigo, aunque el repo traiga ros-main.json", () => {
  const v = repoDosRamas("v");
  const r = construir([base("v")], { v }, { strict: true });
  assert.equal(r.status, 0, r.stderr);
  const d = datos("v");
  assert.equal(Object.hasOwn(d, "rosPorRama"), false);
  assert.equal(Object.hasOwn(d, "ramasCodigo"), false);
  assert.deepEqual(d.ros.nodes.map((n) => n.id), ROS.nodes.map((n) => n.id));
});

test("3 · ramasCodigo declarado pero falta ros-main.json en el repo: aviso, build sigue (también estricto) y sin rosPorRama.main", () => {
  const u = repoDosRamas("u2", ["openwiki/.graph/ros-main.json"]);
  const r = construir([base("u2", { ramasCodigo: RAMAS })], { u2: u }, { strict: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr + r.stdout, /ros-main\.json/, "avisa qué archivo falta");
  const d = datos("u2");
  assert.equal(d.rosPorRama?.main, undefined);
  assert.deepEqual(d.ramasCodigo, RAMAS, "lo declarado se conserva (la caché lo compara con projects.json)");
});

test("3 · ros-main.json que no es JSON o no tiene nodes/edges: aviso y se ignora, sin tumbar el proyecto", () => {
  for (const [nombre, contenido] of [["u3", "{ no es json"], ["u4", { version: 1, nodes: "x" }]]) {
    const u = repo(nombre, { "openwiki/index.md": "# U\n", "openwiki/.graph/ros.json": ROS, "openwiki/.graph/ros-main.json": contenido });
    const r = construir([base(nombre, { ramasCodigo: RAMAS })], { [nombre]: u });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!entrada(nombre).error, `${nombre}: el proyecto no queda con error`);
    assert.equal(datos(nombre).rosPorRama?.main, undefined, nombre);
    assert.match(r.stderr + r.stdout, /ros-main\.json/, `${nombre}: avisa`);
  }
});

test("2 · ramasCodigo inválido: aviso que nombra ramasCodigo, el proyecto se publica como si no tuviera ramas", () => {
  const u = repoDosRamas("u5");
  const r = construir([base("u5", { ramasCodigo: [{ ...RAMAS[0], archivo: "../ros.json" }, RAMAS[1]] })], { u5: u });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr + r.stdout, /u5.*ramasCodigo/);
  const d = datos("u5");
  assert.ok(!entrada("u5").error);
  assert.equal(Object.hasOwn(d, "rosPorRama"), false);
  assert.equal(Object.hasOwn(d, "ramasCodigo"), false);
  assert.equal(Object.hasOwn(entrada("u5"), "ramasCodigo"), false);
});

test("4 · guarda: las citas a src-main/ se reescriben al repo en el commit y tienen vista previa, igual que src/", () => {
  const u = repoDosRamas("u6");
  const r = construir([base("u6", { ramasCodigo: RAMAS })], { u6: u });
  assert.equal(r.status, 0, r.stderr);
  const sha = git(u, "rev-parse", "HEAD");
  const md = readFileSync(join(OUT(), "docs", "u6", "index.md"), "utf8");
  assert.ok(md.includes(`](https://github.com/local/u6/blob/${sha}/src/ctl/control_demo.py#L1-L2)`));
  assert.ok(md.includes(`](https://github.com/local/u6/blob/${sha}/src-main/ctl/control_demo.py#L2-L3)`));
  assert.ok(md.includes(`](https://github.com/local/u6/blob/${sha}/src-main/ctl/)`));
  const citas = datos("u6").citas;
  assert.deepEqual(citas["src/ctl/control_demo.py#L1-L2"].lines, ["a = 1", "b = 2"]);
  assert.deepEqual(citas["src-main/ctl/control_demo.py#L2-L3"].lines, ["y = 2", "z = 3"]);
});

test("grafo alternativo mal formado por dentro: se avisa y se conserva la principal aun en modo estricto", () => {
  const validos = {
    ...ROS_MAIN,
    nodes: [...ROS_MAIN.nodes, { id: "topic:/demo", label: "/demo", category: "ros2_topic", configs: ["demo"], types: ["std_msgs/msg/String"], plan: false }],
    edges: [{ source: "ctl/control_demo", target: "topic:/demo", label: null, kind: "pub", file: "src/control.py", line: null }],
    configs: [{ id: "demo", label: "Demo", launch: "src/demo.launch.py", legado: true }],
    launches: [{ path: "src/demo.launch.py", config: "demo", nodes: ["ctl/control_demo"], broken: [{ node: "ctl/fantasma", line: 12 }] }],
  };
  const casos = [
    ["compatible", validos],
    ["nodo-nulo", { ...validos, nodes: [null] }],
    ["nodo-id-duplicado", { ...validos, nodes: [...validos.nodes, { ...validos.nodes[0], label: "Otro nombre" }] }],
    ["nodo-etiqueta", { ...validos, nodes: [{ ...validos.nodes[0], label: {} }] }],
    ["nodo-configs", { ...validos, nodes: [{ ...validos.nodes[0], configs: "demo" }] }],
    ["nodo-plan-texto", { ...validos, nodes: [{ ...validos.nodes[0], plan: "false" }] }],
    ["config-legado-texto", { ...validos, configs: [{ ...validos.configs[0], legado: "false" }] }],
    ["arista", { ...validos, edges: [{ ...validos.edges[0], target: 0 }] }],
    ["config", { ...validos, configs: [{ ...validos.configs[0], launch: [] }] }],
    ["config-reservada-all", { ...validos, configs: [{ ...validos.configs[0], id: "all" }] }],
    ["config-reservada-old", { ...validos, configs: [{ ...validos.configs[0], id: "old" }] }],
    ["config-objetos-constructor", { ...validos, configs: [{ ...validos.configs[0], id: "constructor" }] }],
    ["config-objetos-tostring", { ...validos, configs: [{ ...validos.configs[0], id: "toString" }] }],
    ["config-objetos-proto", { ...validos, configs: [{ ...validos.configs[0], id: "__proto__" }] }],
    ["config-duplicada", { ...validos, configs: [...validos.configs, { ...validos.configs[0], label: "Distinta" }] }],
    ["launch-nodos", { ...validos, launches: [{ ...validos.launches[0], nodes: null }] }],
    ["launch-roto", { ...validos, launches: [{ ...validos.launches[0], broken: [null] }] }],
  ];
  const locales = Object.fromEntries(casos.map(([id, alt]) => [id, repo(id, {
    "openwiki/index.md": "# U\n", "openwiki/.graph/ros.json": ROS, "openwiki/.graph/ros-main.json": alt,
  })]));
  const r = construir(casos.map(([id]) => base(id, { ramasCodigo: RAMAS })), locales, { strict: true });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(datos("compatible").rosPorRama?.main, validos);
  for (const [id] of casos.slice(1)) {
    assert.deepEqual(datos(id).ros, ROS, id);
    assert.equal(datos(id).rosPorRama?.main, undefined, id);
    assert.match(r.stderr, new RegExp(`${id}: .*ros-main\\.json`));
  }
});

test("las configuraciones de autor conservan sus ids y no ocupan los espacios de posiciones del layout", () => {
  const config = (id) => ({ id, label: id, launch: "demo.launch.py" });
  const grafo = (ids) => ({ ...ROS_MAIN, configs: ids.map(config) });
  const permitidas = grafo(["demo", "capas-base", "plan_anual", "seccion", "equipo:demo"]);
  const casos = [
    ["autores", permitidas],
    ["vista-capas", grafo(["capas:resumen"])],
    ["vista-plan", grafo(["plan:resumen"])],
    ["vista-seccion", grafo(["seccion:resumen"])],
  ];
  const locales = Object.fromEntries(casos.map(([id, alternativo]) => [id, repo(id, {
    "openwiki/index.md": "# Ejemplo", "openwiki/.graph/ros.json": ROS, "openwiki/.graph/ros-main.json": alternativo,
  })]));
  const r = construir(casos.map(([id]) => base(id, { ramasCodigo: RAMAS })), locales, { strict: true });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(datos("autores").rosPorRama.main, permitidas);
  for (const [id] of casos.slice(1)) {
    assert.equal(datos(id).rosPorRama?.main, undefined, id);
    assert.deepEqual(datos(id).ros, ROS, id);
  }
});

test("fetch → grafo publicado: las configuraciones mantienen su orden y no cambian las posiciones internas", () => {
  // Filtro de autor y vistas generadas son dos espacios distintos aunque compartan datos.
  const ids = ["resumen", "capas-base", "plan_anual", "seccion", "equipo:demo"];
  const alternativo = {
    version: 1,
    configs: ids.map((id, i) => ({ id, label: `Ejemplo ${i + 1}`, launch: `docs/filtro-${i + 1}.launch.py` })),
    launches: [],
    nodes: [
      { ...nodo("docs/origen", "en_uso"), configs: ids },
      { ...nodo("docs/destino", "en_uso"), configs: [ids[0], ids[3]] },
      { ...nodo("docs/archivo", "legado"), configs: [ids[2]] },
    ],
    edges: [
      { source: "docs/origen", target: "docs/destino", label: "Borrador", kind: "directo" },
      { source: "docs/origen", target: "docs/archivo", label: "Revisión", kind: "plan" },
    ],
  };
  const repoGrafo = (id, ros) => repo(id, {
    "openwiki/index.md": "# Flujo documental",
    "openwiki/.graph/ros.json": ROS,
    "openwiki/.graph/ros-main.json": ros,
  });
  const locales = { completo: repoGrafo("completo", alternativo), referencia: repoGrafo("referencia", { ...alternativo, configs: [] }) };
  const r = construir(Object.keys(locales).map((id) => base(id, { ramasCodigo: RAMAS })), locales, { strict: true });
  assert.equal(r.status, 0, r.stderr);

  // Mismo generador y serialización que usa la ruta [view].json.ts.
  const salida = (id) => JSON.parse(JSON.stringify(grafoDeVista(datos(id), "ros-main")));
  const generado = salida("completo");
  const referencia = salida("referencia");
  assert.deepEqual(generado.configs.map((c) => c.id), ids);
  assert.deepEqual(referencia.configs, []);
  const origen = generado.nodes.find((n) => n.id === "docs/origen");
  assert.ok(origen.pos);
  for (const config of ids) {
    assert.deepEqual(origen.pos[claveLayout({ seccion: null, showOld: false, config, plan: false })]?.length, 2, config);
    assert.ok(origen.pos[`capas:${config}`]?.every(Number.isFinite), config);
  }

  // Los modos que usa el cliente seleccionan posiciones, no opciones de configuración.
  const opciones = [
    { seccion: null, showOld: false, config: "all", plan: false },
    { seccion: null, showOld: true, config: "all", plan: false },
    { seccion: "control", showOld: false, config: "all", plan: false },
    { seccion: "control", showOld: true, config: "all", plan: false },
    { seccion: null, showOld: false, config: "all", plan: true },
  ];
  for (const o of opciones) {
    const clave = `capas:${claveLayout(o)}`;
    assert.ok(origen.pos[clave]?.every(Number.isFinite), clave);
    assert.ok(!generado.configs.some((c) => c.id === clave), clave);
  }
  for (const n of referencia.nodes) {
    const otro = generado.nodes.find(({ id }) => id === n.id);
    for (const [clave, xy] of Object.entries(n.pos ?? {})) {
      assert.deepEqual(otro.pos?.[clave], xy, `${n.id}: ${clave}`);
    }
  }
});

test("fetch parcial descarta alternativas inválidas de caché y reutiliza las sanas", () => {
  const ids = ["objetivo", "vecino", "grande", "sano"];
  const locales = Object.fromEntries(ids.map((id) => [id, repoDosRamas(id)]));
  const proyectos = ids.map((id) => base(id, id === "objetivo" ? {} : { ramasCodigo: RAMAS }));
  const primero = construir(proyectos, locales, { strict: true });
  assert.equal(primero.status, 0, primero.stderr);
  const anterior = datos("vecino");
  assert.deepEqual(anterior.rosPorRama?.main, ROS_MAIN);
  anterior.rosPorRama.main.configs.push({ id: "all", label: "Caché antiguo", launch: "src/main.launch.py" });
  writeFileSync(join(OUT(), "data", "vecino.json"), JSON.stringify(anterior));
  const grande = datos("grande");
  grande.rosPorRama.main.nota = "á".repeat(133_000);
  writeFileSync(join(OUT(), "data", "grande.json"), JSON.stringify(grande));

  const parcial = construir(proyectos, locales, { strict: true, solo: "objetivo" });
  assert.equal(parcial.status, 0, parcial.stderr);
  assert.doesNotMatch(parcial.stdout, /(?:vecino|grande): desde caché/);
  assert.match(parcial.stdout, /sano: desde caché/);
  assert.deepEqual(datos("grande").rosPorRama?.main, ROS_MAIN);
  assert.deepEqual(datos("vecino").ros, ROS);
  assert.deepEqual(datos("vecino").rosPorRama?.main, ROS_MAIN);
});

test("fetch estricto acota el coste de un ROS alternativo sin limitar la principal", () => {
  const nodos = (n) => Array.from({ length: n }, (_, i) => nodo("ctl/n" + i, "en_uso"));
  const configs = (n) => Array.from({ length: n }, (_, i) => ({ id: "c" + i, label: "Config " + i, launch: "src/c" + i + ".launch.py" }));
  const fanout = (cantidad, porLado) => {
    const duenos = nodos(2 * porLado);
    const canales = Array.from({ length: cantidad }, (_, i) => ({ id: "topic:/" + i, label: "Canal " + i, category: "ros2_topic", configs: [] }));
    return {
      ...ROS_MAIN, nodes: [...duenos, ...canales],
      edges: canales.flatMap((c) => duenos.map((n, i) => i < porLado
        ? { source: n.id, target: c.id, kind: "pub" }
        : { source: c.id, target: n.id, kind: "sub" })),
    };
  };
  const casos = [
    ["en-limite", { ...ROS_MAIN, nodes: nodos(256), configs: configs(5) }],
    ["demasiados-nodos", { ...ROS_MAIN, nodes: nodos(257) }],
    ["demasiadas-aristas", { ...ROS_MAIN, edges: Array.from({ length: 769 }, () => ({ source: ROS_MAIN.nodes[0].id, target: ROS_MAIN.nodes[1].id, kind: "pub" })) }],
    ["demasiadas-configs", { ...ROS_MAIN, configs: configs(13) }],
    ["coste-combinado", { ...ROS_MAIN, nodes: nodos(256), configs: configs(6) }],
    ["canal-denso", fanout(1, 23)],
    ["canales-acumulados", fanout(5, 21)],
    ["archivo-grande", { ...ROS_MAIN, nota: "á".repeat(133_000) }],
    ["muy-anidado", JSON.stringify(ROS_MAIN).slice(0, -1) + ',"extra":' + "[".repeat(80) + "0" + "]".repeat(80) + "}"],
  ];
  const principal = { ...ROS, nodes: nodos(257) };
  const locales = Object.fromEntries(casos.map(([id, alt]) => [id, repo(id, {
    "openwiki/index.md": "# U\n", "openwiki/.graph/ros.json": principal, "openwiki/.graph/ros-main.json": alt,
  })]));
  const r = construir(casos.map(([id]) => base(id, { ramasCodigo: RAMAS })), locales, { strict: true });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(datos("en-limite").rosPorRama?.main, casos[0][1]);
  for (const [id] of casos) {
    assert.deepEqual(datos(id).ros, principal, id);
    assert.equal(entrada(id).error, undefined, id);
  }
  for (const [id] of casos.slice(1)) {
    assert.equal(datos(id).rosPorRama?.main, undefined, id);
    assert.match(r.stderr, new RegExp(`${id}: .*ros-main\\.json.*${id === "archivo-grande" ? "256 KiB" : "presupuesto"}`));
  }
});

test("el tope de tamaño mide el grafo serializado igual al bajarlo y al leerlo de la caché", () => {
  const TOPE = 256 * 1024;
  const vacio = { ...ROS_MAIN, nota: "" };
  const deBytes = (n) => ({ ...ROS_MAIN, nota: "a".repeat(n - Buffer.byteLength(JSON.stringify(vacio))) });
  // Con sangría el archivo pasa de 256 KiB, pero lo que se publica no.
  const conSangria = JSON.stringify(deBytes(TOPE), null, 1).replace("{", "{" + " ".repeat(50_000));
  // 1e20 ocupa 4 bytes en el archivo y 21 al serializarlo: el archivo cabe y lo publicado no.
  const crece = JSON.stringify(ROS_MAIN).slice(0, -1) + ',"extra":[' + Array(20_000).fill("1e20").join() + "]}";
  assert.ok(Buffer.byteLength(conSangria) > TOPE && Buffer.byteLength(crece) < TOPE);
  const casos = [["objetivo", ROS_MAIN], ["con-sangria", conSangria], ["un-byte-mas", deBytes(TOPE + 1)], ["crece", crece]];
  const locales = Object.fromEntries(casos.map(([id, alt]) => [id, repo(id, {
    "openwiki/index.md": "# U\n", "openwiki/.graph/ros.json": ROS, "openwiki/.graph/ros-main.json": alt,
  })]));
  const proyectos = casos.map(([id]) => base(id, { ramasCodigo: RAMAS }));
  const r = construir(proyectos, locales, { strict: true });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(datos("con-sangria").rosPorRama?.main, deBytes(TOPE));
  for (const id of ["un-byte-mas", "crece"]) {
    assert.equal(datos(id).rosPorRama?.main, undefined, id);
    assert.match(r.stderr, new RegExp(id + ": .*ros-main\\.json.*256 KiB"));
  }
  const parcial = construir(proyectos, locales, { strict: true, solo: "objetivo" });
  assert.equal(parcial.status, 0, parcial.stderr);
  for (const [id] of casos.slice(1)) assert.match(parcial.stdout, new RegExp(id.toUpperCase() + ": desde caché|" + id + ": desde caché"));
});
