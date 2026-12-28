// Ola 6 · Subir muchas fotos: límite propio en el servidor y, en el editor, fila con espera, avance y reintento de lo que falló.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { almacenMemoria } from "./fixtures/almacen-memoria.mjs";
import { abrirEditor } from "./fixtures/ola6-editor.mjs";
import { crearHandler, MAX_SUBIDAS } from "../lib/archivos-core.mjs";
import { crearFila, enviarConEspera, ErrorSubida, MAX_ESPERAS } from "../src/lib/subir-cola.ts";
import { textoResumen } from "../src/lib/importar-plan.ts";

const SECRET = "s".repeat(40);
const fotos = (n) => Array.from({ length: n }, (_, i) => `f${i + 1}.png`);
const enlaces = (e) => [...e.$("#hw-md").value.matchAll(/!\[([^\]]+)\]\([^)]*id=([^)]+)\)/g)].map((m) => m[1]);

test("servidor: una tanda de fotos no gasta las escrituras de páginas y tiene su propio tope con Retry-After", async () => {
  const redis = almacenMemoria();
  const blob = { subir: async (_k, s) => void (await new Response(s).arrayBuffer()), leer: async () => null, borrar: async () => {} };
  const h = crearHandler({ env: { SESSION_SECRET: SECRET }, redis, blob, proyectos: [{ id: "uuv", disciplinas: { electronica: { editores: ["edi"] } } }], restringidos: {} });
  const body = Buffer.from(JSON.stringify({ login: "edi", exp: Date.now() + 864e5 })).toString("base64url");
  const cookie = `docs_session=${encodeURIComponent(`${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`)}`;
  const subir = () => h(new Request(`https://docs.example/api/archivos/?${new URLSearchParams({ proyecto: "uuv", disciplina: "electronica", id: crypto.randomUUID(), nombre: "a.png" })}`, {
    method: "POST", headers: { cookie, origin: "https://docs.example", "content-type": "application/octet-stream", "content-length": "1" }, body: new Uint8Array([1]),
  }));
  for (let i = 0; i < MAX_SUBIDAS; i++) assert.equal((await subir()).status, 201, `foto ${i + 1}`);
  const r = await subir();
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get("retry-after")) > 0);
  assert.equal(redis.data.has("hw:rl:edi"), false, "las 10 escrituras de páginas siguen enteras");
});

test("enviarConEspera: espera lo que pide el servidor, se rinde tras varias y un 409 tras un corte es que ya llegó", async () => {
  const guion = (...r) => async () => { const x = r.shift(); if (x) throw x; };
  const esperas = [];
  const esperar = async (s) => void esperas.push(s);
  await enviarConEspera({ dudosa: false }, guion(new ErrorSubida(429, "7"), new ErrorSubida(429, "no es un número")), esperar);
  assert.deepEqual(esperas, [7, 60]);
  await assert.rejects(enviarConEspera({ dudosa: false }, async () => { throw new ErrorSubida(429, "1"); }, esperar), /429/);
  assert.equal(esperas.length, 2 + MAX_ESPERAS);
  const envio = { dudosa: false };
  await assert.rejects(enviarConEspera(envio, guion(new TypeError("red")), esperar));
  await enviarConEspera(envio, guion(new ErrorSubida(409)), esperar);
  await assert.rejects(enviarConEspera({ dudosa: false }, guion(new ErrorSubida(409)), esperar), /409/, "sin corte previo, el 409 es un fallo");
});

test("editor: 15 fotos suben de una en una y en orden aunque el servidor pida esperar", async (t) => {
  let vivas = 0;
  let maximo = 0;
  let avance = "";
  const e = await abrirEditor(t, {
    subida: async (_e, n) => {
      maximo = Math.max(maximo, ++vivas);
      if (n === 3) avance = e.$("[data-hw-subiendo]").textContent;
      await new Promise((r) => setTimeout(r, 1));
      vivas--;
      return n === 11 ? [429, { "retry-after": "30" }] : [201];
    },
  });
  await e.editar();
  e.elegir(fotos(15));
  assert.equal(e.$("[data-hw-guardar]").disabled, true);
  await e.libre();
  assert.match(avance, /3 de 15/);
  assert.deepEqual(enlaces(e), fotos(15));
  assert.equal(maximo, 1);
  assert.ok(e.esperas.includes(30_000));
  assert.equal(e.envios[10].id, e.envios[11].id, "se repite la misma, no otra");
  assert.match(e.$("[data-hw-subiendo]").textContent, /^15 archivos subidos/);
  assert.equal(e.$("[data-hw-subida-fallos]").hidden, true);
});

test("fila: cada tanda cuenta sus fotos ajustadas aunque se añada otra antes de que acabe", async () => {
  let n = 0;
  const fila = crearFila({ uuid: () => String(++n), subir: async ({ archivo }) => (await new Promise((r) => setTimeout(r, 1)), { ok: true, ajustada: archivo === "foto" }) });
  const [a, b] = await Promise.all([fila.agregar(["foto", "foto", "plano"]), fila.agregar(["plano", "foto"])]);
  assert.deepEqual([a.hechos, a.ajustadas, b.hechos, b.ajustadas], [3, 2, 2, 1]);
});

test("editor: se ven todos los que fallaron, no solo el último, y reintentar sube solo esos", async (t) => {
  let roto = true;
  const e = await abrirEditor(t, { subida: ({ nombre }) => (nombre === "f2.png" && roto ? [503] : nombre === "f4.png" && roto ? "red" : [201]) });
  await e.editar();
  e.elegir([...fotos(5), "nota.exe"]);
  await e.libre();
  assert.deepEqual(enlaces(e), ["f1.png", "f3.png", "f5.png"]);
  assert.match(e.$("[data-hw-editor-error]").textContent, /3 de 6/);
  const lista = () => [...e.$("[data-hw-subida-lista]").children].map((li) => li.textContent.split(":")[0]);
  assert.deepEqual(lista(), ["f2.png", "f4.png", "nota.exe"]);
  assert.equal(e.$("[data-hw-subida-reintentar]").textContent, "Reintentar 2 archivos", "el que no se admite no se reintenta");
  roto = false;
  const antes = e.envios.length;
  e.$("[data-hw-subida-reintentar]").click();
  await e.libre();
  assert.deepEqual(e.envios.slice(antes).map((x) => x.nombre), ["f2.png", "f4.png"]);
  assert.deepEqual(enlaces(e), ["f1.png", "f3.png", "f5.png", "f2.png", "f4.png"]);
  assert.deepEqual(lista(), ["nota.exe"]);
  e.$("[data-hw-subida-olvidar]").click();
  assert.equal(e.$("[data-hw-subida-fallos]").hidden, true);
});

test("editor: una foto que ya había llegado cuando se cortó la red no se sube dos veces", async (t) => {
  const vistos = new Set();
  const e = await abrirEditor(t, { subida: ({ id }) => { if (vistos.has(id)) return [409]; vistos.add(id); return "red"; } });
  await e.editar();
  e.elegir(["a.png"]);
  await e.libre();
  assert.match(e.$("[data-hw-editor-error]").textContent, /^a\.png: No hay conexión/);
  e.$("[data-hw-subida-reintentar]").click();
  await e.libre();
  assert.deepEqual(enlaces(e), ["a.png"]);
  assert.equal(e.$("[data-hw-editor-error]").textContent, "");
});

test("editor: al cancelar la edición se corta la fila y nada entra en la edición siguiente", async (t) => {
  const e = await abrirEditor(t, { subida: () => new Promise((r) => setTimeout(() => r([201]), 15)) });
  await e.editar();
  e.$("#hw-md").value = "# PCB\n\nTexto\n";
  e.elegir(fotos(4));
  await e.hasta(() => e.envios.length === 1, "la primera");
  e.$("[data-hw-cancelar]").click();
  await e.hasta(() => e.$("[data-hw-editor]").hidden, "el editor cerrado");
  await e.editar();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(e.envios.length, 1);
  assert.equal(e.$("#hw-md").value, "");
  assert.equal(e.$("[data-hw-guardar]").disabled, false);
});

test("importar: el tiempo previsto cuenta las imágenes con su propio límite", () => {
  const plan = (p, i) => ({ paginas: Array(p).fill({}), imagenes: Array(i).fill({}) });
  assert.doesNotMatch(textoResumen(plan(5, 40)), /Tardará/);
  assert.match(textoResumen(plan(1, 130)), /unos 2 min/);
});

test("editor: un PDF a medio subir no entra en la edición siguiente", async (t) => {
  let llega;
  const e = await abrirEditor(t, { subida: () => new Promise((r) => { llega = () => r([201]); }) });
  await e.editar();
  e.$("#hw-md").value = "# PCB\n\nTexto\n";
  e.elegir(["plano.pdf"], "[data-hw-archivo-pdf]");
  await e.hasta(() => e.envios.length === 1, "la subida");
  e.$("[data-hw-cancelar]").click();
  await e.hasta(() => e.$("[data-hw-editor]").hidden, "el editor cerrado");
  await e.editar();
  llega();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(e.$("#hw-md").value, "");
  assert.doesNotMatch(e.$("[data-hw-editor-error]").textContent, /plano/);
  assert.equal(e.$("[data-hw-guardar]").disabled, false);
});

test("editor: el aviso de un archivo dañado no aparece en la edición siguiente", async (t) => {
  for (const [nombre, entrada] of [["plano.pdf", "[data-hw-archivo-pdf]"], ["foto.png", undefined]]) {
    const e = await abrirEditor(t);
    await e.editar();
    let leido;
    const archivo = new e.w.File(["x"], nombre);
    archivo.slice = () => ({ arrayBuffer: () => new Promise((r) => (leido = () => r(new TextEncoder().encode("<html>").buffer))) });
    e.elegir([archivo], entrada);
    await e.hasta(() => leido, "la lectura del archivo");
    e.$("[data-hw-cancelar]").click();
    if (e.$("#hw-descartar").open) e.$("#hw-descartar [data-hw-ok]").click();
    await e.hasta(() => e.$("[data-hw-editor]").hidden, "el editor cerrado");
    e.$("[data-hw-editar]").click();
    await e.hasta(() => !e.$(".hw-editor-cuerpo").hidden, "el editor abierto otra vez");
    leido();
    await e.libre();
    assert.doesNotMatch(e.$("[data-hw-editor]").textContent, /está dañado/, nombre);
    assert.equal(e.envios.length, 0);
  }
});

test("editor: una lectura que quedó de la edición anterior no esconde el progreso de la subida actual", async (t) => {
  for (const falla of [false, true]) {
    let llega;
    const e = await abrirEditor(t, { subida: () => new Promise((r) => { llega = () => r([201]); }) });
    await e.editar();
    let acabar;
    const viejo = new e.w.File(["x"], "viejo.pdf");
    viejo.slice = () => ({ arrayBuffer: () => new Promise((r, no) => (acabar = () => (falla ? no(new Error("lectura")) : r(new TextEncoder().encode("%PDF-").buffer)))) });
    e.elegir([viejo], "[data-hw-archivo-pdf]");
    await e.hasta(() => acabar, "la lectura");
    e.$("[data-hw-cancelar]").click();
    if (e.$("#hw-descartar").open) e.$("#hw-descartar [data-hw-ok]").click();
    await e.hasta(() => e.$("[data-hw-editor]").hidden, "el editor cerrado");
    assert.equal(e.$("[data-hw-progreso]").hidden, true);
    e.$("[data-hw-editar]").click();
    await e.hasta(() => !e.$(".hw-editor-cuerpo").hidden, "el editor abierto otra vez");
    e.elegir(["nuevo.pdf"], "[data-hw-archivo-pdf]");
    await e.hasta(() => e.envios.length === 1, "la subida nueva");
    acabar();
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual([e.$("[data-hw-progreso]").hidden, e.$("[data-hw-subiendo]").textContent], [false, "Subiendo nuevo.pdf…"]);
    llega();
    await e.libre();
    assert.equal(e.$("[data-hw-progreso]").hidden, true);
  }
});

test("editor: el reintento de una foto que pudo haber llegado manda la misma, aunque cambie «Subir original»", async (t) => {
  let n = 0;
  const e = await abrirEditor(t, { subida: () => (++n === 1 ? "red" : [201]) });
  await e.editar();
  const u32 = (v) => [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255];
  const trozo = (tipo, datos) => [...u32(datos.length), ...Buffer.from(tipo), ...datos, 0, 0, 0, 0];
  const bytes = Uint8Array.from([0x89, ...Buffer.from("PNG\r\n\x1a\n"), ...trozo("IHDR", [...u32(8), ...u32(8), 8, 6, 0, 0, 0]), ...trozo("tEXt", Buffer.from("Raw profile type exif\0GPS")), ...trozo("IDAT", [1]), ...trozo("IEND", [])]);
  const foto = new e.w.File([bytes], "a.png", { type: "image/png" });
  foto.arrayBuffer = async () => e.w.Uint8Array.from(bytes).buffer;
  e.elegir([foto]);
  await e.libre();
  assert.ok(e.envios[0].archivo.size < foto.size, "la primera salió sin la ubicación");
  e.$("[data-hw-original]").checked = true;
  e.$("[data-hw-subida-reintentar]").click();
  await e.libre();
  assert.equal(e.envios.length, 2);
  assert.equal(e.envios[1].id, e.envios[0].id);
  assert.equal(e.envios[1].archivo, e.envios[0].archivo);
});
