// Lote O4b, revisión 1 · «Salir» siempre lo borra todo o no sale:
// 1. Con modificador o clic medio también se toma el clic y sigue el mismo flujo (antes se conservaban los cambios sin enviar).
// 2. Si IndexedDB existe pero falla o tarda, el conteo es null y se pregunta con un texto genérico (antes se borraba sin preguntar).
// 3. Si el diálogo no se puede abrir, se avisa en [data-salir-aviso] y no se sale.
// 4. «Cerrando sesión…» mientras se cuenta. 5. Pista en el texto del aviso. 6. data-pagefind-ignore. 7. CSS del diálogo.
// Comportamiento con jsdom y dobles (tests/fixtures/o4b-dobles.mjs); solo el CSS y el marcado se leen del fuente.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BD, TODAS, AJENAS, MIXTOS, borrador, idbFalsa, escenario, clic, esperar, pausa } from "./fixtures/o4b-dobles.mjs";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const cargar = () => import("../src/lib/pwa.ts");

const HREF = "https://docs.ejemplo.dev/auth/logout";
const TODOS_IDS = ["c1", "l1", "n1", "p1", "p2", "s1"];
const palabras = (t) => t.trim().split(/\s+/).length;
const lanzaAlPedir = () => {
  throw new DOMException("aislado", "SecurityError");
};

// ---------- 1. Modificador o clic medio: mismo flujo ----------

const MODIFICADORES = [
  ["click", { ctrlKey: true }],
  ["click", { metaKey: true }],
  ["click", { shiftKey: true }],
  ["click", { altKey: true }],
  ["click", { button: 1 }],
  ["auxclick", { button: 1 }],
];
const evento = (d, tipo, mods) => {
  const e = new d.w.MouseEvent(tipo, { bubbles: true, cancelable: true, button: 0, ...mods });
  d.enlace.dispatchEvent(e);
  return e;
};

test("o4b r1-1 · con modificador o clic medio y cambios sin enviar: toma el clic, pregunta y, al confirmar, borra todo y navega aquí", async () => {
  const { conectarSalir } = await cargar();
  for (const [tipo, mods] of MODIFICADORES) {
    const clave = `${tipo} ${JSON.stringify(mods)}`;
    const s = escenario({ registros: MIXTOS });
    conectarSalir(s.d.doc, s.deps);
    const e = evento(s.d, tipo, mods);
    assert.equal(e.defaultPrevented, true, `${clave}: no abre otra pestaña`);
    await esperar(() => s.d.dlg.open);
    assert.deepEqual(s.idb.ids(), TODOS_IDS, `${clave}: nada se borra antes de confirmar`);
    s.d.ok.click();
    await esperar(() => s.destinos.length === 1);
    assert.deepEqual(s.destinos, [HREF], clave);
    assert.equal(s.idb.bases.has(BD), false, `${clave}: no se conserva ningún borrador`);
    assert.deepEqual([...s.caches.vivas].sort(), AJENAS, clave);
  }
});

test("o4b r1-1 · con modificador o clic medio sin cambios sin enviar: sale directo en esta pestaña y borra la base", async () => {
  const { conectarSalir } = await cargar();
  for (const [tipo, mods] of MODIFICADORES) {
    const clave = `${tipo} ${JSON.stringify(mods)}`;
    const s = escenario({ registros: [borrador("s1", "subido")] });
    conectarSalir(s.d.doc, s.deps);
    const e = evento(s.d, tipo, mods);
    assert.equal(e.defaultPrevented, true, clave);
    await esperar(() => s.destinos.length === 1);
    assert.equal(s.d.aperturas(), 0, clave);
    assert.equal(s.idb.bases.has(BD), false, clave);
  }
});

test("o4b r1-1 · «Cancelar» tras un clic con modificador tampoco borra nada ni sale", async () => {
  const { conectarSalir } = await cargar();
  const s = escenario({ registros: MIXTOS });
  conectarSalir(s.d.doc, s.deps);
  evento(s.d, "click", { ctrlKey: true });
  await esperar(() => s.d.dlg.open);
  s.d.no.click();
  await esperar(() => s.d.enlace.getAttribute("aria-disabled") !== "true");
  await pausa();
  assert.deepEqual(s.destinos, []);
  assert.deepEqual(s.idb.ids(), TODOS_IDS);
  assert.deepEqual([...s.caches.vivas].sort(), [...TODAS].sort());
});

test("o4b r1-1 · el clic derecho (auxclick con botón 2) sigue sin hacer nada", async () => {
  const { conectarSalir } = await cargar();
  const s = escenario({ registros: MIXTOS });
  conectarSalir(s.d.doc, s.deps);
  const e = evento(s.d, "auxclick", { button: 2 });
  assert.equal(e.defaultPrevented, false);
  await pausa();
  assert.equal(s.d.aperturas(), 0);
  assert.deepEqual(s.idb.ids(), TODOS_IDS);
  assert.deepEqual(s.destinos, []);
});

// ---------- 2. Conteo que falla: se pregunta con un texto genérico ----------

test("o4b r1-2 · contarBorradoresAConservar: null si IndexedDB existe pero falla, lanza o tarda; 0 sin IndexedDB", async () => {
  const { contarBorradoresAConservar } = await cargar();
  for (const idb of [undefined, null, {}, lanzaAlPedir]) assert.equal(await contarBorradoresAConservar(idb), 0);
  assert.equal(await contarBorradoresAConservar(idbFalsa({ abrir: "lanza" })), null);
  assert.equal(await contarBorradoresAConservar(idbFalsa({ abrir: "error" })), null);
  assert.equal(await contarBorradoresAConservar(idbFalsa({ abrir: "cuelga" }), { maxMs: 30 }), null);
});

test("o4b r1-2 · textoAvisoSalir(null): texto genérico, llano y corto, que dice que se borra", async () => {
  const { textoAvisoSalir } = await cargar();
  const t = textoAvisoSalir(null);
  assert.match(t, /No se pudo comprobar/);
  assert.match(t, /cambios sin enviar/);
  assert.match(t, /se borra/);
  assert.ok(palabras(t) <= 30, t);
  assert.doesNotMatch(t, /[<>—–!]/);
});

test("o4b r1-2 · si IndexedDB falla o tarda, «Salir» pregunta con el texto genérico; confirmar borra y sale, cancelar no", async () => {
  const { conectarSalir, textoAvisoSalir } = await cargar();
  for (const idbOpts of [{ abrir: "error" }, { abrir: "lanza" }, { abrir: "cuelga" }]) {
    const clave = JSON.stringify(idbOpts);
    const s = escenario({ idbOpts });
    conectarSalir(s.d.doc, { ...s.deps, maxMs: 60 });
    clic(s.d);
    await esperar(() => s.d.dlg.open);
    assert.equal(s.d.texto.textContent, textoAvisoSalir(null), clave);
    assert.equal(s.d.doc.activeElement, s.d.no, `${clave}: foco en «Cancelar»`);
    assert.deepEqual([...s.caches.vivas].sort(), [...TODAS].sort(), `${clave}: nada borrado antes de confirmar`);
    s.d.ok.click();
    await esperar(() => s.destinos.length === 1);
    assert.deepEqual([...s.caches.vivas].sort(), AJENAS, clave);
  }
  const s = escenario({ idbOpts: { abrir: "error" } });
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.dlg.open);
  s.d.no.click();
  await esperar(() => s.d.enlace.getAttribute("aria-disabled") !== "true");
  await pausa();
  assert.deepEqual(s.destinos, []);
  assert.deepEqual([...s.caches.vivas].sort(), [...TODAS].sort());
});

test("o4b r1-2 · sin IndexedDB (no está o lanza al leerla) sigue saliendo directo, sin diálogo", async () => {
  const { conectarSalir } = await cargar();
  for (const idb of [undefined, lanzaAlPedir]) {
    const s = escenario();
    conectarSalir(s.d.doc, { ...s.deps, idb });
    clic(s.d);
    await esperar(() => s.destinos.length === 1);
    assert.equal(s.d.aperturas(), 0);
  }
});

// ---------- 3. El diálogo no se puede abrir: aviso visible ----------

test("o4b r1-3 · si el diálogo falta o showModal lanza (con cambios o sin poder contarlos), avisa en [data-salir-aviso] y no sale", async () => {
  const { conectarSalir } = await cargar();
  for (const doc of [{ sinDialogo: true }, { showModalLanza: true }]) {
    for (const caso of [{ registros: MIXTOS }, { idbOpts: { abrir: "error" } }]) {
      const clave = JSON.stringify({ doc, caso: caso.registros ? "con cambios" : "sin poder contar" });
      const s = escenario({ ...caso, doc });
      conectarSalir(s.d.doc, s.deps);
      clic(s.d);
      await esperar(() => s.d.enlace.getAttribute("aria-disabled") !== "true");
      await pausa();
      assert.match(s.d.aviso.textContent, /No se pudo abrir la confirmación/, clave);
      assert.match(s.d.aviso.textContent, /Recarga la página/, clave);
      assert.deepEqual(s.destinos, [], clave);
      assert.deepEqual([...s.caches.vivas].sort(), [...TODAS].sort(), `${clave}: no borra`);
      if (caso.registros) assert.deepEqual(s.idb.ids(), TODOS_IDS, clave);
    }
  }
});

// ---------- 4. «Cerrando sesión…» mientras se cuenta ----------

test("o4b r1-4 · mientras se cuenta, [data-salir-aviso] dice «Cerrando sesión…»; al abrir el diálogo y al cancelar se limpia", async () => {
  const { conectarSalir } = await cargar();
  const s = escenario({ idbOpts: { abrir: "cuelga" } });
  conectarSalir(s.d.doc, { ...s.deps, maxMs: 150 });
  clic(s.d);
  await pausa(20);
  assert.equal(s.d.aviso.textContent, "Cerrando sesión…");
  assert.equal(s.d.aperturas(), 0, "todavía contando");
  await esperar(() => s.d.dlg.open);
  assert.equal(s.d.aviso.textContent, "", "con el diálogo abierto no dice que está cerrando");
  s.d.no.click();
  await esperar(() => s.d.enlace.getAttribute("aria-disabled") !== "true");
  assert.equal(s.d.aviso.textContent, "");
});

test("o4b r1-4 · sin diálogo, «Cerrando sesión…» se ve hasta navegar", async () => {
  const { conectarSalir } = await cargar();
  const s = escenario({ registros: [borrador("s1", "subido")] });
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.destinos.length === 1);
  assert.equal(s.d.aviso.textContent, "Cerrando sesión…");
});

// ---------- 5. Pista en el texto del aviso ----------

test("o4b r1-5 · textoAvisoSalir(n) dice cómo no perderlos (cancelar y enviarlos desde el editor con conexión), en ≤30 palabras", async () => {
  const { textoAvisoSalir } = await cargar();
  const uno = textoAvisoSalir(1);
  const tres = textoAvisoSalir(3);
  for (const t of [uno, tres]) {
    assert.match(t, /cancela/i, t);
    assert.match(t, /editor/, t);
    assert.match(t, /con conexión/, t);
    assert.ok(palabras(t) <= 30, `≤30 palabras (${palabras(t)}): ${t}`);
  }
  assert.match(uno, /\b1 cambio\b/);
  assert.match(uno, /\bperderlo\b/);
  assert.match(uno, /\benvíalo\b/);
  assert.doesNotMatch(uno, /cambios|perderlos|envíalos/);
  assert.match(tres, /\b3 cambios\b/);
  assert.match(tres, /\bperderlos\b/);
  assert.match(tres, /\benvíalos\b/);
});

// ---------- 6 y 7. Marcado y CSS del diálogo ----------

test('o4b r1-6 · #salir-borradores lleva data-pagefind-ignore="all", como el otro diálogo del layout', () => {
  const base = leer("src/layouts/Base.astro");
  const apertura = base.match(/<dialog\b[^>]*id="salir-borradores"[^>]*>/)?.[0] ?? "";
  assert.ok(apertura, "falta el diálogo");
  assert.match(apertura, /\sdata-pagefind-ignore="all"/);
});

// Reglas cuyo selector es exactamente `sel` (puede ir en una lista separada por comas).
function declaraciones(css, sel) {
  const out = [];
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const sels = m[1].split(",").map((x) => x.trim().replace(/\s+/g, " "));
    if (sels.includes(sel)) out.push(m[2]);
  }
  return out.join(";");
}

test("o4b r1-7 · CSS acotado a #salir-borradores: nota separada del título y botones que bajan de línea a 320 px", () => {
  const css = leer("src/styles/global.css");
  assert.match(declaraciones(css, "#salir-borradores .atajos-nota"), /padding-top:\s*10px/);
  assert.match(declaraciones(css, "#salir-borradores .atajos-bar"), /flex-wrap:\s*wrap/);
  // Las reglas compartidas no cambian (Comentarios, atajos y el conflicto del editor siguen igual).
  assert.match(css, /\.atajos-dialog \.atajos-nota \{ margin: 0; padding: 0 14px 14px; font-size: 13px; color: var\(--muted\); \}/);
  assert.match(css, /\.atajos-dialog \.atajos-bar \{ display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 10px 14px; border-bottom: 1px solid var\(--line\); \}/);
  assert.match(css, /\.hw-conflicto \.atajos-nota \{ padding-top: 10px; \}/);
  assert.doesNotMatch(css, /\.atajos-dialog \.atajos-bar \+ \.atajos-nota/, "acotado al diálogo de Salir, no genérico");
});
