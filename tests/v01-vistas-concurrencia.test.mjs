import assert from "node:assert/strict";
import test from "node:test";
import {
  agregarVista,
  claveRamasVistas,
  claveVistas,
  claveVistasAlternativas,
  esClaveVistasProyecto,
  guardarVistasProyectoSerializado,
  leerVistasProyecto,
} from "../src/lib/vistas.ts";

function crearAlmacen() {
  const mapa = new Map();
  return {
    get: (k) => (mapa.has(k) ? mapa.get(k) : null),
    set: (k, v) => { mapa.set(k, v); },
    remove: (k) => { mapa.delete(k); },
  };
}

const estadoBase = {
  vista: "ros",
  config: "all",
  seccion: null,
  legado: false,
  sinUso: false,
  plan: false,
  ocultos: [],
  nodo: null,
};

test("esClaveVistasProyecto detecta claves del proyecto y clear global, ignorando otros proyectos", () => {
  assert.equal(esClaveVistasProyecto("uuv", claveVistas("uuv")), true);
  assert.equal(esClaveVistasProyecto("uuv", claveRamasVistas("uuv")), true);
  assert.equal(esClaveVistasProyecto("uuv", claveVistasAlternativas("uuv")), true);
  assert.equal(esClaveVistasProyecto("uuv", null), true);
  assert.equal(esClaveVistasProyecto("uuv", claveVistas("usv")), false);
  assert.equal(esClaveVistasProyecto("uuv", "otra-clave"), false);
});

test("dos pestañas con la misma base serializadas con LockManager detectan conflicto sin sobrescribir", async () => {
  const alm = crearAlmacen();
  const orden = [];
  let cola = Promise.resolve();
  const locks = {
    request(name, cb) {
      orden.push(`enter:${name}`);
      const next = cola.then(() => cb());
      cola = next.catch(() => {});
      return next;
    },
  };

  const base = leerVistasProyecto(alm, "uuv", "main");
  const r1 = agregarVista(base, "Vista A", estadoBase, "v-a", 1000, "main");
  const r2 = agregarVista(base, "Vista B", estadoBase, "v-b", 1001, "main");
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);

  const [g1, g2] = await Promise.all([
    guardarVistasProyectoSerializado(alm, "uuv", "main", r1.lista, base, locks),
    guardarVistasProyectoSerializado(alm, "uuv", "main", r2.lista, base, locks),
  ]);

  assert.deepEqual(orden, ["enter:vanttec-vistas:uuv", "enter:vanttec-vistas:uuv"]);
  assert.equal(g1.ok, true);
  assert.equal(g2.ok, false);
  assert.equal(g2.actuales.length, 1);
  assert.equal(g2.actuales[0].id, "v-a");
});
