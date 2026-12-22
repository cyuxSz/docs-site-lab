// Respaldo de la base D1 en un bucket R2 privado (docs/respaldo.md). Lo usa .github/workflows/respaldo-d1.yml:
//   node tools/respaldo-d1.mjs comprobar                       ¿están los secretos y el bucket?
//   node tools/respaldo-d1.mjs guardar <exportacion.sql>       verifica, comprime, sube, relee y limpia los viejos
// y, a mano, para restaurar:
//   node tools/respaldo-d1.mjs preparar <copia.sql.gz> <salida.sql>
// El repositorio y sus logs son públicos: ningún mensaje lleva contenido de la base ni el detalle de un error de SQLite.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

export const PREFIJO = "respaldo-d1-";
export const SEMANALES = 8;
export const MENSUALES = 6;
const BUCKET_ARCHIVOS = "docs-hardware";
const TABLAS = ["claves", "hash", "conjunto", "lista", "roles", "proyectos_registro"];
const RE_COPIA = /^respaldo-d1-(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})(\d{2})Z\.sql\.gz$/;
const SUMA = ".sha256";
const MAX_SENTENCIA = 100_000; // bytes por sentencia que admite D1
const TROZO = 20_000; // caracteres de texto por sentencia al preparar la restauración

// Error previsto: su mensaje se puede enseñar en el log.
export class Fallo extends Error {}

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const nombreCopia = (fecha) => `${PREFIJO}${fecha.toISOString().slice(0, 19).replaceAll(":", "")}Z.sql.gz`;

// ---------- verificar y preparar ----------

// Carga la exportación en una base en memoria: si no es SQL completo o falta algo esencial, no es un respaldo.
export function abrirCopia(sql) {
  if (!sql.trim()) throw new Fallo("La exportación de D1 está vacía.");
  const db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: false });
  try {
    db.exec(sql);
    const tablas = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map((t) => t.name));
    const falta = TABLAS.filter((t) => !tablas.has(t));
    if (falta.length) throw new Fallo(`A la exportación le faltan tablas: ${falta.join(", ")}.`);
    if (!db.prepare("SELECT 1 FROM claves LIMIT 1").get()) throw new Fallo("La exportación no tiene datos (la tabla claves está vacía).");
    if (db.prepare("PRAGMA foreign_key_check").all().length) throw new Fallo("La exportación está incompleta: hay filas sin su clave.");
    return db;
  } catch (e) {
    db.close();
    if (e instanceof Fallo) throw e;
    throw new Fallo("La exportación no es un SQL válido o está cortada.");
  }
}

const id = (nombre) => `"${nombre.replaceAll('"', '""')}"`;
function literal(v) {
  if (v === null) return "NULL";
  if (v instanceof Uint8Array) return `X'${Buffer.from(v).toString("hex")}'`;
  return typeof v === "string" ? `'${v.replaceAll("'", "''")}'` : String(v);
}
// Parte un texto sin separar los pares suplentes (emojis).
function trozos(texto) {
  const partes = [];
  for (let i = 0; i < texto.length; ) {
    let fin = i + TROZO;
    if (/[\ud800-\udbff]/.test(texto[fin - 1] ?? "")) fin--;
    partes.push(texto.slice(i, fin));
    i = fin;
  }
  return partes;
}

// La copia como SQL que D1 puede importar: los textos largos se insertan por trozos, porque una página o una entrada de
// la papelera puede pasar del máximo de una sentencia.
export function sqlRestaurable(sql) {
  const db = abrirCopia(sql);
  try {
    const salida = ["PRAGMA defer_foreign_keys=TRUE"];
    const esquema = db.prepare("SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'").all();
    const tablas = esquema.filter((e) => e.type === "table");
    salida.push(...tablas.map((t) => t.sql));
    for (const { name } of tablas) {
      const t = id(name);
      for (const fila of db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).iterate()) {
        const pendientes = [];
        const valores = Object.entries(fila).map(([col, v]) => {
          if (typeof v !== "string" || v.length <= TROZO) return literal(v);
          const [primero, ...resto] = trozos(v);
          pendientes.push(...resto.map((r) => `UPDATE ${t} SET ${id(col)} = ${id(col)} || ${literal(r)} WHERE rowid = (SELECT MAX(rowid) FROM ${t})`));
          return literal(primero);
        });
        salida.push(`INSERT INTO ${t} (${Object.keys(fila).map(id).join(", ")}) VALUES (${valores.join(", ")})`, ...pendientes);
      }
    }
    // Los contadores de AUTOINCREMENT, para no reutilizar ids ya borrados.
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'sqlite_sequence'").get()) {
      salida.push("DELETE FROM sqlite_sequence");
      for (const s of db.prepare("SELECT name, seq FROM sqlite_sequence").all()) salida.push(`INSERT INTO sqlite_sequence (name, seq) VALUES (${literal(s.name)}, ${s.seq})`);
    }
    salida.push(...esquema.filter((e) => e.type !== "table").map((e) => e.sql));
    if (salida.some((s) => Buffer.byteLength(s) > MAX_SENTENCIA)) throw new Fallo("Una fila no cabe en una sentencia de D1.");
    return `${salida.join(";\n")};\n`;
  } finally {
    db.close();
  }
}

// ---------- qué copias se conservan ----------

const DIA = 86_400_000;
// Semana de lunes a domingo: el 1 de enero de 1970 fue jueves.
const semanaDe = (ms) => Math.floor((ms / DIA + 3) / 7);

// Objetos que sobran: se conserva la última copia de cada una de las 8 semanas y de los 6 meses más recientes con copia.
// Solo cuentan las verificadas (con su .sha256): una subida a medias no puede ocupar el sitio de una buena.
// La copia más reciente nunca sobra, esté verificada o no.
// Solo devuelve nombres que genera este script; cualquier otro objeto del bucket se ignora.
export function sobrantes(nombres) {
  const copias = nombres.filter((n) => RE_COPIA.test(n)).sort().reverse();
  const verificadas = copias.filter((n) => nombres.includes(n + SUMA));
  const conservar = new Set(copias.slice(0, 1));
  const ultimaDeCada = (grupo, cuantos) => {
    const vistos = new Set();
    for (const n of verificadas) {
      const g = grupo(n.match(RE_COPIA)[1]);
      if (vistos.has(g)) continue;
      if (vistos.size === cuantos) return;
      vistos.add(g);
      conservar.add(n);
    }
  };
  ultimaDeCada((dia) => semanaDe(Date.parse(dia)), SEMANALES);
  ultimaDeCada((dia) => dia.slice(0, 7), MENSUALES);
  return nombres.filter((n) => {
    const copia = n.endsWith(SUMA) ? n.slice(0, -SUMA.length) : n;
    return RE_COPIA.test(copia) && !conservar.has(copia);
  });
}

// ---------- R2 (API REST de Cloudflare) ----------

export function crearR2({ cuenta, token, bucket, fetch = globalThis.fetch }) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cuenta)}/r2/buckets/${encodeURIComponent(bucket)}`;
  async function pedir(que, ruta, init = {}) {
    let res;
    try {
      res = await fetch(base + ruta, { ...init, headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(300_000) });
    } catch {
      throw new Fallo(`No se pudo ${que}: Cloudflare no responde.`);
    }
    if (res.ok) return res;
    if (res.status === 401 || res.status === 403) throw new Fallo(`No se pudo ${que}: CLOUDFLARE_API_TOKEN no es válido o no tiene permiso de R2.`);
    if (res.status === 404 && ruta === "") throw new Fallo(`No existe el bucket R2 «${bucket}». Créalo como indica docs/respaldo.md.`);
    throw new Fallo(`No se pudo ${que} (HTTP ${res.status}).`);
  }
  const objeto = (nombre) => `/objects/${encodeURIComponent(nombre)}`;
  return {
    comprobar: () => pedir("leer el bucket", ""),
    subir: (nombre, cuerpo) => pedir("subir el respaldo", objeto(nombre), { method: "PUT", body: cuerpo }),
    bajar: async (nombre) => Buffer.from(await (await pedir("releer el respaldo", objeto(nombre))).arrayBuffer()),
    borrar: (nombre) => pedir("borrar un respaldo viejo", objeto(nombre), { method: "DELETE" }),
    async listar() {
      const nombres = [];
      let cursor = "";
      do {
        const q = new URLSearchParams({ prefix: PREFIJO, per_page: "1000", ...(cursor && { cursor }) });
        const json = await (await pedir("listar los respaldos", `/objects?${q}`)).json().catch(() => null);
        if (!Array.isArray(json?.result)) throw new Fallo("No se pudo listar los respaldos: respuesta inesperada.");
        nombres.push(...json.result.map((o) => String(o.key)));
        const siguiente = json.result_info?.cursor;
        cursor = json.result.length && siguiente !== cursor ? (siguiente ?? "") : "";
      } while (cursor);
      return nombres;
    },
  };
}

// La suma se sube al final, cuando la copia ya se releyó: una copia sin su .sha256 no está verificada.
export async function guardar({ r2, sql, ahora = new Date(), decir = console.log }) {
  abrirCopia(sql.toString("utf8")).close();
  const copia = gzipSync(sql, { level: 9 });
  if (!gunzipSync(copia).equals(sql)) throw new Fallo("La copia comprimida no coincide con la exportación.");
  const suma = sha256(copia);
  const nombre = nombreCopia(ahora);
  await r2.subir(nombre, copia);
  if (sha256(await r2.bajar(nombre)) !== suma) throw new Fallo("El respaldo subido no coincide con el original (SHA-256 distinto).");
  await r2.subir(nombre + SUMA, `${suma}  ${nombre}\n`);
  decir(`Respaldo guardado y verificado: ${nombre} (SHA-256 ${suma})`);

  const nombres = await r2.listar();
  if (!nombres.includes(nombre)) throw new Fallo("El respaldo nuevo no aparece en el bucket: no se borra ninguno.");
  const viejos = sobrantes(nombres).filter((n) => !n.startsWith(nombre));
  for (const viejo of viejos) await r2.borrar(viejo);
  decir(`Objetos viejos borrados: ${viejos.length}`);
}

function r2DeEntorno(env) {
  const falta = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "BUCKET_RESPALDOS"].filter((v) => !env[v]);
  if (falta.length) throw new Fallo(`No hay respaldo: falta ${falta.join(", ")}. Ver docs/respaldo.md.`);
  if (env.BUCKET_RESPALDOS === BUCKET_ARCHIVOS) throw new Fallo("El bucket de respaldos tiene que ser distinto del de archivos.");
  return crearR2({ cuenta: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN, bucket: env.BUCKET_RESPALDOS });
}

async function principal([accion, entrada, salida]) {
  if (accion === "comprobar") await r2DeEntorno(process.env).comprobar();
  else if (accion === "guardar" && entrada) await guardar({ r2: r2DeEntorno(process.env), sql: readFileSync(entrada) });
  else if (accion === "preparar" && entrada && salida) {
    const datos = readFileSync(entrada);
    writeFileSync(salida, sqlRestaurable((entrada.endsWith(".gz") ? gunzipSync(datos) : datos).toString("utf8")));
    console.log("Copia válida. SQL listo para importar en una base vacía.");
  } else throw new Fallo("Uso: respaldo-d1.mjs comprobar | guardar <exportacion.sql> | preparar <copia.sql.gz> <salida.sql>");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await principal(process.argv.slice(2));
  } catch (e) {
    console.error(`::error::${e instanceof Fallo ? e.message : "El respaldo falló por un error inesperado (¿existe y se puede leer el archivo?)."}`);
    process.exitCode = 1;
  }
}
