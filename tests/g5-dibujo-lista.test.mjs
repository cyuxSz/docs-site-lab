// G5 · `lista` de la CLI vanttec-dibujo (ver .factory/spec.md, criterios 1, 2 y 3).
// Portal falso en proceso (tests/fixtures/g5-portal.mjs). Cada ejecución comprueba que el token no sale por stdout ni stderr.
import { test } from "node:test";
import assert from "node:assert/strict";
import { usarPortal, TOKEN, OTRO } from "./fixtures/g4b-portal.mjs";
import { montar, de, bloque, SLUG, F0, S0, F1, S1, F2, S2, OPC, DRAWIO, SVG } from "./fixtures/g5-portal.mjs";

const ctx = usarPortal("g5-lista-");

// Todo lo de C0 y C1 salvo el salto de línea y el tabulador (separador de columnas), más los controles bidi.
const RAROS = /[\x00-\x08\x0b-\x1f\x7f-\x9f؜‎‏‪-‮⁦-⁩]/;
const lineas = (texto) => texto.split("\n").filter(Boolean);

// ---------- 1. lista de páginas ----------
test("lista: GET /api/hardware con exactamente proyecto y disciplina, e imprime «slug<TAB>título» por página, en el orden del portal", async () => {
  ctx.guardarArchivo();
  montar(ctx);
  const r = await ctx.ejecutar(["lista", ...OPC]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(ctx.peticiones.length, 1);
  const p = ctx.peticiones[0];
  assert.equal(p.method, "GET");
  assert.equal(p.path, "/api/hardware");
  assert.deepEqual([...p.query.keys()].sort(), ["disciplina", "proyecto"], "exactamente las 2 claves de la lista blanca");
  assert.equal(p.query.get("proyecto"), "uuv");
  assert.equal(p.query.get("disciplina"), "electronica");
  assert.equal(p.headers.authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(lineas(r.stdout), [`${SLUG}\tPlaca de control`, "fuente-5v\tFuente de 5 V"]);
});

test("lista con VANTTEC_DIBUJO_TOKEN y --portal también funciona", async () => {
  montar(ctx);
  const r = await ctx.ejecutar(["lista", ...OPC, "--portal", ctx.portal], { env: { VANTTEC_DIBUJO_TOKEN: TOKEN }, portal: null });
  assert.equal(r.codigo, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^${SLUG}\\t`, "m"));
});

test("lista: el texto del portal sale sin ANSI, controles ni bidi y sin nada con pinta de token", async () => {
  ctx.guardarArchivo();
  const desconocido = "vts_" + "Zk9".repeat(14) + "Q";
  montar(ctx, {
    paginas: [
      { slug: "uno", titulo: "Pla\x1b[31mca\x07 ‮roja\r\nlinea-falsa\tx \x1b]0;t\x07" },
      { slug: "dos", titulo: `fuga ${OTRO} y ${desconocido}` },
      { slug: "malo\x1b[2J\nslug", titulo: "Slug raro" },
      { slug: "un-slug-largo-pero-valido-de-mas-de-treinta-y-dos", titulo: "Largo" },
    ],
  });
  const r = await ctx.ejecutar(["lista", ...OPC]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.doesNotMatch(r.stdout, RAROS, JSON.stringify(r.stdout));
  const l = lineas(r.stdout);
  assert.equal(l.length, 4, "una línea por página: un título con saltos no inventa líneas");
  assert.match(l[0], /^uno\tPlaca rojalinea-falsax ?$/);
  assert.match(l[1], /^dos\tfuga \[oculto\] y \[oculto\]$/);
  assert.ok(!r.stdout.includes(desconocido.slice(4, 20)), "un token que la CLI no conoce tampoco se imprime");
  assert.match(l[2], /Slug raro$/);
  assert.match(l[3], /^un-slug-largo-pero-valido-de-mas-de-treinta-y-dos\tLargo$/, "un slug válido se imprime entero aunque sea largo");
});

test("lista sin páginas: lo dice y sale con 0", async () => {
  ctx.guardarArchivo();
  montar(ctx, { paginas: [] });
  const r = await ctx.ejecutar(["lista", ...OPC]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /no hay páginas/i);
});

test("lista: una respuesta 200 sin la forma esperada es un error limpio", async () => {
  ctx.guardarArchivo();
  for (const cuerpo of [{ paginas: "no" }, {}, { paginas: [{ slug: 3, titulo: "x" }] }, undefined]) {
    montar(ctx, { alIndice: () => [200, cuerpo] });
    const r = await ctx.ejecutar(["lista", ...OPC]);
    assert.notEqual(r.codigo, 0, JSON.stringify(cuerpo));
    assert.match(r.stderr, /^Error: .*inesperada/m, JSON.stringify(cuerpo));
    assert.doesNotMatch(r.stderr, /\n\s+at /);
    assert.equal(r.stdout, "");
  }
});

test("lista: errores HTTP en español y código ≠ 0", async () => {
  ctx.guardarArchivo();
  const casos = [
    [404, { error: "Disciplina no encontrada" }, /proyecto|disciplina/i],
    [401, { error: "x" }, /entrar/],
    [403, { error: "Este token no permite esta operación", codigo: "alcance" }, /no permite/],
    [403, { error: "Sin acceso a este proyecto" }, /sin permiso/i],
    [500, { error: "x" }, /500/],
    [302, undefined, /redirecci/i],
  ];
  for (const [status, cuerpo, esperado] of casos) {
    montar(ctx, { alIndice: () => [status, cuerpo, status === 302 ? { location: "https://otro.example/x" } : {}] });
    const r = await ctx.ejecutar(["lista", ...OPC]);
    assert.notEqual(r.codigo, 0, String(status));
    assert.match(r.stderr, esperado, `${status}: ${r.stderr}`);
    assert.match(r.stderr, /^Error: /m);
    assert.equal(r.stdout, "", `${status}: nada en stdout`);
  }
});

test("lista: sin sesión pide entrar; argumentos de más, de menos o inválidos son error de uso; todo sin red", async () => {
  montar(ctx);
  const sin = await ctx.ejecutar(["lista", ...OPC]);
  assert.notEqual(sin.codigo, 0);
  assert.match(sin.stderr, /entrar/);
  ctx.guardarArchivo();
  const casos = [
    ["lista"],
    ["lista", "--proyecto", "uuv"],
    ["lista", "--disciplina", "electronica"],
    ["lista", "sobra", ...OPC],
    ["lista", ...OPC, "--pagina"],
    ["lista", ...OPC, "--pagina", "Placa_Control"],
    ["lista", ...OPC, "--pagina", "../x"],
    ["lista", ...OPC, "--carpeta", "x"],
  ];
  for (const args of casos) {
    const r = await ctx.ejecutar(args);
    assert.notEqual(r.codigo, 0, args.join(" "));
    assert.match(r.stderr, /^Error: /m, args.join(" "));
    assert.doesNotMatch(r.stderr, /Comando desconocido/, "lista es un comando conocido");
  }
  assert.equal(ctx.peticiones.length, 0);
});

// ---------- 2. lista --pagina: bloques de diagrama ----------
const MD_VARIOS = [
  "# Placa",
  "",
  bloque(F0, S0, "Placa principal"),
  "Texto.",
  "",
  bloque(F1, S1, "Boceto", "excalidraw"),
  "```pdf\narchivo: " + F2 + "\n```",
  "",
  "> " + bloque(F2, S2, "Citado").split("\n").join("\n> "),
  "",
  bloque(F2, S2, ""),
].join("\n");

test("lista --pagina: GET con las 3 claves e imprime «fuente<TAB>editor<TAB>título» por bloque de diagrama de primer nivel", async () => {
  ctx.guardarArchivo();
  montar(ctx, { md: MD_VARIOS });
  const r = await ctx.ejecutar(["lista", ...OPC, "--pagina", SLUG]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(ctx.peticiones.length, 1);
  const p = ctx.peticiones[0];
  assert.equal(p.path, "/api/hardware");
  assert.deepEqual([...p.query.keys()].sort(), ["disciplina", "pagina", "proyecto"]);
  assert.equal(p.query.get("pagina"), SLUG);
  assert.deepEqual(lineas(r.stdout), [`${F0}\tdrawio\tPlaca principal`, `${F1}\texcalidraw\tBoceto`, `${F2}\tdrawio\t`], "los UUID salen enteros; ni el pdf ni el bloque citado cuentan");
});

test("lista --pagina: el título del bloque sale saneado y sin tokens", async () => {
  ctx.guardarArchivo();
  montar(ctx, { md: "# P\n\n" + bloque(F0, S0, `Pla\x1b[31mca ‮x ${OTRO}`) });
  const r = await ctx.ejecutar(["lista", ...OPC, "--pagina", SLUG]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.doesNotMatch(r.stdout, RAROS, JSON.stringify(r.stdout));
  assert.deepEqual(lineas(r.stdout), [`${F0}\tdrawio\tPlaca x [oculto]`]);
});

test("lista --pagina sin diagramas: lo dice y sale con 0; página inexistente: error", async () => {
  ctx.guardarArchivo();
  montar(ctx, { md: "# Solo texto\n" });
  const r = await ctx.ejecutar(["lista", ...OPC, "--pagina", SLUG]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /no tiene diagramas/i);
  const r2 = await ctx.ejecutar(["lista", ...OPC, "--pagina", "otra"]);
  assert.notEqual(r2.codigo, 0);
  assert.match(r2.stderr, /no existe/);
});

// ---------- 3. páginas completas: el JSON de la página ya no se corta a 4096 caracteres ----------
const MD_GRANDE = "# Placa\n\n" + "Párrafo de relleno con eñes y acentos. ".repeat(4500) + "\n\n" + bloque(F0, S0, "Al final");

test("lista --pagina lee una página de ~180 KB (el servidor admite hasta 200 KB de md)", async () => {
  ctx.guardarArchivo();
  assert.ok(Buffer.byteLength(MD_GRANDE) > 150 * 1024 && Buffer.byteLength(MD_GRANDE) < 200 * 1024);
  montar(ctx, { md: MD_GRANDE });
  const r = await ctx.ejecutar(["lista", ...OPC, "--pagina", SLUG]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.deepEqual(lineas(r.stdout), [`${F0}\tdrawio\tAl final`]);
});

test("subir --pagina --reemplazar funciona en una página de ~180 KB", async () => {
  ctx.guardarArchivo();
  const e = montar(ctx, { md: MD_GRANDE });
  const drawio = ctx.archivo("placa.drawio", DRAWIO);
  const svg = ctx.archivo("placa.svg", SVG);
  const r = await ctx.ejecutar(["subir", drawio, "--svg", svg, "--pagina", SLUG, "--reemplazar", F0, ...OPC]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(e.version, 8);
  assert.equal(de(ctx, "POST", "/api/hardware")[0].json.fuenteAnterior, F0);
});

test("una respuesta JSON desmesurada (3 MB) no se lee entera: error limpio, sin traza", async () => {
  ctx.guardarArchivo();
  montar(ctx, { alIndice: () => [200, { paginas: [{ slug: "a", titulo: "x".repeat(3 * 1024 * 1024) }] }] });
  const r = await ctx.ejecutar(["lista", ...OPC]);
  assert.notEqual(r.codigo, 0);
  assert.match(r.stderr, /^Error: /m);
  assert.doesNotMatch(r.stderr, /\n\s+at /);
  assert.ok(r.stdout.length < 4096, "no vuelca la respuesta");
});

test("lista: error de red", async () => {
  ctx.guardarArchivo();
  ctx.atender = (_req, res) => res.destroy();
  const r = await ctx.ejecutar(["lista", ...OPC]);
  assert.notEqual(r.codigo, 0);
  assert.match(r.stderr, /No se pudo conectar/);
});
