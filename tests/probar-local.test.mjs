import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { abrirEntrada, faltaInstalar, respuesta } from "./navegador/probar.mjs";

const portada = "http://localhost:12345/";
const admin = { name: "docs_session", value: "administrador" };
const lectura = { name: "docs_session", value: "lectora" };

test("instala si falta Wrangler, aunque haya otras dependencias", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "vtdocs-modulos-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const modulos = pathToFileURL(dir + "/");
  assert.equal(faltaInstalar(modulos), true);
  writeFileSync(join(dir, ".package-lock.json"), "{}"); // así queda con «npm install --omit=dev»
  assert.equal(faltaInstalar(modulos), true);
  mkdirSync(join(dir, "wrangler"));
  writeFileSync(join(dir, "wrangler", "package.json"), "{}");
  assert.equal(faltaInstalar(modulos), false);
});

test("un camino equivocado o un POST no entrega la sesión", () => {
  const sesiones = new Map([["/azar/admin", admin]]);
  for (const [metodo, ruta] of [["GET", "/admin"], ["GET", "/azar/admin?otro"], ["POST", "/azar/admin"]]) {
    assert.deepEqual(respuesta(metodo, ruta, portada, sesiones), { codigo: 404, cabeceras: {} });
  }
});

test("cada enlace redirige a la portada con la cookie de esa persona", () => {
  const sesiones = new Map([["/azar/admin", admin], ["/azar/lectura", lectura]]);
  for (const [ruta, cookie] of sesiones) {
    const { codigo, cabeceras } = respuesta("GET", ruta, portada, sesiones);
    assert.equal(codigo, 302);
    assert.equal(cabeceras.Location, portada);
    assert.equal(cabeceras["Set-Cookie"], `docs_session=${cookie.value}; HttpOnly; SameSite=Lax; Path=/`);
  }
});

test("la entrada solo escucha en local y cambia de camino en cada arranque", async (t) => {
  const iniciar = async () => {
    const entrada = await abrirEntrada(portada, admin, lectura);
    t.after(() => entrada.servidor.close());
    assert.equal(entrada.servidor.address().address, "127.0.0.1");
    return entrada;
  };
  const a = await iniciar();
  const b = await iniciar();
  for (const [url, cookie] of [[a.administrador, admin], [a.lectura, lectura]]) {
    assert.equal(new URL(url).hostname, "localhost");
    const r = await fetch(url, { redirect: "manual" });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get("location"), portada);
    assert.equal(r.headers.get("set-cookie"), `docs_session=${cookie.value}; HttpOnly; SameSite=Lax; Path=/`);
  }
  const anterior = new URL(new URL(a.administrador).pathname, b.administrador);
  const r = await fetch(anterior, { redirect: "manual" });
  assert.equal(r.status, 404);
  assert.equal(r.headers.get("set-cookie"), null);
});
