// G5 · `abrir <página>` de la CLI vanttec-dibujo (ver .factory/spec.md, criterios 4 a 8).
// Portal falso en proceso (tests/fixtures/g5-portal.mjs). Nunca se abre una app real: por omisión el arnés pone
// VANTTEC_DIBUJO_ABRIR=ninguno y, cuando hace falta comprobar el lanzamiento, se usa un script .mjs falso que anota
// sus argumentos y su entorno. Cada ejecución comprueba que el token no sale por stdout ni stderr.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { join, dirname, isAbsolute } from "node:path";
import { tmpdir } from "node:os";
import { existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, realpathSync, readdirSync } from "node:fs";
import { usarPortal, sinToken, TOKEN } from "./fixtures/g4b-portal.mjs";
import { montar, de, bloque, archivosEn, disposicion, SLUG, F0, S0, F1, S1, F2, S2, OPC, DRAWIO, SVG, CLAVES_MANIFIESTO } from "./fixtures/g5-portal.mjs";

const ctx = usarPortal("g5-abrir-");

const MB = 1024 * 1024;
const descargas = () => de(ctx, "GET", "/api/archivos");
const lecturas = () => de(ctx, "GET", "/api/hardware");
const manifiesto = (ruta) => JSON.parse(readFileSync(ruta, "utf8"));
const destino = (...partes) => join(ctx.dir, ...partes);

function falla(r, caso, patron) {
  assert.notEqual(r.codigo, 0, caso);
  assert.match(r.stderr, /^Error: /m, `${caso}: ${r.stderr}`);
  assert.doesNotMatch(r.stderr, /\n\s+at /, `${caso}: sin traza de pila`);
  if (patron) assert.match(r.stderr, patron, `${caso}: ${r.stderr}`);
}

// ---------- 4/5/7. camino feliz ----------
test("abrir: lee la página (3 claves), baja la fuente con exactamente proyecto e id, y escribe <página>/<nombre>.drawio y su manifiesto", async () => {
  ctx.guardarArchivo();
  montar(ctx);
  const r = await ctx.ejecutar(["abrir", SLUG, ...OPC]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(ctx.peticiones.length, 2, "una lectura de la página y una descarga");
  const [g, d] = ctx.peticiones;
  assert.equal(g.method, "GET");
  assert.equal(g.path, "/api/hardware");
  assert.deepEqual([...g.query.keys()].sort(), ["disciplina", "pagina", "proyecto"]);
  assert.equal(g.query.get("pagina"), SLUG);
  assert.equal(d.method, "GET");
  assert.equal(d.path, "/api/archivos");
  assert.deepEqual([...d.query.keys()].sort(), ["id", "proyecto"], "la única forma de descarga de la lista blanca: proyecto e id");
  assert.equal(d.query.get("proyecto"), "uuv");
  assert.equal(d.query.get("id"), F0);
  assert.equal(d.headers.authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(archivosEn(ctx.dir), [`${SLUG}/placa.drawio`, `${SLUG}/placa.vanttec.json`], "solo el .drawio y su manifiesto");
  assert.deepEqual(readFileSync(destino(SLUG, "placa.drawio")), Buffer.from(DRAWIO));
  const crudo = readFileSync(destino(SLUG, "placa.vanttec.json"), "utf8");
  sinToken(crudo, "manifiesto");
  const m = JSON.parse(crudo);
  assert.deepEqual(Object.keys(m).sort(), CLAVES_MANIFIESTO, "exactamente portal, proyecto, disciplina, pagina, fuente y version");
  assert.deepEqual(m, { portal: ctx.portal, proyecto: "uuv", disciplina: "electronica", pagina: SLUG, fuente: F0, version: 7 });
  assert.ok(r.stdout.includes("placa.drawio"), "dice dónde quedó el archivo");
});

test("abrir con VANTTEC_DIBUJO_TOKEN: el manifiesto tampoco lleva el token y el portal es el de la sesión", async () => {
  montar(ctx);
  const r = await ctx.ejecutar(["abrir", SLUG, ...OPC], { env: { VANTTEC_DIBUJO_TOKEN: TOKEN } });
  assert.equal(r.codigo, 0, r.stderr);
  const crudo = readFileSync(destino(SLUG, "placa.vanttec.json"), "utf8");
  sinToken(crudo, "manifiesto");
  assert.equal(JSON.parse(crudo).portal, ctx.portal);
  assert.ok(!/token|authorization|bearer/i.test(crudo));
});

test("abrir: el archivo se guarda byte a byte aunque pase de 4096 bytes y no sea UTF-8 válido", async () => {
  ctx.guardarArchivo();
  const datos = Buffer.concat([Buffer.from('<mxfile host="test"><diagram>'), Buffer.from([0xff, 0xfe, 0x00, 0xc3, 0x28, 0x0d, 0x0a]), Buffer.alloc(300_000, 0x41), Buffer.from([0x80, 0x00, 0xff])]);
  montar(ctx, { archivos: { [F0]: { nombre: "placa.drawio", datos } } });
  const r = await ctx.ejecutar(["abrir", SLUG, ...OPC]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.ok(readFileSync(destino(SLUG, "placa.drawio")).equals(datos), "bytes idénticos");
});

// ---------- 4. qué bloque ----------
const MD_DOS = `# Placa\n\n${bloque(F0, S0, "Principal")}\n${bloque(F1, S1, "Fuente de poder")}\n${bloque(F2, S2, "Boceto", "excalidraw")}`;
const DOS = () => ({
  [F0]: { nombre: "principal.drawio", datos: Buffer.from(DRAWIO) },
  [F1]: { nombre: "poder.drawio", datos: Buffer.from(DRAWIO.replace(">x<", ">poder<")) },
  [F2]: { nombre: "boceto.excalidraw", datos: Buffer.from('{"type":"excalidraw"}') },
});

test("abrir: una página con varios diagramas de draw.io exige --fuente y enumera las fuentes, sin bajar nada", async () => {
  ctx.guardarArchivo();
  montar(ctx, { md: MD_DOS, archivos: DOS() });
  const r = await ctx.ejecutar(["abrir", SLUG, ...OPC]);
  falla(r, "varios", /--fuente/);
  assert.ok(r.stderr.includes(F0) && r.stderr.includes(F1), "da los UUID entre los que elegir");
  assert.ok(!r.stderr.includes(F2), "el de Excalidraw no es candidato");
  assert.equal(descargas().length, 0);
  assert.deepEqual(archivosEn(ctx.dir), []);
});

test("abrir --fuente elige ese diagrama de draw.io; un solo draw.io junto a uno de Excalidraw no necesita --fuente", async () => {
  ctx.guardarArchivo();
  montar(ctx, { md: MD_DOS, archivos: DOS() });
  const r = await ctx.ejecutar(["abrir", SLUG, "--fuente", F1, ...OPC]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(descargas().length, 1);
  assert.equal(descargas()[0].query.get("id"), F1);
  assert.deepEqual(archivosEn(ctx.dir), [`${SLUG}/poder.drawio`, `${SLUG}/poder.vanttec.json`]);
  assert.equal(manifiesto(destino(SLUG, "poder.vanttec.json")).fuente, F1);

  ctx.peticiones = [];
  montar(ctx, { md: `# P\n\n${bloque(F2, S2, "Boceto", "excalidraw")}\n${bloque(F0, S0)}`, archivos: DOS() });
  const r2 = await ctx.ejecutar(["abrir", SLUG, ...OPC]);
  assert.equal(r2.codigo, 0, r2.stderr);
  assert.equal(descargas()[0].query.get("id"), F0);
});

test("abrir: sin diagramas de draw.io, o con --fuente que no es un draw.io de la página: error claro, sin bajar nada", async () => {
  ctx.guardarArchivo();
  const casos = [
    ["sin bloques", "# Solo texto\n", [], /draw\.io/i],
    ["solo excalidraw", `# P\n\n${bloque(F2, S2, "Boceto", "excalidraw")}`, [], /draw\.io/i],
    ["fuente ajena", MD_DOS, ["--fuente", "99999999-9999-4999-8999-999999999999"], /--fuente|fuente/i],
    ["fuente de excalidraw", MD_DOS, ["--fuente", F2], /draw\.io/i],
    ["bloque citado", "# P\n\n> " + bloque(F0, S0).split("\n").join("\n> ") + "\n", [], /draw\.io/i],
  ];
  for (const [caso, md, extra, patron] of casos) {
    ctx.peticiones = [];
    montar(ctx, { md, archivos: DOS() });
    const r = await ctx.ejecutar(["abrir", SLUG, ...extra, ...OPC]);
    falla(r, caso, patron);
    assert.equal(descargas().length, 0, caso);
    assert.deepEqual(archivosEn(ctx.dir), [], caso);
  }
});

test("abrir: argumentos que faltan o no valen, token en argv y sin sesión: error sin red y sin escribir", async () => {
  montar(ctx);
  const sin = await ctx.ejecutar(["abrir", SLUG, ...OPC]);
  falla(sin, "sin sesión", /entrar/);
  ctx.guardarArchivo();
  const casos = [
    ["abrir"],
    ["abrir", ...OPC],
    ["abrir", SLUG],
    ["abrir", SLUG, "--proyecto", "uuv"],
    ["abrir", SLUG, "otra", ...OPC],
    ["abrir", "Placa_Control", ...OPC],
    ["abrir", "../placa", ...OPC],
    ["abrir", SLUG, ...OPC, "--fuente", F0.toUpperCase()],
    ["abrir", SLUG, ...OPC, "--fuente", "no-es-uuid"],
    ["abrir", SLUG, ...OPC, "--fuente"],
    ["abrir", SLUG, ...OPC, "--carpeta"],
    ["abrir", SLUG, ...OPC, "--svg", "x.svg"],
    ["abrir", SLUG, ...OPC, "--fuente", TOKEN],
  ];
  for (const args of casos) {
    const r = await ctx.ejecutar(args);
    falla(r, args.join(" ").replace(TOKEN, "<token>"));
    assert.doesNotMatch(r.stderr, /Comando desconocido/, "abrir es un comando conocido");
  }
  assert.equal(ctx.peticiones.length, 0);
  assert.deepEqual(archivosEn(ctx.dir), []);
});

// ---------- 5. descarga: errores, tope y contenido ----------
test("abrir: errores del portal al leer la página o al bajar la fuente; nada queda escrito", async () => {
  ctx.guardarArchivo();
  const casos = [
    ["página 404", { alPagina: () => [404, { error: "Página no encontrada" }] }, /no existe/],
    ["página 401", { alPagina: () => [401, { error: "x" }] }, /entrar/],
    ["archivo 404", { alArchivo: () => [404, { error: "Archivo no encontrado" }] }, /fuente|archivo/i],
    ["archivo 401", { alArchivo: () => [401, { error: "x" }] }, /entrar/],
    ["archivo 403 alcance", { alArchivo: () => [403, { error: "Este token no permite esta operación", codigo: "alcance" }] }, /no permite/],
    ["archivo 500", { alArchivo: () => [500, { error: "x" }] }, /500/],
    ["archivo cortado", { alArchivo: (_q, res) => (res.destroy(), true) }, /conectar|conexión|descarg/i],
  ];
  for (const [caso, opciones, patron] of casos) {
    montar(ctx, opciones);
    const r = await ctx.ejecutar(["abrir", SLUG, ...OPC]);
    falla(r, caso, patron);
    assert.deepEqual(archivosEn(ctx.dir), [], caso);
  }
});

test("abrir: una redirección en la descarga no se sigue y el token no viaja a otro origin", async () => {
  ctx.guardarArchivo();
  const recibidas = [];
  const otro = await new Promise((ok) => {
    const s = createServer((req, res) => {
      recibidas.push(req.headers);
      res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": disposicion("placa.drawio") });
      res.end(DRAWIO);
    });
    s.listen(0, "127.0.0.1", () => ok(s));
  });
  try {
    for (const status of [301, 302, 307, 308]) {
      montar(ctx, { alArchivo: () => [status, undefined, { location: `http://127.0.0.1:${otro.address().port}/api/archivos?proyecto=uuv&id=${F0}` }] });
      const r = await ctx.ejecutar(["abrir", SLUG, ...OPC]);
      falla(r, String(status), /redirecci/i);
      assert.deepEqual(archivosEn(ctx.dir), [], String(status));
    }
    assert.equal(recibidas.length, 0, "el otro servidor no recibe nada");
  } finally {
    await new Promise((ok) => otro.close(ok));
  }
});

test("abrir: una fuente mayor que el tope de .drawio (10 MB) se rechaza, con Content-Length o sin él, y no se escribe", async () => {
  ctx.guardarArchivo();
  const grande = Buffer.concat([Buffer.from('<mxfile host="test">'), Buffer.alloc(10 * MB, 0x20)]);
  // Con Content-Length declarado.
  montar(ctx, { archivos: { [F0]: { nombre: "placa.drawio", datos: grande } } });
  const r1 = await ctx.ejecutar(["abrir", SLUG, ...OPC]);
  falla(r1, "con content-length", /grande|10 MB/i);
  assert.deepEqual(archivosEn(ctx.dir), []);
  // Sin Content-Length (chunked): el tope se aplica contando los bytes que llegan.
  montar(ctx, {
    alArchivo: (_q, res) => {
      res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": disposicion("placa.drawio") });
      res.on("error", () => {});
      res.write(grande.subarray(0, 5 * MB));
      res.end(grande.subarray(5 * MB));
      return true;
    },
  });
  const r2 = await ctx.ejecutar(["abrir", SLUG, ...OPC]);
  falla(r2, "sin content-length", /grande|10 MB/i);
  assert.deepEqual(archivosEn(ctx.dir), []);
  // Justo en el tope sí se acepta.
  const justo = grande.subarray(0, 10 * MB);
  montar(ctx, { archivos: { [F0]: { nombre: "placa.drawio", datos: justo } } });
  const r3 = await ctx.ejecutar(["abrir", SLUG, ...OPC]);
  assert.equal(r3.codigo, 0, r3.stderr);
  assert.equal(readFileSync(destino(SLUG, "placa.drawio")).length, 10 * MB);
});

test("abrir: lo bajado tiene que ser de verdad un .drawio (tipoPorContenido); vacío u otro contenido no se escribe", async () => {
  ctx.guardarArchivo();
  const casos = [
    ["vacío", Buffer.alloc(0)],
    ["svg", Buffer.from(SVG)],
    ["html de error", Buffer.from("<!DOCTYPE html><html><body>Inicia sesión</body></html>")],
    ["json", Buffer.from('{"error":"x"}')],
    ["png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])],
  ];
  for (const [caso, datos] of casos) {
    montar(ctx, { archivos: { [F0]: { nombre: "placa.drawio", datos } } });
    const r = await ctx.ejecutar(["abrir", SLUG, ...OPC]);
    falla(r, caso, /contenido|vací/i);
    assert.deepEqual(archivosEn(ctx.dir), [], caso);
  }
});

// ---------- 6. destino: nombre del servidor, carpeta y contención ----------
test("abrir: el nombre viene del servidor y se sanea; nunca sirve para salir de <carpeta>/<página>", async () => {
  ctx.guardarArchivo();
  // El texto entre comillas de filename se toma tal cual (sin interpretar \ como escape) y se pasa por sanearNombre.
  const fuera = [join(ctx.dir, "g5-fuera.drawio"), join(dirname(ctx.dir), "g5-fuera.drawio"), join(dirname(dirname(ctx.dir)), "g5-fuera.drawio")];
  const casos = [
    ['attachment; filename="../../g5-fuera.drawio"', "g5-fuera.drawio"],
    ['attachment; filename="..\\..\\g5-fuera.drawio"', "g5-fuera.drawio"],
    ['attachment; filename="/etc/g5-fuera.drawio"', "g5-fuera.drawio"],
    ['attachment; filename="C:\\Windows\\g5-fuera.drawio"', "g5-fuera.drawio"],
    ['attachment; filename="mi placa & co.drawio"', "mi-placa-co.drawio"],
    ['attachment; filename="..drawio"', `${SLUG}.drawio`],
    ['attachment; filename="foto.svg"', `${SLUG}.drawio`],
    ['attachment; filename=""', `${SLUG}.drawio`],
    ["attachment", `${SLUG}.drawio`],
    [null, `${SLUG}.drawio`],
    ['attachment; filename="CON.drawio"', "_CON.drawio"],
    ['attachment; filename="nul.drawio"', "_nul.drawio"],
    ['attachment; filename="com1.v2.drawio"', "_com1.v2.drawio"],
    ['attachment; filename="-rf.drawio"', "rf.drawio"],
  ];
  try {
    for (const [cd, esperado] of casos) {
      rmSync(destino(SLUG), { recursive: true, force: true });
      montar(ctx, { archivos: { [F0]: { nombre: "x.drawio", datos: Buffer.from(DRAWIO), disposicion: cd } } });
      const r = await ctx.ejecutar(["abrir", SLUG, ...OPC]);
      assert.equal(r.codigo, 0, `${cd}: ${r.stderr}`);
      const base = esperado.replace(/\.drawio$/, "");
      assert.deepEqual(archivosEn(ctx.dir), [`${SLUG}/${esperado}`, `${SLUG}/${base}.vanttec.json`], String(cd));
      for (const f of fuera) assert.ok(!existsSync(f), `${cd}: no escribe ${f}`);
    }
  } finally {
    for (const f of fuera.slice(1)) try { rmSync(f, { force: true }); } catch { /* nada que limpiar */ }
  }
});

test("abrir --carpeta: crea <carpeta>/<página>/ dentro del directorio actual (relativa, anidada o absoluta dentro)", async () => {
  ctx.guardarArchivo();
  const casos = [
    [["--carpeta", "planos"], "planos"],
    [["--carpeta", join("planos", "2026")], "planos/2026"],
    [["--carpeta", "."], ""],
    [["--carpeta", join(ctx.dir, "abs")], "abs"],
  ];
  for (const [extra, rel] of casos) {
    montar(ctx);
    const r = await ctx.ejecutar(["abrir", SLUG, ...OPC, ...extra]);
    assert.equal(r.codigo, 0, `${rel}: ${r.stderr}`);
    const pref = rel ? `${rel}/` : "";
    assert.ok(archivosEn(ctx.dir).includes(`${pref}${SLUG}/placa.drawio`), rel);
    assert.ok(archivosEn(ctx.dir).includes(`${pref}${SLUG}/placa.vanttec.json`), rel);
  }
});

test("abrir --carpeta fuera del directorio actual (.., absoluta fuera): error sin red y sin escribir", async () => {
  ctx.guardarArchivo();
  montar(ctx);
  const ajena = mkdtempSync(join(tmpdir(), "g5-ajena-"));
  try {
    // Cualquier segmento «..» se rechaza, también el que al resolverse quedaría dentro (planos/../otra).
    const casos = ["..", "../fuera", "planos/../../fuera", "planos/../otra", ajena, dirname(ctx.dir), tmpdir()];
    if (process.platform === "win32") casos.push("..\\fuera", "planos\\..\\..\\fuera");
    for (const carpeta of casos) {
      const r = await ctx.ejecutar(["abrir", SLUG, ...OPC, "--carpeta", carpeta]);
      falla(r, carpeta, /--carpeta/);
    }
    assert.equal(ctx.peticiones.length, 0, "se valida antes de cualquier petición");
    assert.deepEqual(archivosEn(ctx.dir), []);
    assert.deepEqual(readdirSync(ajena), []);
    assert.ok(!existsSync(join(dirname(ctx.dir), "fuera")));
    assert.ok(!existsSync(join(dirname(ctx.dir), SLUG)));
  } finally {
    rmSync(ajena, { recursive: true, force: true });
  }
});

// Enlace a carpeta: en Windows una unión (junction), que no pide privilegios.
const enlazarCarpeta = (objetivo, enlace) => symlinkSync(objetivo, enlace, process.platform === "win32" ? "junction" : "dir");

test("abrir: un enlace simbólico que saca la carpeta o la <página> del directorio actual se rechaza y no se escribe fuera", async () => {
  ctx.guardarArchivo();
  const ajena = mkdtempSync(join(tmpdir(), "g5-ajena-"));
  try {
    // (a) --carpeta es un enlace hacia fuera, y (b) --carpeta pasa por un enlace hacia fuera.
    enlazarCarpeta(ajena, join(ctx.dir, "enlace"));
    for (const carpeta of ["enlace", join("enlace", "sub")]) {
      montar(ctx);
      const r = await ctx.ejecutar(["abrir", SLUG, ...OPC, "--carpeta", carpeta]);
      falla(r, carpeta, /--carpeta|enlace|directorio actual/i);
      assert.deepEqual(readdirSync(ajena), [], `${carpeta}: no se escribe fuera`);
    }
    // (c) la carpeta de la página ya existe y es un enlace hacia fuera.
    mkdirSync(join(ctx.dir, "planos"));
    enlazarCarpeta(ajena, join(ctx.dir, "planos", SLUG));
    montar(ctx);
    const r = await ctx.ejecutar(["abrir", SLUG, ...OPC, "--carpeta", "planos"]);
    falla(r, "página enlazada", /enlace|directorio actual/i);
    assert.deepEqual(readdirSync(ajena), [], "página enlazada: no se escribe fuera");
    // (d) un enlace que se queda dentro del directorio actual sí vale.
    mkdirSync(join(ctx.dir, "real"));
    enlazarCarpeta(join(ctx.dir, "real"), join(ctx.dir, "dentro"));
    montar(ctx);
    const r2 = await ctx.ejecutar(["abrir", SLUG, ...OPC, "--carpeta", "dentro"]);
    assert.equal(r2.codigo, 0, r2.stderr);
    assert.ok(existsSync(join(ctx.dir, "real", SLUG, "placa.drawio")));
  } finally {
    rmSync(ajena, { recursive: true, force: true });
  }
});

test("abrir --forzar no escribe a través de un enlace simbólico de archivo", async (t) => {
  ctx.guardarArchivo();
  const ajena = mkdtempSync(join(tmpdir(), "g5-ajena-"));
  try {
    const victima = join(ajena, "victima.txt");
    writeFileSync(victima, "no me toques");
    mkdirSync(destino(SLUG));
    try {
      symlinkSync(victima, destino(SLUG, "placa.drawio"), "file");
    } catch {
      return t.skip("este sistema no deja crear enlaces simbólicos de archivo sin privilegios");
    }
    montar(ctx);
    const r = await ctx.ejecutar(["abrir", SLUG, ...OPC, "--forzar"]);
    falla(r, "enlace de archivo", /enlace|regular/i);
    assert.equal(readFileSync(victima, "utf8"), "no me toques");
  } finally {
    rmSync(ajena, { recursive: true, force: true });
  }
});

test("abrir no pisa un .drawio ni un manifiesto existentes sin --forzar; con --forzar reemplaza los dos", async () => {
  ctx.guardarArchivo();
  const viejo = { portal: ctx.portal, proyecto: "uuv", disciplina: "electronica", pagina: SLUG, fuente: F1, version: 3 };
  // (a) existe el .drawio
  const mio = ctx.archivo(join(SLUG, "placa.drawio"), "mi trabajo sin subir");
  montar(ctx);
  const r1 = await ctx.ejecutar(["abrir", SLUG, ...OPC]);
  falla(r1, "existe el drawio", /--forzar/);
  assert.equal(readFileSync(mio, "utf8"), "mi trabajo sin subir");
  assert.deepEqual(archivosEn(ctx.dir), [`${SLUG}/placa.drawio`], "tampoco crea el manifiesto");
  // (b) existe solo el manifiesto
  rmSync(mio);
  const man = ctx.archivo(join(SLUG, "placa.vanttec.json"), JSON.stringify(viejo));
  const r2 = await ctx.ejecutar(["abrir", SLUG, ...OPC]);
  falla(r2, "existe el manifiesto", /--forzar/);
  assert.deepEqual(manifiesto(man), viejo);
  assert.deepEqual(archivosEn(ctx.dir), [`${SLUG}/placa.vanttec.json`], "tampoco escribe el .drawio");
  // (c) con --forzar (opción sin valor, en medio de las demás)
  ctx.archivo(join(SLUG, "placa.drawio"), "mi trabajo sin subir");
  const r3 = await ctx.ejecutar(["abrir", SLUG, "--forzar", ...OPC]);
  assert.equal(r3.codigo, 0, r3.stderr);
  assert.equal(readFileSync(mio, "utf8"), DRAWIO);
  assert.deepEqual(manifiesto(man), { ...viejo, fuente: F0, version: 7 });
  assert.deepEqual(archivosEn(ctx.dir), [`${SLUG}/placa.drawio`, `${SLUG}/placa.vanttec.json`], "sin temporales");
});

// ---------- 8. abrir con la app del sistema ----------
// App falsa: anota argumentos y entorno en G5_LOG_ABRIR. La CLI no espera a que termine, así que el test espera al log.
function appFalsa() {
  const dir = join(ctx.dir, "falsos");
  mkdirSync(dir, { recursive: true });
  const guion = join(dir, "abrir-falso.mjs");
  const log = join(dir, "abrir.log");
  writeFileSync(guion, 'import { writeFileSync } from "node:fs";\nwriteFileSync(process.env.G5_LOG_ABRIR, JSON.stringify({ args: process.argv.slice(2), env: process.env }));\n');
  const esperar = async () => {
    for (let i = 0; i < 100; i++) {
      if (existsSync(log)) {
        try { return JSON.parse(readFileSync(log, "utf8")); } catch { /* a medio escribir */ }
      }
      await new Promise((ok) => setTimeout(ok, 50));
    }
    return null;
  };
  return { guion, log, esperar };
}

test("abrir lanza la app una vez con la ruta absoluta del .drawio como único argumento, sin shell y sin el token en el entorno", async () => {
  montar(ctx);
  const app = appFalsa();
  const r = await ctx.ejecutar(["abrir", SLUG, ...OPC, "--carpeta", "mis planos & co"], {
    env: { VANTTEC_DIBUJO_TOKEN: TOKEN, VANTTEC_DIBUJO_ABRIR: app.guion, G5_LOG_ABRIR: app.log, G5_OTRA: `x ${TOKEN} y` },
  });
  assert.equal(r.codigo, 0, r.stderr);
  const llamada = await app.esperar();
  assert.ok(llamada, "la app falsa se lanzó");
  assert.equal(llamada.args.length, 1, "la ruta es el único argumento (espacios y & intactos: no hay shell)");
  assert.ok(isAbsolute(llamada.args[0]));
  assert.equal(realpathSync(llamada.args[0]), realpathSync(destino("mis planos & co", SLUG, "placa.drawio")));
  sinToken(JSON.stringify(llamada.args), "argv de la app");
  sinToken(JSON.stringify(llamada.env), "entorno de la app");
  assert.ok(!Object.keys(llamada.env).some((k) => k.toUpperCase() === "VANTTEC_DIBUJO_TOKEN"));
  assert.ok(!("G5_OTRA" in llamada.env), "se quita toda variable cuyo valor contenga el token");
});

test("abrir con VANTTEC_DIBUJO_ABRIR=ninguno baja el archivo, no lanza nada y lo dice", async () => {
  ctx.guardarArchivo();
  montar(ctx);
  const app = appFalsa();
  const r = await ctx.ejecutar(["abrir", SLUG, ...OPC], { env: { VANTTEC_DIBUJO_ABRIR: "ninguno", G5_LOG_ABRIR: app.log } });
  assert.equal(r.codigo, 0, r.stderr);
  assert.ok(existsSync(destino(SLUG, "placa.drawio")));
  await new Promise((ok) => setTimeout(ok, 300));
  assert.ok(!existsSync(app.log));
});

test("abrir: si no hubo nada que abrir o falló la descarga, la app no se lanza", async () => {
  ctx.guardarArchivo();
  const app = appFalsa();
  montar(ctx, { alArchivo: () => [404, { error: "Archivo no encontrado" }] });
  const r = await ctx.ejecutar(["abrir", SLUG, ...OPC], { env: { VANTTEC_DIBUJO_ABRIR: app.guion, G5_LOG_ABRIR: app.log } });
  falla(r, "404");
  await new Promise((ok) => setTimeout(ok, 300));
  assert.ok(!existsSync(app.log));
});

test("VANTTEC_DIBUJO_ABRIR relativo: error que nombra la variable, sin red y sin escribir", async () => {
  ctx.guardarArchivo();
  montar(ctx);
  for (const valor of ["abre.mjs", join(".", "abre"), "explorer.exe"]) {
    const r = await ctx.ejecutar(["abrir", SLUG, ...OPC], { env: { VANTTEC_DIBUJO_ABRIR: valor } });
    falla(r, valor, /VANTTEC_DIBUJO_ABRIR/);
  }
  assert.equal(ctx.peticiones.length, 0);
  assert.deepEqual(archivosEn(ctx.dir), []);
});

test("si la app no se puede lanzar, el archivo ya está bajado: aviso con la ruta y código 0", async () => {
  ctx.guardarArchivo();
  montar(ctx);
  const r = await ctx.ejecutar(["abrir", SLUG, ...OPC], { env: { VANTTEC_DIBUJO_ABRIR: join(ctx.dir, "no-hay", "abre-esto") } });
  assert.equal(r.codigo, 0, r.stderr);
  assert.ok(existsSync(destino(SLUG, "placa.drawio")));
  assert.match(r.stderr, /abrir/i);
  assert.ok((r.stderr + r.stdout).includes("placa.drawio"));
  assert.doesNotMatch(r.stderr, /\n\s+at /);
  assert.equal(lecturas().length, 1);
});
