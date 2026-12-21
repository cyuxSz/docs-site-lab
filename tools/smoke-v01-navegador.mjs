#!/usr/bin/env node

import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const DEFAULT_URL_BASE = 'http://127.0.0.1:4321';
const GRAFO_PATH = '/uuv/grafo/';

export function normalizarUrlBase(valor = DEFAULT_URL_BASE) {
  if (typeof valor !== 'string' || valor.trim() === '') {
    throw new TypeError('La URL base debe ser una cadena no vacía');
  }

  const url = new URL(valor.trim());

  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new TypeError('La URL base debe usar HTTP o HTTPS');
  }

  url.search = '';
  url.hash = '';

  return url.toString().replace(/\/+$/, '');
}

export function construirMatrizViewports() {
  return [
    {
      nombre: 'desktop',
      width: 1280,
      height: 800,
      isMobile: false,
      hasTouch: false,
    },
    {
      nombre: 'movil',
      width: 375,
      height: 812,
      isMobile: true,
      hasTouch: true,
    },
  ];
}

export function evaluarReporteSmoke(reporte = {}) {
  const nombres = ['desktop', 'movil', 'dosPestanas', 'print'];
  const errores = Array.isArray(reporte.errores) ? [...reporte.errores] : [];

  for (const nombre of nombres) {
    if (!reporte[nombre] || reporte[nombre].ok !== true) {
      errores.push(`La comprobación ${nombre} no fue satisfactoria`);
    }
  }

  return {
    ok: errores.length === 0,
    desktop: reporte.desktop ?? { ok: false },
    movil: reporte.movil ?? { ok: false },
    dosPestanas: reporte.dosPestanas ?? { ok: false },
    print: reporte.print ?? { ok: false },
    errores,
  };
}

function obtenerUrlGrafo(baseUrl) {
  return new URL(GRAFO_PATH, `${baseUrl}/`).toString();
}

function crearRecolectorErrores(page, etiqueta) {
  const errores = [];

  page.on('console', (mensaje) => {
    if (mensaje.type() === 'error') {
      errores.push(`[${etiqueta}] console.error: ${mensaje.text()}`);
    }
  });

  page.on('pageerror', (error) => {
    errores.push(`[${etiqueta}] pageerror: ${error?.message ?? String(error)}`);
  });

  return errores;
}

async function comprobarGrafo(page, viewport, baseUrl) {
  const errores = crearRecolectorErrores(page, viewport.nombre);
  let cargada = false;

  try {
    await page.goto(obtenerUrlGrafo(baseUrl), {
      waitUntil: 'domcontentloaded',
      timeout: 20_000,
    });
    cargada = true;
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('canvas')].some((canvas) => {
          const rect = canvas.getBoundingClientRect();
          return (
            canvas.width > 0 &&
            canvas.height > 0 &&
            rect.width > 0 &&
            rect.height > 0
          );
        }),
      undefined,
      { timeout: 5_000 },
    ).catch(() => {});
  } catch (error) {
    errores.push(`[${viewport.nombre}] navegación: ${error?.message ?? String(error)}`);
  }

  const canvas = await page
    .evaluate(() => {
      const canvases = [...document.querySelectorAll('canvas')];
      const valido = canvases.find((elemento) => {
        const rect = elemento.getBoundingClientRect();
        return (
          elemento.width > 0 &&
          elemento.height > 0 &&
          rect.width > 0 &&
          rect.height > 0
        );
      });

      if (!valido) {
        return {
          presente: canvases.length > 0,
          valido: false,
          ancho: 0,
          alto: 0,
        };
      }

      const rect = valido.getBoundingClientRect();

      return {
        presente: true,
        valido: true,
        ancho: Math.max(valido.width, Math.round(rect.width)),
        alto: Math.max(valido.height, Math.round(rect.height)),
      };
    })
    .catch((error) => {
      errores.push(`[${viewport.nombre}] inspección de canvas: ${error?.message ?? String(error)}`);
      return {
        presente: false,
        valido: false,
        ancho: 0,
        alto: 0,
      };
    });

  return {
    ok: cargada && canvas.valido && errores.length === 0,
    viewport: viewport.nombre,
    canvas,
    errores,
  };
}

async function cambiarRamaYGuardar(page) {
  let ramaCambiada = false;
  let vistaGuardada = false;

  const selectoresRama = [
    'select[data-branch]',
    'select[name="branch"]',
    'select[name="rama"]',
    '[role="combobox"][data-branch]',
  ];

  for (const selector of selectoresRama) {
    const control = page.locator(selector).first();

    if ((await control.count()) === 0) {
      continue;
    }

    try {
      const opciones = await control.locator('option').count();

      if (opciones > 1) {
        await control.selectOption({ index: 1 });
        ramaCambiada = true;
      } else {
        await control.click();
        ramaCambiada = true;
      }
    } catch {
      // Se intenta el siguiente selector.
    }

    if (ramaCambiada) {
      break;
    }
  }

  if (!ramaCambiada) {
    try {
      const botonRama = page.getByRole('button', { name: /rama|branch/i }).first();

      if ((await botonRama.count()) > 0) {
        await botonRama.click();
        ramaCambiada = true;
      }
    } catch {
      // La interfaz puede no exponer un botón con ese nombre.
    }
  }

  const selectoresGuardar = [
    '[data-save-view]',
    '[data-action="save-view"]',
    'button[name="save-view"]',
    'button[name="guardar-vista"]',
  ];

  for (const selector of selectoresGuardar) {
    const control = page.locator(selector).first();

    if ((await control.count()) === 0) {
      continue;
    }

    try {
      await control.click();
      vistaGuardada = true;
    } catch {
      // Se intenta el siguiente selector.
    }

    if (vistaGuardada) {
      break;
    }
  }

  if (!vistaGuardada) {
    try {
      const botonGuardar = page
        .getByRole('button', { name: /guardar vista|save view|guardar/i })
        .first();

      if ((await botonGuardar.count()) > 0) {
        await botonGuardar.click();
        vistaGuardada = true;
      }
    } catch {
      // La interfaz puede no exponer un botón con ese nombre.
    }
  }

  return { ramaCambiada, vistaGuardada };
}

async function comprobarDosPestanas(context, baseUrl) {
  const tab1 = await context.newPage();
  const tab2 = await context.newPage();
  const errores = [
    ...crearRecolectorErrores(tab1, 'pestaña-1'),
    ...crearRecolectorErrores(tab2, 'pestaña-2'),
  ];

  const key = `vanttec:smoke:view:${Date.now()}`;
  const value = JSON.stringify({
    rama: 'smoke-v01',
    vista: 'grafo',
    guardada: true,
  });

  try {
    await Promise.all([
      tab1.goto(obtenerUrlGrafo(baseUrl), {
        waitUntil: 'domcontentloaded',
        timeout: 20_000,
      }),
      tab2.goto(obtenerUrlGrafo(baseUrl), {
        waitUntil: 'domcontentloaded',
        timeout: 20_000,
      }),
    ]);

    const urlInicialTab2 = tab2.url();

    const eventoStorage = tab2.evaluate(
      (storageKey) =>
        new Promise((resolve) => {
          const temporizador = setTimeout(
            () => resolve({ recibido: false }),
            4_000,
          );

          window.addEventListener(
            'storage',
            (evento) => {
              if (evento.key !== storageKey) {
                return;
              }

              clearTimeout(temporizador);
              window.__vanttecSmokeStorageEvent = {
                key: evento.key,
                newValue: evento.newValue,
              };
              resolve({
                recibido: true,
                key: evento.key,
                newValue: evento.newValue,
              });
            },
            { once: true },
          );
        }),
      key,
    );

    const controles = await cambiarRamaYGuardar(tab1);

    await tab1.evaluate(
      ({ storageKey, storageValue }) => {
        localStorage.setItem(storageKey, storageValue);
      },
      { storageKey: key, storageValue: value },
    );

    const evento = await eventoStorage;
    const reflejada = await tab2.evaluate(
      ({ storageKey, expectedValue, initialUrl }) => ({
        valor: localStorage.getItem(storageKey),
        evento: window.__vanttecSmokeStorageEvent ?? null,
        sinRecarga: location.href === initialUrl,
        coincide: localStorage.getItem(storageKey) === expectedValue,
      }),
      {
        storageKey: key,
        expectedValue: value,
        initialUrl: urlInicialTab2,
      },
    );

    return {
      ok:
        controles.ramaCambiada &&
        controles.vistaGuardada &&
        evento.recibido === true &&
        reflejada.coincide === true &&
        reflejada.sinRecarga === true &&
        errores.length === 0,
      ramaCambiada: controles.ramaCambiada,
      vistaGuardada: controles.vistaGuardada,
      eventoStorage: evento,
      reflejada,
      errores,
    };
  } catch (error) {
    errores.push(`[dos pestañas] ${error?.message ?? String(error)}`);

    return {
      ok: false,
      ramaCambiada: false,
      vistaGuardada: false,
      eventoStorage: { recibido: false },
      reflejada: { coincide: false, sinRecarga: false },
      errores,
    };
  } finally {
    await tab1.close().catch(() => {});
    await tab2.close().catch(() => {});
  }
}

async function comprobarPrint(page, nombreViewport) {
  const temas = {};
  const errores = [];

  for (const tema of ['light', 'dark']) {
    try {
      await page.emulateMedia({
        media: 'print',
        colorScheme: tema,
      });

      const desbordamiento = await page.evaluate(() => {
        const anchoDocumento = document.documentElement.scrollWidth;
        const anchoVisible = document.documentElement.clientWidth;
        const anchoCuerpo = document.body?.scrollWidth ?? anchoDocumento;

        return {
          anchoDocumento,
          anchoVisible,
          anchoCuerpo,
          desborda:
            anchoDocumento > anchoVisible + 1 ||
            anchoCuerpo > anchoVisible + 1,
        };
      });

      temas[tema] = {
        ok: desbordamiento.desborda === false,
        ...desbordamiento,
      };
    } catch (error) {
      errores.push(
        `[print/${nombreViewport}/${tema}] ${error?.message ?? String(error)}`,
      );
      temas[tema] = { ok: false, desborda: true };
    }
  }

  await page.emulateMedia({ media: 'screen', colorScheme: 'light' }).catch(() => {});

  return {
    ok: temas.light?.ok === true && temas.dark?.ok === true && errores.length === 0,
    viewport: nombreViewport,
    temas,
    errores,
  };
}

async function cargarPlaywright() {
  try {
    return await import('playwright');
  } catch {
    return null;
  }
}

export async function ejecutarSmoke(baseUrl = DEFAULT_URL_BASE) {
  const urlBase = normalizarUrlBase(baseUrl);
  const playwright = await cargarPlaywright();

  if (!playwright) {
    const mensaje =
      'Playwright no está instalado. Instala el paquete "playwright" para ejecutar este smoke.';
    return evaluarReporteSmoke({
      desktop: { ok: false, errores: [mensaje] },
      movil: { ok: false, errores: [mensaje] },
      dosPestanas: { ok: false, errores: [mensaje] },
      print: { ok: false, errores: [mensaje] },
      errores: [mensaje],
    });
  }

  let browser;

  try {
    browser = await playwright.chromium.launch({ headless: true });

    const matriz = construirMatrizViewports();
    const resultados = {};
    const errores = [];

    for (const viewport of matriz) {
      const context = await browser.newContext({
        viewport: {
          width: viewport.width,
          height: viewport.height,
        },
        isMobile: viewport.isMobile,
        hasTouch: viewport.hasTouch,
      });

      try {
        const page = await context.newPage();
        resultados[viewport.nombre] = await comprobarGrafo(
          page,
          viewport,
          urlBase,
        );

        const print = await comprobarPrint(page, viewport.nombre);
        resultados[viewport.nombre].print = print;
        errores.push(...resultados[viewport.nombre].errores, ...print.errores);

        if (viewport.nombre === 'desktop') {
          resultados.dosPestanas = await comprobarDosPestanas(context, urlBase);
          errores.push(...resultados.dosPestanas.errores);
        }
      } finally {
        await context.close().catch(() => {});
      }
    }

    return evaluarReporteSmoke({
      desktop: resultados.desktop,
      movil: resultados.movil,
      dosPestanas: resultados.dosPestanas,
      print: {
        ok:
          resultados.desktop?.print?.ok === true &&
          resultados.movil?.print?.ok === true,
        desktop: resultados.desktop?.print,
        movil: resultados.movil?.print,
      },
      errores,
    });
  } finally {
    await browser?.close().catch(() => {});
  }
}

function obtenerArgumentoUrl(argv) {
  const indice = argv.indexOf('--url');
  return indice >= 0 && argv[indice + 1]
    ? argv[indice + 1]
    : DEFAULT_URL_BASE;
}

function esModuloPrincipal() {
  if (!process.argv[1]) {
    return false;
  }

  return (
    pathToFileURL(resolve(process.argv[1])).href ===
    new URL(import.meta.url).href
  );
}

if (esModuloPrincipal()) {
  try {
    const resultado = await ejecutarSmoke(obtenerArgumentoUrl(process.argv.slice(2)));

    if (
      resultado.errores.some((error) =>
        error.includes('Playwright no está instalado'),
      )
    ) {
      console.error(resultado.errores[0]);
    }

    console.log(JSON.stringify(resultado, null, 2));
    process.exitCode = resultado.ok ? 0 : 1;
  } catch (error) {
    const resultado = evaluarReporteSmoke({
      desktop: { ok: false },
      movil: { ok: false },
      dosPestanas: { ok: false },
      print: { ok: false },
      errores: [error?.message ?? String(error)],
    });

    console.error(`No se pudo ejecutar el smoke: ${resultado.errores[0]}`);
    console.log(JSON.stringify(resultado, null, 2));
    process.exitCode = 1;
  }
}
