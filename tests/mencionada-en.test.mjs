// «Mencionada en»: qué cuenta como enlace a una página de hardware y qué devuelve la API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { crearHandler } from "../lib/hardware-core.mjs";
import { enlazaA } from "../lib/enlaces-hardware.mjs";
import { ocultarCodigoEnLinea } from "../lib/texto-md.mjs";
import { enlacesMencionada } from "../src/lib/hardware-editor.ts";
import { clienteD1 } from "../lib/almacen-d1.mjs";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";
import { almacenMemoria } from "./fixtures/almacen-memoria.mjs";

const SECRET = "s".repeat(40);
const destino = { proyecto: "uuv", desde: "mecanica", disciplina: "electronica", slug: "placa" };

test("código en línea que sigue en otra línea de la cita, también sin «>»", () => {
  const ver = (md) => ocultarCodigoEnLinea(md.split("\n")).join("\n").includes("[a](no.md)");
  for (const md of ["> texto `x\n[a](no.md) `y", "> texto `x\nsigue\n> [a](no.md) `y", ">> texto `x\n> [a](no.md) `y", "texto `x\n    ***\n[a](no.md) `y", "texto `x\n    # b\n[a](no.md) `y", "> texto `x\n===\n[a](no.md) `y", "- texto `x\n===\n[a](no.md) `y", "  texto `x\n    ===\n[a](no.md) `y"]) assert.equal(ver(md), false, md);
  for (const md of ["texto `x\n> [a](no.md) `y", "> texto `x\n\n[a](no.md) `y", "> texto `x\n***\n[a](no.md) `y", "texto `x\n   ***\n[a](no.md) `y", "- texto `x\n    ***\n  [a](no.md) `y", "- uno `x\n    - [a](no.md) `y", "- - uno `x\n      - [a](no.md) `y", "-\tuno `x\n      - [a](no.md) `y", "-   uno `x\n      - [a](no.md) `y", "- # Nota `x\n  [a](no.md) `y", "> título `x\n> ===\n[a](no.md) `y", "título `x\n--\n[a](no.md) `y", "título `x\n   ===\n[a](no.md) `y", "1.  a\n\n    título `x\n    ===\n    [a](no.md) `y"]) assert.equal(ver(md), true, md);
});

test("enlazaA: rutas del portal, relativas y definiciones; ni código, ni otras páginas, ni otros sitios", () => {
  for (const md of ["[p](/uuv/electronica/?p=placa)", "[p](/uuv/electronica/?p=placa#pines)", "[p](../electronica/?p=placa)", "[p]\n\n[p]: /uuv/electronica/?p=placa", "| [p](/uuv/electronica/?p=placa) |"]) {
    assert.equal(enlazaA(md, destino), true, md);
  }
  assert.equal(enlazaA("[p](?p=placa)", { ...destino, desde: "electronica" }), true);
  for (const md of ["la placa", "[p](?p=placa)", "[p](/uuv/electronica/?p=placa-2)", "[p](/usv/electronica/?p=placa)", "[p](https://otro.example/uuv/electronica/?p=placa)", "`[p](/uuv/electronica/?p=placa)`", "```\n[p](/uuv/electronica/?p=placa)\n```", "[p](https://[/?p=placa)"]) {
    assert.equal(enlazaA(md, destino), false, md);
  }
});

function montar() {
  const redis = almacenMemoria();
  const proyectos = [
    { id: "uuv", disciplinas: { electronica: { editores: [] }, mecanica: { editores: [] } } },
    { id: "secreto", disciplinas: { electronica: { editores: [] } } },
  ];
  const h = crearHandler({ env: { SESSION_SECRET: SECRET }, redis, proyectos, restringidos: { secreto: ["otra"] }, plantillas: {} });
  const pagina = (p, d, slug, md) => ["HSET", `hw:pag:${p}:${d}:${slug}`, "titulo", slug, "md", md, "version", "1"];
  const indice = (p, d, slugs) => ["SET", `hw:${p}:${d}:indice`, JSON.stringify(slugs.map((slug) => ({ slug, titulo: `T ${slug}` })))];
  const cargar = redis.exec([
    indice("uuv", "electronica", ["placa", "cables", "nada"]),
    indice("uuv", "mecanica", ["montaje"]),
    indice("secreto", "electronica", ["oculta"]),
    pagina("uuv", "electronica", "placa", "[yo](/uuv/electronica/?p=placa)"),
    pagina("uuv", "electronica", "cables", "[x](?p=placa)"),
    pagina("uuv", "electronica", "nada", "[x](https://portal.invalid/uuv/electronica/?p=placa)"),
    pagina("uuv", "mecanica", "montaje", "[x](https://docs.example/uuv/electronica/?p=placa)"),
    pagina("secreto", "electronica", "oculta", "[x](/uuv/electronica/?p=placa)"),
  ]);
  const b = Buffer.from(JSON.stringify({ login: "ana", exp: Date.now() + 864e5 })).toString("base64url");
  const cookie = `docs_session=${b}.${createHmac("sha256", SECRET).update(b).digest("base64url")}`;
  return async (query) => (await cargar, h(new Request(`https://docs.example/api/hardware/?${new URLSearchParams(query)}`, { headers: { cookie } })));
}

test("API: páginas del mismo proyecto que enlazan, sin contarse a sí misma ni revelar otros proyectos", async () => {
  const pedir = montar();
  const r = await pedir({ proyecto: "uuv", disciplina: "electronica", menciona: "placa" });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).mencionada, [
    { disciplina: "electronica", slug: "cables", titulo: "T cables" },
    { disciplina: "mecanica", slug: "montaje", titulo: "T montaje" },
  ]);
  assert.equal((await pedir({ proyecto: "uuv", disciplina: "electronica", menciona: "../x" })).status, 400);
  assert.equal((await pedir({ proyecto: "secreto", disciplina: "electronica", menciona: "oculta" })).status, 403);
});

test("las menciones omiten el código multilínea y los cercos de citas", () => {
  const p = "[p](/uuv/electronica/?p=placa)";
  for (const md of ["`ejemplo\n" + p + "\nfin`", "``a `\n" + p + "\n``", "> ~~~\n> " + p + "\n> ~~~"]) {
    assert.equal(enlazaA(md, destino), false);
    assert.equal(enlazaA(md + "\n" + p, destino), true);
  }
});

test("D1: Mencionada en llega a la última de más de 200 páginas y omite enlaces propios y en código", async (t) => {
  const DB = crearD1();
  t.after(() => DB.cerrar());
  const redis = clienteD1(DB);
  const proyectos = [{ id: "uuv", disciplinas: { electronica: {}, mecanica: {} } }];
  const h = crearHandler({ env: { DB, SESSION_SECRET: SECRET }, redis, proyectos, restringidos: {} });
  const paginas = Array.from({ length: 203 }, (_, i) => ({ slug: `p${i}`, titulo: `Hoja ${i}` }));
  const enlace = "[x](../electronica/?p=%70laca)";
  await redis.exec([
    ["SET", "hw:uuv:electronica:indice", JSON.stringify([{ slug: "placa", titulo: "Placa" }])],
    ["HSET", "hw:pag:uuv:electronica:placa", "version", 1, "md", "[yo](?p=placa)"],
    ["SET", "hw:uuv:mecanica:indice", JSON.stringify(paginas)],
    ...paginas.map(({ slug }) => ["HSET", `hw:pag:uuv:mecanica:${slug}`, "version", 1, "md",
      slug === "p202" ? `${enlace} ${enlace}` : slug === "p201" ? "[x](https://docs.example/uuv/electronica/?p=placa) [y](https://otro.example/uuv/electronica/?p=nada)" : "`" + enlace + "` [otro](?p=placa)"]),
  ]);
  const b = Buffer.from(JSON.stringify({ login: "ana", exp: Date.now() + 864e5 })).toString("base64url");
  const cookie = `docs_session=${b}.${createHmac("sha256", SECRET).update(b).digest("base64url")}`;
  const consultar = async () => (await h(new Request("https://docs.example/api/hardware/?proyecto=uuv&disciplina=electronica&menciona=placa", { headers: { cookie } }))).json();
  let r = await consultar();
  assert.deepEqual(r, { mencionada: [], parcial: true });
  for (let i = 0; i < 25 && r.parcial; i++) r = await consultar();
  const [p201, p202] = ["p201", "p202"].map((slug) => ({ disciplina: "mecanica", slug, titulo: slug.replace("p", "Hoja ") }));
  assert.deepEqual(r, { mencionada: [p201, p202] });
  await redis.exec([["HSET", "hw:pag:uuv:mecanica:p202", "version", 2, "md", "nada"], ["HSET", "hw:pag:uuv:mecanica:p201", "version", 2, "md", "[x](https://otro.example/uuv/electronica/?p=placa)"]]);
  assert.deepEqual(await consultar(), { mencionada: [] });
});

test("enlacesMencionada: arma la dirección y descarta lo que no tenga la forma esperada", () => {
  assert.deepEqual(enlacesMencionada("uuv", [{ disciplina: "mecanica", slug: "a b", titulo: "A" }, { disciplina: "../x", slug: "a", titulo: "B" }, null]), [{ titulo: "A", href: "/uuv/mecanica/?p=a%20b" }]);
  assert.deepEqual(enlacesMencionada("uuv", undefined), []);
});

test("enlazaA: la dirección puede ir escrita en %xx, y un bloque de código dentro de una lista no se come lo que sigue", () => {
  for (const md of ["[p](/uuv/electronica/?p=%70laca)", "[p](/uuv/%65lectronica/?p=placa)", "- paso\n\n  ```\n  x\n  ```\n\n[p](/uuv/electronica/?p=placa)"]) assert.equal(enlazaA(md, destino), true, md);
  for (const md of ["- paso\n\n  ```\n  [p](/uuv/electronica/?p=placa)\n  ```", "[p](/uuv/electronica/?p=%E0%A4%A)"]) assert.equal(enlazaA(md, destino), false, md);
});
