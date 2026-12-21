import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const leer = (ruta) => readFileSync(new URL("../" + ruta, import.meta.url), "utf8");
const N = (id, status, extra = {}) => ({ id, label: id, category: "ros2_node", status, configs: [], ...extra });
const E = (source, target, kind) => ({ source, target, kind, label: null, file: "fixture", line: 1 });

test("inventario: conserva orden, paquetes, configuraciones y las dos direcciones por nodo", async () => {
  const { filasInventario } = await import("../src/lib/grafo-inventario.ts");
  const activo = N("n:a", "en_uso", { label: "Alpha", package: "z_pkg", configs: ["run", "id-sin-etiqueta"], plan: true });
  const otro = N("n:b", "roto", { label: "Beat", package: "a_pkg" });
  const externo = N("n:ext", "externo");
  const canal = N("t:1", undefined, { label: "/canal", category: "ros2_topic" });
  const hw = N("hw:1", undefined, { label: "Sensor", category: "hardware" });
  const rows = filasInventario([activo, otro, externo, canal, hw], [
    E(activo.id, canal.id, "pub"), E(activo.id, canal.id, "pub"), E(canal.id, activo.id, "sub"),
    E(activo.id, hw.id, "hw"), E(activo.id, "servicio-sin-nodo", "srv"),
  ]);
  assert.deepEqual(rows.map((r) => r.id), [otro.id, activo.id]);
  assert.equal(rows[1].package, "z_pkg");
  assert.deepEqual(rows[1].configs, activo.configs);
  assert.equal(rows[1].plan, true);
  assert.deepEqual(rows[1].pubs, ["/canal", "/canal", "servicio-sin-nodo"]);
  assert.deepEqual(rows[1].subs, ["/canal"]);
  assert.deepEqual(rows[0].pubs, []);
  assert.deepEqual(rows[0].subs, []);
});

test("inventario: todos los estados reales se mantienen separados, incluidos los desconocidos", async () => {
  const { agruparInventario, filasInventario } = await import("../src/lib/grafo-inventario.ts");
  const rows = filasInventario([
    N("a", "legado"), N("b", "en_uso"), N("c", "roto"), N("d", "sin_uso"),
    N("e"), N("f", "__proto__"), N("g", "comentado"), N("externo", "externo"),
  ], []);
  assert.deepEqual(agruparInventario(rows).map(({ etiqueta, filas }) => [etiqueta, filas.map(({ id }) => id)]), [
    ["En uso", ["b"]], ["Roto", ["c"]], ["Legado", ["a"]], ["Sin uso", ["d"]], ["Comentado", ["g"]], ["Sin clasificar", ["e", "f"]],
  ]);
  assert.deepEqual(agruparInventario([]), []);
});

test("inventario: los enlaces abren el nodo y respetan la rama y los filtros para estados ocultos", async () => {
  const { hrefNodoInventario } = await import("../src/lib/grafo-inventario.ts");
  for (const [status, flag] of [["legado", "legado"], ["sin_uso", "sinuso"], ["roto", null]]) {
    const id = 'pkg/nodo?x="&rama=falsa#🙂';
    const href = hrefNodoInventario(N(id, status), "dev/nueva &");
    const q = new URLSearchParams(href);
    assert.ok(href.startsWith("?node="));
    assert.equal(q.get("node"), id);
    assert.equal(q.get("rama"), "dev/nueva &");
    assert.equal(q.get("config"), "all");
    assert.deepEqual([...q.keys()], ["node", "config", "rama", ...(flag ? [flag] : [])]);
    if (flag) assert.equal(q.get(flag), "1");
  }
  assert.equal(new URLSearchParams(hrefNodoInventario(N("nodo", "en_uso"))).has("rama"), false);
});

test("grafo SSR: inventario progresivo, principal indexada, alternativas ocultas y tabla de hardware conservada", () => {
  const ruta = leer("src/pages/[project]/grafo.astro");
  const componente = leer("src/components/GrafoInventario.astro");
  assert.match(ruta, /id="inventario"/);
  assert.match(ruta, /bloques\.some\(\(b\) => b\.rows\.length > 0\)/);
  assert.match(ruta, /data-rama-bloque=/);
  assert.match(ruta, /hidden=\{[^}]*principal/);
  assert.match(ruta, /data-pagefind-ignore=\{[^}]*principal/);
  assert.match(ruta, /separarPlan\(/);
  assert.match(ruta, /<GrafoInventario[^>]*indexar=\{b\.principal && !restricted\}/);
  assert.match(ruta, /<h2>Hardware<\/h2>/);
  assert.match(componente, /data-pagefind-body=\{indexar/);
  assert.match(componente, /<summary[^>]*>Ver todos/);
  assert.match(componente, /<summary[^>]*>Conexiones/);
  assert.match(componente, /<caption>Los mismos datos en tabla<\/caption>/);
  for (const campo of ["Nodo", "Paquete", "Estado", "Publica / sirve", "Recibe", "Configuraciones"]) {
    assert.ok(componente.includes('<th scope="col">' + campo + '</th>'), campo);
  }
  assert.doesNotMatch(componente, /client:|set:html|<script|role="tab"/);
});

test("Ver todos conserva el mismo contexto de rama y estado que el resto del inventario", () => {
  const fuente = readFileSync(new URL("../src/components/GrafoInventario.astro", import.meta.url), "utf8");
  assert.match(fuente, /<td><a href=\{hrefNodoInventario\(n, rama\)\}>/);
});
