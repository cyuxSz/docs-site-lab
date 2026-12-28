// A quién pedir permiso en un área, qué archivos se admiten y cómo volver a entrar sin perder lo escrito.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { clienteD1 } from "../lib/almacen-d1.mjs";
import { crearHandler } from "../lib/hardware-core.mjs";
import { editoresDeArea } from "../lib/roles-core.mjs";
import { textoPermiso, validarArchivo } from "../src/lib/hardware-editor.ts";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";
import { abrirEditor } from "./fixtures/ola6-editor.mjs";

const SECRET = "s".repeat(40);
const PROYECTOS = [{ id: "uuv", disciplinas: { electronica: { editores: ["Fija"] }, mecanica: {} } }, { id: "secreto", disciplinas: { electronica: { editores: ["oculto"] } } }];
const json = (status, cuerpo) => ({ ok: status < 400, status, headers: new Headers(), json: async () => cuerpo });

function montar(t) {
  const DB = crearD1();
  t.after(() => DB.cerrar());
  const alta = DB.sqlite.prepare("INSERT INTO roles (login, rol, proyecto, disciplina, otorgado_por, creado) VALUES (?, ?, ?, ?, 'jefa', 1)");
  for (const fila of [["ana", "editor", "uuv", "electronica"], ["FIJA", "editor", "uuv", ""], ["meca", "editor", "uuv", "mecanica"], ["global", "editor", "", ""], ["jefa", "admin", "", ""], ["ajeno", "editor", "secreto", "electronica"]]) alta.run(...fila);
  const h = crearHandler({ env: { DB, SESSION_SECRET: SECRET }, redis: clienteD1(DB), proyectos: PROYECTOS, restringidos: { secreto: ["oculto"] } });
  const pedir = (login, proyecto = "uuv", disciplina = "electronica") => {
    const b = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
    const cookie = `docs_session=${b}.${createHmac("sha256", SECRET).update(b).digest("base64url")}`;
    return h(new Request(`https://docs.example/api/hardware/?${new URLSearchParams({ proyecto, disciplina })}`, { headers: { cookie } }));
  };
  return { DB, pedir };
}

test("quien solo lee recibe los editores de esa área; quien edita no los necesita y sin acceso no hay nada", async (t) => {
  const { DB, pedir } = montar(t);
  const lector = await (await pedir("lector")).json();
  assert.equal(lector.editable, false);
  assert.deepEqual(lector.editores, ["ana", "Fija"]);
  assert.equal("editores" in (await (await pedir("ana")).json()), false);
  const cerrado = await pedir("lector", "secreto");
  assert.equal(cerrado.status, 403);
  assert.doesNotMatch(await cerrado.text(), /oculto|ajeno/);
  assert.deepEqual(await editoresDeArea("uuv", "mecanica", { env: { DB }, proyectos: PROYECTOS }), ["FIJA", "meca"]);
  const caida = { prepare() { throw new Error("caída"); } };
  assert.equal(await editoresDeArea("uuv", "mecanica", { env: { DB: caida }, proyectos: PROYECTOS }), null);
});

test("textoPermiso: uno, varios, nadie y sin saberlo; lo que no es un usuario no se muestra", () => {
  assert.match(textoPermiso(["ana"]), /La edita @ana\. .*administrador/);
  assert.match(textoPermiso(["ana", "beto", "<b>", 7]), /La editan @ana y @beto\./);
  assert.match(textoPermiso([]), /nadie la tiene asignada/);
  assert.doesNotMatch(textoPermiso(undefined), /nadie/);
});

test("el área dice a quién pedir permiso solo a quien no puede editar", async (t) => {
  const lector = await abrirEditor(t, { api: (u) => (u.searchParams.has("pagina") ? json(200, { yo: "leo", editable: false, pagina: { slug: "pcb", titulo: "PCB", md: "Texto", autor: "edi", actualizado: "2026-12-03T00:00:00.000Z", version: 3 } }) : u.pathname === "/api/hardware/" ? json(200, { yo: "leo", editable: false, editores: ["edi"], paginas: [{ slug: "pcb", titulo: "PCB" }] }) : null) });
  assert.equal(lector.$("[data-hw-permiso]").hidden, false);
  assert.match(lector.$("[data-hw-permiso]").textContent, /@edi/);
  assert.equal(lector.$(".hw-nueva").hidden, true);
  const editor = await abrirEditor(t);
  assert.equal(editor.$("[data-hw-permiso]").hidden, true);
});

test("el aviso de permiso sigue a la última respuesta, igual que los controles", async (t) => {
  const con = (enIndice, enPagina) => abrirEditor(t, { api: (u) => (u.searchParams.has("pagina") ? json(200, { yo: "leo", editable: enPagina, pagina: { slug: "pcb", titulo: "PCB", md: "Texto", autor: "edi", actualizado: "2026-12-03T00:00:00.000Z", version: 3 } }) : u.pathname === "/api/hardware/" ? json(200, { yo: "leo", editable: enIndice, paginas: [{ slug: "pcb", titulo: "PCB" }] }) : null) });
  for (const [antes, ahora] of [[false, true], [true, false]]) {
    const e = await con(antes, ahora);
    await e.hasta(() => e.$(".hw-nueva").hidden === !ahora, "los controles");
    assert.equal(e.$("[data-hw-permiso]").hidden, ahora);
    assert.equal(/Puedes leer esta área/.test(e.$("[data-hw-permiso]").textContent), !ahora);
  }
});

test("sesión caducada al guardar: el aviso lleva a entrar en otra pestaña y lo escrito sigue ahí", async (t) => {
  const e = await abrirEditor(t, { api: (_u, init) => (init.method === "PUT" ? json(401, { error: "Sesión requerida" }) : null) });
  await e.editar();
  const texto = e.$("#hw-md").value;
  e.$("[data-hw-editor]").dispatchEvent(new e.w.Event("submit", { bubbles: true, cancelable: true }));
  await e.hasta(() => e.$("[data-hw-editor-error] a"), "el enlace");
  const a = e.$("[data-hw-editor-error] a");
  assert.deepEqual([a.getAttribute("href"), a.target, a.rel], ["/auth/login?next=%2Fdemo%2Felectronica%2F%3Fp%3Dpcb", "_blank", "noopener"]);
  assert.equal(e.$("[data-hw-editor]").hidden, false);
  assert.equal(e.$("#hw-md").value, texto);
});

test("un tipo que no vale dice cuáles valen, y «Adjuntar archivos» acepta varios", () => {
  assert.match(validarArchivo({ name: "a.exe", size: 5 }).error, /no permitido\. Se admiten: png, .*csv/);
  const src = readFileSync(new URL("../src/pages/[project]/[disciplina].astro", import.meta.url), "utf8");
  assert.match(src, /<input type="file" id="hw-archivo"[^>]*\bmultiple\b/);
});
