// Copia de los archivos de hardware (tools/respaldo-archivos.mjs) contra una API de R2 en memoria.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { crearR2, Fallo, sobrantes } from "../tools/respaldo-d1.mjs";
import { BAJAS, CARPETA, DIAS_BAJA, guardar, restaurar } from "../tools/respaldo-archivos.mjs";

const HOY = Date.parse("2027-01-10T09:17:00Z");
const DIA = 864e5;
const LOGO = "hw/uuv/electronica/id-1-foto ñ.png";
const PLANO = "hw/uuv/mecanica/id-2-plano.pdf";

function cubo(nombre, { alSubir = (b) => b, publico = false } = {}) {
  const objetos = new Map();
  const subidas = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    const ruta = u.pathname.split(`/buckets/${nombre}`)[1];
    if (ruta.startsWith("/domains/")) return Response.json({ result: ruta.endsWith("managed") ? { enabled: publico } : { domains: [] } });
    if (!ruta.startsWith("/objects/")) {
      const lista = [...objetos].filter(([k]) => k.startsWith(u.searchParams.get("prefix") ?? "")).sort().map(([key, o]) => ({ key, size: o.cuerpo.length, etag: createHash("md5").update(o.cuerpo).digest("hex") }));
      const i = Number(u.searchParams.get("cursor") ?? 0);
      return Response.json({ result: lista.slice(i, i + 2), result_info: i + 2 < lista.length ? { cursor: String(i + 2) } : {} });
    }
    const k = decodeURIComponent(ruta.slice("/objects/".length));
    if (init.method === "PUT") {
      subidas.push(k);
      objetos.set(k, { cuerpo: Buffer.from(alSubir(Buffer.from(init.body), k)), tipo: init.headers["content-type"] });
    } else if (init.method === "DELETE") objetos.delete(k);
    else {
      const o = objetos.get(k);
      return o ? new Response(o.cuerpo, { headers: { "content-type": o.tipo } }) : new Response("", { status: 404 });
    }
    return Response.json({ success: true });
  };
  const poner = (k, texto, tipo = "application/pdf") => objetos.set(k, { cuerpo: Buffer.from(texto), tipo });
  return { objetos, subidas, poner, r2: crearR2({ cuenta: "c", token: "t", bucket: nombre, fetch }) };
}
function montar(opciones) {
  const a = cubo("docs-hardware");
  const r = cubo("docs-respaldos", opciones);
  a.poner(LOGO, "png", "image/png");
  a.poner(PLANO, "pdf");
  a.poner("hw/uuv/mecanica/id-3-pieza.stl", "stl", "model/stl");
  const dichos = [];
  const correr = (fn, ahora = HOY) => fn({ archivos: a.r2, respaldos: r.r2, ahora, decir: (t) => dichos.push(t) });
  return { a, r, dichos, correr, bajas: () => JSON.parse(r.objetos.get(BAJAS).cuerpo) };
}

test("copia lo que falta con su tipo, y la segunda vez no vuelve a copiar nada", async () => {
  const { a, r, correr, dichos } = montar();
  await correr(guardar);
  assert.deepEqual(r.objetos.get(CARPETA + LOGO), { cuerpo: Buffer.from("png"), tipo: "image/png" });
  assert.equal(r.objetos.size, 4, "tres archivos y la lista de bajas");
  r.subidas.length = 0;
  a.poner("hw/uuv/mecanica/id-4-nuevo.pdf", "nuevo");
  await correr(guardar);
  assert.deepEqual(r.subidas, [`${CARPETA}hw/uuv/mecanica/id-4-nuevo.pdf`, BAJAS]);
  assert.ok(dichos.every((t) => !/foto|plano|uuv/.test(t)), "el log es público");
  // La limpieza de las copias de la base no ve estos objetos.
  assert.deepEqual(sobrantes([...r.objetos.keys()]), []);
});

test(`lo borrado en el portal se guarda ${DIAS_BAJA} días; si vuelve, se olvida la baja`, async () => {
  const { a, r, correr, bajas } = montar();
  await correr(guardar);
  a.objetos.delete(PLANO);
  await correr(guardar);
  assert.deepEqual(bajas(), { [PLANO]: HOY });
  await correr(guardar, HOY + DIAS_BAJA * DIA);
  assert.ok(r.objetos.has(CARPETA + PLANO));
  assert.deepEqual(bajas(), { [PLANO]: HOY }, "la cuenta sigue desde el primer día");
  a.poner(PLANO, "pdf");
  await correr(guardar, HOY + 100 * DIA);
  assert.deepEqual(bajas(), {});
  a.objetos.delete(PLANO);
  await correr(guardar, HOY + 100 * DIA);
  await correr(guardar, HOY + (101 + DIAS_BAJA) * DIA);
  assert.ok(!r.objetos.has(CARPETA + PLANO));
  assert.deepEqual(bajas(), {});
});

test("con el bucket de archivos vacío falla y no toca las copias", async () => {
  const { a, r, correr } = montar();
  await correr(guardar);
  a.objetos.clear();
  const antes = r.objetos.size;
  await assert.rejects(correr(guardar, HOY + 200 * DIA), (e) => e instanceof Fallo && /está vacío y hay 3 copias/.test(e.message));
  assert.equal(r.objetos.size, antes);
});

test("una copia que llega dañada se detecta, y la siguiente vez se repite", async () => {
  let danar = true;
  const { r, correr } = montar({ alSubir: (b, k) => (danar && k.endsWith(".pdf") ? "xyz" : b) });
  await assert.rejects(correr(guardar), (e) => e instanceof Fallo && /^1 de 3 archivos/.test(e.message));
  danar = false;
  await correr(guardar);
  assert.equal(String(r.objetos.get(CARPETA + PLANO).cuerpo), "pdf");
});

test("restaurar devuelve lo que falta con su tipo, y no lo que alguien borró", async () => {
  const { a, correr, dichos } = montar();
  await correr(guardar);
  a.objetos.delete(PLANO); // borrado en el portal
  await correr(guardar);
  a.objetos.delete(LOGO); // perdido
  a.poner("hw/uuv/mecanica/id-3-pieza.stl", "roto"); // dañado
  await correr(restaurar);
  assert.deepEqual(a.objetos.get(LOGO), { cuerpo: Buffer.from("png"), tipo: "image/png" });
  assert.equal(String(a.objetos.get("hw/uuv/mecanica/id-3-pieza.stl").cuerpo), "stl");
  assert.ok(!a.objetos.has(PLANO));
  assert.equal(dichos.at(-1), "Archivos restaurados: 2. Ya estaban: 0.");
});

test("sin bucket privado no copia, y sin secretos lo dice", async () => {
  const { r, correr } = montar({ publico: true });
  await assert.rejects(correr(guardar), /No hay garantía de que el bucket/);
  assert.equal(r.objetos.size, 0);
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  const cli = (args, env = {}) => spawnSync(process.execPath, ["tools/respaldo-archivos.mjs", ...args], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env } });
  assert.match(cli(["guardar"]).stderr, /::error::.*falta CLOUDFLARE_API_TOKEN/);
  assert.match(cli([]).stderr, /::error::Uso:/);
  assert.match(cli(["guardar"], { CLOUDFLARE_API_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "c", BUCKET_RESPALDOS: "docs-hardware" }).stderr, /distinto del de archivos/);
});

test("respaldo-d1.yml: los archivos van después de la base, y su fecha, después de copiarlos", () => {
  const y = readFileSync(new URL("../.github/workflows/respaldo-d1.yml", import.meta.url), "utf8");
  const orden = ["respaldo-d1.mjs guardar", "mantenimiento:base", "respaldo-archivos.mjs guardar", "mantenimiento:archivos"].map((t) => y.indexOf(t));
  assert.ok(orden.every((n, i) => n > (orden[i - 1] ?? 0)), orden.join());
});
