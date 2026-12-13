// G5 · draw.io Desktop y lanzadores de la CLI vanttec-dibujo (ver .factory/spec.md, criterios 8, 12 y 13).
// - Unidad: detectarDrawio, argsExportar y exportarSvg (tools/dibujo/drawio.mjs); comandoAbrir y entornoHijo (tools/dibujo/lanzar.mjs).
// - Extremo a extremo: `subir --pagina` sin --svg exporta el SVG con un draw.io FALSO (script .mjs en una carpeta temporal,
//   vía VANTTEC_DIBUJO_DRAWIO). En esta PC no hay draw.io Desktop y no se instala: nunca se ejecuta el real.
// Import dinámico: mientras el módulo no exista, fallan solo los tests que lo usan (ERR_MODULE_NOT_FOUND).
import { test } from "node:test";
import assert from "node:assert/strict";
import { join, win32, posix, dirname, basename, isAbsolute } from "node:path";
import { existsSync, readFileSync, chmodSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { usarPortal, responder, sinToken, TOKEN } from "./fixtures/g4b-portal.mjs";

const cargarDrawio = () => import("../tools/dibujo/drawio.mjs");
const cargarLanzar = () => import("../tools/dibujo/lanzar.mjs");

const ctx = usarPortal("g5-drawio-");

// ---------- unidad: detección ----------
const existeEn = (rutas) => (r) => rutas.includes(r);

test("detectarDrawio: VANTTEC_DIBUJO_DRAWIO=ninguno es «no instalado» aunque haya uno en PATH", async () => {
  const { detectarDrawio } = await cargarDrawio();
  const r = detectarDrawio({ plataforma: "linux", env: { PATH: "/usr/bin", VANTTEC_DIBUJO_DRAWIO: "ninguno" }, existe: existeEn(["/usr/bin/drawio"]) });
  assert.equal(r, null);
});

test("detectarDrawio: override con ruta absoluta a un ejecutable o a un .mjs (este se corre con el node actual)", async () => {
  const { detectarDrawio } = await cargarDrawio();
  const exe = "C:\\herramientas\\draw.io.exe";
  assert.deepEqual(detectarDrawio({ plataforma: "win32", env: { VANTTEC_DIBUJO_DRAWIO: exe }, existe: existeEn([exe]), execPath: "C:\\node\\node.exe" }), { archivo: exe, prefijo: [] });
  const guion = "/tmp/falso/drawio.mjs";
  assert.deepEqual(detectarDrawio({ plataforma: "linux", env: { VANTTEC_DIBUJO_DRAWIO: guion }, existe: existeEn([guion]), execPath: "/usr/bin/node" }), { archivo: "/usr/bin/node", prefijo: [guion] });
});

test("detectarDrawio: override relativo o inexistente es un error que nombra la variable (no se busca en otro sitio)", async () => {
  const { detectarDrawio } = await cargarDrawio();
  for (const valor of ["drawio", "./drawio.mjs", "/no/existe/drawio"]) {
    assert.throws(
      () => detectarDrawio({ plataforma: "linux", env: { PATH: "/usr/bin", VANTTEC_DIBUJO_DRAWIO: valor }, existe: existeEn(["/usr/bin/drawio"]) }),
      /VANTTEC_DIBUJO_DRAWIO/,
      valor,
    );
  }
});

test("detectarDrawio (Linux/macOS): busca drawio y draw.io en PATH, en orden; macOS además /Applications", async () => {
  const { detectarDrawio } = await cargarDrawio();
  const env = { PATH: "/opt/a:/opt/b" };
  assert.deepEqual(detectarDrawio({ plataforma: "linux", env, existe: existeEn(["/opt/b/drawio"]) }), { archivo: "/opt/b/drawio", prefijo: [] });
  assert.deepEqual(detectarDrawio({ plataforma: "linux", env, existe: existeEn(["/opt/a/draw.io", "/opt/b/drawio"]) }), { archivo: "/opt/a/draw.io", prefijo: [] }, "gana el primer directorio del PATH");
  assert.equal(detectarDrawio({ plataforma: "linux", env, existe: existeEn([]) }), null);
  assert.equal(detectarDrawio({ plataforma: "linux", env: { PATH: "relativo:" }, existe: existeEn(["relativo/drawio", "drawio"]) }), null, "las entradas no absolutas del PATH se ignoran");
  const mac = "/Applications/draw.io.app/Contents/MacOS/draw.io";
  assert.deepEqual(detectarDrawio({ plataforma: "darwin", env: { PATH: "/usr/bin", HOME: "/Users/ana" }, existe: existeEn([mac]) }), { archivo: mac, prefijo: [] });
  const macUsuario = posix.join("/Users/ana", "Applications", "draw.io.app", "Contents", "MacOS", "draw.io");
  assert.deepEqual(detectarDrawio({ plataforma: "darwin", env: { PATH: "/usr/bin", HOME: "/Users/ana" }, existe: existeEn([macUsuario]) }), { archivo: macUsuario, prefijo: [] });
});

test("detectarDrawio (Windows): PATH (sin distinguir mayúsculas en la clave) y rutas típicas de instalación", async () => {
  const { detectarDrawio } = await cargarDrawio();
  const enPath = win32.join("D:\\bin", "draw.io.exe");
  assert.deepEqual(detectarDrawio({ plataforma: "win32", env: { Path: "C:\\x;D:\\bin" }, existe: existeEn([enPath]) }), { archivo: enPath, prefijo: [] }, "la clave Path (no PATH) también vale");
  const tipicas = [
    ["ProgramFiles", "C:\\Program Files", win32.join("C:\\Program Files", "draw.io", "draw.io.exe")],
    ["ProgramFiles(x86)", "C:\\Program Files (x86)", win32.join("C:\\Program Files (x86)", "draw.io", "draw.io.exe")],
    ["LOCALAPPDATA", "C:\\Users\\ana\\AppData\\Local", win32.join("C:\\Users\\ana\\AppData\\Local", "Programs", "draw.io", "draw.io.exe")],
  ];
  for (const [clave, valor, ruta] of tipicas) {
    assert.deepEqual(detectarDrawio({ plataforma: "win32", env: { PATH: "C:\\x", [clave]: valor }, existe: existeEn([ruta]) }), { archivo: ruta, prefijo: [] }, clave);
    assert.deepEqual(detectarDrawio({ plataforma: "win32", env: { PATH: "C:\\x", [clave.toUpperCase()]: valor }, existe: existeEn([ruta]) }), { archivo: ruta, prefijo: [] }, `${clave} en mayúsculas`);
  }
  assert.equal(detectarDrawio({ plataforma: "win32", env: { PATH: "C:\\x", ProgramFiles: "relativo" }, existe: existeEn(["relativo\\draw.io\\draw.io.exe"]) }), null, "una variable no absoluta se ignora");
  assert.equal(detectarDrawio({ plataforma: "win32", env: {}, existe: existeEn([]) }), null);
});

test("argsExportar: exactamente -x -f svg -o <salida> <entrada>, y solo con rutas absolutas (nada que parezca una opción)", async () => {
  const { argsExportar } = await cargarDrawio();
  const entrada = join(ctx.dir, "mi placa & co.drawio");
  const salida = join(ctx.dir, "tmp", "mi placa & co.svg");
  assert.deepEqual(argsExportar(entrada, salida), ["-x", "-f", "svg", "-o", salida, entrada]);
  for (const [e, s] of [["placa.drawio", salida], [entrada, "placa.svg"], ["--help", salida], [entrada, "-o"]]) {
    assert.throws(() => argsExportar(e, s), undefined, `${e} ${s}`);
  }
});

// ---------- unidad: exportarSvg (lanzamiento sin shell y tiempo límite) ----------
test("exportarSvg: lanza <archivo> [...prefijo] -x -f svg -o <salida> <entrada> sin shell y resuelve cuando termina con código 0", async () => {
  const { exportarSvg } = await cargarDrawio();
  const guion = join(ctx.dir, "ok.mjs");
  writeFileSync(guion, 'import { writeFileSync } from "node:fs";\nconst a = process.argv.slice(2);\nwriteFileSync(a[a.indexOf("-o") + 1], JSON.stringify(a));\n');
  const entrada = ctx.archivo("mi placa & co.drawio", '<mxfile host="test"/>');
  const salida = join(ctx.dir, "salida.svg");
  await exportarSvg({ archivo: process.execPath, prefijo: [guion] }, entrada, salida, { env: process.env, tiempoMs: 15_000 });
  assert.deepEqual(JSON.parse(readFileSync(salida, "utf8")), ["-x", "-f", "svg", "-o", salida, entrada]);
});

test("exportarSvg: si draw.io no termina en tiempoMs, lo mata y rechaza con un error que nombra draw.io", async () => {
  const { exportarSvg } = await cargarDrawio();
  const guion = join(ctx.dir, "cuelga.mjs");
  const marca = join(ctx.dir, "cuelga.pid");
  writeFileSync(guion, 'import { writeFileSync } from "node:fs";\nwriteFileSync(process.env.G5_PID, String(process.pid));\nsetInterval(() => {}, 1000);\n');
  const entrada = ctx.archivo("placa.drawio", '<mxfile host="test"/>');
  const salida = join(ctx.dir, "salida.svg");
  const t0 = Date.now();
  await assert.rejects(
    exportarSvg({ archivo: process.execPath, prefijo: [guion] }, entrada, salida, { env: { ...process.env, G5_PID: marca }, tiempoMs: 2000 }),
    (e) => /draw\.io/i.test(e.message) && /tiempo|tard/i.test(e.message),
  );
  assert.ok(Date.now() - t0 < 10_000, "no espera más que el tiempo límite");
  assert.ok(existsSync(marca), "el proceso falso llegó a arrancar");
  const pid = Number(readFileSync(marca, "utf8"));
  let vivo = true;
  for (let i = 0; i < 60 && vivo; i++) {
    try { process.kill(pid, 0); } catch { vivo = false; }
    if (vivo) await new Promise((ok) => setTimeout(ok, 50));
  }
  assert.ok(!vivo, "el proceso de draw.io queda muerto");
});

// ---------- unidad: abrir con la app del sistema ----------
test("comandoAbrir: Windows explorer.exe (sin cmd ni start), macOS open, Linux xdg-open; la ruta es el único argumento", async () => {
  const { comandoAbrir } = await cargarLanzar();
  const rw = "C:\\trabajo\\placa & co.drawio";
  assert.deepEqual(comandoAbrir({ plataforma: "win32", env: { SystemRoot: "C:\\Windows" }, ruta: rw }), { archivo: win32.join("C:\\Windows", "explorer.exe"), args: [rw] });
  assert.deepEqual(comandoAbrir({ plataforma: "win32", env: { SYSTEMROOT: "C:\\Windows" }, ruta: rw }), { archivo: win32.join("C:\\Windows", "explorer.exe"), args: [rw] });
  assert.deepEqual(comandoAbrir({ plataforma: "win32", env: {}, ruta: rw }), { archivo: "explorer.exe", args: [rw] });
  assert.deepEqual(comandoAbrir({ plataforma: "darwin", env: {}, ruta: "/tmp/p.drawio" }), { archivo: "open", args: ["/tmp/p.drawio"] });
  assert.deepEqual(comandoAbrir({ plataforma: "linux", env: {}, ruta: "/tmp/p.drawio" }), { archivo: "xdg-open", args: ["/tmp/p.drawio"] });
});

test("comandoAbrir: VANTTEC_DIBUJO_ABRIR=ninguno no abre; un .mjs absoluto se corre con node; ruta relativa es un error", async () => {
  const { comandoAbrir } = await cargarLanzar();
  assert.equal(comandoAbrir({ plataforma: "linux", env: { VANTTEC_DIBUJO_ABRIR: "ninguno" }, ruta: "/tmp/p.drawio" }), null);
  assert.deepEqual(
    comandoAbrir({ plataforma: "linux", env: { VANTTEC_DIBUJO_ABRIR: "/tmp/abrir.mjs" }, ruta: "/tmp/p.drawio", execPath: "/usr/bin/node" }),
    { archivo: "/usr/bin/node", args: ["/tmp/abrir.mjs", "/tmp/p.drawio"] },
  );
  assert.deepEqual(comandoAbrir({ plataforma: "linux", env: { VANTTEC_DIBUJO_ABRIR: "/opt/abre" }, ruta: "/tmp/p.drawio" }), { archivo: "/opt/abre", args: ["/tmp/p.drawio"] });
  assert.throws(() => comandoAbrir({ plataforma: "linux", env: { VANTTEC_DIBUJO_ABRIR: "abre.mjs" }, ruta: "/tmp/p.drawio" }), /VANTTEC_DIBUJO_ABRIR/);
  for (const ruta of ["p.drawio", "-p.drawio", "--help"]) assert.throws(() => comandoAbrir({ plataforma: "linux", env: {}, ruta }), undefined, ruta);
});

test("entornoHijo: quita VANTTEC_DIBUJO_TOKEN (cualquier capitalización) y toda variable cuyo valor contenga un token", async () => {
  const { entornoHijo } = await cargarLanzar();
  const env = { PATH: "/usr/bin", VANTTEC_DIBUJO_TOKEN: TOKEN, vanttec_dibujo_token: TOKEN, OTRA: `x ${TOKEN} y`, NORMAL: "hola" };
  const hijo = entornoHijo(env);
  assert.deepEqual(hijo, { PATH: "/usr/bin", NORMAL: "hola" });
  assert.equal(env.VANTTEC_DIBUJO_TOKEN, TOKEN, "no muta el entorno original");
});

// ---------- extremo a extremo: subir --pagina exporta con draw.io ----------
const SLUG = "placa-control";
const F0 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const S0 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MD0 = "# Placa\n\n```diagrama\neditor: drawio\nfuente: " + F0 + "\nsvg: " + S0 + "\ntitulo: Placa\n```\n";
const DRAWIO = '<mxfile host="test"><diagram id="a" name="P">x</diagram></mxfile>\n';
const SVG_VIEJO = '<svg xmlns="http://www.w3.org/2000/svg" id="viejo"/>';
const SVG_EXPORTADO = '<svg xmlns="http://www.w3.org/2000/svg" id="exportado-por-drawio"/>';
const OPC = ["--proyecto", "uuv", "--disciplina", "electronica"];

function montarHw() {
  const e = { md: MD0, version: 7 };
  const pagina = () => ({ slug: SLUG, titulo: "Placa", md: e.md, autor: "ana", actualizado: "2026-11-27T10:00:00.000Z", version: e.version });
  ctx.atender = (req, res) => {
    if (req.method === "GET" && req.path === "/api/hardware") return responder(res, 200, { yo: "ana", editable: true, pagina: pagina() });
    if (req.method === "POST" && req.path === "/api/archivos") {
      const nombre = req.query.get("nombre");
      return responder(res, 201, { id: req.query.get("id"), nombre, tipo: nombre.slice(nombre.lastIndexOf(".") + 1) });
    }
    if (req.method === "POST" && req.path === "/api/hardware") {
      if (req.json?.version !== e.version) return responder(res, 409, { error: "La página cambió", codigo: "version", version: e.version });
      e.version++;
      return responder(res, 200, { pagina: pagina() });
    }
    responder(res, 404, { error: "No encontrado" });
  };
}

// draw.io falso: anota sus argumentos y su entorno en G5_LOG y escribe el SVG en la ruta de -o (según G5_MODO).
function drawioFalso() {
  const dir = join(ctx.dir, "falsos");
  mkdirSync(dir, { recursive: true });
  const guion = join(dir, "drawio-falso.mjs");
  writeFileSync(
    guion,
    [
      'import { appendFileSync, writeFileSync } from "node:fs";',
      "const args = process.argv.slice(2);",
      "appendFileSync(process.env.G5_LOG, JSON.stringify({ args, env: process.env }) + '\\n');",
      'if (process.env.G5_MODO === "falla") { process.stderr.write("fallo falso"); process.exit(3); }',
      'const i = args.indexOf("-o");',
      `if (process.env.G5_MODO !== "nada") writeFileSync(args[i + 1], process.env.G5_MODO === "basura" ? "esto no es un svg" : ${JSON.stringify(SVG_EXPORTADO)});`,
    ].join("\n"),
  );
  const log = join(dir, "drawio.log");
  return { guion, log, llamadas: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []) };
}

const subidas = () => ctx.peticiones.filter((p) => p.method === "POST" && p.path === "/api/archivos");

test("subir --pagina sin --svg con draw.io: exporta con -x -f svg -o, sube ese SVG y no toca el <base>.svg de al lado", async () => {
  montarHw();
  const f = drawioFalso();
  const drawio = ctx.archivo(join("trabajo", "mi placa & co.drawio"), DRAWIO);
  const vecino = ctx.archivo(join("trabajo", "mi placa & co.svg"), SVG_VIEJO);
  // Token por variable: así se comprueba que no llega al entorno del proceso lanzado.
  const r = await ctx.ejecutar(["subir", drawio, "--pagina", SLUG, "--reemplazar", F0, ...OPC], {
    env: { VANTTEC_DIBUJO_TOKEN: TOKEN, VANTTEC_DIBUJO_DRAWIO: f.guion, G5_LOG: f.log },
  });
  assert.equal(r.codigo, 0, r.stderr);
  const llamadas = f.llamadas();
  assert.equal(llamadas.length, 1, "draw.io se lanza una vez");
  const { args, env } = llamadas[0];
  assert.equal(args.length, 6);
  assert.deepEqual(args.slice(0, 4), ["-x", "-f", "svg", "-o"]);
  assert.equal(args[5], drawio, "la entrada es la ruta absoluta del .drawio, intacta (sin shell: espacios y & llegan tal cual)");
  assert.ok(isAbsolute(args[4]) && args[4].endsWith(".svg"), "la salida es una ruta absoluta .svg");
  assert.notEqual(args[4], vecino, "no exporta encima del <base>.svg del usuario");
  assert.equal(readFileSync(vecino, "utf8"), SVG_VIEJO, "el <base>.svg de al lado sigue igual");
  assert.ok(!existsSync(args[4]), "el SVG temporal se borra al terminar");
  sinToken(JSON.stringify(args), "argv de draw.io");
  sinToken(JSON.stringify(env), "entorno de draw.io");
  assert.equal(subidas().length, 2);
  assert.equal(subidas()[1].body.toString("utf8"), SVG_EXPORTADO, "sube el SVG exportado, no el vecino");
  assert.equal(subidas()[1].query.get("nombre"), "mi-placa-co.svg", "el nombre subido es <base del .drawio>.svg saneado, no el del temporal");
  assert.deepEqual(readdirSync(join(ctx.dir, "trabajo")).sort(), ["mi placa & co.drawio", "mi placa & co.svg"], "no deja nada nuevo junto al .drawio");
});

test("con --svg explícito no se lanza draw.io aunque esté", async () => {
  ctx.guardarArchivo();
  montarHw();
  const f = drawioFalso();
  const drawio = ctx.archivo("placa.drawio", DRAWIO);
  const svg = ctx.archivo(join("otra", "dibujo.svg"), SVG_VIEJO);
  const r = await ctx.ejecutar(["subir", drawio, "--svg", svg, "--pagina", SLUG, ...OPC], { env: { VANTTEC_DIBUJO_DRAWIO: f.guion, G5_LOG: f.log } });
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(f.llamadas().length, 0);
  assert.equal(subidas()[1].body.toString("utf8"), SVG_VIEJO);
});

test("si draw.io falla, no deja salida o deja algo que no es SVG: error claro y ninguna petición al portal", async () => {
  ctx.guardarArchivo();
  montarHw();
  const f = drawioFalso();
  const drawio = ctx.archivo("placa.drawio", DRAWIO);
  for (const [modo, esperado] of [["falla", /draw\.io/i], ["nada", /draw\.io/i], ["basura", /contenido/i]]) {
    ctx.peticiones = [];
    const r = await ctx.ejecutar(["subir", drawio, "--pagina", SLUG, ...OPC], { env: { VANTTEC_DIBUJO_DRAWIO: f.guion, G5_LOG: f.log, G5_MODO: modo } });
    assert.notEqual(r.codigo, 0, modo);
    assert.match(r.stderr, /^Error: /m, modo);
    assert.match(r.stderr, esperado, `${modo}: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /\n\s+at /, `${modo}: sin traza de pila`);
    assert.equal(ctx.peticiones.length, 0, `${modo}: la exportación va antes de cualquier petición`);
    const ultima = f.llamadas().at(-1);
    assert.ok(ultima, `${modo}: draw.io se llegó a lanzar`);
    assert.ok(!existsSync(ultima.args[4]), `${modo}: el temporal se borra también cuando falla`);
  }
});

test("sin draw.io y sin --svg ni <base>.svg: el error pide --svg y nombra draw.io Desktop, sin red", async () => {
  ctx.guardarArchivo();
  montarHw();
  const drawio = ctx.archivo("solo.drawio", DRAWIO);
  const r = await ctx.ejecutar(["subir", drawio, "--pagina", SLUG, ...OPC]);
  assert.notEqual(r.codigo, 0);
  assert.match(r.stderr, /--svg/);
  assert.match(r.stderr, /draw\.io Desktop/);
  assert.doesNotMatch(r.stderr, /llegará más adelante/, "el mensaje de G4b ya no aplica");
  assert.equal(ctx.peticiones.length, 0);
});

test("VANTTEC_DIBUJO_DRAWIO a un archivo que no existe: error que nombra la variable, sin red", async () => {
  ctx.guardarArchivo();
  montarHw();
  const drawio = ctx.archivo("placa.drawio", DRAWIO);
  const r = await ctx.ejecutar(["subir", drawio, "--pagina", SLUG, ...OPC], { env: { VANTTEC_DIBUJO_DRAWIO: join(ctx.dir, "no-hay", "drawio.mjs") } });
  assert.notEqual(r.codigo, 0);
  assert.match(r.stderr, /VANTTEC_DIBUJO_DRAWIO/);
  assert.equal(ctx.peticiones.length, 0);
});

test("subir sin --pagina nunca lanza draw.io", async () => {
  ctx.guardarArchivo();
  montarHw();
  const f = drawioFalso();
  const drawio = ctx.archivo("placa.drawio", DRAWIO);
  const r = await ctx.ejecutar(["subir", drawio, ...OPC], { env: { VANTTEC_DIBUJO_DRAWIO: f.guion, G5_LOG: f.log } });
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(f.llamadas().length, 0);
  assert.equal(subidas().length, 1);
});

test("detección real por PATH: un `drawio` ejecutable en una carpeta del PATH se usa sin override", { skip: process.platform === "win32" && "en Windows un .cmd no se puede lanzar sin shell; la detección por PATH se cubre en unidad" }, async () => {
  ctx.guardarArchivo();
  montarHw();
  const f = drawioFalso();
  const bin = join(ctx.dir, "bin");
  mkdirSync(bin, { recursive: true });
  const exe = join(bin, "drawio");
  writeFileSync(exe, `#!${process.execPath}\nimport(${JSON.stringify(pathToFileURL(f.guion).href)});\n`);
  chmodSync(exe, 0o755);
  const drawio = ctx.archivo("placa.drawio", DRAWIO);
  const env = { PATH: `${bin}${posix.delimiter}${dirname(process.execPath)}`, G5_LOG: f.log };
  delete env.VANTTEC_DIBUJO_DRAWIO;
  const r = await ctx.ejecutar(["subir", drawio, "--pagina", SLUG, ...OPC], { env: { ...env, VANTTEC_DIBUJO_DRAWIO: "" } });
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(f.llamadas().length, 1);
  assert.equal(basename(f.llamadas()[0].args[5]), "placa.drawio");
});
