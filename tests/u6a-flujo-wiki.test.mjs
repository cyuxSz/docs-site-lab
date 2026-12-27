import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { JSDOM } from "jsdom";
import { flujoPaquete } from "../src/lib/flujo-paquete.ts";
import { rosDeRama } from "../src/lib/ramas.ts";
import { nodosPaqueteRamas } from "../src/lib/rama-elegida.ts";

const nodo = (id, label, category, opciones = {}) => ({ id, label, category, configs: [], ...opciones });
const arista = (source, target, kind) => ({ source, target, kind, label: null, file: "fuente.cpp", line: 1 });

test("diagrama de paquete: interfaces reales sin truncar ni incluir el plan, con distintas entradas y salidas por rama", async () => {
  const nodoActivo = nodo("pkg/control", "control", "ros2_node", { package: "pkg", status: "en_uso" });
  const topicos = ["/a", "/b", "/c", "/d", "/e"].map((t) => nodo(t, t, "ros2_topic"));
  const principal = {
    nodes: [
      nodoActivo, ...topicos,
      nodo("servicio", "/orden", "ros2_service"),
      nodo("accion", "/seguir", "ros2_action"),
      nodo("legado", "control_anterior", "ros2_node", { package: "pkg", status: "legado" }),
      nodo("plan", "previsto", "ros2_node", { package: "pkg", status: "en_uso", plan: true }),
    ],
    edges: [
      ...topicos.map((t) => arista(t.id, nodoActivo.id, "sub")),
      arista("/a", nodoActivo.id, "sub"),
      arista(nodoActivo.id, "/a", "pub"),
      arista("servicio", nodoActivo.id, "cli"),
      arista(nodoActivo.id, "servicio", "srv"),
      arista(nodoActivo.id, "accion", "act_srv"),
      arista("falta", nodoActivo.id, "sub"),
      arista("/b", "legado", "sub"),
      arista("/c", "plan", "sub"),
      arista("/e", nodoActivo.id, "plan"),
    ],
  };
  assert.deepEqual(flujoPaquete(principal, "pkg"), {
    recibe: [
      { titulo: "Tópicos a los que se suscribe", items: ["/a", "/b", "/c", "/d", "/e"] },
      { titulo: "Servicios que llama", items: ["/orden"] },
    ],
    hace: ["control"],
    entrega: [
      { titulo: "Tópicos que publica", items: ["/a"] },
      { titulo: "Servicios que atiende", items: ["/orden"] },
      { titulo: "Acciones que ofrece", items: ["/seguir"] },
    ],
  });
  assert.deepEqual(flujoPaquete({ nodes: [nodoActivo, ...topicos], edges: [arista("/e", nodoActivo.id, "sub")] }, "pkg"), {
    recibe: [{ titulo: "Tópicos a los que se suscribe", items: ["/e"] }],
    hace: ["control"],
    entrega: [],
  });
  assert.equal(flujoPaquete(principal, "otro"), null);
  assert.equal(flujoPaquete(null, "pkg"), null);
  assert.equal(flujoPaquete({ nodes: [nodoActivo], edges: [] }, "pkg"), null);
});

const dist = (ruta) => new URL(`../dist/uuv/${ruta}/index.html`, import.meta.url);
function buscarFlujo() {
  const paquetes = new URL("../dist/uuv/packages/", import.meta.url);
  if (!existsSync(paquetes)) return null;
  const datos = new URL("../.content/data/uuv.json", import.meta.url);
  const proyecto = existsSync(datos) ? JSON.parse(readFileSync(datos, "utf8")) : null;
  let candidatas = 0;
  for (const entrada of readdirSync(paquetes, { withFileTypes: true })) {
    if (!entrada.isDirectory()) continue;
    const ruta = dist(`packages/${entrada.name}`);
    if (!existsSync(ruta)) continue;
    const html = readFileSync(ruta, "utf8");
    const { window } = new JSDOM(html);
    try {
      const d = window.document;
      const radios = [...d.querySelectorAll("[data-rama-selector] input")];
      const principal = radios.find((r) => r.dataset.principal === "true")?.value;
      const alterna = radios.find((r) => r.value !== principal)?.value;
      const bloques = [...d.querySelectorAll(".wiki-flujo")];
      if (!principal || !alterna || !d.querySelector("[data-cita]")) continue;
      // Un paquete sin interfaces en una rama no tiene diagrama en ella: no cuenta.
      if (nodosPaqueteRamas(proyecto, entrada.name).filter((r) => flujoPaquete(rosDeRama(proyecto, r.id), entrada.name)).length > 1) candidatas++;
      if (bloques.length > 1) return { html, principal, alterna };
    } finally { window.close(); }
  }
  assert.equal(candidatas, 0, "hay paquetes con interfaces en dos ramas, pero ninguno pinta sus diagramas");
  return null;
}

test("SSR de la Wiki: un diagrama de tres pasos numerados por rama y editorial intacto", (t) => {
  const pagina = buscarFlujo();
  if (!pagina) return t.skip("sin build local con dos ramas y citas");
  const { window: w } = new JSDOM(pagina.html);
  try {
    const d = w.document;
    const bloques = [...d.querySelectorAll(".wiki-flujo")];
    assert.ok(bloques.length > 1, "build local con las dos ramas");
    assert.equal(bloques.filter((b) => !b.parentElement.hidden).length, 1, "sin JS solo se muestra la rama principal");
    assert.equal(bloques.find((b) => !b.parentElement.hidden).parentElement.dataset.ramaBloque, pagina.principal);
    for (const bloque of bloques) {
      assert.deepEqual([...bloque.querySelectorAll("ol > li > .wiki-flujo-paso strong")].map((e) => e.textContent), ["Recibe", "Hace", "Entrega"]);
    }
    assert.ok(d.querySelector(".wiki-cuerpo a[href*='#L']"), "se mantienen las citas del Markdown");
    assert.ok(d.querySelector("a[href*='/edit/']"), "Editar en GitHub intacto");
    assert.ok(d.querySelector("[data-reportar]"), "Reporte intacto");
    assert.ok(d.querySelector("[data-cita]"), "se mantiene la vista previa de citas");
  } finally {
    w.close();
  }
});

test("Wiki y selector U4: cambiar de rama o recargar no mezcla sus datos", async (t) => {
  const pagina = buscarFlujo();
  if (!pagina) return t.skip("sin build local con dos ramas y citas");
  const { html, principal, alterna } = pagina;
  const { iniciar } = await import("../src/scripts/rama.ts");
  for (const query of ["", `?rama=${encodeURIComponent(alterna)}`]) {
    const { window: w } = new JSDOM(html, { url: `https://portal.test/uuv/packages/demo/${query}` });
    try {
      const d = w.document;
      const textos = Object.fromEntries([...d.querySelectorAll(".wiki-flujo")].map((b) => [b.parentElement.dataset.ramaBloque, b.textContent]));
      iniciar({ document: d, history: w.history, location: w.location, almacen: { get: (k) => w.localStorage.getItem(k), set: (k, v) => w.localStorage.setItem(k, v) } });
      const visibles = () => [...d.querySelectorAll(".wiki-flujo")].filter((b) => !b.parentElement.hidden);
      const verificar = (rama) => {
        assert.equal(visibles().length, 1);
        const bloque = visibles()[0];
        assert.equal(bloque.parentElement.dataset.ramaBloque, rama);
        assert.equal(bloque.textContent, textos[rama]);
        assert.equal(new URLSearchParams(w.location.search).get("rama"), rama === principal ? null : rama);
      };
      verificar(query ? alterna : principal);
      for (const rama of [alterna, principal]) {
        const radio = d.querySelector(`[data-rama-selector] input[value="${rama}"]`);
        assert.ok(radio, `el selector conserva la opción de ${rama}`);
        radio.checked = true;
        radio.dispatchEvent(new w.Event("change", { bubbles: true }));
        verificar(rama);
      }
    } finally {
      w.close();
    }
  }
});

test("Wiki sin interfaces: no se fabrica un diagrama", (t) => {
  const ruta = dist("architecture/overview");
  if (!existsSync(ruta)) return t.skip("sin build local");
  const { window: w } = new JSDOM(readFileSync(ruta, "utf8"));
  try {
    assert.equal(w.document.querySelector(".wiki-flujo"), null);
    assert.ok(w.document.querySelector(".wiki-cuerpo code.language-mermaid"), "se conserva el diagrama fuente existente");
  } finally {
    w.close();
  }
});
