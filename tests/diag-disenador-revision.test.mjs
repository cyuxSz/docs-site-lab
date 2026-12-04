// Revisión del diseñador de Mermaid tras verlo en el navegador: dibujo medible, barra alineada y rótulo de la vista previa.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const SVG = "http://www.w3.org/2000/svg";
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, msg, ms = 1500) {
  const fin = Date.now() + ms;
  for (;;) {
    const v = cond();
    if (v) return v;
    if (Date.now() > fin) assert.fail(`no ocurrió a tiempo: ${msg}`);
    await pausa(5);
  }
}
function ventana() {
  const win = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://docs.example/", pretendToBeVisual: true }).window;
  const P = win.HTMLDialogElement.prototype;
  if (typeof P.showModal !== "function") {
    P.showModal = function () { this.setAttribute("open", ""); };
    P.close = function () {
      if (!this.hasAttribute("open")) return;
      this.removeAttribute("open");
      this.dispatchEvent(new win.Event("close"));
    };
  }
  return win;
}
const { abrirDisenador } = await import("../src/lib/mermaid-disenador-ui.ts");
const css = readFileSync(new URL("../src/styles/mermaid-disenador.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

test("el destino del dibujo está conectado y medible: ni él ni sus ancestros llevan hidden; un solo dibujo visible", async () => {
  const win = ventana();
  const llamadas = [];
  const pendientes = [];
  const dibujar = (destino, texto) =>
    new Promise((res) => {
      let ancestros = [];
      for (let n = destino; n && n.localName !== "dialog"; n = n.parentElement) ancestros.push(n);
      llamadas.push({ conectado: destino.isConnected, hidden: ancestros.some((n) => n.hasAttribute("hidden")), dentroDeDialogo: !!destino.closest("dialog") });
      pendientes.push(() => {
        destino.append(win.document.createElementNS(SVG, "svg"));
        res(texto.startsWith("flowchart"));
      });
    });
  const p = abrirDisenador({ doc: win.document, dibujar, retardo: 10, texto: "flowchart LR\n  a --> b" });
  const vista = win.document.querySelector(".mdis-vista");
  await hasta(() => pendientes.length === 1, "primer dibujo");
  assert.deepEqual(llamadas[0], { conectado: true, hidden: false, dentroDeDialogo: true });
  assert.ok(vista.querySelector(".mdis-trabajo"), "mientras se dibuja va en un contenedor de trabajo");
  pendientes[0]();
  await hasta(() => !vista.querySelector(".mdis-trabajo"), "se quita la clase de trabajo");
  assert.equal(vista.querySelectorAll("svg").length, 1);
  const area = win.document.querySelector("textarea");
  area.value = "flowchart LR\n  a --> c";
  area.dispatchEvent(new win.Event("input", { bubbles: true }));
  await hasta(() => pendientes.length === 2, "segundo dibujo");
  assert.equal(llamadas[1].hidden, false);
  pendientes[1]();
  await hasta(() => !vista.querySelector(".mdis-trabajo"), "validado");
  assert.equal(vista.querySelectorAll("svg").length, 1, "sustituye al anterior");
  const bueno = vista.querySelector("svg");
  area.value = "esto no";
  area.dispatchEvent(new win.Event("input", { bubbles: true }));
  await hasta(() => pendientes.length === 3, "tercer dibujo");
  pendientes[2]();
  await hasta(() => win.document.querySelector('[role="status"]').textContent.trim() !== "", "aviso");
  assert.deepEqual([...vista.querySelectorAll("svg")], [bueno], "se conserva el anterior");
  assert.equal(vista.querySelector(".mdis-trabajo"), null);
  win.document.querySelector('button[data-cerrar="cancelar"]').click();
  await p;
});

test("css: el contenedor de trabajo es invisible pero medible y los grupos de la barra se alinean por abajo", () => {
  const trabajo = /\.mdis-trabajo\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.match(trabajo, /visibility:\s*hidden/);
  assert.match(trabajo, /position:\s*absolute/);
  assert.match(trabajo, /inset:\s*0/);
  assert.doesNotMatch(css, /display:\s*none[^}]*\}[^{]*mdis-vista|\.mdis-vista[^{]*\{[^}]*display:\s*none/);
  const grupo = /\.mdis-grupo\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.match(grupo, /align-items:\s*(flex-)?end/);
  const barra = /\.mdis-barra\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.match(barra, /align-items:\s*(flex-)?start/, "los grupos alineados arriba, sin altura forzada");
});

test("la vista previa lleva un rótulo visible (no un label) y la zona se llama por él", async () => {
  const win = ventana();
  const p = abrirDisenador({ doc: win.document, dibujar: async () => false, retardo: 10 });
  const d = win.document.querySelector("dialog");
  const vista = d.querySelector(".mdis-vista");
  const rotulo = d.querySelector(".mdis-rotulo");
  assert.ok(rotulo, "hay rótulo");
  assert.equal(rotulo.textContent.trim(), "Vista previa");
  assert.notEqual(rotulo.localName, "label");
  assert.equal(rotulo.hidden, false);
  assert.ok(rotulo.compareDocumentPosition(vista) & win.Node.DOCUMENT_POSITION_FOLLOWING, "encima de la vista");
  assert.ok(vista.getAttribute("aria-label") === "Vista previa" || vista.getAttribute("aria-labelledby") === rotulo.id);
  assert.match(css, /\.mdis-rotulo/);
  d.querySelector('button[data-cerrar="cancelar"]').click();
  await p;
});

// ---------- segunda revisión: 375 px y etiquetas legibles ----------
const ops = await import("../src/lib/mermaid-disenador.ts");

test("css: cada grupo envuelve, los campos encogen y por debajo de 720 px el grupo ocupa todo el ancho", () => {
  const grupo = /\.mdis-grupo\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.match(grupo, /flex-wrap:\s*wrap/);
  assert.match(grupo, /box-sizing:\s*border-box/);
  const campo = /\.mdis-campo\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.match(campo, /flex:\s*1\s+1\s+8rem/);
  assert.match(campo, /min-width:\s*0/);
  assert.match(css, /select[^{}]*\{[^{}]*max-width:\s*100%/, "los selects no pasan del ancho de su campo");
  const medio = /@media\s*\(max-width:\s*\d+px\)\s*\{((?:[^{}]*\{[^{}]*\})+)\s*\}/.exec(css)?.[1] ?? "";
  assert.match(medio, /\.mdis-grupo\s*\{[^}]*flex:\s*1\s+1\s+100%/, "grupo a ancho completo en pantallas estrechas");
});

test("mostrarEtiqueta deshace solo las entidades de limpiarEtiqueta, en una pasada", () => {
  assert.equal(typeof ops.mostrarEtiqueta, "function");
  for (const x of ["Motor <b>x</b>", 'di "hola"', "a|b", "Motor #1; #quot;", "#35;quot;", "#lt;", "100% ñandú (24 V)", "a > b < c", "#", "##quot;"]) {
    assert.equal(ops.mostrarEtiqueta(ops.limpiarEtiqueta(x)), x, x);
  }
  assert.equal(ops.mostrarEtiqueta("#35;quot;"), "#quot;", "no se deshace dos veces");
  assert.equal(ops.mostrarEtiqueta("#amp; #x;"), "#amp; #x;", "otras entidades no se tocan");
  assert.equal(ops.mostrarEtiqueta(undefined), "");
});

test("los selects de nodos muestran la etiqueta legible, como texto, y el value sigue siendo el id", async () => {
  const win = ventana();
  const texto = ops.anadirNodo("flowchart LR\n  a --> b", "Motor <b>x</b>");
  const p = abrirDisenador({ doc: win.document, dibujar: async () => true, texto, retardo: 10 });
  const d = win.document.querySelector("dialog");
  for (const n of ["flecha-de", "flecha-a", "forma-nodo"]) {
    const o = [...d.querySelector(`[name="${n}"]`).options].find((x) => x.value === "n1");
    assert.ok(o, n);
    assert.ok(o.textContent.includes("Motor <b>x</b>"), o.textContent);
    assert.ok(!o.textContent.includes("#lt;"));
  }
  assert.equal(d.querySelector("b"), null, "sigue siendo texto, no marcado");
  d.querySelector('button[data-cerrar="cancelar"]').click();
  await p;
});
