import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

import {
  comprobarDosPestanas,
  comprobarGrafo,
  comprobarPrint,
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

test('comprobarGrafo solo acepta un canvas de Sigma, no el de fondo mientras cargan los datos', async (t) => {
  const { window } = new JSDOM(
    '<canvas class="rg-flow"></canvas><div class="rg-canvas"></div>',
  );
  window.HTMLCanvasElement.prototype.getBoundingClientRect = () => ({ width: 300, height: 150 });
  globalThis.document = window.document;
  t.after(() => {
    delete globalThis.document;
    window.close();
  });
  const page = {
    on() {},
    goto: async () => {},
    waitForLoadState: async () => {},
    waitForFunction: async (fn) => {
      if (!fn()) throw new Error('Tiempo agotado');
    },
    evaluate: async (fn) => fn(),
  };
  const comprobar = () => comprobarGrafo(page, { nombre: 'desktop' }, 'http://127.0.0.1:4321');

  assert.equal((await comprobar()).ok, false);
  window.document.querySelector('.rg-canvas').append(window.document.createElement('canvas'));
  assert.equal((await comprobar()).ok, true);
});

test('comprobarDosPestanas informa los errores que emiten ambas pestañas', async () => {
  let n = 0;
  const context = {
    async newPage() {
      const id = ++n;
      const oyentes = {};
      return {
        on: (evento, fn) => { oyentes[evento] = fn; },
        async goto() {
          oyentes.console({ type: () => 'error', text: () => `consola ${id}` });
          oyentes.pageerror(new Error(`página ${id}`));
        },
        locator() { throw new Error('sin interfaz'); },
        close: async () => {},
      };
    },
  };
  const { ok, errores } = await comprobarDosPestanas(context, 'http://127.0.0.1:4321');

  assert.equal(ok, false);
  for (const id of [1, 2]) {
    assert.ok(errores.includes(`[pestaña-${id}] console.error: consola ${id}`));
    assert.ok(errores.includes(`[pestaña-${id}] pageerror: página ${id}`));
  }
});

test('comprobarPrint mide con el tema claro y el oscuro del portal y restaura el anterior', async (t) => {
  t.after(() => { delete globalThis.document; });
  for (const inicial of ['light', null]) {
    for (const falla of [false, true]) {
      const { window } = new JSDOM('<body></body>');
      globalThis.document = window.document;
      const raiz = window.document.documentElement;
      if (inicial) raiz.dataset.theme = inicial;
      const medidos = [];
      Object.defineProperty(raiz, 'scrollWidth', {
        get() {
          medidos.push(raiz.dataset.theme ?? null);
          if (falla) throw new Error('sin medida');
          return 0;
        },
      });
      const page = { emulateMedia: async () => {}, evaluate: async (fn, arg) => fn(arg) };
      const r = await comprobarPrint(page, 'desktop');
      assert.deepEqual(medidos, ['light', null]);
      assert.equal(r.ok, !falla);
      assert.equal(raiz.dataset.theme ?? null, inicial);
      window.close();
    }
  }
});
