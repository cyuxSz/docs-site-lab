// Gestión de roles (admin y editor por proyecto/disciplina) sobre D1 con respaldo en ADMIN_USERS y projects.json.
// Toda la configuración entra por el objeto env (corre en workerd).
import { canAccess } from "../access.config.js";
import { clienteD1 } from "./almacen-d1.mjs";
import { HttpError, respuesta, leerCuerpo, exigirSesion, exigirEscritura, limitar, rechazarBearer } from "./api-comun.mjs";
import { claveCorte, SESSION_DAYS } from "./sesion.mjs";
import { borradoDeTokens } from "./dispositivos-core.mjs";

export const RE_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const ID_PROYECTO = /^[A-Za-z0-9_-]+$/;
const DISCIPLINA = /^[a-z0-9-]{1,30}$/;
const MAX_BODY = 16 * 1024;
const METODOS = ["GET", "POST", "DELETE"];
const USER_AGENT = "docs-site-lab";
const COPIAS = ["mantenimiento:base", "mantenimiento:archivos"];

export const loginValido = (login) => typeof login === "string" && RE_LOGIN.test(login);

const resolverDb = (env, db) => (db !== undefined ? db : env?.DB ?? null);

// `opciones` llega a la función que da los proyectos (cargarProyectosRuntime: `alFallar` avisa de una lista incompleta).
export async function resolverProyectos(proyectos, env, opciones) {
  const lista = typeof proyectos === "function" ? await proyectos(env, opciones) : proyectos;
  return Array.isArray(lista) ? lista : [];
}

const tieneLogin = (lista, minusculas) =>
  Array.isArray(lista) && lista.some((e) => typeof e === "string" && e.toLowerCase() === minusculas);

// Lista normalizada (minúsculas, sin duplicados ni valores inválidos) de logins en env.ADMIN_USERS.
export function adminsDeEnv(env) {
  if (!env || typeof env.ADMIN_USERS !== "string") return [];
  const vistos = new Set();
  const out = [];
  for (const parte of env.ADMIN_USERS.split(",")) {
    const limpio = parte.trim().toLowerCase();
    if (!limpio || !RE_LOGIN.test(limpio) || vistos.has(limpio)) continue;
    vistos.add(limpio);
    out.push(limpio);
  }
  return out;
}

// true si el login es admin en env.ADMIN_USERS o tiene rol='admin' en D1. Fail-closed ante valores inválidos o fallos de D1.
export async function esAdmin(login, { env = {}, db } = {}) {
  if (!loginValido(login)) return false;
  const minusculas = login.toLowerCase();
  if (adminsDeEnv(env).includes(minusculas)) return true;
  const d1 = resolverDb(env, db);
  if (!d1 || typeof d1.prepare !== "function") return false;
  try {
    const fila = await d1
      .prepare("SELECT 1 AS ok FROM roles WHERE lower(login) = ? AND rol = 'admin' LIMIT 1")
      .bind(minusculas)
      .first();
    return Boolean(fila);
  } catch {
    return false;
  }
}

// true si el login es admin o editor global (fila rol='editor' con proyecto='' y disciplina=''). Fail-closed ante fallos de D1.
export async function esEditorGlobal(login, { env = {}, db } = {}) {
  if (!loginValido(login)) return false;
  const minusculas = login.toLowerCase();
  if (adminsDeEnv(env).includes(minusculas)) return true;
  const d1 = resolverDb(env, db);
  if (!d1 || typeof d1.prepare !== "function") return false;
  try {
    const fila = await d1
      .prepare("SELECT 1 AS ok FROM roles WHERE lower(login) = ? AND (rol = 'admin' OR (rol = 'editor' AND proyecto = '' AND disciplina = '')) LIMIT 1")
      .bind(minusculas)
      .first();
    return Boolean(fila);
  } catch {
    return false;
  }
}

// true si el login es admin, editor global, editor D1 del proyecto/disciplina (disciplina='' cubre todo el proyecto) o figura en projects.json.
export async function esEditor(login, proyecto, disciplina, { env = {}, db, proyectos = [], estricto = false } = {}) {
  if (!loginValido(login) || typeof proyecto !== "string" || !proyecto) return false;
  if (disciplina !== undefined && disciplina !== null && typeof disciplina !== "string") return false;
  const disc = disciplina || "";
  const minusculas = login.toLowerCase();
  if (adminsDeEnv(env).includes(minusculas)) return true;

  const lista = await resolverProyectos(proyectos, env);
  const proy = lista.find((p) => p && p.id === proyecto);
  if (proy) {
    if (!disc) {
      if (tieneLogin(proy.editoresDocs, minusculas)) return true;
    } else if (proy.disciplinas && Object.hasOwn(proy.disciplinas, disc)) {
      if (tieneLogin(proy.disciplinas[disc]?.editores, minusculas)) return true;
    }
  }

  const d1 = resolverDb(env, db);
  if (!d1 || typeof d1.prepare !== "function") return false;
  try {
    const sql = disc
      ? "SELECT 1 AS ok FROM roles WHERE lower(login) = ? AND (rol = 'admin' OR (rol = 'editor' AND proyecto = '' AND disciplina = '') OR (rol = 'editor' AND proyecto = ? AND (disciplina = '' OR disciplina = ?))) LIMIT 1"
      : "SELECT 1 AS ok FROM roles WHERE lower(login) = ? AND (rol = 'admin' OR (rol = 'editor' AND proyecto = '' AND disciplina = '') OR (rol = 'editor' AND proyecto = ? AND disciplina = '')) LIMIT 1";
    const stmt = disc ? d1.prepare(sql).bind(minusculas, proyecto, disc) : d1.prepare(sql).bind(minusculas, proyecto);
    return Boolean(await stmt.first());
  } catch (e) {
    if (estricto) throw e;
    return false;
  }
}

// Usuarios con permiso propio en esa área (projects.json y D1), para saber a quién preguntar. Sin administradores ni editores
// globales. null si no se pudo leer D1: no es lo mismo que no haber nadie.
export async function editoresDeArea(proyecto, disciplina, { env = {}, db, proyectos = [] } = {}) {
  const lista = await resolverProyectos(proyectos, env);
  const fijos = lista.find((p) => p?.id === proyecto)?.disciplinas?.[disciplina]?.editores;
  const d1 = resolverDb(env, db);
  let filas = [];
  if (d1) {
    try {
      filas = (await d1.prepare("SELECT login FROM roles WHERE rol = 'editor' AND proyecto = ? AND (disciplina = '' OR disciplina = ?)").bind(proyecto, disciplina).all()).results ?? [];
    } catch {
      return null;
    }
  }
  const vistos = new Map();
  for (const login of [...(Array.isArray(fijos) ? fijos : []), ...filas.map((f) => f.login)]) {
    if (loginValido(login) && !vistos.has(login.toLowerCase())) vistos.set(login.toLowerCase(), login);
  }
  return [...vistos.values()].sort((a, b) => a.localeCompare(b));
}

// true si el login puede editar alguna disciplina de hardware en algún proyecto accesible (admin, D1 o projects.json).
export async function esEditorDeAlgunHardware(login, { env = {}, db, proyectos = [], restringidos } = {}) {
  if (!loginValido(login)) return false;
  const lista = await resolverProyectos(proyectos, env);
  const accesibles = lista.filter((p) => {
    if (!p || typeof p.id !== "string" || !p.id || !p.disciplinas || typeof p.disciplinas !== "object" || Array.isArray(p.disciplinas)) return false;
    if (!Object.keys(p.disciplinas).length) return false;
    return canAccess(login, `/${encodeURIComponent(p.id)}/`, restringidos);
  });
  if (!accesibles.length) return false;

  const minusculas = login.toLowerCase();
  if (adminsDeEnv(env).includes(minusculas)) return true;
  for (const p of accesibles) {
    if (Object.values(p.disciplinas).some((d) => tieneLogin(d?.editores, minusculas))) return true;
  }

  const d1 = resolverDb(env, db);
  if (!d1 || typeof d1.prepare !== "function") return false;
  try {
    const { results } = await d1
      .prepare("SELECT rol, proyecto, disciplina FROM roles WHERE lower(login) = ?")
      .bind(minusculas)
      .all();
    const mapa = new Map(accesibles.map((p) => [p.id, p.disciplinas]));
    return (results ?? []).some((f) => {
      if (f.rol === "admin") return true;
      if (f.rol !== "editor") return false;
      const discs = mapa.get(f.proyecto);
      return Boolean(discs && (f.disciplina === "" || Object.hasOwn(discs, f.disciplina)));
    });
  } catch {
    return false;
  }
}

// Consulta la API pública de GitHub para verificar un usuario y obtener su nombre y avatar. Devuelve null en 404.
export async function buscarUsuarioGithub(login, { env = {}, fetchFn = fetch } = {}) {
  if (!loginValido(login)) throw new HttpError(400, "Login de GitHub inválido");
  const headers = { Accept: "application/vnd.github+json", "User-Agent": USER_AGENT };
  const token = typeof env?.GITHUB_API_TOKEN === "string" ? env.GITHUB_API_TOKEN.trim() : "";
  if (token) headers.Authorization = `Bearer ${token}`;

  let res;
  try {
    res = await fetchFn(`https://api.github.com/users/${encodeURIComponent(login)}`, { headers });
  } catch {
    throw new HttpError(502, "No se pudo consultar GitHub");
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new HttpError(502, "No se pudo consultar GitHub");

  let data;
  try {
    data = await res.json();
  } catch {
    throw new HttpError(502, "No se pudo consultar GitHub");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new HttpError(502, "No se pudo consultar GitHub");

  const ghLogin = loginValido(data.login) ? data.login : login;
  const nombre = typeof data.name === "string" ? data.name.trim() : "";
  const avatar = typeof data.avatar_url === "string" && /^https:\/\//i.test(data.avatar_url) ? data.avatar_url : "";
  return {
    login: ghLogin,
    nombre,
    avatar,
    avatarLocal: `/api/admin/roles?avatar=${encodeURIComponent(ghLogin)}`,
  };
}

const esFilaEditorGlobal = (f) => f.rol === "editor" && f.proyecto === "" && f.disciplina === "";

const filaPublica = (f) => ({
  id: Number(f.id),
  login: f.login,
  rol: esFilaEditorGlobal(f) ? "editor-global" : f.rol,
  proyecto: f.proyecto,
  disciplina: f.disciplina,
  nombre: f.nombre,
  avatar: f.avatar,
  avatarLocal: `/api/admin/roles?avatar=${encodeURIComponent(f.login)}`,
  otorgadoPor: f.otorgado_por,
  creado: Number(f.creado),
});

function respaldoDe(lista) {
  const out = [];
  for (const p of lista) {
    if (!p || typeof p.id !== "string" || !p.id) continue;
    if (Array.isArray(p.editoresDocs)) {
      for (const e of p.editoresDocs) {
        if (loginValido(e)) out.push({ login: e, proyecto: p.id, disciplina: "" });
      }
    }
    if (p.disciplinas && typeof p.disciplinas === "object") {
      for (const [disc, conf] of Object.entries(p.disciplinas)) {
        if (!Array.isArray(conf?.editores)) continue;
        for (const e of conf.editores) {
          if (loginValido(e)) out.push({ login: e, proyecto: p.id, disciplina: disc });
        }
      }
    }
  }
  return out;
}

function resumenProyectos(lista) {
  return lista
    .filter((p) => p && typeof p.id === "string" && p.id)
    .map((p) => ({
      id: p.id,
      nombre: typeof p.name === "string" && p.name ? p.name : p.id,
      disciplinas: p.disciplinas && typeof p.disciplinas === "object" ? Object.keys(p.disciplinas) : [],
    }));
}

function validarAlta(body, listaProyectos) {
  if (!loginValido(body.login)) throw new HttpError(400, "Login de GitHub inválido");
  const rol = body.rol;
  if (rol !== "admin" && rol !== "editor" && rol !== "editor-global") throw new HttpError(400, "Rol inválido");
  const crudoProy = body.proyecto ?? "";
  const crudaDisc = body.disciplina ?? "";
  if (typeof crudoProy !== "string" || typeof crudaDisc !== "string") throw new HttpError(400, "Proyecto o disciplina inválidos");

  if (rol === "admin") {
    if (crudoProy !== "" || crudaDisc !== "") throw new HttpError(400, "Un administrador aplica a todo el portal");
    return { targetLogin: body.login, rol, proyecto: "", disciplina: "" };
  }
  if (rol === "editor-global") {
    if (crudoProy !== "" || crudaDisc !== "") throw new HttpError(400, "Un editor global aplica a todo el portal");
    return { targetLogin: body.login, rol: "editor", proyecto: "", disciplina: "" };
  }
  if (!ID_PROYECTO.test(crudoProy)) throw new HttpError(400, "Proyecto inválido");
  const proy = listaProyectos.find((p) => p && p.id === crudoProy);
  if (!proy) throw new HttpError(400, "Proyecto no encontrado");
  if (crudaDisc !== "") {
    if (!DISCIPLINA.test(crudaDisc)) throw new HttpError(400, "Disciplina inválida");
    if (!proy.disciplinas || !Object.hasOwn(proy.disciplinas, crudaDisc)) {
      throw new HttpError(400, "Disciplina no encontrada en el proyecto");
    }
  }
  return { targetLogin: body.login, rol, proyecto: crudoProy, disciplina: crudaDisc };
}

export function crearHandler({ env = {}, db = null, redis = null, proyectos = [], fetchFn = fetch, ahora = Date.now } = {}) {
  const d1 = env?.DB ?? db ?? null;
  const almacen = redis ?? (d1 ? clienteD1(d1, { ahora }) : null);

  // En la API de administración un fallo de D1 propaga (503) en vez de silenciarse como false.
  async function exigirAdmin(login) {
    if (!loginValido(login)) throw new HttpError(403, "Se requiere permiso de administrador");
    const minusculas = login.toLowerCase();
    if (adminsDeEnv(env).includes(minusculas)) return;
    const fila = await d1
      .prepare("SELECT 1 AS ok FROM roles WHERE lower(login) = ? AND rol = 'admin' LIMIT 1")
      .bind(minusculas)
      .first();
    if (!fila) throw new HttpError(403, "Se requiere permiso de administrador");
  }

  async function obtenerAvatar(avatarLogin) {
    if (!loginValido(avatarLogin)) throw new HttpError(400, "Login de GitHub inválido");
    let res;
    try {
      res = await fetchFn(`https://github.com/${encodeURIComponent(avatarLogin)}.png?size=64`, {
        headers: { "User-Agent": USER_AGENT },
      });
    } catch {
      throw new HttpError(502, "No se pudo obtener el avatar");
    }
    if (res.status === 404) {
      await res.body?.cancel?.().catch(() => {});
      throw new HttpError(404, "Avatar no encontrado");
    }
    const ct = (res.headers.get("content-type") || "").trim();
    if (!res.ok || !/^image\/[a-z0-9.+_-]+(?:\s*;.*)?$/i.test(ct)) {
      await res.body?.cancel?.().catch(() => {});
      throw new HttpError(502, "No se pudo obtener el avatar");
    }
    const headers = {
      "content-type": ct,
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    };
    if (/^image\/svg/i.test(ct)) headers["content-security-policy"] = "sandbox; default-src 'none'";
    return new Response(res.body, { status: 200, headers });
  }

  async function atender(request) {
    const metodo = request.method;
    if (!METODOS.includes(metodo)) throw new HttpError(405, "Método no permitido", { allow: METODOS.join(", ") });
    // Administración: solo la cookie de sesión, también si la puerta de alcance dejara pasar un token.
    rechazarBearer(request);
    const login = await exigirSesion(request, env);
    if (!d1 || !almacen) throw new HttpError(503, "Roles no configurados");
    await exigirAdmin(login);

    const url = new URL(request.url);
    if (metodo === "GET") {
      const q = url.searchParams;
      if (q.has("buscar") && q.has("avatar")) throw new HttpError(400, "Parámetros inválidos");
      if (q.has("buscar")) {
        const usuario = await buscarUsuarioGithub(q.get("buscar"), { env, fetchFn });
        if (!usuario) throw new HttpError(404, "Usuario de GitHub no encontrado");
        return respuesta(200, { usuario });
      }
      if (q.has("avatar")) return await obtenerAvatar(q.get("avatar"));
      // Las apunta .github/workflows/respaldo-d1.yml cuando cada copia ya está verificada.
      if (q.has("estado")) {
        const [base, archivos] = await almacen.exec(COPIAS.map((k) => ["GET", k]));
        return respuesta(200, { base, archivos });
      }

      const listaProyectos = await resolverProyectos(proyectos, env);
      const { results } = await d1
        .prepare("SELECT id, login, rol, proyecto, disciplina, nombre, avatar, otorgado_por, creado FROM roles ORDER BY rol ASC, proyecto ASC, disciplina ASC, lower(login) ASC, id ASC")
        .all();
      return respuesta(200, {
        yo: login,
        adminsEnv: adminsDeEnv(env),
        roles: (results ?? []).map(filaPublica),
        respaldo: respaldoDe(listaProyectos),
        proyectos: resumenProyectos(listaProyectos),
      });
    }

    exigirEscritura(request);
    const body = await leerCuerpo(request, MAX_BODY);

    if (metodo === "POST" && body.accion === "cerrar-sesiones") {
      const objetivo = body.login;
      if (!loginValido(objetivo)) throw new HttpError(400, "Login de GitHub inválido");
      await limitar(almacen, "roles", login);
      // El corte y los tokens, en la misma transacción: si algo falla no queda la mitad hecha. Un token creado a la vez con la
      // sesión vieja se borra aquí o al terminar de crearlo.
      await almacen.exec([["SETMAX", claveCorte(objetivo), Number(ahora()), SESSION_DAYS * 86400]], (db) => [borradoDeTokens(db, objetivo)]);
      return respuesta(200, { ok: true });
    }

    if (metodo === "POST") {
      const listaProyectos = await resolverProyectos(proyectos, env);
      const { targetLogin, rol, proyecto, disciplina } = validarAlta(body, listaProyectos);
      await limitar(almacen, "roles", login);

      const usuario = await buscarUsuarioGithub(targetLogin, { env, fetchFn });
      if (!usuario) throw new HttpError(404, "Usuario de GitHub no encontrado");

      const creado = Number(ahora());
      const fila = await d1
        .prepare(
          "INSERT INTO roles (login, rol, proyecto, disciplina, nombre, avatar, otorgado_por, creado) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?) " +
            "ON CONFLICT DO NOTHING " +
            "RETURNING id, login, rol, proyecto, disciplina, nombre, avatar, otorgado_por, creado",
        )
        .bind(usuario.login, rol, proyecto, disciplina, usuario.nombre, usuario.avatar, login, creado)
        .first();
      if (!fila) throw new HttpError(409, "Ese rol ya existe");
      return respuesta(201, { rol: filaPublica(fila) });
    }

    // DELETE
    const id = body.id;
    if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || !Number.isSafeInteger(id)) {
      throw new HttpError(400, "Id inválido");
    }
    await limitar(almacen, "roles", login);

    const fila = await d1.prepare("SELECT id, login, rol, proyecto, disciplina FROM roles WHERE id = ?").bind(id).first();
    if (!fila) throw new HttpError(404, "Rol no encontrado");

    const minusculas = login.toLowerCase();
    if (fila.rol === "admin" && String(fila.login).toLowerCase() === minusculas && !adminsDeEnv(env).includes(minusculas)) {
      throw new HttpError(400, "No puedes quitarte tu propio rol de administrador");
    }

    const borrar = d1.prepare("DELETE FROM roles WHERE id = ?").bind(id);
    let borrado;
    if (fila.rol === "editor" && fila.proyecto && fila.disciplina === "") {
      // Un editor de todo el proyecto también figura en proyectos_registro.editores_docs (autoriza el despliegue):
      // se quita de ahí en el mismo batch. Si el proyecto solo existe en projects.json o su lista no es un arreglo JSON, el UPDATE no toca ninguna fila.
      const loginMin = String(fila.login).toLowerCase();
      const res = await d1.batch([
        d1
          .prepare(
            "UPDATE proyectos_registro SET " +
              "editores_docs = (SELECT json_group_array(e.value) FROM json_each(proyectos_registro.editores_docs) AS e WHERE lower(e.value) <> ?), " +
              "actualizado = ? " +
              "WHERE id = ? AND json_valid(editores_docs) AND json_type(editores_docs) = 'array' " +
              "AND EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(proyectos_registro.editores_docs) THEN proyectos_registro.editores_docs ELSE '[]' END) AS e WHERE lower(e.value) = ?) " +
              "AND EXISTS (SELECT 1 FROM roles WHERE id = ?)",
          )
          .bind(loginMin, Number(ahora()), fila.proyecto, loginMin, id),
        borrar,
      ]);
      borrado = res.at(-1);
    } else {
      borrado = await borrar.run();
    }
    if (Number(borrado?.meta?.changes ?? 0) === 0) throw new HttpError(404, "Rol no encontrado");
    return respuesta(200, { ok: true });
  }

  return async function handler(request) {
    try {
      return await atender(request);
    } catch (e) {
      if (e instanceof HttpError) return respuesta(e.status, { error: e.message, ...e.extra }, e.headers);
      return respuesta(503, { error: "Roles no disponibles" });
    }
  };
}
