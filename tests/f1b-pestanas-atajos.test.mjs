// f1b · A7: solo la pestaña de la página actual lleva aria-current="page"; la sección padre lleva aria-current="true".
// f1b · A10: en proyectos solo de hardware (sin repo) no existen ni se listan los atajos a /grafo/ y /novedades/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as atajos from "../src/lib/atajos.ts";

const ruta = (rel) => new URL(`../${rel}`, import.meta.url);
const read = (rel) => readFileSync(ruta(rel), "utf8");
const BASE = "src/layouts/Base.astro";
const CSS = "src/styles/global.css";

const pestanas = async () => {
  assert.ok(existsSync(ruta("src/lib/pestanas.ts")), "falta src/lib/pestanas.ts con ariaPestana");
  const m = await import("../src/lib/pestanas.ts");
  assert.equal(typeof m.ariaPestana, "function", "pestanas.ts debe exportar ariaPestana");
  return m.ariaPestana;
};

// Pestañas de /uuv/ tal como las pinta Base.astro (projectNav: wiki = primera página de la wiki).
const TABS = [
  { id: "resumen", href: "/uuv/software/" },
  { id: "wiki", href: "/uuv/quickstart/" },
  { id: "grafo", href: "/uuv/grafo/" },
];
const marcas = (ariaPestana, current, actual) => Object.fromEntries(TABS.map((t) => [t.id, ariaPestana(t.id, current, actual, t.href)]));

// ---------- A7 ----------

test("f1b · A7 · reproducción: en Novedades (current=wiki) la pestaña Wiki no es la página actual", async () => {
  const ariaPestana = await pestanas();
  assert.equal(ariaPestana("wiki", "wiki", "/uuv/novedades/", "/uuv/quickstart/"), "true", "Wiki en Novedades: sección padre, no page");
});

test("f1b · A7 · en Comentarios, Limpieza y páginas internas de la wiki ninguna pestaña lleva page; Wiki lleva true", async () => {
  const ariaPestana = await pestanas();
  for (const actual of ["/uuv/novedades/", "/uuv/comentarios/", "/uuv/limpieza/", "/uuv/arch/control/"]) {
    const m = marcas(ariaPestana, "wiki", actual);
    assert.deepEqual(m, { resumen: undefined, wiki: "true", grafo: undefined }, actual);
  }
});

test("f1b · A7 · la pestaña cuya ruta es la página actual lleva page (con o sin barra final)", async () => {
  const ariaPestana = await pestanas();
  assert.deepEqual(marcas(ariaPestana, "wiki", "/uuv/quickstart/"), { resumen: undefined, wiki: "page", grafo: undefined });
  assert.equal(ariaPestana("wiki", "wiki", "/uuv/quickstart", "/uuv/quickstart/"), "page");
  assert.deepEqual(marcas(ariaPestana, "grafo", "/uuv/grafo/"), { resumen: undefined, wiki: undefined, grafo: "page" });
  assert.deepEqual(marcas(ariaPestana, "resumen", "/uuv/software/"), { resumen: "page", wiki: undefined, grafo: undefined });
});

test("f1b · A7 · una pestaña de otra sección nunca lleva aria-current, aunque falte href", async () => {
  const ariaPestana = await pestanas();
  assert.equal(ariaPestana("grafo", "wiki", "/uuv/grafo/", "/uuv/grafo/"), undefined);
  assert.equal(ariaPestana("wiki", "resumen", "/uuv/software/", undefined), undefined);
  assert.equal(ariaPestana("wiki", undefined, "/uuv/novedades/", "/uuv/quickstart/"), undefined);
});

test("f1b · A7 · Base.astro: las pestañas Resumen, Wiki y Grafo no deciden page solo por current", () => {
  const tabs = read(BASE).match(/<nav class="ptabs"[^]*?<\/nav>/)?.[0] ?? "";
  assert.ok(tabs, "falta <nav class=\"ptabs\">");
  for (const id of ["resumen", "wiki", "grafo"]) {
    assert.doesNotMatch(tabs, new RegExp(`current === "${id}" \\? "page"`), `${id}: aria-current="page" solo por current`);
  }
  for (const texto of ["Resumen", "Wiki", "Grafo"]) {
    const a = tabs.match(new RegExp(`<a[^>]*>${texto}</a>`))?.[0] ?? "";
    assert.match(a, /aria-current=\{ariaPestana\(/, `${texto} usa ariaPestana`);
  }
});

test("f1b · A7 · CSS: la pestaña de sección (aria-current=\"true\") conserva el resaltado", () => {
  const css = read(CSS);
  assert.match(
    css,
    /\.ptabs a\[aria-current(?:="true")?\][^{]*\{[^}]*linear-gradient/,
    "falta .ptabs a[aria-current] o .ptabs a[aria-current=\"true\"] con el degradado",
  );
});

// ---------- A10 ----------

const HW = { id: "bote", name: "Bote", software: false, disciplinas: [{ id: "electronica", etiqueta: "Electrónica", href: "/bote/electronica/" }] };
const SW = { id: "uuv", name: "UUV", wiki: "/uuv/quickstart/", software: true };

test("f1b · A10 · reproducción: rutasAtajos no da grafo ni novedades a un proyecto solo de hardware", () => {
  assert.equal(typeof atajos.rutasAtajos, "function", "atajos.ts debe exportar rutasAtajos(project)");
  const r = atajos.rutasAtajos(HW);
  assert.equal(r.grafo, undefined);
  assert.equal(r.novedades, undefined);
  assert.equal(r.wiki, undefined);
  assert.equal(atajos.destino("grafo", r), null);
  assert.equal(atajos.destino("novedades", r), null);
});

test("f1b · A10 · rutasAtajos con software conserva wiki, grafo y novedades; sin proyecto no da ninguna", () => {
  assert.equal(typeof atajos.rutasAtajos, "function", "atajos.ts debe exportar rutasAtajos(project)");
  assert.deepEqual({ ...atajos.rutasAtajos(SW) }, { wiki: "/uuv/quickstart/", grafo: "/uuv/grafo/", novedades: "/uuv/novedades/" });
  const nada = atajos.rutasAtajos(undefined);
  assert.equal(nada.grafo, undefined);
  assert.equal(nada.novedades, undefined);
  assert.equal(nada.wiki, undefined);
});

test("f1b · A10 · atajosVisibles: la ayuda de un proyecto solo de hardware no lista g w, g g ni g n", () => {
  assert.equal(typeof atajos.atajosVisibles, "function", "atajos.ts debe exportar atajosVisibles(rutas)");
  const teclas = atajos.atajosVisibles(atajos.rutasAtajos(HW)).map((a) => a.teclas.join(" "));
  for (const k of ["g w", "g g", "g n"]) assert.ok(!teclas.includes(k), `sobra ${k}`);
  for (const k of ["?", "[", "]", "f", "Ctrl K", "/"]) assert.ok(teclas.includes(k), `falta ${k}`);
});

test("f1b · A10 · atajosVisibles: con software la ayuda sigue listando todos los atajos", () => {
  assert.equal(typeof atajos.atajosVisibles, "function", "atajos.ts debe exportar atajosVisibles(rutas)");
  const vis = atajos.atajosVisibles(atajos.rutasAtajos(SW)).map((a) => a.teclas.join(" "));
  assert.deepEqual(vis, atajos.ATAJOS.map((a) => a.teclas.join(" ")));
});

test("f1b · A10 · Base.astro: el diálogo de atajos toma rutas y lista de rutasAtajos/atajosVisibles", () => {
  const src = read(BASE);
  const dlg = src.match(/<dialog class="atajos-dialog" id="atajos"[^]*?<\/dialog>/)?.[0] ?? "";
  assert.ok(dlg, "falta dialog#atajos");
  assert.doesNotMatch(dlg, /\/grafo\/`/, "data-grafo no debe construirse a mano");
  assert.doesNotMatch(dlg, /\/novedades\/`/, "data-novedades no debe construirse a mano");
  assert.doesNotMatch(dlg, /\{ATAJOS\.map\(/, "la ayuda no debe pintar ATAJOS sin filtrar");
  assert.match(dlg, /atajosVisibles\(/);
  assert.match(src, /rutasAtajos\(project\)/);
});
