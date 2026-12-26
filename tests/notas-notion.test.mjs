// Notas destacadas de Notion (<aside>) al importar un .zip: se convierten en citas sin tocar el código ni perder texto.
import { test } from "node:test";
import assert from "node:assert/strict";
import { notasACitas, reescribirMd } from "../src/lib/importar-plan.ts";

test("una nota pasa a cita, con sus párrafos, listas y enlaces", () => {
  assert.equal(notasACitas("Antes\n\n<aside>\n💡 No conectar.\n\n- [uno](a.md)\n\n</aside>\n\nDespués\n"), "Antes\n\n> 💡 No conectar.\n>\n> - [uno](a.md)\n\nDespués\n");
  assert.equal(notasACitas("Antes\n<aside>\nx\n</aside>\nDespués"), "Antes\n\n> x\n\nDespués");
  assert.equal(notasACitas("<aside>\r\nx\r\n</aside>\r\nfin"), "> x\n\nfin");
  assert.equal(notasACitas("<aside>\n\n \nx\n\n\ny\n \n\n</aside>"), "> x\n>\n>\n> y");
  assert.equal(notasACitas(`<aside>${"\n".repeat(5000)}</aside>`), "");
  assert.equal(notasACitas("- a\n    <aside>\n    x\n    </aside>"), "- a\n\n    > x");
});

test("código, notas sin cerrar o anidadas y menciones en una frase quedan igual", () => {
  for (const md of ["```html\n<aside>\nx\n</aside>\n```", "<aside>\nsin cerrar", "usa <aside> aquí\n</aside>", "`<aside>`\n", "sin notas\r\n"]) assert.equal(notasACitas(md), md);
  for (const md of ["<aside>\n<aside>\nx\n</aside>\n</aside>", "    <aside>\n    x\n    </aside>"]) assert.equal(notasACitas(md), md);
});

test("un cerco dentro de la nota sigue siendo código de la cita", () => {
  assert.equal(notasACitas("<aside>\n```\na\n```\n</aside>\n<aside>\nb\n</aside>"), "> ```\n> a\n> ```\n\n> b");
});

test("un </aside> dentro de un bloque de código no cierra la nota y los saltos de línea explícitos se conservan", () => {
  assert.equal(notasACitas("<aside>\n```html\n</aside>\n```\nfin\n</aside>"), "> ```html\n> </aside>\n> ```\n> fin");
  assert.equal(notasACitas("<aside>\nuno  \ndos\n   \n</aside>"), "> uno  \n> dos");
});

test("al reescribir una nota se respetan los enlaces de sus ejemplos", () => {
  const md = notasACitas("<aside>\n~~~md\n[ejemplo](b.md)\n~~~\n</aside>\n[ver](b.md)");
  const ctx = { ruta: "a.md", proyecto: "uuv", disciplina: "electronica", slugs: new Map([["b.md", "b"]]), subidas: new Map() };
  assert.equal(reescribirMd(md, ctx), "> ~~~md\n> [ejemplo](b.md)\n> ~~~\n\n[ver](/uuv/electronica/?p=b)");
});
