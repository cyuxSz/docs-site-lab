// «Mencionada en»: qué cuenta como enlace a una página de hardware y qué devuelve la API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { crearHandler } from "../lib/hardware-core.mjs";
import { enlazaA } from "../lib/enlaces-hardware.mjs";
import { enlacesMencionada } from "../src/lib/hardware-editor.ts";
import { almacenMemoria } from "./fixtures/almacen-memoria.mjs";

const SECRET = "s".repeat(40);
const destino = { proyecto: "uuv", desde: "mecanica", disciplina: "electronica", slug: "placa" };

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

test("enlacesMencionada: arma la dirección y descarta lo que no tenga la forma esperada", () => {
  assert.deepEqual(enlacesMencionada("uuv", [{ disciplina: "mecanica", slug: "a b", titulo: "A" }, { disciplina: "../x", slug: "a", titulo: "B" }, null]), [{ titulo: "A", href: "/uuv/mecanica/?p=a%20b" }]);
  assert.deepEqual(enlacesMencionada("uuv", undefined), []);
});

test("enlazaA: la dirección puede ir escrita en %xx, y un bloque de código dentro de una lista no se come lo que sigue", () => {
  for (const md of ["[p](/uuv/electronica/?p=%70laca)", "[p](/uuv/%65lectronica/?p=placa)", "- paso\n\n  ```\n  x\n  ```\n\n[p](/uuv/electronica/?p=placa)"]) assert.equal(enlazaA(md, destino), true, md);
  for (const md of ["- paso\n\n  ```\n  [p](/uuv/electronica/?p=placa)\n  ```", "[p](/uuv/electronica/?p=%E0%A4%A)"]) assert.equal(enlazaA(md, destino), false, md);
});
