// Ola 6 · Enlazar otra página desde el editor: búsqueda por título en software, electrónica y mecánica, con teclado o dedo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { marked } from "marked";
import { abrirEditor, INDICE } from "./fixtures/ola6-editor.mjs";
import { buscarDestinos, destinosSoftware, mdEnlace } from "../src/lib/enlazar-pagina.ts";
import { prepararDom } from "./fixtures/dom-editor.mjs";

const json = (datos) => ({ ok: true, status: 200, headers: new Headers(), json: async () => datos });
const WIKI = { nodes: [{ label: "Navegación", route: "/demo/navegacion/" }, { label: "Control", route: "/demo/packages/control/" }] };
const api = (url) => (url.pathname === "/demo/paginas.json" ? json(WIKI) : url.searchParams.get("disciplina") === "mecanica" ? json({ yo: "edi", paginas: [{ slug: "casco", titulo: "Casco [v2]" }] }) : null);
async function abrirDialogo(e) {
  e.$("[data-hw-insertar-enlace]").click();
  await e.hasta(() => e.$("#hw-enlazar").open, "el diálogo");
}
const opciones = (e) => [...e.$("#hw-enlazar-lista").children].map((li) => li.firstChild.textContent);
const escribir = (e, v) => { e.$("#hw-enlazar-buscar").value = v; e.$("#hw-enlazar-buscar").dispatchEvent(new e.w.Event("input", { bubbles: true })); };

test("con teclado: busca sin acentos entre las tres áreas, se elige con flechas e Intro y el enlace entra en el cursor", async (t) => {
  const e = await abrirEditor(t, { api });
  await e.editar();
  e.$("#hw-md").value = "antes  después";
  e.$("#hw-md").setSelectionRange(6, 6);
  await abrirDialogo(e);
  const campo = e.$("#hw-enlazar-buscar");
  assert.equal(e.w.document.activeElement, campo);
  await e.hasta(() => opciones(e).length === 5, "las tres áreas");
  assert.deepEqual([...e.$("#hw-enlazar-lista").children].map((li) => li.lastChild.textContent), ["Electrónica", "Electrónica", "Software", "Software", "Mecánica"]);
  escribir(e, "navegacion");
  assert.deepEqual(opciones(e), ["Navegación"]);
  escribir(e, "c");
  assert.deepEqual(opciones(e), ["Control", "Casco [v2]", "PCB", "Navegación"], "primero los que empiezan así");
  e.tecla(campo, "ArrowDown");
  assert.equal(campo.getAttribute("aria-activedescendant"), "hw-enlazar-1");
  assert.equal(e.$("#hw-enlazar-1").getAttribute("aria-selected"), "true");
  e.tecla(campo, "Enter");
  await e.hasta(() => /Casco/.test(e.$("#hw-md").value), "el enlace");
  assert.equal(e.$("#hw-md").value, "antes [Casco \\[v2\\]](/demo/mecanica/?p=casco) después");
  assert.equal(e.$("#hw-enlazar").open, false);
});

test("con el dedo: tocar elige; lo seleccionado queda como texto y una selección de varias líneas no se borra", async (t) => {
  const e = await abrirEditor(t, { api });
  await e.editar();
  const md = e.$("#hw-md");
  for (const [texto, a, b, final] of [["ver aquí.", 4, 8, "ver [aquí](/demo/electronica/?p=dos)."], ["ver aquí ya", 3, 9, "ver [aquí](/demo/electronica/?p=dos) ya"], ["uno\ndos", 0, 7, "uno\ndos[Dos](/demo/electronica/?p=dos)"]]) {
    md.value = texto;
    md.setSelectionRange(a, b);
    await abrirDialogo(e);
    escribir(e, "dos");
    e.$("#hw-enlazar-0").firstChild.click();
    await e.hasta(() => md.value !== texto, "el enlace");
    assert.equal(md.value, final);
  }
});

test("cancelar no cambia nada; sin conexión siguen las páginas de esta disciplina, se avisa y al reabrir se vuelve a pedir", async (t) => {
  let red = false;
  const e = await abrirEditor(t, { api: (url) => { const r = api(url); if (r && !red) throw new TypeError("red"); return r; } });
  await e.editar();
  await abrirDialogo(e);
  await e.hasta(() => /puede faltar alguna/.test(e.$("[data-hw-enlazar-estado]").textContent), "el aviso");
  assert.deepEqual(opciones(e), ["PCB", "Dos"]);
  e.$("[data-hw-enlazar-cerrar]").click();
  assert.equal(e.$("#hw-md").value, "");
  red = true;
  await abrirDialogo(e);
  await e.hasta(() => opciones(e).length === 5, "todas");
  assert.equal(e.$("[data-hw-enlazar-estado]").textContent, "");
});

test("mdEnlace: el título se lee tal cual y la dirección no lleva nada del título, así que renombrar no rompe el enlace", () => {
  for (const titulo of ["A [b] *c* `d` <e> \\ f_g_h", "Página", "I&D &copy; &amp; &#35;"]) {
    const h = marked.parseInline(mdEnlace({ titulo, href: "/uuv/a/", area: "" }));
    assert.equal(h.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"), titulo);
  }
  assert.equal(mdEnlace({ titulo: "Nuevo", href: "/u/e/?p=x", area: "" }).split("](")[1], mdEnlace({ titulo: "Viejo", href: "/u/e/?p=x", area: "" }).split("](")[1]);
  assert.match(mdEnlace({ titulo: "x", href: "/u/a(b)/", area: "" }), /\(\/u\/a%28b%29\/\)$/);
});

test("datos raros: respuestas sin páginas o rutas de fuera no salen; la lista tiene tope", () => {
  assert.deepEqual(destinosSoftware(null), []);
  assert.deepEqual(destinosSoftware({ nodes: [null, {}, { label: "x", route: "//fuera.com" }, { label: "x", route: "javascript:1" }] }), []);
  const muchas = Array.from({ length: 500 }, (_, i) => ({ titulo: `P ${i}`, href: `/${i}`, area: "" }));
  assert.equal(buscarDestinos(muchas, "").length, 30);
  assert.deepEqual(buscarDestinos(muchas, "499 p").map((d) => d.titulo), ["P 499"]);
});

test("editor visual: lo seleccionado en un párrafo es el texto; si abarca varios, no se borra", async () => {
  const dom = prepararDom();
  const { montarCrepe } = await import("../src/lib/editor-visual-crepe.ts");
  const { TextSelection } = await import("@milkdown/kit/prose/state");
  const raiz = dom.window.document.createElement("div");
  dom.window.document.body.append(raiz);
  const ed = await montarCrepe(raiz, "uno dos\n\ntres\n");
  const elegir = (a, b) => ed.vista.dispatch(ed.vista.state.tr.setSelection(TextSelection.create(ed.vista.state.doc, a, b)));
  const poner = (d) => ed.insertarMarkdown(mdEnlace(d, ed.textoSeleccionado()), { enLinea: true });
  elegir(5, 8);
  poner({ titulo: "T", href: "/uuv/electronica/?p=x", area: "" });
  assert.equal(ed.getMarkdown(), "uno [dos](/uuv/electronica/?p=x)\n\ntres\n");
  elegir(1, ed.vista.state.doc.content.size - 1);
  poner({ titulo: "T", href: "/a/", area: "" });
  assert.equal(ed.getMarkdown(), "uno [dos](/uuv/electronica/?p=x)\n\ntres[T](/a/)\n");
  await ed.destruir();
});

test("editor visual: si lo seleccionado lleva una imagen, el enlace va después y la imagen se queda", async () => {
  const dom = prepararDom();
  const { montarCrepe } = await import("../src/lib/editor-visual-crepe.ts");
  const { TextSelection } = await import("@milkdown/kit/prose/state");
  const raiz = dom.window.document.createElement("div");
  dom.window.document.body.append(raiz);
  const ed = await montarCrepe(raiz, "uno ![foto](/a.png) dos\n");
  const doc = ed.vista.state.doc;
  ed.vista.dispatch(ed.vista.state.tr.setSelection(TextSelection.create(doc, 1, 1 + doc.firstChild.content.size)));
  ed.insertarMarkdown(mdEnlace({ titulo: "T", href: "/a/", area: "" }, ed.textoSeleccionado()), { enLinea: true });
  assert.match(ed.getMarkdown(), /^uno !\[foto\]\(\/a\.png\) dos\[T\]\(\/a\/\)\n$/);
  await ed.destruir();
});

test("editor visual: los espacios de los extremos de la selección quedan fuera del enlace", async () => {
  const dom = prepararDom();
  const { montarCrepe } = await import("../src/lib/editor-visual-crepe.ts");
  const { TextSelection } = await import("@milkdown/kit/prose/state");
  const raiz = dom.window.document.createElement("div");
  dom.window.document.body.append(raiz);
  const ed = await montarCrepe(raiz, "uno dos tres\n");
  ed.vista.dispatch(ed.vista.state.tr.setSelection(TextSelection.create(ed.vista.state.doc, 4, 9)));
  ed.insertarMarkdown(mdEnlace({ titulo: "T", href: "/a/", area: "" }, ed.textoSeleccionado()), { enLinea: true });
  assert.equal(ed.getMarkdown(), "uno [dos](/a/) tres\n");
  await ed.destruir();
});

test("tablero: una lista de piezas que llega tarde no pisa la de la consulta siguiente", async (t) => {
  const respuesta = (datos) => ({ ok: true, status: 200, headers: new Headers(), json: async () => datos });
  const pieza = (titulo) => ({ piezas: [{ titulo, tipo: "kicad", estado: "rota", revision: "", slug: "pcb", pagina: "PCB" }] });
  let soltar, consultas = 0;
  const lenta = new Promise((r) => (soltar = r));
  const e = await abrirEditor(t, { tablero: true, api: (url, init) => {
    if (url.searchParams.has("piezas")) return ++consultas === 1 ? lenta : respuesta(pieza("Nueva"));
    if (init.method === "POST") return respuesta({ paginas: JSON.parse(init.body).orden.map((slug) => INDICE.find((p) => p.slug === slug)) });
    return null;
  } });
  const lista = () => e.$("[data-hw-panel-piezas-lista]").textContent;
  await e.hasta(() => consultas === 1, "la primera consulta");
  e.$("[data-hw-organizar]").click();
  [...e.w.document.querySelectorAll("button.hw-mover-btn")].find((b) => b.getAttribute("aria-disabled") !== "true").click();
  await e.hasta(() => /Nueva/.test(lista()), "la segunda lista");
  soltar(respuesta(pieza("Vieja")));
  await new Promise((r) => setTimeout(r, 30));
  assert.match(lista(), /Nueva/);
  assert.doesNotMatch(lista(), /Vieja/);
});
