// Ola 3 · Leer sin esfuerzo: idea y evidencia de cada bloque, paso a paso en Enfoque, enlaces, impresión y Ctrl+F.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";
import { partirLectura } from "../src/lib/wiki-lectura.mjs";
import { bloquesSinIdea } from "../tools/bloques-md.mjs";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const leer = (rel) => readFileSync(join(RAIZ, rel), "utf8").replace(/\r\n/g, "\n");
const cita = (n) => `<a href="https://github.com/equipo/repo/blob/abc/src/f.py#L${n}"><code>f.py:${n}</code></a>`;
const IDEA = "<blockquote>\n<p><strong>Idea:</strong> el sub mantiene la <em>profundidad</em>.</p>\n</blockquote>";
const bloque = (cuerpo, i = 0) => JSDOM.fragment(cuerpo).querySelectorAll(".wiki-estacion > details")[i];
const sinEspacios = (s) => s.replace(/\s+/g, "");

// ---------- Idea ----------
test("idea: la que escribió el autor queda a la vista en el título del bloque cerrado, con sus enlaces y formato", () => {
  const b = bloque(partirLectura(`<h2 id="a">Control</h2>\n${IDEA}\n<p>Detalle.</p>`).cuerpo);
  assert.equal(b.open, false);
  assert.equal(b.querySelector("summary h2").textContent, "Control");
  assert.equal(b.querySelector("summary .wiki-idea").textContent, "Idea: el sub mantiene la profundidad.");
  assert.ok(b.querySelector(".wiki-idea em"));
  assert.equal(b.querySelector(".wiki-idea strong").className, "sr-only", "«Idea:» se anuncia, no se repite a la vista");
  assert.equal(b.querySelector(".wiki-estacion-contenido").textContent.trim(), "Detalle.", "no sale dos veces");
});

test("idea: si falta, sale solo el título; una cita normal o una idea en otro sitio no se tocan", () => {
  for (const html of [
    '<h2 id="a">Control</h2><p>Un párrafo largo que nadie debe recortar.</p>',
    '<h2 id="a">Control</h2><blockquote><p>Una cita cualquiera.</p></blockquote><p>Más.</p>',
    `<h2 id="a">Control</h2><p>Antes.</p>${IDEA}`,
    '<h2 id="a">Control</h2><blockquote><p><strong>Idea:</strong> uno.</p><p>Otro párrafo.</p></blockquote>',
  ]) {
    const b = bloque(partirLectura(html).cuerpo);
    assert.equal(b.querySelector("summary").textContent, "Control");
    assert.equal(b.querySelector(".wiki-idea"), null);
  }
});

test("auditoría: avisa de los bloques sin idea y entiende código, H2 vacíos y páginas sin bloques", () => {
  const md = ["# Página", "", "## Con idea", "", "> **Idea:** una frase.", "", "Texto.", "## Sin idea", "Texto.", "```bash", "## no es título", "ls", "```", "## Vacío", "", "## Otra sin idea ##", "", "- a"].join("\n");
  assert.deepEqual(bloquesSinIdea(md), ["Sin idea", "Otra sin idea"]);
  assert.deepEqual(bloquesSinIdea("# Solo título\n\nTexto."), []);
  assert.match(leer("tools/fetch.mjs"), /console\.warn\([^\n]*sin idea/, "el build avisa y sigue");
});

const python = ["python3", "python"].find((bin) => spawnSync(bin, ["--version"]).status === 0);
test("wiki_claims.py check: avisa de los bloques sin idea con su línea, sin fallar", (t) => {
  if (!python) return t.skip("sin Python");
  const dir = mkdtempSync(join(tmpdir(), "ola3-kit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(join(RAIZ, "plantillas/kit"), dir, { recursive: true });
  mkdirSync(join(dir, "openwiki/packages"));
  writeFileSync(join(dir, "openwiki/packages/a.md"), "# A\n\n## Con idea\n\n> **Idea:** una.\n\n## Sin idea\n\n```\n## código\n```\n");
  const r = spawnSync(python, ["tools/wiki_claims.py", "check"], { cwd: dir, encoding: "utf8", env: { ...process.env, PYTHONUTF8: "1" } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const avisos = r.stdout.split(/\r?\n/).filter((l) => l.startsWith("AVISO"));
  assert.equal(avisos.length, 1, r.stdout);
  assert.match(avisos[0], /openwiki\/packages\/a\.md:7 {2}Sin idea/);
});

// ---------- Evidencia ----------
test("evidencia: el grupo de citas que cierra el bloque va en «Ver evidencia», cerrado y con su rótulo", () => {
  for (const grupo of [
    `<p>${cita(1)}, ${cita(2)} y ${cita(3)}.</p>`,
    `<ul>\n<li>${cita(1)}</li>\n<li>${cita(2)}</li>\n</ul>`,
    `<h3 id="ev">Evidencia</h3>\n<ul><li>${cita(1)}</li></ul>`,
    `<p><strong>Citas al código:</strong></p><p>${cita(4)}</p>`,
  ]) {
    const b = bloque(partirLectura(`<h2 id="a">A</h2><p>Detalle con ${cita(9)} dentro.</p>${grupo}`).cuerpo);
    const ev = b.querySelector(".wiki-estacion-contenido > details.wiki-evidencia:last-child");
    assert.ok(ev, grupo);
    assert.equal(ev.open, false);
    assert.equal(ev.querySelector("summary").textContent, "Ver evidencia");
    assert.equal(sinEspacios(ev.textContent.replace("Ver evidencia", "")), sinEspacios(JSDOM.fragment(grupo).textContent));
    assert.equal(ev.contains(b.querySelector('a[href$="#L9"]')), false, "la cita dentro de una frase se queda en su frase");
  }
});

test("evidencia: no arranca citas de una frase ni de una lista explicada, ni deja un bloque vacío", () => {
  for (const html of [
    `<p>El control vive en ${cita(1)}.</p>`,
    `<p>Texto.</p><ul><li>${cita(1)}: arranca el nodo</li><li>${cita(2)}</li></ul>`,
    `<p>Se configura en:</p><ul><li>${cita(1)}</li></ul>`,
    `<p>Texto.</p><p><a href="https://example.com/#L1">fuera</a></p>`,
    `<p>${cita(1)}</p><p>Cierre.</p>`,
    `<p>${cita(1)}</p>`,
  ]) assert.equal(bloque(partirLectura(`<h2 id="a">A</h2>${html}`).cuerpo).querySelector(".wiki-evidencia"), null, html);
});

test("no se pierde nada: el texto, los enlaces, las imágenes y los id son los mismos antes y después", () => {
  const html = `<h1 id="t">Página</h1><p>Intro.</p><h2 id="a">uuv_navigation_interfaces</h2>${IDEA}<h3 id="a1">Detalle</h3><p>Frase ${cita(1)}.</p>` +
    `<table><tbody><tr><td>Dato</td></tr></tbody></table><img src="/x.png" alt="X"><h3 id="a2">Evidencia</h3><ul><li>${cita(2)}</li></ul>` +
    `<h2 id="vacio">Vacío</h2><h2 id="b">B</h2><pre><code>x = 1</code></pre><p>${cita(3)}</p>`;
  const antes = JSDOM.fragment(html);
  const { titulo, cuerpo, bloques } = partirLectura(html);
  const despues = JSDOM.fragment(titulo + cuerpo);
  assert.equal(bloques, 2);
  assert.equal(despues.querySelectorAll(".wiki-evidencia").length, 2);
  despues.querySelectorAll(".wiki-evidencia > summary").forEach((s) => s.remove());
  assert.equal(sinEspacios(despues.textContent), sinEspacios(antes.textContent), "mismo texto y en el mismo orden");
  for (const [sel, attr] of [["a", "href"], ["img", "src"], ["[id]", "id"]]) {
    const lista = (f) => [...f.querySelectorAll(sel)].map((e) => e.getAttribute(attr));
    assert.deepEqual(lista(despues), lista(antes), sel);
  }
});

test("títulos: un nombre largo solo puede cortarse tras «_» o «/» y su texto no cambia", () => {
  const { titulo, cuerpo } = partirLectura('<h1>uuv_navigation_interfaces</h1><h2 id="a">Entrada/salida</h2><p>x</p>');
  assert.equal(titulo, "<h1>uuv_<wbr>navigation_<wbr>interfaces</h1>");
  assert.equal(bloque(cuerpo).querySelector("h2").innerHTML, "Entrada/salida", "uno corto queda igual");
  const css = leer("src/styles/global.css");
  assert.match(css, /\.prose :is\(h1, h2, h3, h4\) \{ overflow-wrap: break-word; \}/);
});

// ---------- Navegador ----------
const js = buildSync({ entryPoints: [join(RAIZ, "src/scripts/lectura.ts"), join(RAIZ, "src/scripts/barras.ts")], outdir: "x", bundle: true, splitting: false, platform: "browser", format: "iife", write: false }).outputFiles.map((f) => f.text);
const PAGINA = `<h1>P</h1><p id="intro">Intro.</p><h2 id="uno">Uno</h2>${IDEA}<p id="d1">Detalle uno.</p>` +
  `<h2 id="dos">Dos</h2><p id="d2">Detalle dos con motores.</p><p id="e2">${cita(1)}</p><h2 id="vacio">Vacío</h2>` +
  '<h2 id="tres">Tres</h2><p>Detalle tres.</p><p id="fin">Fin.</p>';
const NAV = leer("src/components/WikiLectura.astro").match(/<nav class="wiki-pasos"[\s\S]*?<\/nav>/)[0];
const ventanas = [];
after(() => ventanas.forEach((w) => w.close()));

function abrir({ hash = "", busca = "", guardado = {}, enfoque = false } = {}) {
  const { window: w } = new JSDOM(`<!doctype html><html data-cuenta-lectura="ana" data-enfoque-wiki="1"${enfoque ? ' data-enfoque="1"' : ""}><body>
    <main><div data-pagina data-route="/uuv/p/"></div><article class="prose"><div class="wiki-cuerpo">${partirLectura(PAGINA).cuerpo}</div>${NAV}</article>
    <button data-barra="izq"></button><button data-boton-enfoque>Enfoque</button></main>
    <div data-resaltado hidden><span data-resaltado-texto></span></div></body></html>`,
  { url: `https://docs.ejemplo/uuv/p/${busca}${hash}`, runScripts: "outside-only", pretendToBeVisual: true });
  ventanas.push(w);
  w.matchMedia = () => ({ matches: false, addEventListener() {} });
  w.saltos = [];
  w.Element.prototype.scrollIntoView = function () { w.saltos.push(this); };
  for (const [k, v] of Object.entries({ ...guardado, ...(enfoque ? { "wiki:enfoque": "1" } : {}) })) w.localStorage.setItem(k, v);
  js.forEach((codigo) => w.eval(codigo));
  const d = w.document;
  const paneles = [...d.querySelectorAll(".wiki-estacion > details")];
  return {
    w, d, paneles,
    visibles: () => paneles.filter((p) => !p.closest("[hidden]")).map((p) => p.querySelector("h2").id),
    pulsar: (sel) => d.querySelector(sel).click(),
    paso: () => d.querySelector("[data-paso-actual]").textContent,
    nav: d.querySelector("[data-wiki-pasos]"),
  };
}

test("normal: todos los bloques cerrados y agrupados por nombre (abrir uno cierra los demás, también sin JavaScript)", () => {
  const { paneles, nav, visibles } = abrir();
  assert.ok(paneles.every((p) => !p.open));
  assert.deepEqual(paneles.map((p) => p.getAttribute("name")), ["wiki-bloque", "wiki-bloque", "wiki-bloque"]);
  assert.equal(nav.hidden, true);
  assert.deepEqual(visibles(), ["uno", "dos", "tres"]);
});

test("Enfoque: un solo bloque, contador, Anterior y «Revisado, siguiente», que se guarda en el dispositivo", () => {
  const p = abrir();
  p.pulsar("[data-boton-enfoque]");
  assert.equal(p.nav.hidden, false);
  assert.deepEqual(p.visibles(), ["uno"]);
  assert.equal(p.paso(), "Bloque 1 de 3");
  assert.equal(p.paneles[0].open, true);
  assert.equal(p.d.getElementById("intro").closest("[hidden]"), null, "lo que va antes del primer bloque se lee con él");
  assert.equal(p.d.querySelector("[data-paso-anterior]").disabled, true);
  assert.equal(p.d.querySelector("[data-paso-siguiente]").textContent, "Revisado, siguiente");
  p.pulsar("[data-paso-siguiente]");
  assert.deepEqual(p.visibles(), ["dos"]);
  assert.equal(p.paso(), "Bloque 2 de 3");
  assert.equal(p.d.activeElement, p.paneles[1].querySelector("summary"), "el foco pasa al bloque nuevo");
  assert.deepEqual(JSON.parse(p.w.localStorage.getItem("cuenta:ana:lectura:bloques:/uuv/p/")), ["uno"]);
  assert.equal(p.d.querySelector("[data-paso-revisados]").textContent, "Revisados: 1");
  assert.equal(p.paneles[0].querySelector(".wiki-revisado").textContent, "Revisado");
  p.pulsar("[data-paso-siguiente]");
  assert.equal(p.d.getElementById("vacio").closest("[hidden]"), null, "un H2 suelto se lee con el bloque que le sigue");
  p.pulsar("[data-paso-siguiente]");
  assert.deepEqual(p.visibles(), ["tres"], "en el último se queda");
  assert.equal(p.d.querySelector("[data-paso-revisados]").textContent, "Revisados: 3");
  p.pulsar("[data-paso-anterior]");
  assert.deepEqual(p.visibles(), ["dos"]);
});

test("Enfoque: salir vuelve al mismo bloque, abierto y a la vista; entrar con uno abierto empieza en él", () => {
  const p = abrir();
  p.paneles[1].open = true;
  p.pulsar("[data-boton-enfoque]");
  assert.deepEqual(p.visibles(), ["dos"]);
  p.w.saltos.length = 0;
  p.pulsar("[data-boton-enfoque]");
  assert.deepEqual(p.visibles(), ["uno", "dos", "tres"]);
  assert.equal(p.d.querySelectorAll("[hidden][data-fuera-de-paso], [data-fuera-de-paso]").length, 0);
  assert.equal(p.paneles[1].open, true);
  assert.equal(p.w.saltos.at(-1), p.paneles[1]);
  assert.equal(p.nav.hidden, true);
});

test("Enfoque: al salir con el foco en la barra de pasos, el foco pasa al bloque; si estaba en otro sitio no se mueve", () => {
  const p = abrir();
  p.pulsar("[data-boton-enfoque]");
  p.d.querySelector("[data-paso-siguiente]").focus();
  p.pulsar("[data-boton-enfoque]");
  assert.equal(p.d.activeElement, p.paneles[0].querySelector("summary"));
  const boton = p.d.querySelector("[data-boton-enfoque]");
  p.pulsar("[data-boton-enfoque]");
  boton.focus();
  p.pulsar("[data-boton-enfoque]");
  assert.equal(p.d.activeElement, boton);
});

test("Enfoque recordado: empieza en el primer bloque sin revisar; un guardado roto no rompe la página", () => {
  assert.deepEqual(abrir({ enfoque: true, guardado: { "cuenta:ana:lectura:bloques:/uuv/p/": '["uno"]' } }).visibles(), ["dos"]);
  assert.deepEqual(abrir({ enfoque: true, guardado: { "cuenta:ana:lectura:bloques:/uuv/p/": "{roto" } }).visibles(), ["uno"]);
});

test("#ancla: abre su bloque y, si el destino está en la evidencia, también «Ver evidencia»; en Enfoque cambia de paso", () => {
  const normal = abrir({ hash: "#d2" });
  assert.equal(normal.paneles[1].open, true);
  assert.equal(normal.paneles[1].querySelector(".wiki-evidencia").open, false);
  assert.equal(abrir({ hash: "#e2" }).paneles[1].querySelector(".wiki-evidencia").open, true);
  const foco = abrir({ hash: "#d2", enfoque: true });
  assert.deepEqual(foco.visibles(), ["dos"]);
  assert.equal(foco.paso(), "Bloque 2 de 3");
  assert.deepEqual(abrir({ hash: "#fin", enfoque: true }).visibles(), ["tres"]);
  // Un enlace de la propia página también cambia de paso.
  const a = foco.d.createElement("a");
  a.href = "#uno";
  foco.d.querySelector("main").append(a);
  a.click();
  assert.deepEqual(foco.visibles(), ["uno"]);
});

test("buscador: ?q= abre el bloque de la primera coincidencia, también en Enfoque", () => {
  const normal = abrir({ busca: "?q=motores" });
  assert.deepEqual(normal.paneles.map((p) => p.open), [false, true, false]);
  assert.deepEqual(abrir({ busca: "?q=motores", enfoque: true }).visibles(), ["dos"]);
  // Al terminar de cargar (pageshow), el ancla no quita de la vista la coincidencia; sin búsqueda, sí manda el ancla.
  for (const [busca, visible] of [["?q=motores", "dos"], ["", "uno"]]) {
    const p = abrir({ busca, hash: "#uno", enfoque: true });
    if (!busca) {
      const a = p.d.createElement("a");
      a.href = "#dos";
      p.d.querySelector("main").append(a);
      a.click();
      assert.deepEqual(p.visibles(), ["dos"]);
      p.w.history.replaceState(null, "", "#uno");
    }
    p.w.dispatchEvent(new p.w.Event("pageshow"));
    assert.deepEqual(p.visibles(), [visible], busca);
  }
});

test("Ctrl+F: si el navegador encuentra texto en un bloque oculto por Enfoque, se muestra ese bloque", () => {
  const p = abrir({ enfoque: true });
  p.paneles[2].parentElement.dispatchEvent(new p.w.Event("beforematch", { bubbles: true }));
  assert.deepEqual(p.visibles(), ["tres"]);
  assert.match(leer("src/scripts/bloques.ts"), /"until-found"/);
});

test("imprimir: todo abierto y visible, también desde Enfoque; al terminar vuelve a como estaba", () => {
  const p = abrir({ enfoque: true });
  const antes = [...p.d.querySelectorAll("details")].map((x) => x.open);
  p.w.dispatchEvent(new p.w.Event("beforeprint"));
  assert.ok([...p.d.querySelectorAll("details")].every((x) => x.open));
  assert.ok(p.paneles.every((x) => !x.hasAttribute("name")), "con nombre común solo podría haber uno abierto");
  assert.deepEqual(p.visibles(), ["uno", "dos", "tres"]);
  p.w.dispatchEvent(new p.w.Event("afterprint"));
  assert.deepEqual([...p.d.querySelectorAll("details")].map((x) => x.open), antes);
  assert.ok(p.paneles.every((x) => x.getAttribute("name") === "wiki-bloque"));
  assert.deepEqual(p.visibles(), ["uno"]);
});

test("estilos: sin JavaScript imprime todo; la barra de pasos cabe a 360 px y sus botones miden 44 px", () => {
  const css = leer("src/styles/pagina.css");
  assert.match(css, /@media print[\s\S]*:is\(\.wiki-estacion > details, \.wiki-evidencia\)::details-content \{ content-visibility: visible; \}/);
  assert.match(css, /\.wiki-pasos \{[^}]*flex-wrap: wrap/);
  assert.match(css, /\.wiki-pasos button \{[^}]*min-height: 44px/);
  assert.match(css, /\.wiki-pasos button:focus-visible \{ outline: 2px/);
  assert.match(css, /\.wiki-mapa \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
});

test("si la sesión pasa a otra cuenta sin recargar, se quitan las marcas «Revisado» de la anterior", () => {
  const p = abrir({ enfoque: true, guardado: { "cuenta:ana:lectura:bloques:/uuv/p/": '["uno"]' } });
  assert.equal(p.paneles[0].querySelector(".wiki-revisado").textContent, "Revisado");
  p.d.dispatchEvent(new p.w.Event("vtdocs-cuenta-invalidada"));
  assert.equal(p.d.querySelector(".wiki-revisado"), null);
  assert.ok(!/1/.test(p.d.querySelector("[data-paso-revisados]").textContent));
  assert.equal(p.w.localStorage.getItem("cuenta:ana:lectura:bloques:/uuv/p/"), '["uno"]', "lo guardado de la otra cuenta sigue ahí");
});
