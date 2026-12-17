import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { buscarConRama, buscarConRamaExplicita, ramaElegida } from "../src/lib/rama-elegida.ts";
import { agregarVista, claveVistas, claveVistasAlternativas, destinoVistaGuardada, guardarVistasProyecto, leerVistasProyecto, leerVistas, renombrarVista, serializarVistas, serializarRamasVistas } from "../src/lib/vistas.ts";
import { principalPublicada, ramasDe } from "../src/lib/ramas.ts";
import { iniciar } from "../src/scripts/rama.ts";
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

test("la principal publicada abre su vista guardada aunque no aparezca selector", () => {
  const p = { ros: { nodes: [] }, ramasCodigo: [{ id: "vehiculo", etiqueta: "Vehículo", archivo: "ros.json", principal: true }] };
  assert.deepEqual(ramasDe(p), []);
  assert.equal(principalPublicada(p), "vehiculo");
  const actual = { vista: "paginas", rama: null };
  assert.deepEqual(destinoVistaGuardada({ ...campos, rama: "vehiculo" }, actual, vistas, [], principalPublicada(p)), { vista: "ros", rama: "vehiculo", url: "/p/ros.json" });
  assert.equal(destinoVistaGuardada({ ...campos, rama: "desarrollo" }, actual, vistas, [], principalPublicada(p)), null);
  assert.equal(principalPublicada({ ...p, ros: null }), null);
});

test("las vistas alternativas no aparecen en la clave v1 y sobreviven sus reescrituras", () => {
  const datos = new Map();
  const alm = { get: (k) => datos.get(k) ?? null, set: (k, v) => datos.set(k, v), remove: (k) => datos.delete(k) };
  const principal = agregarVista([], "principal", { ...campos, rama: "vehiculo" }, "uno", 1).lista;
  const lista = agregarVista(principal, "alternativa", { ...campos, rama: "desarrollo" }, "dos", 2).lista;
  alm.set(claveVistas("p"), serializarVistas(lista)); // disposición de A2 anterior a la partición
  assert.deepEqual(leerVistasProyecto(alm, "p", "vehiculo"), lista);
  const deV1 = leerVistas(alm.get(claveVistas("p")));
  assert.deepEqual(deV1.map((v) => v.id), ["uno"]);
  assert.deepEqual(leerVistas(alm.get(claveVistasAlternativas("p"))).map((v) => v.id), ["dos"]);
  alm.set(claveVistas("p"), serializarVistas(renombrarVista(deV1, "uno", "renombrada")));
  assert.deepEqual(leerVistasProyecto(alm, "p", "vehiculo").map((v) => [v.nombre, v.estado.rama]), [["renombrada", "vehiculo"], ["alternativa", "desarrollo"]]);
  guardarVistasProyecto(alm, "p", "vehiculo", []);
  assert.deepEqual(leerVistasProyecto(alm, "p", "vehiculo"), []);
});

test("un enlace compartido selecciona temporalmente su rama sin cambiar la preferencia", async () => {
  const { JSDOM } = await import("jsdom");
  const w = new JSDOM(`<div data-rama-bloque="vehiculo" data-rama-proyecto="uuv" data-rama-principal="true"></div>
    <div data-rama-bloque="desarrollo" data-rama-proyecto="uuv" hidden></div>`,
    { url: "https://example.invalid/uuv/grafo/?rama=desarrollo" }).window;
  const writes = [];
  iniciar({ document: w.document, location: w.location, history: w.history,
    almacen: { get: () => "vehiculo", set: (k, v) => writes.push([k, v]) }, CustomEvent: w.CustomEvent });
  assert.equal(w.document.querySelector('[data-rama-bloque="desarrollo"]').hidden, false);
  assert.equal(w.location.search, "?rama=desarrollo");
  assert.deepEqual(writes, []);
  w.close();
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
    assert.equal(Boolean(bloque.querySelector('.grafo-configs a[href$="/limpieza/"]')), bloque.dataset.ramaPrincipal === "true");
  }
});

test("una vista no desaparece si falla la escritura al pasar de alternativa a principal", () => {
  const datos = new Map();
  let bloqueada = null;
  const alm = { get: (k) => datos.get(k) ?? null, set: (k, v) => { if (k !== bloqueada) datos.set(k, v); }, remove: (k) => datos.delete(k) };
  const original = agregarVista([], "misma", { ...campos, rama: "desarrollo" }, "id", 1).lista;
  guardarVistasProyecto(alm, "p", "vehiculo", original);
  const nueva = agregarVista(original, "misma", { ...campos, rama: "vehiculo" }, "otro", 2).lista;
  bloqueada = claveVistas("p");
  guardarVistasProyecto(alm, "p", "vehiculo", nueva);
  assert.deepEqual(leerVistasProyecto(alm, "p", "vehiculo"), original);
  bloqueada = null;
  guardarVistasProyecto(alm, "p", "vehiculo", nueva);
  assert.deepEqual(leerVistasProyecto(alm, "p", "vehiculo"), nueva);
  assert.deepEqual(leerVistas(alm.get(claveVistasAlternativas("p"))), []);
  bloqueada = claveVistasAlternativas("p");
  guardarVistasProyecto(alm, "p", "vehiculo", original);
  assert.deepEqual(leerVistasProyecto(alm, "p", "vehiculo"), nueva);
});
