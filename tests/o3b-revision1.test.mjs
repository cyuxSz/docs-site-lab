// Lote O3b, revisión 1. Lo que cambia:
// - El diálogo de conflicto abierto desde la oferta al reabrir actúa solo sobre ese borrador. No termina la sesión del
//   editor (ni su pendiente) ni cierra el editor. La oferta se oculta en cuanto hay cambios o algo en cola o en conflicto.
// - «Recuperar» no deja salir de la exclusión de la cola a los congelados de la sesión anterior.
// - El cuerpo del PUT manual de guardar se arma en una función pura.
// - resolverConflicto("mia") vuelve a leer antes de borrar.
// - Foco y textos del diálogo, alto del diálogo en pantallas bajas.
// - conCandado: devuelve el resultado de fn y pone un plazo a la espera.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sinComentarios } from "./fixtures/sin-comentarios.mjs";

const ui = () => import("../src/lib/borradores-ui.ts");
const borr = () => import("../src/lib/borradores.ts");
const cola = () => import("../src/lib/borradores-cola.ts");
const leer = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
// Guardas estructurales sobre el código de hardware-editor.ts y hardware-borradores.ts sin comentarios (un comentario no puede satisfacerlas ni esquivarlas).
const editorCrudo = () => `${leer("../src/scripts/hardware-editor.ts")}\n${leer("../src/scripts/hardware-borradores.ts")}`;
const editor = () => sinComentarios(editorCrudo());
const T0 = Date.parse("2026-12-08T12:00:00Z");
const esperar = (ms = 5) => new Promise((r) => setTimeout(r, ms));

const APP_ANTERIOR = ["\\b" + ["ta", "uri"].join(""), "\\b" + ["ru", "st"].join("") + "\\b", "\\b" + ["elec", "tron"].join("") + "\\b", "\\bescritorio"];
const RASTRO_APP_O_ESCRITORIO = new RegExp(APP_ANTERIOR.join("|"), "i");

function almacenMemoria(inicial = []) {
  const m = new Map(inicial.map((b) => [b.id, structuredClone(b)]));
  return {
    m,
    async leer(id) {
      return m.has(id) ? structuredClone(m.get(id)) : null;
    },
    async guardar(b) {
      m.set(b.id, structuredClone(b));
    },
    async borrar(id) {
      m.delete(id);
    },
    async listar() {
      return [...m.values()].map((b) => structuredClone(b));
    },
  };
}

function intervaloFalso() {
  const r = { fn: null, parados: 0 };
  r.iniciar = (fn) => ((r.fn = fn), 1);
  r.parar = () => void r.parados++;
  return r;
}

function resp(status, json = null) {
  return {
    status,
    ok: status >= 200 && status < 300,
    type: "basic",
    redirected: false,
    headers: new Headers(),
    json: async () => {
      if (json === null) throw new SyntaxError("no es JSON");
      return json;
    },
  };
}

function fetchFalso(respuesta) {
  const llamadas = [];
  const f = async (url, init) => {
    llamadas.push({ url, init });
    return typeof respuesta === "function" ? respuesta(url, init) : respuesta;
  };
  f.llamadas = llamadas;
  return f;
}

const viejo = (extra = {}) => ({
  id: "viejo",
  usuario: "edi",
  proyecto: "uuv",
  disciplina: "electronica",
  pagina: "pcb",
  md: "# PCB\nborrador viejo",
  versionOrigen: 2,
  creado: T0 - 600_000,
  actualizado: T0 - 300_000,
  estado: "local",
  intentos: 0,
  proximoIntento: 0,
  ...extra,
});

const PAGINA = { slug: "pcb", titulo: "PCB", md: "# PCB\n", version: 3 };

async function montar({ almacen, locks, plazoCandado } = {}) {
  const { crearAutoguardado } = await borr();
  let n = 0;
  const opciones = { almacen, usuario: "Edi", proyecto: "uuv", disciplina: "electronica", ahora: () => T0, nuevoId: () => `ses-${++n}`, intervalo: intervaloFalso(), locks };
  if (plazoCandado !== undefined) opciones.plazoCandado = plazoCandado;
  return crearAutoguardado(opciones);
}

// Lo que hace el editor con la decisión (el editor real hace lo mismo con terminarSesion y cerrarConflictoYEditor).
async function aplicar(auto, ef, estado) {
  if (ef.terminar === "borrar") await auto.terminar({ borrar: true });
  else if (ef.terminar === "conservar") await auto.terminar({ borrar: false });
  if (ef.cerrarEditor) estado.editorAbierto = false;
  if (ef.cerrarDialogo) estado.dialogoAbierto = false;
}

// ---------- R1. Conflicto abierto desde la oferta: solo actúa sobre ese borrador ----------

test("o3b r1 · efectoConflicto: el conflicto de esta sesión (409 al guardar) termina la sesión y cierra; el de la oferta solo cierra el diálogo", async () => {
  const { efectoConflicto } = await ui();
  assert.equal(typeof efectoConflicto, "function", "src/lib/borradores-ui.ts exporta efectoConflicto({ id, idsSesion, resultado })");
  const ids = ["ses-2", "ses-1"];
  const de = (id, resultado) => efectoConflicto({ id, idsSesion: ids, resultado });
  // De la sesión.
  assert.deepEqual(de("ses-1", { tipo: "enviado", version: 4 }), { terminar: "borrar", cerrarDialogo: true, cerrarEditor: true });
  assert.deepEqual(de("ses-1", { tipo: "descartado" }), { terminar: "borrar", cerrarDialogo: true, cerrarEditor: true });
  assert.deepEqual(de("ses-1", { tipo: "en-cola" }), { terminar: "conservar", cerrarDialogo: true, cerrarEditor: true });
  // De la oferta (no está en la sesión): nunca termina la sesión ni cierra el editor.
  for (const tipo of ["enviado", "descartado", "en-cola"]) {
    assert.deepEqual(de("viejo", { tipo }), { terminar: "nada", cerrarDialogo: true, cerrarEditor: false }, tipo);
  }
  // Lo que deja el diálogo abierto (otro 409, sesión, bloqueado, nada): no cambia nada.
  for (const tipo of ["conflicto", "sesion", "bloqueado", "nada", "raro"]) {
    for (const id of ["ses-1", "viejo"]) {
      assert.deepEqual(de(id, { tipo }), { terminar: "nada", cerrarDialogo: false, cerrarEditor: false }, `${tipo} ${id}`);
    }
  }
});

test("o3b r1 · efectoConflicto con datos raros nunca termina la sesión ni cierra el editor; nunca lanza", async () => {
  const { efectoConflicto } = await ui();
  const quieto = { terminar: "nada", cerrarEditor: false };
  for (const args of [
    undefined,
    null,
    {},
    { id: "ses-1", idsSesion: null, resultado: { tipo: "descartado" } },
    { id: "ses-1", idsSesion: "ses-1", resultado: { tipo: "descartado" } },
    { id: 1, idsSesion: [1], resultado: { tipo: "descartado" } },
    { id: "", idsSesion: [""], resultado: { tipo: "descartado" } },
    { id: "ses-1", idsSesion: ["ses-1"], resultado: null },
    { id: "ses-1", idsSesion: ["ses-1"] },
    { id: "ses-1", idsSesion: { includes: () => true }, resultado: { tipo: "descartado" } },
  ]) {
    let ef;
    assert.doesNotThrow(() => (ef = efectoConflicto(args)));
    assert.equal(ef.terminar, quieto.terminar, JSON.stringify(args));
    assert.equal(ef.cerrarEditor, quieto.cerrarEditor, JSON.stringify(args));
  }
});

test("o3b r1 · puedeOfrecer: la oferta al reabrir solo con el editor sin cambios y sin nada en cola ni en conflicto", async () => {
  const { puedeOfrecer } = await ui();
  assert.equal(typeof puedeOfrecer, "function", "src/lib/borradores-ui.ts exporta puedeOfrecer({ hayCambios, congelados })");
  assert.equal(puedeOfrecer({ hayCambios: false, congelados: [] }), true);
  assert.equal(puedeOfrecer({ hayCambios: true, congelados: [] }), false, "con cambios se oculta");
  assert.equal(puedeOfrecer({ hayCambios: false, congelados: [{ id: "a", estado: "pendiente" }] }), false, "con algo en cola se oculta");
  assert.equal(puedeOfrecer({ hayCambios: false, congelados: [{ id: "a", estado: "conflicto" }] }), false, "con un conflicto de la sesión se oculta");
  // Datos raros: no se ofrece (lo seguro).
  for (const raro of [undefined, null, {}, { hayCambios: "no", congelados: [] }, { hayCambios: false }, { hayCambios: false, congelados: "[]" }]) {
    assert.doesNotThrow(() => puedeOfrecer(raro));
    assert.equal(puedeOfrecer(raro), false, JSON.stringify(raro));
  }
});

test("o3b r1 · de punta a punta: Guardar sin red, «Comparar versiones» de la oferta y «Usar la del servidor» deja el pendiente y el editor abierto", async () => {
  const { borradorParaOfrecer, efectoConflicto, puedeOfrecer, accionRecuperar } = await ui();
  const { resolverConflicto } = await cola();
  const almacen = almacenMemoria([viejo()]);
  const auto = await montar({ almacen });
  let texto = PAGINA.md;
  auto.iniciar({ pagina: PAGINA.slug, version: PAGINA.version, base: PAGINA.md, leer: () => texto });
  // Al abrir: se ofrece el borrador viejo (de una versión anterior: se compara).
  const b = borradorParaOfrecer(await almacen.listar(), { usuario: "Edi", proyecto: "uuv", disciplina: "electronica", pagina: "pcb", excluir: auto.ids(), mdActual: PAGINA.md });
  assert.equal(b?.id, "viejo");
  assert.equal(accionRecuperar(b, PAGINA.version), "comparar");
  assert.equal(puedeOfrecer({ hayCambios: false, congelados: auto.congelados() }), true);
  // La persona escribe y pulsa Guardar sin red: la oferta ya no se puede usar.
  texto = "# PCB\nlo mío, confirmado";
  assert.equal(puedeOfrecer({ hayCambios: true, congelados: auto.congelados() }), false);
  assert.equal(await auto.marcarPendiente(), true);
  const pendiente = auto.congelados().find((c) => c.estado === "pendiente");
  assert.ok(pendiente);
  assert.equal(puedeOfrecer({ hayCambios: false, congelados: auto.congelados() }), false, "con algo en cola la oferta se oculta");
  // Aun si el diálogo ya estaba abierto desde la oferta: «Usar la del servidor» solo borra el borrador viejo.
  const estado = { editorAbierto: true, dialogoAbierto: true };
  const r = await resolverConflicto({ almacen, usuario: "Edi", id: b.id, eleccion: "servidor" });
  assert.equal(r.tipo, "descartado");
  await aplicar(auto, efectoConflicto({ id: b.id, idsSesion: auto.ids(), resultado: r }), estado);
  assert.equal(almacen.m.has("viejo"), false, "el borrador viejo se borra");
  assert.equal(almacen.m.get(pendiente.id)?.estado, "pendiente", "el pendiente confirmado sigue");
  assert.equal(almacen.m.get(pendiente.id)?.md, "# PCB\nlo mío, confirmado");
  assert.equal(estado.editorAbierto, true, "el editor sigue abierto");
  assert.equal(estado.dialogoAbierto, false);
  assert.notEqual(auto.id(), null, "la sesión sigue");
  assert.ok(auto.ids().includes(pendiente.id), "la cola sigue sin enviar el pendiente con el editor abierto");
});

test("o3b r1 · de punta a punta: «Usar la mía» enviado desde la oferta tampoco toca la sesión ni lo escrito", async () => {
  const { efectoConflicto } = await ui();
  const { resolverConflicto } = await cola();
  const almacen = almacenMemoria([viejo()]);
  const auto = await montar({ almacen });
  let texto = PAGINA.md;
  auto.iniciar({ pagina: PAGINA.slug, version: PAGINA.version, base: PAGINA.md, leer: () => texto });
  texto = "# PCB\nlo mío";
  assert.equal(await auto.marcarPendiente(), true);
  texto = "# PCB\nlo mío y más";
  await auto.guardarYa();
  const local = auto.id();
  const f = fetchFalso(resp(200, { pagina: { slug: "pcb", titulo: "PCB", md: "# PCB\nborrador viejo", version: 4 } }));
  const r = await resolverConflicto({ almacen, usuario: "Edi", id: "viejo", eleccion: "mia", versionServidor: 3, fetch: f, enLinea: () => true });
  assert.equal(r.tipo, "enviado");
  const estado = { editorAbierto: true, dialogoAbierto: true };
  await aplicar(auto, efectoConflicto({ id: "viejo", idsSesion: auto.ids(), resultado: r }), estado);
  assert.equal(estado.editorAbierto, true);
  assert.equal(almacen.m.get(local)?.md, "# PCB\nlo mío y más", "lo escrito (local) sigue");
  assert.equal([...almacen.m.values()].filter((x) => x.estado === "pendiente").length, 1, "el pendiente sigue");
});

test("o3b r1 · de punta a punta: el 409 al guardar sí termina la sesión con «Usar la del servidor» y cierra el editor", async () => {
  const { efectoConflicto } = await ui();
  const { resolverConflicto } = await cola();
  const almacen = almacenMemoria();
  const auto = await montar({ almacen });
  let texto = PAGINA.md;
  auto.iniciar({ pagina: PAGINA.slug, version: PAGINA.version, base: PAGINA.md, leer: () => texto });
  texto = "# PCB\nlo mío";
  assert.equal(await auto.marcarConflicto(4), true);
  const c = auto.congelados().find((x) => x.estado === "conflicto");
  const r = await resolverConflicto({ almacen, usuario: "Edi", id: c.id, eleccion: "servidor" });
  const estado = { editorAbierto: true, dialogoAbierto: true };
  await aplicar(auto, efectoConflicto({ id: c.id, idsSesion: auto.ids(), resultado: r }), estado);
  assert.equal(estado.editorAbierto, false);
  assert.equal(auto.id(), null);
  assert.equal(almacen.m.size, 0);
});

test("o3b r1 · el editor decide con efectoConflicto y auto.ids(), y oculta la oferta con puedeOfrecer (guarda documental)", () => {
  const src = `${editor()}\n${sinComentarios(leer("../src/scripts/hardware-conflicto.ts"))}`;
  const tramo = (desde, hasta) => {
    const i = src.indexOf(desde);
    assert.ok(i >= 0, desde);
    const j = src.indexOf(hasta, i + desde.length);
    return src.slice(i, j < 0 ? undefined : j);
  };
  for (const [nombre, h] of [
    ["Usar la mía", tramo("escuchar(btnUsarMia", "escuchar(btnUsarServidor")],
    ["Usar la del servidor", tramo("escuchar(btnUsarServidor", "escuchar(btnConflictoNo")],
  ]) {
    assert.match(h, /\befectoConflicto\(/, `${nombre} decide con efectoConflicto`);
    assert.match(src, /idsSesion: \(\) => borradores\.auto\?\.ids\(\) \?\? \[\]/);
    assert.match(h, /idsSesion: idsSesion\(\)/, `${nombre} mira si el borrador es de la sesión`);
    assert.doesNotMatch(h, /^\s*await terminarSesion\(true\);\s*$/m, `${nombre} no termina la sesión sin mirar de dónde viene el borrador`);
  }
  assert.match(tramo("async function ofrecerBorrador", "escuchar(btnOfertaRecuperar"), /\bpuedeOfrecer\(/, "ofrecerBorrador no ofrece con cambios o congelados");
  assert.match(tramo("function actualizarSinGuardar", "\n  }"), /borradores\.retirarOferta\(\)/, "al primer cambio la oferta se oculta");
  assert.match(tramo("function retirarOferta", "\n  }"), /ocultarOferta\(/);
});

// ---------- R2. «Recuperar» ----------

test("o3b r2 · «Recuperar» en la misma sesión: los congelados de la sesión anterior siguen fuera de la cola mientras el editor siga abierto", async () => {
  const { crearCola } = await cola();
  const almacen = almacenMemoria([viejo({ versionOrigen: 3 })]);
  const auto = await montar({ almacen });
  let texto = PAGINA.md;
  auto.iniciar({ pagina: PAGINA.slug, version: PAGINA.version, base: PAGINA.md, leer: () => texto });
  texto = "# PCB\nen cola";
  assert.equal(await auto.marcarPendiente(), true);
  const pend = auto.congelados()[0].id;
  // «Recuperar» retoma el borrador viejo en una sesión nueva.
  auto.iniciar({ pagina: PAGINA.slug, version: PAGINA.version, base: PAGINA.md, leer: () => texto, desde: almacen.m.get("viejo") });
  assert.equal(auto.id(), "viejo", "retoma el borrador");
  assert.ok(auto.ids().includes(pend), "el pendiente de antes sigue excluido de la cola");
  assert.ok(auto.congelados().some((c) => c.id === pend && c.estado === "pendiente"), "«Descartar» sigue avisando del pendiente");
  const f = fetchFalso(resp(200, { pagina: { slug: "pcb", md: "x", version: 4 } }));
  const c = crearCola({ almacen, usuario: "Edi", fetch: f, enLinea: () => true, excluir: () => auto.ids() });
  await c.ejecutar();
  assert.equal(f.llamadas.length, 0, "con el editor abierto la cola no lo envía");
  assert.equal(almacen.m.get(pend)?.estado, "pendiente");
  // Al cerrar el editor (sin borrar) la cola ya lo puede enviar.
  await auto.terminar({ borrar: false });
  await c.ejecutar();
  assert.equal(f.llamadas.length, 1);
});

test("o3b r2 · «Recuperar» guarda lo escrito antes de retomar y no se ofrece con cambios o congelados (guarda documental)", () => {
  const src = editor();
  const i = src.indexOf('escuchar(btnOfertaRecuperar, "click"');
  assert.ok(i >= 0);
  const h = src.slice(i, src.indexOf("escuchar(btnOfertaDescartar", i));
  assert.match(h, /\bpuedeOfrecer\(/, "con cambios o congelados no pisa el editor");
  const g = h.search(/await auto\??\.guardarYa\(\)/);
  const n = h.search(/auto\??\.iniciar\(/);
  assert.ok(g >= 0, "await auto.guardarYa() antes de iniciar");
  assert.ok(n > g, "guardarYa va antes de iniciar");
});

// ---------- R3. Cuerpo del PUT manual de guardar ----------

test("o3b r3 · cuerpoGuardar: con usuario conocido lo incluye; sin usuario no lleva la clave", async () => {
  const { cuerpoGuardar } = await ui();
  assert.equal(typeof cuerpoGuardar, "function", "src/lib/borradores-ui.ts exporta cuerpoGuardar({ pagina, md, version, usuario })");
  assert.deepEqual(cuerpoGuardar({ pagina: "pcb", md: "# PCB\n", version: 3, usuario: "edi" }), { pagina: "pcb", md: "# PCB\n", version: 3, usuario: "edi" });
  for (const usuario of [undefined, null, "", 0, false, {}, ["edi"]]) {
    const c = cuerpoGuardar({ pagina: "pcb", md: "# PCB\n", version: 3, usuario });
    assert.deepEqual(c, { pagina: "pcb", md: "# PCB\n", version: 3 }, `usuario ${JSON.stringify(usuario)}`);
    assert.equal(Object.hasOwn(c, "usuario"), false);
  }
});

test("o3b r3 · el PUT de guardar arma su cuerpo con cuerpoGuardar y el usuario de la sesión (guarda documental anclada a la llamada)", () => {
  const src = editor();
  const i = src.indexOf("async function guardar(");
  assert.ok(i >= 0);
  const g = src.slice(i, src.indexOf("\n  }\n", i));
  assert.match(g, /api\("PUT",\s*\{\s*cuerpo:\s*cuerpoGuardar\(\{[^}]*usuario:\s*borradores\.usuario[^}]*\}\)\s*\}\)/, "api(\"PUT\", { cuerpo: cuerpoGuardar({ …, usuario: borradores.usuario }) })");
});

test("o3b r3 · ningún comentario de hardware-editor.ts reproduce en prosa la condición del usuario del PUT (usuarioSesion ?)", () => {
  const crudo = editorCrudo();
  const codigo = sinComentarios(crudo);
  const cuenta = (t) => (t.match(/usuarioSesion\s*\?/g) ?? []).length;
  assert.equal(cuenta(crudo), cuenta(codigo), "quitar el comentario de guardar con «usuarioSesion ? se manda : se omite»: lo cubre cuerpoGuardar y su test");
});

test("o3b r3 · sinComentarios quita // y /* */ sin tocar cadenas, plantillas ni regex", async () => {
  const ej = [
    'const a = "http://x"; // fuera',
    "const r = /\\/\\//g; /* fuera */ const t = `a${ {x:1}.x }//dentro`; x = 4 / 2 // fuera",
    "const u = `p ${`q ${1} //dentro`} //dentro`; // fuera",
    "f(a, true /* fuera */);",
  ].join("\n");
  const out = sinComentarios(ej);
  assert.doesNotMatch(out, /fuera/);
  assert.equal((out.match(/dentro/g) ?? []).length, 3);
  assert.match(out, /"http:\/\/x"/);
  assert.match(out, /\/\\\/\\\/\/g/, "la regex /\\/\\//g sigue entera");
  assert.match(out, /x = 4 \/ 2/);
  assert.equal(out.split("\n").length, 4, "conserva las líneas");
});

// ---------- R4. resolverConflicto("mia") vuelve a leer antes de borrar ----------

test("o3b r4 · «Usar la mía» enviado: si el borrador cambió mientras tanto, se conserva sobre la versión nueva", async () => {
  const { resolverConflicto } = await cola();
  const almacen = almacenMemoria([viejo({ id: "c1", estado: "conflicto", versionServidor: 3, md: "# PCB\nla mía" })]);
  const f = fetchFalso(async () => {
    // Otra pestaña lo retoma y escribe mientras el PUT va de camino.
    const b = almacen.m.get("c1");
    almacen.m.set("c1", { ...b, estado: "local", md: "# PCB\nla mía y lo nuevo", actualizado: T0 });
    return resp(200, { pagina: { slug: "pcb", md: "# PCB\nla mía", version: 4 } });
  });
  const r = await resolverConflicto({ almacen, usuario: "Edi", id: "c1", eleccion: "mia", versionServidor: 3, fetch: f, enLinea: () => true });
  assert.equal(r.tipo, "enviado");
  const queda = almacen.m.get("c1");
  assert.ok(queda, "no se borra lo que cambió");
  assert.equal(queda.md, "# PCB\nla mía y lo nuevo");
  assert.equal(queda.versionOrigen, 4, "sobre la versión recién publicada, como la cola");
});

test("o3b r4 · «Usar la mía» enviado sin cambios en medio: se borra como antes (guarda)", async () => {
  const { resolverConflicto } = await cola();
  const almacen = almacenMemoria([viejo({ id: "c1", estado: "conflicto", versionServidor: 3 })]);
  const f = fetchFalso(resp(200, { pagina: { slug: "pcb", md: "x", version: 4 } }));
  const r = await resolverConflicto({ almacen, usuario: "Edi", id: "c1", eleccion: "mia", versionServidor: 3, fetch: f, enLinea: () => true });
  assert.equal(r.tipo, "enviado");
  assert.equal(almacen.m.has("c1"), false);
});

// ---------- R5. Foco y textos del diálogo de conflicto ----------

test("o3b r5 · textos del diálogo: cargando la versión del servidor y qué hacer si no llega", async () => {
  const u = await ui();
  assert.equal(u.MENSAJE_CARGANDO_SERVIDOR, "Cargando la versión del servidor…");
  const m = u.MENSAJE_SERVIDOR_NO_CARGO;
  assert.equal(typeof m, "string", "src/lib/borradores-ui.ts exporta MENSAJE_SERVIDOR_NO_CARGO");
  assert.match(m, /Decidir después/, "dice cómo cerrar");
  assert.match(m, /vuelve a abrir|ábrel[ao] de nuevo/i, "y que se vuelva a abrir");
  for (const t of [u.MENSAJE_CARGANDO_SERVIDOR, m]) {
    assert.ok(t.length <= 160);
    assert.doesNotMatch(t, /[<>]/);
    assert.doesNotMatch(t, RASTRO_APP_O_ESCRITORIO);
  }
});

test("o3b r5 · diálogo: el foco va a una región con tabindex=-1 antes de deshabilitar, «Cargando…» mientras llega y el resultado se aplica aunque se cierre (guarda documental)", () => {
  const src = sinComentarios(leer("../src/scripts/hardware-conflicto.ts"));
  const pag = leer("../src/pages/[project]/[disciplina].astro");
  assert.match(pag, /<p[^>]*(data-hw-conflicto-error|data-hw-conflicto-nota)[^>]*tabindex="-1"|<p[^>]*tabindex="-1"[^>]*(data-hw-conflicto-error|data-hw-conflicto-nota)/, "región del diálogo que recibe el foco");
  const i = src.indexOf("function ocuparConflicto(");
  assert.ok(i >= 0);
  const o = src.slice(i, src.indexOf("\n  }\n", i));
  const foco = o.search(/\.focus\(/);
  const des = o.search(/\.disabled\s*=/);
  assert.ok(foco >= 0 && foco < des, "mueve el foco antes de deshabilitar los botones");
  assert.match(src, /\bMENSAJE_CARGANDO_SERVIDOR\b/);
  assert.match(src, /\bMENSAJE_SERVIDOR_NO_CARGO\b/);
  for (const [desde, hasta] of [
    ["escuchar(btnUsarMia", "escuchar(btnUsarServidor"],
    ["escuchar(btnUsarServidor", "escuchar(btnConflictoNo"],
  ]) {
    const a = src.indexOf(desde);
    const h = src.slice(a, src.indexOf(hasta, a + desde.length));
    assert.doesNotMatch(h, /if \(conflicto !== c\) return;/, `${desde}: un resultado no se descarta si el diálogo se cerró`);
  }
});

// ---------- R6. Diálogo en pantallas bajas ----------

test("o3b r6 · estilos: el diálogo de conflicto cabe en pantallas bajas y la nota no queda pegada al título", () => {
  const css = leer("../src/styles/global.css");
  const base = css.match(/^\.hw-conflicto\s*\{[^}]*\}/m)?.[0] ?? "";
  assert.match(base, /max-height:\s*calc\(100dvh - 24px\)/);
  assert.match(base, /overflow-y:\s*auto/);
  const pre = css.match(/^\.hw-conflicto pre\s*\{[^}]*\}/m)?.[0] ?? "";
  assert.match(pre, /max-height:\s*30dvh/, "fuera del media de ≥900 px");
  assert.match(css, /\.hw-conflicto \.atajos-nota\s*\{[^}]*padding-top/);
});

// ---------- R7. conCandado ----------

// Doble de navigator.locks que respeta { signal } como el real.
function locksFalso({ fallarTras = false } = {}) {
  const l = { llamadas: [], ocupado: null };
  l.tomar = () => {
    let soltar;
    l.ocupado = new Promise((r) => (soltar = r));
    return () => {
      l.ocupado = null;
      soltar();
    };
  };
  l.request = async (nombre, opc, fn) => {
    if (typeof opc === "function") {
      fn = opc;
      opc = {};
    }
    l.llamadas.push({ nombre, opc: { ...opc } });
    const signal = opc?.signal;
    while (l.ocupado) {
      if (signal?.aborted) throw new DOMException("abortado", "AbortError");
      await Promise.race([l.ocupado, new Promise((r) => (signal ? signal.addEventListener("abort", r, { once: true }) : null))]);
      if (signal?.aborted) throw new DOMException("abortado", "AbortError");
    }
    const r = await fn({ name: nombre });
    if (fallarTras) throw new Error("el candado falló al soltar");
    return r;
  };
  return l;
}

test("o3b r7 · si el candado rechaza después de escribir el pendiente, marcarPendiente devuelve true y la sesión lo congela", async () => {
  const almacen = almacenMemoria();
  const auto = await montar({ almacen, locks: locksFalso({ fallarTras: true }) });
  let texto = "primero";
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => texto });
  assert.equal(await auto.marcarPendiente(), true, "el pendiente existe: el editor dice «en cola»");
  assert.deepEqual(auto.congelados().map((c) => c.estado), ["pendiente"]);
  assert.equal([...almacen.m.values()].filter((b) => b.estado === "pendiente").length, 1);
});

test("o3b r7 · la espera del candado tiene plazo: no bloquea el autoguardado si otra pestaña lo tiene tomado", async () => {
  const locks = locksFalso();
  const almacen = almacenMemoria();
  const auto = await montar({ almacen, locks, plazoCandado: 30 });
  let texto = "primero";
  auto.iniciar({ pagina: "pcb", version: 3, base: "", leer: () => texto });
  const soltar = locks.tomar();
  try {
    texto = "segundo";
    const r = await Promise.race([auto.marcarPendiente(), esperar(1000).then(() => "colgado")]);
    assert.notEqual(r, "colgado", "marcarPendiente vuelve al vencer el plazo");
    assert.equal(r, false, "sin candado no queda en cola");
    assert.equal([...almacen.m.values()].filter((b) => b.estado === "pendiente").length, 0, "no escribe un pendiente a medias");
    assert.ok(locks.llamadas.some((ll) => ll.opc?.signal), "espera con un AbortSignal");
    texto = "tercero";
    const g = await Promise.race([auto.guardarYa(), esperar(1000).then(() => "colgado")]);
    assert.notEqual(g, "colgado", "la serie del autoguardado sigue");
    assert.equal(g, true);
    assert.equal(almacen.m.get(auto.id())?.md, "tercero");
  } finally {
    soltar();
  }
});
