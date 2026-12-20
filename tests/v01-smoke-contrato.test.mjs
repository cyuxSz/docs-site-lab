import test from 'node:test';
import assert from 'node:assert/strict';

import {
  construirMatrizViewports,
  evaluarReporteSmoke,
  normalizarUrlBase,
} from '../tools/smoke-v01-navegador.mjs';

test('normalizarUrlBase elimina la barra final y conserva el origen', () => {
  assert.equal(
    normalizarUrlBase('http://127.0.0.1:4321/'),
    'http://127.0.0.1:4321',
  );
});

test('normalizarUrlBase elimina consulta y fragmento', () => {
  assert.equal(
    normalizarUrlBase('https://docs.example.test/base/?modo=test#grafo'),
    'https://docs.example.test/base',
  );
});

test('normalizarUrlBase rechaza protocolos no HTTP', () => {
  assert.throws(
    () => normalizarUrlBase('ftp://docs.example.test'),
    /HTTP o HTTPS/,
  );
});

test('construirMatrizViewports contiene desktop y móvil con sus dimensiones', () => {
  const matriz = construirMatrizViewports();

  assert.equal(matriz.length, 2);
  assert.deepEqual(matriz[0], {
    nombre: 'desktop',
    width: 1280,
    height: 800,
    isMobile: false,
    hasTouch: false,
  });
  assert.deepEqual(matriz[1], {
    nombre: 'movil',
    width: 375,
    height: 812,
    isMobile: true,
    hasTouch: true,
  });
});

test('evaluarReporteSmoke marca correcto un reporte completo', () => {
  const reporte = evaluarReporteSmoke({
    desktop: { ok: true },
    movil: { ok: true },
    dosPestanas: { ok: true },
    print: { ok: true },
    errores: [],
  });

  assert.equal(reporte.ok, true);
  assert.deepEqual(reporte.errores, []);
});

test('evaluarReporteSmoke agrega errores cuando falla una sección', () => {
  const reporte = evaluarReporteSmoke({
    desktop: { ok: true },
    movil: { ok: false },
    dosPestanas: { ok: true },
    print: { ok: true },
    errores: ['error de consola'],
  });

  assert.equal(reporte.ok, false);
  assert.deepEqual(reporte.errores, [
    'error de consola',
    'La comprobación movil no fue satisfactoria',
  ]);
});
