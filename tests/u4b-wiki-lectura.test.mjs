import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { partirLectura } from "../src/lib/wiki-lectura.mjs";

test("lectura SSR: mueve solo el H1 al encabezado y conserva el resto del documento renderizado", () => {
  const { titulo, cuerpo } = partirLectura(
    '<h1 id="paquete"><code>modulo_demo</code></h1><h2 id="seccion">Sección</h2>' +
    '<figure><img src="/uuv/img/medicion.png" alt="Medición"><figcaption>Medición sintética</figcaption></figure>' +
    '<p><a href="#seccion">Sección</a> <a href="https://github.com/vanttec/ejemplo/blob/main/f.cpp#L12">Cita</a></p>'
  );
  assert.equal(titulo, '<h1 id="paquete"><code>modulo_demo</code></h1>');
  const fragmento = JSDOM.fragment(cuerpo);
  assert.equal(fragmento.querySelectorAll("h1").length, 0);
  assert.equal(fragmento.querySelector("h2").id, "seccion");
  assert.equal(fragmento.querySelector("figure img").getAttribute("src"), "/uuv/img/medicion.png");
  assert.equal(fragmento.querySelector("figure figcaption").textContent, "Medición sintética");
  assert.equal(fragmento.querySelector('a[href="#seccion"]').textContent, "Sección");
  assert.equal(fragmento.querySelector('a[href$="#L12"]').textContent, "Cita");
  assert.equal(partirLectura("<p>Sin título explícito</p>").titulo, undefined);
});

test("lectura SSR: título, contexto y acciones antes del texto; destinos y puntos de entrada presentes", (t) => {
  const datos = new URL("../.content/data/uuv.json", import.meta.url);
  if (!existsSync(datos)) return t.skip("sin datos locales de build");
  const p = JSON.parse(readFileSync(datos, "utf8"));
  const paquete = p.pageList.find((pag) => pag.path.startsWith("packages/") && pag.type !== "index" && pag.claims > 0);
  if (!paquete) return t.skip("el fixture local no tiene página de paquete con citas");
  const ruta = new URL("../dist" + paquete.route + "index.html", import.meta.url);
  if (!existsSync(ruta)) return t.skip("sin build");
  const d = new JSDOM(readFileSync(ruta, "utf8")).window.document;
  assert.equal(d.documentElement.dataset.enfoqueWiki, "1");
  assert.equal(d.querySelectorAll("main h1").length, 1);
  assert.equal(d.querySelector(".prose .wiki-titular h1")?.textContent?.trim(), paquete.title);
  assert.ok(d.querySelector(".wiki-intro"));
  const hijos = [...d.querySelector("article.prose").children];
  assert.ok(hijos.findIndex((e) => e.matches(".wiki-titular")) < hijos.findIndex((e) => e.matches(".pagina-cabecera")));
  assert.ok(hijos.findIndex((e) => e.matches(".pagina-cabecera")) < hijos.findIndex((e) => e.matches(".wiki-cuerpo")));
  assert.ok(d.querySelector(".wiki-cuerpo a[href*='/blob/'][href*='#L']"));
  assert.ok(d.querySelector("[data-cita]"));
  assert.ok(d.querySelector("[data-favorito]"));
  assert.ok(d.querySelector("[data-pagina-menu-btn]"));
  if (p.ramasCodigo?.length && d.querySelector("[data-rama-selector]")) assert.ok(d.querySelector("[data-rama-selector] input"));
  assert.equal(d.querySelector(".pagina-cabecera [data-barra='der']").disabled, false);
  assert.ok(d.querySelector(".ptabs[popover] a[href='/uuv/grafo/']"));
  assert.ok(d.querySelector("button[popovertarget='wiki-secciones']"));
  assert.ok(d.querySelector(".topbar .migas"));
  for (const lado of ["izq","der"]) {
    assert.ok(d.querySelector(`.pagina-cabecera [aria-controls="barra-${lado}"][aria-expanded="false"]`));
    const panel = d.getElementById(`barra-${lado}`);
    assert.ok(panel);
    assert.equal(panel.closest(".barra-caja").getAttribute("role"), "group", "es un diálogo solo mientras está abierto");
    assert.equal(panel.closest("[aria-modal]"), null);
  }
  const ind = d.querySelector("#barra-der .toc-box a");
  assert.ok(ind);
  assert.ok(d.getElementById(decodeURIComponent(ind.getAttribute("href").slice(1))));
});


test("lectura SSR: una wiki sin índice ni nodos no ofrece una acción habilitada", (t) => {
  const ruta = new URL("../dist/uuv/glosario/index.html", import.meta.url);
  if (!existsSync(ruta)) return t.skip("sin build");
  const d = new JSDOM(readFileSync(ruta, "utf8")).window.document;
  assert.equal(d.querySelector(".pagina-cabecera [data-barra='der']")?.disabled, true);
  assert.equal(d.querySelector(".pagina-cabecera [data-barra='izq']")?.disabled, false);
});


test("lectura: un diálogo nativo sobre un cajón tiene prioridad de teclado y se conserva el foco", () => {
  const { window: w } = new JSDOM(`<html data-enfoque-wiki="1"><body>
    <a class="skip-link" href="#contenido">Saltar al contenido</a>
    <div class="doc-wiki">
      <main id="contenido"><button data-barra="izq">Navegación</button></main>
      <section class="barra-caja"><nav id="barra-izq">
        <button data-barra="izq" class="barra-btn">Cerrar</button>
        <a href="/uuv/">Proyecto</a>
      </nav></section>
    </div>
    <dialog><input></dialog>
  </body></html>`, { url: "http://localhost/", runScripts: "outside-only" });
  try {
    const d = w.document;
    w.matchMedia = () => ({ matches: false, addEventListener() {} });
    w.HTMLElement.prototype.getClientRects = () => [{}];
    const js = buildSync({
      entryPoints: [fileURLToPath(new URL("../src/scripts/barras.ts", import.meta.url))],
      bundle: true, platform: "browser", format: "iife", write: false,
    }).outputFiles[0].text;
    w.eval(js);
    const entrada = d.querySelector("main button");
    const salto = d.querySelector(".skip-link");
    const panel = d.querySelector("#barra-izq");
    const primero = panel.querySelector("button");
    const ultimo = panel.querySelector("a");
    const dialogo = d.querySelector("dialog");
    const campo = dialogo.querySelector("input");
    const tecla = (key, shiftKey = false) => {
      const e = new w.KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
      d.activeElement.dispatchEvent(e);
      return e.defaultPrevented;
    };
    entrada.focus();
    const caja = d.querySelector(".barra-caja");
    assert.deepEqual([caja.getAttribute("role"), caja.hasAttribute("aria-modal")], ["group", false]);
    entrada.click();
    assert.deepEqual([caja.getAttribute("role"), caja.getAttribute("aria-modal")], ["dialog", "true"]);
    assert.equal(d.activeElement, primero);
    dialogo.setAttribute("open", "");
    campo.focus();
    for (const [key, shift] of [["Tab", false], ["Tab", true], ["Escape", false]]) {
      assert.equal(tecla(key, shift), false, `${key} pertenece al diálogo nativo`);
      assert.equal(d.activeElement, campo);
      assert.equal(d.documentElement.dataset.cajon, "izq");
    }
    assert.equal(salto.inert, true, "el enlace de salto pertenece al fondo");
    dialogo.removeAttribute("open");
    primero.focus(); // El navegador restaura este foco al cerrar el diálogo nativo.
    assert.equal(tecla("Tab", true), true);
    assert.equal(d.activeElement, ultimo);
    assert.equal(tecla("Escape"), true);
    assert.equal(d.activeElement, entrada);
    assert.equal(salto.inert, false);
    assert.deepEqual([caja.getAttribute("role"), caja.hasAttribute("aria-modal")], ["group", false]);
  } finally {
    w.close();
  }
});

test("lectura: estaciones plegadas preservan todos los nodos y el orden del artículo", () => {
  const html = '<h1 id="titulo">Artículo</h1><p id="inicio">Un <a href="#sub">avance</a>.</p>' +
    '<h2 id="uno"><em>Primera estación</em></h2><h3 id="sub">Detalle</h3>' +
    '<p>Cita <a href="https://github.com/ejemplo/blob/main/a.md#L4">original</a>.</p>' +
    '<table><tbody><tr><td>Dato</td></tr></tbody></table>' +
    '<h2 id="vacio">Sección sin cuerpo</h2><h2 id="dos">Segunda estación</h2>' +
    '<figure><img src="/figura.png" alt="Figura"><figcaption>Descripción</figcaption></figure>' +
    '<pre><code class="language-mermaid">flowchart LR</code></pre><p>Final.</p>';
  const original = JSDOM.fragment(html);
  original.querySelector("h1").remove();
  const fragmento = JSDOM.fragment(partirLectura(html).cuerpo);
  const tarjetas = [...fragmento.querySelectorAll(".wiki-estacion details")];
  assert.equal(tarjetas.length, 2);
  assert.ok(tarjetas.every((d) => !d.open && d.firstElementChild.localName === "summary"));
  assert.deepEqual(tarjetas.map((d) => d.querySelector("summary h2").id), ["uno", "dos"]);
  assert.equal(fragmento.querySelector("[id='inicio']").parentNode, fragmento);
  assert.equal(fragmento.querySelector("#vacio").parentNode, fragmento);
  assert.equal(fragmento.querySelector("#sub").closest("details"), tarjetas[0]);
  assert.equal(fragmento.querySelector("table").closest("details"), tarjetas[0]);
  assert.equal(fragmento.querySelector("figure").closest("details"), tarjetas[1]);
  assert.equal(fragmento.querySelector(".language-mermaid").closest("details"), tarjetas[1]);
  const plano = fragmento.cloneNode(true);
  for (const envoltorio of [...plano.querySelectorAll(".wiki-mapa, .wiki-estacion, .wiki-estacion details, .wiki-estacion summary, .wiki-estacion-contenido")].reverse()) {
    envoltorio.replaceWith(...envoltorio.childNodes);
  }
  assert.deepEqual([...plano.childNodes].map((n) => n.outerHTML ?? n.textContent), [...original.childNodes].map((n) => n.outerHTML ?? n.textContent));
  assert.equal(partirLectura("<p>Artículo breve.</p>").cuerpo, "<p>Artículo breve.</p>");
  assert.doesNotMatch(partirLectura(html, false).cuerpo, /<details/);
});
