// Lote O1b (PWA instalable): el manifest y sus tres iconos son públicos en el Worker, como /sw.js en O1a. El navegador
// pide el manifest sin cookies (<link rel="manifest"> sin crossorigin) y los iconos al instalar, así que detrás del
// login la instalación falla. Solo GET/HEAD a la ruta exacta y sin Authorization; con Cache-Control: no-cache (revalidan
// con ETag; sin "public" para que ninguna caché compartida guarde nada servido antes del login). Lista cerrada de rutas
// exactas: sin prefijos, comodines ni normalización. Todo lo demás sigue con login y no-store; la CSP no cambia.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { DEMO } from "./fixtures/acceso-demo.mjs";

const SECRET = "o".repeat(40);
const ORIGIN = "https://docs.ejemplo.dev";

const GLOBALES = {
  "content-security-policy": "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "cross-origin-opener-policy": "same-origin",
};

const PUBLICAS = ["/manifest.webmanifest", "/icono-192.png", "/icono-512.png", "/icono-maskable-512.png"];

class HeadersInmutables extends Headers {
  set() { throw new TypeError("immutable"); }
  append() { throw new TypeError("immutable"); }
  delete() { throw new TypeError("immutable"); }
}

// env.ASSETS falso: cabeceras inmutables como Workers Static Assets. El manifest sale con un tipo genérico para
// comprobar que el Worker fija application/manifest+json.
function crearEnv() {
  const llamadas = [];
  const ASSETS = {
    async fetch(req) {
      const r = req instanceof Request ? req : new Request(req);
      const path = new URL(r.url).pathname;
      llamadas.push(path);
      const tipo = path.endsWith(".png") ? "image/png" : path.endsWith(".webmanifest") ? "application/octet-stream" : path.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8";
      const res = new Response(path.endsWith(".webmanifest") ? '{"name":"VantTec Docs"}' : "x", {
        status: 200,
        headers: { "content-type": tipo, "cache-control": "public, max-age=0, must-revalidate", etag: '"abc"' },
      });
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

async function pedir(path, { cookie, method = "GET", headers = {}, env } = {}) {
  const worker = (await import("../worker/index.mjs")).crearWorker({ restringidos: DEMO });
  const e = env ?? crearEnv().env;
  const req = new Request(`${ORIGIN}${path}`, { method, headers: { ...headers, ...(cookie ? { cookie } : {}) } });
  return worker.fetch(req, e, { waitUntil() {}, passThroughOnException() {} });
}

test("o1b · GET y HEAD al manifest y a los iconos sin sesión: ASSETS, no-cache, cabeceras globales, sin cookies", async () => {
  for (const path of PUBLICAS) {
    for (const method of ["GET", "HEAD"]) {
      const { env, llamadas } = crearEnv();
      const res = await pedir(path, { env, method });
      const q = `${method} ${path}`;
      assert.equal(res.status, 200, q);
      assert.deepEqual(llamadas, [path], q);
      assert.equal(res.headers.get("cache-control"), "no-cache", q);
      for (const [k, v] of Object.entries(GLOBALES)) assert.equal(res.headers.get(k), v, `${q} ${k}`);
      assert.deepEqual(res.headers.getSetCookie(), [], q);
      assert.equal(res.headers.get("location"), null, q);
      assert.equal(res.headers.get("clear-site-data"), null, q);
    }
  }
});

test("o1b · el manifest se sirve como application/manifest+json y los iconos como image/png", async () => {
  const m = await pedir("/manifest.webmanifest");
  assert.equal(m.headers.get("content-type"), "application/manifest+json");
  for (const path of PUBLICAS.slice(1)) {
    const res = await pedir(path);
    assert.equal(res.headers.get("content-type"), "image/png", path);
  }
});

test("o1b · con sesión responden igual (no-cache, sin private ni no-store)", async () => {
  for (const path of PUBLICAS) {
    const { env, llamadas } = crearEnv();
    const res = await pedir(path, { env, cookie: sesion("ana") });
    assert.equal(res.status, 200, path);
    assert.deepEqual(llamadas, [path], path);
    assert.equal(res.headers.get("cache-control"), "no-cache", path);
    assert.deepEqual(res.headers.getSetCookie(), [], path);
  }
});

test("o1b · con Authorization pasan por la puerta del Bearer (no se sirven como públicas)", async () => {
  for (const path of PUBLICAS) {
    for (const auth of ["Bearer vts_" + "a".repeat(43), "Bearer x", "Basic eDp5"]) {
      const { env, llamadas } = crearEnv();
      const res = await pedir(path, { env, headers: { Authorization: auth } });
      assert.notEqual(res.status, 200, `${path} ${auth}`);
      assert.notEqual(res.headers.get("cache-control"), "no-cache", `${path} ${auth}`);
      if (auth.startsWith("Bearer")) assert.deepEqual(llamadas, [], `${path} ${auth}`);
    }
  }
});

test("o1b · variantes que NO son públicas: otros métodos, mayúsculas, barra final, codificadas, .., prefijos y parecidas", async () => {
  const casos = [
    ["POST", "/manifest.webmanifest"],
    ["PUT", "/icono-192.png"],
    ["DELETE", "/icono-512.png"],
    ["OPTIONS", "/icono-maskable-512.png"],
    ["GET", "/Manifest.webmanifest"],
    ["GET", "/MANIFEST.WEBMANIFEST"],
    ["GET", "/icono-192.PNG"],
    ["GET", "/Icono-512.png"],
    ["GET", "/manifest.webmanifest/"],
    ["GET", "/icono-192.png/"],
    ["GET", "/manifest.json"],
    ["GET", "/manifest.webmanifest.map"],
    ["GET", "/manifest.webmanifestx"],
    ["GET", "/icono-1920.png"],
    ["GET", "/icono-19.png"],
    ["GET", "/icono-.png"],
    ["GET", "/icono-maskable-192.png"],
    ["GET", "/icono-192.png.map"],
    ["GET", "/%6Danifest.webmanifest"],
    ["GET", "/manifest%2Ewebmanifest"],
    ["GET", "/icono-192%2Epng"],
    ["GET", "/icono-192.png%00"],
    ["GET", "/icono-192.png;x"],
    ["GET", "/uuv/manifest.webmanifest"],
    ["GET", "/uuv/icono-192.png"],
    ["GET", "/x/..%2Fmanifest.webmanifest"],
    ["GET", "/%2E%2E%2Fmanifest.webmanifest"],
    ["GET", "/admin/icono-192.png"],
    ["GET", "//icono-192.png"],
    ["GET", "/icono-192.png/../uuv/"],
    ["GET", "/logo-mark.png"],
    ["GET", "/apple-touch-icon.png"],
    ["GET", "/favicon-32.png"],
    ["GET", "/sin-conexion/"],
    ["GET", "/uuv/"],
  ];
  for (const [method, path] of casos) {
    const { env, llamadas } = crearEnv();
    const res = await pedir(path, { env, method });
    const q = `${method} ${path}`;
    assert.notEqual(res.status, 200, q);
    assert.notEqual(res.headers.get("cache-control"), "no-cache", q);
    assert.deepEqual(llamadas, [], `${q}: no debe llegar a ASSETS sin sesión`);
  }
});

test("o1b · el resto de respuestas conserva no-store (también los iconos que ya existían)", async () => {
  for (const path of ["/uuv/", "/sin-conexion/", "/favicon-32.png", "/apple-touch-icon.png", "/logo-mark.png", "/_astro/Base.css"]) {
    const res = await pedir(path, { cookie: sesion("ana") });
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get("cache-control"), "private, no-store", path);
  }
  const me = await pedir("/auth/me", { cookie: sesion("ana") });
  assert.match(me.headers.get("cache-control") ?? "", /no-store/);
});

test("o1b · la CSP no cambia en las rutas públicas ni en las páginas", async () => {
  for (const [path, cookie] of [...PUBLICAS.map((p) => [p, undefined]), ["/uuv/", sesion("ana")]]) {
    const res = await pedir(path, { cookie });
    assert.equal(res.headers.get("content-security-policy"), GLOBALES["content-security-policy"], path);
  }
});

test("o1b · /admin y /api/admin siguen exigiendo login (no se abren con el manifest)", async () => {
  for (const path of ["/admin/", "/admin/proyectos/nuevo/"]) {
    const res = await pedir(path);
    assert.equal(res.status, 302, path);
    assert.match(res.headers.get("location") ?? "", /^\/auth\/login\?next=/, path);
  }
  const api = await pedir("/api/admin/roles");
  assert.notEqual(api.status, 200);
});
