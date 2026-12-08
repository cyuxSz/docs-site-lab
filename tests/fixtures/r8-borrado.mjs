// Ayudantes de los tests del lote R8 (borrado de proyectos con aprobaciones y papelera).
// Todo pasa por el Worker (crearWorker().fetch) con D1 de prueba (node:sqlite + migrations/*.sql).
// Ningún login de aquí es real: «dueno» hace de propietario (PROPIETARIO_PORTAL) solo en los tests que lo piden.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { crearD1 } from "./d1-sqlite.mjs";
import { DEMO } from "./acceso-demo.mjs";

export const SECRET = "p".repeat(40);
export const ORIGIN = "https://docs-site-lab.ejemplo.workers.dev";
export const T0 = Date.parse("2026-12-03T12:00:00Z");
export const DIA = 864e5;
export const SIETE_DIAS = 7 * DIA;
export const API = "/api/borrado";

export const PROYECTOS_BASE = [
  {
    id: "uuv",
    name: "UUV · uuv_software",
    summary: "Submarino autónomo.",
    repo: "cyuxSz/uuv-docs-lab",
    branch: "main",
    editoresDocs: ["cyuxSz"],
    disciplinas: {
      electronica: { plantilla: "electronica", editores: ["cyuxSz"] },
      mecanica: { plantilla: "mecanica", editores: ["cyuxSz"] },
    },
  },
];

export function sesion(login) {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + DIA, iat: Date.now() })).toString("base64url");
  const mac = createHmac("sha256", SECRET).update(body).digest("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${mac}`)}`;
}

// Tres administradores por ADMIN_USERS y, por omisión, sin propietario.
export function crearEnv(extra = {}) {
  return {
    GITHUB_CLIENT_ID: "cid",
    GITHUB_CLIENT_SECRET: "csecret",
    SESSION_SECRET: SECRET,
    ALLOWED_ORG: "vanttec",
    ALLOWED_USERS: "",
    ADMIN_USERS: "jefe,admina,adminb",
    DB: crearD1(),
    ASSETS: { fetch: async () => new Response("<h1>asset</h1>", { headers: { "content-type": "text/html; charset=utf-8" } }) },
    ...extra,
  };
}

export const envConPropietario = (extra = {}) => crearEnv({ ADMIN_USERS: "jefe,admina,adminb,dueno", PROPIETARIO_PORTAL: "Dueno", ...extra });

export async function pedir(env, path, { login, bearer, method = "GET", body, origin = ORIGIN, ct = "application/json", crudo } = {}) {
  const { crearWorker } = await import("../../worker/index.mjs");
  const w = crearWorker({ restringidos: DEMO, proyectos: PROYECTOS_BASE });
  const headers = {};
  if (login) headers.cookie = sesion(login);
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  const escribe = method !== "GET" && method !== "HEAD";
  if (escribe && origin) headers.origin = origin;
  if (escribe && ct) headers["content-type"] = ct;
  const cuerpo = crudo !== undefined ? crudo : body === undefined ? undefined : JSON.stringify(body);
  return w.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body: escribe ? cuerpo : undefined }), env, { waitUntil() {}, passThroughOnException() {} });
}

export const proyectoBase = (extra = {}) => ({
  id: "p-uno",
  nombre: "ASV · Navegación",
  resumen: "Vehículo de superficie autónomo para competencias.",
  repo: "vanttec/asv_software",
  rama: "main",
  kind: "superficie",
  tagline: "Vehículo de superficie",
  theme: { accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" },
  disciplinas: ["electronica", "mecanica"],
  editores: ["ana", "beto", "carla"],
  estado: "activo",
  ...extra,
});

export const sql = (env) => env.DB.sqlite;

// Da de alta un proyecto en el registro D1 por la API de siempre (crea también los roles de sus editores).
export async function alta(env, extra = {}) {
  const datos = proyectoBase(extra);
  const r = await pedir(env, "/api/admin/proyectos", { login: "jefe", method: "POST", body: datos });
  assert.equal(r.status, 201, `alta de ${datos.id}`);
  return datos.id;
}

export function darRol(env, login, { rol = "editor", proyecto = "", disciplina = "" } = {}) {
  sql(env)
    .prepare("INSERT INTO roles (login, rol, proyecto, disciplina, otorgado_por, creado) VALUES (?, ?, ?, ?, 'jefe', ?)")
    .run(login, rol, proyecto, disciplina, Date.now());
}

export const quitarRol = (env, login, proyecto) =>
  sql(env).prepare("DELETE FROM roles WHERE lower(login) = lower(?) AND proyecto = ?").run(login, proyecto);

const escribir = (accion) => (env, login, proyecto, extra = {}) =>
  pedir(env, API, { login, method: "POST", body: { proyecto, accion, ...extra } });

// Por omisión llevan el identificador bien tecleado; `confirmacion` se puede descuadrar a propósito.
export const solicitar = (env, login, proyecto, confirmacion = proyecto) => escribir("solicitar")(env, login, proyecto, { confirmacion });
export const aprobar = (env, login, proyecto, confirmacion = proyecto) => escribir("aprobar")(env, login, proyecto, { confirmacion });
export const cancelar = escribir("cancelar");
export const restaurar = escribir("restaurar");

export const consultar = (env, login, proyecto) => pedir(env, `${API}?proyecto=${encodeURIComponent(proyecto)}`, { login });

export async function estadoDe(env, login, proyecto) {
  const r = await consultar(env, login, proyecto);
  assert.equal(r.status, 200, `GET ${API}?proyecto=${proyecto} como ${login}`);
  return r.json();
}

// Lecturas directas de D1 (las tablas las fija la spec; si no existen, el test ya falló antes en el estado HTTP).
export const filaRegistro = (env, id) => sql(env).prepare("SELECT id, estado FROM proyectos_registro WHERE id = ?").get(id);
export const filasPapelera = (env, id) =>
  sql(env).prepare("SELECT proyecto, estado_previo, enviado_por, enviado, via, solicitud, restaurado_por, restaurado FROM proyectos_papelera WHERE proyecto = ? ORDER BY id").all(id).map((f) => ({ ...f }));
export const enPapelera = (env, id) => filasPapelera(env, id).filter((f) => f.restaurado === null).length === 1;
export const solicitudes = (env, id) =>
  sql(env).prepare("SELECT id, proyecto, solicitado_por, creado, caduca, estado, cerrado_por, cerrado FROM borrado_solicitudes WHERE proyecto = ? ORDER BY id").all(id).map((f) => ({ ...f }));
export const aprobacionesDe = (env, idSolicitud) =>
  sql(env).prepare("SELECT login, creado FROM borrado_aprobaciones WHERE solicitud = ? ORDER BY creado, lower(login)").all(idSolicitud).map((f) => ({ ...f }));
export const cuenta = (env, tabla) => {
  try {
    return Number(sql(env).prepare(`SELECT count(*) AS n FROM ${tabla}`).get().n);
  } catch {
    return 0;
  }
};
// Nada escrito por el flujo de borrado: ni solicitudes, ni aprobaciones, ni papelera.
export const nadaEscrito = (env) => cuenta(env, "borrado_solicitudes") + cuenta(env, "borrado_aprobaciones") + cuenta(env, "proyectos_papelera") === 0;

// Registra el SQL de cada batch para comprobar que las escrituras relacionadas viajan juntas.
export function espiarBatches(env) {
  const lotes = [];
  const original = env.DB.batch;
  env.DB.batch = async (sentencias) => {
    lotes.push(sentencias.map((x) => x.sql));
    return original.call(env.DB, sentencias);
  };
  return lotes;
}
export const loteCon = (lotes, ...patrones) => lotes.filter((l) => patrones.every((p) => l.some((q) => p.test(q)))).length;

// Manda un proyecto a la papelera por la vía corta (propietario). Exige un env creado con envConPropietario().
export async function mandarAPapelera(env, id) {
  const r = await solicitar(env, "dueno", id);
  assert.equal(r.status, 200, `el propietario manda ${id} a la papelera`);
  assert.equal((await r.json()).papelera, true);
}
