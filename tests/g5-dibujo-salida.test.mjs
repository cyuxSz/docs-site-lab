// G5 · salida de la CLI vanttec-dibujo (ver .factory/spec.md, criterios 14 y 15):
// - deuda de G4b: `subir` (adjunto suelto) imprime el id y el nombre que devuelve el portal sin nada con pinta de token;
// - la ayuda documenta los comandos, opciones y variables nuevos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { usarPortal, responder } from "./fixtures/g4b-portal.mjs";
import { PREFIJO_RETIRADO } from "./fixtures/retirado.mjs";

const ctx = usarPortal("g5-salida-");

const DRAWIO = '<mxfile host="test"><diagram id="a" name="P">x</diagram></mxfile>\n';
const OPC = ["--proyecto", "uuv", "--disciplina", "electronica"];
// Ninguno es un token que la CLI conozca: solo los puede tapar ocultarTokens.
const VTS = "vts_" + "Qz7".repeat(14) + "k";
const VTD = PREFIJO_RETIRADO + "m4X".repeat(14) + "p";
const LARGO = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCd"; // 42 caracteres base64url

const eco = (cuerpo) => (req, res) =>
  req.method === "POST" && req.path === "/api/archivos" ? responder(res, 201, cuerpo(req)) : responder(res, 404, { error: "No encontrado" });

test("subir suelto: un id o un nombre del portal con pinta de token salen como [oculto]", async () => {
  ctx.guardarArchivo();
  const f = ctx.archivo("a.drawio", DRAWIO);
  for (const [caso, id, nombre] of [
    ["vts_ en el id", VTS, "a.drawio"],
    ["prefijo retirado en el id", `id-${VTD}`, "a.drawio"],
    ["cadena larga en el id", LARGO, "a.drawio"],
    ["vts_ en el nombre", "x", `n-${VTS}.drawio`],
    ["cadena larga en el nombre", "x", `${LARGO}.drawio`],
  ]) {
    ctx.atender = eco(() => ({ id, nombre, tipo: "drawio" }));
    const r = await ctx.ejecutar(["subir", f, ...OPC]);
    assert.equal(r.codigo, 0, `${caso}: ${r.stderr}`);
    const salida = r.stdout + r.stderr;
    for (const secreto of [VTS, VTD, LARGO]) {
      assert.ok(!salida.includes(secreto), `${caso}: sale entero`);
      assert.ok(!salida.includes(secreto.slice(4, 24)), `${caso}: sale un trozo`);
    }
    assert.match(r.stdout, /\[oculto\]/, caso);
  }
});

test("(guarda) subir suelto: el UUID de la subida y el nombre local saneado se siguen viendo enteros, aunque el nombre sea largo", async () => {
  ctx.guardarArchivo();
  const nombre = "placa-de-control-de-motores-version-final-2026.drawio";
  const f = ctx.archivo(nombre, DRAWIO);
  ctx.atender = eco((req) => ({ id: req.query.get("id"), nombre: req.query.get("nombre"), tipo: "drawio" }));
  const r = await ctx.ejecutar(["subir", f, ...OPC]);
  assert.equal(r.codigo, 0, r.stderr);
  const id = ctx.peticiones[0].query.get("id");
  assert.ok(r.stdout.includes(id), "el UUID que eligió la CLI se muestra entero");
  assert.ok(r.stdout.includes(nombre), "el nombre que mandó la CLI se muestra entero");
  assert.doesNotMatch(r.stdout, /\[oculto\]/);
});

test("(guarda) subir suelto: un id del portal con ANSI y saltos de línea no inventa líneas ni deja ver el token", async () => {
  ctx.guardarArchivo();
  const f = ctx.archivo("a.drawio", DRAWIO);
  ctx.atender = eco(() => ({ id: `\x1b[31m${VTS}\r\nid: falso`, nombre: "a.drawio", tipo: "drawio" }));
  const r = await ctx.ejecutar(["subir", f, ...OPC]);
  assert.equal(r.codigo, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
  assert.equal(r.stdout.split("\n").filter((l) => /^id: /.test(l)).length, 1, "una sola línea de id");
  assert.ok(!r.stdout.includes(VTS.slice(4, 24)));
});

// ---------- 15. ayuda ----------
test("la ayuda documenta lista, abrir, sus opciones, el manifiesto y las variables nuevas", async () => {
  for (const a of ["--help", "ayuda"]) {
    const r = await ctx.ejecutar([a]);
    assert.equal(r.codigo, 0, a);
    for (const c of [
      "lista",
      "abrir",
      "--carpeta",
      "--fuente",
      "--forzar",
      ".vanttec.json",
      "draw.io Desktop",
      "VANTTEC_DIBUJO_DRAWIO",
      "VANTTEC_DIBUJO_ABRIR",
      "ninguno",
      // lo de antes sigue
      "entrar",
      "salir",
      "estado",
      "subir",
      "--pagina",
      "--svg",
      "--reemplazar",
      "VANTTEC_DIBUJO_TOKEN",
    ]) {
      assert.ok(r.stdout.includes(c), `${a}: la ayuda menciona ${c}`);
    }
    assert.doesNotMatch(r.stdout, /llegará más adelante/);
  }
  assert.equal(ctx.peticiones.length, 0);
});

test("sin comando o con uno desconocido, la ayuda de stderr también nombra lista y abrir", async () => {
  for (const args of [[], ["volar"]]) {
    const r = await ctx.ejecutar(args);
    assert.notEqual(r.codigo, 0);
    assert.match(r.stderr, /lista/);
    assert.match(r.stderr, /abrir/);
  }
});
