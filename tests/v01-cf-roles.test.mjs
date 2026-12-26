import test from "node:test";
import assert from "node:assert/strict";

import {
  puedeEjecutarAccion,
  validarEnvioPrWiki,
} from "../src/lib/cf-roles-permisos.ts";

const ACCIONES = [
  "leer",
  "editar-hardware",
  "proponer-pr-wiki",
  "aprobar-revision",
  "publicar-cloudflare",
];

test("lector solo puede leer", () => {
  assert.equal(puedeEjecutarAccion("lector", "leer"), true);

  for (const accion of ACCIONES.filter((accion) => accion !== "leer")) {
    assert.equal(puedeEjecutarAccion("lector", accion), false);
  }
});

test("hardware puede leer y editar hardware", () => {
  assert.equal(puedeEjecutarAccion("hardware", "leer"), true);
  assert.equal(puedeEjecutarAccion("hardware", "editar-hardware"), true);
  assert.equal(puedeEjecutarAccion("hardware", "proponer-pr-wiki"), false);
});

test("wiki puede proponer y aprobar revisiones", () => {
  assert.equal(puedeEjecutarAccion("wiki", "leer"), true);
  assert.equal(puedeEjecutarAccion("wiki", "proponer-pr-wiki"), true);
  assert.equal(puedeEjecutarAccion("wiki", "aprobar-revision"), true);
  assert.equal(puedeEjecutarAccion("wiki", "editar-hardware"), false);
  assert.equal(puedeEjecutarAccion("wiki", "publicar-cloudflare"), false);
});

test("admin puede ejecutar todas las acciones", () => {
  for (const accion of ACCIONES) {
    assert.equal(puedeEjecutarAccion("admin", accion), true);
  }
});

test("lector no puede enviar un PR de wiki", () => {
  const resultado = validarEnvioPrWiki({
    rol: "lector",
    shaBase: "abc123",
    shaActual: "abc123",
    tieneBorrador: true,
  });

  assert.equal(resultado.permitido, false);
  assert.equal(resultado.conservarBorrador, true);
});

test("bloquea SHA obsoleto y conserva el borrador local", () => {
  const resultado = validarEnvioPrWiki({
    rol: "wiki",
    shaBase: "sha-viejo",
    shaActual: "sha-nuevo",
    tieneBorrador: true,
  });

  assert.equal(resultado.permitido, false);
  assert.equal(resultado.conservarBorrador, true);
});

test("rechaza el envío cuando no hay borrador local", () => {
  const resultado = validarEnvioPrWiki({
    rol: "wiki",
    shaBase: "abc123",
    shaActual: "abc123",
    tieneBorrador: false,
  });

  assert.equal(resultado.permitido, false);
  assert.equal(resultado.conservarBorrador, false);
});

test("permite enviar un PR con SHA vigente", () => {
  const resultado = validarEnvioPrWiki({
    rol: "wiki",
    shaBase: "abc123",
    shaActual: "abc123",
    tieneBorrador: true,
  });

  assert.equal(resultado.permitido, true);
  assert.equal(resultado.conservarBorrador, false);
});

test("solo admin puede publicar en Cloudflare", () => {
  assert.equal(
    puedeEjecutarAccion("wiki", "publicar-cloudflare"),
    false,
  );
  assert.equal(
    puedeEjecutarAccion("hardware", "publicar-cloudflare"),
    false,
  );
  assert.equal(
    puedeEjecutarAccion("admin", "publicar-cloudflare"),
    true,
  );
});
