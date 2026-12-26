// Ola 4 · Comparación de versiones, aviso de cambio tras auditoría y tutorial de edición.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { compararVersiones, pintarDiferencias, resumenComparacion } from "../src/lib/comparar-versiones.ts";
import { cambioTrasAuditoria } from "../src/lib/auditoria.ts";
import { tutorialEditar, tutorialesEditar } from "../src/lib/tutorial-editar.ts";

const leer = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const dif = (a, b) => compararVersiones({ md: a }, { md: b }).filas.filter((f) => f.tipo !== "igual" && f.tipo !== "salto").map((f) => `${f.tipo === "alta" ? "+" : "-"}${f.texto}`);

test("comparar: quitado, añadido, vacíos, líneas en blanco y finales de línea", () => {
  assert.deepEqual(dif("a\nb\nc\n", "a\nB\nc\n"), ["-b", "+B"]);
  assert.deepEqual(dif("", "a\nb"), ["+a", "+b"]);
  assert.deepEqual(dif("a", ""), ["-a"]);
  assert.deepEqual(dif("a\nb", "a\n\nb"), ["+"], "una línea en blanco también cuenta");
  assert.deepEqual(dif("a\n\nb", "a\nx\nb"), ["-", "+x"]);
  assert.deepEqual(dif("a\r\nb\r\n", "a\nb"), [], "solo cambian los finales de línea");
  assert.equal(resumenComparacion(compararVersiones({ md: "" }, { md: "" })), "Las dos versiones dicen lo mismo.");
});

test("comparar: el cambio de título cuenta; los tramos iguales largos se resumen con su contexto", () => {
  const largo = Array.from({ length: 30 }, (_, i) => `línea ${i}`);
  const c = compararVersiones({ titulo: "A", md: largo.join("\n") }, { titulo: "B", md: [...largo.slice(0, 15), "nueva", ...largo.slice(15)].join("\n") });
  assert.deepEqual(c.filas.map((f) => f.tipo), ["baja", "alta", "salto", "igual", "igual", "alta", "igual", "igual", "salto"]);
  assert.equal(c.filas[2].lineas, 13);
  assert.deepEqual([c.altas, c.bajas], [2, 1]);
});

test("comparar: dos textos enormes y distintos no agotan la memoria y no pierden líneas", () => {
  const n = 6000;
  const c = compararVersiones({ md: Array.from({ length: n }, (_, i) => `a${i}`).join("\n") }, { md: Array.from({ length: n }, (_, i) => `b${i}`).join("\n") });
  assert.deepEqual([c.altas, c.bajas], [n, n]);
});

test("pintar: signo y texto además del color, y el contenido nunca es HTML", () => {
  const { document } = new JSDOM("<div id=d></div>").window;
  const d = document.getElementById("d");
  pintarDiferencias(d, compararVersiones({ md: "igual\n<img src=x onerror=alert(1)>" }, { md: "igual\nnuevo" }), { antes: "la versión 2", despues: "la actual" });
  assert.equal(d.querySelector("img"), null);
  assert.equal(d.querySelector("del").textContent, "−Quitado: <img src=x onerror=alert(1)>");
  assert.equal(d.querySelector("ins").textContent, "+Añadido: nuevo");
  assert.match(d.querySelector(".hw-dif-leyenda").textContent, /− Solo en la versión 2.*\+ Solo en la actual/);
  assert.match(d.querySelector(".hw-dif-resumen").textContent, /1 línea quitada y 1 línea añadida/);
});

test("auditoría: avisa solo si está auditada y se guardó después", () => {
  const a = (estado, cambiado) => ({ estado, cambiado });
  const t = "2026-12-03T12:00:00.000Z";
  assert.equal(cambioTrasAuditoria(a("auditada", t), "2026-12-03T12:00:01.000Z"), true);
  assert.equal(cambioTrasAuditoria(a("auditada", t), t), false);
  assert.equal(cambioTrasAuditoria(a("auditada", t), "2026-12-01T00:00:00.000Z"), false);
  assert.equal(cambioTrasAuditoria(a("en-revision", t), "2026-12-04T00:00:00.000Z"), false);
  for (const raro of [null, undefined, {}, a("auditada", null), a("auditada", "ayer")]) assert.equal(cambioTrasAuditoria(raro, "2026-12-04T00:00:00.000Z"), false);
  assert.equal(cambioTrasAuditoria(a("auditada", t), undefined), false);
});

test("tutorial: cuatro pasos con el parser de siempre, en el área que tenga el proyecto; gana el de la wiki", () => {
  const md = leer("plantillas/tutoriales/editar-paginas.md");
  const t = tutorialEditar({ id: "uuv", disciplinas: { mecanica: {}, electronica: {} }, pageList: [] }, md);
  assert.equal(t.pasos.length, 4);
  assert.equal(t.route, "/uuv/rutas/editar-paginas/");
  assert.equal(t.disciplina, "electronica");
  assert.match(t.pasos.map((p) => `${p.titulo} ${p.objetivo}`).join(" "), /página.*foto.*tabla.*Guarda/s);
  assert.equal(tutorialEditar({ id: "m", disciplinas: { mecanica: {} }, pageList: [] }, md).pasos[0].enlace.href, "/m/mecanica/?p=ensamble");
  assert.equal(tutorialEditar({ id: "x", pageList: [] }, md), null);
  assert.equal(tutorialEditar({ id: "x", disciplinas: { electronica: {} }, pageList: [{ path: "rutas/editar-paginas.md" }] }, md), null);
  assert.equal(tutorialEditar({ id: "x", disciplinas: { electronica: {} }, pageList: [{ path: "rutas/editar-paginas/index.md" }] }, md), null, "misma dirección: gana la de la wiki");
  assert.ok(existsSync(new URL("../src/pages/[project]/rutas/[tutorial].astro", import.meta.url)));
  assert.doesNotMatch(JSON.stringify(t), /[{}]area|\{pagina\}/);
});

test("tutorial: cada área tiene el suyo y, tras crear la página, los pasos vuelven al área y no a una página ajena", () => {
  const md = leer("plantillas/tutoriales/editar-paginas.md");
  const dos = { id: "uuv", disciplinas: { mecanica: {}, electronica: {} }, pageList: [] };
  const lista = tutorialesEditar(dos, md);
  assert.deepEqual(lista.map((t) => [t.disciplina, t.route]), [["electronica", "/uuv/rutas/editar-paginas/"], ["mecanica", "/uuv/rutas/editar-paginas-mecanica/"]]);
  for (const t of lista) {
    assert.deepEqual(tutorialEditar(dos, md, t.disciplina), t, "el enlace de cada área lleva a su tutorial");
    assert.deepEqual(t.pasos.slice(1).map((p) => p.enlace.href), Array(3).fill(`/uuv/${t.disciplina}/`));
    for (const p of t.pasos.slice(1)) assert.match(p.objetivo, /la página que creaste/);
  }
  assert.deepEqual(tutorialesEditar({ ...dos, pageList: [{ path: "rutas/editar-paginas.md" }] }, md), []);
  assert.deepEqual(tutorialesEditar({ ...dos, pageList: [{ path: "rutas/editar-paginas-mecanica.md" }] }, md).map((t) => t.disciplina), ["electronica"]);
  assert.equal(tutorialEditar({ ...dos, disciplinas: { electronica: {} } }, md, "mecanica"), null);
});
