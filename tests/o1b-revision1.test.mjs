// Lote O1b, revisión 1.
// 1. Rutas públicas exactas (/sw.js, manifest e iconos): si ASSETS no da 200 ni 304 (con "not_found_handling": "404-page"
//    daría la página 404 del sitio, que lista proyectos), el Worker responde 404 con cuerpo vacío y no-store, sin reenviar
//    el cuerpo ni las cabeceras de ASSETS. Con 200 y 304 nada cambia.
// 2. El chip «Sin conexión» en ≤760 px es position: absolute bajo la cabecera: pointer-events: none para no tapar las pestañas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHmac } from "node:crypto";
import { DEMO } from "./fixtures/acceso-demo.mjs";

const SECRET = "o".repeat(40);
const ORIGIN = "https://docs.ejemplo.dev";
const PUBLICAS = ["/sw.js", "/manifest.webmanifest", "/icono-192.png", "/icono-512.png", "/icono-maskable-512.png"];
const HTML_404 = '<!doctype html><html><body><h1>No encontrado</h1><a href="/uuv/">UUV · uuv_software</a></body></html>';

class HeadersInmutables extends Headers {
  set() { throw new TypeError("immutable"); }
  append() { throw new TypeError("immutable"); }
  delete() { throw new TypeError("immutable"); }
}

// env.ASSETS falso que responde siempre con `status` (cabeceras inmutables, como Workers Static Assets).
function crearEnv(status) {
  const llamadas = [];
  const ASSETS = {
    async fetch(req) {
      const r = req instanceof Request ? req : new Request(req);
      const path = new URL(r.url).pathname;
      llamadas.push(path);
      let res;
      if (status === 200) {
        const tipo = path.endsWith(".png") ? "image/png" : path.endsWith(".js") ? "text/javascript" : "application/octet-stream";
        res = new Response(path.endsWith(".webmanifest") ? '{"name":"VantTec Docs"}' : "x", {
          status, headers: { "content-type": tipo, "cache-control": "public, max-age=0, must-revalidate", etag: '"abc"' },
        });
      } else if (status === 304) {
        res = new Response(null, { status, headers: { etag: '"abc"', "cache-control": "public, max-age=0, must-revalidate" } });
      } else {
        const headers = { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600", etag: '"html"', "x-asset": "1" };
        if (status >= 300 && status < 400) headers.location = "/uuv/";
        res = new Response(HTML_404, { status, headers });
      }
      Object.defineProperty(res, "headers", { value: new HeadersInmutables(res.headers) });
      return res;
    },
  };
  const env = { GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "csecret", SESSION_SECRET: SECRET, ALLOWED_ORG: "vanttec", ALLOWED_USERS: "", ASSETS };
  return { env, llamadas };
}

function sesion(login) {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
  const mac = createHmac("sha256", SECRET).update(body).digest("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${mac}`)}`;
}

async function pedir(path, { method = "GET", env, cookie } = {}) {
  const worker = (await import("../worker/index.mjs")).crearWorker({ restringidos: DEMO });
  const req = new Request(`${ORIGIN}${path}`, { method, headers: cookie ? { cookie } : {} });
  return worker.fetch(req, env, { waitUntil() {}, passThroughOnException() {} });
}

for (const status of [404, 500, 302, 301]) {
  test(`o1b r1 · rutas públicas con ASSETS ${status}: 404 vacío, no-store, sin HTML ni cabeceras de ASSETS`, async () => {
    for (const path of PUBLICAS) {
      for (const method of ["GET", "HEAD"]) {
        for (const cookie of [undefined, sesion("cyuxSz")]) {
          const { env, llamadas } = crearEnv(status);
          const res = await pedir(path, { method, env, cookie });
          const q = `${method} ${path} (ASSETS ${status}${cookie ? ", con sesión" : ""})`;
          assert.deepEqual(llamadas, [path], q);
          assert.equal(res.status, 404, q);
          const cuerpo = await res.text();
          assert.equal(cuerpo, "", `${q}: cuerpo vacío`);
          assert.ok(!cuerpo.includes("uuv_software"), q);
          assert.equal(res.headers.get("cache-control"), "no-store", q);
          assert.ok(!/html/i.test(res.headers.get("content-type") ?? ""), `${q}: sin content-type HTML`);
          assert.notEqual(res.headers.get("content-type"), "application/manifest+json", q);
          assert.equal(res.headers.get("location"), null, q);
          assert.equal(res.headers.get("etag"), null, q);
          assert.equal(res.headers.get("x-asset"), null, q);
          assert.deepEqual(res.headers.getSetCookie(), [], q);
          assert.equal(res.headers.get("x-frame-options"), "DENY", `${q}: conserva las cabeceras globales`);
        }
      }
    }
  });
}

test("o1b r1 · rutas públicas con ASSETS 200: siguen igual (no-cache, tipo del manifest, cuerpo de ASSETS)", async () => {
  for (const path of PUBLICAS) {
    for (const method of ["GET", "HEAD"]) {
      const { env } = crearEnv(200);
      const res = await pedir(path, { method, env });
      const q = `${method} ${path}`;
      assert.equal(res.status, 200, q);
      assert.equal(res.headers.get("cache-control"), "no-cache", q);
      assert.equal(res.headers.get("etag"), '"abc"', q);
      if (path === "/manifest.webmanifest") assert.equal(res.headers.get("content-type"), "application/manifest+json", q);
      if (path.endsWith(".png")) assert.equal(res.headers.get("content-type"), "image/png", q);
      if (method === "GET") assert.equal(await res.text(), path.endsWith(".webmanifest") ? '{"name":"VantTec Docs"}' : "x", q);
    }
  }
});

test("o1b r1 · rutas públicas con ASSETS 304: siguen igual (304, no-cache, ETag)", async () => {
  for (const path of PUBLICAS) {
    for (const method of ["GET", "HEAD"]) {
      const { env } = crearEnv(304);
      const res = await pedir(path, { method, env });
      const q = `${method} ${path}`;
      assert.equal(res.status, 304, q);
      assert.equal(res.headers.get("cache-control"), "no-cache", q);
      assert.equal(res.headers.get("etag"), '"abc"', q);
    }
  }
});

// ---------- CSS del chip ----------

function bloquesMedia760(css) {
  const out = [];
  const re = /@media\s*\(\s*max-width:\s*760px\s*\)\s*\{/g;
  let m;
  while ((m = re.exec(css))) {
    let i = m.index + m[0].length;
    let prof = 1;
    const ini = i;
    while (i < css.length && prof > 0) {
      if (css[i] === "{") prof++;
      else if (css[i] === "}") prof--;
      i++;
    }
    out.push(css.slice(ini, i - 1));
  }
  return out;
}

test("o1b r1 · CSS: en ≤760 px el chip absoluto lleva pointer-events: none (no tapa las pestañas)", () => {
  const css = readFileSync(fileURLToPath(new URL("../src/styles/global.css", import.meta.url)), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const reglas = [];
  for (const b of bloquesMedia760(css)) {
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    while ((m = re.exec(b))) reglas.push({ selector: m[1].trim(), cuerpo: m[2] });
  }
  const chip = reglas.filter((r) => r.selector.split(",").some((s) => s.trim() === ".badge-sin-conexion"));
  assert.ok(chip.length > 0, "falta .badge-sin-conexion dentro de @media (max-width: 760px)");
  assert.ok(chip.some((r) => /position:\s*absolute/.test(r.cuerpo)), "sigue con position: absolute");
  assert.ok(chip.some((r) => /pointer-events:\s*none\s*(;|$)/.test(r.cuerpo)), "pointer-events: none en el chip dentro del media query");
});
