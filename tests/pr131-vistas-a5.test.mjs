import test from "node:test";
import assert from "node:assert/strict";
import { agregarVista, renombrarVista, claveVistas, claveVistasAlternativas, guardarVistasProyecto, leerVistas, leerVistasProyecto, MAX_VISTAS } from "../src/lib/vistas.ts";

const canon = claveVistas("p");
const alt = claveVistasAlternativas("p");
const vista = (id, rama) => ({
  id, nombre: id, creada: 1,
  estado: { vista: "ros", config: "all", seccion: null, legado: false, sinUso: false, plan: false, ocultos: [], nodo: null, rama },
});
const guardar = (alm, lista) => guardarVistasProyecto(alm, "p", "principal", lista);
const leer = (alm) => leerVistasProyecto(alm, "p", "principal");
const memoria = (semilla = []) => {
  const datos = new Map(semilla);
  const escrituras = [];
  return { datos, escrituras, get: (k) => datos.get(k) ?? null, set(k, v) {
    datos.set(k, v);
    escrituras.push(new Map(datos));
  }, remove: (k) => datos.delete(k) };
};

test("una promoción a una partición llena falla antes de escribir y conserva los 21 originales de v1 + v2", () => {
  const llenas = Array.from({ length: MAX_VISTAS }, (_, i) => vista(String(i), "principal"));
  const original = vista("extra", "otra");
  const alm = memoria([[canon, JSON.stringify(llenas)], [alt, JSON.stringify([original])]]);
  assert.equal(guardar(alm, [...llenas, vista("extra", "principal")]), false);
  assert.equal(alm.escrituras.length, 0);
  assert.deepEqual(leer(alm), [...llenas, original]);
});

test("el rollback v1 después de cada escritura no puede resucitar una alternativa que ya vio promovida", () => {
  const original = vista("a", "otra");
  const promovida = vista("a", "principal");
  const alm = memoria();
  assert.equal(guardar(alm, [original]), true);
  alm.escrituras.length = 0;
  assert.equal(guardar(alm, [promovida]), true);
  let visibles = 0;
  for (const corte of alm.escrituras) {
    const recarga = memoria(corte);
    if (!leerVistas(recarga.get(canon)).find((v) => v.id === "a")) {
      assert.deepEqual(leer(recarga), [original], "interrupción antes de la promoción");
      continue;
    }
    visibles++;
    recarga.set(canon, "[]"); // El único almacén que conoce v1: borrar la vista y guardar.
    assert.deepEqual(leer(recarga), [], "resurrección tras borrado en v1");
  }
  assert.ok(visibles > 0);
});

test("un fallo en cada escritura imprescindible conserva el origen y nunca confirma la promoción", () => {
  const original = vista("a", "otra");
  const promovida = vista("a", "principal");
  for (const momento of ["preparar", "retirar", "confirmar"]) {
    const alm = memoria();
    assert.equal(guardar(alm, [original]), true);
    const set = alm.set.bind(alm);
    alm.set = (k, v) => {
      const final = k === canon && leerVistas(v).some((x) => x.id === "a");
      if ((momento === "preparar" && k === canon && !final) ||
          (momento === "retirar" && k === alt) || (momento === "confirmar" && final)) return;
      set(k, v);
    };
    assert.equal(guardar(alm, [promovida]), false, momento);
    assert.deepEqual(leer(alm), [original], momento);
  }
});

test("una partición alternativa llena tampoco admite un traslado 21 y la canónica queda intacta", () => {
  const llenas = Array.from({ length: MAX_VISTAS }, (_, i) => vista(String(i), "otra"));
  const original = vista("extra", "principal");
  const alm = memoria([[canon, JSON.stringify([original])], [alt, JSON.stringify(llenas)]]);
  assert.equal(guardar(alm, [vista("extra", "otra"), ...llenas]), false);
  assert.equal(alm.escrituras.length, 0);
  assert.deepEqual(leer(alm), [original, ...llenas]);
});

test("un intercambio entre particiones llenas no trunca el respaldo ni elimina la fuente inversa", () => {
  const principales = Array.from({ length: MAX_VISTAS }, (_, i) => vista("c" + i, "principal"));
  const alternativas = Array.from({ length: MAX_VISTAS }, (_, i) => vista("a" + i, "otra"));
  const alm = memoria([[canon, JSON.stringify(principales)], [alt, JSON.stringify(alternativas)]]);
  const nuevasCanon = [...principales.slice(1), vista("a0", "principal")];
  const nuevasAlt = [...alternativas.slice(1), vista("c0", "otra")];
  assert.equal(guardar(alm, [...nuevasCanon, ...nuevasAlt]), true);
  assert.deepEqual(leer(alm), [...nuevasCanon, ...nuevasAlt]);
  for (const corte of alm.escrituras) {
    const recarga = memoria(corte);
    assert.equal(leer(recarga).length, 2 * MAX_VISTAS);
    if (leerVistas(recarga.get(canon)).some((v) => v.id === "a0")) {
      recarga.set(canon, JSON.stringify(nuevasCanon.filter((v) => v.id !== "a0")));
      assert.equal(leer(recarga).some((v) => v.id === "a0"), false);
    }
  }
});

test("renombrar y sobrescribir por nombre en un intercambio 20 × 20 conserva ids, ramas y revisiones", () => {
  const inicial = [...Array.from({ length: MAX_VISTAS }, (_, i) => vista("c" + i, "principal")),
    ...Array.from({ length: MAX_VISTAS }, (_, i) => vista("a" + i, "otra"))];
  const alm = memoria();
  assert.equal(guardar(alm, inicial), true);
  const renombradas = renombrarVista(inicial, "a0", "Nombre compartido");
  const promover = agregarVista(renombradas, "NOMBRE COMPARTIDO", vista("ignorado", "principal").estado, "ignorado", 2);
  assert.equal(promover.ok, true);
  const intercambiar = agregarVista(promover.lista, "c0", vista("ignorado", "otra").estado, "otro", 3);
  assert.equal(intercambiar.ok, true);
  assert.equal(guardar(alm, intercambiar.lista), true);
  const porId = (lista) => lista.toSorted((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(porId(leer(alm)), porId(intercambiar.lista));
  assert.equal(leer(alm).find((v) => v.id === "a0").creada, 2);
  assert.equal(leer(alm).find((v) => v.id === "c0").creada, 3);
});
