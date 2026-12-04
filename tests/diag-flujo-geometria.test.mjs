// Lote diag-flujo-animado, geometría: los cables que saltan capas rodean las cajas intermedias (por arriba) y la etiqueta de un
// cable inclinado no toca su propio cable. Se evalúa la Bézier de cada `d` en varios puntos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const { parsearFlujo, construirFlujo } = await import("../src/lib/flujo.ts");
const doc = new JSDOM("<!doctype html><html><body></body></html>").window.document;
const svgDe = (texto) => {
  const datos = parsearFlujo(texto);
  assert.ok(datos, texto);
  return construirFlujo(doc, datos);
};
const cajas = (svg) => [...svg.querySelectorAll("g.flujo-caja")].map((g) => {
  const r = g.querySelector("rect");
  return { nombre: g.querySelector("text").textContent, x: +r.getAttribute("x"), y: +r.getAttribute("y"), w: +r.getAttribute("width"), h: +r.getAttribute("height") };
});
const dentro = ([x, y], r, m = 0) => x > r.x - m && x < r.x + r.w + m && y > r.y - m && y < r.y + r.h + m;
function muestras(d, n = 24) {
  const v = d.match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.equal(v.length, 8, `una Bézier cúbica: ${d}`);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, e = t * t * t;
    pts.push([a * v[0] + b * v[2] + c * v[4] + e * v[6], a * v[1] + b * v[3] + c * v[5] + e * v[7]]);
  }
  return pts;
}
const viewBox = (svg) => svg.getAttribute("viewBox").split(/\s+/).map(Number);

test("cables que saltan capas: ningún punto cae dentro de una caja ajena y el arco cabe en el viewBox", () => {
  for (const texto of ["A -> B\nB -> C\nC -> A: retorno\nA -> C", "A -> B, C\nB -> D\nA -> D"]) {
    const svg = svgDe(texto);
    const todas = cajas(svg);
    const [, , W, H] = viewBox(svg);
    for (const cable of svg.querySelectorAll("path.flujo-cable")) {
      const pts = muestras(cable.getAttribute("d"));
      const propias = todas.filter((r) => dentro(pts[0], r, 12) || dentro(pts[pts.length - 1], r, 12));
      for (const p of pts) {
        for (const r of todas) if (!propias.includes(r)) assert.ok(!dentro(p, r), `${cable.getAttribute("d")} cruza ${r.nombre} (${texto.replace(/\n/g, " | ")})`);
        assert.ok(p[0] >= 0 && p[0] <= W && p[1] >= 0 && p[1] <= H, `punto fuera del viewBox: ${p} (${W}x${H})`);
      }
    }
  }
  // El salto A -> C rodea B por arriba (el retorno ya va por abajo).
  const svg = svgDe("A -> B\nB -> C\nC -> A: retorno\nA -> C");
  const b = cajas(svg).find((r) => r.nombre === "B");
  const salto = muestras(svg.querySelectorAll("path.flujo-cable")[3].getAttribute("d"));
  assert.ok(Math.min(...salto.map((p) => p[1])) < b.y, "el arco pasa por encima de B");
});

const caja = (t) => {
  const w = 7 * [...t.textContent].length;
  const x = +t.getAttribute("x"), y = +t.getAttribute("y"), a = t.getAttribute("text-anchor");
  const x0 = a === "end" ? x - w : a === "start" ? x : x - w / 2;
  return { x: x0, y: y - 14, w, h: 16 };
};
test("etiqueta de un cable inclinado: su caja no toca el cable, ni cajas, y cabe en el viewBox", () => {
  // Subiendo (Radio abajo) y su espejo (Radio arriba, bajando).
  for (const texto of ["Sensor -> Estación\nRadio -> Estación: telemetría", "Radio -> Estación: telemetría\nSensor -> Estación"]) {
    const svg = svgDe(texto);
    const cable = svg.querySelectorAll("path.flujo-cable")[texto.startsWith("Radio") ? 0 : 1];
    const pts = muestras(cable.getAttribute("d"), 60);
    assert.notEqual(pts[0][1], pts[60][1], "el cable está inclinado");
    const etiqueta = svg.querySelector("text.flujo-etiqueta");
    const c = caja(etiqueta);
    for (const p of pts) assert.ok(!dentro(p, c), `la etiqueta pisa el cable en ${p} (caja ${JSON.stringify(c)}; ${texto.replace(/\n/g, " | ")})`);
    for (const r of cajas(svg)) assert.ok(!(c.x < r.x + r.w && r.x < c.x + c.w && c.y < r.y + r.h && r.y < c.y + c.h), `la etiqueta pisa la caja ${r.nombre}`);
    const [, , W, H] = viewBox(svg);
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= W && c.y + c.h <= H, "la etiqueta cabe en el viewBox");
  }
});

// Etiquetas centradas en el hueco, fuera de la franja de la curva: ningún cable del diagrama ni otra etiqueta ni caja la tocan.
const GRANDE = "Sensor -> Jetson: datos\nJetson -> Motores, Luces, Radio\nRadio -> Estación: telemetría";
const solapan = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
test("etiquetas: centradas, y su caja no toca ningún cable, caja ni otra etiqueta; el hueco no se ensancha de más", () => {
  for (const texto of [GRANDE, "Sensor -> Estación\nRadio -> Estación: telemetría", "Radio -> Estación: telemetría\nSensor -> Estación"]) {
    const svg = svgDe(texto);
    const [, , W, H] = viewBox(svg);
    const cables = [...svg.querySelectorAll("path.flujo-cable")].flatMap((c) => muestras(c.getAttribute("d"), 60));
    const etiquetas = [...svg.querySelectorAll("text.flujo-etiqueta")];
    const rects = etiquetas.map(caja);
    etiquetas.forEach((e, i) => {
      const c = rects[i];
      for (const p of cables) assert.ok(!dentro(p, c), `la etiqueta «${e.textContent}» pisa un cable en ${p} (${texto.replace(/\n/g, " | ")})`);
      for (const r of cajas(svg)) assert.ok(!solapan(c, r), `la etiqueta «${e.textContent}» pisa la caja ${r.nombre}`);
      rects.forEach((o, j) => assert.ok(j === i || !solapan(c, o), "dos etiquetas se pisan"));
      assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= W && c.y + c.h <= H, "la etiqueta cabe en el viewBox");
    });
  }
  const [, , ancho] = viewBox(svgDe(GRANDE));
  assert.ok(ancho <= 680, `el diagrama cabe en la columna de lectura: ${ancho}`);
  const inclinado = svgDe("Sensor -> Estación\nRadio -> Estación: telemetría").querySelector("text.flujo-etiqueta");
  assert.equal(inclinado.getAttribute("text-anchor"), "middle");
});
