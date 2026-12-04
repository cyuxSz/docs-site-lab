// Lote R7 · Alta más fluida: anclas estables en /guia/agregar-proyecto/ y enlaces «Ver en la guía» de la checklist.
// Comprobaciones estáticas sobre la fuente de la guía, contrastadas con lo que devuelve checklistProyecto.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Con core.autocrlf el árbol de trabajo puede traer CRLF: se normaliza.
const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const GUIA = "src/pages/guia/agregar-proyecto.astro";
const HREF_GUIA = "/guia/agregar-proyecto/";
const IDS = ["alta", "kit", "wiki", "notion", "publicar", "editores", "auditar", "revision"];

const lib = await import("../src/lib/admin-proyectos.ts").catch(() => ({}));
const cuerpo = () => leer(GUIA).replace(/^---[\s\S]*?\n---\s*\n/, "");
const h2 = () => [...cuerpo().matchAll(/<h2\b([^>]*)>([\s\S]*?)<\/h2>/g)].map((m) => ({ id: m[1].match(/\bid="([^"]*)"/)?.[1] ?? null, texto: m[2].replace(/<[^>]+>/g, "").trim() }));

test("c13 · los ocho <h2> de la guía tienen id estables, en orden: alta, kit, wiki, notion, publicar, editores, auditar, revision", () => {
  const titulos = h2();
  assert.equal(titulos.length, 8, "siguen siendo ocho secciones");
  assert.deepEqual(titulos.map((t) => t.id), IDS);
  // El id corresponde al contenido de su sección, no solo a la posición.
  const esperado = { alta: /alta/i, kit: /kit/i, wiki: /wiki/i, notion: /Notion/, publicar: /publicar/i, editores: /editores/i, auditar: /Auditar/i, revision: /revisi[oó]n/i };
  for (const t of titulos) assert.match(t.texto, esperado[t.id], `#${t.id} → «${t.texto}»`);
  titulos.forEach((t, i) => assert.ok(t.texto.startsWith(`${i + 1}. `), `se conserva la numeración: «${t.texto}»`));
});

test("c13 · los id no se repiten, son literales y la guía sigue sin script ni atributos calculados", () => {
  const c = cuerpo();
  const ids = [...c.matchAll(/\bid="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual([...ids].sort(), ["contenido", ...IDS].sort(), "solo el id del main y los ocho de las secciones");
  assert.equal(new Set(ids).size, ids.length, "sin id repetidos");
  assert.doesNotMatch(c, /=\{/, "sin atributos calculados");
  assert.doesNotMatch(c, /<script\b/, "sin script");
});

test("c12 · todo enlace «Ver en la guía» de la checklist apunta a un id que existe en la guía", () => {
  assert.equal(typeof lib.checklistProyecto, "function");
  const existentes = new Set(h2().map((t) => t.id));
  const variantes = [
    { id: "usv", repo: "vanttec/usv_software", rama: "main", disciplinas: ["electronica"], estado: "borrador" },
    { id: "usv", repo: "vanttec/usv_software", rama: "develop", disciplinas: [], estado: "activo" },
    { id: "dron-hw", repo: "", soloHardware: true, disciplinas: ["mecanica"], estado: "borrador" },
    { id: "dron-hw", repo: "", soloHardware: true, disciplinas: ["electronica", "mecanica"], estado: "activo" },
  ];
  for (const v of variantes) {
    for (const p of lib.checklistProyecto(v).pasos) {
      assert.equal(typeof p.guia, "string", `el paso «${p.titulo}» no tiene enlace a la guía`);
      assert.ok(p.guia.startsWith(`${HREF_GUIA}#`), `${p.guia} apunta a la guía`);
      const ancla = p.guia.slice(HREF_GUIA.length + 1);
      assert.ok(existentes.has(ancla), `la guía no tiene la sección #${ancla} (paso «${p.titulo}»)`);
    }
  }
});
