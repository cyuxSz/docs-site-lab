// Lote R8a · Borrado de proyectos con aprobaciones y papelera (servidor):
// migración 0006, lib/borrado-core.mjs y la ruta /api/borrado (fuera de /api/admin/: la usan también los editores).
// Mandar un proyecto a la papelera pide 3 aprobaciones de logins distintos (admins y editores del proyecto), salvo
// para el propietario (PROPIETARIO_PORTAL). Siempre hay que teclear el identificador exacto. Nada se borra de verdad.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { crearD1, archivosMigracion } from "./fixtures/d1-sqlite.mjs";
import { ADMIN_DEMO, ID_DEMO } from "./fixtures/acceso-demo.mjs";
import { insertarToken } from "./fixtures/subida.mjs";
import { emitir } from "./fixtures/tokens-app.mjs";
import {
  API,
  DIA,
  SIETE_DIAS,
  T0,
  alta,
  aprobacionesDe,
  aprobar,
  cancelar,
  consultar,
  crearEnv,
  darRol,
  enPapelera,
  envConPropietario,
  espiarBatches,
  estadoDe,
  filaRegistro,
  filasPapelera,
  loteCon,
  mandarAPapelera,
  nadaEscrito,
  pedir,
  proyectoBase,
  quitarRol,
  restaurar,
  solicitar,
  solicitudes,
  sql,
} from "./fixtures/r8-borrado.mjs";

const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const existe = (rel) => existsSync(new URL(`../${rel}`, import.meta.url));
const CORE = "lib/borrado-core.mjs";

const realFetch = globalThis.fetch;
beforeEach(() => {
  mock.timers.enable({ apis: ["Date"], now: T0 });
  globalThis.fetch = async (input) => {
    throw new Error(`fetch inesperado: ${typeof input === "string" ? input : input.url}`);
  };
});
afterEach(() => {
  mock.timers.reset();
  globalThis.fetch = realFetch;
});

// ---------- 1. Migración 0006 ----------

test("c1 · migración 0006: una sola, solo aditiva (sin BEGIN/COMMIT/DROP/ALTER), con IF NOT EXISTS y repetible", () => {
  const archivos = archivosMigracion();
  const m6 = archivos.filter((f) => f.startsWith("0006_"));
  assert.equal(m6.length, 1, `debe existir exactamente una migrations/0006_*.sql (hay: ${archivos.join(", ")})`);
  const texto = leer(`migrations/${m6[0]}`);
  assert.doesNotMatch(texto, /\bBEGIN\b|\bCOMMIT\b|\bDROP\b|\bALTER\s+TABLE\b|\bDELETE\s+FROM\b/i, "no reconstruye ni altera tablas que ya existen");
  assert.doesNotMatch(
    texto.replace(/CREATE (UNIQUE )?(TABLE|INDEX) IF NOT EXISTS/gi, ""),
    /\bCREATE\s+(UNIQUE\s+)?(TABLE|INDEX)\b/i,
    "todo CREATE lleva IF NOT EXISTS",
  );
  const db = crearD1();
  try {
    db.sqlite.exec(texto);
    db.sqlite.exec(texto);
  } finally {
    db.cerrar();
  }
});

test("c1 · migración 0006: tablas borrado_solicitudes, borrado_aprobaciones y proyectos_papelera con sus columnas y sus candados", () => {
  assert.ok(archivosMigracion().some((f) => f.startsWith("0006_")), "falta migrations/0006_*.sql");
  const db = crearD1();
  try {
    const cols = (t) => db.sqlite.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
    assert.deepEqual(cols("borrado_solicitudes"), ["id", "proyecto", "solicitado_por", "creado", "caduca", "estado", "cerrado_por", "cerrado"]);
    assert.deepEqual(cols("borrado_aprobaciones"), ["solicitud", "login", "creado"]);
    assert.deepEqual(cols("proyectos_papelera"), ["id", "proyecto", "estado_previo", "enviado_por", "enviado", "via", "solicitud", "restaurado_por", "restaurado"]);

    const sol = db.sqlite.prepare("INSERT INTO borrado_solicitudes (proyecto, solicitado_por, creado, caduca, estado) VALUES (?, 'jefe', ?, ?, ?)");
    sol.run("p-uno", T0, T0 + SIETE_DIAS, "abierta");
    assert.throws(() => sol.run("p-uno", T0, T0 + SIETE_DIAS, "abierta"), /UNIQUE constraint failed/, "una sola solicitud abierta por proyecto");
    sol.run("p-uno", T0, T0 + SIETE_DIAS, "cancelada");
    sol.run("p-dos", T0, T0 + SIETE_DIAS, "abierta");
    assert.throws(() => sol.run("p-tres", T0, T0 + SIETE_DIAS, "borrada"), /CHECK constraint failed/, "estado: abierta, cancelada, caducada o ejecutada");

    const apr = db.sqlite.prepare("INSERT INTO borrado_aprobaciones (solicitud, login, creado) VALUES (1, ?, ?)");
    apr.run("ana", T0);
    assert.throws(() => apr.run("ANA", T0), /UNIQUE constraint failed/, "nadie aprueba dos veces, sin distinguir mayúsculas");

    const pap = db.sqlite.prepare("INSERT INTO proyectos_papelera (proyecto, estado_previo, enviado_por, enviado, via) VALUES (?, ?, 'jefe', ?, ?)");
    pap.run("p-uno", "activo", T0, "aprobaciones");
    assert.throws(() => pap.run("p-uno", "borrador", T0, "propietario"), /UNIQUE constraint failed/, "un proyecto está en la papelera una sola vez");
    assert.throws(() => pap.run("p-dos", "papelera", T0, "propietario"), /CHECK constraint failed/);
    assert.throws(() => pap.run("p-dos", "activo", T0, "otra"), /CHECK constraint failed/);
    db.sqlite.prepare("UPDATE proyectos_papelera SET restaurado = ?, restaurado_por = 'jefe' WHERE proyecto = 'p-uno'").run(T0);
    pap.run("p-uno", "borrador", T0, "propietario");
  } finally {
    db.cerrar();
  }
});

// ---------- 2. Puertas ----------

test("c2 · puertas de /api/borrado: 401 sin sesión, 403 a quien no es admin ni editor del proyecto, 404 de proyecto solo para quien puede verlo", async () => {
  const env = crearEnv();
  await alta(env);
  await alta(env, { id: "p-dos", editores: ["dani"] });

  for (const ruta of [`${API}?proyecto=p-uno`, `${API}/?proyecto=p-uno`, API]) {
    assert.equal((await pedir(env, ruta, {})).status, 401, `sin sesión ${ruta}`);
  }
  assert.equal((await pedir(env, API, { method: "POST", body: { proyecto: "p-uno", accion: "solicitar", confirmacion: "p-uno" } })).status, 401);

  // «lector» no tiene ningún rol; «dani» es editor de otro proyecto.
  for (const login of ["lector", "dani"]) {
    assert.equal((await consultar(env, login, "p-uno")).status, 403, `${login} no ve la solicitud de p-uno`);
    assert.equal((await aprobar(env, login, "p-uno")).status, 403, `${login} no aprueba en p-uno`);
    assert.equal((await solicitar(env, login, "p-uno")).status, 403, `${login} no abre solicitudes`);
    // Tampoco se le dice si un proyecto existe.
    assert.equal((await consultar(env, login, "no-existe")).status, 403);
  }
  assert.equal((await consultar(env, "ana", "p-uno")).status, 200, "un editor del proyecto sí la ve");
  assert.equal((await consultar(env, "jefe", "p-uno")).status, 200);
  assert.equal((await consultar(env, "jefe", "no-existe")).status, 404);
  assert.equal((await consultar(env, "jefe", "Mal Id")).status, 400);
  assert.ok(nadaEscrito(env));
});

test("c3 · solo con la cookie de sesión: un token de dispositivo (vtd_) recibe 403 al leer y al escribir, y uno de subida (vts_) no pasa la puerta de alcance", async () => {
  const env = crearEnv();
  await alta(env);
  const { token: vtd } = await emitir(env, { login: "jefe" });
  const { token: vts } = insertarToken(env, { login: "jefe" });
  const cuerpo = { proyecto: "p-uno", accion: "solicitar", confirmacion: "p-uno" };

  // Antes de nada: la ruta existe para la sesión (si no, los 403 de abajo no probarían nada).
  assert.equal((await consultar(env, "jefe", "p-uno")).status, 200);

  const lee = await pedir(env, `${API}?proyecto=p-uno`, { bearer: vtd });
  assert.equal(lee.status, 403, "vtd_ no lee solicitudes");
  assert.notEqual((await lee.json()).codigo, "alcance", "el 403 del token de dispositivo lo da el core, no la puerta de alcance");
  assert.equal((await pedir(env, API, { bearer: vtd, method: "POST", body: cuerpo })).status, 403, "vtd_ no abre solicitudes");
  assert.equal((await pedir(env, API, { bearer: vtd, method: "POST", body: { ...cuerpo, accion: "aprobar" } })).status, 403, "vtd_ no aprueba");
  assert.equal((await pedir(env, API, { bearer: vtd, method: "POST", body: { proyecto: "p-uno", accion: "restaurar" } })).status, 403);

  const rVts = await pedir(env, API, { bearer: vts, method: "POST", body: cuerpo });
  assert.equal(rVts.status, 403);
  assert.equal((await rVts.json()).codigo, "alcance");
  assert.doesNotMatch(leer("lib/alcance-subida.mjs"), /borrado/, "la lista blanca del token de subida no gana entradas");
  assert.ok(nadaEscrito(env));
});

// ---------- 3. Abrir la solicitud ----------

test("c4 · solicitar: solo un admin la abre; cuenta como la primera aprobación; el proyecto no cambia; queda quién y cuándo", async () => {
  const env = crearEnv();
  await alta(env);

  assert.equal((await solicitar(env, "ana", "p-uno")).status, 403, "un editor no abre la solicitud");
  assert.ok(nadaEscrito(env));

  const r = await solicitar(env, "jefe", "p-uno");
  assert.equal(r.status, 201);
  const j = await r.json();
  assert.equal(j.papelera, false);
  assert.equal(j.solicitud.proyecto, "p-uno");
  assert.equal(j.solicitud.solicitadoPor, "jefe");
  assert.equal(j.solicitud.creado, T0);
  assert.equal(j.solicitud.caduca, T0 + SIETE_DIAS);
  assert.equal(j.solicitud.necesarias, 3);
  assert.equal(j.solicitud.validas, 1);
  assert.deepEqual(j.solicitud.aprobaciones, [{ login: "jefe", creado: T0, vigente: true }]);

  assert.equal(filaRegistro(env, "p-uno").estado, "activo", "con una aprobación el proyecto sigue como estaba");
  assert.equal(enPapelera(env, "p-uno"), false);
  const [fila] = solicitudes(env, "p-uno");
  assert.deepEqual({ por: fila.solicitado_por, creado: fila.creado, caduca: fila.caduca, estado: fila.estado }, { por: "jefe", creado: T0, caduca: T0 + SIETE_DIAS, estado: "abierta" });
  assert.deepEqual(aprobacionesDe(env, fila.id), [{ login: "jefe", creado: T0 }]);

  // Lo ve igual el admin que la abrió y un editor del proyecto; cada uno sabe si ya aprobó.
  const comoJefe = await estadoDe(env, "jefe", "p-uno");
  assert.equal(comoJefe.yo, "jefe");
  assert.equal(comoJefe.enPapelera, false);
  assert.equal(comoJefe.puedeSolicitar, true);
  assert.equal(comoJefe.esPropietario, false);
  assert.equal(comoJefe.solicitud.yaAprobe, true);
  const comoAna = await estadoDe(env, "ana", "p-uno");
  assert.equal(comoAna.puedeSolicitar, false);
  assert.equal(comoAna.solicitud.yaAprobe, false);
  assert.equal(comoAna.solicitud.validas, 1);
  assert.equal(comoAna.proyecto.id, "p-uno");
  assert.equal(comoAna.proyecto.nombre, proyectoBase().nombre);
});

test("c5 · hay que teclear el identificador exacto: sin `confirmacion`, con otra capitalización, con espacios o con otro id → 400 y nada escrito", async () => {
  const env = envConPropietario();
  await alta(env);
  for (const mala of [undefined, "", "P-UNO", " p-uno", "p-uno ", "p-un", "p-dos", 7, null, ["p-uno"]]) {
    const cuerpo = { proyecto: "p-uno", accion: "solicitar", ...(mala === undefined ? {} : { confirmacion: mala }) };
    for (const login of ["jefe", "dueno"]) {
      const r = await pedir(env, API, { login, method: "POST", body: cuerpo });
      assert.equal(r.status, 400, `${login} con confirmacion=${JSON.stringify(mala)}`);
      assert.match((await r.json()).error, /identificador/i);
    }
    // El límite de escrituras no es lo que se prueba aquí.
    sql(env).prepare("DELETE FROM claves WHERE k LIKE 'borrado:rl:%'").run();
  }
  assert.ok(nadaEscrito(env), "ni el propietario se salta el identificador tecleado");
  assert.equal(filaRegistro(env, "p-uno").estado, "activo");

  // Lo mismo al aprobar.
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201);
  for (const mala of ["", "P-UNO", "p-uno ", "otro"]) {
    assert.equal((await aprobar(env, "ana", "p-uno", mala)).status, 400, `aprobar con ${JSON.stringify(mala)}`);
  }
  assert.equal((await estadoDe(env, "jefe", "p-uno")).solicitud.validas, 1);
});

test("c6 · una sola solicitud abierta por proyecto: la segunda responde 409; otro proyecto tiene la suya", async () => {
  const env = crearEnv();
  await alta(env);
  await alta(env, { id: "p-dos" });
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201);
  assert.equal((await solicitar(env, "admina", "p-uno")).status, 409);
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 409);
  assert.equal(solicitudes(env, "p-uno").length, 1);
  assert.equal((await solicitar(env, "admina", "p-dos")).status, 201);
  assert.equal(solicitudes(env, "p-dos").length, 1);
});

test("c7 · qué proyectos: uno de projects.json responde 409, uno que no existe 404, un id inválido 400; vale para borradores y para activos", async () => {
  const env = envConPropietario();
  await alta(env);
  await alta(env, { id: "p-borr", estado: "borrador" });

  for (const login of ["jefe", "dueno"]) {
    const est = await solicitar(env, login, "uuv");
    assert.equal(est.status, 409, `${login}: los de projects.json no se borran desde el portal`);
    assert.match((await est.json()).error, /projects\.json/);
    assert.equal((await solicitar(env, login, "no-existe")).status, 404);
    assert.equal((await solicitar(env, login, "x'; DROP TABLE roles;--", "x'; DROP TABLE roles;--")).status, 400);
    assert.equal((await solicitar(env, login, "admin")).status, 400, "un id reservado no es un proyecto");
  }
  assert.ok(nadaEscrito(env));
  assert.ok(sql(env).prepare("SELECT count(*) AS n FROM roles").get().n > 0, "la tabla roles sigue ahí");

  assert.equal((await solicitar(env, "jefe", "p-borr")).status, 201, "un borrador también pide aprobaciones");
  assert.equal(filaRegistro(env, "p-borr").estado, "borrador");
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201);
});

// ---------- 4. Aprobar ----------

test("c8 · aprobar: con 2 aprobaciones no pasa nada; con la tercera el proyecto va a la papelera y conserva roles, auditoría y contenido de hardware", async () => {
  const env = crearEnv();
  await alta(env);
  await alta(env, { id: "p-dos" });
  sql(env).prepare("INSERT INTO auditoria_paginas (proyecto, disciplina, slug, estado, cambiado_por, cambiado) VALUES ('p-uno', 'electronica', 'fuente', 'auditada', 'ana', ?)").run(T0);
  sql(env).prepare("INSERT INTO claves (k, tipo, v) VALUES ('hw:p-uno:electronica:indice', 'string', '[\"fuente\"]'), ('hw:pag:p-uno:electronica:fuente', 'string', '{\"md\":\"# Fuente\"}')").run();
  const rolesAntes = sql(env).prepare("SELECT count(*) AS n FROM roles WHERE proyecto = 'p-uno'").get().n;
  assert.equal(rolesAntes, 3);

  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201);
  mock.timers.setTime(T0 + 60_000);
  const segunda = await aprobar(env, "ana", "p-uno");
  assert.equal(segunda.status, 200);
  const j2 = await segunda.json();
  assert.equal(j2.papelera, false);
  assert.equal(j2.solicitud.validas, 2);
  assert.equal(filaRegistro(env, "p-uno").estado, "activo", "con 2 aprobaciones el proyecto sigue activo");
  assert.equal(enPapelera(env, "p-uno"), false);

  mock.timers.setTime(T0 + 120_000);
  const tercera = await aprobar(env, "admina", "p-uno");
  assert.equal(tercera.status, 200);
  assert.equal((await tercera.json()).papelera, true);

  // En la papelera: deja de estar activo (no se publica), su id sigue ocupado y queda el rastro completo.
  assert.equal(filaRegistro(env, "p-uno").estado, "borrador");
  const [pap] = filasPapelera(env, "p-uno");
  const [sol] = solicitudes(env, "p-uno");
  assert.deepEqual(pap, { proyecto: "p-uno", estado_previo: "activo", enviado_por: "admina", enviado: T0 + 120_000, via: "aprobaciones", solicitud: sol.id, restaurado_por: "", restaurado: null });
  assert.equal(sol.estado, "ejecutada");
  assert.equal(sol.cerrado, T0 + 120_000);
  assert.deepEqual(aprobacionesDe(env, sol.id), [
    { login: "jefe", creado: T0 },
    { login: "ana", creado: T0 + 60_000 },
    { login: "admina", creado: T0 + 120_000 },
  ]);

  assert.equal(sql(env).prepare("SELECT count(*) AS n FROM roles WHERE proyecto = 'p-uno'").get().n, rolesAntes, "conserva sus roles");
  assert.equal(sql(env).prepare("SELECT count(*) AS n FROM auditoria_paginas WHERE proyecto = 'p-uno'").get().n, 1, "conserva su auditoría");
  assert.equal(sql(env).prepare("SELECT count(*) AS n FROM claves WHERE k LIKE 'hw:%p-uno:%'").get().n, 2, "conserva su contenido de hardware");
  assert.equal(filaRegistro(env, "p-dos").estado, "activo", "los demás proyectos no se tocan");

  const despues = await estadoDe(env, "ana", "p-uno");
  assert.equal(despues.enPapelera, true);
  assert.equal(despues.solicitud, null);
  assert.equal((await aprobar(env, "beto", "p-uno")).status, 409, "ya no hay solicitud abierta");
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 409, "un proyecto en la papelera no se vuelve a mandar");
});

test("c9 · nadie aprueba dos veces: ni quien abrió la solicitud ni la misma persona con otra capitalización del login", async () => {
  const env = crearEnv();
  await alta(env);
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201);
  assert.equal((await aprobar(env, "jefe", "p-uno")).status, 409, "quien la abrió ya cuenta como la primera");
  assert.equal((await aprobar(env, "JEFE", "p-uno")).status, 409);
  assert.equal((await aprobar(env, "ana", "p-uno")).status, 200);
  assert.equal((await aprobar(env, "ana", "p-uno")).status, 409);
  assert.equal((await aprobar(env, "Ana", "p-uno")).status, 409);
  const e = await estadoDe(env, "jefe", "p-uno");
  assert.equal(e.solicitud.validas, 2);
  assert.equal(e.solicitud.aprobaciones.length, 2);
  assert.equal(enPapelera(env, "p-uno"), false);
  assert.equal(filaRegistro(env, "p-uno").estado, "activo");
});

test("c10 · quién aprueba: admins y editores de todo el proyecto; un editor de otro proyecto o solo de una disciplina recibe 403", async () => {
  const env = crearEnv();
  await alta(env);
  await alta(env, { id: "p-dos", editores: ["dani"] });
  darRol(env, "elena", { proyecto: "p-uno", disciplina: "electronica" });
  darRol(env, "fabi", { rol: "admin" });
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201);

  assert.equal((await aprobar(env, "dani", "p-uno")).status, 403, "editor de otro proyecto");
  assert.equal((await aprobar(env, "elena", "p-uno")).status, 403, "editor solo de una disciplina");
  assert.equal((await aprobar(env, "lector", "p-uno")).status, 403);
  assert.equal((await estadoDe(env, "jefe", "p-uno")).solicitud.validas, 1);

  assert.equal((await aprobar(env, "fabi", "p-uno")).status, 200, "un admin con rol en D1 cuenta");
  const r = await aprobar(env, "carla", "p-uno");
  assert.equal(r.status, 200);
  assert.equal((await r.json()).papelera, true);
});

test("c11 · si alguien pierde su rol, su aprobación deja de contar: hacen falta 3 que sigan siendo admin o editor al evaluar", async () => {
  const env = crearEnv();
  await alta(env);
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201);
  mock.timers.setTime(T0 + 1000);
  assert.equal((await aprobar(env, "ana", "p-uno")).status, 200);

  quitarRol(env, "ana", "p-uno");
  const e = await estadoDe(env, "jefe", "p-uno");
  assert.equal(e.solicitud.validas, 1, "la de ana ya no cuenta");
  assert.deepEqual(e.solicitud.aprobaciones.map((a) => [a.login, a.vigente]), [["jefe", true], ["ana", false]]);
  assert.equal((await consultar(env, "ana", "p-uno")).status, 403, "y ana ya no ve la solicitud");

  // La tercera fila de aprobación no basta: solo dos siguen teniendo rol.
  const r3 = await aprobar(env, "beto", "p-uno");
  assert.equal(r3.status, 200);
  const j3 = await r3.json();
  assert.equal(j3.papelera, false);
  assert.equal(j3.solicitud.validas, 2);
  assert.equal(filaRegistro(env, "p-uno").estado, "activo");
  assert.equal(enPapelera(env, "p-uno"), false);

  const r4 = await aprobar(env, "carla", "p-uno");
  assert.equal(r4.status, 200);
  assert.equal((await r4.json()).papelera, true);
  assert.equal(enPapelera(env, "p-uno"), true);
});

test("c12 · el conteo se hace en el servidor y en un solo batch: la aprobación, el paso a la papelera y el cierre de la solicitud viajan juntos", async () => {
  const env = crearEnv();
  await alta(env);
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201);
  assert.equal((await aprobar(env, "ana", "p-uno")).status, 200);

  const lotes = espiarBatches(env);
  const r = await aprobar(env, "beto", "p-uno");
  assert.equal(r.status, 200);
  assert.equal((await r.json()).papelera, true);
  assert.equal(
    loteCon(lotes, /INSERT INTO borrado_aprobaciones/i, /INSERT INTO proyectos_papelera/i, /UPDATE proyectos_registro/i, /UPDATE borrado_solicitudes/i),
    1,
    "insertar la aprobación, contar y mandar a la papelera van en un único d1.batch",
  );

  // El cliente no decide el conteo: campos de más en el cuerpo no adelantan nada.
  await alta(env, { id: "p-dos" });
  const trampa = await pedir(env, API, { login: "jefe", method: "POST", body: { proyecto: "p-dos", accion: "solicitar", confirmacion: "p-dos", validas: 3, aprobaciones: ["a", "b", "c"], papelera: true, login: "dueno" } });
  assert.equal(trampa.status, 201);
  assert.equal((await trampa.json()).solicitud.validas, 1);
  assert.equal(enPapelera(env, "p-dos"), false);
});

test("c12 · dos aprobaciones a la vez: el proyecto entra una sola vez a la papelera y nunca con menos de 3", async () => {
  const env = crearEnv();
  await alta(env);
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201);

  // Con una aprobación, llegan dos a la vez: son 3 en total.
  const [a, b] = await Promise.all([aprobar(env, "ana", "p-uno"), aprobar(env, "beto", "p-uno")]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.equal(filasPapelera(env, "p-uno").length, 1);
  assert.equal(enPapelera(env, "p-uno"), true);
  assert.equal(solicitudes(env, "p-uno")[0].estado, "ejecutada");

  // La misma persona dos veces a la vez sigue contando una.
  await alta(env, { id: "p-dos" });
  assert.equal((await solicitar(env, "jefe", "p-dos")).status, 201);
  const dobles = await Promise.all([aprobar(env, "ana", "p-dos"), aprobar(env, "ana", "p-dos")]);
  assert.deepEqual(dobles.map((r) => r.status).sort(), [200, 409]);
  assert.equal(enPapelera(env, "p-dos"), false);
  assert.equal(filaRegistro(env, "p-dos").estado, "activo");
});

// ---------- 5. Cancelar y caducar ----------

test("c13 · cancelar: quien la abrió o cualquier admin; un editor no. Después no se puede aprobar y una solicitud nueva empieza de cero", async () => {
  const env = crearEnv();
  await alta(env);
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201);
  assert.equal((await aprobar(env, "ana", "p-uno")).status, 200);

  assert.equal((await cancelar(env, "beto", "p-uno")).status, 403, "un editor no cancela");
  assert.equal(solicitudes(env, "p-uno")[0].estado, "abierta");

  mock.timers.setTime(T0 + 5000);
  const r = await cancelar(env, "admina", "p-uno");
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
  const [vieja] = solicitudes(env, "p-uno");
  assert.deepEqual({ estado: vieja.estado, por: vieja.cerrado_por, cuando: vieja.cerrado }, { estado: "cancelada", por: "admina", cuando: T0 + 5000 });
  assert.equal((await estadoDe(env, "jefe", "p-uno")).solicitud, null);
  assert.equal((await aprobar(env, "carla", "p-uno")).status, 409, "no hay solicitud abierta");
  assert.equal((await cancelar(env, "jefe", "p-uno")).status, 409);
  assert.equal(filaRegistro(env, "p-uno").estado, "activo");

  // Solicitud nueva: las aprobaciones de la cancelada no se heredan.
  const nueva = await solicitar(env, "admina", "p-uno");
  assert.equal(nueva.status, 201);
  assert.equal((await nueva.json()).solicitud.validas, 1);
  assert.equal((await aprobar(env, "ana", "p-uno")).status, 200, "ana puede aprobar la nueva");
  assert.equal(enPapelera(env, "p-uno"), false);
  assert.equal((await cancelar(env, "admina", "p-uno")).status, 200, "quien la abrió también cancela");
  assert.equal(aprobacionesDe(env, vieja.id).length, 2, "el rastro de la cancelada se conserva");
});

test("c14 · caduca a los 7 días: ya no se aprueba, deja de mostrarse y se puede abrir otra que empieza de cero", async () => {
  const env = crearEnv();
  await alta(env);
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201);

  mock.timers.setTime(T0 + SIETE_DIAS - 1000);
  assert.equal((await aprobar(env, "ana", "p-uno")).status, 200, "un segundo antes todavía vale");

  mock.timers.setTime(T0 + SIETE_DIAS + 1);
  const tarde = await aprobar(env, "beto", "p-uno");
  assert.equal(tarde.status, 409);
  assert.match((await tarde.json()).error, /caduc/i);
  assert.equal(enPapelera(env, "p-uno"), false, "dos aprobaciones a tiempo y una tarde no bastan");
  assert.equal(filaRegistro(env, "p-uno").estado, "activo");
  assert.equal((await estadoDe(env, "jefe", "p-uno")).solicitud, null);

  const nueva = await solicitar(env, "admina", "p-uno");
  assert.equal(nueva.status, 201);
  const j = await nueva.json();
  assert.equal(j.solicitud.validas, 1);
  assert.equal(j.solicitud.caduca, T0 + SIETE_DIAS + 1 + SIETE_DIAS);
  assert.deepEqual(solicitudes(env, "p-uno").map((s) => s.estado), ["caducada", "abierta"]);
  assert.equal((await aprobar(env, "ana", "p-uno")).status, 200, "en la nueva, ana vuelve a poder aprobar");
  assert.equal(enPapelera(env, "p-uno"), false);
});

// ---------- 6. Propietario ----------

test("c15 · el propietario (PROPIETARIO_PORTAL, sin distinguir mayúsculas) manda a la papelera sin aprobaciones de nadie, pero tecleando el identificador", async () => {
  const env = envConPropietario();
  await alta(env);
  await alta(env, { id: "p-borr", estado: "borrador" });
  await alta(env, { id: "p-tres" });

  assert.equal((await estadoDe(env, "dueno", "p-uno")).esPropietario, true);
  assert.equal((await estadoDe(env, "jefe", "p-uno")).esPropietario, false);

  const r = await solicitar(env, "dueno", "p-uno");
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.papelera, true);
  assert.equal(filaRegistro(env, "p-uno").estado, "borrador");
  assert.deepEqual(filasPapelera(env, "p-uno"), [
    { proyecto: "p-uno", estado_previo: "activo", enviado_por: "dueno", enviado: T0, via: "propietario", solicitud: null, restaurado_por: "", restaurado: null },
  ]);

  // Con el login escrito de otra forma en la sesión, y sobre un borrador.
  const r2 = await solicitar(env, "DUENO", "p-borr");
  assert.equal(r2.status, 200);
  assert.equal(filasPapelera(env, "p-borr")[0].estado_previo, "borrador");

  // Si ya había una solicitud abierta, su aprobación la ejecuta y la cierra.
  assert.equal((await solicitar(env, "jefe", "p-tres")).status, 201);
  const r3 = await aprobar(env, "dueno", "p-tres");
  assert.equal(r3.status, 200);
  assert.equal((await r3.json()).papelera, true);
  assert.equal(solicitudes(env, "p-tres")[0].estado, "ejecutada");
  assert.equal(filasPapelera(env, "p-tres")[0].via, "propietario");
  assert.equal(solicitudes(env, "p-tres").filter((s) => s.estado === "abierta").length, 0);
});

test("c16 · sin PROPIETARIO_PORTAL, o con un valor que no es un único login válido, nadie es propietario y todo pide 3 aprobaciones", async () => {
  for (const valor of [undefined, "", "   ", "dueno,jefe", "dueno jefe", "-dueno", "due_no", "*", 7]) {
    const env = envConPropietario({ PROPIETARIO_PORTAL: valor });
    await alta(env);
    const r = await solicitar(env, "dueno", "p-uno");
    assert.equal(r.status, 201, `PROPIETARIO_PORTAL=${JSON.stringify(valor)}`);
    const j = await r.json();
    assert.equal(j.papelera, false);
    assert.equal(j.solicitud.validas, 1);
    assert.equal(filaRegistro(env, "p-uno").estado, "activo");
    assert.equal((await estadoDe(env, "dueno", "p-uno")).esPropietario, false);
    env.DB.cerrar();
  }
});

test("c16 · PROPIETARIO_PORTAL no da permisos de administración: si ese login no es admin, recibe 403 y no manda nada a la papelera", async () => {
  const env = crearEnv({ PROPIETARIO_PORTAL: "dueno" });
  await alta(env);
  assert.equal((await solicitar(env, "dueno", "p-uno")).status, 403);
  assert.equal((await pedir(env, API, { login: "dueno" })).status, 403);
  assert.equal((await pedir(env, "/api/admin/proyectos", { login: "dueno" })).status, 403, "la puerta de /api/admin no se relaja");
  assert.ok(nadaEscrito(env));
});

test("c16 · si PROPIETARIO_PORTAL apunta a un editor de todo el proyecto que no es admin, su aprobación es una más: sin solicitud responde 409 y con solicitud no la ejecuta sola", async () => {
  // «ana» es editora de todo p-uno (la da de alta el proyecto) y no está en ADMIN_USERS.
  const env = crearEnv({ PROPIETARIO_PORTAL: "Ana" });
  await alta(env);
  assert.equal((await estadoDe(env, "ana", "p-uno")).esPropietario, false);

  const sinSolicitud = await aprobar(env, "ana", "p-uno");
  assert.equal(sinSolicitud.status, 409, "sin solicitud abierta no hay nada que aprobar");
  assert.match((await sinSolicitud.json()).error, /solicitud/i);
  assert.ok(nadaEscrito(env), "nada va a la papelera sin solicitud ni quórum");
  assert.equal(filaRegistro(env, "p-uno").estado, "activo");
  assert.equal((await solicitar(env, "ana", "p-uno")).status, 403, "tampoco abre solicitudes");
  assert.ok(nadaEscrito(env));

  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201);
  const r = await aprobar(env, "ana", "p-uno");
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.papelera, false, "con 2 de 3 no se ejecuta el envío");
  assert.equal(j.solicitud.validas, 2);
  assert.equal(enPapelera(env, "p-uno"), false);
  assert.deepEqual(filasPapelera(env, "p-uno"), []);
  assert.equal(filaRegistro(env, "p-uno").estado, "activo");
  assert.equal(solicitudes(env, "p-uno")[0].estado, "abierta");

  // La tercera aprobación sigue la vía normal.
  const tercera = await aprobar(env, "admina", "p-uno");
  assert.equal((await tercera.json()).papelera, true);
  assert.equal(filasPapelera(env, "p-uno")[0].via, "aprobaciones");

  // Con la solicitud caducada tampoco hay envío: quien no es propietario necesita una solicitud abierta y vigente.
  await alta(env, { id: "p-dos" });
  assert.equal((await solicitar(env, "jefe", "p-dos")).status, 201);
  mock.timers.setTime(T0 + SIETE_DIAS + 1);
  assert.equal((await aprobar(env, "ana", "p-dos")).status, 409, "solicitud caducada");
  assert.equal(enPapelera(env, "p-dos"), false);
  assert.equal(filaRegistro(env, "p-dos").estado, "activo");
});

test("c2 · proyecto restringido: quien no está en su lista de acceso recibe 403 al leer y al escribir, aunque sea admin o editor del proyecto", async () => {
  // La tabla de restringidos de los tests solo deja entrar a ADMIN_DEMO en ID_DEMO.
  const env = crearEnv({ ADMIN_USERS: `jefe,admina,adminb,${ADMIN_DEMO}` });
  await alta(env, { id: ID_DEMO, editores: ["ana", "beto"] });

  for (const login of ["jefe", "ana"]) {
    assert.equal((await consultar(env, login, ID_DEMO)).status, 403, `${login} no lee el estado de un proyecto al que no entra`);
    assert.equal((await aprobar(env, login, ID_DEMO)).status, 403, `${login} no aprueba`);
    assert.equal((await cancelar(env, login, ID_DEMO)).status, 403, `${login} no cancela`);
  }
  assert.equal((await solicitar(env, "jefe", ID_DEMO)).status, 403, "un admin sin acceso no abre la solicitud");
  assert.equal((await restaurar(env, "jefe", ID_DEMO)).status, 403);
  assert.ok(nadaEscrito(env));
  assert.equal(filaRegistro(env, ID_DEMO).estado, "activo");

  // Quien sí tiene acceso sigue el flujo de siempre, y los proyectos sin restricción no cambian.
  assert.equal((await consultar(env, ADMIN_DEMO, ID_DEMO)).status, 200);
  assert.equal((await solicitar(env, ADMIN_DEMO, ID_DEMO)).status, 201);
  assert.equal((await aprobar(env, "ana", ID_DEMO)).status, 403, "con la solicitud abierta, el editor sin acceso sigue fuera");
  assert.equal((await estadoDe(env, ADMIN_DEMO, ID_DEMO)).solicitud.validas, 1);
});

// ---------- 7. Papelera: listar y restaurar ----------

test("c17 · restaurar: cualquier admin; el proyecto vuelve como borrador (nunca activo), queda quién lo restauró y se puede volver a solicitar", async () => {
  const env = envConPropietario();
  await alta(env);
  await mandarAPapelera(env, "p-uno");

  assert.equal((await restaurar(env, "ana", "p-uno")).status, 403, "un editor no restaura");
  assert.equal(enPapelera(env, "p-uno"), true);

  // Mientras está en la papelera su id sigue ocupado.
  assert.equal((await pedir(env, "/api/admin/proyectos", { login: "jefe", method: "POST", body: proyectoBase({ editores: [] }) })).status, 409);

  mock.timers.setTime(T0 + DIA);
  const r = await restaurar(env, "admina", "p-uno");
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.equal(j.proyecto.id, "p-uno");
  assert.equal(j.proyecto.estado, "borrador");
  assert.equal(filaRegistro(env, "p-uno").estado, "borrador", "aunque antes estuviera activo, vuelve como borrador");
  assert.equal(enPapelera(env, "p-uno"), false);
  const [fila] = filasPapelera(env, "p-uno");
  assert.deepEqual({ por: fila.restaurado_por, cuando: fila.restaurado, antes: fila.estado_previo }, { por: "admina", cuando: T0 + DIA, antes: "activo" });
  assert.equal(sql(env).prepare("SELECT count(*) AS n FROM roles WHERE proyecto = 'p-uno'").get().n, 3, "con sus editores de siempre");

  assert.equal((await restaurar(env, "admina", "p-uno")).status, 409, "ya no está en la papelera");
  assert.equal((await restaurar(env, "admina", "no-existe")).status, 404);
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201, "restaurado, se puede volver a pedir su borrado");
});

test("c17 · restaurar en carrera: si otro restaurar y una activación se cuelan antes del batch, responde 409 y el proyecto sigue activo", async () => {
  const env = envConPropietario();
  await alta(env);
  await mandarAPapelera(env, "p-uno");

  // Justo antes del batch de este restaurar, otro administrador ya restauró el proyecto y lo volvió a activar.
  const original = env.DB.batch;
  let colado = false;
  env.DB.batch = async (sentencias) => {
    if (!colado && sentencias.some((x) => /UPDATE proyectos_papelera SET restaurado/.test(x.sql))) {
      colado = true;
      sql(env).prepare("UPDATE proyectos_papelera SET restaurado = ?, restaurado_por = 'admina' WHERE proyecto = 'p-uno' AND restaurado IS NULL").run(T0 + 1);
      sql(env).prepare("UPDATE proyectos_registro SET estado = 'activo' WHERE id = 'p-uno'").run();
    }
    return original.call(env.DB, sentencias);
  };

  mock.timers.setTime(T0 + 5);
  const r = await restaurar(env, "jefe", "p-uno");
  assert.equal(colado, true, "el test llegó al batch de restaurar");
  assert.equal(r.status, 409, "ya no estaba en la papelera");
  assert.equal(filaRegistro(env, "p-uno").estado, "activo", "un restaurar que no restauró nada no degrada el proyecto");
  const [fila] = filasPapelera(env, "p-uno");
  assert.deepEqual({ por: fila.restaurado_por, cuando: fila.restaurado }, { por: "admina", cuando: T0 + 1 });

  // Sin carrera: ya fuera de la papelera y activo, restaurar responde 409 y no lo toca.
  env.DB.batch = original;
  assert.equal((await restaurar(env, "jefe", "p-uno")).status, 409);
  assert.equal(filaRegistro(env, "p-uno").estado, "activo");
});

test("c17 · restaurar en carrera con el mismo login y el mismo milisegundo: el que no restauró nada tampoco degrada el proyecto", async () => {
  const env = envConPropietario();
  await alta(env);
  await mandarAPapelera(env, "p-uno");

  // Otra petición del mismo administrador, en el mismo milisegundo, ya restauró el proyecto; después alguien lo activó.
  const AHORA = T0 + 5;
  const original = env.DB.batch;
  let colado = false;
  env.DB.batch = async (sentencias) => {
    if (!colado && sentencias.some((x) => /UPDATE proyectos_papelera SET restaurado/.test(x.sql))) {
      colado = true;
      sql(env).prepare("UPDATE proyectos_papelera SET restaurado = ?, restaurado_por = 'jefe' WHERE proyecto = 'p-uno' AND restaurado IS NULL").run(AHORA);
      sql(env).prepare("UPDATE proyectos_registro SET estado = 'activo' WHERE id = 'p-uno'").run();
    }
    return original.call(env.DB, sentencias);
  };

  mock.timers.setTime(AHORA);
  const r = await restaurar(env, "jefe", "p-uno");
  assert.equal(colado, true, "el test llegó al batch de restaurar");
  assert.equal(r.status, 409, "ya no estaba en la papelera");
  assert.equal(filaRegistro(env, "p-uno").estado, "activo", "la marca de la otra petición (mismo login, mismo instante) no cuenta como propia");
  const [fila] = filasPapelera(env, "p-uno");
  assert.deepEqual({ por: fila.restaurado_por, cuando: fila.restaurado }, { por: "jefe", cuando: AHORA });
});

test("c18 · GET /api/borrado sin proyecto: un admin fuera de la lista de un proyecto restringido no lo ve ni en las solicitudes ni en la papelera", async () => {
  // La tabla de restringidos de los tests solo deja entrar a ADMIN_DEMO en ID_DEMO, que aquí hace además de propietario.
  const env = crearEnv({ ADMIN_USERS: `jefe,admina,adminb,${ADMIN_DEMO}`, PROPIETARIO_PORTAL: ADMIN_DEMO });
  await alta(env, { id: ID_DEMO });
  await alta(env, { id: "p-dos" });
  await alta(env, { id: "p-tres" });
  const listado = async (login) => {
    const r = await pedir(env, API, { login });
    assert.equal(r.status, 200, `GET ${API} como ${login}`);
    return r.json();
  };
  const ids = (lista) => lista.map((x) => x.proyecto).sort();

  // Restringido con solicitud abierta. Se escribe directa en D1: por la API, el único con acceso es el propietario
  // y lo mandaría a la papelera sin dejar solicitud.
  assert.equal((await solicitar(env, "jefe", "p-dos")).status, 201);
  sql(env)
    .prepare("INSERT INTO borrado_solicitudes (proyecto, solicitado_por, creado, caduca, estado) VALUES (?, ?, ?, ?, 'abierta')")
    .run(ID_DEMO, ADMIN_DEMO, T0, T0 + SIETE_DIAS);
  const idSolicitud = solicitudes(env, ID_DEMO)[0].id;
  sql(env).prepare("INSERT INTO borrado_aprobaciones (solicitud, login, creado) VALUES (?, ?, ?)").run(idSolicitud, ADMIN_DEMO, T0);

  const fuera = await listado("jefe");
  assert.deepEqual(ids(fuera.solicitudes), ["p-dos"], "la solicitud del restringido no sale para quien no entra en él");
  assert.ok(!JSON.stringify(fuera).includes(ID_DEMO), "ni su id");
  assert.ok(!JSON.stringify(fuera.solicitudes).includes(ADMIN_DEMO), "ni los logins de quien la abrió o aprobó");
  assert.deepEqual(ids((await listado(ADMIN_DEMO)).solicitudes), [ID_DEMO, "p-dos"].sort(), "con acceso sí la ve");

  // Restringido en la papelera, junto a uno sin restricción.
  assert.equal((await solicitar(env, ADMIN_DEMO, ID_DEMO)).status, 200, "el propietario con acceso lo manda a la papelera");
  assert.equal((await solicitar(env, ADMIN_DEMO, "p-tres")).status, 200);
  assert.equal(enPapelera(env, ID_DEMO), true);

  const fuera2 = await listado("jefe");
  assert.deepEqual(ids(fuera2.papelera), ["p-tres"], "el restringido en la papelera no sale para quien no entra en él");
  assert.deepEqual(ids(fuera2.solicitudes), ["p-dos"]);
  assert.ok(!JSON.stringify(fuera2).includes(ID_DEMO), "ni su id ni su nombre");
  const dentro = await listado(ADMIN_DEMO);
  assert.deepEqual(ids(dentro.papelera), [ID_DEMO, "p-tres"].sort(), "con acceso sí lo ve");
  assert.deepEqual(ids(dentro.solicitudes), ["p-dos"]);
});

test("c18 · GET /api/borrado sin proyecto (solo admins): lista la papelera y las solicitudes abiertas; las caducadas y cerradas no salen", async () => {
  const env = envConPropietario();
  await alta(env);
  await alta(env, { id: "p-dos" });
  await alta(env, { id: "p-tres" });
  await alta(env, { id: "p-cuatro" });
  await mandarAPapelera(env, "p-uno");
  assert.equal((await solicitar(env, "jefe", "p-dos")).status, 201);
  assert.equal((await aprobar(env, "ana", "p-dos")).status, 200);
  assert.equal((await solicitar(env, "jefe", "p-tres")).status, 201);
  assert.equal((await cancelar(env, "jefe", "p-tres")).status, 200);

  assert.equal((await pedir(env, API, { login: "ana" })).status, 403, "un editor no ve la lista general");

  const r = await pedir(env, API, { login: "jefe" });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("cache-control") ?? "", /no-store/);
  const j = await r.json();
  assert.equal(j.yo, "jefe");
  assert.equal(j.esPropietario, false);
  assert.equal(j.necesarias, 3);
  assert.deepEqual(j.papelera, [{ proyecto: "p-uno", nombre: proyectoBase().nombre, estadoPrevio: "activo", enviadoPor: "dueno", enviado: T0, via: "propietario" }]);
  assert.equal(j.solicitudes.length, 1);
  assert.equal(j.solicitudes[0].proyecto, "p-dos");
  assert.equal(j.solicitudes[0].validas, 2);
  assert.equal(j.solicitudes[0].yaAprobe, true);
  assert.equal((await (await pedir(env, API, { login: "dueno" })).json()).esPropietario, true);
  assert.equal(j.adminsEnv, undefined, "no se devuelve la lista de ADMIN_USERS");
  assert.ok(!JSON.stringify(j).includes("PROPIETARIO"), "ni el nombre ni el valor de la variable del propietario");

  mock.timers.setTime(T0 + SIETE_DIAS + 1);
  assert.deepEqual((await (await pedir(env, API, { login: "jefe" })).json()).solicitudes, [], "una solicitud caducada ya no se lista");
});

// ---------- 8. Defensas de escritura y fallos ----------

test("c19 · escritura: Origin ajeno o ausente → 403; sin application/json → 415; cuerpo enorme → 413; acción desconocida → 400; otros métodos → 405", async () => {
  const env = crearEnv();
  await alta(env);
  const cuerpo = { proyecto: "p-uno", accion: "solicitar", confirmacion: "p-uno" };
  // La petición buena existe (si no, los rechazos de abajo no probarían nada).
  assert.equal((await consultar(env, "jefe", "p-uno")).status, 200);

  assert.equal((await pedir(env, API, { login: "jefe", method: "POST", body: cuerpo, origin: "https://evil.example" })).status, 403);
  assert.equal((await pedir(env, API, { login: "jefe", method: "POST", body: cuerpo, origin: null })).status, 403);
  assert.equal((await pedir(env, API, { login: "jefe", method: "POST", body: cuerpo, ct: "text/plain" })).status, 415);
  assert.equal((await pedir(env, API, { login: "jefe", method: "POST", crudo: JSON.stringify({ ...cuerpo, relleno: "x".repeat(20_000) }) })).status, 413);
  assert.equal((await pedir(env, API, { login: "jefe", method: "POST", crudo: "{no es json" })).status, 400);
  // El límite de escrituras no es lo que se prueba aquí.
  sql(env).prepare("DELETE FROM claves WHERE k LIKE 'borrado:rl:%'").run();
  for (const accion of [undefined, "", "borrar", "vaciar", "SOLICITAR", 3]) {
    assert.equal((await pedir(env, API, { login: "jefe", method: "POST", body: { ...cuerpo, accion } })).status, 400, `accion=${JSON.stringify(accion)}`);
  }
  for (const method of ["PUT", "PATCH", "DELETE"]) {
    const r = await pedir(env, API, { login: "jefe", method, body: cuerpo });
    assert.equal(r.status, 405, method);
    assert.equal(r.headers.get("allow"), "GET, POST");
  }
  assert.ok(nadaEscrito(env));
  assert.equal(filaRegistro(env, "p-uno").estado, "activo");
});

test("c19 · límite de tasa propio: la undécima escritura en un minuto responde 429 con Retry-After", async () => {
  const env = crearEnv();
  await alta(env);
  for (let i = 0; i < 5; i++) {
    assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201, `solicitar ${i}`);
    assert.equal((await cancelar(env, "jefe", "p-uno")).status, 200, `cancelar ${i}`);
  }
  const r = await solicitar(env, "jefe", "p-uno");
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get("retry-after")) > 0);
  assert.equal(solicitudes(env, "p-uno").filter((s) => s.estado === "abierta").length, 0);
});

test("c20 · sin la migración 0006: las lecturas siguen (sin solicitud y fuera de la papelera) y las escrituras responden 503 sin detalles internos", async () => {
  const env = envConPropietario();
  await alta(env);
  // Antes de quitar las tablas la ruta responde (si no, este test no probaría la tolerancia).
  assert.equal((await consultar(env, "jefe", "p-uno")).status, 200);
  sql(env).exec("DROP TABLE IF EXISTS borrado_aprobaciones; DROP TABLE IF EXISTS borrado_solicitudes; DROP TABLE IF EXISTS proyectos_papelera;");

  const e = await estadoDe(env, "ana", "p-uno");
  assert.equal(e.solicitud, null);
  assert.equal(e.enPapelera, false);
  const lista = await pedir(env, API, { login: "jefe" });
  assert.equal(lista.status, 200);
  const jl = await lista.json();
  assert.deepEqual([jl.papelera, jl.solicitudes], [[], []]);

  for (const r of [await solicitar(env, "jefe", "p-uno"), await solicitar(env, "dueno", "p-uno"), await aprobar(env, "ana", "p-uno"), await restaurar(env, "jefe", "p-uno")]) {
    assert.equal(r.status, 503);
    assert.doesNotMatch(JSON.stringify(await r.json()), /no such table|SQLITE|D1_|borrado_|proyectos_papelera/i);
  }
  assert.equal(filaRegistro(env, "p-uno").estado, "activo", "sin poder dejar rastro, ni el propietario manda nada a la papelera");

  // Sin binding DB: 503 también al leer (no hay con qué comprobar permisos).
  assert.equal((await pedir({ ...env, DB: undefined }, `${API}?proyecto=p-uno`, { login: "jefe" })).status, 503);
});

test("c20 · si D1 falla a mitad del paso a la papelera, no queda nada a medias (ni aprobación, ni papelera, ni cambio de estado)", async () => {
  const env = crearEnv();
  await alta(env);
  assert.equal((await solicitar(env, "jefe", "p-uno")).status, 201);
  assert.equal((await aprobar(env, "ana", "p-uno")).status, 200);
  sql(env).exec("CREATE TRIGGER papelera_no BEFORE INSERT ON proyectos_papelera BEGIN SELECT RAISE(ABORT, 'fallo simulado'); END;");

  const r = await aprobar(env, "beto", "p-uno");
  assert.equal(r.status, 503);
  assert.doesNotMatch(JSON.stringify(await r.json()), /fallo simulado/);
  assert.equal(filaRegistro(env, "p-uno").estado, "activo");
  assert.equal(enPapelera(env, "p-uno"), false);
  const [sol] = solicitudes(env, "p-uno");
  assert.equal(sol.estado, "abierta");
  assert.equal(aprobacionesDe(env, sol.id).length, 2, "la aprobación de beto no quedó escrita");

  sql(env).exec("DROP TRIGGER papelera_no;");
  const otra = await aprobar(env, "beto", "p-uno");
  assert.equal(otra.status, 200);
  assert.equal((await otra.json()).papelera, true);
});

// ---------- 9. Comprobaciones estáticas ----------

test("c21 · lib/borrado-core.mjs: corre en workerd, SQL con parámetros, sin logins escritos y con el propietario leído solo de env", () => {
  assert.ok(existe(CORE), `falta ${CORE}`);
  const src = leer(CORE);
  assert.doesNotMatch(src, /process\.env|from\s+["']node:/);
  assert.doesNotMatch(src, /vercel|upstash/i);
  assert.match(src, /PROPIETARIO_PORTAL/);
  assert.doesNotMatch(src, /cyuxSz/i, "ningún login real en el código");
  assert.match(src, /exigirEscritura/);
  assert.match(src, /\.batch\(/);
  // Ninguna sentencia SQL se arma interpolando valores.
  for (const lit of src.match(/`[^`]*`/g) ?? []) {
    if (/\b(SELECT|INSERT|UPDATE|DELETE)\b/.test(lit)) assert.doesNotMatch(lit, /\$\{/, `SQL con interpolación: ${lit.slice(0, 80)}`);
  }
  assert.doesNotMatch(src, /DELETE FROM (proyectos_registro|roles|auditoria_paginas|claves)/i, "este core no borra de verdad");
});

test("c21 · el Worker enruta /api/borrado al core nuevo y la puerta de administración no cambia", () => {
  const worker = leer("worker/index.mjs");
  assert.match(worker, /from\s+["']\.\.\/lib\/borrado-core\.mjs["']/);
  assert.match(worker, /["']\/api\/borrado["']/);
  const login = leer("lib/login-core.mjs");
  assert.match(login, /seg0 === "admin" \|\| \(seg0 === "api" && seg1 === "admin"\)/, "/admin* y /api/admin/* siguen siendo solo para admins");
  // La palabra suelta «borrado» ya estaba en comentarios de login-core.mjs (revocación de tokens), así que se busca
  // lo que delataría que la puerta conoce este flujo: la ruta, el core, sus tablas o la variable del propietario.
  assert.doesNotMatch(login, /api\/borrado|borrado-core|borrado_|proyectos_papelera|PROPIETARIO_PORTAL/, "la puerta del login no conoce el flujo de borrado");
});
