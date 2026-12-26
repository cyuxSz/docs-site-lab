import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { hrefDatoGrafo, principalPublicada, ramasDe } from "../src/lib/ramas.ts";
import { usadoPor, usoDePagina } from "../src/lib/hw-enlaces.ts";
import { hrefNodoInventario } from "../src/lib/grafo-inventario.ts";
import { iniciar } from "../src/scripts/rama.ts";

const p = {
  id: "demo",
  ramasCodigo: [
    { id: "Principal_2", etiqueta: "Principal", archivo: "ros.json", principal: true },
    { id: "extra", etiqueta: "Alternativa", archivo: "ros-extra.json" },
  ],
  ros: {
    nodes: [
      { id: "hw:demo", label: "Ejemplo", category: "hardware" },
      { id: "grupo/a&b", label: "Ejemplo", category: "ros2_node" },
    ],
    edges: [{ source: "hw:demo", target: "grupo/a&b", kind: "test" }],
  },
};
const mapa = { "hw:demo": { disciplina: "electronica", slug: "ficha" } };

test("los enlaces emitidos cuando solo existe la principal siguen identificando su dato cuando vuelve otra rama", () => {
  assert.deepEqual(ramasDe(p), []);
  const id = principalPublicada(p);
  const [{ nodos: [n] }] = usoDePagina(JSON.stringify(usadoPor(p.id, p.ros, mapa, "electronica", id)), "ficha");
  assert.equal(n.href, "/demo/grafo/?node=grupo%2Fa%26b&rama=Principal_2");

  const disponibles = ramasDe({ ...p, rosPorRama: { extra: p.ros } });
  const html = disponibles.map(r =>
    '<section data-rama-proyecto="demo" data-rama-bloque="' + r.id + '" data-rama-principal="' + Boolean(r.principal) + '"></section>'
  ).join("");
  const base = "https://ejemplo.invalid/demo/grafo/";
  const escrituras = [];
  for (const [href, campo, valor] of [
    [n.href, "node", n.id],
    [hrefNodoInventario({ id: n.id, status: "sin_uso" }, id), "node", n.id],
    [hrefDatoGrafo(p.id, "config", "uno/dos", id), "config", "uno/dos"],
    [hrefDatoGrafo(p.id, "node", n.id, id), "node", n.id],
  ]) {
    const url = new URL(href, base);
    const { window } = new JSDOM(html, { url });
    try {
      iniciar({ document: window.document, history: window.history, location: window.location,
        almacen: { get: () => "extra", set: (...args) => escrituras.push(args) } });
      assert.equal(new URL(window.location.href).searchParams.get(campo), valor);
      assert.equal(window.location.href, url.href, "no se reescribe el enlace explicito al hidratar");
      assert.equal(window.document.querySelector("[data-rama-bloque]:not([hidden])").dataset.ramaBloque, id);
    } finally { window.close(); }
  }
  assert.deepEqual(escrituras, [], "seguir el enlace no modifica la preferencia futura");
});

test("Usado por mantiene enlaces sin rama conocidos por clientes antiguos y solo admite una rama valida", () => {
  const serializar = href => JSON.stringify({ ficha: [{ id: "hw:demo", label: "A", nodos: [{ id: "n", label: "N", href }] }] });
  const ruta = "/demo/grafo/?node=n";
  const sinRama = principalPublicada({ ros: p.ros });
  assert.equal(hrefDatoGrafo(p.id, "node", "n", sinRama), ruta);
  assert.equal(usoDePagina(serializar(ruta), "ficha")[0].nodos[0].href, ruta);
  for (const sufijo of ["&rama=", "&rama=p&rama=x", "&rama=otra/parte", "&extra=1", "&rama=p&node=otro", "#fragmento"]) {
    assert.deepEqual(usoDePagina(serializar(ruta + sufijo), "ficha")[0].nodos, []);
  }
});

test("los productores SSR pasan la rama del grafo de origen, no la existencia del selector", () => {
  const leer = nombre => readFileSync(new URL("../src/pages/[project]/" + nombre + ".astro", import.meta.url), "utf8");
  const grafo = leer("grafo");
  assert.match(grafo, /id: principalId \?\? undefined, principal: true, \.\.\.tablasDe\(p\.ros\)/);
  assert.match(grafo, /<GrafoInventario[^>]+rama=\{b\.id\}/);
  assert.match(grafo, /hrefDatoGrafo\(p\.id, "config", c\.id, b\.id\)/);
  assert.match(leer("[disciplina]"), /usadoPor\(p\.id, p\.ros \?\? null, enlacesHw, disciplina, principalPublicada\(p\)\)/);
  assert.match(leer("[...slug]"), /hrefDatoGrafo\(p\.id, "node", n\.id, principalId\)/);
  assert.match(leer("software"), /hrefDatoGrafo\(p\.id, "config", c\.id, principalId\)/);
});
