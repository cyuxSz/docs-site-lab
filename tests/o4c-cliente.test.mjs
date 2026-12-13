// Lote O4c · lado del cliente (src/lib/pwa.ts y el layout):
// - comprobarUsuario borra la base vtdocs-borradores cuando entra otro usuario o no había ninguno guardado (respaldo si
//   la limpieza al salir no llegó a correr); con el mismo usuario o sin saber quién es (sin red) no la toca.
// - limpiarAlSalir informa si la base no se pudo borrar; esa base queda cubierta en la próxima carga.
// - conectarSalir sin red y con la base sin borrar no dice que ya se borró todo.
// - el comentario de conectarSalir ya no promete «todo clic»; «Salir y borrarlos» con acento --danger.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BD, TODAS, AJENAS, borrador, cachesFalsas, almacenFalso, idbFalsa, escenario, clic, esperar } from "./fixtures/o4b-dobles.mjs";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const cargar = () => import("../src/lib/pwa.ts");

function idbCon(registros = [borrador("p1", "pendiente"), borrador("l1", "local")], opts = {}) {
  const idb = idbFalsa(opts);
  idb.sembrar(BD, registros);
  idb.sembrar("otra-bd", [borrador("x1", "pendiente")]);
  return idb;
}

// ---------- comprobarUsuario ----------

test("o4c c6 · comprobarUsuario con otro usuario borra la base de borradores (solo esa) junto con las cachés y guarda el nuevo", async () => {
  const { comprobarUsuario, CLAVE_USUARIO } = await cargar();
  const caches = cachesFalsas(TODAS);
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana", tema: "light" });
  const idb = idbCon();
  assert.equal(await comprobarUsuario("beto", { caches, almacen, idb }), true);
  assert.deepEqual(idb.borradas, [BD]);
  assert.equal(idb.bases.has(BD), false);
  assert.deepEqual(idb.ids("otra-bd"), ["x1"], "otra base no se toca");
  assert.equal(almacen.getItem(CLAVE_USUARIO), "beto");
  assert.equal(almacen.getItem("tema"), "light");
});

test("o4c c6 · comprobarUsuario sin usuario guardado (p. ej. tras salir) también borra la base; acepta idb como función", async () => {
  const { comprobarUsuario, CLAVE_USUARIO } = await cargar();
  const almacen = almacenFalso({});
  const idb = idbCon();
  assert.equal(await comprobarUsuario("edi", { caches: cachesFalsas(TODAS), almacen, idb: () => idb }), true);
  assert.deepEqual(idb.borradas, [BD]);
  assert.equal(almacen.getItem(CLAVE_USUARIO), "edi");
});

test("o4c c6 · con el mismo usuario (sin distinguir mayúsculas) o sin saber quién es (sin red, sin sesión) no toca la base", async () => {
  const { comprobarUsuario, CLAVE_USUARIO } = await cargar();
  for (const [anterior, actual] of [["edi", "edi"], ["Edi", "edi"], ["edi", null], ["edi", ""], [null, null]]) {
    const almacen = almacenFalso(anterior === null ? {} : { [CLAVE_USUARIO]: anterior });
    const idb = idbCon();
    await comprobarUsuario(actual, { caches: cachesFalsas(TODAS), almacen, idb });
    assert.deepEqual(idb.borradas, [], `${anterior} → ${actual}`);
    assert.deepEqual(idb.ids(BD), ["l1", "p1"], `${anterior} → ${actual}: los cambios sin enviar siguen`);
  }
});

test("o4c c6 · si la base no se puede borrar, no guarda el login nuevo (se reintenta en la siguiente página) y no lanza", async () => {
  const { comprobarUsuario, CLAVE_USUARIO } = await cargar();
  for (const modo of ["error", "lanza", "bloquea", "cuelga"]) {
    const caches = cachesFalsas(TODAS);
    const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana" });
    const idb = idbCon(undefined, { borrarBd: modo });
    const t0 = Date.now();
    const r = await comprobarUsuario("beto", { caches, almacen, idb, maxMs: 60 });
    assert.equal(r, false, modo);
    assert.ok(Date.now() - t0 < 1000, `${modo}: respeta el tope`);
    assert.equal(almacen.getItem(CLAVE_USUARIO), "ana", `${modo}: no guarda el login nuevo`);
    assert.ok(!caches.vivas.has("vtdocs-paginas-4"), `${modo}: las cachés de páginas se borran igual`);
  }
});

test("o4c c6 · sin IndexedDB (ausente o que lanza al pedirla) se comporta como antes: purga cachés y guarda el login", async () => {
  const { comprobarUsuario, CLAVE_USUARIO } = await cargar();
  for (const idb of [undefined, null, () => { throw new DOMException("aislado", "SecurityError"); }]) {
    const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana" });
    assert.equal(await comprobarUsuario("beto", { caches: cachesFalsas(TODAS), almacen, idb }), true);
    assert.equal(almacen.getItem(CLAVE_USUARIO), "beto");
  }
});

test("o4c c6 · alCargarUsuario pasa idb a comprobarUsuario: otro usuario borra la base", async () => {
  const { alCargarUsuario, CLAVE_USUARIO } = await cargar();
  const almacen = almacenFalso({ [CLAVE_USUARIO]: "ana" });
  const idb = idbCon();
  const doc = { getElementById: () => ({ textContent: "" }) };
  assert.equal(await alCargarUsuario({ login: "beto" }, { doc, caches: cachesFalsas(TODAS), almacen, idb: () => idb }), true);
  assert.deepEqual(idb.borradas, [BD]);
});

test("o4c c6 · Base.astro pasa idb: () => indexedDB también a alCargarUsuario", () => {
  const base = leer("src/layouts/Base.astro");
  const llamada = base.match(/alCargarUsuario\(me,\s*\{[^}]*\}\)/)?.[0] ?? "";
  assert.ok(llamada, "falta la llamada a alCargarUsuario");
  assert.match(llamada, /idb:\s*\(\)\s*=>\s*indexedDB\b/);
});

// ---------- limpiarAlSalir informa ----------

test("o4c c7 · limpiarAlSalir resuelve { borradores: true } si la base se borró o no hay IndexedDB", async () => {
  const { limpiarAlSalir } = await cargar();
  const idb = idbCon();
  assert.deepEqual(await limpiarAlSalir({ caches: cachesFalsas(TODAS), almacen: almacenFalso(), idb, maxMs: 500 }), { borradores: true });
  assert.equal(idb.bases.has(BD), false);
  assert.deepEqual(await limpiarAlSalir({ caches: cachesFalsas(TODAS), almacen: almacenFalso() }), { borradores: true }, "sin idb");
  assert.deepEqual(await limpiarAlSalir({ caches: cachesFalsas(TODAS), almacen: almacenFalso(), idb: () => { throw new Error("x"); } }), { borradores: true });
});

test("o4c c7 · limpiarAlSalir resuelve { borradores: false } si la base falla, lanza, queda bloqueada o pasa el tope; lo demás se borra igual", async () => {
  const { limpiarAlSalir, CLAVE_USUARIO } = await cargar();
  for (const modo of ["error", "lanza", "bloquea", "cuelga"]) {
    const caches = cachesFalsas(TODAS);
    const almacen = almacenFalso({ [CLAVE_USUARIO]: "edi", tema: "light" });
    const r = await limpiarAlSalir({ caches, almacen, idb: idbCon(undefined, { borrarBd: modo }), maxMs: 60 });
    assert.deepEqual(r, { borradores: false }, modo);
    assert.deepEqual([...caches.vivas].sort(), [...AJENAS].sort(), modo);
    assert.equal(almacen.getItem(CLAVE_USUARIO), null, modo);
    assert.equal(almacen.getItem("tema"), "light", modo);
  }
});

test("o4c c7 · si la base no se borró al salir, la próxima carga con sesión la borra (no queda usuario guardado)", async () => {
  const { limpiarAlSalir, comprobarUsuario } = await cargar();
  const almacen = almacenFalso({ "vtdocs-usuario": "edi" });
  const rota = idbCon(undefined, { borrarBd: "error" });
  assert.deepEqual(await limpiarAlSalir({ caches: cachesFalsas(TODAS), almacen, idb: rota, maxMs: 60 }), { borradores: false });
  // Misma base, ahora sana (la pestaña que la bloqueaba se cerró): entra el mismo usuario.
  const sana = idbFalsa();
  sana.sembrar(BD, [borrador("p1", "pendiente")]);
  assert.equal(await comprobarUsuario("edi", { caches: cachesFalsas(TODAS), almacen, idb: sana }), true);
  assert.deepEqual(sana.borradas, [BD]);
  assert.equal(sana.bases.has(BD), false);
});

// ---------- conectarSalir ----------

test("o4c c8 · sin red y con la base sin borrar: no navega y el aviso no dice que ya se borró todo", async () => {
  const { conectarSalir, AVISO_SIN_RED_INCOMPLETO, AVISO_SIN_RED } = await cargar();
  assert.equal(AVISO_SIN_RED_INCOMPLETO, "Necesitas conexión para cerrar la sesión. No se pudo borrar todo lo guardado en este dispositivo; se volverá a intentar al entrar.");
  assert.ok(AVISO_SIN_RED_INCOMPLETO.split(/\s+/).length <= 30);
  const s = escenario({ onLine: false, idbOpts: { borrarBd: "error" } });
  s.deps.maxMs = 100;
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.aviso.textContent === AVISO_SIN_RED_INCOMPLETO || s.d.aviso.textContent === AVISO_SIN_RED);
  assert.equal(s.d.aviso.textContent, AVISO_SIN_RED_INCOMPLETO);
  assert.deepEqual(s.destinos, []);
});

// Ajuste (lote bajas-pwa): ya no navega a la primera; avisa (AVISO_SALIR_INCOMPLETO) y sale si se pulsa Salir otra vez.
test("o4c c8 · con red y la base sin borrar: avisa y, al pulsar Salir otra vez, navega a /auth/logout (la página de salida lo reintenta)", async () => {
  const { conectarSalir, AVISO_SALIR_INCOMPLETO } = await cargar();
  const s = escenario({ idbOpts: { borrarBd: "error" } });
  s.deps.maxMs = 100;
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.aviso.textContent === AVISO_SALIR_INCOMPLETO || s.destinos.length > 0);
  assert.deepEqual(s.destinos, [], "a la primera no navega");
  clic(s.d);
  await esperar(() => s.destinos.length === 1);
  assert.deepEqual(s.destinos, ["https://docs.ejemplo.dev/auth/logout"]);
});

test("o4c c8 · sin red y todo borrado: el aviso de siempre", async () => {
  const { conectarSalir, AVISO_SIN_RED } = await cargar();
  const s = escenario({ onLine: false });
  conectarSalir(s.d.doc, s.deps);
  clic(s.d);
  await esperar(() => s.d.aviso.textContent === AVISO_SIN_RED);
  assert.deepEqual(s.destinos, []);
});

// ---------- comentario y CSS ----------

test("o4c c9 · el comentario de conectarSalir no promete «todo clic» y remite a /auth/signed-out para las otras vías", () => {
  const src = leer("src/lib/pwa.ts");
  const i = src.indexOf("export function conectarSalir");
  assert.ok(i > 0);
  const antes = src.slice(0, i).split("\n");
  const comentario = [];
  for (let k = antes.length - 2; k >= 0 && /^\s*\/\//.test(antes[k]); k--) comentario.unshift(antes[k]);
  const texto = comentario.join(" ");
  assert.ok(texto.length > 0, "conectarSalir conserva su comentario");
  assert.doesNotMatch(texto, /\btodo clic\b/i);
  assert.match(texto, /\/auth\/signed-out/);
  assert.match(texto, /men[uú] contextual|pestaña nueva|arrastr/i, "nombra las vías que no pasan por la página");
});

function declaraciones(css, sel) {
  const out = [];
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const sels = m[1].split(",").map((x) => x.trim().replace(/\s+/g, " "));
    if (sels.includes(sel)) out.push(m[2]);
  }
  return out.join(";");
}

test("o4c c10 · «Salir y borrarlos» lleva el acento var(--danger) en texto y borde, acotado a #salir-borradores", () => {
  const css = leer("src/styles/global.css");
  const d = declaraciones(css, "#salir-borradores [data-salir-ok]");
  assert.match(d, /(^|;)\s*color:\s*var\(--danger\)/);
  assert.match(d, /border-color:\s*var\(--danger\)/);
  // La regla compartida de los botones de .atajos-dialog no cambia.
  assert.match(css, /\.atajos-dialog \.atajos-bar button \{ min-height: 44px; min-width: 44px; padding: 0 14px; border: 1px solid var\(--line\); border-radius: 999px; background: var\(--glass\); color: var\(--text\); font: inherit; cursor: pointer; \}/);
  assert.doesNotMatch(css, /\.atajos-dialog [^{]*\[data-salir-ok\]/, "acotado al diálogo de Salir");
});
