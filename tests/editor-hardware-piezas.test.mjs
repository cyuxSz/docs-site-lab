// Comportamiento del editor de hardware en jsdom con el script real: los diálogos que preguntan, el estado de auditoría, la vista
// de lector, la vista de lectura y los borradores de este dispositivo. No depende de en qué archivo vive cada pieza.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { idbFalsa } from "./fixtures/o4b-dobles.mjs";
import { abrirEditor } from "./fixtures/ola6-editor.mjs";

const BD = "vtdocs-borradores";
const json = (status, cuerpo) => ({ ok: status < 400, status, headers: new Headers(), json: async () => structuredClone(cuerpo) });
const PAGINA = { slug: "pcb", titulo: "PCB", md: "# PCB\n\nTexto\n", autor: "edi", actualizado: "2026-12-03T00:00:00.000Z", version: 3 };
const borrador = (id, extra = {}) => ({
  id, usuario: "edi", proyecto: "demo", disciplina: "electronica", pagina: "pcb", md: "# PCB\n\nDel borrador\n", versionOrigen: 3,
  creado: 1, actualizado: 1, estado: "local", intentos: 0, proximoIntento: 0, ...extra,
});
const conBorradores = (registros = []) => {
  const idb = idbFalsa();
  idb.sembrar(BD, registros);
  return {
    antes(w) {
      w.localStorage.setItem("vtdocs-usuario", "edi");
      Object.defineProperty(w, "indexedDB", { configurable: true, value: idb });
    },
    guardados: () => [...(idb.bases.get(BD)?.stores.get("borradores")?.datos.values() ?? [])],
    idb,
  };
};
const escribir = (e, md) => {
  e.$("#hw-md").value = md;
  e.$("#hw-md").dispatchEvent(new e.w.Event("input", { bubbles: true }));
};

test("cancelar con cambios pregunta: «No» y Escape conservan lo escrito; aceptar cierra sin guardar", async (t) => {
  const e = await abrirEditor(t);
  await e.editar();
  escribir(e, "mi texto");
  const dlg = e.$("#hw-descartar");
  for (const cerrar of [() => dlg.querySelector("[data-hw-no]").click(), () => dlg.close()]) {
    e.$("[data-hw-cancelar]").click();
    assert.equal(dlg.open, true);
    cerrar();
    await e.hasta(() => e.w.document.activeElement === e.$("#hw-md"), "el foco en el texto");
    assert.equal(dlg.open, false);
    assert.equal(e.$("[data-hw-editor]").hidden, false);
    assert.equal(e.$("#hw-md").value, "mi texto");
  }
  e.$("[data-hw-cancelar]").click();
  dlg.querySelector("[data-hw-ok]").click();
  await e.hasta(() => e.$("[data-hw-editor]").hidden, "el editor cerrado");
  assert.equal(e.pedidos.some((p) => p.startsWith("PUT")), false);
});

test("la vista previa en Markdown enseña el título nuevo mientras se escribe, sin salir del campo", async (t) => {
  const e = await abrirEditor(t);
  await e.editar();
  escribir(e, "# PCB\n\nTexto\n");
  e.$("#hw-tab-previa").click();
  await e.hasta(() => e.$("[data-hw-previa] h1"), "la vista previa");
  e.$("#hw-titulo").value = "Placa nueva";
  e.$("#hw-titulo").dispatchEvent(new e.w.Event("input", { bubbles: true }));
  await e.hasta(() => e.$("[data-hw-previa] h1")?.textContent === "Placa nueva", "el título nuevo en la vista previa");
  assert.equal(e.$("#hw-md").value, "# PCB\n\nTexto\n");
});

test("borrar pregunta antes y manda la versión; si el servidor lo rechaza, la página sigue", async (t) => {
  const borrados = [];
  const e = await abrirEditor(t, { api: (_u, init) => (init.method === "DELETE" ? (borrados.push(JSON.parse(init.body)), json(409, { codigo: "candado" })) : null) });
  const dlg = e.$("#hw-borrar");
  e.$("[data-hw-borrar]").click();
  assert.match(dlg.textContent, /«PCB» irá a la papelera/);
  dlg.querySelector("[data-hw-no]").click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(borrados.length, 0);
  e.$("[data-hw-borrar]").click();
  dlg.querySelector("[data-hw-ok]").click();
  await e.hasta(() => !e.$("[data-hw-error]").hidden, "el aviso");
  assert.deepEqual(borrados, [{ proyecto: "demo", disciplina: "electronica", pagina: "pcb", version: 3 }]);
  assert.match(e.$("[data-hw-lectura]").textContent, /Texto/);
});

test("nueva página: sin letras ni números se explica; el slug no repite uno que ya existe y el foco vuelve al botón", async (t) => {
  const creadas = [];
  const e = await abrirEditor(t, { api: (_u, init) => (init.method === "POST" ? (creadas.push(JSON.parse(init.body)), json(503, {})) : null) });
  const enviar = (nombre) => {
    e.$("#hw-nueva-nombre").value = nombre;
    e.$("[data-hw-nueva-form]").dispatchEvent(new e.w.Event("submit", { cancelable: true }));
  };
  e.$("[data-hw-nueva]").click();
  assert.equal(e.w.document.activeElement, e.$("#hw-nueva-nombre"));
  enviar("¿?");
  assert.match(e.$("[data-hw-nueva-error]").textContent, /letras o números/);
  assert.equal(creadas.length, 0);
  enviar("PCB");
  await e.hasta(() => creadas.length, "el POST");
  assert.equal(creadas[0].accion, "crear");
  assert.equal(creadas[0].titulo, "PCB");
  assert.notEqual(creadas[0].pagina, "pcb");
  e.$("#hw-nueva [data-hw-no]").click();
  assert.equal(e.$("#hw-nueva").open, false);
  assert.equal(e.w.document.activeElement, e.$("[data-hw-nueva]"));
});

test("nueva página: desde una página propone su sección, y la plantilla no la cambia; desde el tablero propone la de la plantilla", async (t) => {
  const api = (seccion) => (url) => (url.searchParams.has("pagina") ? null : json(200, { yo: "edi", editable: true, paginas: [{ slug: "pcb", titulo: "PCB", seccion }] }));
  const plantilla = (e, v) => {
    const o = e.$(`#hw-nueva [name=plantilla][value=${v}]`);
    o.checked = true;
    o.dispatchEvent(new e.w.Event("change", { bubbles: true }));
    return e.$("#hw-nueva-seccion").value;
  };
  for (const [seccion, tablero, propuestas] of [["circuitos", false, ["circuitos", "circuitos"]], ["otras", false, ["otras", "otras"]], ["circuitos", true, ["", "potencia"]]]) {
    const e = await abrirEditor(t, { api: api(seccion), tablero });
    // Las secciones las escribe el servidor.
    e.$("#hw-nueva-seccion").innerHTML = '<option value=""></option><option value="potencia"></option><option value="circuitos"></option><option value="otras"></option>';
    const boton = e.$(tablero ? "[data-hw-panel-nueva]" : "[data-hw-nueva]");
    await e.hasta(() => (boton.click(), e.$("#hw-nueva").open), "el diálogo abierto");
    assert.deepEqual([e.$("#hw-nueva-seccion").value, plantilla(e, "pinout")], propuestas);
  }
});

test("nueva página: se puede elegir «Otras páginas», y «Elegir después» no promete dónde queda", () => {
  const astro = readFileSync(new URL("../src/pages/[project]/[disciplina].astro", import.meta.url), "utf8");
  const opciones = astro.match(/<select id="hw-nueva-seccion"[\s\S]*?<\/select>/)[0];
  assert.match(opciones, /<option value="">Elegir después<\/option>/);
  assert.match(opciones, /\{secciones\.map\(/);
});

test("auditoría: el cambio se guarda y la insignia lo sigue; si falla, el selector vuelve a lo guardado", async (t) => {
  const posts = [];
  let responder = (c) => json(200, { auditoria: { estado: c.estado } });
  const e = await abrirEditor(t, {
    api(url, init) {
      if (init.method === "POST") {
        posts.push(JSON.parse(init.body));
        return responder(posts.at(-1));
      }
      return url.searchParams.has("pagina") ? json(200, { yo: "edi", editable: true, pagina: PAGINA, auditoria: { estado: "en-revision" } }) : null;
    },
  });
  const sel = e.$("[data-hw-auditoria]");
  const insignia = e.$("[data-hw-auditoria-insignia]");
  const elegir = (v) => {
    sel.value = v;
    sel.dispatchEvent(new e.w.Event("change"));
  };
  assert.equal(sel.value, "en-revision");
  assert.equal(insignia.hidden, false);
  elegir("auditada");
  assert.equal(sel.getAttribute("aria-busy"), "true");
  await e.hasta(() => e.$("[data-hw-estado]").textContent === "Estado guardado", "el aviso");
  assert.equal(sel.hasAttribute("aria-busy"), false);
  assert.match(insignia.getAttribute("aria-label"), /^Estado de auditoría: Auditad/);
  assert.equal(posts.length, 1);
  responder = () => json(403, {});
  elegir("sin-auditar");
  await e.hasta(() => !e.$("[data-hw-error]").hidden, "el error");
  assert.equal(sel.value, "auditada");
  assert.match(insignia.getAttribute("aria-label"), /Auditad/);
});

test("vista de lector: entra, sale con Escape y devuelve el foco; con un diálogo abierto o editando no cambia", async (t) => {
  const e = await abrirEditor(t);
  const html = e.w.document.documentElement;
  const escape = () => e.tecla(e.w.document.body, "Escape");
  e.$("[data-hw-ver-lector]").click();
  assert.equal(html.hasAttribute("data-vista-lector"), true);
  assert.equal(e.$("[data-hw-ver-lector]").getAttribute("aria-pressed"), "true");
  assert.equal(e.w.document.activeElement, e.$("[data-hw-salir-lector]"));
  e.$("#hw-borrar").showModal();
  escape();
  assert.equal(html.hasAttribute("data-vista-lector"), true);
  e.$("#hw-borrar").close();
  escape();
  assert.equal(html.hasAttribute("data-vista-lector"), false);
  assert.equal(e.w.document.activeElement, e.$("[data-pagina-menu-btn]"), "el menú que tiene el botón está cerrado");
  await e.editar();
  e.$("[data-hw-ver-lector]").click();
  assert.equal(html.hasAttribute("data-vista-lector"), false);
});

test("vista de lectura: enseña lo escrito con el título nuevo sin guardar, y cerrar el editor la cierra", async (t) => {
  const e = await abrirEditor(t);
  await e.editar();
  escribir(e, "Texto **nuevo**");
  e.$("#hw-titulo").value = "Otro título";
  const abrir = e.$("[data-hw-vista-hoja]");
  const hoja = e.$("[data-hw-dialogo-hoja]");
  abrir.click();
  await e.hasta(() => e.$("[data-hw-hoja-contenido] strong"), "la hoja pintada");
  assert.equal(e.$("[data-hw-hoja-contenido] h1").textContent, "Otro título");
  assert.equal(e.$("#hw-md").value, "Texto **nuevo**");
  e.$("[data-hw-cerrar-hoja]").click();
  assert.equal(hoja.open, false);
  assert.equal(e.w.document.activeElement, abrir);
  abrir.click();
  e.$("[data-hw-cancelar]").click();
  e.$("#hw-descartar [data-hw-ok]").click();
  await e.hasta(() => e.$("[data-hw-editor]").hidden, "el editor cerrado");
  assert.equal(hoja.open, false);
  assert.equal(e.pedidos.some((p) => p.startsWith("PUT")), false);
});

test("borradores: al reabrir se ofrece el de esta página y «Recuperar» lo pone sin guardar", async (t) => {
  const b = conBorradores([borrador("mio"), borrador("de-otra", { pagina: "dos", md: "no", estado: "conflicto" }), borrador("de-otro", { usuario: "ana", md: "no" })]);
  const e = await abrirEditor(t, { antes: b.antes });
  await e.hasta(() => e.$("[data-hw-borradores-contador]").textContent === "1 en conflicto", "el contador");
  await e.editar();
  e.$("#hw-md").value = PAGINA.md;
  await e.hasta(() => !e.$("[data-hw-oferta]").hidden, "la oferta");
  e.$("[data-hw-oferta-recuperar]").click();
  await e.hasta(() => /Del borrador/.test(e.$("#hw-md").value), "el texto recuperado");
  assert.equal(e.$("[data-hw-oferta]").hidden, true);
  assert.equal(e.$("[data-hw-sin-guardar]").textContent, "Cambios sin guardar");
  assert.equal(e.pedidos.some((p) => p.startsWith("PUT")), false);
});

test("borradores: «Descartar» en la oferta borra solo ese, y escribir retira la oferta", async (t) => {
  const b = conBorradores([borrador("mio"), borrador("de-otra", { pagina: "dos" })]);
  const e = await abrirEditor(t, { antes: b.antes });
  await e.editar();
  e.$("#hw-md").value = PAGINA.md;
  await e.hasta(() => !e.$("[data-hw-oferta]").hidden, "la oferta");
  e.$("[data-hw-oferta-descartar]").click();
  await e.hasta(() => b.guardados().length === 1, "el borrado");
  assert.deepEqual(b.guardados().map((x) => x.id), ["de-otra"]);
  assert.equal(e.$("[data-hw-oferta]").hidden, true);

  const c = conBorradores([borrador("mio")]);
  const f = await abrirEditor(t, { antes: c.antes });
  await f.editar();
  f.$("#hw-md").value = PAGINA.md;
  await f.hasta(() => !f.$("[data-hw-oferta]").hidden, "la oferta");
  escribir(f, "otra cosa");
  assert.equal(f.$("[data-hw-oferta]").hidden, true);
  assert.equal(c.guardados().some((x) => x.id === "mio"), true);
});

test("borradores: al perder la red se guarda lo escrito, el envío fallido queda en cola y al volver la red se avisa", async (t) => {
  const b = conBorradores();
  const e = await abrirEditor(t, { antes: b.antes, api: (_u, init) => { if (init.method === "PUT") throw new TypeError("sin red"); } });
  await e.hasta(() => b.idb.bases.size && e.pedidos.length, "la base");
  await e.editar();
  await new Promise((r) => setTimeout(r, 30));
  escribir(e, "a medio escribir");
  e.w.dispatchEvent(new e.w.Event("offline"));
  await e.hasta(() => b.guardados()[0]?.md === "a medio escribir", "el borrador");
  assert.equal(b.guardados()[0].estado, "local");
  e.w.dispatchEvent(new e.w.Event("online"));
  assert.match(e.$("[data-hw-borradores-aviso]").textContent, /Ya hay conexión/);
  e.$("[data-hw-editor]").dispatchEvent(new e.w.Event("submit", { bubbles: true, cancelable: true }));
  await e.hasta(() => /Sin conexión/.test(e.$("[data-hw-editor-error]").textContent), "el aviso de la cola");
  assert.deepEqual(b.guardados().map((x) => [x.estado, x.md, x.versionOrigen]), [["pendiente", "a medio escribir", 3]]);
  assert.equal(e.$("[data-hw-editor]").hidden, false);
});

test("borradores: con la sesión caducada, volver a la pestaña no repite el aviso ni su enlace", async (t) => {
  const b = conBorradores([borrador("mio", { estado: "pendiente" })]);
  let envios = 0;
  const e = await abrirEditor(t, { antes: b.antes, api: (_u, init) => (init.method === "PUT" ? (envios++, json(401, { error: "Sesión requerida" })) : null) });
  const enlace = () => e.$("[data-hw-borradores-aviso] a");
  await e.hasta(enlace, "el aviso con su enlace");
  const primero = enlace();
  const antes = envios;
  await new Promise((r) => setTimeout(r, 30));
  e.w.document.dispatchEvent(new e.w.Event("visibilitychange"));
  await e.hasta(() => envios > antes, "el segundo envío");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(enlace(), primero, "el mismo enlace: no se volvió a escribir");
});

test("borradores: guardar bien borra el de la sesión; cerrar la base desde otra pestaña lo avisa", async (t) => {
  const b = conBorradores();
  const e = await abrirEditor(t, { antes: b.antes, api: (_u, init) => (init.method === "PUT" ? json(200, { pagina: { ...PAGINA, md: JSON.parse(init.body).md, version: 4 } }) : null) });
  await e.editar();
  await new Promise((r) => setTimeout(r, 30));
  escribir(e, "listo");
  e.w.dispatchEvent(new e.w.Event("offline"));
  await e.hasta(() => b.guardados().length === 1, "el borrador");
  e.$("[data-hw-editor]").dispatchEvent(new e.w.Event("submit", { bubbles: true, cancelable: true }));
  await e.hasta(() => e.$("[data-hw-editor]").hidden && !b.guardados().length, "guardado y sin borrador");
  b.idb.deleteDatabase(BD);
  await e.hasta(() => /se borraron desde otra pestaña/.test(e.$("[data-hw-borradores-aviso]").textContent), "el aviso");
  await e.hasta(() => !b.idb.bases.has(BD), "que la página suelte la base");
});

test("importar con el editor abierto: si otra persona guardó entre medias, guardar manda la versión que se estaba editando", async (t) => {
  let version = 3;
  const puts = [];
  const e = await abrirEditor(t, {
    api(url, init) {
      if (init.method === "POST") return json(409, {});
      if (init.method === "PUT") return puts.push(JSON.parse(init.body)), json(409, { codigo: "version", version });
      return url.searchParams.has("pagina") ? json(200, { yo: "edi", editable: true, pagina: { ...PAGINA, version, md: version === 3 ? PAGINA.md : "# PCB\n\nDe otra persona\n" } }) : null;
    },
  });
  e.w.File.prototype.arrayBuffer = async () => new TextEncoder().encode("# Rotor\n").buffer;
  await e.editar();
  escribir(e, PAGINA.md);
  version = 4;
  e.$("[data-hw-importar]").click();
  e.elegir(["rotor.md"], "[data-hw-importar-archivos]");
  await e.hasta(() => !e.$("[data-hw-imp-ok]").closest("[hidden]") && !e.$("[data-hw-imp-ok]").disabled && e.$("[data-hw-imp-ok]").closest("dialog").open, "el plan");
  e.$("[data-hw-imp-ok]").click();
  await e.hasta(() => !e.$("[data-hw-imp-cerrar]").closest("[hidden]"), "el resultado");
  const lecturas = e.pedidos.length;
  e.$("[data-hw-imp-cerrar]").click();
  await e.hasta(() => e.pedidos.length > lecturas, "el índice nuevo");
  await new Promise((r) => setTimeout(r, 60));
  escribir(e, "# PCB\n\nMi texto\n");
  e.$("[data-hw-guardar]").click();
  await e.hasta(() => puts.length, "el PUT");
  assert.equal(puts[0].version, 3, "con la versión 4 pisaría lo de la otra persona");
});
