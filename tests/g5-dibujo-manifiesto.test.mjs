// G5 · `subir <archivo.drawio>` con el manifiesto `<base>.vanttec.json` de al lado (ver .factory/spec.md, criterios 9, 10 y 11).
// El manifiesto es entrada no confiable. Portal falso en proceso (tests/fixtures/g5-portal.mjs); draw.io Desktop es un
// script .mjs falso o «ninguno» (valor por omisión del arnés). Cada ejecución comprueba que el token no sale por la salida.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, renameSync } from "node:fs";
import { usarPortal, sinToken, TOKEN, UUID_MIN } from "./fixtures/g4b-portal.mjs";
import { montar, de, bloque, archivosEn, SLUG, F0, S0, F1, S1, OPC, DRAWIO, SVG, CLAVES_MANIFIESTO } from "./fixtures/g5-portal.mjs";

const ctx = usarPortal("g5-manifiesto-");

const SVG_EXPORTADO = '<svg xmlns="http://www.w3.org/2000/svg" id="exportado-por-drawio"/>';
const subidas = () => de(ctx, "POST", "/api/archivos");
const aplicaciones = () => de(ctx, "POST", "/api/hardware");
const lecturas = () => de(ctx, "GET", "/api/hardware");
const base = () => ({ portal: ctx.portal, proyecto: "uuv", disciplina: "electronica", pagina: SLUG, fuente: F0, version: 7 });

// Deja <carpeta>/placa.drawio, placa.svg y placa.vanttec.json (con `m`; una cadena se escribe tal cual).
function trabajo(m = base(), carpeta = SLUG) {
  const drawio = ctx.archivo(join(carpeta, "placa.drawio"), DRAWIO);
  ctx.archivo(join(carpeta, "placa.svg"), SVG);
  const man = ctx.archivo(join(carpeta, "placa.vanttec.json"), typeof m === "string" ? m : JSON.stringify(m));
  return { drawio, man };
}
const leer = (ruta) => JSON.parse(readFileSync(ruta, "utf8"));

function drawioFalso() {
  const dir = join(ctx.dir, "falsos");
  mkdirSync(dir, { recursive: true });
  const guion = join(dir, "drawio-falso.mjs");
  writeFileSync(guion, `import { writeFileSync } from "node:fs";\nconst a = process.argv.slice(2);\nwriteFileSync(a[a.indexOf("-o") + 1], ${JSON.stringify(SVG_EXPORTADO)});\n`);
  return guion;
}

// ---------- 9. el manifiesto completa los argumentos ----------
test("subir <archivo.drawio> sin opciones: proyecto, disciplina, página y --reemplazar salen del manifiesto", async () => {
  ctx.guardarArchivo();
  const e = montar(ctx);
  const { drawio, man } = trabajo();
  const r = await ctx.ejecutar(["subir", drawio]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(lecturas().length, 1);
  const g = lecturas()[0];
  assert.deepEqual([...g.query.keys()].sort(), ["disciplina", "pagina", "proyecto"]);
  assert.deepEqual([g.query.get("proyecto"), g.query.get("disciplina"), g.query.get("pagina")], ["uuv", "electronica", SLUG]);
  assert.equal(subidas().length, 2);
  for (const s of subidas()) assert.deepEqual([s.query.get("proyecto"), s.query.get("disciplina")], ["uuv", "electronica"]);
  assert.equal(aplicaciones().length, 1);
  const cuerpo = aplicaciones()[0].json;
  assert.deepEqual(Object.keys(cuerpo).sort(), ["accion", "disciplina", "fuente", "fuenteAnterior", "pagina", "proyecto", "svg", "version"]);
  assert.equal(cuerpo.fuenteAnterior, F0, "reemplaza el bloque de la fuente del manifiesto");
  assert.equal(cuerpo.pagina, SLUG);
  assert.equal(cuerpo.version, 7, "la versión que se manda es la leída del portal");
  assert.equal(e.version, 8);

  // 11. Tras aplicar, el manifiesto queda con la fuente y la versión nuevas, y nada más cambia.
  const crudo = readFileSync(man, "utf8");
  sinToken(crudo, "manifiesto");
  const m = JSON.parse(crudo);
  assert.deepEqual(Object.keys(m).sort(), CLAVES_MANIFIESTO);
  assert.match(m.fuente, UUID_MIN);
  assert.deepEqual(m, { ...base(), fuente: subidas()[0].query.get("id"), version: 8 });
  assert.deepEqual(archivosEn(ctx.dir), [`${SLUG}/placa.drawio`, `${SLUG}/placa.svg`, `${SLUG}/placa.vanttec.json`], "sin temporales");
});

test("la versión del manifiesto no se usa para escribir: una página que avanzó se sube igual si el bloque sigue ahí", async () => {
  ctx.guardarArchivo();
  const e = montar(ctx, { version: 12 });
  const { drawio, man } = trabajo({ ...base(), version: 7 });
  const r = await ctx.ejecutar(["subir", drawio]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(aplicaciones()[0].json.version, 12);
  assert.equal(e.version, 13);
  assert.equal(leer(man).version, 13);
});

test("los argumentos explícitos ganan al manifiesto", async () => {
  ctx.guardarArchivo();
  // --reemplazar explícito: mismo destino, otro bloque. El manifiesto se actualiza (sigue describiendo este destino).
  const md = `# Placa\n\n${bloque(F0, S0, "A")}\n${bloque(F1, S1, "B")}`;
  montar(ctx, { md });
  const a = trabajo();
  const r1 = await ctx.ejecutar(["subir", a.drawio, "--reemplazar", F1]);
  assert.equal(r1.codigo, 0, r1.stderr);
  assert.equal(aplicaciones()[0].json.fuenteAnterior, F1);
  assert.equal(leer(a.man).fuente, subidas()[0].query.get("id"));

  // Destino distinto del manifiesto (aquí la disciplina): se usa el explícito, la fuente del manifiesto NO se usa como
  // --reemplazar (pertenece a otro destino: se añade al final) y el manifiesto no se toca.
  for (const [caso, m, extra] of [
    ["otra disciplina", { ...base(), disciplina: "mecanica" }, ["--disciplina", "electronica"]],
    ["otro proyecto", { ...base(), proyecto: "asv" }, ["--proyecto", "uuv"]],
    ["otra página", { ...base(), pagina: "otra-pagina" }, ["--pagina", SLUG]],
  ]) {
    ctx.peticiones = [];
    montar(ctx);
    const t = trabajo(m, `caso-${caso.replace(/\W+/g, "-")}`);
    const antes = readFileSync(t.man, "utf8");
    const r = await ctx.ejecutar(["subir", t.drawio, ...extra]);
    assert.equal(r.codigo, 0, `${caso}: ${r.stderr}`);
    const g = lecturas()[0];
    assert.deepEqual([g.query.get("proyecto"), g.query.get("disciplina"), g.query.get("pagina")], ["uuv", "electronica", SLUG], caso);
    assert.equal(aplicaciones()[0].json.fuenteAnterior, null, `${caso}: no reemplaza con la fuente de otro destino`);
    assert.equal(readFileSync(t.man, "utf8"), antes, `${caso}: el manifiesto no cambia`);
  }

  // Los tres explícitos e iguales al manifiesto: es el mismo destino, así que --reemplazar sí se completa.
  ctx.peticiones = [];
  montar(ctx);
  const c = trabajo(base(), "iguales");
  const r3 = await ctx.ejecutar(["subir", c.drawio, ...OPC, "--pagina", SLUG]);
  assert.equal(r3.codigo, 0, r3.stderr);
  assert.equal(aplicaciones()[0].json.fuenteAnterior, F0);
  assert.equal(leer(c.man).version, 8);
});

test("con manifiesto y draw.io Desktop: `subir <archivo>` exporta el SVG y no hace falta ninguna opción", async () => {
  montar(ctx);
  const { drawio, man } = trabajo();
  rmSync(join(ctx.dir, SLUG, "placa.svg"));
  const r = await ctx.ejecutar(["subir", drawio], { env: { VANTTEC_DIBUJO_TOKEN: TOKEN, VANTTEC_DIBUJO_DRAWIO: drawioFalso() } });
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(subidas()[1].body.toString("utf8"), SVG_EXPORTADO);
  assert.equal(aplicaciones()[0].json.fuenteAnterior, F0);
  const crudo = readFileSync(man, "utf8");
  sinToken(crudo, "manifiesto");
  assert.equal(JSON.parse(crudo).version, 8);
  assert.deepEqual(archivosEn(ctx.dir), [`${SLUG}/placa.drawio`, `${SLUG}/placa.vanttec.json`]);
});

test("ida y vuelta: abrir, editar y subir dos veces seguidas sin opciones", async () => {
  ctx.guardarArchivo();
  const e = montar(ctx);
  const env = { VANTTEC_DIBUJO_DRAWIO: drawioFalso() };
  const r0 = await ctx.ejecutar(["abrir", SLUG, ...OPC], { env });
  assert.equal(r0.codigo, 0, r0.stderr);
  const drawio = join(ctx.dir, SLUG, "placa.drawio");
  const man = join(ctx.dir, SLUG, "placa.vanttec.json");
  assert.deepEqual(leer(man), base());
  writeFileSync(drawio, DRAWIO.replace(">x<", ">editado 1<"));
  const r1 = await ctx.ejecutar(["subir", drawio], { env });
  assert.equal(r1.codigo, 0, r1.stderr);
  const f1 = leer(man).fuente;
  assert.equal(aplicaciones()[0].json.fuenteAnterior, F0);
  assert.equal(aplicaciones()[0].json.fuente, f1);
  writeFileSync(drawio, DRAWIO.replace(">x<", ">editado 2<"));
  const r2 = await ctx.ejecutar(["subir", drawio], { env });
  assert.equal(r2.codigo, 0, r2.stderr);
  assert.equal(aplicaciones()[1].json.fuenteAnterior, f1, "la segunda subida reemplaza el bloque que dejó la primera");
  assert.deepEqual(leer(man), { ...base(), fuente: aplicaciones()[1].json.fuente, version: 9 });
  assert.equal(e.version, 9);
  assert.ok(e.md.includes(`fuente: ${leer(man).fuente}`) && !e.md.includes(F0) && !e.md.includes(f1), "la página tiene un solo bloque, con la última fuente");
});

test("si la acción falla, el manifiesto no cambia", async () => {
  ctx.guardarArchivo();
  montar(ctx, { alPost: () => [409, { error: "El bloque cambió", codigo: "bloque" }] });
  const { drawio, man } = trabajo();
  const antes = readFileSync(man, "utf8");
  const r = await ctx.ejecutar(["subir", drawio]);
  assert.notEqual(r.codigo, 0);
  assert.match(r.stderr, /sueltos/i);
  assert.equal(readFileSync(man, "utf8"), antes);
});

// ---------- 10. el manifiesto es entrada no confiable ----------
test("manifiesto con forma o valores no válidos: error que lo nombra, sin red, también con todas las opciones explícitas", async () => {
  ctx.guardarArchivo();
  montar(ctx);
  const b = base();
  const sin = (k) => Object.fromEntries(Object.entries(b).filter(([c]) => c !== k));
  const casos = [
    ["no es JSON", "{ esto no es json"],
    ["vacío", ""],
    ["lista", "[]"],
    ["null", "null"],
    ["cadena", '"hola"'],
    ...CLAVES_MANIFIESTO.map((k) => [`falta ${k}`, sin(k)]),
    ["clave de más", { ...b, extra: 1 }],
    ["trae un token", { ...b, token: "x" }],
    ["proyecto con barra", { ...b, proyecto: "uuv/../otro" }],
    ["proyecto vacío", { ...b, proyecto: "" }],
    ["proyecto numérico", { ...b, proyecto: 7 }],
    ["disciplina con mayúsculas", { ...b, disciplina: "Electronica" }],
    ["disciplina de más de 30", { ...b, disciplina: "a".repeat(31) }],
    ["página no slug", { ...b, pagina: "Placa Control" }],
    ["página con ruta", { ...b, pagina: "../x" }],
    ["fuente en mayúsculas", { ...b, fuente: F0.toUpperCase() }],
    ["fuente no uuid", { ...b, fuente: "no" }],
    ["fuente null", { ...b, fuente: null }],
    ["versión 0", { ...b, version: 0 }],
    ["versión cadena", { ...b, version: "7" }],
    ["versión decimal", { ...b, version: 1.5 }],
    ["portal http no local", { ...b, portal: "http://portal.example" }],
    ["portal no url", { ...b, portal: "no es una url" }],
    ["portal con credenciales", { ...b, portal: "https://ana:clave@docs.example" }],
    ["portal numérico", { ...b, portal: 3 }],
    ["desmesurado", JSON.stringify({ ...b, pagina: "a".repeat(100_000) })],
  ];
  for (const [caso, m] of casos) {
    const { drawio } = trabajo(m);
    // Con todo explícito el manifiesto roto sigue siendo un error (se comprueba en unos cuantos casos, por tiempo).
    const explicito = ["no es JSON", "clave de más", "falta version", "portal http no local", "fuente no uuid"].includes(caso);
    for (const extra of explicito ? [[], [...OPC, "--pagina", SLUG, "--reemplazar", F0]] : [[]]) {
      const r = await ctx.ejecutar(["subir", drawio, ...extra]);
      assert.notEqual(r.codigo, 0, caso);
      assert.match(r.stderr, /^Error: .*(manifiesto|\.vanttec\.json)/im, `${caso}: ${r.stderr}`);
      assert.doesNotMatch(r.stderr, /\n\s+at /, caso);
      assert.ok(r.stderr.length < 2000, `${caso}: no vuelca el manifiesto`);
    }
  }
  assert.equal(ctx.peticiones.length, 0);
});

test("manifiesto de otro portal: error sin red; el token no viaja ni al portal del manifiesto ni al de la sesión", async () => {
  ctx.guardarArchivo();
  montar(ctx);
  const recibidas = [];
  const otro = await new Promise((ok) => {
    const s = createServer((req, res) => {
      recibidas.push(req.headers);
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    });
    s.listen(0, "127.0.0.1", () => ok(s));
  });
  try {
    const { drawio, man } = trabajo({ ...base(), portal: `http://127.0.0.1:${otro.address().port}` });
    const antes = readFileSync(man, "utf8");
    for (const [caso, extra, opciones] of [
      ["token en archivo", [], {}],
      ["opciones explícitas", [...OPC, "--pagina", SLUG], {}],
      ["token en variable", [], { env: { VANTTEC_DIBUJO_TOKEN: TOKEN } }],
    ]) {
      const r = await ctx.ejecutar(["subir", drawio, ...extra], opciones);
      assert.notEqual(r.codigo, 0, caso);
      assert.match(r.stderr, /^Error: .*portal/im, `${caso}: ${r.stderr}`);
    }
    assert.equal(recibidas.length, 0, "el otro portal no recibe nada");
    assert.equal(ctx.peticiones.length, 0, "el de la sesión tampoco");
    assert.equal(readFileSync(man, "utf8"), antes);
  } finally {
    await new Promise((ok) => otro.close(ok));
  }
});

test("el portal del manifiesto se compara ya normalizado (origin): una barra final no lo hace distinto", async () => {
  ctx.guardarArchivo();
  montar(ctx);
  const { drawio, man } = trabajo({ ...base(), portal: `${ctx.portal}/` });
  const r = await ctx.ejecutar(["subir", drawio]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(leer(man).portal, ctx.portal, "al actualizarlo queda el origin");
});

test("un manifiesto que es un enlace simbólico no se lee ni se sobrescribe", async (t) => {
  ctx.guardarArchivo();
  montar(ctx);
  const ajena = mkdtempSync(join(tmpdir(), "g5-ajena-"));
  try {
    const { drawio, man } = trabajo();
    const real = join(ajena, "real.json");
    renameSync(man, real);
    try {
      symlinkSync(real, man, "file");
    } catch {
      return t.skip("este sistema no deja crear enlaces simbólicos de archivo sin privilegios");
    }
    const antes = readFileSync(real, "utf8");
    const r = await ctx.ejecutar(["subir", drawio]);
    assert.notEqual(r.codigo, 0);
    assert.match(r.stderr, /^Error: .*(manifiesto|\.vanttec\.json)/im);
    assert.equal(readFileSync(real, "utf8"), antes);
    assert.equal(ctx.peticiones.length, 0);
  } finally {
    rmSync(ajena, { recursive: true, force: true });
  }
});

// ---------- guardas: sin manifiesto todo sigue como en G4b ----------
test("(guarda) sin manifiesto, `subir` sin --pagina sigue siendo un adjunto suelto y no crea ningún manifiesto", async () => {
  ctx.guardarArchivo();
  montar(ctx);
  const drawio = ctx.archivo("placa.drawio", DRAWIO);
  const r = await ctx.ejecutar(["subir", drawio, ...OPC]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(ctx.peticiones.length, 1);
  assert.equal(ctx.peticiones[0].path, "/api/archivos");
  assert.deepEqual(archivosEn(ctx.dir), ["placa.drawio"]);
});

test("(guarda) sin manifiesto, `subir --pagina` no crea ningún manifiesto; y sin --proyecto sigue siendo error de uso", async () => {
  ctx.guardarArchivo();
  montar(ctx);
  const drawio = ctx.archivo("placa.drawio", DRAWIO);
  ctx.archivo("placa.svg", SVG);
  const r = await ctx.ejecutar(["subir", drawio, ...OPC, "--pagina", SLUG]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.deepEqual(archivosEn(ctx.dir), ["placa.drawio", "placa.svg"]);
  ctx.peticiones = [];
  const r2 = await ctx.ejecutar(["subir", drawio]);
  assert.notEqual(r2.codigo, 0);
  assert.match(r2.stderr, /Faltan argumentos|Uso:/);
  assert.equal(ctx.peticiones.length, 0);
});

test("(guarda) el manifiesto solo se mira para un .drawio: un .svg con un .vanttec.json al lado se sube suelto", async () => {
  ctx.guardarArchivo();
  montar(ctx);
  const svg = ctx.archivo("placa.svg", SVG);
  ctx.archivo("placa.vanttec.json", "{ roto");
  const r = await ctx.ejecutar(["subir", svg, ...OPC]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(ctx.peticiones.length, 1);
});
