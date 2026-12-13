// G5 · pulidos tras la revisión: criterio 11 (manifiesto que no se puede reescribir), abrir sin .drawio huérfano,
// árbol de procesos de draw.io al vencer el tiempo y nombres reservados de Windows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync, readdirSync } from "node:fs";
import { usarPortal, sinToken } from "./fixtures/g4b-portal.mjs";
import { montar, SLUG, F0, OPC, DRAWIO, SVG, disposicion } from "./fixtures/g5-portal.mjs";

const ctx = usarPortal("g5-pulidos-");
const win = process.platform === "win32";
const esRoot = typeof process.getuid === "function" && process.getuid() === 0;

// ---------- 1. criterio 11: el manifiesto no se puede reescribir tras aplicar ----------
test("subir con manifiesto que no se puede reescribir: aviso por stderr que lo nombra, fuente y svg nuevos por stdout, código 0", async (t) => {
  if (!win && esRoot) return t.skip("root ignora los permisos de carpeta");
  ctx.guardarArchivo();
  const e = montar(ctx);
  const drawio = ctx.archivo(join(SLUG, "placa.drawio"), DRAWIO);
  const svg = ctx.archivo(join(SLUG, "placa.svg"), SVG);
  const antes = JSON.stringify({ portal: ctx.portal, proyecto: "uuv", disciplina: "electronica", pagina: SLUG, fuente: F0, version: 7 });
  const man = ctx.archivo(join(SLUG, "placa.vanttec.json"), antes);
  // Windows: un archivo de solo lectura no se puede reemplazar por rename. Resto: carpeta sin escritura.
  const carpeta = join(ctx.dir, SLUG);
  if (win) chmodSync(man, 0o444);
  else chmodSync(carpeta, 0o555);
  let r;
  try {
    r = await ctx.ejecutar(["subir", drawio, "--svg", svg]);
  } finally {
    if (win) chmodSync(man, 0o666);
    else chmodSync(carpeta, 0o755);
  }
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(e.version, 8, "el diagrama sí se aplicó");
  assert.match(r.stderr, /placa\.vanttec\.json/, "el aviso nombra el manifiesto");
  assert.match(r.stderr, /Aviso/);
  assert.match(r.stdout, /^fuente: [0-9a-f-]{36}$/m);
  assert.match(r.stdout, /^svg: [0-9a-f-]{36}$/m);
  assert.equal(readFileSync(man, "utf8"), antes, "el manifiesto sigue como estaba");
  sinToken(r.stdout + r.stderr, "salida");
});

// ---------- 2. abrir: sin .drawio nuevo huérfano si falla el manifiesto ----------
async function fallaManifiesto(dir) {
  const { prepararEscritura } = await import("../tools/dibujo/manifiesto.mjs");
  const rutaMan = join(dir, "a.vanttec.json");
  const preparar = (ruta, datos) => {
    const e = prepararEscritura(ruta, datos);
    return ruta === rutaMan ? { ...e, confirmar: () => { throw new Error("EPERM simulado"); } } : e;
  };
  return { rutaMan, preparar };
}

test("guardarFuente: si falla la escritura del manifiesto se borra el .drawio recién escrito", async () => {
  const { guardarFuente } = await import("../tools/dibujo/manifiesto.mjs");
  const dir = join(ctx.dir, "unidad");
  mkdirSync(dir, { recursive: true });
  const rutaDrawio = join(dir, "a.drawio");
  const { rutaMan, preparar } = await fallaManifiesto(dir);
  assert.throws(() => guardarFuente(rutaDrawio, Buffer.from(DRAWIO), rutaMan, "{}\n", { preparar }), /manifiesto/i);
  assert.ok(!existsSync(rutaDrawio), "el .drawio nuevo se deshizo");
  assert.ok(!existsSync(rutaMan));
  assert.deepEqual(readdirSync(dir), [], "sin temporales");
});

test("guardarFuente: con un .drawio previo (--forzar) no se borra y el error dice que quedó el nuevo", async () => {
  const { guardarFuente } = await import("../tools/dibujo/manifiesto.mjs");
  const dir = join(ctx.dir, "unidad2");
  mkdirSync(dir, { recursive: true });
  const rutaDrawio = join(dir, "a.drawio");
  writeFileSync(rutaDrawio, "viejo");
  const { rutaMan, preparar } = await fallaManifiesto(dir);
  assert.throws(() => guardarFuente(rutaDrawio, Buffer.from(DRAWIO), rutaMan, "{}\n", { preparar }), /a\.vanttec\.json.*(nuevo|reemplaz)/is);
  assert.equal(readFileSync(rutaDrawio, "utf8"), DRAWIO);
});

test("abrir --forzar con manifiesto de solo lectura: error claro y código distinto de 0", async (t) => {
  if (!win) return t.skip("el rename sobre un archivo de solo lectura solo falla en Windows");
  ctx.guardarArchivo();
  montar(ctx);
  const man = ctx.archivo(join(SLUG, "placa.vanttec.json"), "{}");
  ctx.archivo(join(SLUG, "placa.drawio"), "viejo");
  chmodSync(man, 0o444);
  let r;
  try {
    r = await ctx.ejecutar(["abrir", SLUG, "--forzar", ...OPC]);
  } finally {
    chmodSync(man, 0o666);
  }
  assert.notEqual(r.codigo, 0);
  assert.match(r.stderr, /^Error: .*placa\.vanttec\.json/m);
  assert.doesNotMatch(r.stderr, /\n\s+at /);
});

// ---------- 3. el tiempo límite mata el árbol de procesos ----------
test("exportarSvg: al vencer el tiempo no queda vivo el proceso nieto de draw.io", async (t) => {
  if (!win) return t.skip("taskkill solo existe en Windows; en otras plataformas se usa kill como siempre");
  const { exportarSvg } = await import("../tools/dibujo/drawio.mjs");
  const dir = join(ctx.dir, "falsos");
  mkdirSync(dir, { recursive: true });
  const pidArchivo = join(dir, "nieto.pid");
  const guion = join(dir, "drawio-colgado.mjs");
  writeFileSync(
    guion,
    `import { spawn } from "node:child_process";\nimport { writeFileSync } from "node:fs";\n` +
      `const n = spawn(process.execPath, ["-e", "setTimeout(()=>{}, 60000)"], { stdio: "ignore", windowsHide: true, detached: true });\n` +
      `writeFileSync(${JSON.stringify(pidArchivo)}, String(n.pid));\nsetTimeout(() => {}, 60000);\n`,
  );
  let pid = 0;
  try {
    await assert.rejects(exportarSvg({ archivo: process.execPath, prefijo: [guion] }, join(dir, "e.drawio"), join(dir, "s.svg"), { env: process.env, tiempoMs: 2500 }), /tiempo/);
    assert.ok(existsSync(pidArchivo), "el nieto llegó a arrancar");
    pid = Number(readFileSync(pidArchivo, "utf8"));
    await new Promise((ok) => setTimeout(ok, 300));
    let vivo = true;
    try { process.kill(pid, 0); } catch { vivo = false; }
    assert.equal(vivo, false, "el nieto sigue vivo");
  } finally {
    if (pid) try { process.kill(pid); } catch { /* ya no existe */ }
  }
});

// ---------- 4. nombres reservados de Windows ----------
const RESERVADO = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
test("nombreDescarga: ningún nombre es un dispositivo reservado de Windows ni acaba en espacio o punto antes de la extensión", async () => {
  const { nombreDescarga } = await import("../tools/dibujo/rutas.mjs");
  const crudos = ["CON .drawio", "nul..drawio", "COM1 .drawio", "LPT9.drawio", "con.drawio", "Prn.DRAWIO", "AUX  .drawio", "lpt1...drawio", "Com9. .drawio", "NUL .x.drawio", "a .drawio", "a..drawio", " con.drawio", "CON\t.drawio", "COM1.txt.drawio", "con", "x.drawio.", "a. .drawio"];
  for (const crudo of crudos) {
    for (const d of [disposicion(crudo), `attachment; filename="${crudo}"`]) {
      const n = nombreDescarga(d, "placa-control");
      assert.match(n, /\.drawio$/i, crudo);
      const base = n.replace(/\.drawio$/i, "");
      assert.doesNotMatch(base, /[ .]$/, `${crudo} -> ${n}: acaba en espacio o punto`);
      assert.ok(!RESERVADO.test(base.split(".")[0].replace(/[ .]+$/, "")), `${crudo} -> ${n}: dispositivo reservado`);
      assert.ok(!RESERVADO.test(base.replace(/[ .]+$/, "")), `${crudo} -> ${n}`);
    }
  }
  for (const pagina of ["con", "nul", "com1", "lpt9", "aux", "prn"]) {
    const n = nombreDescarga(null, pagina);
    assert.ok(!RESERVADO.test(n.replace(/\.drawio$/i, "").split(".")[0]), `página ${pagina} -> ${n}`);
  }
});
