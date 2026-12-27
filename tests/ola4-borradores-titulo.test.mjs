// Ola 4 · El título pendiente viaja con el borrador: autoguardado, cola sin red, conflicto y «Recuperar». Nunca se pierde
// el texto por un título a medio escribir.
import { test } from "node:test";
import assert from "node:assert/strict";
import { crearAutoguardado, nuevoBorrador, tituloValido } from "../src/lib/borradores.ts";
import { peticionEnvio, procesarCola, resolverConflicto } from "../src/lib/borradores-cola.ts";
import { borradorParaOfrecer, cuerpoGuardar } from "../src/lib/borradores-ui.ts";
import { cambiarEncabezado, reemplazarEncabezado, mensajeRespuesta, MENSAJE_TITULO } from "../src/lib/hardware-editor.ts";

function almacen() {
  const m = new Map();
  return { m, leer: async (id) => structuredClone(m.get(id) ?? null), guardar: async (b) => void m.set(b.id, structuredClone(b)), borrar: async (id) => void m.delete(id), listar: async () => [...m.values()].map((b) => structuredClone(b)) };
}
const QUIEN = { usuario: "ana", proyecto: "uuv", disciplina: "electronica" };
function sesion(a, estado, extra = {}) {
  let n = 0;
  const auto = crearAutoguardado({ almacen: a, ...QUIEN, nuevoId: () => `id${++n}`, intervalo: { iniciar: () => 1, parar() {} }, ahora: () => 5 });
  auto.iniciar({ pagina: "pcb", version: 3, base: "# PCB\n", leer: () => estado.md, leerTitulo: () => estado.titulo, ...extra });
  return auto;
}
const resp = (status, json) => ({ status, headers: new Headers(), json: async () => json });

test("autoguardado: basta cambiar el título; volver al original borra el borrador", async () => {
  const a = almacen();
  const e = { md: "# PCB\n", titulo: undefined };
  const auto = sesion(a, e);
  assert.equal(await auto.guardarYa(), false);
  e.titulo = "Placa";
  assert.equal(await auto.guardarYa(), true);
  assert.equal(a.m.get("id1").titulo, "Placa");
  assert.equal(await auto.guardarYa(), false, "sin cambios no se reescribe");
  e.titulo = "Placa 2";
  e.md = "# PCB\nx";
  await auto.guardarYa();
  assert.equal(a.m.get("id1").titulo, "Placa 2");
  e.titulo = undefined;
  await auto.guardarYa();
  assert.equal("titulo" in a.m.get("id1"), false, "se quita si el título vuelve al de la página");
  e.md = "# PCB\n";
  await auto.guardarYa();
  assert.equal(a.m.size, 0);
});

test("un título vacío, largo o que falla al leerse no impide guardar el texto; al enviar no pasa", async () => {
  for (const titulo of ["", "   ", "x".repeat(121)]) {
    const a = almacen();
    await sesion(a, { md: "texto", titulo }).guardarYa();
    assert.equal(a.m.get("id1").md, "texto");
    assert.equal(a.m.get("id1").titulo, titulo);
    assert.equal(peticionEnvio(a.m.get("id1")), null);
  }
  const a = almacen();
  await sesion(a, { md: "texto" }, { leerTitulo: () => { throw new Error("x"); } }).guardarYa();
  assert.equal(a.m.get("id1").md, "texto");
  assert.deepEqual([tituloValido(" A "), tituloValido("x".repeat(120))?.length, tituloValido("a\u0007"), tituloValido(3)], ["A", 120, null, null]);
});

test("cola sin red: el PUT lleva el título; un borrador sin título no manda la clave", async () => {
  const a = almacen();
  const auto = sesion(a, { md: "nuevo", titulo: " Placa " });
  assert.equal(await auto.marcarPendiente(), true);
  const cuerpos = [];
  const r = await procesarCola({ almacen: a, usuario: "ana", fetch: async (_u, i) => (cuerpos.push(JSON.parse(i.body)), resp(200, { pagina: { version: 4 } })) });
  assert.equal(r.enviados, 1);
  assert.equal(cuerpos[0].titulo, "Placa");
  assert.equal(a.m.size, 0);
  const viejo = nuevoBorrador({ id: "v", ...QUIEN, pagina: "pcb", md: "x", versionOrigen: 1 }, 1);
  assert.equal("titulo" in viejo, false);
  assert.equal("titulo" in JSON.parse(peticionEnvio(viejo).init.body), false);
});

test("conflicto: el título se conserva y «Usar la mía» lo publica; si otra pestaña lo cambió a media petición, no se borra", async () => {
  const a = almacen();
  const auto = sesion(a, { md: "mío", titulo: "Placa" });
  await auto.marcarConflicto(9);
  assert.deepEqual([a.m.get("id1").estado, a.m.get("id1").titulo], ["conflicto", "Placa"]);
  let cuerpo;
  const enviar = async (_u, i) => {
    cuerpo = JSON.parse(i.body);
    a.m.get("id1").titulo = "Otro";
    return resp(200, { pagina: { version: 10 } });
  };
  const r = await resolverConflicto({ almacen: a, usuario: "ana", id: "id1", eleccion: "mia", versionServidor: 9, fetch: enviar });
  assert.equal(r.tipo, "enviado");
  assert.deepEqual([cuerpo.titulo, cuerpo.version], ["Placa", 9]);
  assert.deepEqual([a.m.get("id1").titulo, a.m.get("id1").versionOrigen], ["Otro", 10]);
  // Sin red: vuelve a la cola con el título.
  const b = almacen();
  await sesion(b, { md: "mío", titulo: "Placa" }).marcarConflicto(9);
  assert.equal((await resolverConflicto({ almacen: b, usuario: "ana", id: "id1", eleccion: "mia", versionServidor: 9, enLinea: () => false })).tipo, "en-cola");
  assert.equal(b.m.get("id1").titulo, "Placa");
});

test("recuperar: se ofrece un borrador que solo cambia el título y retomarlo no lo reescribe", async () => {
  const a = almacen();
  await sesion(a, { md: "# PCB\n", titulo: "Placa" }).guardarYa();
  const lista = await a.listar();
  const filtro = { ...QUIEN, pagina: "pcb", mdActual: "# PCB\n", tituloActual: "PCB" };
  const b = borradorParaOfrecer(lista, filtro);
  assert.equal(b?.titulo, "Placa");
  assert.equal(borradorParaOfrecer(lista, { ...filtro, tituloActual: "Placa" }), null, "ya está así en la página");
  const auto = sesion(a, { md: "# PCB\n", titulo: "Placa" }, { desde: b });
  assert.equal(await auto.guardarYa(), false);
  assert.equal(auto.id(), "id1");
});

test("cuerpoGuardar solo manda el título si cambió, y el 400 de título se explica", () => {
  assert.deepEqual(cuerpoGuardar({ pagina: "p", md: "x", version: 1 }), { pagina: "p", md: "x", version: 1 });
  assert.deepEqual(cuerpoGuardar({ pagina: "p", md: "x", version: 1, titulo: "T", usuario: "ana" }), { pagina: "p", md: "x", version: 1, usuario: "ana", titulo: "T" });
  assert.equal("titulo" in cuerpoGuardar({ pagina: "p", md: "x", version: 1, titulo: null }), false);
  assert.equal(mensajeRespuesta(400, { json: { codigo: "titulo" } }), MENSAJE_TITULO);
});

test("reemplazarEncabezado: también con formato o subrayado; el resto queda byte a byte", () => {
  const resto = "\r\n\r\n    código indentado\r\n\r\n# PCB\r\n";
  for (const h of ["# PCB", "# **PCB**", "  # [PCB](/x) #", "PCB\r\n===", "**PCB**\r\n="]) {
    assert.equal(reemplazarEncabezado(h + resto, "$& Placa").trimStart(), "# $& Placa" + resto, h);
  }
  for (const md of ["", "Texto\n# PCB\n", "## PCB\n", "#PCB\n", "Uno\nDos\n---\n"]) assert.equal(reemplazarEncabezado(md, "Placa"), md);
});

test("cambiarEncabezado: reconoce el título que el editor visual guardó con escapes, y los conserva", () => {
  assert.equal(cambiarEncabezado("# \\*PCB\\*\n\nx\n", "*PCB*", "PCB_1 [v2]"), "# PCB\\_1 \\[v2\\]\n\nx\n");
  assert.equal(cambiarEncabezado("# \\*PCB\\*\n", "*PCB*", "Placa ##"), "# Placa \\#\\#\n", "un # final no se lee como cierre");
  assert.equal(cambiarEncabezado("# *PCB*\n", "*PCB*", "PCB_1"), "# PCB_1\n");
});

test("cambiarEncabezado: solo el primer encabezado y solo si era el título; el resto queda byte a byte", () => {
  assert.equal(cambiarEncabezado("# PCB\r\n\r\nPCB\r\n# PCB\r\n", "PCB", "Placa"), "# Placa\r\n\r\nPCB\r\n# PCB\r\n");
  assert.equal(cambiarEncabezado("\n# PCB", "PCB", "$& $1"), "\n# $& $1");
  assert.equal(cambiarEncabezado(" \r\n   # PCB\r\nx", "PCB", "Placa"), " \r\n   # Placa\r\nx");
  for (const md of ["", "Texto\n# PCB\n", "## PCB\n", "# PCB v2\n", "#PCB\n", "    # PCB\n", "\t# PCB\n", "\n    # PCB\n", "# **PCB**\n"]) assert.equal(cambiarEncabezado(md, "PCB", "Placa"), md);
});
