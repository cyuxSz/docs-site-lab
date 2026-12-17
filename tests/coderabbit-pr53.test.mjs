// CodeRabbit PR #53: el eco asíncrono de `toggle` al cargar no debe pisar la preferencia; rutas no pinta índices vacíos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const lib = await import("../src/lib/nav-grupos.ts");

test("filtroEcoToggle: ignora el eco inicial y guarda los cambios del usuario", () => {
  const f = lib.filtroEcoToggle(true);
  assert.equal(f(true), false, "eco de la apertura inicial");
  assert.equal(f(false), true, "el usuario cierra");
  assert.equal(f(true), true, "el usuario reabre");
  const g = lib.filtroEcoToggle(false);
  assert.equal(g(true), true, "el usuario abre antes de que llegue ningún eco");
  assert.equal(g(false), true, "y vuelve a cerrar: se guarda");
});

test("jsdom: el grupo actual con preferencia «cerrado» no la pisa al cargar", async () => {
  const dom = new JSDOM(`<details open data-nav-grupo="a"><summary>a</summary></details>`);
  const d = dom.window.document.querySelector("details");
  const alm = {};
  const guardar = lib.filtroEcoToggle(true);
  d.open = true;
  d.addEventListener("toggle", () => { if (guardar(d.open)) alm.a = d.open; });
  d.dispatchEvent(new dom.window.Event("toggle")); // eco asíncrono de la carga
  assert.equal(alm.a, undefined);
  d.open = false;
  d.dispatchEvent(new dom.window.Event("toggle"));
  assert.equal(alm.a, false);
});

test("rutas conserva los roles y no ofrece un índice de página a ningún ancho", () => {
  const src = read("src/pages/[project]/[...slug].astro");
  assert.match(src, /\{!esRutas && toc\.length > 1 && \(\s*<nav class="toc-movil toc-box"/, "el índice adaptativo se omite en rutas");
  assert.match(src, /const hayCajonDer = \(!esRutas && toc\.length > 1\)/);
  assert.match(src, /data-barra="der"\s+disabled=\{!hayCajonDer\}/);

  const html = new URL("../dist/uuv/rutas/index.html", import.meta.url);
  if (!existsSync(html)) return; // Sin build se conserva la guarda de la plantilla.
  const { window } = new JSDOM(readFileSync(html, "utf8"));
  try {
    const d = window.document;
    assert.equal(d.querySelectorAll('nav[aria-label="En esta página"], #barra-der .toc').length, 0);
    const boton = d.querySelector(".pagina-cabecera [data-barra=der]");
    assert.ok(boton?.disabled, "el acceso compartido por móvil y escritorio no abre un cajón vacío");
    assert.equal(boton.getAttribute("aria-expanded"), "false");
    assert.ok(d.querySelectorAll(".rutas-roles input[name=rol]").length > 1);
    assert.ok(d.querySelector(".rutas-panel[data-rol]:not([hidden]) .rutas-pasos a[href]"));
  } finally {
    window.close();
  }
});
