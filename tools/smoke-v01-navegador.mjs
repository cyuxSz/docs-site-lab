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

function crearRecolectorErrores(page, etiqueta, errores = []) {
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

export async function comprobarGrafo(page, viewport, baseUrl) {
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
        [...document.querySelectorAll('.rg-canvas canvas')].some((canvas) => {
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
      const canvases = [...document.querySelectorAll('.rg-canvas canvas')];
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

const RADIOS_RAMA = 'input[name="rg-rama-uuv"]';
const BOTON_GUARDADAS = 'button[aria-controls="rg-menu-vistas-uuv"]';
const MENU_GUARDADAS = '#rg-menu-vistas-uuv';

const vistaEnMenu = (page, nombre) =>
  page.locator(`${MENU_GUARDADAS} .rg-vistas-nombre`, { hasText: nombre });

// Marca cada indicador en `controles` solo después de ver el resultado en la interfaz.
export async function cambiarRamaYGuardar(page, nombre, controles = {}) {
  const otraRama = page.locator(`${RADIOS_RAMA}:not(:checked)`).first();
  const rama = await otraRama.getAttribute('value', { timeout: 10_000 });

  await page.locator(`${RADIOS_RAMA}[value="${rama}"]`).check();
  await page
    .locator(`${RADIOS_RAMA}[value="${rama}"]:checked`)
    .waitFor({ state: 'attached', timeout: 10_000 });
  // «Guardadas» solo existe con los datos de la rama elegida ya cargados.
  await page.locator(BOTON_GUARDADAS).waitFor({ state: 'visible', timeout: 10_000 });
  controles.ramaCambiada = true;

  await page.locator(BOTON_GUARDADAS).click();
  await page
    .locator(`${MENU_GUARDADAS} > button[role="menuitem"]`, { hasText: 'Guardar vista…' })
    .click();
  await page.locator(`${MENU_GUARDADAS} form input`).fill(nombre);
  await page.locator(`${MENU_GUARDADAS} form button[type="submit"]`).click();
  await vistaEnMenu(page, nombre).waitFor({ state: 'visible', timeout: 10_000 });
  controles.vistaGuardada = true;

  return controles;
}

export async function comprobarDosPestanas(context, baseUrl) {
  const tab1 = await context.newPage();
  const tab2 = await context.newPage();
  const errores = [];
  crearRecolectorErrores(tab1, 'pestaña-1', errores);
  crearRecolectorErrores(tab2, 'pestaña-2', errores);

  const nombre = `Smoke ${Date.now()}`;
  const controles = { ramaCambiada: false, vistaGuardada: false };
  const reflejada = { visible: false, sinRecarga: false };

  try {
    await Promise.all(
      [tab1, tab2].map((tab) =>
        tab.goto(obtenerUrlGrafo(baseUrl), {
          waitUntil: 'domcontentloaded',
          timeout: 20_000,
        }),
      ),
    );

    // El menú se abre antes de guardar: la vista debe aparecer en él sin recargar.
    await tab2.locator(BOTON_GUARDADAS).click({ timeout: 10_000 });
    await tab2.evaluate(() => {
      window.__smokeSinRecarga = true;
    });

    await cambiarRamaYGuardar(tab1, nombre, controles);

    await vistaEnMenu(tab2, nombre).waitFor({ state: 'visible', timeout: 5_000 });
    reflejada.visible = true;
    reflejada.sinRecarga = await tab2.evaluate(
      () => window.__smokeSinRecarga === true,
    );
  } catch (error) {
    errores.push(`[dos pestañas] ${error?.message ?? String(error)}`);
  } finally {
    await tab1.close().catch(() => {});
    await tab2.close().catch(() => {});
  }

  return {
    ok:
      controles.ramaCambiada &&
      controles.vistaGuardada &&
      reflejada.visible &&
      reflejada.sinRecarga &&
      errores.length === 0,
    ...controles,
    reflejada,
    errores,
  };
}

// Oscuro es la ausencia de data-theme, igual que en el botón de tema de Base.astro. `null` también lo quita.
const ponerTema = (page, valor) =>
  page.evaluate((v) => {
    if (v === null || v === 'dark') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = v;
  }, valor);

export async function comprobarPrint(page, nombreViewport) {
  const temas = {};
  const errores = [];
  let temaAnterior;

  try {
    temaAnterior = await page.evaluate(
      () => document.documentElement.dataset.theme ?? null,
    );
  } catch (error) {
    errores.push(`[print/${nombreViewport}/tema] ${error?.message ?? String(error)}`);
  }

  for (const tema of ['light', 'dark']) {
    try {
      await page.emulateMedia({
        media: 'print',
        colorScheme: tema,
      });
      await ponerTema(page, tema);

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
  if (temaAnterior !== undefined) {
    await ponerTema(page, temaAnterior).catch((error) => {
      errores.push(`[print/${nombreViewport}/tema] ${error?.message ?? String(error)}`);
    });
  }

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
      // El sitio construido se sirve sin sesión: las vistas se guardan en la última cuenta comprobada (CLAVE_USUARIO).
      await context.addInitScript(() => localStorage.setItem('vtdocs-usuario', 'smoke'));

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
