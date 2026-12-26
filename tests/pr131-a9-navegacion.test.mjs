import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as pagefind from "pagefind";
import { fijarRamaResultado } from "../src/lib/pagefind-grafo.ts";
import { iniciar } from "../src/scripts/rama.ts";
import { almacenSeguro } from "../src/lib/rutas.ts";

const origen = "https://fixture.invalid";
const path = "/prueba/grafo/";
const markup = `<fieldset data-rama-selector data-proyecto="prueba">
 <label><input type="radio" name="rama" value="estable" checked data-principal="true">Estable</label>
 <label><input type="radio" name="rama" value="alternativa">Alternativa</label></fieldset>
 <p data-rama-aviso data-proyecto="prueba"></p>
 <div data-rama-proyecto="prueba" data-rama-bloque="estable"></div>
 <div data-rama-proyecto="prueba" data-rama-bloque="alternativa"></div>`;
function abrir(t, url, almacen) {
  const w = new JSDOM(markup, { url: new URL(url, origen).href }).window;
  t.after(() => w.close());
  iniciar({ document: w.document, location: w.location, history: w.history, almacen });
  return w;
}
const elegida = (w) => w.document.querySelector("input:checked").value;
const principal = (w) => w.document.querySelector('input[value="estable"]');

for (const fallo of ["cuota", "bloqueado"]) {
  test(`la elección de principal sobrevive a recarga con almacén ${fallo}`, (t) => {
    let escrituras = 0;
    const alm = almacenSeguro(() => ({
      getItem() { if (fallo === "bloqueado") throw Error(); return "alternativa"; },
      setItem() { escrituras++; throw Error("sin escritura"); },
    }));
    const w = abrir(t, path + "?rama=alternativa&q=prueba#inventario", alm);
    assert.equal(escrituras, 0);
    assert.equal(elegida(w), "alternativa");
    principal(w).click();
    assert.equal(escrituras, 1);
    assert.equal(w.location.search, "?rama=estable&q=prueba");
    assert.equal(w.location.hash, "#inventario");
    const recarga = abrir(t, w.location.href, alm);
    assert.equal(elegida(recarga), "estable");
    assert.equal(recarga.document.querySelector('[data-rama-bloque="estable"]').hidden, false);
    assert.equal(escrituras, 1, "abrir el enlace no escribe");
  });
}

test("confirmar la radio principal provisional quita el contexto retirado solo una vez", (t) => {
  const valores = new Map([["rama-codigo:prueba", "alternativa"]]);
  let escrituras = 0;
  const alm = { get: (k) => valores.get(k), set: (k, v) => { escrituras++; valores.set(k, v); } };
  const w = abrir(t, path + "?rama=retirada&node=obsoleto&q=tema#inventario", alm);
  assert.equal(elegida(w), "estable");
  assert.match(w.document.querySelector("[data-rama-aviso]").textContent, /no est/);
  principal(w).click();
  assert.equal(w.location.search, "?q=tema", "una escritura confirmada permite la URL canónica");
  assert.equal(w.location.hash, "#inventario");
  assert.equal(w.document.querySelector("[data-rama-aviso]").textContent, "");
  assert.equal(valores.get("rama-codigo:prueba"), "estable");
  principal(w).click();
  assert.equal(escrituras, 1);
});

test("el inventario ignora la rama de enlaces antiguos a Páginas y la URL no sustituye la preferencia", (t) => {
  for (const rama of ["estable", "retirada"]) {
    const w = abrir(t, path + "?vista=paginas&rama=" + rama + "&node=portada&q=tema#inventario",
      { get: () => "alternativa", set: () => assert.fail("enlace temporal") });
    assert.equal(w.location.search, "?vista=paginas&node=portada&q=tema");
    assert.equal(w.location.hash, "#inventario");
    assert.equal(elegida(w), "alternativa");
    assert.equal(w.document.querySelector('[data-rama-bloque="alternativa"]').hidden, false);
    assert.equal(w.document.querySelector('[data-rama-bloque="estable"]').hidden, true);
    assert.doesNotMatch(w.document.querySelector("[data-rama-aviso]").textContent, /no est/);
  }
});

test("Pagefind real: un resultado público con subsección abre la rama indexada sin recordar la elección", async (t) => {
  const { index } = await pagefind.createIndex();
  t.after(() => pagefind.close());
  const archivos = [
    [path, '<meta data-pagefind-meta="rama_grafo[content]" content="estable"><section data-pagefind-body><h2 id="piezas">Piezas</h2>antena demostrativa</section><div data-pagefind-ignore="all">ocultaramaprueba</div>'],
    ["/privado/grafo/", '<section data-pagefind-body>ocultaproyectoprueba</section>'],
  ];
  for (const [url, contenido] of archivos) {
    const body = url === path ? "<body>" : '<body data-pagefind-ignore="all">';
    const { errors } = await index.addHTMLFile({ url, content: '<html lang="es">' + body + contenido + "</body></html>" });
    assert.deepEqual(errors, []);
  }
  // El índice y el motor WASM son los de producción, pero todos los datos permanecen en memoria.
  const { files, errors } = await index.getFiles();
  assert.deepEqual(errors, []);
  const porRuta = new Map(files.map((f) => ["/pagefind/" + f.path, f.content]));
  t.mock.method(globalThis, "fetch", async (entrada) => {
    const u = new URL(entrada.url ?? entrada, origen);
    assert.equal(u.origin, origen);
    assert.ok(porRuta.has(u.pathname), u.pathname);
    return new Response(porRuta.get(u.pathname));
  });
  const js = Buffer.from(porRuta.get("/pagefind/pagefind.js")).toString("base64");
  const buscador = await import("data:text/javascript;base64," + js);
  await buscador.options({ highlightParam: "q", language: "es" });
  const { results } = await buscador.search("antena demostrativa");
  assert.equal(results.length, 1);
  const r = fijarRamaResultado(await results[0].data(), origen);
  assert.equal(r.sub_results.length, 1);
  for (const [href, hash] of [[r.url, ""], [r.sub_results[0].url, "#piezas"]]) {
    const u = new URL(href, origen);
    assert.deepEqual(u.searchParams.getAll("q"), ["antena", "demostrativa"]);
    assert.equal(u.pathname, path);
    assert.equal(u.hash, hash);
    assert.equal(u.searchParams.get("rama"), "estable");
    assert.equal(elegida(abrir(t, href, { get: () => "alternativa", set: () => assert.fail("enlace temporal") })), "estable");
  }
  for (const termino of ["ocultaramaprueba", "ocultaproyectoprueba"]) {
    assert.equal((await buscador.search(termino)).results.length, 0);
  }
});

test("el metadato del grafo no reescribe documentos, orígenes o subsecciones ajenos", () => {
  for (const r of [
    { url: path, meta: {} },
    { url: "/prueba/wiki/", meta: { rama_grafo: "estable" } },
    { url: "https://externo.invalid" + path, meta: { rama_grafo: "estable" } },
  ]) assert.equal(fijarRamaResultado(r, origen), r);
  const otro = "/otra/grafo/#piezas";
  const r = fijarRamaResultado({ url: path, meta: { rama_grafo: "estable" }, sub_results: [{ url: otro }] }, origen);
  assert.equal(r.sub_results[0].url, otro);
  assert.equal(r.meta.rama_grafo, undefined);
});
