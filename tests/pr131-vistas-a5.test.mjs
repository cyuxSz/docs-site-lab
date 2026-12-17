import test from "node:test";
import assert from "node:assert/strict";
import {
  agregarVista, renombrarVista, claveVistas, claveVistasAlternativas, guardarVistasProyecto,
  leerVistas, leerVistasProyecto, MAX_VISTAS,
} from "../src/lib/vistas.ts";

const canon = claveVistas("p"), alt = claveVistasAlternativas("p");
const vista = (id, rama, nombre = id, creada = 1) => ({
  id, nombre, creada,
  estado: { vista: "ros", config: "all", seccion: null, legado: false, sinUso: false, plan: false, ocultos: [], nodo: null, rama },
});
const guardar = (alm, lista, principal = "principal") => guardarVistasProyecto(alm, "p", principal, lista);
const leer = (alm, principal = "principal") => leerVistasProyecto(alm, "p", principal);
const memoria = (semilla = []) => {
  const datos = new Map(semilla);
  const escrituras = [];
  let bloqueada;
  return { datos, escrituras, bloquear: (k) => { bloqueada = k; }, get: (k) => datos.get(k) ?? null, set(k, v) {
    if (k === bloqueada) return;
    datos.set(k, v);
    escrituras.push(k);
  }, remove: (k) => datos.delete(k) };
};
const idsEn = (alm, k) => leerVistas(alm.get(k)).map((v) => v.id);
const lote = (cantidad, rama, prefijo) => Array.from({ length: cantidad }, (_, i) => vista(prefijo + i, rama));

test("el guardado por nombre rechaza otra rama, incluidos dos alternativos, antes de persistir", () => {
  for (const [origen, destino] of [["otra", "principal"], ["principal", "otra"], ["otra", "tercera"]]) {
    const alm = memoria();
    const original = vista("a", origen, "Guardada");
    assert.equal(guardar(alm, [original]), true);
    alm.escrituras.length = 0;
    const nueva = vista("id-nuevo", destino);
    assert.deepEqual(agregarVista(leer(alm), "  GUARDADA ", nueva.estado, nueva.id, 2, "principal"),
      { ok: false, motivo: "otra-rama" });
    assert.equal(guardar(alm, [vista("a", destino, "Guardada", 2)]), false, "la persistencia también veta el cambio de rama");
    assert.deepEqual(alm.escrituras, []);
    assert.deepEqual(leer(alm), [original]);
  }
});

test("20 canónicas más una alternativa sobreviven a rechazar 21 en cualquiera de las particiones", () => {
  for (const [llena, otra] of [["principal", "otra"], ["otra", "principal"]]) {
    const otras = [vista("extra", otra)];
    const llenas = lote(MAX_VISTAS, llena, "n");
    const alm = memoria([[canon, JSON.stringify(llena === "principal" ? llenas : otras)],
      [alt, JSON.stringify(llena === "otra" ? llenas : otras)]]);
    const original = leer(alm);
    assert.equal(original.length, 21);
    assert.equal(guardar(alm, [...llenas, vista("extra", llena)]), false, "protege el origen");
    assert.equal(guardar(alm, [...original, vista("21", llena)]), false, "valida el tope independientemente del traslado");
    assert.deepEqual(alm.escrituras, []);
    assert.deepEqual(leer(alm), original);
  }
});

test("guardar con otro nombre conserva las dos vistas y borrar una en v1 no resucita ningún duplicado", () => {
  const original = vista("a", "otra", "Guardada");
  const alm = memoria();
  assert.equal(guardar(alm, [original]), true);
  assert.deepEqual(agregarVista(leer(alm), "Guardada", vista("b", "principal").estado, "b", 2, "principal"),
    { ok: false, motivo: "otra-rama" });
  const nuevoNombre = agregarVista(leer(alm), "Guardada principal", vista("b", "principal").estado, "b", 2, "principal");
  assert.equal(nuevoNombre.ok, true);
  assert.equal(guardar(alm, nuevoNombre.lista), true);
  assert.deepEqual(idsEn(alm, canon), ["b"]);
  assert.deepEqual(idsEn(alm, alt), ["a"]);
  alm.set(canon, "[]"); // v1 solo puede ver y borrar el ID canónico.
  assert.deepEqual(leer(alm), [original]);
});

test("renombrar y reemplazar dentro de la misma rama funciona al límite en ambas claves", () => {
  const inicial = [...lote(MAX_VISTAS, "principal", "c"), ...lote(MAX_VISTAS, "otra", "a")];
  const alm = memoria();
  assert.equal(guardar(alm, inicial), true);
  const renombradas = renombrarVista(leer(alm), "a0", "Nombre nuevo");
  assert.equal(guardar(alm, renombradas), true);
  const recarga = leer(alm);
  const actualizar = agregarVista(recarga, "NOMBRE NUEVO", vista("ignorado", "otra").estado, "ignorado", 2, "principal");
  assert.equal(actualizar.ok, true);
  assert.equal(guardar(alm, actualizar.lista), true);
  assert.deepEqual(leer(alm), actualizar.lista);
  assert.equal(leer(alm).find((v) => v.id === "a0").creada, 2);
  assert.equal(idsEn(alm, alt).length, 20);
  assert.equal(idsEn(alm, canon).length, 20);
});

test("la rama implícita y la principal publicada son equivalentes al sobrescribir", () => {
  const aclarada = vista("p", "principal", "Ruta");
  const guardada = agregarVista([aclarada], "Ruta", vista("nuevo", undefined).estado, "nuevo", 2, "principal");
  assert.equal(guardada.ok, true);
  assert.equal(guardada.lista[0].id, "p");
  assert.equal(guardada.lista[0].creada, 2);
});

test("interrumpir la migración A2 no borra el origen y se puede reintentar", () => {
  const p = vista("p", "principal"), a = vista("a", "otra");
  const alm = memoria([[canon, JSON.stringify([p, a])]]);
  alm.bloquear(alt);
  assert.deepEqual(leer(alm), [p, a]);
  assert.deepEqual(idsEn(alm, canon), ["p", "a"]);
  assert.equal(alm.get(alt), null);
  alm.bloquear(canon);
  assert.deepEqual(leer(alm), [p, a]);
  assert.deepEqual(idsEn(alm, canon), ["p", "a"]);
  assert.deepEqual(idsEn(alm, alt), ["a"]);
  alm.bloquear(null);
  assert.deepEqual(leer(alm), [p, a]);
  assert.deepEqual(idsEn(alm, canon), ["p"]);
  assert.deepEqual(idsEn(alm, alt), ["a"]);
  alm.set(canon, "[]");
  assert.deepEqual(leer(alm), [a]);
});

test("cambiar la principal publicada no mueve vistas antiguas en ninguno de los sentidos", () => {
  const p = vista("p", "principal"), a = vista("a", "otra");
  const alm = memoria();
  assert.equal(guardar(alm, [p, a]), true);
  alm.escrituras.length = 0;
  assert.deepEqual(leer(alm, "otra"), [p, a]);
  assert.deepEqual(alm.escrituras, []);
  const renombradas = renombrarVista(leer(alm, "otra"), "a", "Nueva");
  const actualizar = agregarVista(renombradas, "Nueva", vista("nuevo", "otra").estado, "nuevo", 2, "otra");
  assert.equal(actualizar.ok, true);
  assert.equal(guardar(alm, actualizar.lista, "otra"), true);
  assert.deepEqual(idsEn(alm, canon), ["p"]);
  assert.deepEqual(idsEn(alm, alt), ["a"]);
  assert.deepEqual(leer(alm, "otra"), actualizar.lista);
});

test("eliminar la última vista canónica libera espacio sin requerir una clave lateral nueva", () => {
  const alm = memoria([[canon, JSON.stringify([vista("única", "principal")])]]);
  alm.bloquear(alt);
  assert.equal(guardar(alm, []), true);
  assert.deepEqual(leer(alm), []);
  assert.deepEqual(alm.escrituras.filter(k => k === canon || k === alt), [canon]);
});

test("borrar la última vista lateral no confirma éxito si su escritura falla", () => {
  const original = vista("única", "otra");
  const alm = memoria([[canon, "[]"], [alt, JSON.stringify([original])]]);
  alm.bloquear(alt);
  assert.equal(guardar(alm, []), false);
  assert.deepEqual(leer(alm), [original]);
});
