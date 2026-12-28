#!/usr/bin/env node
// Capturas de línea base (32 PNG: 8 vistas × 2 anchos × 2 temas) y páginas vivas renderizadas (U0b).
// Reutiliza la sesión local de comun.mjs (--pw DIR). Este módulo no arranca Playwright al importarse.
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";

export const DEFAULT_PW_DIR = join("tools", "no-perdida", "local", "pw");
export const DEFAULT_OUT_DIR = join("tools", "no-perdida", "salida");
export const DEFAULT_VIVAS_DIR = join("tools", "no-perdida", "local", "vivas");

export const ANCHOS = [375, 1280];
export const TEMAS = ["claro", "oscuro"];

export const VISTAS = [
  { id: "portada", nombre: "Portada", ruta: "/" },
  { id: "portada-uuv", nombre: "Portada de UUV", ruta: "/uuv/" },
  { id: "wiki", nombre: "Página de wiki", ruta: "/uuv/quickstart/" },
  { id: "grafo", nombre: "Grafo", ruta: "/uuv/grafo/", esperar: "grafo" },
  { id: "novedades", nombre: "Novedades", ruta: "/uuv/novedades/" },
  { id: "editor", nombre: "Editor de hardware", ruta: "/uuv/electronica/?p=bom", esperar: "editor" },
  { id: "hardware", nombre: "Hardware ?p=", ruta: "/uuv/electronica/?p=bom", esperar: "hardware" },
  { id: "cuenta", nombre: "Ajustes / cuenta", ruta: "/auth/dispositivos/" },
];

export const VIVAS = [
  { archivo: "uuv-portada.html", ruta: "/uuv/" },
  { archivo: "uuv-rutas.html", ruta: "/uuv/rutas/", esperar: "rutas" },
  { archivo: "uuv-grafo.html", ruta: "/uuv/grafo/", esperar: "grafo" },
  { archivo: "uuv-electronica-bom.html", ruta: "/uuv/electronica/?p=bom", esperar: "hardware" },
];

export function nombreCaptura(vistaId, ancho, tema) {
  return `${vistaId}-${ancho}-${tema}.png`;
}

export function planCapturas(vistas = VISTAS, anchos = ANCHOS, temas = TEMAS) {
  const plan = [];
  for (const vista of vistas) {
    for (const ancho of anchos) {
      for (const tema of temas) {
        plan.push({
          vista,
          ancho,
          tema,
          archivo: nombreCaptura(vista.id, ancho, tema),
        });
      }
    }
  }
  return plan;
}

export function rutasVivas(vivas = VIVAS) {
  const mapa = {};
  for (const v of vivas) {
    mapa[v.archivo] = v.ruta;
  }
  return mapa;
}

// Quita algunos estados volátiles. El HTML sigue siendo privado y no debe versionarse.
export function sanearHtmlViva(html) {
  const dom = new JSDOM(String(html ?? ""));
  const doc = dom.window.document;
  const userEl = doc.getElementById("user");
  if (userEl) userEl.textContent = "";
  for (const sel of ["[data-salir-aviso]", "[data-sin-conexion]"]) {
    for (const el of doc.querySelectorAll(sel)) el.textContent = "";
  }
  for (const el of doc.querySelectorAll("[data-hw-autor]")) {
    if (el.textContent?.trim()) el.textContent = "—";
  }
  return "<!doctype html>\n" + doc.documentElement.outerHTML + "\n";
}

export function parseArgs(argv) {
  const opts = {
    pw: DEFAULT_PW_DIR,
    out: DEFAULT_OUT_DIR,
    vivas: DEFAULT_VIVAS_DIR,
    base: null,
    soloVivas: false,
    soloPng: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--solo-vivas") {
      opts.soloVivas = true;
    } else if (a === "--solo-png") {
      opts.soloPng = true;
    } else if (a === "--pw" || a === "--out" || a === "--vivas" || a === "--base") {
      if (i + 1 >= argv.length) throw new Error(`Falta valor para ${a}`);
      opts[a.slice(2)] = argv[++i];
    } else {
      throw new Error(`Argumento desconocido: ${a}`);
    }
  }
  return opts;
}

async function esperarVista(page, tipo) {
  if (tipo === "grafo") {
    await page.locator(".rg").scrollIntoViewIfNeeded().catch(() => {});
    await page.waitForSelector(".rg-toolbar .rg-leyenda-btn", { state: "visible", timeout: 20000 });
    await page.waitForSelector(".rg-canvas canvas", { timeout: 20000 });
    await page.waitForFunction(() => !document.querySelector(".rg-msg"), null, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(800);
    return;
  }
  if (tipo === "hardware" || tipo === "editor") {
    await page.waitForSelector("[data-hw-pagina]:not([hidden]), [data-hw-vacio]:not([hidden])", { timeout: 15000 });
    const vacio = await page.locator("[data-hw-inicializar]:visible").count();
    if (vacio > 0) throw new Error("Hardware sin datos: las capturas no inicializan páginas.");
    await page.waitForFunction(
      () => (document.querySelector("[data-hw-lectura]")?.childElementCount ?? 0) > 0, // al pintar siempre lleva al menos el título
      null,
      { timeout: 15000 },
    );
    if (tipo === "editor") {
      await page.waitForSelector("[data-hw-editar]:visible", { timeout: 15000 });
      await page.click("[data-hw-editar]");
      await page.waitForSelector("[data-hw-editor]:visible", { timeout: 15000 });
      await page.waitForFunction(
        () => {
          const prose = document.querySelector("[data-hw-visual] .ProseMirror");
          const md = document.querySelector("#hw-md");
          const cargando = document.querySelector("[data-hw-cargando-visual]");
          const visualListo = prose && (!cargando || cargando.hasAttribute("hidden"));
          const mdListo = md && md.offsetParent !== null;
          return Boolean(visualListo || mdListo);
        },
        null,
        { timeout: 20000 },
      );
      await page.waitForTimeout(400);
    }
    return;
  }
  if (tipo === "rutas") {
    await page.waitForSelector(".rutas-panel:not([hidden])", { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(200);
    return;
  }
  await page.waitForTimeout(300);
}

async function verificarPaginaViva(page, ruta) {
  const titulo = await page.title();
  const texto = await page.evaluate(() => (document.body?.innerText ?? "").trim());
  const avisoSinRed = await page.evaluate(() => (document.querySelector("[data-sin-conexion]")?.textContent ?? "").trim());
  if (/Sin conexión/i.test(titulo) || /Sin conexión/i.test(avisoSinRed)) {
    throw new Error(`Página mostró «Sin conexión» en ${ruta}`);
  }
  if (texto.length === 0) {
    throw new Error(`Página en blanco en ${ruta}`);
  }
}

async function cargarComun(pwDir) {
  const absPw = resolve(pwDir);
  const prev = process.cwd();
  process.chdir(absPw);
  try {
    return await import(pathToFileURL(join(absPw, "comun.mjs")).href);
  } finally {
    process.chdir(prev);
  }
}

export function origenCaptura(origen, configurado) {
  const url = new URL(origen);
  if (url.origin !== new URL(configurado).origin || url.username || url.password) {
    throw new Error("Usa un helper de sesión configurado para el mismo origen de captura.");
  }
  return url.href;
}

async function abrirContexto(comun, browser, { ancho, tema }) {
  const ctx = await comun.nuevoCtx(browser, {
    viewport: { width: ancho, height: 800 },
    colorScheme: tema === "claro" ? "light" : "dark",
  });
  await ctx.addInitScript((t) => {
    try {
      localStorage.setItem("tema", t === "claro" ? "light" : "dark");
    } catch {}
  }, tema);
  return ctx;
}

export async function ejecutarCapturas(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const outDir = resolve(opts.out);
  const vivasDir = resolve(opts.vivas);
  const comun = await cargarComun(opts.pw);
  const baseUrl = origenCaptura(opts.base ?? comun.BASE, comun.BASE);

  const browser = await comun.chromium.launch();
  const hechas = [];
  const fallidas = [];
  const vivasOk = [];
  const vivasFail = [];

  try {
    if (!opts.soloVivas) {
      mkdirSync(outDir, { recursive: true });
      const plan = planCapturas();
      for (const item of plan) {
        const ctx = await abrirContexto(comun, browser, { ancho: item.ancho, tema: item.tema });
        const page = await ctx.newPage();
        try {
          const url = new URL(item.vista.ruta, baseUrl).href;
          const res = await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
          if (!res || res.status() >= 400) {
            throw new Error(`HTTP ${res ? res.status() : "sin respuesta"} en ${item.vista.ruta}`);
          }
          await esperarVista(page, item.vista.esperar);
          await verificarPaginaViva(page, item.vista.ruta);
          await page.screenshot({ path: join(outDir, item.archivo), fullPage: true });
          hechas.push(item.archivo);
        } catch (err) {
          fallidas.push({ archivo: item.archivo, motivo: err?.message ?? String(err) });
        } finally {
          await ctx.close();
        }
      }
    }

    if (!opts.soloPng) {
      mkdirSync(vivasDir, { recursive: true });
      const rutasGuardadas = {};
      for (const v of VIVAS) {
        const ctx = await abrirContexto(comun, browser, { ancho: 1280, tema: "oscuro" });
        const page = await ctx.newPage();
        try {
          const url = new URL(v.ruta, baseUrl).href;
          const res = await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
          if (!res || res.status() >= 400) {
            throw new Error(`HTTP ${res ? res.status() : "sin respuesta"} en ${v.ruta}`);
          }
          await esperarVista(page, v.esperar);
          await verificarPaginaViva(page, v.ruta);
          const outer = await page.evaluate(() => document.documentElement.outerHTML);
          const limpio = sanearHtmlViva(outer);
          writeFileSync(join(vivasDir, v.archivo), limpio, "utf8");
          rutasGuardadas[v.archivo] = v.ruta;
          vivasOk.push(v.archivo);
        } catch (err) {
          vivasFail.push({ archivo: v.archivo, motivo: err?.message ?? String(err) });
        } finally {
          await ctx.close();
        }
      }
      if (Object.keys(rutasGuardadas).length > 0) {
        writeFileSync(join(vivasDir, "rutas.json"), JSON.stringify(rutasGuardadas, null, 2) + "\n", "utf8");
      }
    }
  } finally {
    await browser.close();
  }

  if (!opts.soloVivas) {
    console.log(`Capturas: ${hechas.length}/${hechas.length + fallidas.length} hechas en ${outDir}`);
    if (fallidas.length > 0) {
      console.log("Fallidas:");
      for (const f of fallidas) console.log(`  - ${f.archivo}: ${f.motivo}`);
    }
  }
  if (!opts.soloPng) {
    console.log(`Vivas: ${vivasOk.length}/${vivasOk.length + vivasFail.length} guardadas en ${vivasDir}`);
    if (vivasFail.length > 0) {
      console.log("Vivas fallidas:");
      for (const f of vivasFail) console.log(`  - ${f.archivo}: ${f.motivo}`);
    }
  }

  if (fallidas.length > 0 || vivasFail.length > 0) {
    process.exitCode = 1;
  }
}

const esPrincipal = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (esPrincipal) {
  await ejecutarCapturas();
}
