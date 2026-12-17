import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { buscarConRama, buscarConRamaExplicita, ramaElegida } from "../src/lib/rama-elegida.ts";
import { agregarVista, destinoVistaGuardada, leerVistas, serializarVistas } from "../src/lib/vistas.ts";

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

test("una vista guardada conserva y restaura rama válida; antiguas o desconocidas usan la actual", () => {
  const guardadas = agregarVista([], "mi vista", { ...campos, rama: "vehiculo" }, "id", 1).lista;
  const [vista] = leerVistas(serializarVistas(guardadas));
  const actual = { vista: "ros", rama: "desarrollo" };
  assert.equal(vista.estado.rama, "vehiculo");
  assert.deepEqual(destinoVistaGuardada(vista.estado, actual, vistas, ramas), { vista: "ros", rama: "vehiculo", url: "/p/ros.json" });
  assert.deepEqual(destinoVistaGuardada(campos, actual, vistas, ramas), { vista: "ros", rama: "desarrollo", url: "/p/ros-main.json" });
  assert.deepEqual(destinoVistaGuardada({ ...campos, rama: "retirada" }, actual, vistas, ramas), { vista: "ros", rama: "desarrollo", url: "/p/ros-main.json" });
  assert.deepEqual(destinoVistaGuardada({ ...campos, vista: "paginas", rama: "vehiculo" }, actual, vistas, ramas), { vista: "paginas", rama: "desarrollo", url: "/p/paginas.json" });
  const malas = [...guardadas, { ...guardadas[0], id: "otra", estado: { ...campos, rama: "vehiculo\n" } }];
  assert.equal(leerVistas(serializarVistas(malas))[1].estado.rama, undefined);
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
