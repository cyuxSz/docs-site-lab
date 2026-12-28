// Copia de los archivos de hardware (tools/respaldo-archivos.mjs) contra una API de R2 en memoria.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";
import { crearR2, Fallo, sobrantes } from "../tools/respaldo-d1.mjs";
import { archivosEnBase, BAJAS, CARPETA, DIAS_BAJA, guardar, restaurar, VERIFICADOS } from "../tools/respaldo-archivos.mjs";

const HOY = Date.parse("2027-01-10T09:17:00Z");
const DIA = 864e5;
const LOGO = "hw/uuv/electronica/00000001-0000-4000-8000-000000000000-foto ñ.png";
const PLANO = "hw/uuv/mecanica/A0000002-0000-4000-8000-000000000000-plano.pdf";

const PIEZA = "hw/uuv/mecanica/00000003-0000-4000-8000-000000000000-pieza.stl";
const enBase = (k) => `uuv/${k.split("/")[3].slice(0, 36)}`;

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
  a.poner("hw/uuv/mecanica/00000003-0000-4000-8000-000000000000-pieza.stl", "stl", "model/stl");
  const dichos = [];
  const base = { vivos: new Set([LOGO, PLANO, PIEZA]), borrados: new Set() };
  // Como el portal: apunta la baja en la base y después borra el archivo.
  const borrar = (k) => (base.vivos.delete(k), base.borrados.add(enBase(k)), a.objetos.delete(k));
  const correr = (fn, ahora = HOY) => fn({ archivos: a.r2, respaldos: r.r2, base, ahora, decir: (t) => dichos.push(t) });
  return { a, r, base, dichos, correr, borrar, bajas: () => JSON.parse(r.objetos.get(BAJAS).cuerpo) };
}

test("copia lo que falta con su tipo, y la segunda vez no vuelve a copiar nada", async () => {
  const { a, r, correr, dichos } = montar();
  await correr(guardar);
  assert.deepEqual(r.objetos.get(CARPETA + LOGO), { cuerpo: Buffer.from("png"), tipo: "image/png" });
  assert.equal(r.objetos.size, 5, "tres archivos y las dos listas");
  r.subidas.length = 0;
  a.poner("hw/uuv/mecanica/00000004-0000-4000-8000-000000000000-nuevo.pdf", "nuevo");
  await correr(guardar);
  assert.deepEqual(r.subidas, [`${CARPETA}hw/uuv/mecanica/00000004-0000-4000-8000-000000000000-nuevo.pdf`, BAJAS, VERIFICADOS]);
  assert.ok(dichos.every((t) => !/foto|plano|uuv/.test(t)), "el log es público");
  // La limpieza de las copias de la base no ve estos objetos.
  assert.deepEqual(sobrantes([...r.objetos.keys()]), []);
});

test(`lo borrado en el portal se guarda ${DIAS_BAJA} días; si vuelve, se olvida la baja`, async () => {
  const { a, r, correr, borrar, bajas } = montar();
  await correr(guardar);
  borrar(PLANO);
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
  assert.ok(!r.objetos.has(CARPETA + PLANO), "en la copia solo queda lo comprobado");
  danar = false;
  await correr(guardar);
  assert.equal(String(r.objetos.get(CARPETA + PLANO).cuerpo), "pdf");
});

test("restaurar devuelve lo que falta con su tipo, y no lo que alguien borró", async () => {
  const { a, correr, borrar, dichos } = montar();
  await correr(guardar);
  borrar(PLANO);
  await correr(guardar);
  a.objetos.delete(LOGO); // perdido
  a.poner("hw/uuv/mecanica/00000003-0000-4000-8000-000000000000-pieza.stl", "roto"); // dañado
  await correr(restaurar);
  assert.deepEqual(a.objetos.get(LOGO), { cuerpo: Buffer.from("png"), tipo: "image/png" });
  assert.equal(String(a.objetos.get("hw/uuv/mecanica/00000003-0000-4000-8000-000000000000-pieza.stl").cuerpo), "stl");
  assert.ok(!a.objetos.has(PLANO));
  assert.equal(dichos.at(-1), "Archivos restaurados: 2. Ya estaban: 0.");
});

test("un original dañado o perdido no toca su copia ni cuenta como borrado: avisa y se puede restaurar", async () => {
  const { a, r, correr, bajas } = montar();
  await correr(guardar);
  a.poner(PIEZA, "roto");
  a.objetos.delete(LOGO); // la base lo sigue usando
  a.poner("hw/uuv/mecanica/00000004-0000-4000-8000-000000000000-nuevo.pdf", "nuevo");
  for (const dias of [0, DIAS_BAJA + 1]) {
    await assert.rejects(correr(guardar, HOY + dias * DIA), (e) => e instanceof Fallo && /hay 1 archivos que ya no son como su copia y faltan 1 que nadie borró/.test(e.message));
  }
  assert.equal(String(r.objetos.get(CARPETA + PIEZA).cuerpo), "stl");
  assert.ok([...r.objetos.keys()].some((k) => k.endsWith("nuevo.pdf")), "lo nuevo se copia igual");
  assert.deepEqual(bajas(), {});
  await correr(restaurar);
  assert.deepEqual([PIEZA, LOGO].map((k) => String(a.objetos.get(k).cuerpo)), ["stl", "png"]);
  await correr(guardar);
});

test("un archivo en uso que falta y del que no hay copia también se avisa", async () => {
  const { a, correr } = montar();
  a.objetos.delete(LOGO);
  await assert.rejects(correr(guardar), (e) => e instanceof Fallo && /Faltan otros 1 de los que no hay copia/.test(e.message) && !e.message.includes("uuv"));
});

test("una copia sin comprobar nunca pisa el original ni se da por buena", async () => {
  const { a, r, correr } = montar();
  r.poner(CARPETA + PIEZA, "a medias"); // el proceso anterior se cortó antes de comprobarla
  await assert.rejects(correr(guardar), (e) => e instanceof Fallo && /hay 0 archivos .* faltan 0 .*Otros 1 no coinciden/.test(e.message));
  await assert.rejects(correr(restaurar), (e) => e instanceof Fallo && /^1 copias no se llegaron a comprobar/.test(e.message));
  assert.equal(String(a.objetos.get(PIEZA).cuerpo), "stl");
  r.objetos.delete(CARPETA + PIEZA);
  await correr(guardar);
  // Una copia comprobada que después cambia deja de valer.
  r.poner(CARPETA + LOGO, "otra");
  a.objetos.delete(LOGO);
  await assert.rejects(correr(restaurar), Fallo);
  assert.ok(!a.objetos.has(LOGO));
});

test("bajas: siguen aunque la base recuperada no las recuerde, y un intento descartado del mismo id no es una pérdida", async () => {
  const { a, r, base, correr, borrar, bajas } = montar();
  const intento = LOGO.replace("foto", "intento");
  a.poner(intento, "png");
  await correr(guardar);
  a.objetos.delete(intento); // la base usa LOGO, con el mismo id
  borrar(PLANO);
  await correr(guardar);
  assert.deepEqual(bajas(), { [PLANO]: HOY });
  base.borrados.clear();
  await correr(guardar, HOY + DIA);
  assert.deepEqual(bajas(), { [PLANO]: HOY });
  await correr(restaurar);
  assert.ok(!a.objetos.has(PLANO));
  await correr(guardar, HOY + (DIAS_BAJA + 1) * DIA);
  assert.ok(!r.objetos.has(CARPETA + PLANO));
});

test("archivosEnBase: lee de la exportación los archivos en uso y los borrados, por proyecto", () => {
  const db = crearD1();
  const [vivo, borrado] = [enBase(LOGO).slice(4), enBase(PLANO).slice(4)];
  db.sqlite.exec(`INSERT INTO claves (k, tipo) VALUES ('hw:arch:uuv', 'hash'), ('hw:arch:borrados:uuv', 'set'), ('hw:otra', 'hash');
    INSERT INTO hash (k, campo, v) VALUES ('hw:arch:uuv', '${vivo}', '${JSON.stringify({ blobUrl: LOGO })}'), ('hw:otra', 'x', '{}');
    INSERT INTO conjunto (k, m) VALUES ('hw:arch:borrados:uuv', '${borrado}')`);
  const texto = (v) => (v === null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
  const filas = (t) => db.sqlite.prepare(`SELECT * FROM ${t}`).all().map((f) => `INSERT INTO ${t} VALUES (${Object.values(f).map(texto).join(",")});`);
  const migraciones = readdirSync(new URL("../migrations/", import.meta.url)).filter((m) => m.endsWith(".sql")).sort();
  const sql = [
    "CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);",
    ...migraciones.map((m) => `INSERT INTO d1_migrations (name) VALUES ('${m}');`),
    ...migraciones.map((m) => readFileSync(new URL(`../migrations/${m}`, import.meta.url), "utf8")),
    ...["claves", "hash", "conjunto"].flatMap(filas),
  ].join("\n");
  db.cerrar();
  assert.deepEqual(archivosEnBase(sql), { borrados: new Set([`uuv/${borrado}`]), vivos: new Set([LOGO]) });
});

test("sin bucket privado no copia, y sin secretos lo dice", async () => {
  const { r, correr } = montar({ publico: true });
  await assert.rejects(correr(guardar), /No hay garantía de que el bucket/);
  assert.equal(r.objetos.size, 0);
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  const cli = (args, env = {}) => spawnSync(process.execPath, ["tools/respaldo-archivos.mjs", ...args], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env } });
  assert.match(cli(["guardar"]).stderr, /::error::Uso:/);
  assert.match(cli(["guardar", "x.sql"]).stderr, /::error::.*falta CLOUDFLARE_API_TOKEN/);
  assert.match(cli([]).stderr, /::error::Uso:/);
  assert.match(cli(["guardar", "x.sql"], { CLOUDFLARE_API_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "c", BUCKET_RESPALDOS: "docs-hardware" }).stderr, /distinto del de archivos/);
});

test("respaldo-d1.yml: los archivos van después de la base, y su fecha, después de copiarlos", () => {
  const y = readFileSync(new URL("../.github/workflows/respaldo-d1.yml", import.meta.url), "utf8");
  const orden = ["respaldo-d1.mjs guardar", "mantenimiento:base", "respaldo-archivos.mjs guardar", "mantenimiento:archivos"].map((t) => y.indexOf(t));
  assert.ok(orden.every((n, i) => n > (orden[i - 1] ?? 0)), orden.join());
});
