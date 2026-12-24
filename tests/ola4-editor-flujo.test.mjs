// Ola 4 · Flujo del editor de hardware en el navegador (jsdom) con el script real y la API falsa: renombrar, historial,
// plantillas, catálogo de inserción y aviso de auditoría. El editor visual no carga aquí: se edita en modo Markdown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM, VirtualConsole } from "jsdom";
import { CATALOGO_INSERTAR, selectorInsercion } from "../src/lib/catalogo-insertar.ts";

const html = readFileSync(new URL("../src/pages/[project]/[disciplina].astro", import.meta.url), "utf8")
  .replace(/^---[\s\S]*?\n---\r?\n/, "")
  .replace("data-hw-proyecto={p.id}", 'data-hw-proyecto="demo"')
  .replace("data-hw-disciplina={disciplina}", 'data-hw-disciplina="electronica"')
  .replace("data-hw-usado-por={JSON.stringify(usado)}", 'data-hw-usado-por="{}"');
let compilacion;
const script = () => (compilacion ??= build({
  entryPoints: [fileURLToPath(new URL("../src/scripts/hardware-editor.ts", import.meta.url))],
  bundle: true, write: false, format: "iife", platform: "browser",
  plugins: [{ name: "ajenas", setup(b) {
    b.onResolve({ filter: /^(\.\/editor-visual|\.\/diagramas|\.\/mermaid|\.\/comentarios)$/ }, ({ path }) => ({ path, namespace: "f" }));
    b.onLoad({ filter: /.*/, namespace: "f" }, () => ({ contents: "export function dibujarMermaidEn() {}" }));
  } }],
}).then((r) => r.outputFiles[0].text));

const T = (n) => `2026-12-0${n}T00:00:00.000Z`;
async function entorno(t, { editable = true, auditoria, put } = {}) {
  const consola = new VirtualConsole();
  const errores = [];
  consola.on("jsdomError", (e) => { if (!/navigation/i.test(String(e.message))) errores.push(e); });
  const w = new JSDOM(html, { url: "https://docs.example/demo/electronica/?p=pcb", runScripts: "outside-only", virtualConsole: consola, pretendToBeVisual: true }).window;
  const $ = (s) => w.document.querySelector(s);
  w.HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute("open", ""); };
  w.HTMLDialogElement.prototype.close ??= function (v) { if (v !== undefined) this.returnValue = v; this.removeAttribute("open"); this.dispatchEvent(new w.Event("close")); };
  w.matchMedia = () => Object.assign(new w.EventTarget(), { matches: false });
  const srv = {
    pagina: { slug: "pcb", titulo: "PCB", md: "# PCB\n\nTexto actual\n", autor: "edi", actualizado: T(3), version: 3 },
    revs: [{ titulo: "PCB", md: "# PCB\n\nTexto **viejo**\n", autor: "ana", actualizado: T(2), version: 2 }],
  };
  const pedidos = [];
  w.fetch = async (u, init) => {
    const url = new URL(u, w.location.href);
    const q = url.searchParams;
    const cuerpo = init.body ? JSON.parse(init.body) : null;
    pedidos.push({ metodo: init.method, q: Object.fromEntries(q), cuerpo });
    const r = (status, json) => ({ status, headers: new Headers(), json: async () => structuredClone(json) });
    if (init.method === "PUT") {
      const especial = put?.(cuerpo, srv);
      if (especial) return r(...especial);
      srv.pagina = { ...srv.pagina, md: cuerpo.md, titulo: cuerpo.titulo ?? srv.pagina.titulo, version: srv.pagina.version + 1, actualizado: T(5) };
      return r(200, { pagina: srv.pagina });
    }
    if (init.method === "POST") {
      if (cuerpo.accion === "restaurar") {
        if (srv.revs[cuerpo.revision].version !== cuerpo.versionRevision) return r(409, { codigo: "revision" });
        srv.pagina = { ...srv.pagina, ...srv.revs[cuerpo.revision], version: cuerpo.version + 1, actualizado: T(6) };
        return r(200, { pagina: srv.pagina });
      }
      return r(400, {});
    }
    if (q.get("revisiones")) return r(200, { revisiones: srv.revs.map(({ md, ...x }, n) => ({ n, ...x })) });
    if (q.has("revision")) return r(200, { revision: { n: 0, ...srv.revs[Number(q.get("revision"))] } });
    if (q.has("pagina")) return r(200, { yo: "edi", editable, pagina: srv.pagina, auditoria });
    return r(200, { yo: "edi", editable, paginas: [{ slug: "pcb", titulo: srv.pagina.titulo }, { slug: "dos", titulo: "Dos" }] });
  };
  t.after(() => { w.close(); assert.deepEqual(errores, []); });
  w.eval(await script());
  const hasta = async (cond, que) => {
    for (let i = 0; i < 200; i++) { if (cond()) return; await new Promise((r) => setTimeout(r, 5)); }
    assert.fail(`no llegó: ${que}`);
  };
  await hasta(() => /Texto actual/.test($("[data-hw-lectura]").textContent), "la página pintada");
  return {
    w, $, srv, pedidos, hasta,
    async editar() {
      $("[data-hw-editar]").click();
      await hasta(() => !$(".hw-editor-cuerpo").hidden && !$("[data-hw-guardar]").disabled, "el modo Markdown");
    },
    escribirTitulo(v) {
      $("#hw-titulo").value = v;
      $("#hw-titulo").dispatchEvent(new w.Event("input", { bubbles: true }));
      $("#hw-titulo").dispatchEvent(new w.Event("change", { bubbles: true }));
    },
    puts: () => pedidos.filter((p) => p.metodo === "PUT").map((p) => p.cuerpo),
    guardar: () => $("[data-hw-editor]").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })),
  };
}

test("renombrar: el título se guarda, el encabezado lo sigue, el índice se actualiza y la dirección no cambia", async (t) => {
  const e = await entorno(t);
  await e.editar();
  assert.equal(e.$("#hw-titulo").value, "PCB");
  assert.equal(e.$("[data-hw-sin-guardar]").textContent, "");
  e.escribirTitulo("Placa de potencia");
  assert.equal(e.$("[data-hw-sin-guardar]").textContent, "Cambios sin guardar");
  assert.equal(e.$("#hw-md").value, "# Placa de potencia\n\nTexto actual\n");
  e.guardar();
  await e.hasta(() => e.$("[data-hw-editor]").hidden, "guardado");
  assert.deepEqual([e.puts()[0].pagina, e.puts()[0].titulo, e.puts()[0].version], ["pcb", "Placa de potencia", 3]);
  assert.match(e.$("[data-hw-indice] a[aria-current]").textContent, /Placa de potencia/);
  assert.equal(e.w.location.search, "?p=pcb");
});

test("sin tocar el título, el guardado no lo manda", async (t) => {
  const e = await entorno(t);
  await e.editar();
  e.$("#hw-md").value = "otro";
  e.guardar();
  await e.hasta(() => e.puts().length, "PUT");
  assert.equal("titulo" in e.puts()[0], false);
});

test("un título vacío no se envía: se explica, se enfoca el campo y no se pierde nada; Intro no guarda", async (t) => {
  const e = await entorno(t);
  await e.editar();
  e.$("#hw-md").value = "mi texto";
  e.escribirTitulo("   ");
  e.guardar();
  assert.equal(e.puts().length, 0);
  assert.match(e.$("[data-hw-editor-error]").textContent, /entre 1 y 120/);
  assert.equal(e.w.document.activeElement, e.$("#hw-titulo"));
  assert.equal(e.$("#hw-titulo").getAttribute("aria-invalid"), "true");
  assert.equal(e.$("#hw-md").value, "mi texto");
  const intro = new e.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  e.$("#hw-titulo").dispatchEvent(intro);
  assert.equal(intro.defaultPrevented, true);
});

test("con un error del servidor o conflicto, el título escrito sigue en el campo", async (t) => {
  for (const [estado, json] of [[409, { codigo: "version", version: 8 }], [503, {}]]) {
    const e = await entorno(t, { put: () => [estado, json] });
    await e.editar();
    e.escribirTitulo("Placa nueva");
    e.guardar();
    await e.hasta(() => e.$("[data-hw-editor-error]").textContent, "aviso");
    assert.equal(e.$("#hw-titulo").value, "Placa nueva");
    assert.equal(e.$("[data-hw-editor]").hidden, false);
  }
});

test("historial: «Ver» dibuja la versión, «Comparar» marca los cambios y «Restaurar» crea otra versión", async (t) => {
  const e = await entorno(t);
  e.$("[data-hw-historial]").open = true;
  await e.hasta(() => e.$(".hw-version-abrir"), "la lista");
  assert.deepEqual([...e.$("[data-hw-revisiones] li").querySelectorAll("button")].map((b) => b.textContent), ["Ver", "Comparar", "Restaurar"]);
  e.$(".hw-version-abrir").click();
  await e.hasta(() => e.$("[data-hw-version-lectura] strong"), "la versión dibujada");
  assert.equal(e.$("[data-hw-version-dif]").hidden, true);
  e.$("[data-hw-version-comparar]").click();
  assert.equal(e.$("[data-hw-version-dif]").hidden, false);
  assert.match(e.$("[data-hw-version-dif] del").textContent, /Quitado: Texto \*\*viejo\*\*/);
  assert.match(e.$("[data-hw-version-dif] ins").textContent, /Añadido: Texto actual/);
  assert.equal(e.pedidos.filter((p) => p.metodo !== "GET").length, 0, "mirar no escribe");
  e.$("[data-hw-version-restaurar]").click();
  await e.hasta(() => e.srv.pagina.version === 4, "restaurada");
  assert.equal(e.$("#hw-version").open, false);
  await e.hasta(() => /viejo/.test(e.$("[data-hw-lectura]").textContent), "la lectura");
});

test("historial: si la lista quedó vieja, «Restaurar» no publica otra versión: avisa y pone la lista al día", async (t) => {
  for (const desdeVista of [true, false]) {
    const e = await entorno(t);
    e.$("[data-hw-historial]").open = true;
    await e.hasta(() => e.$(".hw-version-abrir"), "la lista");
    if (desdeVista) {
      e.$(".hw-version-abrir").click();
      await e.hasta(() => e.$("[data-hw-version-lectura] strong"), "la versión dibujada");
    }
    e.srv.revs.unshift({ titulo: "PCB", md: "ajena", autor: "ana", actualizado: T(4), version: 9 });
    e.$(desdeVista ? "[data-hw-version-restaurar]" : "[data-hw-revisiones] .hw-restaurar").click();
    await e.hasta(() => /No se restauró nada/.test(e.$("[data-hw-historial-estado]").textContent), "el aviso");
    assert.equal(e.pedidos.find((p) => p.metodo === "POST").cuerpo.versionRevision, 2);
    assert.equal(e.srv.pagina.version, 3);
    assert.deepEqual([...e.w.document.querySelectorAll("[data-hw-revisiones] .hw-restaurar")].map((b) => b.dataset.version), ["9", "2"]);
  }
});

test("lista de materiales: si la página ya no admite más celdas, importar avisa y no cambia el texto", async (t) => {
  const e = await entorno(t);
  await e.editar();
  const csv = `referencia,descripcion,cantidad${",x".repeat(36)}\n${Array.from({ length: 500 }, (_, i) => `R${i},a,1${",".repeat(35)},y`).join("\n")}\n`;
  const importar = () => {
    Object.defineProperty(e.$("[data-hw-archivo-bom]"), "files", { configurable: true, value: [{ name: "lista.csv", size: csv.length, text: async () => csv }] });
    e.$("[data-hw-archivo-bom]").dispatchEvent(new e.w.Event("change"));
  };
  importar();
  await e.hasta(() => /```bom/.test(e.$("#hw-md").value), "la primera lista");
  const antes = e.$("#hw-md").value;
  importar();
  await e.hasta(() => /demasiadas celdas/.test(e.$("[data-hw-editor-error]").textContent), "el aviso");
  assert.equal(e.$("#hw-md").value, antes);
  assert.equal(e.$("[data-hw-guardar]").disabled, false);
});

test("historial: un lector ve y compara pero no restaura; mientras se edita no se restaura encima", async (t) => {
  const l = await entorno(t, { editable: false });
  l.$("[data-hw-historial]").open = true;
  await l.hasta(() => l.$(".hw-version-abrir"), "la lista");
  assert.equal(l.$("[data-hw-revisiones] .hw-restaurar"), null);
  l.$("[data-hw-revisiones] .hw-version-dif").click();
  await l.hasta(() => l.$("[data-hw-version-dif] del"), "la comparación");
  assert.equal(l.$("[data-hw-version-restaurar]").hidden, true);

  const e = await entorno(t);
  await e.editar();
  e.$("[data-hw-historial]").open = true;
  await e.hasta(() => e.$("[data-hw-revisiones] .hw-restaurar"), "la lista");
  e.$("[data-hw-revisiones] .hw-restaurar").click();
  assert.match(e.$("[data-hw-historial-estado]").textContent, /Guarda o cancela/);
  assert.equal(e.pedidos.some((p) => p.metodo === "POST"), false);
});

test("auditoría: el aviso sale al cargar o al guardar, y la insignia «Auditada» se conserva", async (t) => {
  const e = await entorno(t, { auditoria: { estado: "auditada", cambiadoPor: "edi", cambiado: T(4) } });
  assert.equal(e.$("[data-hw-auditoria-cambio]").hidden, true, "se auditó después del último cambio");
  await e.editar();
  e.$("#hw-md").value = "cambio";
  e.guardar();
  await e.hasta(() => !e.$("[data-hw-auditoria-cambio]").hidden, "el aviso");
  assert.equal(e.$("[data-hw-auditoria-cambio]").textContent, "Cambió después de auditarse");
  assert.equal(e.$("[data-hw-auditoria-insignia]").textContent, "Auditada");
});

test("nueva página: manda la plantilla elegida y en blanco no manda nada", async (t) => {
  const e = await entorno(t);
  for (const valor of ["blanco", "pruebas"]) {
    if (!e.$("#hw-nueva").open) e.$("[data-hw-nueva]").click();
    e.$("#hw-nueva-nombre").value = "Ensayo";
    e.$(`input[name=plantilla][value=${valor}]`).checked = true;
    e.$("[data-hw-nueva-form]").dispatchEvent(new e.w.Event("submit", { cancelable: true }));
    await e.hasta(() => !e.$("[data-hw-nueva-error]").hidden, "respuesta");
    e.$("[data-hw-nueva-error]").hidden = true;
  }
  assert.deepEqual(e.pedidos.filter((p) => p.metodo === "POST").map((p) => p.cuerpo.plantilla), [undefined, "pruebas"]);
});

test("insertar: el menú de la página es el catálogo y los bloques fijos entran en el cursor", async (t) => {
  const e = await entorno(t);
  const items = [...e.$("#hw-insertar-menu").querySelectorAll("[role=menuitem]")];
  assert.deepEqual(items.map((i) => i.textContent.trim()), CATALOGO_INSERTAR.map((x) => x.etiqueta));
  CATALOGO_INSERTAR.forEach((x, i) => assert.ok(items[i].matches(selectorInsercion(x.id)), x.id));
  assert.ok(e.$(".hw-subida").compareDocumentPosition(e.$("[data-hw-visual]")) & 4, "la barra va antes del editor, no debajo");
  await e.editar();
  for (const x of CATALOGO_INSERTAR.filter((c) => "md" in c)) {
    e.$("#hw-md").value = "antes\n";
    e.$("#hw-md").setSelectionRange(6, 6);
    e.$("[data-hw-menu-insertar]").click();
    e.$(selectorInsercion(x.id)).click();
    assert.equal(e.$("#hw-md").value, `antes\n\n${x.md}`, x.id);
  }
  let abierto = 0;
  e.$("[data-hw-archivo-imagen]").click = () => abierto++;
  e.$(selectorInsercion("imagen")).click();
  assert.equal(abierto, 1);
});
