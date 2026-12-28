import test from "node:test";
import assert from "node:assert/strict";
import {
  agregarVista, renombrarVista, claveVistas, claveVistasAlternativas, claveRamasVistas, guardarVistasProyecto,
  leerVistas, leerVistasProyecto, MAX_VISTAS,
} from "../src/lib/vistas.ts";

const canon = claveVistas("p"), alt = claveVistasAlternativas("p");
const vista = (id, rama, nombre = id, creada = 1) => ({
  id, nombre, creada,
  estado: { vista: "ros", config: "all", seccion: null, legado: false, sinUso: false, plan: false, ocultos: [], nodo: null, rama },
});
const guardar = (alm, lista, principal = "principal", base = leer(alm, principal)) => guardarVistasProyecto(alm, "p", principal, lista, base);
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

test("leer y editar una vista A2 conserva su clave y no la resucita si v1 la borra", () => {
  const p = vista("p", "principal"), a = vista("a", "otra");
  const alm = memoria([[canon, JSON.stringify([p, a])]]);
  assert.deepEqual(leer(alm), [p, a]);
  assert.deepEqual(alm.escrituras, [], "abrir el proyecto no escribe ni migra");
  assert.equal(guardar(alm, renombrarVista(leer(alm), "a", "A2")), true);
  assert.deepEqual(idsEn(alm, canon), ["p", "a"]);
  assert.deepEqual(idsEn(alm, alt), []);
  const enV1 = JSON.parse(alm.get(canon)).map(({ estado: { rama, ...estado }, ...v }) => ({ ...v, estado }));
  alm.set(canon, JSON.stringify(enV1));
  assert.equal(leer(alm).find(v => v.id === "a").estado.rama, "otra", "v2 recupera la rama tras reserializar en v1");
  alm.set(canon, JSON.stringify(enV1.filter(v => v.id !== "a")));
  assert.deepEqual(leer(alm).map(v => v.id), ["p"]);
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

test("tras rollback cada homónima actualiza solo la vista de su propia rama", () => {
  for (const rama of ["principal", "otra"]) {
    const p = vista("p", "principal", "Ruta", 1), a = vista("a", "otra", "ruta", 1);
    const alm = memoria([[canon, JSON.stringify([p])], [alt, JSON.stringify([a])]]);
    const esperado = rama === "principal" ? "p" : "a";
    const cambio = agregarVista(leer(alm), "RUTA", vista("nuevo", rama).estado, "nuevo", 2, "principal");
    assert.equal(cambio.ok, true);
    assert.equal(guardar(alm, cambio.lista), true);
    assert.deepEqual(leer(alm).map(v => [v.id, v.creada]), [["p", esperado === "p" ? 2 : 1], ["a", esperado === "a" ? 2 : 1]]);
  }
});

test("una pestaña con base obsoleta no pisa altas, cambios ni borrados de otra", () => {
  for (const operacion of ["alta", "renombrar", "borrar"]) {
    const p = vista("p", "principal"), a = vista("a", "otra"), nueva = vista("n", "otra");
    const alm = memoria();
    assert.equal(guardar(alm, [p, a]), true);
    const baseA = leer(alm), baseB = leer(alm);
    const cambioB = operacion === "alta" ? [...baseB, nueva] : operacion === "borrar" ? [p] : renombrarVista(baseB, "a", "Desde B");
    assert.equal(guardar(alm, cambioB, "principal", baseB), true);
    const actual = leer(alm);
    alm.escrituras.length = 0;
    assert.equal(guardar(alm, renombrarVista(baseA, "p", "Desde A"), "principal", baseA), false);
    assert.deepEqual(alm.escrituras, [], "no intenta combinar una lista obsoleta");
    assert.deepEqual(leer(alm), actual);
    assert.equal(guardar(alm, renombrarVista(actual, "p", "Desde A"), "principal", actual), true, "reintento con la lista recargada");
  }
});

test("metadatos imprescindibles se verifican antes de aceptar la revisión canónica", () => {
  const alm = memoria(), meta = claveRamasVistas("p");
  const p = vista("p", "principal"), a = vista("a", "otra"), nueva = vista("p", "principal", "Dos", 2);
  assert.equal(guardar(alm, [p, a]), true);
  alm.bloquear(meta);
  assert.equal(guardar(alm, [nueva, a]), false);
  assert.deepEqual(leer(alm), [p, a], "una revisión sin metadatos no sustituye la anterior");
  assert.equal(guardar(alm, [a]), true, "un borrado puede liberar cuota aunque la metadata no se pueda limpiar");
  assert.deepEqual(leer(alm), [a]);
});

test("un fallo al escribir el canon conserva también la metadata de su revisión anterior", () => {
  const alm = memoria(), meta = claveRamasVistas("p");
  const p = vista("p", "principal"), nueva = vista("p", "principal", "Dos", 2);
  assert.equal(guardar(alm, [p]), true);
  const antes = alm.get(meta);
  alm.bloquear(canon);
  assert.equal(guardar(alm, [nueva]), false);
  assert.equal(alm.get(meta), antes);
  assert.deepEqual(leer(alm), [p]);
});

test("metadata sobrante no bloquea renombrar una revisión cuya rama ya está protegida", () => {
  const alm = memoria(), meta = claveRamasVistas("p");
  const p = vista("p", "principal"), q = vista("q", "principal");
  assert.equal(guardar(alm, [p, q]), true);
  alm.bloquear(meta);
  assert.equal(guardar(alm, [p]), true);
  assert.equal(guardar(alm, renombrarVista(leer(alm), "p", "Nueva")), true);
  assert.equal(leer(alm)[0].nombre, "Nueva");
});

// Lo que escribía la versión anterior: metadatos en la clave que también es la canónica de «rama-p».
const metaVieja = "grafo-vistas-rama-p";
const sinRama = (lista) => JSON.stringify(lista.map(({ estado: { rama, ...estado }, ...v }) => ({ ...v, estado })));

test("los metadatos de «p» no comparten clave con las vistas de «rama-p»", () => {
  assert.notEqual(claveRamasVistas("p"), claveVistas("rama-p"));
  const alm = memoria();
  const deP = vista("p", "principal"), deRama = vista("r", "principal");
  assert.equal(guardar(alm, [deP]), true);
  assert.equal(guardarVistasProyecto(alm, "rama-p", "principal", [deRama], []), true);
  assert.equal(guardar(alm, renombrarVista(leer(alm), "p", "Otra")), true);
  assert.deepEqual(leerVistasProyecto(alm, "rama-p").map((v) => v.id), ["r"]);
  assert.deepEqual(leer(alm).map((v) => v.nombre), ["Otra"]);
});

test("la rama guardada con la clave anterior se recupera, también si «rama-p» escribe encima", () => {
  const a = vista("a", "otra");
  const alm = memoria([[canon, sinRama([a])], [metaVieja, JSON.stringify([["a", 1, "otra"]])]]);
  assert.deepEqual(leer(alm), [a]);
  assert.deepEqual(alm.escrituras, [], "leer no migra");
  assert.deepEqual(leerVistasProyecto(alm, "rama-p"), []);
  assert.equal(guardarVistasProyecto(alm, "rama-p", "principal", [vista("r", "principal")], []), true);
  assert.deepEqual(leer(alm), [a], "la vista de «p» conserva su rama");
  assert.deepEqual(leerVistasProyecto(alm, "rama-p").map((v) => v.id), ["r"]);
});

test("si no se pueden pasar los metadatos anteriores de «p», «rama-p» no los pisa", () => {
  const a = vista("a", "otra");
  const alm = memoria([[canon, sinRama([a])], [metaVieja, JSON.stringify([["a", 1, "otra"]])]]);
  alm.bloquear(claveRamasVistas("p"));
  assert.equal(guardarVistasProyecto(alm, "rama-p", "principal", [vista("r", "principal")], []), false);
  assert.deepEqual(leer(alm), [a]);
});

test("un corte tras cualquier escritura deja la vista anterior o la nueva, siempre con su rama", () => {
  const previas = lote(MAX_VISTAS, "otra", "v");
  const nuevas = previas.map((v) => ({ ...v, nombre: v.nombre + " nueva", creada: 2 }));
  for (const vieja of [true, false]) {
    for (let corte = 0; corte <= 4; corte++) {
      const datos = memoria([[canon, sinRama(previas)], [vieja ? metaVieja : claveRamasVistas("p"), JSON.stringify(previas.map((v) => [v.id, v.creada, "otra"]))]]);
      let quedan = corte;
      const cortado = { ...datos, set(k, v) { if (!quedan--) throw new Error("corte"); datos.set(k, v); } };
      try { guardar(cortado, nuevas, "principal", previas); } catch (e) { assert.equal(e.message, "corte"); }
      const quedo = leer(datos);
      assert.deepEqual(quedo, quedo[0].creada === 1 ? previas : nuevas, "corte " + corte);
    }
  }
});

test("al terminar no quedan metadatos de la revisión sustituida", () => {
  const alm = memoria();
  assert.equal(guardar(alm, [vista("p", "principal")]), true);
  assert.equal(guardar(alm, [vista("p", "principal", "Dos", 2)]), true);
  assert.deepEqual(JSON.parse(alm.get(claveRamasVistas("p"))), [["p", 2, "principal"]]);
});

test("con más de 40 metadatos entre las dos claves, la última vista conserva su rama", () => {
  const vistas = lote(MAX_VISTAS, "otra", "n");
  vistas[MAX_VISTAS - 1].creada = 9;
  const sinRama = vistas.map((v) => ({ ...v, estado: { ...v.estado, rama: undefined } }));
  const viejas = Array.from({ length: 21 }, (_, i) => [`n${Math.min(i, 19)}`, 100 + i, "vieja"]);
  const alm = memoria([[canon, JSON.stringify(sinRama)], [claveRamasVistas("p"), JSON.stringify(viejas)],
    [claveVistas("rama-p"), JSON.stringify(vistas.map((v) => [v.id, v.creada, "otra"]))]]);
  assert.deepEqual(leer(alm).map((v) => v.estado.rama), vistas.map(() => "otra"));
});
