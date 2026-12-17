// Tests de comportamiento de src/scripts/rama.ts (SSR sin document, rechazo de IDs inválidos, aviso sin XSS y región status).
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { almacenSeguro } from "../src/lib/rutas.ts";
import { elegirRama, iniciar } from "../src/scripts/rama.ts";

const OPC = [
  { id: "equipo-demo", etiqueta: "Vehículo: equipo-demo", principal: true },
  { id: "main", etiqueta: "Desarrollo: main", principal: false },
];

function crearEntorno(search = "") {
  const dom = new JSDOM(
    `<!doctype html><html><body>
      <main id="contenido" tabindex="-1"></main>
      <p class="rama-aviso rama-aviso-movil" data-rama-aviso data-proyecto="uuv" role="status" hidden></p>
      <fieldset class="rama-selector" data-rama-selector data-proyecto="uuv" hidden>
        <legend>Rama del código</legend>
        <label>
          <input type="radio" name="rama-uuv" value="equipo-demo" checked data-etiqueta="Vehículo: equipo-demo" data-principal="true" />
          <span class="rama-marca" aria-hidden="true">✓</span>
          <span class="rama-etiqueta"><span>Vehículo: equipo-demo</span><span class="rama-fantasma" aria-hidden="true">Vehículo: equipo-demo</span></span>
        </label>
        <label>
          <input type="radio" name="rama-uuv" value="main" data-etiqueta="Desarrollo: main" />
          <span class="rama-marca" aria-hidden="true">✓</span>
          <span class="rama-etiqueta"><span>Desarrollo: main</span><span class="rama-fantasma" aria-hidden="true">Desarrollo: main</span></span>
        </label>
      </fieldset>
      <p class="rama-aviso" data-rama-aviso data-proyecto="uuv" role="status" hidden></p>
      <div data-rama-bloque="equipo-demo" data-rama-proyecto="uuv"></div>
      <div data-rama-bloque="main" data-rama-proyecto="uuv" hidden></div>
    </body></html>`,
    { url: `https://docs.example/uuv/packages/uuv_control/${search}` },
  );

  const mem = new Map();
  const writes = [];
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => {
      writes.push([k, v]);
      mem.set(k, String(v));
    },
    removeItem: (k) => {
      mem.delete(k);
    },
  };
  const loc = { pathname: "/uuv/packages/uuv_control/", search, hash: "" };
  const replaces = [];
  const hist = {
    replaceState(_state, _title, url) {
      replaces.push(url);
      const q = url.indexOf("?");
      loc.search = q >= 0 ? url.slice(q) : "";
    },
  };

  return {
    dom,
    doc: dom.window.document,
    mem,
    writes,
    replaces,
    loc,
    env: {
      document: dom.window.document,
      almacen: almacenSeguro(() => storage),
      location: loc,
      history: hist,
      CustomEvent: dom.window.CustomEvent,
    },
  };
}

test("SSR sin document: importar src/scripts/rama.ts y ejecutar elegirRama() no lanza ni toca nada", () => {
  assert.equal(typeof globalThis.document, "undefined");
  assert.doesNotThrow(() => elegirRama("uuv", "main"));
  assert.doesNotThrow(() => elegirRama("uuv", "main", OPC));
});

test("elegirRama() rechaza IDs fuera de las opciones sin escribir localStorage ni cambiar la URL", () => {
  const ctx = crearEntorno();
  const eventos = [];
  ctx.doc.addEventListener("rama-codigo", (e) => eventos.push(e.detail));

  for (const malo of ["otra", "__proto__", "MAIN", "", "main ", "<img src=x onerror=alert(1)>"]) {
    elegirRama("uuv", malo, OPC, ctx.env);
    elegirRama("uuv", malo, undefined, ctx.env);
  }
  elegirRama("otro", "main", [], ctx.env);

  assert.deepEqual(ctx.writes, []);
  assert.deepEqual(ctx.replaces, []);
  assert.equal(ctx.mem.size, 0);
  assert.equal(ctx.loc.search, "");
  assert.deepEqual(eventos, []);
  assert.equal(ctx.doc.querySelector('[data-rama-bloque="equipo-demo"]').hidden, false);
  assert.equal(ctx.doc.querySelector('[data-rama-bloque="main"]').hidden, true);
});

test("elegirRama() escribe el aviso como texto plano: un id/etiqueta con <img onerror> no crea elementos", () => {
  const ctx = crearEntorno();
  const payload = "<img src=x onerror=alert(1)>";
  const opcXss = [
    { id: "equipo-demo", etiqueta: "Vehículo: equipo-demo", principal: true },
    { id: payload, etiqueta: `Desarrollo: ${payload}`, principal: false },
  ];

  elegirRama("uuv", payload, opcXss, ctx.env);

  const avisos = [...ctx.doc.querySelectorAll("[data-rama-aviso]")];
  assert.equal(avisos.length, 2);
  for (const aviso of avisos) {
    assert.equal(aviso.querySelector("img"), null, "nunca inyecta HTML");
    assert.equal(aviso.querySelectorAll("*").length, 1, "solo debe existir el enlace <a>");
    assert.equal(aviso.firstElementChild?.tagName, "A");
    assert.equal(aviso.querySelector("a")?.textContent, "Ver equipo-demo");
    assert.ok(aviso.textContent.includes(payload), "el payload se muestra escapado como texto");
  }
});

test("iniciar() y elegirRama() mantienen role='status' visible (vacío en principal) y alternan bloques, URL y radios", () => {
  const ctx = crearEntorno();
  const eventos = [];
  ctx.doc.addEventListener("rama-codigo", (e) => eventos.push(e.detail));

  iniciar(ctx.env);

  const sel = ctx.doc.querySelector("[data-rama-selector]");
  const avisos = [...ctx.doc.querySelectorAll("[data-rama-aviso]")];
  assert.equal(sel.hidden, false);
  for (const aviso of avisos) {
    assert.equal(aviso.hidden, false, "role='status' queda visible tras iniciar JS");
    assert.equal(aviso.textContent, "", "con la principal el aviso queda vacío");
  }

  elegirRama("uuv", "main", OPC, ctx.env);
  assert.equal(ctx.mem.get("rama-codigo:uuv"), "main");
  assert.equal(ctx.loc.search, "?rama=main");
  assert.equal(ctx.doc.querySelector('[data-rama-bloque="equipo-demo"]').hidden, true);
  assert.equal(ctx.doc.querySelector('[data-rama-bloque="main"]').hidden, false);
  assert.equal(ctx.doc.querySelector('input[value="main"]').checked, true);
  assert.deepEqual(eventos, [{ proyecto: "uuv", id: "main" }]);
  for (const aviso of avisos) {
    assert.equal(aviso.hidden, false);
    assert.match(aviso.textContent, /Estás viendo main, la rama de desarrollo\. El vehículo corre equipo-demo\./);
  }

  // Clic en «Ver equipo-demo» vuelve a la principal y vacía los avisos sin ocultarlos.
  avisos[0].querySelector("a").click();
  assert.equal(ctx.mem.get("rama-codigo:uuv"), "equipo-demo");
  assert.equal(ctx.loc.search, "");
  assert.equal(ctx.doc.querySelector('[data-rama-bloque="equipo-demo"]').hidden, false);
  assert.equal(ctx.doc.querySelector('[data-rama-bloque="main"]').hidden, true);
  for (const aviso of avisos) {
    assert.equal(aviso.hidden, false);
    assert.equal(aviso.textContent, "");
  }
});


test("un enlace directo a la rama principal vence a la rama guardada hasta la hidratación del grafo", () => {
  const ctx = crearEntorno("?node=uuv_control%2Fasmc&rama=equipo-demo");
  ctx.doc.querySelector("[data-rama-selector]").remove(); // En el grafo, el selector lo hidrata React.
  ctx.mem.set("rama-codigo:uuv", "main");
  iniciar(ctx.env);
  assert.equal(new URLSearchParams(ctx.loc.search).get("rama"), "equipo-demo");
  assert.equal(ctx.doc.querySelector('[data-rama-bloque="equipo-demo"]').hidden, false);
  assert.equal(ctx.doc.querySelector('[data-rama-bloque="main"]').hidden, true);
  assert.deepEqual(ctx.writes, [], "un enlace no modifica la preferencia guardada");
});
