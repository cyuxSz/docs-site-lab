// Ola 3 · Grafo con pocos nodos bien encuadrado y portada con menos ruido (anillo solo de lectura, vehículos sin documentar).
import { test } from "node:test";
import assert from "node:assert/strict";
import { FUENTE_GRAFO } from "./fuente-grafo.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";
import { altoPocos, encuadrarPocos, LETRA_POCOS, POCOS_NODOS } from "../src/lib/encuadre-pocos.ts";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const leer = (rel) => readFileSync(join(RAIZ, rel), "utf8").replace(/\r\n/g, "\n");

// Dónde dibuja Sigma un punto: misma cuenta que matrixFromCamera con la cámara inicial (sigma 3.0.3).
function enPantalla({ caja, posiciones }, { ancho, alto, padding }) {
  const [gw, gh] = [caja.x[1] - caja.x[0], caja.y[1] - caja.y[0]];
  const [vr, gr] = [alto / ancho, gh / gw];
  const correccion = (vr < 1 && gr > 1) || (vr > 1 && gr < 1) ? 1 : Math.min(Math.max(gr, 1 / gr), Math.max(1 / vr, vr));
  const escala = ((Math.min(ancho, alto) - 2 * padding) * correccion) / Math.max(gw, gh);
  return new Map([...posiciones].map(([id, [x, y]]) => [id, {
    x: ancho / 2 + (x - (caja.x[0] + caja.x[1]) / 2) * escala,
    y: alto / 2 - (y - (caja.y[0] + caja.y[1]) / 2) * escala,
  }]));
}
const nodo = (id, x, y) => ({ id, x, y, size: 10, label: id });
const CASOS = {
  "un nodo": [nodo("asmc", 3, 7)],
  "dos sueltos": [nodo("camera_opener", 0, 0), nodo("thrust_allocator", 1000, 0)],
  "cadena de ocho en la misma fila": Array.from({ length: 8 }, (_, i) => nodo(`nodo_con_nombre_${i}`, i * 10, 0)),
  "doce en dos columnas": Array.from({ length: 12 }, (_, i) => nodo(`instruction_handler_${i}`, (i % 2) * 10, i * 3)),
  "todos en el mismo punto": Array.from({ length: 4 }, (_, i) => nodo(`n${i}`, 0, 0)),
};

for (const [pantalla, ancho, altoLibre, padding] of [["escritorio", 1100, 640, 70], ["celular de 360 px", 328, null, 70], ["vista de páginas en celular", 328, null, 30]]) {
  test(`grafo con pocos nodos (${pantalla}): todo cabe con su etiqueta, sin encimarse ni quedar perdido`, () => {
    for (const [caso, nodos] of Object.entries(CASOS)) {
      const lienzo = { ancho, alto: altoLibre ?? altoPocos(nodos.length, 640 * 0.62), padding, letra: LETRA_POCOS };
      const puntos = enPantalla(encuadrarPocos(nodos, lienzo), lienzo);
      const cajas = nodos.map((n) => {
        const p = puntos.get(n.id);
        return { id: n.id, x0: p.x - n.size, x1: p.x + n.size + n.label.length * LETRA_POCOS * 0.55, y: p.y };
      });
      for (const c of cajas) {
        assert.ok(c.x0 >= 0 && c.x1 <= ancho && c.y >= 10 && c.y <= lienzo.alto - 56, `${caso}: ${c.id} se sale (${JSON.stringify(c)})`);
        for (const o of cajas) if (o !== c) assert.ok(Math.abs(o.y - c.y) >= 20 || o.x0 >= c.x1 || c.x0 >= o.x1, `${caso}: ${c.id} y ${o.id} se enciman`);
      }
      const centro = (Math.min(...cajas.map((c) => c.x0)) + Math.max(...cajas.map((c) => c.x1))) / 2;
      assert.ok(Math.abs(centro - ancho / 2) < ancho * 0.1, `${caso}: centrado`);
    }
  });
}

test("grafo: con muchos nodos o sin lienzo no cambia el encuadre de siempre", () => {
  const lienzo = { ancho: 1000, alto: 600, padding: 70, letra: 14 };
  assert.equal(encuadrarPocos(Array.from({ length: POCOS_NODOS + 1 }, (_, i) => nodo(`n${i}`, i, i)), lienzo), null);
  assert.equal(encuadrarPocos([], lienzo), null);
  assert.equal(encuadrarPocos([nodo("a", 0, 0)], { ...lienzo, ancho: 0 }), null);
});

test("RoboticsGraph: aplica la vista de pocos nodos, muestra todas las etiquetas y no mueve la cámara al elegir uno que ya se ve", () => {
  const s = FUENTE_GRAFO;
  const componente = leer("src/components/RoboticsGraph.tsx");
  assert.match(componente, /const dibujo = montarDibujo\(\{/);
  assert.match(componente, /= encuadrarDibujo\(r, g, el, \{/);
  assert.match(componente, /vivo\.current = \{ visibles: visibleIds, pocos,/);
  assert.match(s, /r\.setCustomBBox\(vista\.caja\)/);
  assert.match(s, /vivo\(\)\.pocos \? \{ \.\.\.base, forceLabel: true \} : base/);
  assert.match(s, /if \(vivo\.current\.pocos && !fueraDeVista\([^\n]*\) return;/);
});

test("RoboticsGraph: un cambio de rama que llega de fuera descarta la vista guardada que seguía cargando", () => {
  const onRama = leer("src/components/RoboticsGraph.tsx").match(/const onRama = [^]*?\n    \};/)?.[0] ?? "";
  assert.match(onRama, /vistaPend\.current = null;[^]*setRama\(id\)/);
});

// ---------- Portada ----------
test("portada: los vehículos sin documentar van en una línea desplegable y cerrada, fuera de la rejilla", () => {
  const s = leer("src/pages/index.astro");
  assert.match(s, /const piezas = todas\.filter\(\(x\) => x\.estado !== "sin-docs"\)/);
  const linea = s.match(/<details class="tb-sin-docs">[\s\S]*?<\/details>/)?.[0] ?? "";
  assert.match(linea, /vehículos por documentar/);
  assert.match(linea, /sinDocs\.map/);
  assert.ok(s.indexOf('class="tb-sin-docs"') > s.indexOf("</ul>"));
});

test("portada: el anillo cuenta lo leído en este dispositivo y no depende de la auditoría", () => {
  const anillo = (proy, rutas) => `<li class="tb-pr" data-proy="${proy}"><div class="tb-anillo" title="" data-lectura-rutas='${JSON.stringify(rutas)}'><svg aria-label="">
    <circle data-anillo-progreso stroke-dasharray="200" stroke-dashoffset="200"></circle><text data-anillo-texto>0<tspan>/0</tspan></text></svg></div></li>`;
  const { window: w } = new JSDOM(`<html data-cuenta-lectura="ana"><ul class="tb-proy">${anillo("uuv", ["/uuv/a/", "/uuv/b/", "/uuv/c/", "/uuv/d/"])}${anillo("usv", ["/usv/a/"])}<li class="tb-pr" data-proy="hw"></li></ul>`, { url: "https://docs.ejemplo/", runScripts: "outside-only" });
  try {
    w.localStorage.setItem("cuenta:ana:lectura:uuv:leidas", JSON.stringify(["/uuv/a/", "/uuv/borrada/"]));
    w.eval(buildSync({ entryPoints: [join(RAIZ, "src/scripts/tablero.ts")], bundle: true, platform: "browser", format: "iife", write: false }).outputFiles[0].text);
    const [uuv, usv] = w.document.querySelectorAll(".tb-anillo");
    assert.equal(uuv.title, "Has leído 1 de 4 páginas");
    assert.equal(uuv.querySelector("svg").getAttribute("aria-label"), "Has leído 1 de 4 páginas");
    assert.equal(uuv.querySelector("text").textContent, "1/4");
    assert.equal(uuv.querySelector("circle").getAttribute("stroke-dashoffset"), "150");
    assert.equal(usv.querySelector("text").textContent, "0/1");
  } finally {
    w.close();
  }
});
