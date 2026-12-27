// Ola 6 · Menciones sin leer: la API sobre D1 de verdad (node:sqlite) y el menú de Base.astro en jsdom.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";
import { ADMIN_DEMO, DEMO } from "./fixtures/acceso-demo.mjs";
import { clienteD1 } from "../lib/almacen-d1.mjs";
import { crearWorker } from "../worker/index.mjs";
import { leerRespuesta } from "../src/lib/menciones-lista.ts";

const SECRET = "s".repeat(40);
const ORIGIN = "https://docs.example";
const PROYECTOS = [{ id: "uuv", name: "UUV · uuv_software", disciplinas: { electronica: {} } }, { id: "usv", name: "USV" }, { id: "restringido-demo", name: "Secreto" }];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function montar(proyectos = PROYECTOS) {
  const DB = crearD1();
  const almacen = clienteD1(DB);
  const worker = crearWorker({ restringidos: DEMO, proyectos });
  const env = { DB, SESSION_SECRET: SECRET, GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "cs", ALLOWED_ORG: "vanttec", ALLOWED_USERS: "", ASSETS: { fetch: async () => new Response("", { status: 404 }) } };
  let n = 0;
  return {
    DB,
    async comentar(pagina, texto, extra = {}) {
      const id = extra.id ?? uuid(++n);
      const c = { id, padre: null, autor: "bea", tipo: "duda", texto, creado: new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString(), ...extra };
      await almacen.exec([["HSET", `com:${pagina}`, id, JSON.stringify(c)], ["SADD", `com:idx:${pagina.split("/")[1]}`, pagina]]);
      return id;
    },
    async pedir(login, qs = "menciones=1") {
      const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
      const cookie = login ? `docs_session=${encodeURIComponent(`${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`)}` : "";
      DB.stats.sql.length = 0;
      const r = await worker.fetch(new Request(`${ORIGIN}/api/comentarios/?${qs}`, { headers: { cookie } }), env, {});
      return { status: r.status, consultas: DB.stats.sql.length, json: await r.json().catch(() => null) };
    },
  };
}

test("menciones de todos los proyectos visibles, la más reciente primero; ni propias, ni borradas, ni de nombres parecidos", async () => {
  const m = montar();
  const a = await m.comentar("/uuv/quickstart/", "mira @Ana esto");
  const b = await m.comentar("/uuv/electronica/placa/", "respuesta para @ana", { padre: uuid(900) });
  const c = await m.comentar("/usv/quickstart/", "hola\n@ana");
  await m.comentar("/uuv/quickstart/", "@anabel y correo@ana.com y @ana-maria");
  await m.comentar("/uuv/quickstart/", "me cito: @ana", { autor: "ANA" });
  await m.comentar("/uuv/quickstart/", "@ana", { borrado: true });
  await m.comentar("/viejo/quickstart/", "@ana en un proyecto retirado");
  const r = await m.pedir("ana");
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.menciones.map((x) => x.id), [c, b, a]);
  assert.equal(r.json.hayMas, false);
  const lista = leerRespuesta(r.json);
  assert.deepEqual(lista.menciones.map((x) => x.href), [`/usv/quickstart/#comentario-${c}`, `/uuv/electronica/?p=placa#comentario-${b}`, `/uuv/quickstart/#comentario-${a}`]);
  assert.equal(lista.menciones[1].origen, "UUV · electronica/placa");
});

test("un proyecto restringido no se nota: ni sus menciones ni un «hay más»", async () => {
  const m = montar();
  await m.comentar("/restringido-demo/quickstart/", "@intruso secreto");
  assert.deepEqual((await m.pedir("intruso")).json, { yo: "intruso", hayMas: false, menciones: [] });
  const id = await m.comentar("/restringido-demo/quickstart/", `@${ADMIN_DEMO}`);
  assert.deepEqual((await m.pedir(ADMIN_DEMO)).json.menciones.map((x) => x.id), [id], "quien sí tiene acceso la ve");
});

test("con 3000 páginas en 60 proyectos no pasa de 50 consultas ni crece con ellas", async () => {
  const chico = montar();
  await chico.comentar("/uuv/quickstart/", "@ana");
  const base = (await chico.pedir("ana")).consultas;
  const m = montar(Array.from({ length: 60 }, (_, i) => ({ id: `p${i}` })));
  m.DB.sqlite.exec("BEGIN");
  const clave = m.DB.sqlite.prepare("INSERT OR IGNORE INTO claves(k,tipo) VALUES (?,?)");
  const hash = m.DB.sqlite.prepare("INSERT INTO hash(k,campo,v) VALUES (?,?,?)");
  const conjunto = m.DB.sqlite.prepare("INSERT INTO conjunto(k,m) VALUES (?,?)");
  for (let i = 0; i < 3000; i++) {
    const pagina = `/p${i % 60}/pagina-${i}/`;
    clave.run(`com:idx:p${i % 60}`, "set");
    conjunto.run(`com:idx:p${i % 60}`, pagina);
    clave.run(`com:${pagina}`, "hash");
    hash.run(`com:${pagina}`, uuid(i), JSON.stringify({ id: uuid(i), autor: "bea", texto: i % 5 ? "nada" : "@ana", creado: new Date(i * 1000).toISOString() }));
  }
  m.DB.sqlite.exec("COMMIT");
  const r = await m.pedir("ana");
  assert.equal(r.status, 200);
  assert.ok(r.consultas <= 50);
  assert.equal(r.consultas, base, "las mismas con una página que con 3000");
  assert.equal(r.json.menciones.length, 100);
  assert.equal(r.json.menciones[0].id, uuid(2995), "las más recientes");
  assert.equal(r.json.hayMas, true);
});

test("un registro roto no tumba la lista; sin sesión no responde; no se mezcla con otras consultas", async () => {
  const m = montar();
  const a = await m.comentar("/uuv/quickstart/", "@ana");
  m.DB.sqlite.prepare("INSERT INTO hash(k,campo,v) VALUES (?,?,?)").run("com:/uuv/quickstart/", "x", "{roto @ana");
  assert.deepEqual((await m.pedir("ana")).json.menciones.map((x) => x.id), [a]);
  assert.notEqual((await m.pedir("")).status, 200);
  assert.equal((await m.pedir("ana", "menciones=1&proyecto=uuv")).status, 400);
});

test("leerRespuesta: descarta filas mal formadas y respuestas que no sirven", () => {
  assert.equal(leerRespuesta({ error: "x" }), null);
  const r = leerRespuesta({ yo: "ana", menciones: [null, { id: uuid(1), pagina: "//fuera.com/" }, { id: "x", pagina: "/a/b/" }, { id: uuid(2), pagina: "/a/b/" }] });
  assert.deepEqual(r.menciones.map((m) => m.href), [`/a/b/#comentario-${uuid(2)}`]);
});

// ---------- menú ----------
const base = readFileSync(new URL("../src/layouts/Base.astro", import.meta.url), "utf8");
const trozo = (ini, fin) => base.slice(base.indexOf(ini), base.indexOf(fin, base.indexOf(ini)) + fin.length);
const HTML = trozo('<ul class="riel-pie">', "</ul>") + trozo('<button class="cabecera-btn" type="button" popovertarget="ajustes"', "</button>") + trozo('<nav class="topnav"', "</nav>") + trozo('<dialog class="atajos-dialog menciones"', "</dialog>");
const script = build({ entryPoints: [fileURLToPath(new URL("../src/scripts/menciones.ts", import.meta.url))], bundle: true, write: false, format: "iife", platform: "browser" }).then((r) => r.outputFiles[0].text);
const LISTA = { yo: "ana", hayMas: false, menciones: [1, 2, 3].map((n) => ({ id: uuid(n), pagina: "/uuv/quickstart/", proyecto: "UUV", autor: "bea", creado: "2026-12-01T00:00:00Z", extracto: `<b>texto ${n}</b> @ana` })) };

async function menu(t, { cuenta = "ana", respuesta = () => LISTA, local = {}, sesion = {}, bloqueado = false } = {}) {
  const w = new JSDOM(`<!doctype html><html><body>${HTML}</body></html>`, { url: `${ORIGIN}/uuv/quickstart/`, runScripts: "outside-only" }).window;
  t.after(() => w.close());
  w.HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute("open", ""); };
  w.HTMLDialogElement.prototype.close ??= function () { this.removeAttribute("open"); };
  for (const [k, v] of Object.entries(local)) w.localStorage.setItem(k, v);
  for (const [k, v] of Object.entries(sesion)) w.sessionStorage.setItem(k, v);
  if (bloqueado) for (const k of ["localStorage", "sessionStorage"]) Object.defineProperty(w, k, { get() { throw new Error("SecurityError"); } });
  const pedidos = [];
  w.fetch = async (u) => { pedidos.push(u); return { ok: true, json: async () => respuesta() }; };
  if (cuenta) w.document.documentElement.dataset.cuentaLectura = cuenta;
  w.eval(await script);
  const pausa = () => new Promise((r) => setTimeout(r, 10));
  await pausa();
  const $ = (s) => w.document.querySelector(s);
  return { w, $, pedidos, pausa, numero: () => ($("[data-menciones-num]").hidden ? 0 : Number($("[data-menciones-num]").textContent)), local: () => ({ ...w.localStorage }), sesion: () => ({ ...w.sessionStorage }) };
}

test("menú: el número cuenta las no leídas; abrir una la marca y lleva al comentario; el texto nunca entra como HTML", async (t) => {
  const m = await menu(t);
  assert.equal(m.numero(), 3);
  assert.equal(m.$(".cabecera-btn").getAttribute("aria-label"), "Ajustes. Menciones, 3 sin leer");
  m.$("[data-menciones-abrir]").click();
  await m.pausa();
  assert.equal(m.pedidos.length, 1, "abrir usa lo ya cargado");
  assert.equal(m.$("[data-menciones-lista] b"), null);
  const a = m.$("[data-menciones-lista] a");
  assert.equal(a.getAttribute("href"), `/uuv/quickstart/#comentario-${uuid(1)}`);
  a.click();
  assert.equal(m.numero(), 2);
  assert.equal(m.$("#menciones").open, false);
  m.$("[data-menciones-abrir]").click();
  m.$("[data-menciones-todas]").click();
  assert.equal(m.numero(), 0);
  assert.equal(m.$("[data-menciones-todas]").hidden, true);
});

test("menú: lo leído es de cada cuenta, y otra página de la misma pestaña no vuelve a pedir", async (t) => {
  const ana = await menu(t);
  ana.$("[data-menciones-abrir]").click();
  ana.$("[data-menciones-todas]").click();
  const otraPagina = await menu(t, { local: ana.local(), sesion: ana.sesion() });
  assert.deepEqual([otraPagina.pedidos.length, otraPagina.numero()], [0, 0]);
  const bea = await menu(t, { cuenta: "bea", local: ana.local(), sesion: ana.sesion(), respuesta: () => ({ ...LISTA, yo: "bea" }) });
  assert.deepEqual([bea.pedidos.length, bea.numero()], [1, 3]);
  otraPagina.$("[data-salir]").addEventListener("click", (e) => e.preventDefault());
  otraPagina.$("[data-salir]").click();
  assert.deepEqual(otraPagina.sesion(), {}, "al cerrar sesión no quedan textos en la pestaña");
});

test("menú: sin sesión, sin red, con otra cuenta o con el almacenamiento bloqueado la página sigue y no se enseña nada ajeno", async (t) => {
  const nadie = await menu(t, { cuenta: "" });
  assert.deepEqual([nadie.pedidos.length, nadie.numero()], [0, 0]);
  nadie.$("[data-menciones-abrir]").click();
  assert.match(nadie.$("[data-menciones-estado]").textContent, /No se pudieron cargar/);
  const sinRed = await menu(t, { respuesta: () => { throw new TypeError("red"); } });
  assert.equal(sinRed.numero(), 0);
  const ajena = await menu(t, { respuesta: () => ({ ...LISTA, yo: "bea" }) });
  assert.equal(ajena.numero(), 0);
  const bloqueado = await menu(t, { bloqueado: true });
  assert.equal(bloqueado.numero(), 3);
  bloqueado.$("[data-menciones-abrir]").click();
  bloqueado.$("[data-menciones-lista] a").click();
  assert.equal(bloqueado.numero(), 2, "lo marcado vale mientras dure la página");
});

test("menú: al cerrar el diálogo (botón o Esc) el foco vuelve a quien lo abrió; al ir a un comentario no", async (t) => {
  const m = await menu(t);
  const dlg = m.$("#menciones");
  // El evento «close» llega en otra tarea, como en el navegador.
  m.w.HTMLDialogElement.prototype.close = function () {
    if (!this.open) return;
    this.removeAttribute("open");
    setTimeout(() => this.dispatchEvent(new m.w.Event("close")), 0);
  };
  const riel = m.$(".riel-pie [data-menciones-abrir]");
  const movil = m.$("#ajustes [data-menciones-abrir]");
  const cerrarBtn = m.$("[data-menciones-cerrar]");
  const abrirY = async (boton, cerrar) => {
    boton.click();
    cerrarBtn.focus();
    cerrar();
    await m.pausa();
    return m.w.document.activeElement;
  };
  assert.equal(await abrirY(riel, () => cerrarBtn.click()), riel);
  assert.equal(await abrirY(riel, () => dlg.close()), riel, "Esc cierra sin pasar por el botón");
  assert.equal(await abrirY(movil, () => cerrarBtn.click()), m.$(".cabecera-btn"), "la entrada del celular queda oculta con Ajustes");
  assert.notEqual(await abrirY(riel, () => m.$("[data-menciones-lista] a").click()), riel, "no se quita el foco al comentario");
  assert.equal(await abrirY(riel, () => { dlg.close(); movil.click(); cerrarBtn.focus(); }), cerrarBtn, "si ya se reabrió, el cierre anterior no mueve el foco");
});

test("muchas menciones de un nombre parecido no tapan una anterior", async () => {
  const m = montar();
  const mia = await m.comentar("/uuv/quickstart/", "mira @ana");
  for (let i = 0; i < 520; i++) await m.comentar("/uuv/quickstart/", "@anabel");
  const r = await m.pedir("ana");
  assert.deepEqual([r.json.menciones.map((x) => x.id), r.json.hayMas], [[mia], false]);
});

test("si entre dos tandas un comentario deja de mencionar, no se salta ninguna mención", async () => {
  const m = montar();
  const mias = [await m.comentar("/uuv/quickstart/", "@ana uno"), await m.comentar("/uuv/quickstart/", "@ana dos")];
  let ultimo;
  for (let i = 0; i < 499; i++) ultimo = await m.comentar("/uuv/quickstart/", "@anabel");
  const batch = m.DB.batch.bind(m.DB);
  let editado = false;
  m.DB.batch = async (sentencias) => {
    const r = await batch(sentencias);
    if (!editado && m.DB.stats.sql.some((x) => x.includes("instr(lower"))) {
      editado = true;
      await m.comentar("/uuv/quickstart/", "sin mención", { id: ultimo });
    }
    return r;
  };
  const r = await m.pedir("ana");
  assert.equal(editado, true);
  assert.deepEqual(r.json.menciones.map((x) => x.id).sort(), mias.sort());
});

test("una mención que aparece entre dos tandas sale en su sitio por fecha", async () => {
  const m = montar();
  await m.comentar("/uuv/quickstart/", "@anabel");
  const vieja = await m.comentar("/uuv/quickstart/", "@ana");
  const creado = new Date(Date.UTC(2026, 0, 1, 0, 1)).toISOString();
  const editada = await m.comentar("/uuv/quickstart/", "@anabel", { creado });
  for (let i = 0; i < 498; i++) await m.comentar("/uuv/quickstart/", "@anabel", { creado: new Date(Date.UTC(2026, 0, 2) + i * 1000).toISOString() });
  const batch = m.DB.batch.bind(m.DB);
  let cambiada = false;
  m.DB.batch = async (sentencias) => {
    const r = await batch(sentencias);
    if (!cambiada && m.DB.stats.sql.some((x) => x.includes("instr(lower"))) {
      cambiada = true;
      await m.comentar("/uuv/quickstart/", "ahora sí: @ana", { id: editada, creado });
    }
    return r;
  };
  assert.deepEqual((await m.pedir("ana")).json.menciones.map((x) => x.id), [editada, vieja]);
});

test("menú: el clic central también la marca y, al repintar, el foco sigue en la misma mención", async (t) => {
  const m = await menu(t);
  m.$("[data-menciones-abrir]").click();
  await m.pausa();
  const segunda = () => m.w.document.querySelectorAll("[data-menciones-lista] a")[1];
  const antes = segunda();
  antes.focus();
  antes.dispatchEvent(new m.w.MouseEvent("auxclick", { button: 2, bubbles: true }));
  assert.equal(m.numero(), 3, "el botón derecho no abre nada");
  antes.dispatchEvent(new m.w.MouseEvent("auxclick", { button: 1, bubbles: true }));
  assert.equal(m.numero(), 2);
  assert.notEqual(segunda(), antes, "la lista se volvió a pintar");
  assert.equal(m.w.document.activeElement, segunda());
});

test("un comentario anterior al índice de páginas también sale, sin abrir antes su página", async () => {
  const m = montar();
  const vieja = await m.comentar("/uuv/quickstart/", "mira @ana");
  const ajena = await m.comentar("/restringido-demo/quickstart/", "mira @ana");
  await m.DB.prepare("DELETE FROM conjunto").run();
  const r = await m.pedir("ana");
  assert.deepEqual(r.json.menciones.map((x) => x.id), [vieja]);
  assert.ok(!JSON.stringify(r.json).includes(ajena));
});
