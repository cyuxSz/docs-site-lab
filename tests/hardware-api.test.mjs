// Lote 1a: API de documentación de hardware (lib/hardware-core.mjs, servida por el Worker en /api/hardware/).
// Mismo patrón que tests/comentarios-api.test.mjs: almacén en memoria inyectado y cookie de sesión firmada con HMAC.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { almacenMemoria as fakeRedis } from "./fixtures/almacen-memoria.mjs";
import { DEMO } from "./fixtures/acceso-demo.mjs";
import { clienteD1 } from "../lib/almacen-d1.mjs";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";

const SECRET = "s".repeat(40);
const ORIGIN = "https://docs.example";
const URL_API = `${ORIGIN}/api/hardware/`;
const T0 = Date.parse("2026-11-02T12:00:00Z");
const EDITOR = "edi";

const PLANTILLAS = {
  electronica: [
    { slug: "arquitectura", titulo: "Arquitectura", md: "# Arquitectura\n\n## Diagrama de bloques\n" },
    { slug: "potencia", titulo: "Potencia", md: "# Potencia\n\n## Baterías\n" },
    { slug: "pcb", titulo: "PCB", md: "# PCB\n\n## Capas\n" },
  ],
  mecanica: [{ slug: "ensamble", titulo: "Ensamble", md: "# Ensamble\n" }],
};
const PROYECTOS = [
  { id: "uuv", disciplinas: { electronica: { plantilla: "electronica", editores: [EDITOR, "Otra"] }, mecanica: { plantilla: "mecanica", editores: [] } } },
  { id: "restringido-demo", disciplinas: { electronica: { plantilla: "electronica", editores: ["cyuxSz"] } } },
  { id: "usv" },
];

// Instantánea comparable del almacén: los Map/Set se serializan por entradas (JSON.stringify los daría como {}).
const instantanea = (redis) =>
  JSON.stringify([...redis.data].filter(([k]) => !k.includes(":rl:")).map(([k, v]) => [k, v instanceof Map ? [...v] : v instanceof Set ? [...v] : v]));

const core = () => import("../lib/hardware-core.mjs");

beforeEach(() => {
  process.env.SESSION_SECRET = SECRET;
});

function cookieDe(login, { exp = Date.now() + 864e5, secret = SECRET } = {}) {
  const body = Buffer.from(JSON.stringify({ login, exp })).toString("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`)}`;
}

async function montar({ redis = fakeRedis(), env = {}, ahora = () => T0, proyectos = PROYECTOS } = {}) {
  const { crearHandler } = await core();
  const handler = crearHandler({ env: { SESSION_SECRET: SECRET, ...env }, redis, proyectos, restringidos: DEMO, plantillas: PLANTILLAS, ahora });
  return { handler, redis };
}

function req(method, { login, cookie, body, query = {}, origin = ORIGIN, ct = "application/json" } = {}) {
  const headers = {};
  if (login) headers.cookie = cookieDe(login);
  if (cookie) headers.cookie = cookie;
  if (method !== "GET") {
    if (ct) headers["content-type"] = ct;
    if (origin) headers.origin = origin;
  }
  const qs = new URLSearchParams(query).toString();
  return new Request(qs ? `${URL_API}?${qs}` : URL_API, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
}

const BASE = { proyecto: "uuv", disciplina: "electronica" };
const indice = (h, login = "ana", extra = {}) => h(req("GET", { login, query: { ...BASE, ...extra } }));
const pagina = (h, slug, login = "ana", extra = {}) => h(req("GET", { login, query: { ...BASE, pagina: slug, ...extra } }));
const post = (h, body, login = EDITOR, extra = {}) => h(req("POST", { login, body: { ...BASE, ...body }, ...extra }));
const put = (h, body, login = EDITOR, extra = {}) => h(req("PUT", { login, body: { ...BASE, ...body }, ...extra }));
const del = (h, body, login = EDITOR, extra = {}) => h(req("DELETE", { login, body: { ...BASE, ...body }, ...extra }));

function cabecerasJson(res, que) {
  assert.match(res.headers.get("content-type") ?? "", /application\/json/, `${que}: content-type`);
  assert.match(res.headers.get("cache-control") ?? "", /no-store/, `${que}: cache-control`);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff", `${que}: nosniff`);
}

async function inicializado() {
  const m = await montar();
  const res = await post(m.handler, { accion: "inicializar" });
  assert.equal(res.status, 201, "inicializar la primera vez");
  return m;
}

// ---------- Identidad, configuración y acceso ----------

test("401: sin cookie, alterada, caducada o de otro secreto, en todos los métodos", async () => {
  const { handler } = await montar();
  const cookies = [undefined, "docs_session=a.b", cookieDe("ana", { exp: Date.now() - 1 }), cookieDe("ana", { secret: "x".repeat(40) }), `${cookieDe("ana")}x`];
  for (const cookie of cookies) {
    for (const method of ["GET", "POST", "PUT", "DELETE"]) {
      const res = await handler(req(method, { cookie, query: method === "GET" ? BASE : {}, body: method === "GET" ? undefined : { ...BASE, accion: "inicializar", pagina: "pcb", md: "x", version: 1 } }));
      assert.equal(res.status, 401, `${method} ${cookie}`);
      cabecerasJson(res, "401");
      assert.equal(typeof (await res.json()).error, "string");
    }
  }
});

test("503 sin SESSION_SECRET fuerte y 503 'no configurado' sin almacén (sin variables de Upstash)", async () => {
  const { crearHandler } = await core();
  const sinSecreto = crearHandler({ env: { SESSION_SECRET: "corto" }, redis: fakeRedis(), proyectos: PROYECTOS, restringidos: DEMO, plantillas: PLANTILLAS });
  assert.equal((await sinSecreto(req("GET", { login: "ana", query: BASE }))).status, 503);
  for (const redis of [undefined, null]) {
    const h = crearHandler({ env: { SESSION_SECRET: SECRET }, redis, proyectos: PROYECTOS, restringidos: DEMO, plantillas: PLANTILLAS });
    const res = await h(req("GET", { login: "ana", query: BASE }));
    assert.equal(res.status, 503, `redis=${redis}`);
    cabecerasJson(res, "503");
  }
});

test("405 para métodos no soportados (PATCH) con cabecera Allow", async () => {
  const { handler } = await montar();
  const res = await handler(req("PATCH", { login: EDITOR, body: BASE }));
  assert.equal(res.status, 405);
  assert.match(res.headers.get("allow") ?? "", /GET/);
  assert.match(res.headers.get("allow") ?? "", /PUT/);
});

test("404: disciplina no configurada en el proyecto o proyecto sin la clave disciplinas", async () => {
  const { handler } = await montar();
  for (const query of [{ proyecto: "uuv", disciplina: "software" }, { proyecto: "usv", disciplina: "electronica" }, { proyecto: "restringido-demo", disciplina: "mecanica" }]) {
    const login = query.proyecto === "restringido-demo" ? "cyuxSz" : "ana";
    const res = await handler(req("GET", { login, query }));
    assert.equal(res.status, 404, JSON.stringify(query));
    cabecerasJson(res, "404");
  }
  const res = await handler(req("POST", { login: EDITOR, body: { proyecto: "uuv", disciplina: "software", accion: "inicializar" } }));
  assert.equal(res.status, 404, "escritura en disciplina no configurada");
});

test("400/404: proyecto o disciplina con formato inválido o proyecto inexistente; nunca 200", async () => {
  const { handler } = await montar();
  for (const query of [{ disciplina: "electronica" }, { proyecto: "uuv" }, { proyecto: "../uuv", disciplina: "electronica" }, { proyecto: "uuv", disciplina: "ELEC TRONICA" }, { proyecto: "nadie", disciplina: "electronica" }]) {
    const res = await handler(req("GET", { login: "ana", query }));
    assert.ok([400, 404].includes(res.status), `${JSON.stringify(query)} → ${res.status}`);
  }
});

test("proyecto restringido (canAccess): otro login recibe 403 en lectura y escritura; cyuxSz entra", async () => {
  const { handler } = await montar();
  const X = { proyecto: "restringido-demo", disciplina: "electronica" };
  assert.equal((await handler(req("GET", { login: "ana", query: X }))).status, 403);
  assert.equal((await handler(req("POST", { login: "ana", body: { ...X, accion: "inicializar" } }))).status, 403);
  // Un proyecto restringido no revela si la disciplina existe: 403 antes que 404.
  assert.equal((await handler(req("GET", { login: "ana", query: { proyecto: "restringido-demo", disciplina: "mecanica" } }))).status, 403);
  const ok = await handler(req("GET", { login: "CyuxSZ", query: X }));
  assert.equal(ok.status, 200);
});

test("lectura: cualquier sesión con acceso ve el índice; editable solo es true para editores (sin distinguir mayúsculas)", async () => {
  const { handler } = await inicializado();
  const res = await indice(handler, "ana");
  assert.equal(res.status, 200);
  cabecerasJson(res, "GET índice");
  const j = await res.json();
  assert.equal(j.yo, "ana");
  assert.equal(j.proyecto, "uuv");
  assert.equal(j.disciplina, "electronica");
  assert.equal(j.editable, false);
  assert.deepEqual(j.paginas, PLANTILLAS.electronica.map(({ slug, titulo }) => ({ slug, titulo })));
  assert.equal((await (await indice(handler, "EDI")).json()).editable, true);
});

test("403: un no editor no puede escribir (inicializar, crear, reordenar, restaurar, PUT, DELETE)", async () => {
  const { handler, redis } = await inicializado();
  const antes = instantanea(redis);
  const intentos = [
    () => post(handler, { accion: "inicializar" }, "ana"),
    () => post(handler, { accion: "crear", pagina: "nueva", titulo: "Nueva" }, "ana"),
    () => post(handler, { accion: "reordenar", orden: ["pcb", "potencia", "arquitectura"] }, "ana"),
    () => post(handler, { accion: "restaurar", pagina: "pcb", revision: 0, version: 1 }, "ana"),
    () => put(handler, { pagina: "pcb", md: "# hackeado", version: 1 }, "ana"),
    () => del(handler, { pagina: "pcb", version: 1 }, "ana"),
  ];
  for (const f of intentos) {
    const res = await f();
    assert.equal(res.status, 403);
    cabecerasJson(res, "403");
  }
  // mecanica no tiene editores: nadie escribe ahí.
  assert.equal((await post(handler, { disciplina: "mecanica", accion: "inicializar" }, EDITOR)).status, 403);
  assert.equal(instantanea(redis), antes, "nada cambió en el almacén");
});

test("escrituras: solo JSON (415) y mismo origen (403), como en comentarios", async () => {
  const { handler } = await montar();
  assert.equal((await post(handler, { accion: "inicializar" }, EDITOR, { ct: "text/plain" })).status, 415);
  assert.equal((await post(handler, { accion: "inicializar" }, EDITOR, { origin: null })).status, 403);
  assert.equal((await post(handler, { accion: "inicializar" }, EDITOR, { origin: "https://evil.example" })).status, 403);
  assert.equal((await handler(req("POST", { login: EDITOR, body: "{no json" }))).status, 400);
  assert.equal((await post(handler, { accion: "desconocida" })).status, 400);
});

// ---------- Inicializar, crear, reordenar ----------

test("inicializar siembra desde la plantilla y guarda el índice como JSON en hw:<proy>:<disc>:indice", async () => {
  const { handler, redis } = await inicializado();
  const crudo = redis.data.get("hw:uuv:electronica:indice");
  assert.equal(typeof crudo, "string", "el índice es un string JSON");
  assert.deepEqual(JSON.parse(crudo), PLANTILLAS.electronica.map(({ slug, titulo }) => ({ slug, titulo })));
  const h = redis.data.get("hw:pag:uuv:electronica:pcb");
  assert.ok(h instanceof Map, "cada página es un hash");
  assert.equal(h.get("titulo"), "PCB");
  assert.equal(h.get("md"), PLANTILLAS.electronica[2].md);
  assert.equal(h.get("autor"), EDITOR);
  assert.equal(Number(h.get("version")), 1);
  assert.equal(h.get("actualizado"), new Date(T0).toISOString());
});

test("inicializar es idempotente: la segunda vez responde 200 sin tocar índice ni contenido editado", async () => {
  const { handler, redis } = await inicializado();
  assert.equal((await put(handler, { pagina: "pcb", md: "# PCB editada", version: 1 })).status, 200);
  const indiceAntes = redis.data.get("hw:uuv:electronica:indice");
  const res = await post(handler, { accion: "inicializar" });
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.inicializado, false);
  assert.equal(redis.data.get("hw:uuv:electronica:indice"), indiceAntes);
  const p = (await (await pagina(handler, "pcb")).json()).pagina;
  assert.equal(p.md, "# PCB editada");
  assert.equal(p.version, 2);
});

test("crear añade una página al final del índice (201); 409 si ya existe; slug inválido → 400", async () => {
  const { handler } = await inicializado();
  const res = await post(handler, { accion: "crear", pagina: "conectores-2", titulo: "Conectores" });
  assert.equal(res.status, 201);
  const j = await res.json();
  assert.equal(j.pagina.slug, "conectores-2");
  assert.equal(j.pagina.version, 1);
  const paginas = (await (await indice(handler)).json()).paginas;
  assert.deepEqual(paginas.at(-1), { slug: "conectores-2", titulo: "Conectores" });
  assert.equal((await post(handler, { accion: "crear", pagina: "pcb", titulo: "Otra" })).status, 409);
  for (const slug of ["", "Mayus", "con espacio", "../x", "a/b", "x".repeat(61), "ñandu", 5, null]) {
    assert.equal((await post(handler, { accion: "crear", pagina: slug, titulo: "T" })).status, 400, `slug ${JSON.stringify(slug)}`);
  }
  for (const titulo of ["", "   ", "x".repeat(121), "a\u0000b", 3]) {
    assert.equal((await post(handler, { accion: "crear", pagina: "valida", titulo })).status, 400, `titulo ${JSON.stringify(titulo)}`);
  }
});

test("slug de GET validado [a-z0-9-]{1,60}: inválido → 400; válido inexistente → 404", async () => {
  const { handler } = await inicializado();
  for (const slug of ["../pcb", "PCB", "a b", "x".repeat(61)]) assert.equal((await pagina(handler, slug)).status, 400, slug);
  assert.equal((await pagina(handler, "no-existe")).status, 404);
});

test("reordenar acepta solo una permutación exacta del índice actual", async () => {
  const { handler } = await inicializado();
  const res = await post(handler, { accion: "reordenar", orden: ["pcb", "arquitectura", "potencia"] });
  assert.equal(res.status, 200);
  assert.deepEqual((await (await indice(handler)).json()).paginas.map((p) => p.slug), ["pcb", "arquitectura", "potencia"]);
  for (const orden of [["pcb", "arquitectura"], ["pcb", "arquitectura", "potencia", "extra"], ["pcb", "pcb", "potencia"], "pcb", null]) {
    assert.equal((await post(handler, { accion: "reordenar", orden })).status, 400, JSON.stringify(orden));
  }
});

// ---------- GET de página: Markdown y metadatos (M2b: el HTML lo genera y sanea el navegador) ----------

test("GET de página devuelve md, autor, actualizado y version (número), sin html", async () => {
  const { handler } = await inicializado();
  const res = await pagina(handler, "potencia");
  assert.equal(res.status, 200);
  cabecerasJson(res, "GET página");
  const { pagina: p, editable } = await res.json();
  assert.equal(editable, false);
  assert.equal(p.slug, "potencia");
  assert.equal(p.titulo, "Potencia");
  assert.equal(p.md, PLANTILLAS.electronica[1].md);
  assert.ok(!("html" in p), "sin html: el render y el saneado viven en src/lib/hardware-md.ts (ver m2b-hardware-cliente)");
  assert.equal(p.version, 1);
  assert.equal(p.autor, EDITOR);
});

test("md con HTML crudo o enlaces peligrosos se guarda y se devuelve tal cual (el cliente lo neutraliza al pintar)", async () => {
  const { handler } = await inicializado();
  const md = "# Prueba\n\n<script>alert(1)</script>\n\n[clic](javascript:alert(1))\n";
  assert.equal((await put(handler, { pagina: "pcb", md, version: 1 })).status, 200);
  const { pagina: p } = await (await pagina(handler, "pcb")).json();
  assert.equal(p.md, md);
  assert.ok(!("html" in p));
});

test("estructura: hardware-core ya no renderiza (sin satteri, sin neutralizar.mjs, sin renderizarMd)", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../lib/hardware-core.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /satteri|neutralizar|renderizarMd/);
  const mod = await core();
  assert.equal(mod.renderizarMd, undefined);
});

// ---------- PUT, versión y límites ----------

test("PUT guarda con la versión esperada: version+1, autor y fecha nuevos", async () => {
  let t = T0;
  const m = await montar({ ahora: () => t });
  await post(m.handler, { accion: "inicializar" });
  t = T0 + 60_000;
  const res = await put(m.handler, { pagina: "pcb", md: "# PCB\n\nCuatro capas.", version: 1 }, "Otra");
  assert.equal(res.status, 200);
  cabecerasJson(res, "PUT");
  const { pagina: p } = await res.json();
  assert.equal(p.version, 2);
  assert.equal(p.autor, "Otra");
  assert.equal(p.actualizado, new Date(t).toISOString());
  assert.equal(p.md, "# PCB\n\nCuatro capas.");
  assert.ok(!("html" in p));
});

test("409 si la versión esperada no coincide; responde la versión actual y no pisa el contenido", async () => {
  const { handler } = await inicializado();
  assert.equal((await put(handler, { pagina: "pcb", md: "# v2", version: 1 })).status, 200);
  const res = await put(handler, { pagina: "pcb", md: "# pisado", version: 1 }, "Otra");
  assert.equal(res.status, 409);
  cabecerasJson(res, "409");
  const j = await res.json();
  assert.equal(typeof j.error, "string");
  assert.equal(j.version, 2);
  assert.equal((await (await pagina(handler, "pcb")).json()).pagina.md, "# v2");
  for (const version of [undefined, "1", 0, -1, 1.5, null]) {
    assert.equal((await put(handler, { pagina: "pcb", md: "# x", version })).status, 400, `version ${version}`);
  }
});

test("409 si hay otro guardado en curso (candado SET NX en hw:lock:<proy>:<disc>:<slug>) y el candado se libera al terminar", async () => {
  const { handler, redis } = await inicializado();
  await redis.exec([["SET", "hw:lock:uuv:electronica:pcb", "otro", "NX", "EX", 10]]);
  assert.equal((await put(handler, { pagina: "pcb", md: "# x", version: 1 })).status, 409);
  await redis.exec([["DEL", "hw:lock:uuv:electronica:pcb"]]);
  assert.equal((await put(handler, { pagina: "pcb", md: "# x", version: 1 })).status, 200);
  assert.ok(!redis.data.has("hw:lock:uuv:electronica:pcb"), "el candado no queda puesto");
  assert.ok(redis.comandos.some((c) => String(c[0]).toUpperCase() === "SET" && c[1] === "hw:lock:uuv:electronica:pcb" && c.map(String).map((s) => s.toUpperCase()).includes("NX")), "usa SET NX");
});

test("PUT: md > 200 KB → 413; md no string → 400; página inexistente → 404", async () => {
  const { handler } = await inicializado();
  const grande = "a".repeat(200 * 1024 + 1);
  assert.equal((await put(handler, { pagina: "pcb", md: grande, version: 1 })).status, 413);
  assert.equal((await put(handler, { pagina: "pcb", md: "é".repeat(102_401), version: 1 })).status, 413, "el límite es en bytes UTF-8");
  assert.equal((await put(handler, { pagina: "pcb", md: "a".repeat(200 * 1024), version: 1 })).status, 200, "justo 200 KB se acepta");
  assert.equal((await put(handler, { pagina: "pcb", md: 7, version: 2 })).status, 400);
  assert.equal((await put(handler, { pagina: "no-existe", md: "# x", version: 1 })).status, 404);
});

// ---------- Revisiones ----------

test("cada PUT guarda la versión anterior en hw:rev:<proy>:<disc>:<slug> (LPUSH) recortada a 50 (LTRIM)", async () => {
  const { handler, redis } = await inicializado();
  for (let v = 1; v <= 55; v++) {
    const res = await put(handler, { pagina: "pcb", md: `# v${v + 1}`, version: v });
    assert.equal(res.status, 200, `PUT ${v}`);
    await redis.exec([["DEL", "hw:rl:edi"]]);
  }
  const lista = redis.data.get("hw:rev:uuv:electronica:pcb");
  assert.ok(Array.isArray(lista), "las revisiones son una lista");
  assert.equal(lista.length, 50);
  assert.ok(redis.comandos.some((c) => String(c[0]).toUpperCase() === "LTRIM" && c[1] === "hw:rev:uuv:electronica:pcb"), "recorta con LTRIM");
  const res = await pagina(handler, "pcb", "ana", { revisiones: "1" });
  assert.equal(res.status, 200);
  cabecerasJson(res, "revisiones");
  const { revisiones } = await res.json();
  assert.equal(revisiones.length, 50);
  assert.deepEqual(revisiones.map((r) => r.n), [...Array(50).keys()], "n = 0 es la más reciente");
  assert.equal(revisiones[0].version, 55, "la más reciente es la versión anterior a la actual (56)");
  assert.equal(revisiones[49].version, 6);
  for (const r of revisiones) {
    assert.equal(typeof r.autor, "string");
    assert.equal(typeof r.actualizado, "string");
    assert.equal("titulo" in r, false, "quien solo lee no recibe títulos retirados");
  }
  const deEditor = await (await pagina(handler, "pcb", "edi", { revisiones: "1" })).json();
  assert.ok(deEditor.revisiones.every((r) => typeof r.titulo === "string"));
});

test("restaurar revision n: el md vuelve, la versión sube y el estado anterior pasa a revisiones", async () => {
  const { handler } = await inicializado();
  await put(handler, { pagina: "pcb", md: "# buena", version: 1 });
  await put(handler, { pagina: "pcb", md: "# rota", version: 2 });
  // revisiones: n=0 → "# buena" (v2), n=1 → plantilla (v1)
  const res = await post(handler, { accion: "restaurar", pagina: "pcb", revision: 0, version: 3 });
  assert.equal(res.status, 200);
  const { pagina: p } = await res.json();
  assert.equal(p.md, "# buena");
  assert.equal(p.version, 4);
  const revs = (await (await pagina(handler, "pcb", "ana", { revisiones: "1" })).json()).revisiones;
  assert.equal(revs[0].version, 3, "la versión rota quedó guardada como revisión");
  assert.equal((await post(handler, { accion: "restaurar", pagina: "pcb", revision: 1, version: 3 })).status, 409, "versión vieja → 409");
  assert.equal((await post(handler, { accion: "restaurar", pagina: "pcb", revision: 99, version: 4 })).status, 404, "revisión inexistente");
  for (const revision of [-1, "0", 1.5, null]) {
    assert.equal((await post(handler, { accion: "restaurar", pagina: "pcb", revision, version: 4 })).status, 400, `revision ${revision}`);
  }
});

// ---------- DELETE → papelera ----------

test("DELETE manda la página a la papelera hw:papelera:<proy>:<disc>: sale del índice y GET da 404", async () => {
  const { handler, redis } = await inicializado();
  await put(handler, { pagina: "pcb", md: "# a la papelera", version: 1 });
  const res = await del(handler, { pagina: "pcb", version: 2 });
  assert.equal(res.status, 200);
  cabecerasJson(res, "DELETE");
  assert.deepEqual((await (await indice(handler)).json()).paginas.map((p) => p.slug), ["arquitectura", "potencia"]);
  assert.equal((await pagina(handler, "pcb")).status, 404);
  assert.ok(!redis.data.has("hw:pag:uuv:electronica:pcb"), "el hash de la página ya no está");
  const papelera = redis.data.get("hw:papelera:uuv:electronica");
  assert.ok(papelera instanceof Map, "la papelera es un hash <slug>:<timestamp> → JSON (no se pierden entradas al re-borrar)");
  const claves = [...papelera.keys()];
  assert.equal(claves.length, 1);
  assert.match(claves[0], /^pcb:\d+$/, "clave <slug>:<timestamp>");
  const guardada = JSON.parse(papelera.get(claves[0]));
  assert.equal(guardada.md, "# a la papelera");
  assert.equal(guardada.borradoPor, EDITOR);
  assert.equal((await del(handler, { pagina: "pcb", version: 2 })).status, 404, "borrar dos veces → 404");
});

test("DELETE exige version entera válida (400); versión vieja → 409 sin borrar; versión actual → 200", async () => {
  const { handler, redis } = await inicializado();
  await put(handler, { pagina: "pcb", md: "# nueva", version: 1 });
  for (const version of [undefined, 0, -1, "2", 1.5, null]) {
    assert.equal((await del(handler, { pagina: "pcb", version })).status, 400, `version ${version}`);
  }
  const res = await del(handler, { pagina: "pcb", version: 1 });
  assert.equal(res.status, 409);
  const j = await res.json();
  assert.match(j.error, /recárgala antes de borrar/);
  assert.equal(j.version, 2);
  assert.equal((await pagina(handler, "pcb")).status, 200, "la página sigue");
  assert.ok(!redis.data.has("hw:papelera:uuv:electronica"), "nada en la papelera");
  assert.equal((await del(handler, { pagina: "pcb", version: 2 })).status, 200);
  assert.equal((await pagina(handler, "pcb")).status, 404);
});

test("versión monótona: crear→PUT→borrar→crear nace en ≥3 y las peticiones atrasadas (v1/v2) dan 409 sin tocarla", async () => {
  const { handler } = await montar();
  const ver = async () => (await (await pagina(handler, "nueva")).json()).pagina.version;
  assert.equal((await post(handler, { accion: "crear", pagina: "nueva", titulo: "Nueva" })).status, 201);
  assert.equal(await ver(), 1, "sin historial empieza en 1");
  assert.equal((await put(handler, { pagina: "nueva", md: "# v2", version: 1 })).status, 200);
  assert.equal((await del(handler, { pagina: "nueva", version: 2 })).status, 200);
  assert.equal((await post(handler, { accion: "crear", pagina: "nueva", titulo: "Nueva" })).status, 201);
  const vn = await ver(); assert.ok(vn >= 3, `versión ${vn}`);
  const antes = await (await pagina(handler, "nueva")).json();
  for (const version of [1, 2]) {
    assert.equal((await put(handler, { pagina: "nueva", md: "# pisada", version })).status, 409, `PUT v${version}`);
    assert.equal((await del(handler, { pagina: "nueva", version })).status, 409, `DELETE v${version}`);
    assert.equal((await post(handler, { accion: "restaurar", pagina: "nueva", revision: 0, version })).status, 409, `restaurar v${version}`);
  }
  assert.deepEqual(await (await pagina(handler, "nueva")).json(), antes, "la página nueva no se tocó");
});

test("versión monótona: inicializar tras borrar una página de plantilla no reutiliza versiones", async () => {
  const { handler, redis } = await inicializado();
  await put(handler, { pagina: "pcb", md: "# x", version: 1 });
  assert.equal((await del(handler, { pagina: "pcb", version: 2 })).status, 200);
  redis.data.delete("hw:uuv:electronica:indice");
  assert.equal((await post(handler, { accion: "inicializar" })).status, 201);
  const p = (await (await pagina(handler, "pcb")).json()).pagina;
  assert.ok(p.version >= 3, `pcb recreada con versión ${p.version}`);
  assert.equal((await put(handler, { pagina: "pcb", md: "# pisada", version: 2 })).status, 409);
  assert.equal((await (await pagina(handler, "arquitectura")).json()).pagina.version, 1, "las no borradas siguen en 1");
});

test("DELETE: las revisiones van a la papelera y se borran; un slug recreado no las hereda ni se restauran", async () => {
  const { handler, redis } = await montar();
  await post(handler, { accion: "crear", pagina: "nueva", titulo: "Nueva" });
  await put(handler, { pagina: "nueva", md: "# dos", version: 1 });
  await put(handler, { pagina: "nueva", md: "# tres", version: 2 });
  assert.equal((await del(handler, { pagina: "nueva", version: 3 })).status, 200);
  assert.ok(!redis.data.has("hw:rev:uuv:electronica:nueva"), "la lista de revisiones se borra");
  const [entrada] = [...redis.data.get("hw:papelera:uuv:electronica").values()].map((v) => JSON.parse(v));
  assert.equal(entrada.revisiones.length, 2);
  assert.equal(entrada.revisionesOmitidas, 0);
  assert.deepEqual(entrada.revisiones.map((r) => r.version), [2, 1]);
  assert.equal(typeof entrada.revisiones[0].md, "string");
  await post(handler, { accion: "crear", pagina: "nueva", titulo: "Nueva" });
  const v = (await (await pagina(handler, "nueva")).json()).pagina.version;
  assert.deepEqual(await (await pagina(handler, "nueva", "ana", { revisiones: "1" })).json(), { revisiones: [] });
  assert.equal((await post(handler, { accion: "restaurar", pagina: "nueva", revision: 0, version: v })).status, 404);
});

test("DELETE: con revisiones grandes la papelera respeta el presupuesto de bytes, conserva las recientes y cuenta las omitidas", async () => {
  const { PRESUPUESTO_PAPELERA_BYTES } = await core();
  const { handler, redis } = await montar();
  await post(handler, { accion: "crear", pagina: "nueva", titulo: "Nueva" });
  for (let v = 1; v <= 20; v++) {
    const res = await put(handler, { pagina: "nueva", md: `${v}`.padEnd(100 * 1024, "x"), version: v });
    assert.equal(res.status, 200, `PUT ${v}`);
    await redis.exec([["DEL", "hw:rl:edi"]]);
  }
  assert.equal((await del(handler, { pagina: "nueva", version: 21 })).status, 200);
  assert.ok(!redis.data.has("hw:rev:uuv:electronica:nueva"), "la lista de revisiones se borra");
  const [entrada] = [...redis.data.get("hw:papelera:uuv:electronica").values()].map((v) => JSON.parse(v));
  assert.ok(Buffer.byteLength(JSON.stringify(entrada.revisiones)) <= PRESUPUESTO_PAPELERA_BYTES);
  assert.ok(entrada.revisiones.length > 0 && entrada.revisiones.length < 20);
  assert.equal(entrada.revisionesOmitidas, 20 - entrada.revisiones.length);
  assert.deepEqual(entrada.revisiones.map((r) => r.version), Array.from({ length: entrada.revisiones.length }, (_, i) => 20 - i), "las más recientes");
});

// ---------- Fencing del candado ----------

const sinLocks = (r) => JSON.stringify(JSON.parse(instantanea(r)).filter(([k]) => !k.includes(":lock:")));

test("fencing: si el candado ya no es nuestro al escribir, no se aplica nada y responde 409 (PUT, restaurar, borrar, crear, reordenar, inicializar)", async () => {
  const casos = [
    ["PUT", (h) => put(h, { pagina: "pcb", md: "# tarde", version: 1 }), true, false],
    ["restaurar", (h) => post(h, { accion: "restaurar", pagina: "pcb", revision: 0, version: 2 }), true, true],
    ["borrar", (h) => del(h, { pagina: "pcb", version: 1 }), true, false],
    ["crear", (h) => post(h, { accion: "crear", pagina: "nueva", titulo: "Nueva" }), true, false],
    ["reordenar", (h) => post(h, { accion: "reordenar", orden: ["pcb", "potencia", "arquitectura"] }), true, false],
    ["inicializar", (h) => post(h, { accion: "inicializar" }), false, false],
  ];
  for (const [nombre, accion, init, previo] of casos) {
    const { handler, redis } = init ? await inicializado() : await montar();
    if (previo) await put(handler, { pagina: "pcb", md: "# a", version: 1 });
    await redis.exec([["DEL", "hw:rl:edi"]]);
    const antes = sinLocks(redis);
    const orig = redis.exec.bind(redis);
    redis.exec = async (cmds) => {
      // Simula la expiración del lease y que otro tomó el candado, justo antes de la escritura final.
      if (cmds.some((c) => c[0] === "EVAL" && String(c[1]).includes("FENCED"))) {
        for (const k of [...redis.data.keys()]) if (k.includes(":lock:")) redis.data.set(k, "de-otro");
      }
      return orig(cmds);
    };
    const res = await accion(handler);
    assert.equal(res.status, 409, nombre);
    assert.match((await res.json()).error, /otro guardado en curso/, nombre);
    assert.equal(sinLocks(redis), antes, `${nombre}: no se escribió nada`);
  }
});

test("fencing con candados anidados: perder solo el del índice basta para que no se escriba", async () => {
  const { handler, redis } = await inicializado();
  await redis.exec([["DEL", "hw:rl:edi"]]);
  const orig = redis.exec.bind(redis);
  redis.exec = async (cmds) => {
    if (cmds.some((c) => c[0] === "EVAL" && String(c[1]).includes("FENCED"))) redis.data.delete("hw:lock:uuv:electronica:__indice");
    return orig(cmds);
  };
  assert.equal((await put(handler, { pagina: "pcb", md: "# tarde", version: 1 })).status, 409);
  assert.equal((await (await pagina(handler, "pcb")).json()).pagina.version, 1);
});

test("fencing: la escritura final es un solo EVAL con los dos candados (slug e índice) en KEYS", async () => {
  const { handler, redis } = await inicializado();
  await redis.exec([["DEL", "hw:rl:edi"]]);
  redis.comandos.length = 0;
  assert.equal((await put(handler, { pagina: "pcb", md: "# ok", version: 1 })).status, 200);
  const ev = redis.comandos.find((c) => c[0] === "EVAL" && String(c[1]).includes("FENCED"));
  assert.ok(ev, "hay EVAL de fencing");
  assert.equal(ev[2], 2);
  assert.deepEqual([ev[3], ev[4]].sort(), ["hw:lock:uuv:electronica:__indice", "hw:lock:uuv:electronica:pcb"]);
});

test("tenencias por petición: dos peticiones concurrentes en distintas disciplinas no se interfieren", { timeout: 10000 }, async () => {
  const proyectos = [{ id: "uuv", disciplinas: { electronica: { plantilla: "electronica", editores: [EDITOR] }, mecanica: { plantilla: "mecanica", editores: [EDITOR] } } }];
  const { handler, redis } = await montar({ proyectos });
  assert.equal((await post(handler, { accion: "inicializar" })).status, 201);
  assert.equal((await post(handler, { accion: "inicializar", disciplina: "mecanica" })).status, 201);
  await redis.exec([["DEL", "hw:rl:edi"]]);
  const evals = [];
  let aEnPunto, bEnPunto;
  const aListo = new Promise((r) => (aEnPunto = r));
  const bListo = new Promise((r) => (bEnPunto = r));
  let liberarA, liberarB;
  const puertaA = new Promise((r) => (liberarA = r));
  const puertaB = new Promise((r) => (liberarB = r));
  const orig = redis.exec.bind(redis);
  redis.exec = async (cmds) => {
    if (cmds.some((c) => c[0] === "HGETALL" && c[1] === "hw:pag:uuv:electronica:pcb")) { aEnPunto(); await puertaA; }
    const ev = cmds.find((c) => c[0] === "EVAL" && String(c[1]).includes("FENCED"));
    if (ev) {
      evals.push(ev);
      if (ev[3].includes(":mecanica:")) { bEnPunto(); await puertaB; }
    }
    return orig(cmds);
  };
  const a = put(handler, { pagina: "pcb", md: "# a", version: 1 });
  await aListo; // A retiene sus candados
  const b = put(handler, { disciplina: "mecanica", pagina: "ensamble", md: "# b", version: 1 });
  await bListo; // B ya construyó su EVAL mientras A retiene los suyos
  liberarA();
  assert.equal((await a).status, 200); // A termina y suelta sus candados
  liberarB();
  assert.equal((await b).status, 200, "B no da 409 espurio por candados de A ya liberados");
  assert.equal(evals.length, 2);
  for (const ev of evals) {
    assert.equal(ev[2], 2, "cada EVAL lleva solo sus 2 candados");
    const disc = ev[3].includes(":mecanica:") ? "mecanica" : "electronica";
    assert.ok(ev.slice(3, 5).every((k) => k.startsWith(`hw:lock:uuv:${disc}:`)), `claves de ${disc}`);
  }
});

test("un fallo a mitad de una petición (sin finally) no afecta a la siguiente en el mismo handler", { timeout: 10000 }, async () => {
  const { handler, redis } = await inicializado();
  await redis.exec([["DEL", "hw:rl:edi"]]);
  const orig = redis.exec.bind(redis);
  let colgar = true;
  let llego;
  const alPunto = new Promise((r) => (llego = r)); // se resuelve cuando la petición muerta llega a su lectura
  redis.exec = async (cmds) => {
    if (colgar && cmds.some((c) => c[0] === "HGETALL" && c[1] === "hw:pag:uuv:electronica:pcb")) {
      colgar = false;
      llego();
      return new Promise(() => {}); // la invocación muere: nunca ejecuta su finally
    }
    return orig(cmds);
  };
  void put(handler, { pagina: "pcb", md: "# muerta", version: 1 });
  await alPunto; // sincronización por evento, no por tiempo: la petición ya retiene sus candados
  for (const k of ["hw:lock:uuv:electronica:__indice", "hw:lock:uuv:electronica:pcb"]) assert.ok(redis.data.has(k), `la petición muerta debe retener ${k}`);
  redis.reloj.ahora = () => Date.now() + 11_000; // el lease huérfano caduca
  const res = await put(handler, { pagina: "pcb", md: "# viva", version: 1 });
  assert.equal(res.status, 200);
  assert.equal((await (await pagina(handler, "pcb")).json()).pagina.md, "# viva");
});

// ---------- Límite de tasa ----------

test("límite de tasa igual que comentarios: 10 escrituras por minuto y la 11.ª → 429 con Retry-After; las lecturas no cuentan", async () => {
  const { handler } = await inicializado();
  for (let i = 0; i < 5; i++) assert.equal((await indice(handler, EDITOR)).status, 200);
  let v = 1;
  for (let i = 0; i < 9; i++) assert.equal((await put(handler, { pagina: "pcb", md: `# ${i}`, version: v++ })).status, 200, `escritura ${i + 2}`);
  const res = await put(handler, { pagina: "pcb", md: "# 11", version: v });
  assert.equal(res.status, 429);
  assert.ok(Number(res.headers.get("retry-after")) > 0);
});

// ---------- Módulo compartido (sin duplicar el cliente Redis ni la sesión) ----------

test("estructura: hardware-core no tiene cliente de almacén propio ni duplica la verificación de sesión (api-comun)", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../lib/hardware-core.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\/pipeline|fetch\(/, "sin cliente REST propio: el almacén se inyecta");
  assert.doesNotMatch(src, /createHmac|crypto\.subtle/, "sin otra verificación HMAC");
  assert.match(src, /from\s+["']\.\/api-comun\.mjs["']/);
  const comun = await import("../lib/api-comun.mjs");
  assert.equal(typeof comun.exigirSesion, "function");
});

test("estructura: worker/index.mjs delega /api/hardware en lib/hardware-core.mjs con projects.json y las plantillas importadas como JSON", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../worker/index.mjs", import.meta.url), "utf8");
  assert.match(src, /from\s+["']\.\.\/lib\/hardware-core\.mjs["']/);
  assert.match(src, /projects\.json["']\s+with\s+\{\s*type:\s*["']json["']\s*\}/);
  assert.match(src, /plantillas\/electronica\.json["']\s+with/);
  assert.match(src, /plantillas\/mecanica\.json["']\s+with/);
});

test("entidad numérica de sustituto (&#xd800;) no rompe la API: devuelve el md tal cual y sin html (el render es del cliente)", async () => {
  const { handler } = await inicializado();
  const md = "[x](&#xd800;javascript:alert(1)) [y](&#55296;javascript:alert(2))";
  assert.equal((await put(handler, { pagina: "pcb", md, version: 1 })).status, 200);
  const res = await pagina(handler, "pcb");
  assert.equal(res.status, 200);
  const { pagina: p } = await res.json();
  assert.equal(p.html, undefined, "sin html: renderiza el navegador");
  assert.equal(p.md, md);
});

test("PUT con cambio de título toma el candado del índice", async () => {
  const m = await inicializado();
  const { handler, redis } = m;
  const orig = redis.exec.bind(redis);
  const claves = [];
  redis.exec = async (cmds) => {
    for (const c of cmds) if (c[0] === "SET" && String(c[1]).includes(":lock:")) claves.push(c[1]);
    return orig(cmds);
  };
  assert.equal((await put(handler, { pagina: "pcb", md: "# PCB", version: 1, titulo: "PCB nueva" })).status, 200);
  assert.ok(claves.some((k) => k.endsWith(":__indice")), `candados tomados: ${claves.join(",")}`);
});

test("la clave de candado del índice no colisiona con una página de slug `indice`", async () => {
  const { handler } = await inicializado();
  assert.equal((await post(handler, { accion: "crear", pagina: "indice", titulo: "Índice" })).status, 201);
  assert.equal((await put(handler, { pagina: "indice", md: "# i", version: 1 })).status, 200);
  assert.equal((await del(handler, { pagina: "indice", version: 2 })).status, 200);
});

test("inicializar tras perder el índice conserva el título guardado de las páginas con hash", async () => {
  const { handler, redis } = await inicializado();
  assert.equal((await put(handler, { pagina: "pcb", titulo: "PCB renombrada", md: "# x", version: 1 })).status, 200);
  redis.data.delete("hw:uuv:electronica:indice");
  const res = await post(handler, { accion: "inicializar" });
  assert.equal(res.status, 201);
  const pcb = (await res.json()).paginas.find((p) => p.slug === "pcb");
  assert.equal(pcb.titulo, "PCB renombrada");
});

test("restaurar con título distinto toma el candado del índice y actualiza el índice", async () => {
  const { handler, redis } = await inicializado();
  await put(handler, { pagina: "pcb", md: "# buena", version: 1 });
  await put(handler, { pagina: "pcb", md: "# otra", version: 2, titulo: "PCB nueva" });
  // revisiones[0] guarda el título anterior ("PCB").
  const orig = redis.exec.bind(redis);
  const claves = [];
  redis.exec = async (cmds) => {
    for (const c of cmds) if (c[0] === "SET" && String(c[1]).includes(":lock:")) claves.push(c[1]);
    return orig(cmds);
  };
  assert.equal((await post(handler, { accion: "restaurar", pagina: "pcb", revision: 0, version: 3 })).status, 200);
  assert.ok(claves.some((k) => k.endsWith(":__indice")), "toma el candado del índice");
  const j = await (await indice(handler, "ana")).json();
  assert.equal(j.paginas.find((p) => p.slug === "pcb").titulo, "PCB");
});

test("el candado solo lo libera su dueño: si el lease expiró y otro lo tomó, no se borra", async () => {
  const { handler, redis } = await inicializado();
  const orig = redis.exec.bind(redis);
  redis.exec = async (cmds) => {
    // Simula expiración + readquisición por otro justo antes de liberar.
    for (const c of cmds) if (c[0] === "EVAL" && String(c[1]).includes("'del'")) redis.data.set("hw:lock:uuv:electronica:pcb", "de-otro");
    return orig(cmds);
  };
  assert.equal((await put(handler, { pagina: "pcb", md: "# x", version: 1 })).status, 200);
  assert.equal(redis.data.get("hw:lock:uuv:electronica:pcb"), "de-otro");
});

test("el candado propio sí se libera y el fake caduca el lease a los 10 s", async () => {
  const { handler, redis } = await inicializado();
  assert.equal((await put(handler, { pagina: "pcb", md: "# x", version: 1 })).status, 200);
  assert.ok(!redis.data.has("hw:lock:uuv:electronica:pcb"));
  await redis.exec([["SET", "k", "v", "NX", "EX", 10]]);
  { const ttl = (await redis.exec([["TTL", "k"]]))[0]; assert.ok(ttl > 0 && ttl <= 10, `TTL fuera de rango: ${ttl}`); }
  const t = Date.now();
  redis.reloj.ahora = () => t + 11000;
  assert.equal((await redis.exec([["GET", "k"]]))[0], null);
});

test("DELETE: lee las revisiones por tramos (LRANGE <= 5 elementos, como mucho 2 lecturas) y omitidas = total - guardadas", async () => {
  const { handler, redis } = await montar();
  await post(handler, { accion: "crear", pagina: "nueva", titulo: "Nueva" });
  for (let v = 1; v <= 20; v++) {
    assert.equal((await put(handler, { pagina: "nueva", md: `${v}`.padEnd(100 * 1024, "x"), version: v })).status, 200);
    await redis.exec([["DEL", "hw:rl:edi"]]);
  }
  const antes = redis.comandos.length;
  assert.equal((await del(handler, { pagina: "nueva", version: 21 })).status, 200);
  const lr = redis.comandos.slice(antes).filter((c) => c[0] === "LRANGE");
  assert.ok(lr.length >= 1 && lr.length <= 2, `LRANGE emitidos: ${lr.length}`);
  for (const c of lr) assert.ok(Number(c[3]) - Number(c[2]) + 1 <= 5, "tramo de 5 como máximo");
  const [entrada] = [...redis.data.get("hw:papelera:uuv:electronica").values()].map((v) => JSON.parse(v));
  assert.ok(entrada.revisiones.length > 0);
  assert.equal(entrada.revisionesOmitidas, 20 - entrada.revisiones.length);
});

test("DELETE: historial pequeño se lee entero y en orden; sin revisiones, papelera vacía y omitidas 0", async () => {
  const { handler, redis } = await montar();
  await post(handler, { accion: "crear", pagina: "nueva", titulo: "Nueva" });
  await put(handler, { pagina: "nueva", md: "# dos", version: 1 });
  await put(handler, { pagina: "nueva", md: "# tres", version: 2 });
  assert.equal((await del(handler, { pagina: "nueva", version: 3 })).status, 200);
  let [e] = [...redis.data.get("hw:papelera:uuv:electronica").values()].map((v) => JSON.parse(v));
  assert.deepEqual(e.revisiones.map((r) => r.version), [2, 1]);
  assert.equal(e.revisionesOmitidas, 0);
  // Sin revisiones: se vacía la lista antes de borrar.
  await post(handler, { accion: "crear", pagina: "otra", titulo: "Otra" });
  await redis.exec([["DEL", "hw:rev:uuv:electronica:otra"]]);
  const v = (await (await pagina(handler, "otra")).json()).pagina.version;
  const antes = redis.comandos.length;
  assert.equal((await del(handler, { pagina: "otra", version: v })).status, 200);
  assert.ok(redis.comandos.slice(antes).some((c) => c[0] === "LLEN"));
  e = [...redis.data.get("hw:papelera:uuv:electronica").values()].map((x) => JSON.parse(x)).find((x) => x.titulo === "Otra");
  assert.deepEqual(e.revisiones, []);
  assert.equal(e.revisionesOmitidas, 0);
});

// ---------- Índice de búsqueda ----------
async function conIndice(t, migrada = true) {
  const DB = crearD1();
  t.after(() => DB.cerrar());
  if (!migrada) DB.sqlite.exec("DROP TABLE indice_hardware");
  const { handler, redis } = await montar({ redis: clienteD1(DB), env: { DB } });
  const buscar = async (buscar) => {
    const r = await indice(handler, "ana", { buscar });
    assert.equal(r.status, 200);
    return r.json();
  };
  const fila = (slug) => DB.sqlite.prepare("SELECT * FROM indice_hardware WHERE slug=?").get(slug);
  return { DB, handler, redis, buscar, fila };
}

test("D1: inicializar, crear, editar, restaurar, papelera y diagrama actualizan el índice en el lote de la página", async (t) => {
  const { DB, handler, redis, buscar, fila } = await conIndice(t);
  const batch = DB.batch;
  let lotes = 0;
  DB.batch = (sentencias) => {
    if (sentencias.some((s) => s.sql.startsWith("INSERT INTO hash") && s.params[0].startsWith("hw:pag:"))) {
      assert.ok(sentencias.some((s) => s.sql.includes("INTO indice_hardware")));
      lotes++;
    }
    return batch(sentencias);
  };
  assert.equal((await post(handler, { accion: "inicializar" })).status, 201);
  assert.equal(fila("potencia").version, "1");
  const p = { pagina: "prueba" };
  assert.equal((await post(handler, { ...p, accion: "crear", titulo: "Anterior", seccion: "potencia" })).status, 201);
  assert.equal(fila(p.pagina).titulo, "Anterior");
  assert.equal((await put(handler, { ...p, version: 1, titulo: "Nuevo", md: "Única /pose" })).status, 200);
  assert.equal(fila(p.pagina).version, "2");
  assert.equal((await buscar("unica")).resultados[0].seccion, "potencia");
  assert.equal((await buscar("/pose")).codigos.total, 1);
  assert.equal((await post(handler, { ...p, accion: "restaurar", revision: 0, version: 2 })).status, 200);
  assert.equal(fila(p.pagina).version, "3");
  assert.equal((await buscar("/pose")).codigos.total, 0);
  assert.equal((await del(handler, { ...p, version: 3 })).status, 200);
  assert.equal(fila(p.pagina), undefined);
  assert.deepEqual((await buscar("anterior")).resultados, []);
  assert.equal((await post(handler, { accion: "restaurar-papelera", id: `prueba:${T0}` })).status, 200);
  assert.equal(fila(p.pagina).version, "4");
  assert.equal((await buscar("anterior")).resultados[0].slug, p.pagina);
  const fuente = "11111111-1111-4111-8111-111111111111";
  const svg = "22222222-2222-4222-8222-222222222222";
  const meta = (tipo) => JSON.stringify({ tipo, disciplina: BASE.disciplina });
  await redis.exec([["HSET", "hw:arch:uuv", fuente, meta("drawio"), svg, meta("svg")]]);
  assert.equal((await post(handler, { ...p, accion: "diagrama", version: 4, fuenteAnterior: null, fuente, svg })).status, 200);
  assert.equal(fila(p.pagina).version, "5");
  assert.equal(lotes, 6);
});

test("D1: un índice que falla no impide guardar ni permite que se vea la versión antigua", async (t) => {
  const { DB, handler, redis, buscar, fila } = await conIndice(t);
  await post(handler, { accion: "inicializar" });
  DB.sqlite.exec("CREATE TRIGGER falla BEFORE INSERT ON indice_hardware BEGIN SELECT RAISE(ABORT, 'fallo'); END");
  assert.equal((await put(handler, { pagina: "pcb", version: 1, md: "Editada" })).status, 200);
  assert.equal(fila("pcb").version, "1");
  assert.equal((await (await pagina(handler, "pcb")).json()).pagina.md, "Editada");
  assert.deepEqual(await redis.exec([["LLEN", "hw:rev:uuv:electronica:pcb"]]), [1]);
  assert.deepEqual(await buscar("capas"), { resultados: [], hayMas: false, parcial: true });
  DB.sqlite.exec("DROP TRIGGER falla");
  assert.equal((await buscar("editada")).resultados[0].slug, "pcb");
  assert.equal(fila("pcb").version, "2");
  DB.sqlite.exec("UPDATE indice_hardware SET formato=0, plegado='fantasma' WHERE slug='pcb'");
  assert.deepEqual(await buscar("fantasma"), { resultados: [], hayMas: false, parcial: false });
  assert.equal(fila("pcb").plegado, "pcb editada");
});

test("D1: sin respuesta al guardar, solo se da por hecho si lo guardado es lo mío", async (t) => {
  const { DB, handler, redis } = await conIndice(t);
  await post(handler, { accion: "inicializar" });
  const batch = DB.batch;
  const alGuardar = (fn) => (DB.batch = async (sentencias) => {
    if (!sentencias.some((s) => s.sql.startsWith("INSERT INTO hash") && s.params[0].startsWith("hw:pag:"))) return batch(sentencias);
    DB.batch = batch;
    await fn(sentencias);
    throw new Error("sin respuesta");
  });
  alGuardar(batch);
  assert.equal((await put(handler, { pagina: "pcb", version: 1, md: "Mía" })).status, 200);
  assert.deepEqual(await redis.exec([["LLEN", "hw:rev:uuv:electronica:pcb"]]), [1], "una sola revisión");
  // Caducó el candado y otra persona guardó la misma versión.
  alGuardar(() => DB.sqlite.exec(`DELETE FROM claves WHERE k LIKE 'hw:lock:%';
    UPDATE hash SET v='De otra persona' WHERE k='hw:pag:uuv:electronica:pcb' AND campo='md';
    UPDATE hash SET v='3' WHERE k='hw:pag:uuv:electronica:pcb' AND campo='version'`));
  assert.equal((await put(handler, { pagina: "pcb", version: 2, md: "Perdida" })).status, 409);
  assert.equal((await (await pagina(handler, "pcb")).json()).pagina.md, "De otra persona");
});

test("D1: si falla la consulta del índice, se leen las páginas", async (t) => {
  const { DB, handler, buscar } = await conIndice(t);
  await post(handler, { accion: "inicializar" });
  const slugs = async () => (await buscar("capas")).resultados.map((r) => r.slug);
  const antes = await slugs();
  assert.ok(antes.length);
  const batch = DB.batch;
  let fallos = 0;
  DB.batch = async (sentencias) => {
    if (sentencias[0].sql.includes("AS parcial")) throw new Error(`fallo ${++fallos}`);
    return batch(sentencias);
  };
  assert.deepEqual(await slugs(), antes);
  assert.equal(fallos, 1);
});

test("D1: un relleno atrasado no pisa un guardado concurrente", async (t) => {
  const { DB, handler, buscar, fila } = await conIndice(t);
  await post(handler, { accion: "inicializar" });
  DB.sqlite.exec("DELETE FROM indice_hardware WHERE slug='pcb'");
  const batch = DB.batch;
  let guardado;
  DB.batch = async (sentencias) => {
    if (sentencias[0].sql.includes("INTO indice_hardware")) {
      DB.batch = batch;
      guardado = await put(handler, { pagina: "pcb", version: 1, titulo: "Cambio", md: "Actual" });
    }
    return batch(sentencias);
  };
  const r = await buscar("actual");
  assert.equal(guardado.status, 200);
  assert.equal(fila("pcb").version, "2");
  assert.equal(r.parcial, false);
  assert.equal(r.resultados[0].titulo, "Cambio");
});

test("D1 sin 0009: guarda, lee, busca y encuentra menciones y piezas", async (t) => {
  const { handler, buscar } = await conIndice(t, false);
  assert.equal((await post(handler, { accion: "inicializar" })).status, 201);
  const md = "Fusible [ir](?p=potencia)\n\n```kicad\narchivo: 11111111-1111-4111-8111-111111111111\nestado: rota\n```";
  assert.equal((await put(handler, { pagina: "pcb", version: 1, md })).status, 200);
  assert.equal((await (await pagina(handler, "pcb")).json()).pagina.md, md);
  assert.equal((await buscar("fusible")).resultados[0].slug, "pcb");
  assert.equal((await (await indice(handler, "ana", { menciona: "potencia" })).json()).mencionada[0].slug, "pcb");
  assert.equal((await (await indice(handler, "ana", { piezas: "1" })).json()).piezas[0].slug, "pcb");
});

// ---------- Estado de placas y piezas ----------

test("?piezas=1: revisión y estado de los bloques válidos del área; sin acceso al proyecto no dice nada", async () => {
  const { handler } = await inicializado();
  const id = "3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a90";
  const bloque = (tipo, extra) => `\`\`\`${tipo}\narchivo: ${id}\n${extra}\n\`\`\`\n`;
  const md = ["# PCB", bloque("kicad", "titulo: Placa\nrevision: B2\nestado: rota"), bloque("modelo", "estado: quemada"), bloque("modelo", "titulo: Sin datos"), `\`\`\`\`text\n${bloque("kicad", "estado: rota")}\`\`\`\``].join("\n\n");
  assert.equal((await put(handler, { pagina: "pcb", titulo: "PCB", md, version: 1 })).status, 200);
  const res = await indice(handler, "ana", { piezas: "1" });
  assert.equal(res.status, 200);
  cabecerasJson(res, "piezas");
  assert.deepEqual(await res.json(), { piezas: [{ titulo: "Placa", tipo: "kicad", estado: "rota", revision: "B2", slug: "pcb", pagina: "PCB" }] });
  assert.deepEqual(await (await indice(handler, "ana", { disciplina: "mecanica", piezas: "1" })).json(), { piezas: [] });
  const sinAcceso = await indice(handler, "ana", { proyecto: "restringido-demo", piezas: "1" });
  assert.equal(sinAcceso.status, 403);
  assert.equal((await sinAcceso.json()).piezas, undefined);
});

test("D1: tablero y código de la última de 205 páginas, también tras una edición", async (t) => {
  const { handler, redis, buscar } = await conIndice(t);
  const lista = Array.from({ length: 205 }, (_, i) => ({ slug: `p${i}`, titulo: `Hoja ${i}` }));
  const md = "```kicad\narchivo: 11111111-1111-4111-8111-111111111111\ntitulo: placa_potencia\nrevision: R1\n```";
  await redis.exec([
    ["SET", "hw:uuv:electronica:indice", JSON.stringify(lista)],
    ...lista.map(({ slug, titulo }) => ["HSET", `hw:pag:uuv:electronica:${slug}`, "titulo", titulo, "version", 1, "md", slug === "p204" ? md : "nada"]),
  ]);
  const tablero = async () => (await indice(handler, "ana", { piezas: "1" })).json();
  let r = await tablero();
  assert.deepEqual(r, { piezas: [], parcial: true });
  for (let i = 0; i < 25 && r.parcial; i++) r = await tablero();
  assert.deepEqual(r, { piezas: [{ titulo: "placa_potencia", tipo: "kicad", estado: "", revision: "R1", slug: "p204", pagina: "Hoja 204" }] });
  assert.equal((await buscar("placa_potencia")).codigos.paginas[0].slug, "p204");
  assert.equal((await put(handler, { pagina: "p204", version: 1, md: "sin pieza" })).status, 200);
  assert.deepEqual(await tablero(), { piezas: [] });
  assert.equal((await buscar("placa_potencia")).codigos.total, 0);
});

test("?piezas=1: si el área tiene más páginas de las que se revisan, lo dice", async () => {
  const { handler, redis } = await inicializado();
  const muchas = Array.from({ length: 201 }, (_, i) => ({ slug: `p${i}`, titulo: `P ${i}`, orden: i }));
  const [indiceReal] = await redis.exec([["GET", "hw:uuv:electronica:indice"]]);
  assert.ok(indiceReal);
  await redis.exec([["SET", "hw:uuv:electronica:indice", JSON.stringify(muchas)]]);
  assert.deepEqual(await (await indice(handler, "ana", { piezas: "1" })).json(), { piezas: [], parcial: true });
});
