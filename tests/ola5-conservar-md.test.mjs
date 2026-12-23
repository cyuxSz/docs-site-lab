// Ola 5 · El editor no estropea el Markdown (src/lib/conservar-md.ts), con el editor visual de verdad montado en jsdom.
import { test } from "node:test";
import assert from "node:assert/strict";
import { prepararDom } from "./fixtures/dom-editor.mjs";

const dom = prepararDom();
const { montarCrepe } = await import("../src/lib/editor-visual-crepe.ts");
const { conservar, partir, representable, restaurarSaltos, unir } = await import("../src/lib/conservar-md.ts");

const PAGINA = `---
title:   "Control"   # nota
owner: '@ana'
type: page
---

# Control

Un párrafo con __negritas__, _cursiva_ y a_b_c.
Segunda línea.

> **Idea:** mantiene la profundidad.

* Vale 1 [\`a.py:1\`](../../src/a.py#L1)
* Vale 2 [\`b_c.py:2-3\`](../../src/b_c.py#L2-L3)
* Vale 3

| Pin|Uso |
|---|:-:|
| 1|\`x_y\`|
| 2 | [\`a.py:9\`](../../src/a.py#L9)|

<details>
<summary>Más</summary>

Texto <kbd>Ctrl</kbd>

</details>

<!-- comentario -->

~~~mermaid
graph TD
  A-->B
~~~

\`\`\`python
x  =  1   
\`\`\`

***

Final.


`;

async function editar(md, cambio) {
  const raiz = dom.window.document.createElement("div");
  dom.window.document.body.append(raiz);
  const { bom, cabecera, cuerpo } = partir(md);
  const ed = await montarCrepe(raiz, cuerpo);
  const inicial = ed.getMarkdown();
  const apto = representable(cuerpo, inicial);
  cambio?.(ed.vista);
  const r = conservar(cuerpo, inicial, ed.getMarkdown());
  await ed.destruir();
  return { apto, exacto: r.exacto, md: unir(md, { bom, cabecera, cuerpo: r.md }) };
}
// Cambia un texto dentro del documento del editor, como si se escribiera.
const escribir = (de, a) => (vista) => {
  let pos = -1;
  vista.state.doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text.includes(de)) pos = p + n.text.indexOf(de);
  });
  assert.ok(pos >= 0, `no está «${de}»`);
  vista.dispatch(vista.state.tr.insertText(a, pos, pos + de.length));
};

test("abrir y no tocar nada devuelve los mismos bytes, también con CRLF y BOM", async () => {
  for (const md of [PAGINA, PAGINA.replace(/\n/g, "\r\n"), `\ufeff${PAGINA}`, "sin salto final", "\n\n# Con blancos antes\n"]) {
    const r = await editar(md);
    assert.equal(r.apto, true);
    assert.equal(r.md, md);
  }
});

test("cambiar un párrafo solo cambia ese párrafo; lo demás queda byte por byte", async () => {
  for (const fin of ["\n", "\r\n"]) {
    const md = PAGINA.replace(/\n/g, fin);
    const r = await editar(md, escribir("Final.", "Final nuevo."));
    assert.ok(r.exacto);
    assert.equal(r.md, md.replace("Final.", "Final nuevo."));
  }
});

test("cambiar un punto de una lista o una fila de una tabla no toca las demás líneas ni sus citas", async () => {
  const lista = await editar(PAGINA, escribir("Vale 3", "Vale 33"));
  assert.equal(lista.md, PAGINA.replace("Vale 3", "Vale 33"));
  const tabla = await editar(PAGINA, escribir("Uso", "Función"));
  const antes = PAGINA.split("\n");
  const cambiadas = tabla.md.split("\n").flatMap((l, i) => (l === antes[i] ? [] : [l.replace(/\s+/g, " ")]));
  assert.equal(tabla.md.split("\n").length, antes.length);
  assert.ok(cambiadas.length >= 1 && cambiadas.length <= 2, JSON.stringify(cambiadas)); // la cabecera y, por el ancho, su separador
  assert.match(cambiadas[0], /\| Pin \| Función \|/);
});

test("añadir o quitar bloques conserva los vecinos", async () => {
  const sin = await editar(PAGINA, (vista) => {
    vista.state.doc.forEach((n, p) => {
      if (n.textContent === "Final.") vista.dispatch(vista.state.tr.delete(p, p + n.nodeSize));
    });
  });
  assert.equal(sin.md.trimEnd(), PAGINA.replace("***\n\nFinal.\n\n\n", "***"));
  const con = await editar(PAGINA, (vista) => {
    const { schema, tr } = vista.state;
    vista.dispatch(tr.insert(0, schema.nodes.paragraph.create(null, schema.text("Primero"))));
  });
  assert.equal(con.md, PAGINA.replace("# Control\n", "Primero\n\n# Control\n"));
});

test("lo que el editor visual no sabe representar se detecta y va como texto", async () => {
  for (const md of ["Ver [x][1].\n\n[1]: https://a.b\n", "Texto[^1].\n\n[^1]: nota\n"]) assert.equal((await editar(md)).apto, false, md);
  assert.equal(representable("a\n\nb\n", "a\n"), false);
  assert.equal(representable("a b\n", "a c\n"), false);
});

test("si no se puede separar lo que no se tocó, se dice y no se pierde lo escrito", () => {
  assert.deepEqual(conservar("a\n\nb\n", "a\n", "a\n\nnuevo\n"), { md: "a\n\nnuevo\n", exacto: false });
});

test("casos trampa del encabezado: vacío, raya normal, sin cerrar y con CRLF", () => {
  assert.deepEqual(partir(""), { bom: "", cabecera: "", cuerpo: "" });
  assert.equal(partir("---\n\nTexto\n\n---\n\nMás\n").cabecera, "");
  assert.equal(partir("---\ntitle: x\nsin cerrar\n").cabecera, "");
  assert.deepEqual(partir("\ufeff---\r\ntitle: x\r\n---\r\n\r\n# X\r\n"), { bom: "\ufeff", cabecera: "---\ntitle: x\n---\n\n", cuerpo: "# X\n" });
});

test("saltos mezclados: cada línea que no cambió conserva el suyo y las nuevas usan el más común", () => {
  assert.equal(restaurarSaltos("a\r\nb\nc\r\nd", "a\nb\nX\nc\nd"), "a\r\nb\nX\r\nc\r\nd");
  assert.equal(restaurarSaltos("a\nb", "a\nc"), "a\nc");
  assert.equal(restaurarSaltos("a\rb\r", "a\nb\n"), "a\rb\r");
});
