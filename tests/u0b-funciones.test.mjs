// Lote U0b · Test del inventario de funciones (tools/no-perdida/funciones.json),
// lógica pura de tools/no-perdida/capturas.mjs y cobertura de rutas vivas en base.json.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { comparar, snapshot } from "../tools/no-perdida.mjs";
import {
  ANCHOS,
  DEFAULT_OUT_DIR,
  DEFAULT_PW_DIR,
  TEMAS,
  VISTAS,
  VIVAS,
  nombreCaptura,
  origenCaptura,
  parseArgs,
  planCapturas,
  rutasVivas,
  sanearHtmlViva,
} from "../tools/no-perdida/capturas.mjs";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INVENTARIO_PATH = join(RAIZ, "tools", "no-perdida", "funciones.json");
const DIST_DIR = join(RAIZ, "dist");

export function verificarInventario({ inventario, raiz, distDir, idsRequeridos = [] }) {
  const errores = [];
  if (!Array.isArray(inventario) || inventario.length === 0) {
    errores.push("El inventario debe ser un arreglo no vacío");
    return errores;
  }

  const ids = new Set();
  for (const [idx, item] of inventario.entries()) {
    const pref = item?.id ? `[${item.id}]` : `[#${idx}]`;
    if (!item || typeof item !== "object") {
      errores.push(`${pref} entrada inválida`);
      continue;
    }
    if (typeof item.id !== "string" || !item.id.trim()) {
      errores.push(`${pref} falta id`);
    } else if (ids.has(item.id)) {
      errores.push(`${pref} id duplicado`);
    } else {
      ids.add(item.id);
    }

    if (typeof item.nombre !== "string" || !item.nombre.trim()) {
      errores.push(`${pref} falta nombre`);
    }

    if (typeof item.ubicacion !== "string") {
      errores.push(`${pref} falta ubicacion`);
    } else {
      const m = /^(.+):(\d+)$/.exec(item.ubicacion);
      if (!m) {
        errores.push(`${pref} ubicacion inválida: ${item.ubicacion}`);
      } else {
        const [, rel, lineaStr] = m;
        const linea = Number(lineaStr);
        const abs = join(raiz, rel);
        if (!existsSync(abs)) {
          errores.push(`${pref} no existe archivo de ubicacion: ${rel}`);
        } else {
          const lineas = readFileSync(abs, "utf8").split(/\r?\n/);
          if (!Number.isInteger(linea) || linea < 1 || linea > lineas.length) {
            errores.push(`${pref} línea fuera de rango en ${item.ubicacion} (1..${lineas.length})`);
          } else if (!lineas[linea - 1].trim()) {
            errores.push(`${pref} línea vacía en ${item.ubicacion}`);
          }
        }
      }
    }

    if (!Array.isArray(item.codigo) || item.codigo.length === 0) {
      errores.push(`${pref} codigo debe ser un arreglo no vacío`);
    } else {
      for (const c of item.codigo) {
        if (!c || typeof c.archivo !== "string" || typeof c.patron !== "string" || !c.patron) {
          errores.push(`${pref} entrada de codigo inválida`);
          continue;
        }
        const abs = join(raiz, c.archivo);
        if (!existsSync(abs)) {
          errores.push(`${pref} no existe archivo de codigo: ${c.archivo}`);
          continue;
        }
        const txt = readFileSync(abs, "utf8");
        if (!txt.includes(c.patron)) {
          errores.push(`${pref} patrón no encontrado en ${c.archivo}: ${c.patron}`);
        }
      }
    }

    if (item.dist !== undefined) {
      if (!Array.isArray(item.dist)) {
        errores.push(`${pref} dist debe ser un arreglo`);
      } else if (distDir && existsSync(distDir)) {
        for (const d of item.dist) {
          if (!d || typeof d.ruta !== "string" || typeof d.patron !== "string" || !d.patron) {
            errores.push(`${pref} entrada de dist inválida`);
            continue;
          }
          const abs = join(distDir, d.ruta);
          if (!existsSync(abs)) {
            errores.push(`${pref} no existe archivo en dist/: ${d.ruta}`);
            continue;
          }
          const txt = readFileSync(abs, "utf8");
          if (!txt.includes(d.patron)) {
            errores.push(`${pref} patrón no encontrado en dist/${d.ruta}: ${d.patron}`);
          }
        }
      }
    }
  }

  for (const reqId of idsRequeridos) {
    if (!ids.has(reqId)) {
      errores.push(`Falta la entrada requerida: ${reqId}`);
    }
  }

  return errores;
}

const IDS_REQUERIDOS = [
  "ultima-visita",
  "favoritos",
  "aviso-cambios",
  "rutas-paso-pagina",
  "rutas-paso-activo",
  "rutas-continuar",
  "tutoriales-reanudar",
  "limpieza-progreso-local",
  "atajos-navegacion-ayuda",
  "atajos-corchetes-enfoque",
  "busquedas-recientes",
  "leer-sin-conexion",
  "salir-conserva-preferencias",
  "kicad-fondo",
  "selector-rama",
  "editor-usar-la-mia",
  "editor-borradores",
  "grafo-vistas",
  "grafo-todo-el-sistema",
  "grafo-panorama",
  "grafo-mostrar",
  "grafo-guardadas",
  "grafo-mas",
  "grafo-leyenda",
  "grafo-recorrido-pasos",
];

test("inventario: tools/no-perdida/funciones.json tiene todas las entradas requeridas, ubicaciones válidas y patrones presentes en código", () => {
  assert.ok(existsSync(INVENTARIO_PATH), "falta tools/no-perdida/funciones.json");
  const inventario = JSON.parse(readFileSync(INVENTARIO_PATH, "utf8"));
  const errores = verificarInventario({ inventario, raiz: RAIZ, idsRequeridos: IDS_REQUERIDOS });
  assert.deepEqual(errores, []);
});

test("inventario (dist): cada dist[].patron aparece en su ruta cuando existe dist/", (t) => {
  if (!existsSync(DIST_DIR)) {
    t.skip("sin carpeta dist/");
    return;
  }
  const inventario = JSON.parse(readFileSync(INVENTARIO_PATH, "utf8"));
  const errores = verificarInventario({ inventario, raiz: RAIZ, distDir: DIST_DIR, idsRequeridos: IDS_REQUERIDOS });
  assert.deepEqual(errores, []);
});

test("inventario: detecta cuando falta una entrada requerida o un patrón desaparece de un archivo de prueba", () => {
  const tmp = mkdtempSync(join(tmpdir(), "u0b-inv-"));
  try {
    mkdirSync(join(tmp, "src"), { recursive: true });
    mkdirSync(join(tmp, "dist"), { recursive: true });
    writeFileSync(join(tmp, "src", "demo.ts"), "export function alpha() {}\nexport function beta() {}\n");
    writeFileSync(join(tmp, "dist", "index.html"), "<html><body><button>Panorama</button></body></html>");

    const baseInv = [
      {
        id: "fn-alpha",
        nombre: "Alpha",
        ubicacion: "src/demo.ts:1",
        codigo: [{ archivo: "src/demo.ts", patron: "export function alpha(" }],
        dist: [{ ruta: "index.html", patron: "Panorama" }],
      },
      {
        id: "fn-beta",
        nombre: "Beta",
        ubicacion: "src/demo.ts:2",
        codigo: [{ archivo: "src/demo.ts", patron: "export function beta(" }],
      },
    ];

    assert.deepEqual(
      verificarInventario({ inventario: baseInv, raiz: tmp, distDir: join(tmp, "dist"), idsRequeridos: ["fn-alpha", "fn-beta"] }),
      [],
    );

    // Quitar una entrada requerida falla.
    const sinEntrada = baseInv.filter((x) => x.id !== "fn-beta");
    const errEntrada = verificarInventario({ inventario: sinEntrada, raiz: tmp, distDir: join(tmp, "dist"), idsRequeridos: ["fn-alpha", "fn-beta"] });
    assert.ok(errEntrada.some((e) => e.includes("fn-beta")), `debió fallar al quitar entrada: ${errEntrada}`);

    // Quitar un patrón del archivo de código falla.
    writeFileSync(join(tmp, "src", "demo.ts"), "export function alpha() {}\n// quitado\n");
    const errPatron = verificarInventario({ inventario: baseInv, raiz: tmp, distDir: join(tmp, "dist"), idsRequeridos: ["fn-alpha", "fn-beta"] });
    assert.ok(errPatron.some((e) => e.includes("export function beta(")), `debió fallar al quitar patrón en código: ${errPatron}`);

    // Quitar un patrón de dist/ falla.
    writeFileSync(join(tmp, "src", "demo.ts"), "export function alpha() {}\nexport function beta() {}\n");
    writeFileSync(join(tmp, "dist", "index.html"), "<html><body></body></html>");
    const errDist = verificarInventario({ inventario: baseInv, raiz: tmp, distDir: join(tmp, "dist"), idsRequeridos: ["fn-alpha", "fn-beta"] });
    assert.ok(errDist.some((e) => e.includes("Panorama")), `debió fallar al quitar patrón en dist: ${errDist}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("capturas (lógica pura): 8 vistas × 2 anchos × 2 temas = 32 nombres <vista>-<ancho>-<tema>.png", () => {
  assert.equal(VISTAS.length, 8);
  assert.deepEqual(ANCHOS, [375, 1280]);
  assert.deepEqual(TEMAS, ["claro", "oscuro"]);
  const rutasVistas = VISTAS.map((v) => v.ruta);
  assert.ok(rutasVistas.includes("/"));
  assert.ok(rutasVistas.includes("/uuv/"));
  assert.ok(rutasVistas.includes("/uuv/grafo/"));
  assert.ok(rutasVistas.includes("/uuv/novedades/"));
  assert.ok(rutasVistas.some((r) => r.includes("/uuv/electronica/?p=")));

  const plan = planCapturas();
  assert.equal(plan.length, 32);
  const nombres = plan.map((x) => x.archivo);
  assert.equal(new Set(nombres).size, 32);
  assert.equal(nombreCaptura("portada", 375, "claro"), "portada-375-claro.png");
  assert.ok(nombres.includes("grafo-1280-oscuro.png"));

  const argsDef = parseArgs([]);
  assert.equal(argsDef.pw, DEFAULT_PW_DIR);
  assert.equal(argsDef.out, DEFAULT_OUT_DIR);

  const argsCustom = parseArgs(["--pw", "/tmp/pw", "--out", "/tmp/out", "--solo-vivas"]);
  assert.equal(argsCustom.pw, "/tmp/pw");
  assert.equal(argsCustom.out, "/tmp/out");
  assert.equal(argsCustom.soloVivas, true);
});

test("capturas (lógica pura): rutasVivas y sanearHtmlViva limpian datos de sesión", () => {
  const mapa = rutasVivas(VIVAS);
  const valores = Object.values(mapa);
  assert.ok(valores.includes("/uuv/"));
  assert.ok(valores.includes("/uuv/grafo/"));
  assert.ok(valores.includes("/uuv/rutas/"));
  assert.ok(valores.some((r) => /^\/uuv\/electronica\/\?p=.+/.test(r)));

  const html = `<!doctype html><html><body><span id="user">@usuario_prueba</span><span data-sin-conexion>Sin conexión</span><dd data-hw-autor>usuario</dd></body></html>`;
  const saneado = sanearHtmlViva(html);
  assert.ok(!saneado.includes("@usuario_prueba"), "no debe quedar el usuario de sesión en el HTML vivo");
  assert.ok(!saneado.includes("Sin conexión"), "no debe quedar aviso de sin conexión en el HTML vivo");
});

test("capturas: el helper se limita al mismo origen", () => {
  assert.equal(origenCaptura("http://localhost:8787/demo/", "http://localhost:8787"), "http://localhost:8787/demo/");
  for (const url of ["https://localhost:8787/", "http://localhost:8888/", "http://ejemplo.invalid/", "http://usuario@localhost:8787/"]) {
    assert.throws(() => origenCaptura(url, "http://localhost:8787"), /mismo origen/);
  }
});

test("vivas: la puerta pública detecta pérdida dinámica en HTML sintético", () => {
  const tmp = mkdtempSync(join(tmpdir(), "u0b-vivas-demo-"));
  try {
    const dist = join(tmp, "dist"), vivas = join(tmp, "vivas");
    mkdirSync(join(dist, "demo"), { recursive: true });
    mkdirSync(vivas);
    writeFileSync(join(dist, "demo", "index.html"), "<main><h1>Taller ficticio</h1></main>");
    writeFileSync(join(vivas, "rutas.json"), JSON.stringify({ "mesa.html": "/demo/?p=mesa" }));
    const f = join(vivas, "mesa.html");
    writeFileSync(f, "<main><h1>Mesa ficticia</h1><button>Panorama</button><p>Acceso de ejemplo</p></main>");
    const base = snapshot({ dist, vivas });
    assert.ok(base.rutas["/demo/?p=mesa"].controles.includes("boton:Panorama"));
    assert.equal(comparar({ base, dist, vivas }).total, 0);
    writeFileSync(f, "<main><h1>Mesa ficticia</h1><p>Acceso de ejemplo</p></main>");
    const r = comparar({ base, dist, vivas });
    assert.ok(r.rutas["/demo/?p=mesa"].controles.includes("boton:Panorama"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("puerta no-pérdida local con DOCS_UI_BASE explícito", (t) => {
  const rutaBase = process.env.DOCS_UI_BASE;
  if (!rutaBase) return t.skip("requiere un baseline compatible, no distribuido");
  const base = JSON.parse(readFileSync(rutaBase, "utf8"));
  const ignorar = JSON.parse(readFileSync(process.env.DOCS_UI_IGNORAR ?? join(RAIZ, "tools", "no-perdida", "ignorar.json"), "utf8"));
  assert.ok(Object.keys(base.rutas ?? {}).length, "el baseline local debe contener rutas");
  const res = comparar({ base, dist: process.env.DOCS_UI_DIST ?? DIST_DIR, vivas: process.env.DOCS_UI_VIVAS, ignorar });
  assert.equal(res.total, 0, "hay faltantes: usar la CLI local para ver el detalle privado");
});
