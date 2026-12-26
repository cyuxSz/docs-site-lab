// Comportamiento del grafo montado con React en jsdom: qué se ve con cada filtro, la leyenda, las secciones, el recorrido, el
// selector de rama, el mapa de dependencias y el minimapa. No depende de en qué archivo vive cada pieza.
import { test } from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { conGrafo } from "./fixtures/grafo.mjs";

const nodo = (id, extra = {}) => ({ id, label: id, kind: "node", group: "control", configs: ["real"], status: "en_uso", x: 1, y: 1, size: 5, ...extra });
const DATOS = {
  view: "ros", title: "UUV",
  nodes: [
    nodo("a"), nodo("b", { group: "mision" }), nodo("viejo", { status: "legado", configs: ["sim"] }), nodo("suelto", { status: "sin_uso", configs: [] }),
    nodo("/pose", { kind: "topic", group: "topic" }), nodo("futuro", { soloPlan: true, configs: [] }),
  ],
  edges: [{ source: "a", target: "/pose", kind: "pub" }, { source: "/pose", target: "b", kind: "sub" }],
  flowEdges: [{ source: "a", target: "b", kind: "flujo", topics: [] }],
  planFlowEdges: [{ source: "a", target: "futuro", kind: "plan" }],
  groups: [{ id: "control", label: "Control", color: "#333" }, { id: "mision", label: "Misión", color: "#555" }, { id: "topic", label: "Topics", color: "#777" }],
  configs: [{ id: "real", label: "Sub real" }, { id: "sim", label: "Simulación", legado: true, enlace: "/uuv/legado/", tour: [{ node: "viejo", text: "Antes" }] }],
  sections: [{
    id: "control", label: "Control", core: ["a"], channels: ["/pose"], context: ["b"], tour: [{ node: "a", text: "Uno" }, { node: "b", text: "Dos" }],
    old: { core: ["a", "viejo"], channels: ["/pose"], context: ["b"] },
  }],
  tour: [{ node: "a", text: "Empieza" }, { node: "b", text: "Sigue" }, { node: "a", text: "Acaba" }],
};
const vistas = [{ id: "ros", label: "Nodos ROS", url: "/uuv/ros.json" }];
const ramas = [
  { id: "vehiculo", etiqueta: "Vehículo", principal: true, url: "/uuv/ros.json" },
  { id: "desarrollo", etiqueta: "Desarrollo", principal: false, url: "/uuv/ros-dev.json" },
];
const montar = (search, ejecutar, props = {}) => conGrafo(search, { views: vistas, ...props }, async (g) => {
  const $ = (s) => g.app.querySelector(s);
  const boton = (texto, raiz = g.app) => [...raiz.querySelectorAll("button")].find((b) => b.textContent.trim() === texto);
  const menu = (nombre) => g.click([...g.app.querySelectorAll("button[aria-expanded]")].find((b) => b.textContent.startsWith(nombre)));
  await ejecutar({
    ...g, $, boton,
    conteo: () => $(".rg-count").textContent,
    pulsar: (texto) => g.click(boton(texto)),
    menu,
    async mostrar(texto) {
      await menu("Mostrar");
      await g.click(boton(texto));
    },
    elegir: (etiqueta, valor) => act(async () => {
      const sel = [...g.app.querySelectorAll(".rg-field")].find((l) => l.querySelector("span").textContent === etiqueta).querySelector("select");
      Object.getOwnPropertyDescriptor(g.win.HTMLSelectElement.prototype, "value").set.call(sel, valor);
      sel.dispatchEvent(new g.win.Event("change", { bubbles: true }));
    }),
  });
}, () => structuredClone(DATOS));

test("visibles: configuración, legado, sin uso, plan y capas ocultas cambian la cuenta", () => montar("?config=all", async (g) => {
  assert.equal(g.conteo(), "2 de 5");
  await g.mostrar("Mostrar legado");
  assert.equal(g.conteo(), "3 de 5");
  await g.mostrar("Mostrar sin uso");
  assert.equal(g.conteo(), "4 de 5");
  await g.pulsar("Leyenda");
  await g.pulsar("Misión");
  assert.equal(g.conteo(), "3 de 5");
  assert.equal(g.boton("Misión").getAttribute("aria-pressed"), "false");
  await g.pulsar("Misión");
  await g.elegir("Configuración", "sim");
  assert.equal(g.conteo(), "1 de 5");
  assert.match(g.$(".rg-legado").textContent, /Ver discrepancias/);
  await g.elegir("Configuración", "real");
  assert.equal(g.conteo(), "2 de 5");
  assert.equal(g.$(".rg-legado"), null);
}));

test("visibles: el plan suma sus nodos solo mientras está activo, y la leyenda lo dice", () => montar("?config=all", async (g) => {
  await g.mostrar("Mostrar plan (arquitectura objetivo)");
  assert.equal(g.conteo(), "3 de 5");
  assert.ok(g.$(".rg-legend .rg-dot-plan"));
  await g.mostrar("Mostrar plan (arquitectura objetivo)");
  assert.equal(g.conteo(), "2 de 5");
  assert.equal(g.$(".rg-legend .rg-dot-plan"), null);
}));

test("leyenda: plegada al abrir, sin topics por capas, con los estados y la nota de contexto de una sección", () => montar("?config=all", async (g) => {
  const leyenda = g.$(".rg-legend");
  const textos = () => [...leyenda.querySelectorAll(".rg-chip")].map((c) => c.textContent);
  assert.equal(leyenda.hidden, true);
  assert.equal(g.boton("Leyenda").getAttribute("aria-controls"), leyenda.id);
  await g.pulsar("Leyenda");
  assert.equal(leyenda.hidden, false);
  assert.deepEqual(textos(), ["Control", "Misión", "Roto", "◷Legado", "Sin uso"]);
  await g.elegir("Sección", "control");
  assert.equal(textos().at(-1), "En gris: lo que conecta con la sección");
  assert.equal(g.conteo(), "2 de 5");
  await g.elegir("Sección", "");
  await g.mostrar("Comparar configuraciones");
  assert.equal(leyenda.hidden, true);
}));

test("recorrido: avanza, vuelve y termina; el de una sección y el de una configuración dicen cuál es", () => montar("?config=all", async (g) => {
  const tarjeta = () => g.$(".rg-tour");
  assert.equal(tarjeta(), null);
  await g.pulsar("▶ Recorrido");
  assert.equal(tarjeta().getAttribute("aria-label"), "Recorrido guiado");
  assert.equal(g.$(".rg-tour-step").textContent, "Paso 1 de 3");
  assert.equal(g.boton("Anterior", tarjeta()), undefined);
  await g.pulsar("Siguiente");
  assert.match(tarjeta().textContent, /Paso 2 de 3Sigue/);
  await g.pulsar("Anterior");
  await g.pulsar("Siguiente");
  await g.pulsar("Siguiente");
  assert.equal(g.boton("Siguiente", tarjeta()), undefined);
  await g.pulsar("Terminar");
  assert.equal(tarjeta(), null);
  await g.pulsar("▶ Recorrido");
  await g.pulsar("Siguiente");
  await g.montar();
  await g.pulsar("Empezar de nuevo");
  assert.equal(g.$(".rg-tour-step").textContent, "Paso 1 de 3");
  await g.pulsar("Saltar");

  await g.elegir("Sección", "control");
  await g.pulsar("▶ Recorrido de la sección");
  assert.equal(g.$(".rg-tour-step").textContent, "Control · Paso 1 de 2");
  assert.equal(tarjeta().getAttribute("aria-label"), "Recorrido de la sección");
  await g.pulsar("Cerrar");
  await g.elegir("Configuración", "sim");
  await g.pulsar("▶ Recorrido del sistema anterior");
  assert.equal(tarjeta().getAttribute("aria-label"), "Recorrido del sistema anterior");
  assert.equal(g.$(".rg-tour-link").getAttribute("href"), "/uuv/legado/");
}));

test("rama: el selector marca la elegida, avisa de que no es la principal y el enlace vuelve a ella con el foco", () => montar("?config=all", async (g) => {
  const radio = (id) => g.$(`.rama-selector input[value="${id}"]`);
  assert.equal(radio("vehiculo").checked, true);
  assert.equal(g.$(".rama-aviso").textContent, "");
  await g.click(radio("desarrollo"));
  assert.equal(g.requests.at(-1), "/uuv/ros-dev.json");
  const enlace = g.$(".rama-aviso a");
  assert.ok(enlace);
  await g.click(enlace);
  assert.equal(radio("vehiculo").checked, true);
  assert.equal(g.win.document.activeElement, radio("vehiculo"));
  assert.equal(g.$(".rama-aviso").textContent, "");
}, { ramas }));

test("rama retirada en el enlace: lo dice y ofrece el grafo disponible", () => montar("?rama=borrada", async (g) => {
  assert.equal(g.$(".rama-aviso").getAttribute("role"), "status");
  const enlace = [...g.app.querySelectorAll(".rama-aviso a")].find((a) => a.textContent === "Abrir el grafo disponible");
  assert.equal(new URL(enlace.href, "https://docs.example").searchParams.get("rama"), "vehiculo");
}, { ramas }));

test("mapa de dependencias: cambia de formato, lo deja en la dirección y se oculta al presentar", () => montar("?config=all", async (g) => {
  assert.equal(g.boton("Por secciones").getAttribute("aria-pressed"), "true");
  await g.pulsar("Circuito de puntos");
  assert.equal(g.boton("Circuito de puntos").getAttribute("aria-pressed"), "true");
  assert.equal(new URLSearchParams(g.win.location.search).get("mapa"), "circuito");
  await g.pulsar("Por secciones");
  assert.equal(new URLSearchParams(g.win.location.search).has("mapa"), false);
  assert.ok(g.$(".u5-overview"));
  await g.menu("Más");
  await g.pulsar("Modo presentación");
  assert.equal(g.$(".u5-overview"), null);
  assert.equal(g.win.document.activeElement, g.$(".rg-exit"));
}, { mapasV02: true }));

test("minimapa: se recuerda la preferencia y arrastrar captura y suelta el puntero", () => montar("?config=all", async (g) => {
  const lienzo = () => g.$(".rg-minimap");
  const visible = Boolean(lienzo());
  await g.mostrar("Mostrar minimapa");
  assert.equal(Boolean(lienzo()), !visible);
  const clave = () => Object.keys(g.win.localStorage).filter((k) => /minimapa/.test(k)).map((k) => g.win.localStorage.getItem(k));
  assert.deepEqual(clave(), [visible ? "0" : "1"]);
  if (visible) await g.mostrar("Mostrar minimapa");
  const gestos = [];
  lienzo().setPointerCapture = (id) => gestos.push(["toma", id]);
  lienzo().releasePointerCapture = (id) => gestos.push(["suelta", id]);
  for (const tipo of ["pointerdown", "pointermove", "pointerup"]) {
    await act(async () => lienzo().dispatchEvent(Object.assign(new g.win.Event(tipo, { bubbles: true }), { pointerId: 7, clientX: 3, clientY: 3 })));
  }
  assert.deepEqual(gestos, [["toma", 7], ["suelta", 7]]);
}));
