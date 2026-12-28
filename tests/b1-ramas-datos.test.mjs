// Lote B1a · Dos ramas del código (equipo-demo principal y main): datos, sin interfaz.
//  - projects.json → ramasCodigo del proyecto uuv y su validación (tools/ramas-codigo.mjs, autónomo dentro de tools/).
//  - src/lib/ramas.ts (lógica pura): ramas de un proyecto, grafo ROS de cada rama, vista/URL del grafo y estados por rama.
//  - src/lib/graph.ts: rosGraph(p, rama) y grafoDeVista(p, vista); [view].json.ts publica /<id>/ros-<rama>.json.
//  - Compatibilidad: un proyecto sin ramasCodigo da exactamente lo de hoy.
// Los módulos nuevos se importan dentro de cada test para que las guardas (verdes ya) corran aunque falten.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rosGraph } from "../src/lib/graph.ts";
import * as graph from "../src/lib/graph.ts";
import { conteoNodos } from "../src/lib/conteos.ts";
import { generarLista } from "../tools/lista-descarga.mjs";
import { projectData, rosNodes, rosEdges } from "./fixtures/ros-mini.mjs";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const ramasCodigoMod = () => import("../tools/ramas-codigo.mjs");
const ramasMod = () => import("../src/lib/ramas.ts");

const RAMAS_UUV = [
  { id: "equipo-demo", etiqueta: "Vehículo: equipo-demo", archivo: "ros.json", principal: true },
  { id: "main", etiqueta: "Desarrollo: main", archivo: "ros-main.json" },
];

// Grafo de main: el de ros-mini sin ctl/viejo, con un nodo propio sin uso y otro roto.
const node = (id, layer, status) => ({ id, label: id.split("/").pop(), category: "ros2_node", package: id.split("/")[0], layer, status, configs: [] });
const rosMain = {
  configs: [],
  launches: [],
  nodes: [...rosNodes.filter((n) => n.id !== "ctl/viejo"), node("viz/web_visualization", "visualizacion", "en_uso"), node("ctl/control_by_size", "control", "sin_uso"), node("ctl/fantasma", "control", "roto")],
  edges: rosEdges.filter((e) => e.source !== "ctl/viejo" && e.target !== "ctl/viejo"),
};
const conRamas = (extra = {}) => projectData({ ramasCodigo: RAMAS_UUV, rosPorRama: { main: rosMain }, rosNodes: rosNodes.length, ...extra });
const sinRamas = (extra = {}) => projectData({ rosNodes: rosNodes.length, ...extra });
const ids = (g) => g.nodes.map((n) => n.id).sort();

// ---------- 1. projects.json ----------

test("1 · el registro público usa alias neutros y conserva ambas vistas", () => {
  const configuracion = JSON.parse(readFileSync(new URL("../projects.json", import.meta.url), "utf8"));
  assert.deepEqual(configuracion.find((p) => p.id === "uuv").ramasCodigo, [
    { id: "vehiculo", etiqueta: "Vehículo", archivo: "ros.json", principal: true },
    { id: "main", etiqueta: "Desarrollo", archivo: "ros-main.json" },
  ]);
});


test("1 · projects.json: todo ramasCodigo declarado pasa la validación sin avisos", async () => {
  const { normalizarRamasCodigo } = await ramasCodigoMod();
  for (const p of JSON.parse(leer("projects.json"))) {
    if (p.ramasCodigo === undefined) continue;
    const r = normalizarRamasCodigo(p.ramasCodigo);
    assert.deepEqual(r.avisos, [], p.id);
    assert.deepEqual(r.ramas, p.ramasCodigo, `${p.id}: lo válido sale tal cual (así la caché de DOCS_SOLO_PROYECTO lo reconoce)`);
  }
});

// ---------- 2. Validación (tools/ramas-codigo.mjs) ----------

test("2 · normalizarRamasCodigo: ausente → sin ramas y sin avisos (compatibilidad)", async () => {
  const { normalizarRamasCodigo } = await ramasCodigoMod();
  for (const v of [undefined, null]) assert.deepEqual(normalizarRamasCodigo(v), { ramas: null, avisos: [] }, String(v));
});

test("2 · normalizarRamasCodigo: válido → mismo orden, solo id/etiqueta/archivo y principal: true", async () => {
  const { normalizarRamasCodigo } = await ramasCodigoMod();
  assert.deepEqual(normalizarRamasCodigo(RAMAS_UUV), { ramas: RAMAS_UUV, avisos: [] });
  const invertido = [{ ...RAMAS_UUV[1], principal: false }, RAMAS_UUV[0]];
  assert.deepEqual(normalizarRamasCodigo(invertido).ramas, [RAMAS_UUV[1], RAMAS_UUV[0]], "principal: false se omite; el orden declarado se respeta");
  const tres = [...RAMAS_UUV, { id: "pruebas_2", etiqueta: "Pruebas", archivo: "ros-pruebas-2.json" }];
  assert.equal(normalizarRamasCodigo(tres).ramas.length, 3);
});

test("2 · normalizarRamasCodigo: cualquier error → ramas null y un aviso que nombra ramasCodigo", async () => {
  const { normalizarRamasCodigo } = await ramasCodigoMod();
  const [P, M] = RAMAS_UUV;
  const casos = {
    "no es lista": { a: P },
    "texto": "main",
    "una sola rama": [P],
    "cinco ramas": [P, M, ...[1, 2, 3].map((i) => ({ id: `r${i}`, etiqueta: `R${i}`, archivo: `ros-r${i}.json` }))],
    "entrada no objeto": [P, "main"],
    "sin id": [P, { etiqueta: "X", archivo: "ros-x.json" }],
    "id con ..": [P, { ...M, id: "../x" }],
    "id con espacio": [P, { ...M, id: "a b" }],
    "id vacío": [P, { ...M, id: "" }],
    "id empieza con número": [P, { ...M, id: "1main" }],
    "id de 41 caracteres": [P, { ...M, id: `m${"a".repeat(40)}` }],
    "id repetido sin distinguir mayúsculas": [P, { ...M, id: "Equipo-Demo" }],
    "etiqueta vacía": [P, { ...M, etiqueta: "   " }],
    "etiqueta de 61": [P, { ...M, etiqueta: "x".repeat(61) }],
    "etiqueta con control": [P, { ...M, etiqueta: "Desarrollo\u0007" }],
    "etiqueta no texto": [P, { ...M, etiqueta: 3 }],
    "archivo con ruta": [P, { ...M, archivo: "../ros-main.json" }],
    "archivo con barra": [P, { ...M, archivo: "x/ros-main.json" }],
    "archivo sin prefijo ros": [P, { ...M, archivo: "main.json" }],
    "archivo ros-.json": [P, { ...M, archivo: "ros-.json" }],
    "archivo .js": [P, { ...M, archivo: "ros-main.js" }],
    "archivo repetido": [P, { ...M, archivo: "ros.json" }],
    "sin principal": [{ ...P, principal: false }, M],
    "dos principales": [P, { ...M, principal: true }],
    "principal no booleano": [P, { ...M, principal: "true" }],
    "principal sin ros.json": [{ ...P, archivo: "ros-jetson.json" }, M],
    "clave desconocida": [P, { ...M, src: "src-main" }],
  };
  for (const [nombre, valor] of Object.entries(casos)) {
    const r = normalizarRamasCodigo(valor);
    assert.equal(r.ramas, null, nombre);
    assert.ok(r.avisos.length >= 1 && r.avisos.every((a) => typeof a === "string" && a.includes("ramasCodigo")), `${nombre}: ${JSON.stringify(r.avisos)}`);
  }
});

test("2 · tools/ramas-codigo.mjs es autónomo (los tests de tools copian solo tools/)", () => {
  const src = leer("tools/ramas-codigo.mjs");
  for (const m of src.matchAll(/from\s+["']([^"']+)["']/g)) assert.ok(m[1].startsWith("./") || m[1].startsWith("node:"), `import fuera de tools/: ${m[1]}`);
});

// ---------- 7. src/lib/ramas.ts ----------

test("7 · ramasDe / ramaPrincipal: solo con ramasCodigo; sin él, lista vacía y null", async () => {
  const { ramasDe, ramaPrincipal } = await ramasMod();
  assert.deepEqual(ramasDe(conRamas()), RAMAS_UUV);
  assert.deepEqual(ramaPrincipal(conRamas()), RAMAS_UUV[0]);
  assert.deepEqual(ramasDe(sinRamas()), []);
  assert.equal(ramaPrincipal(sinRamas()), null);
  assert.deepEqual(ramasDe(sinRamas({ ramasCodigo: "basura" })), [], "un valor raro no rompe");
  assert.deepEqual(ramasDe(conRamas({ rosPorRama: {} })), [], "con menos de dos ramas con grafo no hay ramas (sin selector)");
  assert.deepEqual(ramasDe(conRamas({ ros: null, rosNodes: 0 })), [], "sin grafo de la principal tampoco");
  assert.equal(ramaPrincipal(conRamas({ rosPorRama: {} })), null);
});

test("7 · rosDeRama: principal (o sin rama) = p.ros; otra = p.rosPorRama[id]; desconocida = null", async () => {
  const { rosDeRama } = await ramasMod();
  const p = conRamas();
  assert.equal(rosDeRama(p), p.ros);
  assert.equal(rosDeRama(p, "equipo-demo"), p.ros);
  assert.equal(rosDeRama(p, "main"), rosMain);
  assert.equal(rosDeRama(p, "otra"), null);
  assert.equal(rosDeRama(p, "__proto__"), null);
  const s = sinRamas();
  assert.equal(rosDeRama(s), s.ros, "sin ramas declaradas: el grafo de siempre");
  assert.equal(rosDeRama(s, "main"), null);
});

test("7 · vistaDeRama / urlGrafoRama: principal → ros(.json); otra → ros-<id>(.json)", async () => {
  const { vistaDeRama, urlGrafoRama } = await ramasMod();
  assert.equal(vistaDeRama(RAMAS_UUV[0]), "ros");
  assert.equal(vistaDeRama(RAMAS_UUV[1]), "ros-main");
  assert.equal(urlGrafoRama("uuv", RAMAS_UUV[0]), "/uuv/ros.json");
  assert.equal(urlGrafoRama("uuv", RAMAS_UUV[1]), "/uuv/ros-main.json");
});

test("7 · vistasGrafo: con ramas añade ros-main; sin ramas, lo de hoy (ros si hay nodos, y paginas)", async () => {
  const { vistasGrafo } = await ramasMod();
  assert.deepEqual(vistasGrafo(conRamas()), [{ view: "ros", rama: "equipo-demo" }, { view: "ros-main", rama: "main" }, { view: "paginas", rama: null }]);
  assert.deepEqual(vistasGrafo(sinRamas()), [{ view: "ros", rama: null }, { view: "paginas", rama: null }]);
  assert.deepEqual(vistasGrafo(sinRamas({ rosNodes: 0, ros: null })), [{ view: "paginas", rama: null }]);
  assert.deepEqual(
    vistasGrafo(conRamas({ rosPorRama: {} })).map((v) => v.view),
    ["ros", "paginas"],
    "una rama sin grafo en los datos no publica vista",
  );
});

test("8 · estadosPorRama: conteo de nodos (en uso / legado / sin uso / roto) de cada rama, en el orden declarado", async () => {
  const { estadosPorRama } = await ramasMod();
  const e = estadosPorRama(conRamas());
  assert.deepEqual(e.map((x) => [x.id, x.etiqueta, x.principal]), [["equipo-demo", "Vehículo: equipo-demo", true], ["main", "Desarrollo: main", false]]);
  assert.deepEqual(e[0].conteo, conteoNodos(rosNodes));
  assert.deepEqual(e[1].conteo, conteoNodos(rosMain.nodes));
  assert.equal(e[0].conteo.legado, 1);
  assert.equal(e[1].conteo.legado, 0);
  assert.equal(e[1].conteo.sinUso, 2);
  assert.equal(e[1].conteo.rotos, 1);
  assert.deepEqual(estadosPorRama(sinRamas()), [], "sin ramas: nada (la UI sigue con conteoNodos(p.ros))");
  // B1b (hallazgo del approver de B1a): el orden es el de projects.json, como rosGraph().ramas; la principal no se adelanta.
  const invertido = estadosPorRama(conRamas({ ramasCodigo: [RAMAS_UUV[1], RAMAS_UUV[0]] }));
  assert.deepEqual(invertido.map((x) => [x.id, x.principal]), [["main", false], ["equipo-demo", true]], "respeta el orden declarado");
  assert.deepEqual(invertido[1].conteo, conteoNodos(rosNodes), "cada conteo sigue siendo el de su rama");
});

// ---------- 7. graph.ts ----------

test("7 · rosGraph(p) con ramas: grafo de la principal con rama y ramas (con su URL)", () => {
  const g = rosGraph(conRamas());
  assert.deepEqual(ids(g), ids({ nodes: rosNodes }));
  assert.deepEqual(g.rama, { id: "equipo-demo", etiqueta: "Vehículo: equipo-demo", principal: true });
  assert.deepEqual(g.ramas, [
    { id: "equipo-demo", etiqueta: "Vehículo: equipo-demo", principal: true, url: "/uuv/ros.json" },
    { id: "main", etiqueta: "Desarrollo: main", principal: false, url: "/uuv/ros-main.json" },
  ]);
});

test("7 · rosGraph(p, \"main\"): nodos y estados de main; rama desconocida → null", () => {
  const g = rosGraph(conRamas(), "main");
  assert.ok(g, "hay grafo de main");
  assert.deepEqual(ids(g), rosMain.nodes.map((n) => n.id).sort());
  assert.equal(g.nodes.find((n) => n.id === "ctl/fantasma").status, "roto");
  assert.ok(!g.nodes.some((n) => n.id === "ctl/viejo"));
  assert.deepEqual(g.rama, { id: "main", etiqueta: "Desarrollo: main", principal: false });
  assert.equal(g.ramas.length, 2);
  assert.equal(rosGraph(conRamas(), "otra"), null);
  assert.equal(rosGraph(conRamas(), "equipo-demo").rama.id, "equipo-demo");
});

test("5 · compatibilidad: con ramas declaradas pero sin grafo de main, rosGraph es el de siempre", () => {
  const g = rosGraph(conRamas({ rosPorRama: {} }));
  assert.equal(Object.hasOwn(g, "rama"), false);
  assert.equal(Object.hasOwn(g, "ramas"), false);
  assert.equal(rosGraph(conRamas({ rosPorRama: {} }), "main"), null);
});

test("5 · compatibilidad: rosGraph sin ramas no cambia (sin rama/ramas) y una rama pedida da null", () => {
  const g = rosGraph(sinRamas());
  assert.ok(g);
  assert.equal(Object.hasOwn(g, "rama"), false);
  assert.equal(Object.hasOwn(g, "ramas"), false);
  assert.deepEqual(Object.keys(g).sort(), ["configs", "edges", "flowEdges", "groups", "nodes", "repoUrl", "sections", "sha", "title", "tour", "view"].sort());
  assert.equal(rosGraph(sinRamas(), "main"), null);
});

test("7 · grafoDeVista: ros / ros-<rama> / paginas; vista desconocida → null", () => {
  assert.equal(typeof graph.grafoDeVista, "function", "graph.ts exporta grafoDeVista");
  const p = conRamas();
  assert.deepEqual(ids(graph.grafoDeVista(p, "ros")), ids(rosGraph(p)));
  assert.deepEqual(ids(graph.grafoDeVista(p, "ros-main")), ids(rosGraph(p, "main")));
  assert.equal(graph.grafoDeVista(p, "paginas").view, "paginas");
  assert.equal(graph.grafoDeVista(p, "ros-otra"), null);
  assert.equal(graph.grafoDeVista(p, "ros-equipo-demo"), null, "la principal solo se publica como ros.json");
  assert.equal(graph.grafoDeVista(sinRamas(), "ros-main"), null);
});

test("7 · [view].json.ts usa vistasGrafo y grafoDeVista (una sola regla de vistas)", () => {
  const src = leer("src/pages/[project]/[view].json.ts");
  assert.match(src, /vistasGrafo/);
  assert.match(src, /grafoDeVista/);
});

test("7 · data.ts: ProjectSummary declara ramasCodigo y ProjectData rosPorRama", () => {
  const src = leer("src/lib/data.ts");
  assert.match(src, /ramasCodigo\?:/);
  assert.match(src, /rosPorRama\?:/);
});

// ---------- 7. sin conexión (guarda: ya verde) ----------

test("7 · guarda: la lista de «Leer sin conexión» incluye /<id>/ros-main.json igual que ros.json", () => {
  const d = mkdtempSync(join(tmpdir(), "b1-descarga-"));
  try {
    mkdirSync(join(d, "uuv"), { recursive: true });
    writeFileSync(join(d, "uuv", "ros.json"), "{}");
    writeFileSync(join(d, "uuv", "ros-main.json"), "{}");
    const { urls } = generarLista(d, { restringidos: {} });
    assert.ok(urls.includes("/uuv/ros.json"));
    assert.ok(urls.includes("/uuv/ros-main.json"));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
