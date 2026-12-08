// Lote O1a (PWA, offline seguro): lo que cambia en el Worker. /sw.js es público (sin rutas ni datos privados) y se
// sirve con Cache-Control: no-cache; todo lo demás sigue detrás del login y con no-store. Cerrar sesión manda solo
// Clear-Site-Data "cache" (caché HTTP); lo guardado por el portal lo borran la página y el service worker.
// La CSP global no cambia: no tiene default-src, script-src, worker-src ni manifest-src, así que no bloquea el
// service worker; aquí se fija que siga sin bloquearlo.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { DEMO } from "./fixtures/acceso-demo.mjs";

const SECRET = "o".repeat(40);
const ORIGIN = "https://docs.ejemplo.dev";
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const GLOBALES = {
  "content-security-policy": "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "cross-origin-opener-policy": "same-origin",
};

class HeadersInmutables extends Headers {
  set() { throw new TypeError("immutable"); }
  append() { throw new TypeError("immutable"); }
  delete() { throw new TypeError("immutable"); }
}

// env.ASSETS falso: responde como Workers Static Assets (cabeceras inmutables) y registra las rutas pedidas.
function crearEnv(extra = {}) {
  const llamadas = [];
  const ASSETS = {
    async fetch(req) {
      const r = req instanceof Request ? req : new Request(req);
      const path = new URL(r.url).pathname;
      llamadas.push(path);
      const js = path.endsWith(".js");
      const res = new Response(js ? "/* sw */" : "<h1>asset</h1>", {
        status: 200,
        headers: { "content-type": js ? "text/javascript" : "text/html; charset=utf-8", "cache-control": "public, max-age=0, must-revalidate", etag: '"abc"' },
      });
      Object.defineProperty(res, "headers", { value: new HeadersInmutables(res.headers) });
      return res;
    },
  };
  const env = { GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "csecret", SESSION_SECRET: SECRET, ALLOWED_ORG: "vanttec", ALLOWED_USERS: "", ASSETS, ...extra };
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

// ---------- /sw.js público ----------

test("o1a · GET y HEAD /sw.js sin sesión: lo sirve ASSETS con no-cache, las cabeceras globales y sin cookies", async () => {
  for (const method of ["GET", "HEAD"]) {
    const { env, llamadas } = crearEnv();
    const res = await pedir("/sw.js", { env, method });
    assert.equal(res.status, 200, method);
    assert.deepEqual(llamadas, ["/sw.js"], method);
    assert.equal(res.headers.get("cache-control"), "no-cache", method);
    for (const [k, v] of Object.entries(GLOBALES)) assert.equal(res.headers.get(k), v, `${method} ${k}`);
    assert.deepEqual(res.headers.getSetCookie(), [], method);
    assert.equal(res.headers.get("service-worker-allowed"), null, "con scope / no hace falta Service-Worker-Allowed");
    assert.equal(res.headers.get("location"), null);
  }
});

test("o1a · /sw.js con sesión responde igual (no-cache, no private, no-store)", async () => {
  const { env, llamadas } = crearEnv();
  const res = await pedir("/sw.js", { env, cookie: sesion("ana") });
  assert.equal(res.status, 200);
  assert.deepEqual(llamadas, ["/sw.js"]);
  assert.equal(res.headers.get("cache-control"), "no-cache");
});

test("o1a · lo público es exactamente GET/HEAD /sw.js sin Authorization: lo demás sigue exigiendo login", async () => {
  const casos = [
    ["POST", "/sw.js"],
    ["PUT", "/sw.js"],
    ["GET", "/SW.js"],
    ["GET", "/sw.js/"],
    ["GET", "/sw.json"],
    ["GET", "/x/sw.js"],
    ["GET", "/sw.js.map"],
    ["GET", "/%73w.js"],
    ["GET", "/sin-conexion/"],
    ["GET", "/_astro/Base.css"],
    ["GET", "/uuv/"],
  ];
  for (const [method, path] of casos) {
    const { env, llamadas } = crearEnv();
    const res = await pedir(path, { env, method });
    assert.equal(res.status, 302, `${method} ${path}`);
    assert.match(res.headers.get("location") ?? "", /^\/auth\/login\?next=/, `${method} ${path}`);
    assert.deepEqual(llamadas, [], `${method} ${path}`);
  }
});

test("o1a · /sw.js con Authorization pasa por la puerta del Bearer como cualquier ruta (no se sirve)", async () => {
  for (const auth of ["Bearer vts_" + "a".repeat(43), "Bearer x", "Basic eDp5"]) {
    const { env, llamadas } = crearEnv();
    const res = await pedir("/sw.js", { env, headers: { Authorization: auth } });
    assert.notEqual(res.status, 200, auth);
    assert.notEqual(res.headers.get("cache-control"), "no-cache", auth);
    if (auth.startsWith("Bearer")) assert.deepEqual(llamadas, [], auth);
  }
});

// ---------- el resto conserva no-store ----------

test("o1a · el resto de respuestas conserva no-store (páginas, /sin-conexion/, estáticos, API y /auth/me)", async () => {
  for (const path of ["/uuv/", "/sin-conexion/", "/_astro/Base.css", "/vendor/kicanvas/kicanvas.js", "/favicon-32.png"]) {
    const res = await pedir(path, { cookie: sesion("ana") });
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get("cache-control"), "private, no-store", path);
  }
  for (const path of ["/api/comentarios?proyecto=uuv", "/auth/me"]) {
    const res = await pedir(path, { cookie: sesion("ana") });
    assert.match(res.headers.get("cache-control") ?? "", /no-store/, path);
  }
});

// ---------- cerrar sesión ----------

// Revisión 1: "storage" se retira. /auth/logout responde a cualquier GET, así que con "storage" un sitio externo podía
// borrar todo el almacenamiento del origen con un enlace (vistas, casillas, tema y, en O3, borradores sin enviar). El
// borrado de lo del portal lo hace el cliente (limpiarAlSalir y el service worker). Queda solo "cache" (caché HTTP).
test("o1a · /auth/logout manda solo Clear-Site-Data \"cache\" y sigue borrando la cookie y redirigiendo", async () => {
  for (const cookie of [sesion("ana"), undefined]) {
    for (const path of ["/auth/logout", "/auth/logout/"]) {
      const res = await pedir(path, { cookie });
      assert.equal(res.status, 302, path);
      assert.equal(res.headers.get("location"), "/auth/signed-out");
      assert.deepEqual(res.headers.getSetCookie(), ["docs_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0"]);
      assert.equal(res.headers.get("clear-site-data"), '"cache"', path);
      assert.equal(res.headers.get("cache-control"), "no-store");
    }
  }
});

test("o1a · ninguna respuesta del Worker manda Clear-Site-Data con storage, cookies, executionContexts ni *", async () => {
  const prohibido = /"storage"|"cookies"|"executionContexts"|"\*"/i;
  for (const cookie of [sesion("ana"), undefined]) {
    for (const path of ["/auth/logout", "/auth/logout/", "/auth/signed-out", "/uuv/", "/sin-conexion/", "/sw.js", "/auth/me", "/auth/login", "/api/comentarios?proyecto=uuv"]) {
      const res = await pedir(path, { cookie });
      assert.ok(!prohibido.test(res.headers.get("clear-site-data") ?? ""), `${path}: ${res.headers.get("clear-site-data")}`);
    }
  }
});

test("o1a · Clear-Site-Data solo va en /auth/logout", async () => {
  for (const path of ["/auth/signed-out", "/uuv/", "/sw.js", "/auth/me", "/auth/login"]) {
    const res = await pedir(path, { cookie: sesion("ana") });
    assert.equal(res.headers.get("clear-site-data"), null, path);
  }
});

// ---------- CSP ----------

function directivas(csp) {
  return new Map(
    (csp ?? "")
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const [nombre, ...valores] = d.split(/\s+/);
        return [nombre.toLowerCase(), valores];
      }),
  );
}

test("o1a · la CSP de las páginas y de /sw.js no bloquea el service worker ni el manifest de este origen", async () => {
  for (const [path, cookie] of [["/uuv/", sesion("ana")], ["/sin-conexion/", sesion("ana")], ["/sw.js", undefined]]) {
    const res = await pedir(path, { cookie });
    const d = directivas(res.headers.get("content-security-policy"));
    for (const nombre of ["default-src", "script-src", "worker-src", "child-src", "manifest-src", "connect-src"]) {
      if (d.has(nombre)) assert.ok(d.get(nombre).includes("'self'"), `${path}: ${nombre} debe permitir 'self'`);
    }
    assert.deepEqual(d.get("frame-ancestors"), ["'none'"], path);
    assert.deepEqual(d.get("object-src"), ["'none'"], path);
  }
});
