// Aviso de publicación y copias detenidas, y la lista de relevo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";
import { crearHandler } from "../lib/roles-core.mjs";
import { revisarTareas } from "../src/lib/estado-portal.ts";
import { avisarEstadoPortal, estadoSinComprobar } from "../src/scripts/estado-portal.ts";

const leer = (r) => readFileSync(new URL(`../${r}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const HOY = Date.parse("2027-02-10T12:00:00Z");
const hace = (dias) => new Date(HOY - dias * 864e5).toISOString();

test("revisarTareas: margen de 3 días para publicar y de 10 para la copia; sin fecha cuenta como atrasada", () => {
  const ver = (f) => revisarTareas(f, HOY).map((t) => t.atrasada);
  assert.deepEqual(ver({ construido: hace(1), base: hace(8), archivos: hace(8) }), [false, false, false]);
  assert.deepEqual(ver({ construido: hace(4), base: hace(11), archivos: hace(8) }), [true, true, false]);
  assert.deepEqual(ver({ construido: "", base: null }), [true, true, true]);
  assert.deepEqual(ver({ construido: hace(-1), base: "mañana", archivos: null }), [false, true, true]);
  const [pub, base] = revisarTareas({ construido: hace(4.5), base: null }, HOY);
  assert.equal(pub.texto, "La última fue hace 4 días. Debería haber una cada día.");
  assert.equal(base.texto, "Todavía no hay ninguna copia guardada.");
});

test("portada: solo aparece si algo se atrasó, y un fallo del servidor no alarma", async () => {
  const montar = (modo) => new JSDOM(`<div data-estado-portal="${modo}" data-construido="${new Date().toISOString()}" hidden><a href="/admin/">Ver</a></div>`).window.document;
  const da = (cuerpo, status = 200) => async () => Response.json(cuerpo, { status });
  const zona = (d) => d.querySelector("[data-estado-portal]");

  const bien = montar("atrasos");
  await avisarEstadoPortal(bien, da({ base: new Date().toISOString(), archivos: new Date().toISOString() }));
  assert.equal(zona(bien).hidden, true);

  const mal = montar("atrasos");
  await avisarEstadoPortal(mal, da({ base: null, archivos: new Date().toISOString() }));
  assert.equal(zona(mal).hidden, false);
  assert.equal(zona(mal).querySelectorAll("li").length, 1);
  assert.match(zona(mal).textContent, /Copia de la base.*Ver/);

  const caido = montar("atrasos");
  await avisarEstadoPortal(caido, da({}, 503));
  assert.equal(zona(caido).hidden, true);

  const panel = montar("todo");
  await avisarEstadoPortal(panel, da({ base: new Date().toISOString(), archivos: new Date().toISOString() }));
  assert.equal(zona(panel).querySelectorAll("li").length, 3);
  await avisarEstadoPortal(panel, da({}, 503));
  assert.match(zona(panel).textContent, /No se pudo comprobar/);

  // Si /auth/me no contesta, tampoco se queda en «Comprobando…».
  const [sinSesion, portada] = [montar("todo"), montar("atrasos")];
  for (const d of [sinSesion, portada]) estadoSinComprobar(d);
  assert.match(zona(sinSesion).textContent, /No se pudo comprobar/);
  assert.equal(zona(portada).hidden, true);
  assert.match(leer("src/layouts/Base.astro"), /else if \(!me\) estadoSinComprobar\(document\)/);
});

test("GET /api/admin/roles?estado=1: solo administradores, con la fecha que escribe el workflow", async () => {
  const secreto = "s".repeat(40);
  const DB = crearD1();
  const h = crearHandler({ env: { SESSION_SECRET: secreto, ADMIN_USERS: "jefa", DB }, proyectos: [] });
  const pedir = async (login) => {
    const cuerpo = Buffer.from(JSON.stringify({ login, iat: Date.now(), exp: Date.now() + 864e5 })).toString("base64url");
    const firma = createHmac("sha256", secreto).update(cuerpo).digest("base64url");
    const r = await h(new Request("https://docs.ejemplo.dev/api/admin/roles?estado=1", { headers: { cookie: `docs_session=${cuerpo}.${firma}` } }));
    return [r.status, await r.json()];
  };
  assert.deepEqual(await pedir("jefa"), [200, { base: null, archivos: null }]);
  assert.equal((await pedir("otra"))[0], 403);

  // La sentencia del workflow, tal cual, dos veces: la segunda actualiza.
  const sql = leer(".github/workflows/respaldo-d1.yml").match(/--command "(INSERT INTO claves[^"]+)"/)[1];
  await DB.prepare(sql).run();
  await DB.prepare(sql).run();
  const [, { base }] = await pedir("jefa");
  assert.match(base, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.equal(revisarTareas({ base })[1].atrasada, false);
});

test("respaldo-d1.yml: la fecha se apunta después de guardar la copia", () => {
  const y = leer(".github/workflows/respaldo-d1.yml");
  assert.ok(y.indexOf("mantenimiento:base") > y.indexOf("respaldo-d1.mjs guardar"));
});

test("docs/relevo.md nombra todos los secretos que vencen y /admin/ lleva a él", () => {
  const d = leer("docs/relevo.md");
  for (const s of ["CLOUDFLARE_API_TOKEN", "DOCS_GITHUB_TOKEN", "DEPLOY_DISPATCH_TOKEN", "DOCS_SITE_DISPATCH_TOKEN", "ADMIN_USERS", "ALLOWED_USERS", "GITHUB_CLIENT_ID"]) assert.ok(d.includes(s), s);
  assert.match(leer("src/pages/admin/index.astro"), /docs\/relevo\.md/);
});
