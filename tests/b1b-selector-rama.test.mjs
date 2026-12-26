// Lote B1b · Selector «Rama del código» en el grafo y en la wiki (sobre B1a: datos y build de las dos ramas).
//  - src/lib/rama-elegida.ts (lógica pura): rama elegida (URL > localStorage > principal), ?rama= en la URL, aviso de
//    la rama no principal, conteo de estados de un grafo ya publicado, nodos de un paquete por rama, opciones del selector.
//  - Interfaz (lectura de fuente): SelectorRama.astro + scripts/rama.ts (wiki y tablas del grafo), RoboticsGraph.tsx
//    (selector en la barra del grafo), grafo.astro y [...slug].astro. Lo visual (375 px, temas, foco, teclado, sin JS y
//    sin conexión de verdad) va a la verificación en el navegador.
// Los módulos nuevos se importan dentro de cada test para que las guardas (verdes ya) corran aunque falten.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { rosGraph } from "../src/lib/graph.ts";
import { conteoNodos } from "../src/lib/conteos.ts";
import { projectData, rosNodes, rosEdges } from "./fixtures/ros-mini.mjs";

const url = (rel) => new URL(`../${rel}`, import.meta.url);
const leer = (rel) => (existsSync(url(rel)) ? readFileSync(url(rel), "utf8").replace(/\r\n/g, "\n") : "");
const mod = () => import("../src/lib/rama-elegida.ts");

const RAMAS_UUV = [
  { id: "equipo-demo", etiqueta: "Vehículo: equipo-demo", archivo: "ros.json", principal: true },
  { id: "main", etiqueta: "Desarrollo: main", archivo: "ros-main.json" },
];
const node = (id, layer, status) => ({ id, label: id.split("/").pop(), category: "ros2_node", package: id.split("/")[0], layer, status, configs: [] });
const rosMain = {
  configs: [],
  launches: [],
  nodes: [...rosNodes.filter((n) => n.id !== "ctl/viejo"), node("viz/web_visualization", "visualizacion", "en_uso"), node("ctl/control_by_size", "control", "sin_uso"), node("ctl/fantasma", "control", "roto")],
  edges: rosEdges.filter((e) => e.source !== "ctl/viejo" && e.target !== "ctl/viejo"),
};
const conRamas = (extra = {}) => projectData({ ramasCodigo: RAMAS_UUV, rosPorRama: { main: rosMain }, rosNodes: rosNodes.length, ...extra });
const sinRamas = (extra = {}) => projectData({ rosNodes: rosNodes.length, ...extra });
const OPC = [
  { id: "equipo-demo", etiqueta: "Vehículo: equipo-demo", principal: true },
  { id: "main", etiqueta: "Desarrollo: main", principal: false },
];

// ---------- 1. Lógica pura (src/lib/rama-elegida.ts) ----------

test("1 · rama-elegida.ts existe y es lógica pura (sin DOM, sin localStorage, sin history)", () => {
  const src = leer("src/lib/rama-elegida.ts");
  assert.ok(src, "falta src/lib/rama-elegida.ts");
  assert.doesNotMatch(src, /\b(document|window|localStorage|history|location)\b\s*[.[]/, "nada de DOM ni del navegador: eso va en src/scripts/rama.ts");
});

test("1 · opcionesRama: id, etiqueta, principal y url del JSON de cada rama, en el orden declarado; sin ramas → []", async () => {
  const { opcionesRama } = await mod();
  assert.deepEqual(opcionesRama(conRamas()), [
    { ...OPC[0], url: "/uuv/ros.json" },
    { ...OPC[1], url: "/uuv/ros-main.json" },
  ]);
  assert.deepEqual(opcionesRama(conRamas({ ramasCodigo: [RAMAS_UUV[1], RAMAS_UUV[0]] })).map((r) => r.id), ["main", "equipo-demo"]);
  assert.deepEqual(opcionesRama(sinRamas()), [], "proyecto sin ramasCodigo: no hay selector");
  assert.deepEqual(opcionesRama(conRamas({ rosPorRama: {} })), [], "una sola rama con grafo: no hay selector");
});

test("1 · claveRama: una clave de localStorage por proyecto", async () => {
  const { claveRama } = await mod();
  assert.equal(claveRama("uuv"), "rama-codigo:uuv");
  assert.notEqual(claveRama("uuv"), claveRama("usv"));
});

test("1 · ramaElegida: ?rama= válido > guardada válida > principal; valores raros se ignoran", async () => {
  const { ramaElegida } = await mod();
  assert.equal(ramaElegida(OPC, "", null), "equipo-demo", "sin nada: la principal");
  assert.equal(ramaElegida(OPC, "?rama=main", null), "main");
  assert.equal(ramaElegida(OPC, "?node=ctl%2Fasmc&rama=main", null), "main", "convive con otros parámetros");
  assert.equal(ramaElegida(OPC, "", "main"), "main", "lo guardado se recuerda entre wiki y grafo");
  assert.equal(ramaElegida(OPC, "?rama=equipo-demo", "main"), "equipo-demo", "la URL manda sobre lo guardado");
  assert.equal(ramaElegida(OPC, "?rama=otra", "main"), "main", "rama desconocida en la URL: se ignora");
  assert.equal(ramaElegida(OPC, "?rama=MAIN", null), "equipo-demo", "id exacto, sin adivinar mayúsculas");
  for (const raro of ["__proto__", "constructor", "", "main ", "<script>"]) {
    assert.equal(ramaElegida(OPC, `?rama=${encodeURIComponent(raro)}`, raro), "equipo-demo", JSON.stringify(raro));
  }
  assert.equal(ramaElegida([], "?rama=main", "main"), null, "sin ramas: null");
});

test("1 · buscarConRama: la principal quita ?rama; otra la pone; el resto de la URL se conserva", async () => {
  const { buscarConRama } = await mod();
  assert.equal(buscarConRama("", OPC, "main"), "?rama=main");
  assert.equal(buscarConRama("?rama=main", OPC, "equipo-demo"), "");
  assert.equal(buscarConRama("?node=ctl%2Fasmc&config=sub", OPC, "main"), "?node=ctl%2Fasmc&config=sub&rama=main");
  assert.equal(buscarConRama("?node=ctl%2Fasmc&rama=main", OPC, "equipo-demo"), "?node=ctl%2Fasmc");
  assert.equal(buscarConRama("?rama=main", OPC, "main"), "?rama=main", "sin duplicar");
  assert.equal(buscarConRama("?rama=otra&x=1", OPC, "nadie"), "?x=1", "rama desconocida: como la principal");
});

test("1 · avisoRama: con main, una línea con el texto decidido y «Ver equipo-demo»; con la principal, nada", async () => {
  const { avisoRama } = await mod();
  assert.deepEqual(avisoRama(OPC, "main"), {
    texto: "Estás viendo main, la rama de desarrollo. El vehículo corre equipo-demo.",
    enlace: "Ver equipo-demo",
    principal: "equipo-demo",
  });
  assert.equal(avisoRama(OPC, "equipo-demo"), null);
  assert.equal(avisoRama(OPC, "otra"), null);
  assert.equal(avisoRama([], "main"), null);
  const sinRol = [{ id: "estable", etiqueta: "Estable", principal: true }, { id: "dev", etiqueta: "Dev", principal: false }];
  assert.deepEqual(avisoRama(sinRol, "dev"), { texto: "Estás viendo dev. La rama principal es estable.", enlace: "Ver estable", principal: "estable" }, "etiquetas sin «Rol: nombre»: texto genérico");
});

test("1 · conteoDeGrafo: los chips del grafo cuentan lo mismo que conteoNodos de esa rama (sin solo-plan)", async () => {
  const { conteoDeGrafo } = await mod();
  assert.deepEqual(conteoDeGrafo(rosGraph(conRamas())), conteoNodos(rosNodes));
  assert.deepEqual(conteoDeGrafo(rosGraph(conRamas(), "main")), conteoNodos(rosMain.nodes));
  const c = conteoDeGrafo(rosGraph(conRamas(), "main"));
  assert.equal(c.rotos, 1);
  assert.equal(c.sinUso, 2);
  assert.equal(c.legado, 0);
  const g = { nodes: [{ kind: "node", status: "en_uso" }, { kind: "node", status: "roto", soloPlan: true }, { kind: "topic" }, { kind: "node", status: "externo" }] };
  assert.deepEqual(conteoDeGrafo(g), { total: 1, enUso: 1, legado: 0, sinUso: 0, rotos: 0, externos: 1 });
});

test("1 · nodosPaqueteRamas: nodos ROS de un paquete en cada rama (orden declarado); sin ramas → []", async () => {
  const { nodosPaqueteRamas } = await mod();
  const r = nodosPaqueteRamas(conRamas(), "ctl");
  assert.deepEqual(r.map((x) => [x.id, x.etiqueta, x.principal]), [["equipo-demo", "Vehículo: equipo-demo", true], ["main", "Desarrollo: main", false]]);
  assert.deepEqual(r[0].nodos.map((n) => [n.id, n.status]), [["ctl/asmc", "en_uso"], ["ctl/thrust_allocator", "en_uso"], ["ctl/viejo", "legado"], ["ctl/sinuso", "sin_uso"]]);
  assert.deepEqual(r[1].nodos.map((n) => [n.id, n.status]), [["ctl/asmc", "en_uso"], ["ctl/thrust_allocator", "en_uso"], ["ctl/sinuso", "sin_uso"], ["ctl/control_by_size", "sin_uso"], ["ctl/fantasma", "roto"]]);
  assert.equal(r[0].nodos[0].label, "asmc");
  assert.deepEqual(nodosPaqueteRamas(conRamas(), "nada"), [], "paquete sin nodos en ninguna rama: sin bloque ni selector");
  assert.deepEqual(nodosPaqueteRamas(conRamas(), "viz").map((x) => x.nodos.length), [1, 2], "una rama puede tener nodos que la otra no");
  assert.deepEqual(nodosPaqueteRamas(sinRamas(), "ctl"), [], "sin ramas: la wiki sigue con p.ros como hoy");
});

test("1 · chipsEstado: chips de la wiki con texto y cuenta (en uso, legado, sin uso, roto), solo los que tienen nodos", async () => {
  const { chipsEstado } = await mod();
  assert.deepEqual(chipsEstado(conteoNodos(rosMain.nodes)), [
    { estado: "en_uso", clase: "badge-en_uso", texto: "En uso", n: 6 },
    { estado: "sin_uso", clase: "badge-sin_uso", texto: "Sin uso", n: 2 },
    { estado: "roto", clase: "badge-roto", texto: "Roto", n: 1 },
  ]);
  assert.deepEqual(chipsEstado(conteoNodos(rosNodes)).map((c) => [c.estado, c.n]), [["en_uso", 5], ["legado", 1], ["sin_uso", 1]]);
  assert.deepEqual(chipsEstado(conteoNodos([])), [], "sin nodos: sin chips");
});

// ---------- 2. Selector (SelectorRama.astro + CSS) ----------

test("2 · SelectorRama.astro: fieldset con «Rama del código», radios nativos, una opción por rama, oculto hasta que corre el JS", () => {
  const src = leer("src/components/SelectorRama.astro");
  assert.ok(src, "falta src/components/SelectorRama.astro");
  assert.match(src, /<fieldset[^>]*data-rama-selector/);
  assert.match(src, /<legend[^>]*>\s*Rama del código\s*<\/legend>/);
  assert.match(src, /type="radio"/);
  assert.doesNotMatch(src, /<select/, "radios segmentados, no un desplegable");
  assert.match(src, /data-rama-selector[^>]*\bhidden\b|\bhidden\b[^>]*data-rama-selector/, "sin JS no se ve un control que no hace nada");
  assert.match(src, /data-rama-aviso[^>]*\bhidden\b|\bhidden\b[^>]*data-rama-aviso/, "la línea de main empieza oculta");
  assert.match(src, /data-proyecto=/);
});

test("2 · CSS del selector: rejilla de columnas iguales (50/50 con dos ramas), solo tokens, foco visible, sin animación", () => {
  const css = leer("src/styles/global.css");
  const reglas = css.split("}").filter((r) => /\.rama-(selector|aviso)/.test(r.split("{")[0] ?? "")).join("}\n");
  assert.ok(reglas, "faltan reglas .rama-selector / .rama-aviso en global.css");
  assert.match(reglas, /grid-template-columns:\s*repeat\(\s*var\(--rama-n[^)]*\)\s*,\s*(minmax\(0,\s*)?1fr\)?\s*\)/, "columnas iguales según el número de ramas");
  assert.doesNotMatch(reglas, /#[0-9a-f]{3,8}\b|rgba?\(/i, "solo colores por tokens (var(--…))");
  assert.doesNotMatch(reglas, /transition|animation/, "sin animaciones nuevas");
  assert.match(reglas, /:focus-visible/, "foco visible en la opción");
  assert.match(reglas, /:checked/, "la opción elegida se distingue");
  assert.doesNotMatch(css, /@keyframes\s+rama/);
});

// ---------- 3. Grafo (RoboticsGraph.tsx + grafo.astro) ----------

test("3 · RoboticsGraph: prop ramas opcional; selector «Rama del código» con radios en la barra; el JSON sale de la rama", () => {
  const src = `${leer("src/components/RoboticsGraph.tsx")}\n${leer("src/components/RamaGrafo.tsx")}`;
  assert.match(src, /ramas\?:\s*RamaGrafo\[\]/);
  assert.match(src, /interface RamaGrafo\s*\{[^}]*url:\s*string[^}]*\}/, "Props.ramas?: { id, etiqueta, principal, url }[]");
  const barra = src.slice(src.indexOf('className="rg-toolbar"'));
  assert.ok(barra.indexOf("<SelectorRamaGrafo") > 0, "el selector vive en la barra de controles existente");
  assert.match(src, /<legend[^>]*>\s*Rama del código\s*<\/legend>/);
  assert.match(src, /type="radio"/);
  assert.match(src, /from "\.\.\/lib\/rama-elegida(\.ts)?"/);
  assert.match(src, /ramaElegida\(/);
  assert.match(src, /conteoDeGrafo\(/, "chips Roto / Legado / Sin uso con su cuenta de la rama activa");
  assert.match(src, /avisoRama\(/, "línea de la rama no principal");
  assert.match(src, /from "\.\.\/scripts\/rama(\.ts)?"/, "misma persistencia (URL + localStorage) que la wiki");
  assert.match(src, /className="rama-selector"/, "mismas clases (y CSS) que el selector de la wiki");
  assert.match(src, /className="rama-aviso"/);
  assert.doesNotMatch(src, /type="checkbox"/, "regla del lote 8b: sin checkboxes sueltos en la barra");
});

test("3 · grafo.astro: pasa las ramas al grafo solo si hay; tablas por rama (la principal visible, las otras hidden y fuera del índice)", () => {
  const src = leer("src/pages/[project]/grafo.astro");
  assert.match(src, /opcionesRama\(/);
  assert.match(src, /<RoboticsGraph[^>]*\bramas=\{/);
  assert.match(src, /data-rama-bloque=/);
  assert.match(src, /hidden=\{[^}]*principal/, "la rama no principal empieza oculta (sin JS se ve la principal completa)");
  assert.match(src, /data-pagefind-ignore/, "la tabla de la otra rama no duplica resultados de búsqueda");
  assert.match(src, /scripts\/rama/, "el script alterna las tablas al cambiar la rama");
  assert.match(src, /<GrafoInventario\b/, "el grafo conecta el tablero textual con los datos de la rama");
  const inventario = leer("src/components/GrafoInventario.astro");
  assert.match(inventario, /Los mismos datos en tabla/, "la vista completa conserva la tabla y su texto");
  assert.match(inventario, /<summary>Ver todos/);
  assert.match(inventario, /<summary>Conexiones/);
  assert.match(src, /<h2>Hardware<\/h2>/);
});

// ---------- 4. Wiki ([...slug].astro) ----------

test("4 · wiki: en una página de paquete con nodos, un solo selector junto a «Nodos en el grafo» y un bloque de insignias por rama", () => {
  const src = leer("src/pages/[project]/[...slug].astro");
  assert.match(src, /import SelectorRama from "\.\.\/\.\.\/components\/SelectorRama\.astro"/);
  assert.match(src, /nodosPaqueteRamas\(/);
  assert.equal((src.match(/<SelectorRama\b/g) ?? []).length, 1, "un solo selector por página");
  assert.match(src, /data-rama-bloque=/);
  assert.match(src, /Nodos en el grafo/);
  assert.match(src, /badge badge-\$\{/, "las insignias de estado siguen siendo las de hoy (texto y clase)");
  assert.match(src, /import "\.\.\/\.\.\/scripts\/rama"/);
  assert.match(src, /Sin nodos de este paquete en esta rama\./);
  assert.match(src, /chipsEstado\(/, "cada rama abre con sus chips de estado (texto y cuenta)");
});

test("4 · wiki y grafo: los enlaces entre ellos no llevan ?rama (la rama viaja por localStorage; así sirven sin conexión)", () => {
  for (const f of ["src/pages/[project]/[...slug].astro", "src/pages/[project]/grafo.astro", "src/components/SelectorRama.astro"]) {
    assert.doesNotMatch(leer(f), /href=[^>]*rama=/, f);
  }
});

// ---------- 5. Estado (src/scripts/rama.ts) ----------

test("5 · scripts/rama.ts: localStorage seguro por proyecto, URL con replaceState, bloques y aviso, evento para el grafo", () => {
  const src = leer("src/scripts/rama.ts");
  assert.ok(src, "falta src/scripts/rama.ts");
  assert.match(src, /from "\.\.\/lib\/rama-elegida(\.ts)?"/);
  assert.match(src, /almacenSeguro\(/, "localStorage puede fallar (modo privado): mismo envoltorio que el resto");
  assert.match(src, /claveRama\(/);
  assert.match(src, /ramaElegida\(/);
  assert.match(src, /buscarConRama\(/);
  assert.match(src, /history\.replaceState\(/, "cambia la URL sin navegar (sirve sin conexión)");
  assert.doesNotMatch(src, /location\.(assign|replace)\(|location\.href\s*=/, "nunca navega para cambiar de rama");
  assert.match(src, /\[data-rama-bloque/);
  assert.match(src, /\[data-rama-aviso/);
  assert.match(src, /"rama-codigo"/, "evento que avisa al grafo y a las tablas");
  assert.match(src, /export function elegirRama\(/);
  assert.doesNotMatch(src, /innerHTML/, "el aviso se escribe con textContent");
  assert.match(src, /typeof document\b/, "RoboticsGraph lo importa y Astro lo renderiza en el servidor: nada de DOM al importar");
});

// ---------- 6. Compatibilidad y sin conexión ----------

test("6 · compatibilidad: sin ramasCodigo no hay selector ni bloques por rama; el grafo recibe lo de hoy", async () => {
  const { opcionesRama, nodosPaqueteRamas } = await mod();
  const p = sinRamas();
  assert.deepEqual(opcionesRama(p), []);
  assert.deepEqual(nodosPaqueteRamas(p, "ctl"), []);
  const g = rosGraph(p);
  assert.equal(g.rama, undefined);
  assert.equal(g.ramas, undefined);
  const grafo = leer("src/pages/[project]/grafo.astro");
  assert.match(grafo, /url: `\/\$\{p\.id\}\/ros\.json`/, "la vista ROS sigue apuntando a ros.json");
  const wiki = leer("src/pages/[project]/[...slug].astro");
  assert.match(wiki, /STATUS_LABEL\[/, "la lista de nodos sin ramas sigue como hoy");
});

test("6 · guarda: el SW no conoce ramas ni artefactos concretos del grafo", () => {
  const sw = leer("public/sw.js");
  assert.doesNotMatch(sw, /["'](?:main|equipo-demo)["']|\bros(?:-[\w-]+)?\.json/i, "B1a ya incluye los grafos en el manifiesto; el respaldo U4b solo normaliza la clave de navegación");
});
