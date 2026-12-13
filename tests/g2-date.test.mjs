// G2 (pruebas de las correcciones de Greptile): el Worker pone Date cuando falta. En producción la añade el edge de
// Cloudflare, pero wrangler dev no, y sin ella el service worker (copiaVigente) deja ganar a la copia visitada aunque la
// descargada sea más reciente. Una Date que ya venga no se toca.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { DEMO } from "./fixtures/acceso-demo.mjs";

const SECRET = "d".repeat(40);
const ORIGIN = "https://docs.ejemplo.dev";
const FECHA_FIJA = "Mon, 01 Jun 2026 10:00:00 GMT";

class HeadersInmutables extends Headers {
  set() { throw new TypeError("immutable"); }
  append() { throw new TypeError("immutable"); }
  delete() { throw new TypeError("immutable"); }
}

function crearEnv({ conDate = false } = {}) {
  const ASSETS = {
    async fetch(req) {
      const path = new URL((req instanceof Request ? req : new Request(req)).url).pathname;
      const headers = { "content-type": path.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8" };
      if (conDate) headers.date = FECHA_FIJA;
      const res = new Response("<h1>asset</h1>", { status: 200, headers });
      Object.defineProperty(res, "headers", { value: new HeadersInmutables(res.headers) });
      return res;
    },
  };
  return { GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "csecret", SESSION_SECRET: SECRET, ALLOWED_ORG: "vanttec", ALLOWED_USERS: "", ASSETS };
}

function sesion(login) {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`)}`;
}

async function pedir(path, env, cookie) {
  const worker = (await import("../worker/index.mjs")).crearWorker({ restringidos: DEMO });
  const req = new Request(`${ORIGIN}${path}`, { headers: cookie ? { cookie } : {} });
  return worker.fetch(req, env, { waitUntil() {}, passThroughOnException() {} });
}

test("g2-date · sin Date de ASSETS, la página, /sw.js y la redirección al login salen con una Date válida y actual", async () => {
  const antes = Date.now() - 2000;
  const casos = [
    ["/uuv/", sesion("ana"), 200],
    ["/sw.js", null, 200],
    ["/uuv/", null, 302],
  ];
  for (const [path, cookie, status] of casos) {
    const res = await pedir(path, crearEnv(), cookie);
    assert.equal(res.status, status, path);
    const ms = Date.parse(res.headers.get("date") ?? "");
    assert.ok(Number.isFinite(ms), `${path} (${status}) lleva Date`);
    assert.ok(ms >= antes && ms <= Date.now() + 1000, `${path}: la Date es la de ahora`);
  }
});

test("g2-date · una Date que ya trae la respuesta no se reescribe", async () => {
  const res = await pedir("/uuv/", crearEnv({ conDate: true }), sesion("ana"));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("date"), FECHA_FIJA);
});
