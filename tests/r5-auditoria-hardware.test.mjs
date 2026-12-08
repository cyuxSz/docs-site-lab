// Lote R5 · Estado de auditoría de las páginas de hardware: migración 0005 (tabla auditoria_paginas), lectura en los
// GET de /api/hardware (clave `auditoria` en la raíz de la respuesta, sin tocar `paginas[]` ni `pagina`), escritura con
// POST accion="auditoria" solo para editores, y que una página recreada o restaurada nunca hereda el estado anterior.
// El token de subida (vts_) no puede cambiar el estado ni recibe claves de query nuevas.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { crearD1, archivosMigracion } from "./fixtures/d1-sqlite.mjs";
import { almacenMemoria as fakeRedis } from "./fixtures/almacen-memoria.mjs";
import { DEMO } from "./fixtures/acceso-demo.mjs";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

const SECRET = "s".repeat(40);
const ORIGIN = "https://docs.example";
const URL_API = `${ORIGIN}/api/hardware/`;
const T0 = Date.parse("2026-12-03T12:00:00Z");
const ISO0 = new Date(T0).toISOString();
const EDITOR = "edi";
const ESTADOS = ["sin-auditar", "en-revision", "auditada"];

const PLANTILLAS = {
  electronica: [
    { slug: "arquitectura", titulo: "Arquitectura", md: "# Arquitectura\n" },
    { slug: "potencia", titulo: "Potencia", md: "# Potencia\n" },
    { slug: "pcb", titulo: "PCB", md: "# PCB\n" },
  ],
  mecanica: [{ slug: "ensamble", titulo: "Ensamble", md: "# Ensamble\n" }],
};
const PROYECTOS = [
  {
    id: "uuv",
    editoresDocs: ["docuser"],
    disciplinas: { electronica: { plantilla: "electronica", editores: [EDITOR] }, mecanica: { plantilla: "mecanica", editores: ["meca"] } },
  },
  { id: "restringido-demo", disciplinas: { electronica: { plantilla: "electronica", editores: ["cyuxSz"] } } },
  { id: "usv" },
];

beforeEach(() => {
  process.env.SESSION_SECRET = SECRET;
});

function cookieDe(login) {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`)}`;
}

function insertarRol(db, { login, rol, proyecto = "", disciplina = "" }) {
  db.sqlite
    .prepare("INSERT INTO roles (login, rol, proyecto, disciplina, nombre, avatar, otorgado_por, creado) VALUES (?, ?, ?, ?, '', '', 'sistema', ?)")
    .run(login, rol, proyecto, disciplina, T0);
}

// D1 al que le falla todo lo que toque la tabla nueva (p. ej. migración 0005 sin aplicar); lo demás sigue igual.
function d1SinTabla(db) {
  return {
    ...db,
    prepare(sql) {
      if (/auditoria_paginas/i.test(sql)) throw new Error("D1_ERROR: no such table: auditoria_paginas");
      return db.prepare(sql);
    },
  };
}

async function montar({ db = crearD1(), env = {}, reloj = { t: T0 }, conDb = true } = {}) {
  const { crearHandler } = await import("../lib/hardware-core.mjs");
  const redis = fakeRedis();
  const handler = crearHandler({
    env: { SESSION_SECRET: SECRET, ...(conDb ? { DB: db } : {}), ...env },
    redis,
    proyectos: PROYECTOS,
    restringidos: DEMO,
    plantillas: PLANTILLAS,
    ahora: () => reloj.t,
  });
  return { handler, redis, db, reloj };
}

function req(method, { login, body, query = {}, origin = ORIGIN, ct = "application/json", crudo } = {}) {
  const headers = {};
  if (login) headers.cookie = cookieDe(login);
  if (method !== "GET") {
    if (ct) headers["content-type"] = ct;
    if (origin) headers.origin = origin;
  }
  const qs = new URLSearchParams(query).toString();
  return new Request(qs ? `${URL_API}?${qs}` : URL_API, { method, headers, body: crudo ?? (body === undefined ? undefined : JSON.stringify(body)) });
}

const BASE = { proyecto: "uuv", disciplina: "electronica" };
const indice = async (h, login = "ana", base = BASE) => {
  const res = await h(req("GET", { login, query: base }));
  return { res, json: await res.json() };
};
const pagina = async (h, slug, login = "ana", base = BASE) => {
  const res = await h(req("GET", { login, query: { ...base, pagina: slug } }));
  return { res, json: await res.json() };
};
const post = (h, body, login = EDITOR, extra = {}) => h(req("POST", { login, body: { ...BASE, ...body }, ...extra }));
const auditar = (h, slug, estado, login = EDITOR, extra = {}) => post(h, { accion: "auditoria", pagina: slug, estado }, login, extra);
const filas = (db) => db.sqlite.prepare("SELECT proyecto, disciplina, slug, estado, cambiado_por FROM auditoria_paginas ORDER BY proyecto, disciplina, slug").all().map((f) => ({ ...f }));

async function inicializado(opciones) {
  const m = await montar(opciones);
  const res = await post(m.handler, { accion: "inicializar" });
  assert.equal(res.status, 201, "preparación: inicializar la disciplina");
  return m;
}
const SIN = { estado: "sin-auditar", cambiadoPor: null, cambiado: null };

// Disciplina inicializada con un D1 sano y, sobre el mismo almacén de páginas, un handler al que le falla la tabla
// de auditoría (inicializar con la tabla caída responde 503 por diseño: ver el test de «estado heredado»).
async function conTablaCaida() {
  const { crearHandler } = await import("../lib/hardware-core.mjs");
  const sana = await inicializado();
  const handler = crearHandler({
    env: { SESSION_SECRET: SECRET, DB: d1SinTabla(sana.db) },
    redis: sana.redis,
    proyectos: PROYECTOS,
    restringidos: DEMO,
    plantillas: PLANTILLAS,
    ahora: () => sana.reloj.t,
  });
  return { ...sana, handler };
}

// ---------- 1. Migración 0005 ----------

test("migración 0005: una sola, sin BEGIN/COMMIT/DROP, con IF NOT EXISTS y repetible", () => {
  const archivos = archivosMigracion();
  const m5 = archivos.filter((f) => f.startsWith("0005_"));
  assert.equal(m5.length, 1, `debe existir exactamente una migrations/0005_*.sql (hay: ${archivos.join(", ")})`);
  assert.match(m5[0], /auditoria/);
  const sql = leer(`migrations/${m5[0]}`);
  assert.doesNotMatch(sql, /\bBEGIN\b|\bCOMMIT\b|\bDROP\s+TABLE\b/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS auditoria_paginas\b/i);
  assert.doesNotMatch(sql.replace(/CREATE (UNIQUE )?(TABLE|INDEX) IF NOT EXISTS/gi, ""), /\bCREATE\s+(UNIQUE\s+)?(TABLE|INDEX)\b/i, "todo CREATE lleva IF NOT EXISTS");
  const db = crearD1();
  try {
    db.sqlite.exec(sql);
    db.sqlite.exec(sql);
  } finally {
    db.cerrar();
  }
});

test("migración 0005: columnas, clave primaria (proyecto, disciplina, slug) y CHECK de los tres estados", () => {
  const db = crearD1();
  try {
    const info = db.sqlite.prepare("PRAGMA table_info(auditoria_paginas)").all();
    assert.deepEqual(info.map((c) => c.name), ["proyecto", "disciplina", "slug", "estado", "cambiado_por", "cambiado"]);
    assert.deepEqual(info.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name), ["proyecto", "disciplina", "slug"]);
    for (const c of info) assert.equal(c.notnull, 1, `${c.name} NOT NULL`);
    const ins = db.sqlite.prepare("INSERT INTO auditoria_paginas (proyecto, disciplina, slug, estado, cambiado_por, cambiado) VALUES (?, ?, ?, ?, ?, ?)");
    for (const [i, e] of ESTADOS.entries()) ins.run("uuv", "electronica", `p${i}`, e, "edi", T0);
    assert.throws(() => ins.run("uuv", "electronica", "p0", "auditada", "edi", T0), /UNIQUE|PRIMARY/i, "una fila por página");
    for (const malo of ["aprobada", "", "Auditada"]) assert.throws(() => ins.run("uuv", "electronica", "otra", malo, "edi", T0), /CHECK/i, `estado «${malo}»`);
  } finally {
    db.cerrar();
  }
});

// ---------- 2. Lectura ----------

test("GET índice: `auditoria` trae el estado de cada página del índice; sin fila es sin-auditar; paginas[] no cambia", async () => {
  const { handler } = await inicializado();
  const { res, json } = await indice(handler);
  assert.equal(res.status, 200);
  assert.deepEqual(json.auditoria, { arquitectura: "sin-auditar", potencia: "sin-auditar", pcb: "sin-auditar" });
  assert.deepEqual(json.paginas, PLANTILLAS.electronica.map(({ slug, titulo }) => ({ slug, titulo })), "paginas[] sigue siendo {slug, titulo}");
  assert.equal(json.editable, false);
});

test("GET página: `auditoria` = { estado, cambiadoPor, cambiado }; sin fila, sin-auditar con nulos; `pagina` conserva sus seis campos", async () => {
  const { handler } = await inicializado();
  const { res, json } = await pagina(handler, "pcb");
  assert.equal(res.status, 200);
  assert.deepEqual(json.auditoria, SIN);
  assert.deepEqual(Object.keys(json.pagina).sort(), ["actualizado", "autor", "md", "slug", "titulo", "version"]);
});

test("GET: revisiones y papelera no cambian de forma", async () => {
  const { handler } = await inicializado();
  assert.deepEqual(Object.keys((await pagina(handler, "pcb", "ana")).json).sort(), ["auditoria", "editable", "pagina", "yo"]);
  const rev = await handler(req("GET", { login: "ana", query: { ...BASE, pagina: "pcb", revisiones: "1" } }));
  assert.deepEqual(await rev.json(), { revisiones: [] });
  const pap = await handler(req("GET", { login: EDITOR, query: { ...BASE, papelera: "1" } }));
  assert.deepEqual(await pap.json(), { papelera: [] });
});

test("GET: los lectores ven el estado que puso un editor, en el índice y en la página", async () => {
  const { handler } = await inicializado();
  assert.equal((await auditar(handler, "pcb", "auditada")).status, 200);
  assert.equal((await auditar(handler, "potencia", "en-revision")).status, 200);
  assert.deepEqual((await indice(handler, "ana")).json.auditoria, { arquitectura: "sin-auditar", potencia: "en-revision", pcb: "auditada" });
  assert.deepEqual((await pagina(handler, "pcb", "ana")).json.auditoria, { estado: "auditada", cambiadoPor: EDITOR, cambiado: ISO0 });
});

test("GET índice: una fila huérfana (página que no está en el índice) no aparece, ni las de otra disciplina o proyecto", async () => {
  const { handler, db } = await inicializado();
  const ins = db.sqlite.prepare("INSERT INTO auditoria_paginas (proyecto, disciplina, slug, estado, cambiado_por, cambiado) VALUES (?, ?, ?, 'auditada', 'x', ?)");
  ins.run("uuv", "electronica", "fantasma", T0);
  ins.run("uuv", "mecanica", "pcb", T0);
  ins.run("usv", "electronica", "pcb", T0);
  assert.deepEqual((await indice(handler)).json.auditoria, { arquitectura: "sin-auditar", potencia: "sin-auditar", pcb: "sin-auditar" });
  assert.equal((await pagina(handler, "pcb")).json.auditoria.estado, "sin-auditar");
});

test("GET: una fila con un estado desconocido en D1 se lee como sin-auditar (nunca se muestra un valor arbitrario)", async () => {
  const { handler, db } = await inicializado();
  // Tabla equivalente sin CHECK: simula un valor que la aplicación ya no reconoce.
  db.sqlite.exec("DROP TABLE auditoria_paginas; CREATE TABLE auditoria_paginas (proyecto TEXT NOT NULL, disciplina TEXT NOT NULL, slug TEXT NOT NULL, estado TEXT NOT NULL, cambiado_por TEXT NOT NULL, cambiado INTEGER NOT NULL, PRIMARY KEY (proyecto, disciplina, slug));");
  db.sqlite.prepare("INSERT INTO auditoria_paginas VALUES ('uuv', 'electronica', 'pcb', '<b>ok</b>', 'x', ?)").run(T0);
  assert.equal((await indice(handler)).json.auditoria.pcb, "sin-auditar");
  assert.equal((await pagina(handler, "pcb")).json.auditoria.estado, "sin-auditar");
});

test("GET sin binding DB o con la tabla caída: la lectura de hardware sigue y todo sale sin-auditar (nunca «auditada» por error)", async () => {
  const sinDb = await inicializado({ conDb: false });
  assert.deepEqual((await indice(sinDb.handler)).json.auditoria, { arquitectura: "sin-auditar", potencia: "sin-auditar", pcb: "sin-auditar" });
  assert.deepEqual((await pagina(sinDb.handler, "pcb")).json.auditoria, SIN);

  const rota = await conTablaCaida();
  const i = await indice(rota.handler);
  assert.equal(i.res.status, 200);
  assert.deepEqual(i.json.auditoria, { arquitectura: "sin-auditar", potencia: "sin-auditar", pcb: "sin-auditar" });
  const p = await pagina(rota.handler, "pcb");
  assert.equal(p.res.status, 200);
  assert.deepEqual(p.json.auditoria, SIN);
});

// ---------- 3. Escritura: quién puede ----------

test("POST accion=auditoria: un editor de la disciplina cambia el estado y la respuesta dice quién y cuándo", async () => {
  const { handler, db } = await inicializado();
  const res = await auditar(handler, "pcb", "en-revision");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(await res.json(), { auditoria: { estado: "en-revision", cambiadoPor: EDITOR, cambiado: ISO0 } });
  assert.deepEqual(filas(db), [{ proyecto: "uuv", disciplina: "electronica", slug: "pcb", estado: "en-revision", cambiado_por: EDITOR }]);
});

test("POST accion=auditoria: los tres estados son válidos, se puede volver a sin-auditar y queda una sola fila por página", async () => {
  const { handler, db, reloj } = await inicializado();
  for (const estado of ["auditada", "en-revision", "sin-auditar", "auditada"]) {
    reloj.t += 1000;
    const res = await auditar(handler, "pcb", estado);
    assert.equal(res.status, 200, estado);
    assert.deepEqual((await pagina(handler, "pcb")).json.auditoria, { estado, cambiadoPor: EDITOR, cambiado: new Date(reloj.t).toISOString() });
  }
  assert.equal(filas(db).length, 1);
});

test("403: lector, editor de otra disciplina y editor solo de la wiki (editoresDocs) no cambian el estado; no se escribe nada", async () => {
  const { handler, db } = await inicializado();
  for (const login of ["ana", "meca", "docuser"]) {
    const res = await auditar(handler, "pcb", "auditada", login);
    assert.equal(res.status, 403, login);
    assert.equal(typeof (await res.json()).error, "string");
  }
  assert.deepEqual(filas(db), []);
  assert.equal((await pagina(handler, "pcb")).json.auditoria.estado, "sin-auditar");
});

test("admin (ADMIN_USERS o rol admin en D1) y editores dados de alta en D1 (del proyecto o de la disciplina) sí pueden", async () => {
  const db = crearD1();
  insertarRol(db, { login: "admind1", rol: "admin" });
  insertarRol(db, { login: "edproyecto", rol: "editor", proyecto: "uuv" });
  insertarRol(db, { login: "eddisc", rol: "editor", proyecto: "uuv", disciplina: "electronica" });
  insertarRol(db, { login: "edmeca", rol: "editor", proyecto: "uuv", disciplina: "mecanica" });
  insertarRol(db, { login: "edusv", rol: "editor", proyecto: "usv" });
  const { handler } = await inicializado({ db, env: { ADMIN_USERS: "jefe" } });
  for (const login of ["jefe", "admind1", "edproyecto", "eddisc"]) assert.equal((await auditar(handler, "pcb", "auditada", login)).status, 200, login);
  for (const login of ["edmeca", "edusv"]) assert.equal((await auditar(handler, "pcb", "sin-auditar", login)).status, 403, login);
  assert.equal((await pagina(handler, "pcb")).json.auditoria.estado, "auditada");
});

test("401 sin sesión; 403 en un proyecto restringido sin acceso (antes de decir si la página existe)", async () => {
  const { handler, db } = await inicializado();
  assert.equal((await handler(req("POST", { body: { ...BASE, accion: "auditoria", pagina: "pcb", estado: "auditada" } }))).status, 401);
  const res = await handler(req("POST", { login: "ana", body: { proyecto: "restringido-demo", disciplina: "electronica", accion: "auditoria", pagina: "no-existe", estado: "auditada" } }));
  assert.equal(res.status, 403);
  assert.deepEqual(filas(db), []);
});

// ---------- 4. Escritura: mismas defensas que el resto de /api/hardware ----------

test("escritura: Origin ajeno o ausente → 403; sin application/json → 415; cuerpo por encima del tope → 413; nada escrito", async () => {
  const { handler, db } = await inicializado();
  const cuerpo = { ...BASE, accion: "auditoria", pagina: "pcb", estado: "auditada" };
  assert.equal((await handler(req("POST", { login: EDITOR, body: cuerpo, origin: "https://evil.example" }))).status, 403);
  assert.equal((await handler(req("POST", { login: EDITOR, body: cuerpo, origin: null }))).status, 403);
  assert.equal((await handler(req("POST", { login: EDITOR, body: cuerpo, ct: "text/plain" }))).status, 415);
  assert.equal((await handler(req("POST", { login: EDITOR, crudo: JSON.stringify({ ...cuerpo, relleno: "x".repeat(300 * 1024) }) }))).status, 413);
  assert.deepEqual(filas(db), []);
});

test("validación: estado fuera de la lista o slug inválido → 400; página que no existe → 404; nada escrito", async () => {
  const { handler, db } = await inicializado();
  for (const estado of ["aprobada", "", "Auditada", "en-revisión", null, 1, ["auditada"], { a: 1 }, undefined]) {
    assert.equal((await auditar(handler, "pcb", estado)).status, 400, `estado ${JSON.stringify(estado)}`);
  }
  for (const slug of ["", "PCB", "../pcb", "a b", 7, null, "x".repeat(61)]) {
    assert.equal((await auditar(handler, slug, "auditada")).status, 400, `slug ${JSON.stringify(slug)}`);
  }
  const res = await auditar(handler, "no-existe", "auditada");
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "Página no encontrada" });
  assert.deepEqual(filas(db), []);
});

test("validación: no se puede poner estado a una página que está en la papelera", async () => {
  const { handler, db } = await inicializado();
  assert.equal((await handler(req("DELETE", { login: EDITOR, body: { ...BASE, pagina: "pcb", version: 1 } }))).status, 200);
  assert.equal((await auditar(handler, "pcb", "auditada")).status, 404);
  assert.deepEqual(filas(db), []);
});

test("límite de tasa: los cambios de estado cuentan en el mismo cubo de escrituras de hardware (429 con Retry-After)", async () => {
  const { handler } = await inicializado();
  let ultimo;
  for (let i = 0; i < 11; i++) ultimo = await auditar(handler, "pcb", ESTADOS[i % 3]);
  assert.equal(ultimo.status, 429);
  assert.ok(Number(ultimo.headers.get("retry-after")) > 0);
});

test("sin binding DB o con la tabla caída: la escritura responde 503 sin detalles internos", async () => {
  const sinDb = await inicializado({ conDb: false });
  assert.equal((await auditar(sinDb.handler, "pcb", "auditada")).status, 503);

  const rota = await conTablaCaida();
  const res = await auditar(rota.handler, "pcb", "auditada");
  assert.equal(res.status, 503);
  const json = await res.json();
  assert.deepEqual(Object.keys(json), ["error"]);
  assert.doesNotMatch(json.error, /D1|SQL|no such table|auditoria_paginas/i);
});

test("SQL: el estado se escribe con parámetros enlazados (nunca interpolado en la sentencia)", async () => {
  const { handler, db } = await inicializado();
  db.stats.sql.length = 0;
  assert.equal((await auditar(handler, "pcb", "auditada")).status, 200);
  const sentencias = db.stats.sql.filter((s) => /auditoria_paginas/i.test(s));
  assert.ok(sentencias.length >= 1, "la escritura toca auditoria_paginas");
  for (const s of sentencias) assert.doesNotMatch(s, /'auditada'|'pcb'|'uuv'|'electronica'|'edi'/, `valores interpolados: ${s}`);
});

// ---------- 5. Ciclo de vida de la página ----------

async function conAuditada() {
  const m = await inicializado();
  assert.equal((await auditar(m.handler, "pcb", "auditada")).status, 200);
  return m;
}
const borrar = (h, slug, version) => h(req("DELETE", { login: EDITOR, body: { ...BASE, pagina: slug, version } }));

test("editar o restaurar una revisión no cambia el estado (lo decide el editor a mano)", async () => {
  const { handler } = await conAuditada();
  assert.equal((await handler(req("PUT", { login: EDITOR, body: { ...BASE, pagina: "pcb", md: "# PCB\n\nCuatro capas.", version: 1 } }))).status, 200);
  assert.equal((await pagina(handler, "pcb")).json.auditoria.estado, "auditada");
  assert.equal((await post(handler, { accion: "restaurar", pagina: "pcb", revision: 0, version: 2 })).status, 200);
  assert.equal((await pagina(handler, "pcb")).json.auditoria.estado, "auditada");
});

test("borrar una página quita su fila: no queda estado de una página que ya no existe", async () => {
  const { handler, db } = await conAuditada();
  assert.equal((await borrar(handler, "pcb", 1)).status, 200);
  assert.deepEqual(filas(db), []);
  assert.deepEqual((await indice(handler)).json.auditoria, { arquitectura: "sin-auditar", potencia: "sin-auditar" });
});

test("una página recreada con el mismo slug no hereda «auditada»", async () => {
  const { handler } = await conAuditada();
  assert.equal((await borrar(handler, "pcb", 1)).status, 200);
  assert.equal((await post(handler, { accion: "crear", pagina: "pcb", titulo: "PCB nueva" })).status, 201);
  assert.deepEqual((await pagina(handler, "pcb")).json.auditoria, SIN);
  assert.equal((await indice(handler)).json.auditoria.pcb, "sin-auditar");
});

test("una página restaurada desde la papelera vuelve como sin-auditar", async () => {
  const { handler } = await conAuditada();
  assert.equal((await borrar(handler, "pcb", 1)).status, 200);
  const pap = await (await handler(req("GET", { login: EDITOR, query: { ...BASE, papelera: "1" } }))).json();
  assert.equal(pap.papelera.length, 1);
  assert.equal((await post(handler, { accion: "restaurar-papelera", id: pap.papelera[0].id })).status, 200);
  assert.deepEqual((await pagina(handler, "pcb")).json.auditoria, SIN);
});

test("aunque quede una fila vieja (p. ej. el borrado de la fila falló), crear, restaurar de la papelera e inicializar la limpian", async () => {
  const sembrar = (db, slug) =>
    db.sqlite.prepare("INSERT OR REPLACE INTO auditoria_paginas (proyecto, disciplina, slug, estado, cambiado_por, cambiado) VALUES ('uuv', 'electronica', ?, 'auditada', 'viejo', ?)").run(slug, T0);

  // crear
  const a = await inicializado();
  sembrar(a.db, "nueva");
  assert.equal((await post(a.handler, { accion: "crear", pagina: "nueva", titulo: "Nueva" })).status, 201);
  assert.deepEqual((await pagina(a.handler, "nueva")).json.auditoria, SIN);

  // restaurar-papelera
  const b = await inicializado();
  assert.equal((await borrar(b.handler, "pcb", 1)).status, 200);
  sembrar(b.db, "pcb");
  const pap = await (await b.handler(req("GET", { login: EDITOR, query: { ...BASE, papelera: "1" } }))).json();
  assert.equal((await post(b.handler, { accion: "restaurar-papelera", id: pap.papelera[0].id })).status, 200);
  assert.deepEqual((await pagina(b.handler, "pcb")).json.auditoria, SIN);

  // inicializar
  const c = await montar();
  sembrar(c.db, "pcb");
  assert.equal((await post(c.handler, { accion: "inicializar" })).status, 201);
  assert.deepEqual((await indice(c.handler)).json.auditoria, { arquitectura: "sin-auditar", potencia: "sin-auditar", pcb: "sin-auditar" });
});

test("si no se puede limpiar la fila, la página no se crea ni se restaura (503): nunca nace una página con estado heredado", async () => {
  // Dos handlers sobre el mismo almacén de páginas: uno con D1 sano y otro al que le falla la tabla de auditoría.
  const { crearHandler } = await import("../lib/hardware-core.mjs");
  const base = crearD1();
  const redis = fakeRedis();
  const con = (DB) => crearHandler({ env: { SESSION_SECRET: SECRET, DB }, redis, proyectos: PROYECTOS, restringidos: DEMO, plantillas: PLANTILLAS, ahora: () => T0 });
  const sano = con(base);
  const roto = con(d1SinTabla(base));

  assert.equal((await post(roto, { accion: "inicializar" })).status, 503, "inicializar");
  assert.deepEqual((await indice(sano)).json.paginas, [], "inicializar no dejó páginas");
  assert.equal((await post(sano, { accion: "inicializar" })).status, 201);

  assert.equal((await post(roto, { accion: "crear", pagina: "nueva", titulo: "Nueva" })).status, 503, "crear");
  assert.equal((await pagina(sano, "nueva")).res.status, 404, "crear no dejó la página");

  assert.equal((await borrar(sano, "pcb", 1)).status, 200);
  const pap = await (await sano(req("GET", { login: EDITOR, query: { ...BASE, papelera: "1" } }))).json();
  assert.equal((await post(roto, { accion: "restaurar-papelera", id: pap.papelera[0].id })).status, 503, "restaurar-papelera");
  assert.equal((await pagina(sano, "pcb")).res.status, 404, "restaurar no dejó la página");
  assert.equal((await (await sano(req("GET", { login: EDITOR, query: { ...BASE, papelera: "1" } }))).json()).papelera.length, 1, "la entrada sigue en la papelera");
});

test("sin binding DB (no hay tabla que limpiar) crear e inicializar siguen funcionando como hasta ahora", async () => {
  const { handler } = await inicializado({ conDb: false });
  assert.equal((await post(handler, { accion: "crear", pagina: "nueva", titulo: "Nueva" })).status, 201);
});

// ---------- 6. Token de subida y rutas ----------

test("alcance del token de subida: accion=auditoria no pasa, ni con las ocho claves de `diagrama`", async () => {
  const { cuerpoPermitidoConSubida, permitidaConSubida } = await import("../lib/alcance-subida.mjs");
  assert.equal(cuerpoPermitidoConSubida("POST", "/api/hardware", { proyecto: "uuv", disciplina: "electronica", accion: "auditoria", pagina: "pcb", estado: "auditada" }), false);
  assert.equal(
    cuerpoPermitidoConSubida("POST", "/api/hardware", { proyecto: "uuv", disciplina: "electronica", accion: "auditoria", pagina: "pcb", version: 1, fuenteAnterior: null, fuente: "x", svg: "y" }),
    false,
  );
  for (const q of ["proyecto=uuv&disciplina=electronica&auditoria=1", "proyecto=uuv&auditoria=1", "auditoria=1", "proyecto=uuv&disciplina=electronica&pagina=pcb&auditoria=1"]) {
    assert.equal(permitidaConSubida("GET", "/api/hardware", new URLSearchParams(q)), false, q);
  }
  for (const q of ["permisos=uuv", "proyecto=uuv", "pagina=%2Fuuv%2Fx%2F"]) assert.equal(permitidaConSubida("GET", "/api/comentarios", new URLSearchParams(q)), false, q);
  assert.equal(permitidaConSubida("GET", "/api/auditoria", new URLSearchParams("proyecto=uuv")), false);
});

test("lib/alcance-subida.mjs no gana entradas en R5 (ninguna ruta ni clave nueva para el token de subida)", () => {
  const src = leer("lib/alcance-subida.mjs");
  const lista = src.slice(src.indexOf("const LISTA"), src.indexOf("]);"));
  assert.equal((lista.match(/^\s*\["(GET|POST|PUT|PATCH|DELETE) \//gm) ?? []).length, 6, "siguen siendo las seis entradas de antes");
  assert.doesNotMatch(lista, /auditoria|permisos|comentarios/);
  assert.doesNotMatch(src.slice(src.indexOf("CLAVES_DIAGRAMA")), /estado/);
});

test("por el Worker: el token de subida de un editor recibe 403 de alcance al cambiar el estado; con su sesión sí puede", async () => {
  const F = await import("./fixtures/subida.mjs");
  const { env } = F.crearEnv();
  const cab = { "content-type": "application/json", origin: F.ORIGIN };
  const ini = await F.pedir("/api/hardware/", { env, cookie: F.sesion(F.EDITOR), method: "POST", headers: cab, body: JSON.stringify({ proyecto: "uuv", disciplina: "electronica", accion: "inicializar" }) });
  assert.equal(ini.status, 201);
  const slug = (await ini.json()).paginas[0].slug;
  const cuerpo = JSON.stringify({ proyecto: "uuv", disciplina: "electronica", accion: "auditoria", pagina: slug, estado: "auditada" });

  const { token } = F.insertarToken(env, { login: F.EDITOR });
  await F.esDenegada(await F.pedir("/api/hardware/", { env, bearer: token, method: "POST", headers: { "content-type": "application/json" }, body: cuerpo }), "accion=auditoria con token de subida");
  assert.equal(Number(env.DB.sqlite.prepare("SELECT count(*) AS n FROM auditoria_paginas").get().n), 0, "el token no escribió");

  const ok = await F.pedir("/api/hardware/", { env, cookie: F.sesion(F.EDITOR), method: "POST", headers: cab, body: cuerpo });
  assert.equal(ok.status, 200, "con la sesión del editor, a través del Worker y con D1 como almacén");
  const leida = await (await F.pedir(`/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=${slug}`, { env, cookie: F.sesion("ana") })).json();
  assert.equal(leida.auditoria.estado, "auditada");
  assert.equal(leida.auditoria.cambiadoPor, F.EDITOR);
});

test("R5 no añade rutas de API: el Worker sigue sin /api/auditoria y hardware-core usa la lista de tools/auditoria.mjs", () => {
  assert.doesNotMatch(leer("worker/index.mjs"), /\/api\/auditoria/);
  const src = leer("lib/hardware-core.mjs");
  assert.match(src, /from\s+["']\.\.\/tools\/auditoria\.mjs["']/);
  assert.match(src, /accion === ["']auditoria["']/);
});
