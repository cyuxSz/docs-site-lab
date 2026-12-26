// Respaldo de D1: tools/respaldo-d1.mjs (verificar, subir, limpiar, preparar la restauración), su workflow y docs/respaldo.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { archivosMigracion, crearD1, MAX_SQL } from "./fixtures/d1-sqlite.mjs";
import { abrirCopia, crearR2, Fallo, guardar, nombreCopia, sha256, sobrantes, sqlRestaurable } from "../tools/respaldo-d1.mjs";

const leer = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SECRETO = "contenido-privado";
const LARGO = `${"ñ'🚤".repeat(60_000)}${SECRETO}`;
const TABLAS = ["claves", "hash", "conjunto", "lista", "roles", "proyectos_registro", "d1_migrations"];

// Exportación con el esquema real, como la de Wrangler: esquema y filas, en texto. `apuntadas` son las migraciones que
// figuran en d1_migrations y `cambio` es SQL que se ejecuta antes de exportar.
function exportacion({ datos = true, migraciones = archivosMigracion(), apuntadas = migraciones, cambio = "" } = {}) {
  const { sqlite: db } = crearD1({ migrar: false });
  for (const m of migraciones) db.exec(leer(`migrations/${m}`));
  db.exec("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE)");
  for (const m of apuntadas) db.prepare("INSERT INTO d1_migrations(name) VALUES (?)").run(m);
  if (datos) {
    db.exec("INSERT INTO claves(k,tipo,v) VALUES ('s','string','it''s'), ('h','hash',NULL), ('l','list',NULL)");
    db.prepare("INSERT INTO hash(k,campo,v) VALUES ('h','z',?), ('h','a','corto')").run(LARGO);
    db.exec("INSERT INTO lista(k,pos,v) VALUES ('l',-1,'uno'), ('l',0,'dos')");
    db.exec("INSERT INTO roles(login,rol,otorgado_por,creado) VALUES ('a','admin','x',1)");
  }
  db.exec(cambio);
  const lit = (v) => (v === null ? "NULL" : typeof v === "string" ? `'${v.replaceAll("'", "''")}'` : v);
  const esquema = db.prepare("SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND name <> 'sqlite_sequence'").all();
  const sql = ["PRAGMA defer_foreign_keys=TRUE"];
  for (const t of esquema.filter((e) => e.type === "table")) {
    sql.push(t.sql, ...db.prepare(`SELECT * FROM ${t.name}`).all().map((f) => `INSERT INTO ${t.name} VALUES(${Object.values(f).map(lit).join(",")})`));
  }
  // El contador va por delante del último id: hubo un rol que se borró.
  if (datos) sql.push("DELETE FROM sqlite_sequence", "INSERT INTO sqlite_sequence VALUES('roles',7)");
  sql.push(...esquema.filter((e) => e.type !== "table").map((e) => e.sql));
  return `${sql.join(";\n")};\n`;
}

// Acceso público del bucket: sin URL r2.dev ni dominios propios, salvo que la prueba diga otra cosa.
const PRIVADO = { managed: { enabled: false }, custom: { domains: [] } };
// API de R2 en memoria: páginas de 2 objetos, para ejercitar el cursor.
function r2Falso({ previos = [], alterar = (x) => x, estado = 0, acceso = {} } = {}) {
  // Cada copia previa lleva su suma real; el resto, un contenido cualquiera.
  const contenido = (k) => Buffer.from(k.endsWith(".sha256") ? `${sha256(contenido(k.slice(0, -7)))}  ${k.slice(0, -7)}\n` : "x");
  const objetos = new Map(previos.map((k) => [k, contenido(k)]));
  const pedidos = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    const metodo = init.method ?? "GET";
    pedidos.push(`${metodo} ${u.pathname}`);
    assert.equal(init.headers.authorization, "Bearer tok");
    assert.match(u.pathname, /^\/client\/v4\/accounts\/cta\/r2\/buckets\/docs-respaldos(\/|$)/);
    if (estado) return new Response("detalle interno", { status: estado });
    const dominios = u.pathname.split("/domains/")[1];
    if (dominios) return Response.json({ success: true, result: { ...PRIVADO, ...acceso }[dominios] });
    const nombre = u.pathname.split("/objects/")[1];
    if (nombre === undefined) {
      if (!u.pathname.endsWith("/objects")) return Response.json({ success: true });
      const lista = [...objetos.keys()].filter((k) => k.startsWith(u.searchParams.get("prefix"))).sort();
      const i = Number(u.searchParams.get("cursor") ?? 0);
      const mas = i + 2 < lista.length;
      return Response.json({ result: lista.slice(i, i + 2).map((key) => ({ key })), result_info: mas ? { cursor: String(i + 2), is_truncated: true } : {} });
    }
    if (metodo === "PUT") objetos.set(nombre, Buffer.from(init.body));
    if (metodo === "DELETE") objetos.delete(nombre);
    return metodo === "GET" ? new Response(alterar(objetos.get(nombre))) : Response.json({});
  };
  return { objetos, pedidos, r2: crearR2({ cuenta: "cta", token: "tok", bucket: "docs-respaldos", fetch }) };
}
const copiaDe = (dia) => `respaldo-d1-${dia}T091700Z.sql.gz`;
const AHORA = new Date("2026-12-20T09:17:05Z");

test("guardar: sube la copia comprimida con fecha y su SHA-256, la relee y no imprime contenido", async () => {
  const sql = Buffer.from(exportacion());
  const { objetos, r2 } = r2Falso();
  const log = [];
  await guardar({ r2, sql, ahora: AHORA, decir: (m) => log.push(m) });
  const nombre = "respaldo-d1-2026-12-20T091705Z.sql.gz";
  assert.equal(nombreCopia(AHORA), nombre);
  assert.deepEqual([...objetos.keys()], [nombre, `${nombre}.sha256`]);
  assert.ok(gunzipSync(objetos.get(nombre)).equals(sql));
  assert.equal(objetos.get(`${nombre}.sha256`).toString(), `${sha256(objetos.get(nombre))}  ${nombre}\n`, "formato de sha256sum -c");
  assert.doesNotMatch(log.join("\n"), new RegExp(SECRETO));
});

test("guardar: una exportación vacía, cortada, sin tablas o sin datos falla antes de subir nada y sin enseñar contenido", async () => {
  const buena = exportacion();
  const casos = {
    vacía: "",
    "en blanco": " \n",
    "sin tablas": "PRAGMA defer_foreign_keys=TRUE;",
    "sin datos": exportacion({ datos: false }),
    cortada: buena.slice(0, buena.indexOf(SECRETO) + 5),
    "no es SQL": `${SECRETO} <html>`,
    "filas sin clave": `${buena}INSERT INTO lista(k,pos,v) VALUES ('nadie',1,'x');`,
  };
  for (const [caso, sql] of Object.entries(casos)) {
    const { pedidos, r2 } = r2Falso();
    await assert.rejects(guardar({ r2, sql: Buffer.from(sql), ahora: AHORA, decir() {} }), (e) => e instanceof Fallo && !e.message.includes(SECRETO), caso);
    assert.deepEqual(pedidos, [], `${caso}: no toca R2`);
  }
});

test("guardar: si falta cualquier tabla o índice de las migraciones aplicadas, dice cuál y no sube nada", async () => {
  const objetos = crearD1().sqlite.prepare("SELECT type, name FROM sqlite_schema WHERE sql IS NOT NULL AND name <> 'sqlite_sequence'").all();
  for (const t of ["tokens", "codigos_app", "auditoria_paginas", "borrado_solicitudes", "proyectos_papelera"]) assert.ok(objetos.some((o) => o.name === t), t);
  for (const { type, name } of objetos) {
    const { pedidos, r2 } = r2Falso();
    const sql = Buffer.from(exportacion({ cambio: `DROP ${type} ${name}` }));
    await assert.rejects(guardar({ r2, sql, ahora: AHORA, decir() {} }), (e) => e instanceof Fallo && /faltan tablas o índices/.test(e.message) && e.message.includes(name), name);
    assert.deepEqual(pedidos, []);
  }
});

test("abrirCopia: vale una copia anterior a las últimas migraciones, pero no una con migraciones sin apuntar o desconocidas", () => {
  const todas = archivosMigracion();
  abrirCopia(exportacion({ migraciones: todas.slice(0, 4) })).close();
  assert.throws(() => abrirCopia(exportacion({ cambio: "DROP TABLE d1_migrations" })), /falta la tabla d1_migrations/);
  for (const apuntadas of [[], todas.slice(1), [...todas, "9999_otra.sql"]]) {
    assert.throws(() => abrirCopia(exportacion({ apuntadas })), (e) => e instanceof Fallo && /no coinciden con las de migrations/.test(e.message));
  }
});

test("guardar: con el bucket público, o sin poder saberlo, falla sin subir nada", async () => {
  const casos = {
    "r2.dev activa": { managed: { enabled: true } },
    "r2.dev sin respuesta clara": { managed: undefined },
    "dominio propio": { custom: { domains: [{ domain: "x.example", enabled: true }] } },
    "dominios sin respuesta clara": { custom: {} },
  };
  for (const [caso, acceso] of Object.entries(casos)) {
    const { objetos, r2 } = r2Falso({ acceso });
    await assert.rejects(r2.comprobar(), /No hay garantía de que el bucket «docs-respaldos» sea privado/, caso);
    await assert.rejects(guardar({ r2, sql: Buffer.from(exportacion()), ahora: AHORA, decir() {} }), /sea privado/, caso);
    assert.equal(objetos.size, 0, caso);
  }
  await r2Falso({ acceso: { custom: { domains: [{ domain: "x.example", enabled: false }] } } }).r2.comprobar();
});

test("guardar: si lo subido no coincide al releerlo, falla sin escribir la suma ni borrar nada", async () => {
  const previos = Array.from({ length: 20 }, (_, i) => copiaDe(`2020-01-${String(i + 1).padStart(2, "0")}`));
  const { objetos, pedidos, r2 } = r2Falso({ previos, alterar: () => Buffer.from("otro") });
  await assert.rejects(guardar({ r2, sql: Buffer.from(exportacion()), ahora: AHORA, decir() {} }), /no coincide/);
  assert.ok(!pedidos.some((p) => p.startsWith("DELETE")));
  assert.ok(![...objetos.keys()].some((k) => k.endsWith(".sha256")));
});

test("guardar: la limpieza recorre todas las páginas y nunca borra objetos ajenos ni la copia recién subida", async () => {
  // Copias con fecha futura (reloj mal puesto): aun así no se borra la que se acaba de subir.
  const futuras = Array.from({ length: 9 }, (_, i) => copiaDe(`2030-0${i + 1}-15`)).flatMap((n) => [n, `${n}.sha256`]);
  const vieja = copiaDe("2020-01-05");
  const ajenos = ["respaldo-d1-notas.txt", "otro.sql.gz", `${vieja}.bak`];
  const { objetos, r2 } = r2Falso({ previos: [...futuras, ...ajenos, vieja, `${vieja}.sha256`] });
  await guardar({ r2, sql: Buffer.from(exportacion()), ahora: AHORA, decir() {} });
  for (const n of [...ajenos, ...futuras.slice(-2), nombreCopia(AHORA), `${nombreCopia(AHORA)}.sha256`]) assert.ok(objetos.has(n), `se conserva ${n}`);
  assert.ok(!objetos.has(vieja) && !objetos.has(`${vieja}.sha256`), "se borra la vieja y su suma");
});

test("sobrantes: un año de copias semanales deja 8 semanales y 6 mensuales", () => {
  const dias = Array.from({ length: 52 }, (_, i) => new Date(Date.parse("2026-12-20") - i * 7 * 864e5).toISOString().slice(0, 10));
  const nombres = dias.map(copiaDe).flatMap((n) => [n, `${n}.sha256`]);
  const fuera = new Set(sobrantes(nombres));
  const quedan = dias.filter((d) => !fuera.has(copiaDe(d)));
  // Las 8 semanas llegan al 1 de noviembre; diciembre y noviembre ya están, faltan los otros 4 meses.
  assert.deepEqual(quedan, [...dias.slice(0, 8), "2026-10-25", "2026-09-27", "2026-08-30", "2026-07-26"]);
  for (const d of dias) assert.equal(fuera.has(copiaDe(d)), fuera.has(`${copiaDe(d)}.sha256`), "la suma sigue a su copia");
});

test("sobrantes: varias copias en una semana cuentan como una; la más reciente se conserva y lo ajeno se ignora", () => {
  assert.deepEqual(sobrantes([copiaDe("2026-12-14"), copiaDe("2026-12-20"), copiaDe("2026-12-16")]), [copiaDe("2026-12-14"), copiaDe("2026-12-16")]);
  assert.deepEqual(sobrantes([copiaDe("2020-01-01")]), [], "la única copia nunca sobra");
  assert.deepEqual(sobrantes([copiaDe("2026-12-20"), "foto.png", "respaldo-d1-.sql.gz", `x/${copiaDe("2020-01-01")}`]), []);
});

test("sobrantes: una copia sin su .sha256 no ocupa el sitio de una verificada, y se limpia si no es la más reciente", () => {
  const conSuma = (dia) => [copiaDe(dia), `${copiaDe(dia)}.sha256`];
  const verificadas = Array.from({ length: 8 }, (_, i) => new Date(Date.parse("2026-12-13") - i * 7 * 864e5).toISOString().slice(0, 10)).flatMap(conSuma);
  // Misma semana y mes que una verificada, y una semana que solo tiene la copia sin verificar.
  const huerfanas = [copiaDe("2026-10-31"), copiaDe("2026-12-15")];
  assert.deepEqual(sobrantes([...verificadas, ...huerfanas, copiaDe("2026-12-20")]), huerfanas);
  assert.deepEqual(sobrantes([...conSuma("2026-11-29"), copiaDe("2026-11-30")]), [], "la más reciente se conserva, pero no borra la verificada del mes");
});

test("guardar: tras un intento que dejó una copia sin verificar, la siguiente limpieza conserva las verificadas", async () => {
  const buena = copiaDe("2026-11-22");
  const mala = copiaDe("2026-11-29");
  const { objetos, r2 } = r2Falso({ previos: [buena, `${buena}.sha256`, mala] });
  await guardar({ r2, sql: Buffer.from(exportacion()), ahora: AHORA, decir() {} });
  assert.deepEqual([...objetos.keys()], [buena, `${buena}.sha256`, nombreCopia(AHORA), `${nombreCopia(AHORA)}.sha256`]);
});

test("guardar: si una copia que se queda no coincide con su .sha256, guarda la nueva y no borra ninguna", async () => {
  const buena = copiaDe("2026-12-01");
  const danada = copiaDe("2026-12-03"); // misma semana y más reciente: sin comprobarla, desplazaría a la buena
  const { objetos, r2 } = r2Falso({ previos: [buena, danada].flatMap((n) => [n, `${n}.sha256`]) });
  objetos.set(danada, Buffer.from("dañada"));
  await assert.rejects(guardar({ r2, sql: Buffer.from(exportacion()), ahora: AHORA, decir() {} }), (e) => e instanceof Fallo && e.message.includes(danada));
  for (const n of [buena, `${buena}.sha256`, danada, nombreCopia(AHORA), `${nombreCopia(AHORA)}.sha256`]) assert.ok(objetos.has(n), n);
});

test("R2: sin bucket o sin permiso lo dice, sin volcar la respuesta", async () => {
  await assert.rejects(r2Falso({ estado: 404 }).r2.comprobar(), /No existe el bucket R2 «docs-respaldos»/);
  await assert.rejects(r2Falso({ estado: 403 }).r2.comprobar(), /no tiene permiso de R2/);
  await assert.rejects(r2Falso({ estado: 500 }).r2.listar(), (e) => /HTTP 500/.test(e.message) && !/detalle interno/.test(e.message));
});

test("línea de comandos: sin secretos, con el bucket de archivos o sin exportación falla con un ::error:: claro", () => {
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  const base = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot };
  const secretos = { CLOUDFLARE_API_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "c" };
  const casos = [
    [["comprobar"], {}, /::error::.*CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, BUCKET_RESPALDOS/],
    [["comprobar"], { ...secretos, BUCKET_RESPALDOS: "docs-hardware" }, /::error::.*distinto del de archivos/],
    [["guardar", "no-existe.sql"], { ...secretos, BUCKET_RESPALDOS: "docs-respaldos" }, /::error::El respaldo falló/],
    [[], {}, /::error::Uso:/],
  ];
  for (const [args, env, esperado] of casos) {
    const r = spawnSync(process.execPath, ["tools/respaldo-d1.mjs", ...args], { encoding: "utf8", cwd, env: { ...base, ...env } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, esperado);
  }
});

test("sqlRestaurable: mismas filas, orden y contadores, con todas las sentencias dentro del límite de D1", () => {
  const sql = exportacion();
  const restaurable = sqlRestaurable(sql);
  assert.ok(sql.split(";\n").some((s) => Buffer.byteLength(s) > MAX_SQL), "la exportación original no cabría en D1");
  assert.ok(restaurable.split(";\n").every((s) => Buffer.byteLength(s) <= MAX_SQL));
  const a = abrirCopia(sql);
  const b = new DatabaseSync(":memory:");
  b.exec(`BEGIN;${restaurable}COMMIT;`); // con claves foráneas activas, como D1
  for (const t of [...TABLAS, "sqlite_sequence"]) {
    const filas = (db) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all();
    assert.deepEqual(filas(b), filas(a), t);
  }
  const indices = (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type='index' ORDER BY name").all();
  assert.deepEqual(indices(b), indices(a));
  assert.equal(b.prepare("SELECT v FROM hash WHERE campo='z'").get().v, LARGO);
});

test("sqlRestaurable: con filas en todas las tablas del esquema, la base restaurada es igual y sigue aceptando escrituras", () => {
  const sql = exportacion({ datos: false, cambio: leer("tests/fixtures/base-completa.sql") });
  const a = abrirCopia(sql);
  const b = new DatabaseSync(":memory:");
  b.exec(`BEGIN;${sqlRestaurable(sql)}COMMIT;`);
  const tablas = a.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((f) => f.name);
  for (const t of tablas) {
    const filas = (db) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all();
    // Una tabla nueva sin datos aquí no estaría probada: añádele una fila a la fixture.
    assert.ok(filas(a).length > 0, `${t} no tiene filas en tests/fixtures/base-completa.sql`);
    assert.deepEqual(filas(b), filas(a), t);
  }
  // Los contadores siguen donde iban y las restricciones siguen activas.
  b.exec("INSERT INTO roles(login,rol,otorgado_por,creado) VALUES ('persona-cinco','admin','x',1)");
  assert.equal(b.prepare("SELECT id FROM roles WHERE login='persona-cinco'").get().id, 10);
  assert.throws(() => b.exec("INSERT INTO roles(login,rol,otorgado_por,creado) VALUES ('PERSONA-TRES','admin','x',1)"), /UNIQUE/);
  b.exec("DELETE FROM claves WHERE k='ensayo:hash'");
  assert.equal(b.prepare("SELECT COUNT(*) AS n FROM hash WHERE k='ensayo:hash'").get().n, 0, "borrar una clave borra lo suyo");
  assert.equal(b.prepare("SELECT texto FROM indice_hardware").get().texto, "Batería");
  b.exec("DELETE FROM claves WHERE k='hw:pag:ensayo:electronica:fuente'");
  assert.equal(b.prepare("SELECT count(*) AS n FROM indice_hardware").get().n, 0);
});

test("sqlRestaurable: las columnas largas del índice juntas superan los 100 KB", () => {
  const largo = "漢".repeat(14_000);
  const sql = exportacion({ datos: false, cambio: leer("tests/fixtures/base-completa.sql") +
    `UPDATE indice_hardware SET texto='${largo}', plegado='${largo}', candidatos='${largo}'` });
  const restaurable = sqlRestaurable(sql);
  const b = new DatabaseSync(":memory:");
  b.exec(`BEGIN;${restaurable}COMMIT;`);
  const fila = b.prepare("SELECT texto, plegado, candidatos FROM indice_hardware").get();
  assert.deepEqual(Object.values(fila), [largo, largo, largo]);
  b.close();
});

test("sqlRestaurable: un texto con NUL, corto o largo, se restaura igual y sin NUL en el SQL", () => {
  const textos = ["a\0b", "it''s\0'", "\0", `${"€'\0".repeat(20_000)}fin`];
  const cambio = textos.map((t, i) => `INSERT INTO hash(k,campo,v) VALUES ('h','nul${i}',CAST(X'${Buffer.from(t).toString("hex")}' AS TEXT))`).join(";");
  const sql = exportacion({ cambio });
  assert.ok(sql.includes("\0"), "D1 exporta el NUL tal cual");
  const restaurable = sqlRestaurable(sql);
  assert.ok(!restaurable.includes("\0"));
  assert.ok(restaurable.split(";\n").every((s) => Buffer.byteLength(s) <= MAX_SQL));
  const b = new DatabaseSync(":memory:");
  b.exec(`BEGIN;${restaurable}COMMIT;`);
  assert.deepEqual(b.prepare("SELECT v FROM hash WHERE campo LIKE 'nul%' ORDER BY campo").all().map((f) => f.v), textos);
  // Fuera de un texto, SQLite dejaría de leer ahí sin avisar.
  assert.throws(() => abrirCopia(`${exportacion()}\0INSERT INTO claves(k,tipo) VALUES ('x','set');`), /NUL fuera de un texto/);
});

test("respaldo-d1.yml: programado y manual, permisos mínimos, acciones por SHA, sin artefactos y con otro bucket", () => {
  const s = leer(".github/workflows/respaldo-d1.yml").split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  assert.match(s, /schedule:\n\s+- cron: "\d+ \d+ \* \* 0"/);
  assert.match(s, /workflow_dispatch:/);
  assert.doesNotMatch(s, /pull_request|^\s+push:/m);
  assert.match(s, /^permissions:\n {2}contents: read\n\n/m);
  assert.doesNotMatch(s, /:\s*write\b|artifact|actions\/cache|continue-on-error|\|\| true/);
  const usos = [...s.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
  assert.ok(usos.length >= 2);
  for (const u of usos) assert.match(u, /@[0-9a-f]{40}$/);
  for (const m of s.matchAll(/run:[^\n]*(?:\n {10}[^\n]*)*/g)) assert.doesNotMatch(m[0], /\$\{\{/);
  assert.deepEqual([...new Set([...s.matchAll(/BUCKET_RESPALDOS: (\S+)/g)].map((m) => m[1]))], ["docs-respaldos"]);
  assert.ok(!leer("wrangler.jsonc").includes("docs-respaldos"), "el Worker no tiene acceso a los respaldos");
  const orden = ["respaldo-d1.mjs comprobar", "d1 export docs-site --remote", "respaldo-d1.mjs guardar"].map((t) => s.indexOf(t));
  assert.ok(orden[0] > 0 && orden[0] < orden[1] && orden[1] < orden[2]);
});

test("respaldo-d1.yml: la salida de Wrangler (lleva una URL firmada de la base) no llega al log, y su fallo sí se ve", () => {
  const y = leer(".github/workflows/respaldo-d1.yml");
  assert.match(y, /if ! npx wrangler d1 export [^\n]*--output "\$RUNNER_TEMP\/[^\n]*> \/dev\/null 2>&1; then\n\s+echo "::error::[^\n]+\n\s+exit 1/);
});

test("docs/respaldo.md: preparación, comprobación, base de prueba antes que producción y cómo devolver los archivos", () => {
  const d = leer("docs/respaldo.md");
  for (const t of ["r2 bucket create docs-respaldos", "sha256sum -c", "respaldo-d1.mjs preparar", "d1 create docs-site-prueba"]) assert.ok(d.includes(t), t);
  assert.match(d, /respaldo-archivos\.mjs restaurar/);
  assert.ok(d.indexOf("## Restaurar en una base de prueba") < d.indexOf("## Restaurar en producción"));
});

test("docs/respaldo.md: los tokens se borran y los permisos se revisan antes de conectar la base restaurada", () => {
  const d = leer("docs/respaldo.md");
  // El portal se cierra antes de comparar permisos y no reabre hasta que la base nueva está conectada.
  const pasos = ["No lo fusiones todavía", "5. Cierra el portal", "6. Con el portal cerrado, quita de la base nueva los accesos", "7. Fusiona el PR", "Vuelve a activar lo que desactivaste solo cuando termine bien"].map((t) => d.indexOf(t));
  assert.ok(pasos.every((p, i) => p > (pasos[i - 1] ?? 0)), pasos.join());
  // Los comandos de la guía, sobre el esquema real: al final no queda ningún token ni permiso de la copia.
  const { sqlite: db } = crearD1();
  db.exec("INSERT INTO tokens VALUES ('h','i','a','n','p','subida','x',1,NULL,2); INSERT INTO codigos_app VALUES ('h','a','c','n','p',2)");
  db.exec("INSERT INTO roles(login,rol,otorgado_por,creado) VALUES ('a','admin','x',1)");
  db.exec("INSERT INTO proyectos_registro(id,nombre,resumen,editores_docs,disciplinas,creado_por,creado,actualizado) VALUES ('p','n','r','[\"a\"]','{\"electronica\":{\"plantilla\":\"electronica\",\"editores\":[\"a\"]},\"mecanica\":{\"plantilla\":\"mecanica\",\"editores\":[\"a\"]}}','x',1,1), ('q','n','r','[]','{}','x',1,1)");
  const comandos = [...d.matchAll(/docs-site-restaurada --remote --command "((?:\\"|[^"])+)"/g)].map((m) => m[1].replaceAll('\\"', '"'));
  assert.equal(comandos.length, 7);
  for (const sql of comandos) db.exec(sql);
  for (const t of ["tokens", "codigos_app", "roles"]) assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 0, t);
  const [p, q] = db.prepare("SELECT editores_docs, disciplinas FROM proyectos_registro ORDER BY id").all();
  assert.equal(p.editores_docs, "[]");
  assert.deepEqual(JSON.parse(p.disciplinas), { electronica: { plantilla: "electronica", editores: [] }, mecanica: { plantilla: "mecanica", editores: [] } });
  assert.equal(q.disciplinas, "{}");
});

test("docs/respaldo.md: Time Travel corta el acceso antes de restaurar y lo reabre después de quitar permisos", () => {
  const d = leer("docs/respaldo.md");
  const pasos = ["desactiva `workers.dev`", "ninguna de sus direcciones responde", "guarda la lista de permisos actual", "time-travel restore docs-site", "Haz en `docs-site` todo lo de «Quitar los accesos»", "Solo entonces vuelve a activar"].map((t) => d.indexOf(t));
  assert.ok(pasos.every((p, i) => p > (pasos[i - 1] ?? 0)), pasos.join());
});

test("una copia con las tablas de siempre pero sin una columna o una restricción no es un respaldo", () => {
  const bueno = exportacion();
  abrirCopia(bueno).close();
  const sinColumna = exportacion({ cambio: "ALTER TABLE hash DROP COLUMN v" });
  const sinCheck = bueno.replace(" CHECK (estado IN ('borrador', 'activo'))", "");
  assert.notEqual(sinCheck, bueno);
  const pegada = bueno.replace(/(CREATE TABLE (?:IF NOT EXISTS )?"?hash"?[^;]*?)\bv TEXT/, "$1vTEXT");
  assert.notEqual(pegada, bueno);
  assert.throws(() => abrirCopia(pegada), /no son como en las migraciones: hash/);
  const entreComillas = bueno.replace(/(CREATE TABLE (?:IF NOT EXISTS )?"?hash"?[^;]*?)\bv TEXT/, '$1"v TEXT"');
  assert.throws(() => abrirCopia(entreComillas), /no son como en las migraciones: hash/);
  assert.throws(() => abrirCopia(sinColumna), /no son como en las migraciones: hash/);
  assert.throws(() => abrirCopia(sinCheck), /no son como en las migraciones: proyectos_registro/);
});

// Las dos frases están y la primera va antes.
const enOrden = (texto, a, b) => {
  const [i, j] = [texto.indexOf(a), texto.indexOf(b)];
  assert.ok(i >= 0 && j >= 0, `falta «${i < 0 ? a : b}»`);
  assert.ok(i < j, `«${a}» va antes de «${b}»`);
};

test("docs/respaldo.md: la base saliente deja de recibir escrituras antes de comparar y hasta conectar la nueva", () => {
  const d = leer("docs/respaldo.md");
  const r2 = d.slice(d.indexOf("Para volver a una copia de R2"));
  const pasos = ["se detienen las escrituras en la base saliente", "6. Con el portal cerrado", "«Quitar los adjuntos dados de baja»", "7. Fusiona el PR"].map((t) => r2.indexOf(t));
  assert.ok(pasos.every((p, i) => p > (pasos[i - 1] ?? 0)), pasos.join());
  // El despliegue diario reabriría el portal: se detiene al cerrar y se reactiva justo antes de conectar la base nueva.
  enOrden(d, "gh workflow disable deploy-cloudflare.yml", "ninguna de sus direcciones responde");
  assert.match(r2, /7\. Fusiona el PR[^\n]*gh workflow enable deploy-cloudflare\.yml/);
});

test("docs/respaldo.md: la comprobación de despliegues solo deja seguir con el workflow desactivado y nada en curso", () => {
  const d = leer("docs/respaldo.md");
  // El que se detiene es el único que despliega o migra la base.
  const escriben = readdirSync(new URL("../.github/workflows/", import.meta.url)).filter((f) => /command: (deploy|d1 migrations apply)/.test(leer(`.github/workflows/${f}`)));
  assert.deepEqual(escriben, ["deploy-cloudflare.yml"]);
  const script = d.match(/node -e '([^']+)' "\$DESTINO\/flujos\.json" "\$DESTINO\/corridas\.json"/)[1];
  const dir = mkdtempSync(join(tmpdir(), "respaldo-"));
  const comprobar = (flujos, corridas) => {
    const rutas = [["flujos.json", flujos], ["corridas.json", corridas]].map(([n, v]) => {
      writeFileSync(join(dir, n), typeof v === "string" ? v : JSON.stringify(v));
      return join(dir, n);
    });
    const r = spawnSync(process.execPath, ["-e", script, ...rutas], { encoding: "utf8" });
    assert.equal(r.stdout.includes("Despliegues detenidos"), r.status === 0, r.stderr);
    return r.status === 0;
  };
  const flujo = (state) => [{ path: ".github/workflows/respaldo-d1.yml", state: "active" }, { path: ".github/workflows/deploy-cloudflare.yml", state }];
  try {
    assert.equal(comprobar(flujo("disabled_manually"), [{ status: "completed" }]), true);
    assert.equal(comprobar(flujo("disabled_manually"), []), true);
    assert.equal(comprobar(flujo("active"), [{ status: "completed" }]), false);
    for (const status of ["in_progress", "queued", "waiting", "pending", "requested"]) assert.equal(comprobar(flujo("disabled_manually"), [{ status: "completed" }, { status }]), false, status);
    assert.equal(comprobar([{ path: ".github/workflows/build.yml", state: "disabled_manually" }], []), false, "sin el workflow");
    assert.equal(comprobar("", []), false, "gh falló en la lista");
    assert.equal(comprobar(flujo("disabled_manually"), ""), false, "gh falló en las ejecuciones");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("docs/respaldo.md: congelada, la base saliente rechaza toda escritura y se sigue pudiendo consultar", () => {
  const d = leer("docs/respaldo.md");
  // El paso que cierra el portal lleva a los dos cierres, antes de comparar permisos.
  const r2 = d.slice(d.indexOf("Para volver a una copia de R2"));
  enOrden(r2, "Congélala como dice «Congelar la base saliente»", "6. Con el portal cerrado");
  const generar = (db, nombre) => {
    const consulta = d.match(new RegExp(`docs-site --remote --json --command "([^"]+)" > "\\$DESTINO/${nombre}\\.json"`))[1];
    const script = d.match(new RegExp(`node -e '([^']+)' < "\\$DESTINO/${nombre}\\.json"`))[1];
    return spawnSync(process.execPath, ["-e", script], { input: JSON.stringify([{ results: db.prepare(consulta).all() }]), encoding: "utf8" });
  };
  const { sqlite: db } = crearD1();
  db.exec("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE); CREATE TABLE _cf_KV (k TEXT)");
  db.exec("INSERT INTO claves(k,tipo) VALUES ('h','hash'); INSERT INTO hash VALUES ('h','a','1')");
  db.exec("INSERT INTO roles(login,rol,otorgado_por,creado) VALUES ('a','admin','x',1)");
  assert.notEqual(generar(db, "descongelar").status, 0, "sin congelar no hay nada que quitar");
  const prueba = d.match(/docs-site --remote --command "(INSERT INTO claves [^"]+)"/)[1];
  const r = generar(db, "congelar");
  assert.equal(r.status, 0, r.stderr);
  db.exec(r.stdout);
  db.exec(r.stdout); // repetirlo no falla
  const congelada = /base congelada/;
  assert.throws(() => db.exec(prueba), congelada);
  const tablas = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' AND name <> '_cf_KV'").all().map((t) => t.name);
  assert.ok(tablas.length >= TABLAS.length && TABLAS.every((t) => tablas.includes(t)));
  for (const t of tablas) {
    const ops = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ?").all(t).map((f) => f.sql.match(/BEFORE (\w+) ON/)[1]).sort();
    assert.deepEqual(ops, ["DELETE", "INSERT", "UPDATE"], t);
    assert.throws(() => db.exec(`INSERT INTO ${t} DEFAULT VALUES`), congelada, t);
  }
  // Las formas que usa el portal, incluidas las que toleran conflictos.
  for (const sql of [
    "DELETE FROM roles",
    "UPDATE roles SET rol = 'editor'",
    "INSERT OR IGNORE INTO claves(k,tipo) VALUES ('n','set')",
    "INSERT OR REPLACE INTO hash VALUES ('h','a','2')",
    "INSERT INTO hash VALUES ('h','a','2') ON CONFLICT (k, campo) DO UPDATE SET v = excluded.v",
    "DELETE FROM claves WHERE k = 'h'",
  ]) assert.throws(() => db.exec(sql), congelada, sql);
  assert.equal(db.prepare("SELECT rol FROM roles WHERE login = 'a'").get().rol, "admin");
  assert.equal(db.prepare("SELECT v FROM hash").get().v, "1");
  const vuelta = generar(db, "descongelar");
  assert.equal(vuelta.status, 0, vuelta.stderr);
  db.exec(vuelta.stdout);
  db.exec(prueba);
  db.exec("DELETE FROM roles");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger'").get().n, 0);
});

test("docs/respaldo.md: las bajas de adjuntos posteriores a la copia se aplican en la base restaurada", () => {
  const d = leer("docs/respaldo.md");
  const consulta = d.match(/docs-site --remote --json --command "([^"]+)" > "\$DESTINO\/bajas\.json"/)[1];
  const script = d.match(/node -e '([^']+)' < "\$DESTINO\/bajas\.json"/)[1];
  const generar = (db) => {
    const r = spawnSync(process.execPath, ["-e", script], { input: JSON.stringify([{ results: db.prepare(consulta).all() }]), encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const poner = (db, archivos, bajas) => {
    for (const [k, id] of archivos) db.exec(`INSERT OR IGNORE INTO claves(k,tipo) VALUES ('hw:arch:${k}','hash'); INSERT INTO hash VALUES ('hw:arch:${k}','${id}','{}')`);
    for (const [k, id] of bajas) db.exec(`INSERT OR IGNORE INTO claves(k,tipo) VALUES ('hw:arch:borrados:${k}','set'); INSERT INTO conjunto VALUES ('hw:arch:borrados:${k}','${id}')`);
  };
  const { sqlite: actual } = crearD1();
  const { sqlite: copia } = crearD1();
  assert.equal(generar(actual).trim(), "-- bajas: 0");
  poner(actual, [["p", "vivo"], ["q", "baja"]], [["p", "baja"], ["p", "antigua"]]);
  poner(copia, [["p", "vivo"], ["p", "baja"], ["q", "baja"]], [["p", "antigua"]]);
  const sql = generar(actual);
  assert.match(sql, /^-- bajas: 2\n/);
  copia.exec(sql);
  copia.exec(sql); // repetirlo no cambia nada
  assert.deepEqual(copia.prepare("SELECT k, campo FROM hash ORDER BY k, campo").all().map((f) => [f.k, f.campo]), [["hw:arch:p", "vivo"], ["hw:arch:q", "baja"]], "el mismo id en otro proyecto no se toca");
  assert.deepEqual(copia.prepare("SELECT m FROM conjunto ORDER BY m").all().map((f) => f.m), ["antigua", "baja"]);
});

test("docs/respaldo.md: las bajas se convierten antes de restaurar y se miran todas las ejecuciones", () => {
  const d = leer("docs/respaldo.md");
  assert.match(d, /3\. Con el portal ya cerrado[^\n]*los dos comandos del primer bloque de «Quitar los adjuntos dados de baja»[^\n]*bajas\.sql/);
  assert.match(d, /gh run list --all --limit 1000 --workflow deploy-cloudflare\.yml/);
});

test("el ensayo local prepara D1 antes del servidor y evita repetir la carga en el origen", () => {
  const ensayo = leer("docs/respaldo.md").split("### Ensayar en tu equipo")[1].split("## Restaurar los archivos")[0];
  const migracion = ensayo.indexOf("wrangler d1 migrations apply docs-site --local");
  assert.ok(migracion >= 0 && migracion < ensayo.indexOf("wrangler dev"));
  assert.match(ensayo, /base-completa\.sql.*una sola vez por base de origen/);
  assert.match(ensayo, /omite la carga de .*base-completa\.sql/);
});
