import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { crearRenderizador, montarVisores } from "../src/lib/hardware-md.ts";

const archivo = "3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a90";
const respaldo = "0b1c2d3e-4f50-4a61-9b72-8c9d0e1f2a3c";
const md = ["```kicad", `archivo: ${archivo}`, `respaldo: ${respaldo}`, "titulo: Potencia", "```", ""].join("\n");
const SCH = '(kicad_sch (version 20251024) (generator "eeschema"))';
const url = (id) => `/api/archivos/?proyecto=uuv&id=${id}`;
const diferida = () => {
  let resolver;
  const promesa = new Promise((r) => { resolver = r; });
  return { promesa, resolver };
};

function preparar(t) {
  const { window: win } = new JSDOM("", { url: "https://docs.example/uuv/electronica/" });
  t.after(() => win.close());
  const { document: doc } = win;
  doc.body.replaceChildren(crearRenderizador(win, { proyecto: "uuv" }).fragmento(md));
  const fig = doc.querySelector(".hw-kicad");
  const enlaces = [...fig.querySelectorAll("a")];
  const reloj = [];
  win.requestAnimationFrame = (f) => reloj.push(f);
  const montar = (kicad = {}, vistaPrevia = false) => montarVisores(doc.body, md, {
    proyecto: "uuv", slug: "potencia", vistaPrevia, descargar() {},
    kicad: { webgl2: () => true, leer: async () => SCH, cargarScript: async () => {}, ...kicad },
  });
  const estado = () => fig.getAttribute("data-kicad-estado");
  const region = () => fig.querySelector("[role=region]");
  const aviso = () => fig.querySelector("[role=status]");
  const comprobarEnlaces = () => {
    assert.deepEqual([...fig.querySelectorAll("a")], enlaces, "no sustituir ni quitar los enlaces");
    assert.deepEqual(enlaces.map((a) => a.getAttribute("href")), [url(archivo), url(respaldo)]);
    for (const enlace of enlaces) {
      enlace.focus();
      assert.equal(doc.activeElement, enlace);
    }
  };
  return { win, doc, fig, reloj, montar, estado, region, aviso, comprobarEnlaces };
}

test("muestra el mismo indicador durante lectura, script y primer dibujo, sin esconder los enlaces", async (t) => {
  const { win, doc, fig, reloj, montar, estado, region, aviso, comprobarEnlaces } = preparar(t);
  const lectura = diferida();
  const script = diferida();
  const iniciaScript = diferida();
  let lecturas = 0;
  let visor;
  let dibujo = false;
  win.customElements.define("kicanvas-embed", class extends win.HTMLElement {
    connectedCallback() {
      visor = doc.createElement("kc-schematic-viewer");
      visor.update_theme = () => {};
      visor.viewer = { paint() {}, draw() { win.requestAnimationFrame(() => { dibujo = true; }); } };
      this.attachShadow({ mode: "open" }).appendChild(visor);
    }
  });
  const opciones = {
    leer(href) { assert.equal(href, url(archivo)); lecturas++; return lectura.promesa; },
    cargarScript() { iniciaScript.resolver(); return script.promesa; },
  };
  const montaje = montar(opciones);
  const mensaje = aviso();
  const recinto = region();
  const sigueCargando = () => {
    assert.equal(estado(), "cargando");
    assert.equal(aviso(), mensaje);
    assert.equal(region(), recinto);
    assert.equal(recinto.getAttribute("aria-busy"), "true");
    comprobarEnlaces();
  };
  assert.ok(mensaje);
  assert.match(mensaje.textContent, /Cargando visor de KiCad…/);
  assert.equal(mensaje.closest('[aria-busy="true"]'), null, "el lector de pantalla puede anunciar el estado");
  assert.match(recinto.getAttribute("aria-label"), /KiCad.*Potencia/);
  sigueCargando();
  await montar(opciones);
  assert.equal(lecturas, 1, "montar dos veces no duplica la carga");
  assert.equal(fig.querySelectorAll("[role=status]").length, 1);
  assert.equal(fig.querySelector("kicanvas-embed"), null);

  lectura.resolver(SCH);
  await iniciaScript.promesa;
  sigueCargando();
  assert.equal(fig.querySelector("kicanvas-embed"), null);
  script.resolver();
  await montaje;
  sigueCargando();

  visor.loaded = true;
  visor.dispatchEvent(new win.Event("kicanvas:load", { composed: true }));
  await Promise.resolve();
  sigueCargando();
  assert.equal(dibujo, false);
  for (const cuadro of reloj.splice(0)) {
    cuadro(0);
    if (!dibujo) assert.equal(estado(), "cargando");
  }
  assert.equal(dibujo, true);
  assert.equal(estado(), "listo");
  assert.equal(region(), recinto);
  assert.match(recinto.getAttribute("aria-label"), /Esquemático de KiCad/);
  assert.equal(recinto.hasAttribute("aria-busy"), false);
  assert.equal(aviso(), null);
  comprobarEnlaces();
});

test("sin WebGL2 o con error de descarga/archivo/script quita la carga y ofrece las alternativas", async (t) => {
  const falla = async () => { throw new Error("fallo simulado"); };
  for (const opciones of [
    { webgl2: () => false, leer: () => assert.fail("sin WebGL no debe iniciar la descarga") },
    { leer: falla },
    { leer: async () => "no es KiCad" },
    { cargarScript: falla },
  ]) {
    const { fig, montar, estado, region, aviso, comprobarEnlaces } = preparar(t);
    await montar(opciones);
    assert.equal(estado(), "error");
    assert.equal(region(), null);
    assert.match(aviso().textContent, /No se pudo mostrar el visor de KiCad.*respaldo.*descarga/);
    assert.equal(fig.querySelector("kicanvas-embed, [aria-busy]"), null);
    comprobarEnlaces();
    await montar(opciones);
    assert.equal(fig.querySelectorAll("[role=status]").length, 1);
  }
});

test("si vence la espera interna conserva el visor y deja una alternativa sin anunciar éxito ni error", async (t) => {
  const { win, fig, montar, estado, region, aviso, comprobarEnlaces } = preparar(t);
  let vencer;
  win.setTimeout = (f) => { vencer = f; return 1; };
  win.customElements.define("kicanvas-embed", class extends win.HTMLElement {
    connectedCallback() { this.attachShadow({ mode: "open" }); }
  });
  await montar();
  assert.equal(estado(), "cargando");
  assert.ok(aviso());
  vencer();
  await Promise.resolve();
  assert.equal(estado(), "listo", "fin de la espera: se revela lo que haya");
  assert.equal(aviso(), null);
  assert.equal(region().hasAttribute("aria-busy"), false);
  assert.ok(fig.querySelector("kicanvas-embed"));
  const nota = fig.querySelector(".hw-kicad-nota");
  assert.match(nota.textContent, /^Si el visor no aparece, usa el respaldo o descarga el archivo\.$/);
  assert.equal(nota.closest("[role=status], [aria-live]"), null);
  comprobarEnlaces();
});

test("en la vista previa no arranca KiCad ni aparece un indicador que no se resolvería", async (t) => {
  const { montar, estado, region, aviso, comprobarEnlaces } = preparar(t);
  await montar({ webgl2: () => assert.fail("no montar el visor en la vista previa") }, true);
  assert.equal(estado(), null);
  assert.equal(region(), null);
  assert.equal(aviso(), null);
  comprobarEnlaces();
});

test("el marcador reserva el alto del lienzo y no depende de animación", () => {
  const css = (rel) => readFileSync(new URL(`../src/styles/${rel}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const global = css("global.css");
  const local = css("kicad-lienzo.css");
  const lienzo = global.match(/figure\.hw-kicad kicanvas-embed\s*\{([^}]+)\}/)?.[1] ?? "";
  const altura = lienzo.match(/(?:^|;)\s*height:\s*([^;]+)/)?.[1];
  const minima = lienzo.match(/min-height:\s*([^;]+)/)?.[1];
  assert.ok(altura && minima);
  assert.ok(local.includes(`min-height: max(${minima}, ${altura})`));
  assert.doesNotMatch(local, /(?:animation|transition)\s*:/);
});
