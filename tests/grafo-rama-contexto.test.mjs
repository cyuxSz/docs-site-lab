import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { buscarConRama, buscarConRamaExplicita, ramaElegida } from "../src/lib/rama-elegida.ts";
import { agregarVista, destinoVistaGuardada, leerVistas, renombrarVista, serializarVistas, serializarRamasVistas } from "../src/lib/vistas.ts";
import { claveRecorrido, claveRecorridoVisto, guardarPaso, pasoGuardado } from "../src/lib/recorrido.ts";

const ramas = [
  { id: "vehiculo", principal: true, url: "/p/ros.json" },
  { id: "desarrollo", principal: false, url: "/p/ros-main.json" },
];
const vistas = [{ id: "ros", url: "/p/ros.json" }, { id: "paginas", url: "/p/paginas.json" }];
const campos = { vista: "ros", config: "propia", seccion: null, legado: false, sinUso: false, plan: false, ocultos: [], nodo: "n1" };

test("enlace compartido principal explícito gana a la preferencia del destinatario", () => {
  const search = buscarConRamaExplicita("?node=n1&config=propia", ramas, "vehiculo");
  assert.equal(ramaElegida(ramas, search, "desarrollo"), "vehiculo");
  assert.deepEqual(Object.fromEntries(new URLSearchParams(search)), { node: "n1", config: "propia", rama: "vehiculo" });
  assert.equal(buscarConRama(search, ramas, "vehiculo"), "?node=n1&config=propia", "la URL canónica ordinaria no cambia");
});

test("las vistas restauran su rama, las antiguas van a principal y una rama retirada no se aplica", () => {
  const guardadas = agregarVista([], "mi vista", { ...campos, rama: "vehiculo" }, "id", 1).lista;
  const [vista] = leerVistas(serializarVistas(guardadas));
  const actual = { vista: "ros", rama: "desarrollo" };
  assert.equal(vista.estado.rama, "vehiculo");
  assert.deepEqual(destinoVistaGuardada(vista.estado, actual, vistas, ramas), { vista: "ros", rama: "vehiculo", url: "/p/ros.json" });
  assert.deepEqual(destinoVistaGuardada(campos, actual, vistas, [...ramas].reverse()), { vista: "ros", rama: "vehiculo", url: "/p/ros.json" });
  assert.equal(destinoVistaGuardada({ ...campos, rama: "retirada" }, actual, vistas, ramas), null);
  assert.deepEqual(destinoVistaGuardada({ ...campos, vista: "paginas", rama: "vehiculo" }, actual, vistas, ramas), { vista: "paginas", rama: "desarrollo", url: "/p/paginas.json" });
  const malas = [...guardadas, { ...guardadas[0], id: "otra", estado: { ...campos, rama: "vehiculo\n" } }];
  assert.equal(leerVistas(serializarVistas(malas))[1].estado.rama, undefined);
});

test("el sidecar restaura la rama solo para la revisión que sobrevive a la escritura anterior", () => {
  // La versión anterior copia los campos conocidos y vuelve a escribir la misma clave sin la rama.
  const lista = agregarVista([], "alternativa", { ...campos, rama: "desarrollo" }, "id", 1).lista;
  const legado = lista.map(({ estado: { rama, ...estado }, ...v }) => ({ ...v, estado }));
  const meta = serializarRamasVistas(lista);
  const reescrita = renombrarVista(legado, "id", "renombrada");
  const [restaurada] = leerVistas(serializarVistas(reescrita), meta);
  assert.equal(restaurada.nombre, "renombrada");
  assert.equal(restaurada.estado.rama, "desarrollo");
  assert.equal(destinoVistaGuardada(restaurada.estado, { vista: "ros", rama: "vehiculo" }, vistas, ramas).url, "/p/ros-main.json");
  const sobreescrita = agregarVista(reescrita, "renombrada", campos, "otro-id", 2).lista;
  assert.equal(leerVistas(serializarVistas(sobreescrita), meta)[0].estado.rama, undefined);
  assert.deepEqual(leerVistas("[]", meta), []);
  assert.deepEqual(leerVistas(serializarVistas(legado), "no-json"), legado);
});

test("el progreso de recorridos separa ramas y conserva las marcas históricas de la principal", () => {
  const valores = new Map();
  const alm = { get: (k) => valores.get(k), set: (k, v) => valores.set(k, v) };
  for (const tipo of [null, "config:demo", "vision"]) {
    const principal = claveRecorrido("p", "ros", tipo);
    const alternativa = claveRecorrido("p", "ros", tipo, "desarrollo");
    guardarPaso(alm, principal, 1, 5);
    assert.equal(pasoGuardado(alm, alternativa, 5), null);
    guardarPaso(alm, alternativa, 3, 5);
    assert.equal(pasoGuardado(alm, principal, 5), 1);
    assert.equal(pasoGuardado(alm, alternativa, 5), 3);
  }
  assert.equal(claveRecorridoVisto("p"), "recorrido-visto");
  assert.notEqual(claveRecorridoVisto("p", "desarrollo"), claveRecorridoVisto("p"));
  assert.notEqual(claveRecorridoVisto("p", "desarrollo"), claveRecorridoVisto("otro", "desarrollo"));
});

test("los enlaces de configuración del inventario conservan la rama del bloque, incluso la principal", async (t) => {
  const f = "dist/uuv/grafo/index.html";
  if (!existsSync(f)) return t.skip("sin dist generado");
  const { JSDOM } = await import("jsdom");
  const doc = new JSDOM(readFileSync(f, "utf8")).window.document;
  const bloques = [...doc.querySelectorAll("[data-rama-bloque][data-rama-proyecto]")];
  if (!bloques.length) return t.skip("fixture sin ramas");
  assert.ok(bloques.some((b) => b.dataset.ramaPrincipal === "true"));
  for (const bloque of bloques) {
    const enlaces = [...bloque.querySelectorAll(".grafo-configs a[href*='config=']")];
    assert.ok(enlaces.length > 0);
    for (const a of enlaces) {
      const params = new URL(a.getAttribute("href"), "https://example.invalid/").searchParams;
      assert.equal(params.get("rama"), bloque.dataset.ramaBloque);
    }
  }
});
