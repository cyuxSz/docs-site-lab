import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import {
  AVISO_RAMA_NO_DISPONIBLE,
  ramaExplicitaNoDisponible,
  sinContextoRama,
} from "../src/lib/rama-elegida.ts";
import { iniciar } from "../src/scripts/rama.ts";

const opciones = [
  { id: "vehiculo", principal: true },
  { id: "auxiliar", principal: false },
];
const query = "?rama=retirada&node=duplicado&config=comun&seccion=control&comparar=a%2Cb&desde=a&hasta=b&legado=1&sinuso=1&vista=ros&externo=ok";
const markup = '<main><fieldset hidden data-rama-selector data-proyecto="uuv">'
  + '<label><input type="radio" name="rama" value="vehiculo" data-principal="true" checked>Vehículo</label>'
  + '<label><input type="radio" name="rama" value="auxiliar">Auxiliar</label></fieldset>'
  + '<p role="status" data-rama-aviso data-proyecto="uuv" hidden></p></main>'
  + '<div data-rama-bloque="vehiculo" data-rama-proyecto="uuv"></div>'
  + '<div data-rama-bloque="auxiliar" data-rama-proyecto="uuv" hidden></div>';

test("una rama explícita que ya no se publica pierde sus parámetros de contexto, no otros", () => {
  assert.equal(ramaExplicitaNoDisponible(opciones, query), true);
  assert.equal(sinContextoRama(query), "?vista=ros&externo=ok");
  assert.equal(ramaExplicitaNoDisponible(opciones, "?rama=auxiliar&node=duplicado"), false);
  assert.equal(ramaExplicitaNoDisponible(opciones, "?node=duplicado"), false);
  assert.equal(ramaExplicitaNoDisponible([], "?rama=vehiculo&node=duplicado", "vehiculo"), false, "la principal sigue publicada aunque no haya selector");
  assert.equal(ramaExplicitaNoDisponible([], "?rama=retirada", "vehiculo"), true);
});

const entorno = (search, html = markup) => {
  const { window } = new JSDOM(html, { url: "https://ejemplo.invalid/uuv/grafo/" + search + "#inventario" });
  const { document, location, history } = window;
  const key = "rama-codigo:uuv";
  let valor = "auxiliar";
  const escrituras = [];
  const opts = {
    document, location, history,
    almacen: {
      get: (k) => k === key ? valor : null,
      set: (k, v) => { escrituras.push([k, v]); if (k === key) valor = v; },
      remove: () => {},
    },
  };
  return { document, location, window, escrituras, opts };
};
const activar = (d, value) => d.querySelector('input[value="' + value + '"]').click();

test("iniciar no reescribe URL ni preferencia de una rama retirada; una elección deliberada quita IDs obsoletos", () => {
  const { document, location, escrituras, opts } = entorno(query);
  iniciar(opts);
  const aviso = document.querySelector("[data-rama-aviso]");
  assert.equal(aviso.textContent, AVISO_RAMA_NO_DISPONIBLE);
  assert.equal(aviso.hidden, false);
  assert.equal(location.search, query);
  assert.deepEqual(escrituras, []);
  assert.equal(document.querySelector("input:checked").value, "vehiculo", "se muestra la principal como contexto neutro");

  activar(document, "auxiliar");
  assert.equal(location.search, "?vista=ros&externo=ok&rama=auxiliar");
  assert.equal(location.hash, "#inventario");
  assert.deepEqual(escrituras, [["rama-codigo:uuv", "auxiliar"]]);
  assert.equal(document.querySelector('[data-rama-bloque="auxiliar"]').hidden, false);
  assert.notEqual(aviso.textContent, AVISO_RAMA_NO_DISPONIBLE);
});

test("la ruta con ramas HTML y sin selector tampoco borra el contexto de un enlace retirado antes de hidratar", () => {
  const soloBloques = '<p role="status" data-rama-aviso data-proyecto="uuv" hidden></p>'
    + '<div data-rama-proyecto="uuv" data-rama-bloque="vehiculo" data-rama-principal="true"></div>'
    + '<div data-rama-proyecto="uuv" data-rama-bloque="auxiliar" hidden></div>';
  const { document, location, escrituras, opts } = entorno(query, soloBloques);
  iniciar(opts);
  assert.equal(location.search, query);
  assert.equal(document.querySelector("[data-rama-aviso]").textContent, AVISO_RAMA_NO_DISPONIBLE);
  assert.deepEqual(escrituras, []);
});

test("un enlace válido temporal a la principal conserva el nodo y no sustituye la preferencia", () => {
  const search = "?rama=vehiculo&node=legitimo&config=comun";
  const { document, location, escrituras, opts } = entorno(search);
  iniciar(opts);
  assert.equal(location.search, search);
  assert.equal(document.querySelector("input:checked").value, "vehiculo");
  assert.deepEqual(escrituras, []);
  assert.equal(document.querySelector("[data-rama-aviso]").textContent, "");
});
