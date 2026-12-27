// Sección del tablero de cada página de Electrónica y Mecánica: qué guarda la API, qué la conserva y cómo se agrupa.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { JSDOM } from "jsdom";
import { clienteD1 } from "../lib/almacen-d1.mjs";
import { crearHandler } from "../lib/hardware-core.mjs";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";
import { abrirEditor } from "./fixtures/ola6-editor.mjs";
import { seccionDePagina, seccionesDe } from "../src/lib/secciones-hardware.ts";
import { pintarPanelHardware } from "../src/scripts/hardware-panel.ts";

const SECRETO = "s".repeat(40);
const BASE = { proyecto: "uuv", disciplina: "electronica" };

function montar() {
  const redis = clienteD1(crearD1());
  const h = crearHandler({ env: { SESSION_SECRET: SECRETO }, redis, proyectos: [{ id: "uuv", disciplinas: { electronica: { plantilla: "electronica", editores: ["edi"] } } }] });
  return async (metodo, cuerpo = {}, login = "edi") => {
    await redis.exec([["DEL", "hw:rl:edi"]]);
    const sesion = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
    const cookie = `docs_session=${sesion}.${createHmac("sha256", SECRETO).update(sesion).digest("base64url")}`;
    const datos = { ...BASE, ...cuerpo };
    const r = await h(new Request(`https://docs.example/api/hardware/${metodo === "GET" ? `?${new URLSearchParams(datos)}` : ""}`, {
      method: metodo,
      headers: { cookie, ...(metodo !== "GET" && { origin: "https://docs.example", "content-type": "application/json" }) },
      body: metodo === "GET" ? undefined : JSON.stringify(datos),
    }));
    return { status: r.status, ...(await r.json()) };
  };
}

test("la sección se elige al crear o después, y sobrevive a renombrar, reordenar, restaurar y a la papelera", async () => {
  const api = montar();
  const seccion = async () => (await api("GET")).paginas.find((p) => p.slug === "motor")?.seccion;
  assert.equal((await api("POST", { accion: "crear", pagina: "motor", titulo: "Motor", seccion: "potencia" })).status, 201);
  assert.equal((await api("POST", { accion: "crear", pagina: "dos", titulo: "Dos" })).status, 201);
  assert.deepEqual((await api("GET")).paginas, [{ slug: "motor", titulo: "Motor", seccion: "potencia" }, { slug: "dos", titulo: "Dos" }]);

  await api("PUT", { pagina: "motor", version: 1, titulo: "Motor 2", md: "# Motor 2" });
  assert.equal(await seccion(), "potencia");
  await api("POST", { accion: "reordenar", orden: ["dos", "motor"] });
  assert.equal(await seccion(), "potencia");
  assert.equal((await api("POST", { accion: "restaurar", pagina: "motor", revision: 0, version: 2, versionRevision: 1 })).status, 200);
  assert.equal(await seccion(), "potencia");

  const r = await api("POST", { accion: "seccion", pagina: "motor", seccion: "circuitos" });
  assert.equal(r.status, 200);
  assert.equal(await seccion(), "circuitos");
  assert.equal((await api("GET", { pagina: "motor" })).pagina.version, 3, "cambiar la sección no crea una versión");

  assert.equal((await api("DELETE", { pagina: "motor", version: 3 })).status, 200);
  const [{ id }] = (await api("GET", { papelera: "1" })).papelera;
  assert.equal((await api("POST", { accion: "restaurar-papelera", id })).status, 200);
  assert.equal(await seccion(), "circuitos");
});

test("solo editores, solo secciones de esa área y solo páginas que existen", async () => {
  const api = montar();
  await api("POST", { accion: "crear", pagina: "motor", titulo: "Motor" });
  const cambiar = (extra, login) => api("POST", { accion: "seccion", pagina: "motor", seccion: "potencia", ...extra }, login).then((r) => r.status);
  assert.equal(await cambiar({}, "lector"), 403);
  assert.equal(await cambiar({ seccion: "sellado" }), 400, "es de Mecánica");
  assert.equal(await cambiar({ seccion: ["potencia"] }), 400);
  assert.equal(await cambiar({ pagina: "nada" }), 404);
  assert.equal((await api("POST", { accion: "crear", pagina: "x", titulo: "X", seccion: "nada" })).status, 400);
  assert.deepEqual((await api("GET")).paginas, [{ slug: "motor", titulo: "Motor" }]);
});

test("el tablero agrupa por la sección elegida; sin elegir, las de plantilla van a la suya y el resto a «Otras páginas»", () => {
  const ver = (slug, seccion) => seccionDePagina("electronica", { slug, seccion });
  assert.equal(ver("pcb"), "circuitos");
  assert.equal(ver("pcb", "potencia"), "potencia");
  assert.equal(ver("pcb", "otras"), "otras");
  assert.equal(ver("motor"), "otras");
  assert.equal(ver("motor", "ya-no-existe"), "otras");
  for (const d of ["electronica", "mecanica"]) assert.equal(new Set(seccionesDe(d).map((s) => s.id)).size, 4);

  const { document } = new JSDOM("<section><p data-hw-panel-aviso></p><div data-hw-panel-grupos></div></section>").window;
  const panel = document.querySelector("section");
  const grupos = () => [...panel.querySelectorAll("[data-hw-panel-grupos] section")].map((s) => [s.querySelector("h2").textContent, ...[...s.querySelectorAll("a")].map((a) => a.textContent)]);
  pintarPanelHardware(panel, "uuv", "electronica", [{ slug: "motor", titulo: "Motor", seccion: "circuitos" }, { slug: "pcb", titulo: "PCB" }]);
  assert.deepEqual(grupos(), [["Circuitos y placas", "Motor", "PCB"], ["Potencia y conexiones"], ["Materiales y pruebas"]]);
  pintarPanelHardware(panel, "uuv", "electronica", [{ slug: "motor", titulo: "Motor" }]);
  assert.deepEqual(grupos().at(-1), ["Otras páginas", "Motor"]);
});

test("el selector de la página guarda la sección; si falla, vuelve a la que tenía", async (t) => {
  const enviados = [];
  let status = 200;
  const e = await abrirEditor(t, {
    // En la plantilla sin compilar las opciones aún no están.
    antes: (w) => (w.document.querySelector("[data-hw-seccion]").innerHTML = seccionesDe("electronica").map((s) => `<option value="${s.id}">${s.titulo}</option>`).join("")),
    api(url, init) {
      if (init.method !== "POST") {
        return url.searchParams.has("pagina") ? null : { ok: true, status: 200, headers: new Headers(), json: async () => ({ yo: "edi", editable: true, paginas: [{ slug: "pcb", titulo: "PCB", seccion: "pruebas" }] }) };
      }
      const c = JSON.parse(init.body);
      enviados.push(c);
      return { ok: status === 200, status, headers: new Headers(), json: async () => (status === 200 ? { paginas: [{ slug: "pcb", titulo: "PCB", seccion: c.seccion }] } : {}) };
    },
  });
  const sel = e.$("[data-hw-seccion]");
  await e.hasta(() => sel.value === "pruebas", "la sección guardada al abrir la página");
  const elegir = (v) => {
    sel.value = v;
    sel.dispatchEvent(new e.w.Event("change"));
  };
  e.$("#pagina-menu").hidden = false; // el selector vive en el menú «Más»
  sel.focus();
  elegir("potencia");
  assert.equal(sel.disabled, true, "un cambio cada vez");
  await e.hasta(() => /Sección guardada/.test(e.$("[data-hw-estado]").textContent), "el aviso");
  assert.deepEqual(enviados, [{ ...BASE, proyecto: "demo", accion: "seccion", pagina: "pcb", seccion: "potencia" }]);
  assert.equal(sel.value, "potencia");
  assert.equal(sel.disabled, false);
  assert.equal(e.w.document.activeElement, sel);
  status = 409;
  elegir("pruebas");
  await e.hasta(() => !e.$("[data-hw-error]").hidden, "el error");
  assert.equal(sel.value, "potencia");
  assert.doesNotMatch(e.$("[data-hw-estado]").textContent, /Sección guardada/);
});
