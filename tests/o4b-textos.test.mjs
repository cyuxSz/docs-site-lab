// Lote O4b · Textos: el límite del reloj del dispositivo (en /leer-sin-conexion/ y en el README) y los ajustes de la
// guía /guia/instalar-app/ (menú ⋮ de Chrome, iOS sin depender de la etiqueta exacta, sin «entra al portal»).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const decodificar = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
const sinEtiquetas = (s) => decodificar(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const cuerpo = (rel) => leer(rel).replace(/^---[\s\S]*?\n---\s*\n/, "");

const GUIA = "src/pages/guia/instalar-app.astro";
const LSC = "src/pages/leer-sin-conexion.astro";

function seccionGuia(id) {
  const partes = cuerpo(GUIA).split(/(?=<h2\b)/).filter((p) => p.startsWith("<h2"));
  const p = partes.find((x) => new RegExp(`^<h2\\b[^>]*\\bid="${id}"`).test(x));
  assert.ok(p, `falta la sección ${id}`);
  return sinEtiquetas(p);
}

function seccionReadme(titulo) {
  const r = leer("README.md");
  const i = r.search(new RegExp(`^## ${titulo.replace(/[()]/g, "\\$&")}\\s*$`, "m"));
  assert.ok(i >= 0, `falta «## ${titulo}»`);
  const fin = r.indexOf("\n## ", i + 1);
  return r.slice(i, fin < 0 ? undefined : fin);
}

// Rastro de la app anterior, armado por partes como en tests/o4a-guia-instalar.test.mjs.
const RASTRO = [new RegExp(["ta", "uri"].join(""), "i"), /\brust\b/i];

// ---------- 7. Límite del reloj ----------

test("o4b c7 · /leer-sin-conexion/ avisa en «Qué debes saber» que con el reloj atrasado las copias pueden durar más de 7 o 30 días", () => {
  const notas = cuerpo(LSC).match(/<section class="lsc-notas">[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.ok(notas, "falta la sección «Qué debes saber»");
  const items = [...notas.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => sinEtiquetas(m[1]));
  const reloj = items.filter((t) => /reloj/i.test(t));
  assert.equal(reloj.length, 1, `un solo punto sobre el reloj: ${JSON.stringify(items)}`);
  assert.match(reloj[0], /atrasad|se atrasa/i);
  assert.match(reloj[0], /\b7\b/);
  assert.match(reloj[0], /\b30\b/);
  assert.ok(reloj[0].split(/\s+/).length <= 30, "frase corta");
  assert.ok(items.length <= 5, "la lista sigue siendo corta");
  for (const re of RASTRO) assert.doesNotMatch(leer(LSC), re);
});

test("o4b c7 · README «App (PWA offline)» menciona el límite del reloj (sin cifras: el test de O4a solo admite la de MB)", () => {
  const s = seccionReadme("App (PWA offline)");
  const lineas = s.split("\n").filter((l) => /reloj/i.test(l));
  assert.equal(lineas.length, 1, "una línea sobre el reloj");
  assert.match(lineas[0], /atrasad|se atrasa/i);
  assert.match(lineas[0], /más tiempo|más de lo|siguen? (vigentes?|disponibles?)/i);
  for (const re of RASTRO) assert.doesNotMatch(s, re);
});

// ---------- 8. Guía de instalar ----------

test("o4b c8 · guía: el menú de Chrome es ⋮; ⋯ solo puede aparecer para Edge", () => {
  const t = sinEtiquetas(cuerpo(GUIA));
  const des = seccionGuia("desinstalar");
  assert.match(des, /⋮/, "desinstalar nombra el menú ⋮");
  assert.match(des, /⋮[^.]*\bChrome\b|\bChrome\b[^.]*⋮/, "⋮ va con Chrome");
  for (const m of t.matchAll(/⋯/g)) {
    const cerca = t.slice(Math.max(0, m.index - 15), m.index + 15);
    assert.match(cerca, /\bEdge\b/, `⋯ solo para Edge: «${cerca}»`);
  }
});

test("o4b c8 · guía iOS: botón Compartir y la opción para agregar a la pantalla de inicio, sin depender de la etiqueta exacta", () => {
  const ios = seccionGuia("ios");
  assert.match(ios, /\bSafari\b/);
  assert.match(ios, /Compartir/);
  assert.match(ios, /agregar[^.]*pantalla de inicio/i);
  assert.doesNotMatch(ios, /«Agregar a inicio»/, "no exige la etiqueta exacta, que cambia entre versiones de iOS");
});

test("o4b c8 · guía: sin el «entra al portal» redundante antes de instalar", () => {
  const t = sinEtiquetas(cuerpo(GUIA));
  assert.doesNotMatch(t, /entra al portal/i);
  assert.match(t, /\binicio\b/, "se conserva el enlace al inicio");
  assert.match(cuerpo(GUIA), /href="\/acerca\/"/, "se conserva el enlace a /acerca/");
});
