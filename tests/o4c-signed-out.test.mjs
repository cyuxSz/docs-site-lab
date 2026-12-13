// Lote O4c · cerrar sesión desde otra pestaña (menú contextual, arrastrar el enlace) tampoco deja datos del portal.
// /auth/logout no cambia (solo Clear-Site-Data "cache": "storage" borraría también el tema y se retiró en O1a r1). La
// página a la que redirige, /auth/signed-out, limpia al cargar con un script en línea autorizado por su hash en la CSP:
// cachés vtdocs-*, vtdocs-usuario, la base vtdocs-borradores y los registros del service worker. Solo si no hay sesión
// válida y la navegación no viene de otro sitio (un enlace externo no puede borrar los borradores de nadie).
// Se prueba la respuesta real del Worker y se ejecuta el script de esa respuesta en jsdom con dobles.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, createHash } from "node:crypto";
import { JSDOM, VirtualConsole } from "jsdom";
import { DEMO } from "./fixtures/acceso-demo.mjs";
import { BD, TODAS, AJENAS, borrador, cachesFalsas, idbFalsa, esperar } from "./fixtures/o4b-dobles.mjs";

const SECRET = "o".repeat(40);
const ORIGIN = "https://docs.ejemplo.dev";
const CSP_PAGINA = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'";
const TEXTO_OK = "Se borró lo guardado del portal en este dispositivo.";
const TEXTO_FALLO = "No se pudo borrar todo lo guardado en este dispositivo. Cierra las otras pestañas del portal y recarga esta página.";

function crearEnv() {
  const ASSETS = { fetch: async () => new Response("<h1>asset</h1>", { headers: { "content-type": "text/html" } }) };
  return { GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "csecret", SESSION_SECRET: SECRET, ALLOWED_ORG: "vanttec", ALLOWED_USERS: "", ASSETS };
}

function sesion(login, exp = Date.now() + 864e5) {
  const body = Buffer.from(JSON.stringify({ login, exp })).toString("base64url");
  const mac = createHmac("sha256", SECRET).update(body).digest("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${mac}`)}`;
}

async function pedir(path, { cookie, headers = {} } = {}) {
  const worker = (await import("../worker/index.mjs")).crearWorker({ restringidos: DEMO });
  const req = new Request(`${ORIGIN}${path}`, { headers: { ...headers, ...(cookie ? { cookie } : {}) } });
  return worker.fetch(req, crearEnv(), { waitUntil() {}, passThroughOnException() {} });
}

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

const scripts = (html) => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].map((m) => ({ attrs: m[1], src: m[2] }));

// La página tras cerrar sesión (sin cookie, como llega tras el 302 de /auth/logout) y su script en línea.
async function paginaConLimpieza(headers = { "sec-fetch-site": "same-origin" }) {
  const res = await pedir("/auth/signed-out", { headers });
  const html = await res.text();
  const [s] = scripts(html);
  return { res, html, script: s?.src ?? "" };
}

// ---------- la respuesta ----------

// Revisión 1: sin la cabecera Sec-Fetch-Site ya no hay script (ver tests/o4c-revision1.test.mjs).
test("o4c c1 · /auth/signed-out tras cerrar sesión (Sec-Fetch-Site same-origin o none): 200 con un único script en línea autorizado por su hash", async () => {
  for (const sfs of ["same-origin", "none", "Same-Origin", " NONE "]) {
    for (const path of ["/auth/signed-out", "/auth/signed-out/"]) {
      const clave = `${path} ${JSON.stringify(sfs)}`;
      const res = await pedir(path, { headers: sfs === undefined ? {} : { "sec-fetch-site": sfs } });
      assert.equal(res.status, 200, clave);
      assert.match(res.headers.get("content-type") ?? "", /^text\/html/, clave);
      assert.equal(res.headers.get("cache-control"), "no-store", clave);
      assert.equal(res.headers.get("referrer-policy"), "no-referrer", clave);
      assert.equal(res.headers.get("x-frame-options"), "DENY", clave);
      assert.equal(res.headers.get("clear-site-data"), null, `${clave}: Clear-Site-Data sigue solo en /auth/logout`);
      assert.deepEqual(res.headers.getSetCookie(), [], clave);
      const html = await res.text();
      assert.match(html, /Sesión cerrada/, clave);
      assert.match(html, /<a href="\/auth\/login">Entrar de nuevo<\/a>/, clave);
      assert.match(html, /<p\b[^>]*\brole="status"[^>]*\bdata-limpieza\b[^>]*>|<p\b[^>]*\bdata-limpieza\b[^>]*\brole="status"[^>]*>/, `${clave}: región viva para el resultado`);
      const ss = scripts(html);
      assert.equal(ss.length, 1, `${clave}: un solo script`);
      assert.ok(!/\bsrc\s*=/i.test(ss[0].attrs), `${clave}: en línea, sin src`);
      assert.ok(!/\son[a-z]+\s*=/i.test(html), `${clave}: sin manejadores en atributos`);
      assert.ok(!/<form\b/i.test(html), `${clave}: sin formularios`);
      const hash = createHash("sha256").update(ss[0].src, "utf8").digest("base64");
      const d = directivas(res.headers.get("content-security-policy"));
      assert.deepEqual(d.get("default-src"), ["'none'"], clave);
      assert.deepEqual(d.get("script-src"), [`'sha256-${hash}'`], `${clave}: solo el hash del script (sin 'unsafe-inline', 'self' ni nonce)`);
      assert.deepEqual(d.get("style-src"), ["'unsafe-inline'"], clave);
      assert.deepEqual(d.get("frame-ancestors"), ["'none'"], clave);
      assert.ok(!d.has("connect-src") && !d.has("form-action"), clave);
    }
  }
});

test("o4c c2 · /auth/signed-out desde otro sitio o con sesión válida: la página de siempre, sin script y con la CSP de siempre", async () => {
  const casos = [
    ["cross-site", { headers: { "sec-fetch-site": "cross-site" } }],
    ["same-site", { headers: { "sec-fetch-site": "same-site" } }],
    ["Cross-Site", { headers: { "sec-fetch-site": "Cross-Site" } }],
    ["otro valor", { headers: { "sec-fetch-site": "same-origin-x" } }],
    ["sesión válida", { cookie: sesion("ana"), headers: { "sec-fetch-site": "same-origin" } }],
    ["sesión válida sin cabecera", { cookie: sesion("ana") }],
  ];
  for (const [que, opts] of casos) {
    const res = await pedir("/auth/signed-out", opts);
    assert.equal(res.status, 200, que);
    assert.equal(res.headers.get("content-security-policy"), CSP_PAGINA, que);
    const html = await res.text();
    assert.ok(!/<script\b/i.test(html), `${que}: no limpia nada`);
    assert.match(html, /<a href="\/auth\/login">Entrar de nuevo<\/a>/, que);
  }
});

test("o4c c2 · una cookie caducada o mal firmada cuenta como sin sesión: la página limpia", async () => {
  for (const cookie of [sesion("ana", Date.now() - 1000), "docs_session=basura.firma"]) {
    const res = await pedir("/auth/signed-out", { cookie, headers: { "sec-fetch-site": "same-origin" } });
    assert.equal(scripts(await res.text()).length, 1, cookie);
  }
});

test("o4c c3 · /auth/logout no cambia: 302 a /auth/signed-out, borra la cookie y solo Clear-Site-Data \"cache\" (el tema se conserva)", async () => {
  for (const sfs of ["same-origin", "none", undefined]) {
    const res = await pedir("/auth/logout", { cookie: sesion("ana"), headers: sfs ? { "sec-fetch-site": sfs } : {} });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/auth/signed-out");
    assert.deepEqual(res.headers.getSetCookie(), ["docs_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0"]);
    assert.equal(res.headers.get("clear-site-data"), '"cache"');
  }
});

// ---------- el script, ejecutado en jsdom ----------

function swFalso({ registros = 1 } = {}) {
  const mensajes = [];
  const bajas = [];
  return {
    mensajes,
    bajas,
    // Como el postMessage real: el mensaje se clona (y deja de ser un objeto del realm de jsdom).
    controller: { postMessage: (m) => mensajes.push(structuredClone(m)) },
    getRegistrations: async () => Array.from({ length: registros }, (_, i) => ({ unregister: async () => (bajas.push(i), true) })),
  };
}

// Monta la página real en jsdom, pone los dobles y ejecuta su script. Devuelve lo necesario para comprobar.
async function ejecutar(script, html, { caches = cachesFalsas(TODAS), idb, sinIdb = false, idbLanza = false, cachesLanza = false, sw = swFalso() } = {}) {
  const errores = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errores.push(e));
  const dom = new JSDOM(html, { url: `${ORIGIN}/auth/signed-out`, runScripts: "outside-only", virtualConsole: vc });
  const w = dom.window;
  w.localStorage.setItem("vtdocs-usuario", "edi");
  w.localStorage.setItem("tema", "light");
  w.localStorage.setItem("lectura:letra", "l");
  if (cachesLanza) Object.defineProperty(w, "caches", { configurable: true, get() { throw new w.DOMException("no", "SecurityError"); } });
  else Object.defineProperty(w, "caches", { configurable: true, value: caches });
  if (idbLanza) Object.defineProperty(w, "indexedDB", { configurable: true, get() { throw new w.DOMException("no", "SecurityError"); } });
  else if (!sinIdb) Object.defineProperty(w, "indexedDB", { configurable: true, value: idb });
  Object.defineProperty(w.navigator, "serviceWorker", { configurable: true, value: sw });
  w.addEventListener("error", (e) => errores.push(e.error ?? e.message));
  w.addEventListener("unhandledrejection", (e) => errores.push(e.reason));
  w.eval(script);
  const estado = w.document.querySelector("[data-limpieza]");
  return { w, estado, errores, caches, idb, sw };
}

const termina = (estado) => esperar(() => estado.textContent === TEXTO_OK || estado.textContent === TEXTO_FALLO, 6000);

test("o4c c4 · el script borra cachés vtdocs-*, vtdocs-usuario y la base de borradores; conserva el tema, lo ajeno y otras bases", async () => {
  const { html, script } = await paginaConLimpieza();
  assert.ok(script, "la página trae el script");
  const idb = idbFalsa();
  idb.sembrar(BD, [borrador("p1", "pendiente"), borrador("l1", "local")]);
  idb.sembrar("otra-bd", [borrador("x1", "pendiente")]);
  const r = await ejecutar(script, html, { idb });
  await termina(r.estado);
  assert.equal(r.estado.textContent, TEXTO_OK);
  assert.deepEqual([...r.caches.vivas].sort(), [...AJENAS].sort(), "solo quedan las cachés ajenas");
  assert.equal(r.w.localStorage.getItem("vtdocs-usuario"), null);
  assert.equal(r.w.localStorage.getItem("tema"), "light", "el tema se conserva");
  assert.equal(r.w.localStorage.getItem("lectura:letra"), "l", "las preferencias se conservan");
  assert.deepEqual(idb.borradas, [BD], "solo se pide borrar vtdocs-borradores");
  assert.equal(idb.bases.has(BD), false);
  assert.deepEqual(idb.ids("otra-bd"), ["x1"], "otra base no se toca");
  assert.deepEqual(r.sw.mensajes, [{ tipo: "salir" }], "avisa al service worker");
  assert.equal(r.sw.bajas.length, 1, "da de baja el registro");
  assert.deepEqual(r.errores, []);
});

test("o4c c4 · sin IndexedDB, con indexedDB que lanza o sin Cache API: no lanza y da por borrado lo que no existe", async () => {
  const { html, script } = await paginaConLimpieza({ "sec-fetch-site": "none" });
  for (const [que, opts] of [
    ["sin IndexedDB", { sinIdb: true }],
    ["indexedDB lanza", { idbLanza: true }],
    ["sin Cache API", { caches: undefined, idb: idbFalsa() }],
    ["caches lanza", { cachesLanza: true, idb: idbFalsa() }],
    ["sin service worker", { sw: undefined, idb: idbFalsa() }],
  ]) {
    const r = await ejecutar(script, html, opts);
    await termina(r.estado);
    assert.equal(r.estado.textContent, TEXTO_OK, que);
    assert.equal(r.w.localStorage.getItem("vtdocs-usuario"), null, que);
    assert.equal(r.w.localStorage.getItem("tema"), "light", que);
    assert.deepEqual(r.errores, [], que);
  }
});

test("o4c c5 · si la base no se puede borrar (error, lanza, bloqueada o colgada) lo dice; las cachés y el login se borran igual", async () => {
  const { html, script } = await paginaConLimpieza();
  for (const modo of ["error", "lanza", "bloquea", "cuelga"]) {
    const idb = idbFalsa({ borrarBd: modo });
    idb.sembrar(BD, [borrador("p1", "pendiente")]);
    const t0 = Date.now();
    const r = await ejecutar(script, html, { idb });
    await termina(r.estado);
    assert.equal(r.estado.textContent, TEXTO_FALLO, modo);
    assert.ok(Date.now() - t0 < 5000, `${modo}: termina dentro del tope`);
    assert.deepEqual([...r.caches.vivas].sort(), [...AJENAS].sort(), `${modo}: las cachés se borran igual`);
    assert.equal(r.w.localStorage.getItem("vtdocs-usuario"), null, modo);
    assert.deepEqual(r.errores, [], modo);
  }
});

test("o4c c5 · si una caché no se puede borrar también lo dice", async () => {
  const { html, script } = await paginaConLimpieza();
  const caches = { vivas: new Set(TODAS), keys: async () => [...TODAS], delete: async () => { throw new Error("cuota"); } };
  const r = await ejecutar(script, html, { caches, idb: idbFalsa() });
  await termina(r.estado);
  assert.equal(r.estado.textContent, TEXTO_FALLO);
  assert.deepEqual(r.errores, []);
});

test("o4c c4 · el script escribe con textContent y no usa red ni HTML dinámico", async () => {
  const { script } = await paginaConLimpieza();
  assert.ok(script.length > 0);
  assert.doesNotMatch(script, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b|new Function|fetch\s*\(|XMLHttpRequest|sendBeacon/);
});
