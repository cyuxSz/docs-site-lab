// Papelera de proyectos con aprobaciones sobre D1 (migrations/0006_borrado.sql). Ruta /api/borrado.
// Desde la web nada se borra de verdad: un proyecto del registro pasa a una papelera restaurable cuando lo aprueban
// 3 personas distintas (administradores y editores de todo el proyecto). El propietario del portal no necesita a nadie.
// Toda la configuración entra por el objeto env (corre en workerd). La ruta vive fuera de /api/admin/ porque también
// la usan los editores, así que cada acción comprueba aquí sus permisos.
import { canAccess } from "../access.config.js";
import { clienteD1 } from "./almacen-d1.mjs";
import { HttpError, respuesta, leerCuerpo, exigirSesion, exigirEscritura, limitar } from "./api-comun.mjs";
import { validadaConBearer } from "./dispositivos-core.mjs";
import { RE_ID_PROYECTO, IDS_RESERVADOS } from "./proyectos-core.mjs";
import { RE_LOGIN, adminsDeEnv, esAdmin, esEditor } from "./roles-core.mjs";

export const APROBACIONES_NECESARIAS = 3;
export const CADUCIDAD_MS = 7 * 24 * 60 * 60 * 1000;

const MAX_BODY = 16 * 1024;
const METODOS = ["GET", "POST"];
const ACCIONES = new Set(["solicitar", "aprobar", "cancelar", "restaurar"]);
const SET_RESERVADOS = new Set(IDS_RESERVADOS);

const SIN_PERMISO = "No tienes permiso para esta acción";
const AVISO_DESPLIEGUE = "El proyecto estaba publicado: sale de la web en el próximo despliegue";

// Una aprobación está vigente si su autor sigue siendo administrador (ADMIN_USERS, que llega como arreglo JSON en un
// parámetro, o rol en D1) o editor de todo el proyecto. Usa los alias `a` (aprobación) y `s` (solicitud).
// «Vigente» solo mira la tabla `roles` y ADMIN_USERS, nada más.
const VIGENTE =
  "(lower(a.login) IN (SELECT lower(value) FROM json_each(?)) " +
  "OR EXISTS (SELECT 1 FROM roles ro WHERE lower(ro.login) = lower(a.login) " +
  "AND (ro.rol = 'admin' OR (ro.rol = 'editor' AND ro.disciplina = '' AND (ro.proyecto = s.proyecto OR ro.proyecto = '')))))";

const SQL_APROBACIONES =
  "SELECT a.solicitud AS solicitud, a.login AS login, a.creado AS creado, CASE WHEN " +
  VIGENTE +
  " THEN 1 ELSE 0 END AS vigente FROM borrado_aprobaciones a JOIN borrado_solicitudes s ON s.id = a.solicitud WHERE ";
const ORDEN_APROBACIONES = " ORDER BY a.creado ASC, a.rowid ASC";

const SQL_CADUCAR =
  "UPDATE borrado_solicitudes SET estado = 'caducada', cerrado = ? WHERE proyecto = ? AND estado = 'abierta' AND caduca <= ?";

const SQL_REGISTRO_A_BORRADOR =
  "UPDATE proyectos_registro SET estado = 'borrador', actualizado = ? WHERE id = ? AND estado = 'activo' " +
  "AND EXISTS (SELECT 1 FROM proyectos_papelera pp WHERE pp.proyecto = ? AND pp.restaurado IS NULL AND pp.enviado = ?)";

const SQL_EJECUTAR_SOLICITUD =
  "UPDATE borrado_solicitudes SET estado = 'ejecutada', cerrado = ?, cerrado_por = ? WHERE proyecto = ? AND estado = 'abierta' " +
  "AND EXISTS (SELECT 1 FROM proyectos_papelera pp WHERE pp.proyecto = ? AND pp.restaurado IS NULL AND pp.enviado = ?)";

const idValido = (id) => typeof id === "string" && RE_ID_PROYECTO.test(id) && !SET_RESERVADOS.has(id);
const esErrorUnico = (err) => /UNIQUE constraint failed/i.test(String(err?.message ?? ""));
const faltaTabla = (err) => /no such table/i.test(String(err?.message ?? ""));
const cambios = (res) => Number(res?.meta?.changes ?? 0);

/**
 * Login del propietario del portal en minúsculas, o "" si no hay. `PROPIETARIO_PORTAL` tiene que ser exactamente un
 * login válido: vacío, con comas, con espacios o con cualquier otro valor, no hay propietario.
 */
export function propietarioDeEnv(env) {
  const valor = env?.PROPIETARIO_PORTAL;
  return typeof valor === "string" && RE_LOGIN.test(valor) ? valor.toLowerCase() : "";
}

/**
 * Crea el handler HTTP de `/api/borrado`.
 */
export function crearHandler({ env = {}, db = null, redis = null, estaticos, proyectos = [], restringidos, ahora = Date.now } = {}) {
  const d1 = env?.DB ?? db ?? null;
  const almacen = redis ?? (d1 ? clienteD1(d1, { ahora }) : null);
  const fuenteEstaticos = estaticos ?? proyectos;

  async function listaEstaticos() {
    const lista = typeof fuenteEstaticos === "function" ? await fuenteEstaticos(env) : fuenteEstaticos;
    return Array.isArray(lista) ? lista : [];
  }

  // Lecturas: si faltan las tablas de la migración 0006 se responde como si estuvieran vacías. En una escritura
  // (`estricto`) el fallo se propaga y acaba en 503: sin poder dejar rastro no se hace nada.
  async function leer(consulta, vacio, estricto) {
    try {
      return await consulta();
    } catch (e) {
      if (!estricto && faltaTabla(e)) return vacio;
      throw e;
    }
  }

  const filaPapelera = (id, estricto) =>
    leer(
      () =>
        d1
          .prepare("SELECT id, estado_previo, enviado_por, enviado, via FROM proyectos_papelera WHERE proyecto = ? AND restaurado IS NULL")
          .bind(id)
          .first(),
      null,
      estricto,
    );

  // La solicitud abierta del proyecto, caducada o no (quien llama compara `caduca`).
  const filaSolicitudAbierta = (id, estricto) =>
    leer(
      () =>
        d1
          .prepare("SELECT id, proyecto, solicitado_por, creado, caduca FROM borrado_solicitudes WHERE proyecto = ? AND estado = 'abierta'")
          .bind(id)
          .first(),
      null,
      estricto,
    );

  function formarSolicitud(fila, aprobaciones, login) {
    const yo = login.toLowerCase();
    const lista = aprobaciones.map((a) => ({ login: a.login, creado: Number(a.creado), vigente: Number(a.vigente) === 1 }));
    return {
      id: Number(fila.id),
      proyecto: fila.proyecto,
      solicitadoPor: fila.solicitado_por,
      creado: Number(fila.creado),
      caduca: Number(fila.caduca),
      necesarias: APROBACIONES_NECESARIAS,
      validas: lista.filter((a) => a.vigente).length,
      yaAprobe: lista.some((a) => a.login.toLowerCase() === yo),
      aprobaciones: lista,
    };
  }

  async function detalleSolicitud(idSolicitud, login, estricto) {
    return leer(
      async () => {
        const fila = await d1
          .prepare("SELECT id, proyecto, solicitado_por, creado, caduca FROM borrado_solicitudes WHERE id = ?")
          .bind(idSolicitud)
          .first();
        if (!fila) return null;
        const { results } = await d1
          .prepare(SQL_APROBACIONES + "s.id = ?" + ORDEN_APROBACIONES)
          .bind(JSON.stringify(adminsDeEnv(env)), idSolicitud)
          .all();
        return formarSolicitud(fila, results ?? [], login);
      },
      null,
      estricto,
    );
  }

  // Solicitud abierta y sin caducar del proyecto, con sus aprobaciones; null si no hay.
  async function solicitudVigente(id, login, ahoraMs, estricto) {
    const fila = await filaSolicitudAbierta(id, estricto);
    if (!fila || Number(fila.caduca) <= ahoraMs) return null;
    return detalleSolicitud(fila.id, login, estricto);
  }

  // Proyecto del registro D1. Los de projects.json no pasan por la papelera.
  async function proyectoDelRegistro(id, { paraEscribir }) {
    const est = (await listaEstaticos()).find((p) => p && p.id === id);
    if (est) {
      if (paraEscribir) throw new HttpError(409, "Los proyectos de projects.json no se mandan a la papelera desde el portal");
      const nombre = typeof est.name === "string" && est.name ? est.name : typeof est.nombre === "string" && est.nombre ? est.nombre : id;
      return { id, nombre, estatico: true };
    }
    const fila = await d1.prepare("SELECT id, nombre, estado FROM proyectos_registro WHERE id = ?").bind(id).first();
    if (!fila) throw new HttpError(404, "Proyecto no encontrado");
    return { id: fila.id, nombre: typeof fila.nombre === "string" && fila.nombre ? fila.nombre : fila.id, estado: fila.estado, estatico: false };
  }

  const esPropietario = (login, admin) => {
    const dueno = propietarioDeEnv(env);
    return Boolean(admin && dueno && login.toLowerCase() === dueno);
  };

  // Quien no es admin ni editor de todo el proyecto recibe 403 exista o no el proyecto y sea o no válido el id:
  // solo quien puede verlo se entera de un 400 o un 404. Un proyecto restringido exige además estar en su lista de
  // acceso (canAccess), como en comentarios, hardware y archivos: ni ser admin ni ser editor lo sustituye.
  async function exigirAcceso(login, proyectoCrudo) {
    const admin = await esAdmin(login, { env, db: d1 });
    if (admin) {
      if (typeof proyectoCrudo !== "string" || !RE_ID_PROYECTO.test(proyectoCrudo)) throw new HttpError(400, "Identificador de proyecto inválido");
      if (SET_RESERVADOS.has(proyectoCrudo)) throw new HttpError(400, "Ese identificador está reservado");
      if (!canAccess(login, `/${proyectoCrudo}/`, restringidos)) throw new HttpError(403, SIN_PERMISO);
      return { admin: true, id: proyectoCrudo };
    }
    if (
      !idValido(proyectoCrudo) ||
      !canAccess(login, `/${proyectoCrudo}/`, restringidos) ||
      !(await esEditor(login, proyectoCrudo, "", { env, db: d1, proyectos: fuenteEstaticos }))
    ) {
      throw new HttpError(403, SIN_PERMISO);
    }
    return { admin: false, id: proyectoCrudo };
  }

  // ---------- Lecturas ----------

  async function leerProyecto(login, proyectoCrudo) {
    const { admin, id } = await exigirAcceso(login, proyectoCrudo);
    const proyecto = await proyectoDelRegistro(id, { paraEscribir: false });
    const ahoraMs = Number(ahora());
    const enPapelera = proyecto.estatico ? false : Boolean(await filaPapelera(id, false));
    const solicitud = proyecto.estatico || enPapelera ? null : await solicitudVigente(id, login, ahoraMs, false);
    return respuesta(200, {
      yo: login,
      proyecto: { id: proyecto.id, nombre: proyecto.nombre },
      enPapelera,
      puedeSolicitar: admin && !proyecto.estatico,
      esPropietario: esPropietario(login, admin),
      necesarias: APROBACIONES_NECESARIAS,
      solicitud,
    });
  }

  async function leerListado(login) {
    if (!(await esAdmin(login, { env, db: d1 }))) throw new HttpError(403, SIN_PERMISO);
    const ahoraMs = Number(ahora());
    const papelera = await leer(
      async () => {
        const { results } = await d1
          .prepare(
            "SELECT pp.proyecto AS proyecto, r.nombre AS nombre, pp.estado_previo AS estado_previo, pp.enviado_por AS enviado_por, " +
              "pp.enviado AS enviado, pp.via AS via FROM proyectos_papelera pp LEFT JOIN proyectos_registro r ON r.id = pp.proyecto " +
              "WHERE pp.restaurado IS NULL ORDER BY pp.enviado ASC, pp.id ASC",
          )
          .all();
        return (results ?? []).map((f) => ({
          proyecto: f.proyecto,
          nombre: typeof f.nombre === "string" && f.nombre ? f.nombre : f.proyecto,
          estadoPrevio: f.estado_previo,
          enviadoPor: f.enviado_por,
          enviado: Number(f.enviado),
          via: f.via,
        }));
      },
      [],
      false,
    );
    const solicitudes = await leer(
      async () => {
        const { results: filas } = await d1
          .prepare(
            "SELECT id, proyecto, solicitado_por, creado, caduca FROM borrado_solicitudes WHERE estado = 'abierta' AND caduca > ? ORDER BY creado ASC, id ASC",
          )
          .bind(ahoraMs)
          .all();
        if (!filas || filas.length === 0) return [];
        const { results: aprobaciones } = await d1
          .prepare(SQL_APROBACIONES + "s.estado = 'abierta' AND s.caduca > ?" + ORDEN_APROBACIONES)
          .bind(JSON.stringify(adminsDeEnv(env)), ahoraMs)
          .all();
        return filas.map((f) => formarSolicitud(f, (aprobaciones ?? []).filter((a) => Number(a.solicitud) === Number(f.id)), login));
      },
      [],
      false,
    );
    // Como en leerProyecto y en las escrituras: de un proyecto restringido solo se entera quien está en su lista.
    const entra = (x) => canAccess(login, `/${x.proyecto}/`, restringidos);
    return respuesta(200, {
      yo: login,
      esPropietario: esPropietario(login, true),
      necesarias: APROBACIONES_NECESARIAS,
      papelera: papelera.filter(entra),
      solicitudes: solicitudes.filter(entra),
    });
  }

  // ---------- Escrituras ----------

  // Lo que se devuelve al mandar a la papelera. Un proyecto que estaba activo no lanza despliegue: se avisa.
  async function cuerpoPapelera(id, extra = {}) {
    const fila = await filaPapelera(id, true);
    const estadoPrevio = fila?.estado_previo === "activo" ? "activo" : "borrador";
    const sale = estadoPrevio === "activo";
    return { papelera: true, estadoPrevio, saleEnProximoDespliegue: sale, ...(sale ? { mensaje: AVISO_DESPLIEGUE } : {}), ...extra };
  }

  // Vía del propietario: va a la papelera al momento. Si hay una solicitud abierta y vigente, deja su aprobación,
  // la enlaza y la cierra; una caducada queda como caducada. Todo en un solo batch con las condiciones en el SQL.
  async function enviarComoPropietario(id, login, ahoraMs) {
    const res = await d1.batch([
      d1.prepare(SQL_CADUCAR).bind(ahoraMs, id, ahoraMs),
      d1
        .prepare(
          "INSERT INTO borrado_aprobaciones (solicitud, login, creado) " +
            "SELECT s.id, ?, ? FROM borrado_solicitudes s WHERE s.proyecto = ? AND s.estado = 'abierta' AND s.caduca > ? " +
            "AND NOT EXISTS (SELECT 1 FROM proyectos_papelera pp WHERE pp.proyecto = s.proyecto AND pp.restaurado IS NULL) " +
            "ON CONFLICT DO NOTHING",
        )
        .bind(login, ahoraMs, id, ahoraMs),
      d1
        .prepare(
          "INSERT INTO proyectos_papelera (proyecto, estado_previo, enviado_por, enviado, via, solicitud) " +
            "SELECT r.id, r.estado, ?, ?, 'propietario', " +
            "(SELECT s.id FROM borrado_solicitudes s WHERE s.proyecto = r.id AND s.estado = 'abierta' AND s.caduca > ?) " +
            "FROM proyectos_registro r WHERE r.id = ? " +
            "AND NOT EXISTS (SELECT 1 FROM proyectos_papelera pp WHERE pp.proyecto = r.id AND pp.restaurado IS NULL)",
        )
        .bind(login, ahoraMs, ahoraMs, id),
      d1.prepare(SQL_REGISTRO_A_BORRADOR).bind(ahoraMs, id, id, ahoraMs),
      d1.prepare(SQL_EJECUTAR_SOLICITUD).bind(ahoraMs, login, id, id, ahoraMs),
    ]);
    if (cambios(res[2]) === 0) throw new HttpError(409, "El proyecto ya está en la papelera");
    return respuesta(200, await cuerpoPapelera(id));
  }

  async function solicitar(id, login, admin, ahoraMs) {
    if (await filaPapelera(id, true)) throw new HttpError(409, "El proyecto ya está en la papelera");
    if (esPropietario(login, admin)) return enviarComoPropietario(id, login, ahoraMs);

    const abierta = await filaSolicitudAbierta(id, true);
    if (abierta && Number(abierta.caduca) > ahoraMs) throw new HttpError(409, "Ya hay una solicitud abierta para este proyecto");

    let res;
    try {
      res = await d1.batch([
        d1.prepare(SQL_CADUCAR).bind(ahoraMs, id, ahoraMs),
        d1
          .prepare(
            "INSERT INTO borrado_solicitudes (proyecto, solicitado_por, creado, caduca, estado) " +
              "SELECT r.id, ?, ?, ?, 'abierta' FROM proyectos_registro r WHERE r.id = ? " +
              "AND NOT EXISTS (SELECT 1 FROM proyectos_papelera pp WHERE pp.proyecto = r.id AND pp.restaurado IS NULL)",
          )
          .bind(login, ahoraMs, ahoraMs + CADUCIDAD_MS, id),
        // Quien la abre cuenta como la primera aprobación. Si el índice único rechazó la solicitud, el batch entero se deshace.
        d1
          .prepare(
            "INSERT INTO borrado_aprobaciones (solicitud, login, creado) " +
              "SELECT s.id, ?, ? FROM borrado_solicitudes s WHERE s.proyecto = ? AND s.estado = 'abierta' AND s.solicitado_por = ? AND s.creado = ? " +
              "ON CONFLICT DO NOTHING",
          )
          .bind(login, ahoraMs, id, login, ahoraMs),
      ]);
    } catch (e) {
      if (esErrorUnico(e)) throw new HttpError(409, "Ya hay una solicitud abierta para este proyecto");
      throw e;
    }
    if (cambios(res[1]) === 0) throw new HttpError(409, "El proyecto ya está en la papelera");
    return respuesta(201, { papelera: false, solicitud: await solicitudVigente(id, login, ahoraMs, true) });
  }

  // `admin` es el que devolvió exigirAcceso: aquí también llega un editor de todo el proyecto, y PROPIETARIO_PORTAL
  // no da la vía corta a quien no es administrador.
  async function aprobar(id, login, admin, ahoraMs) {
    if (await filaPapelera(id, true)) throw new HttpError(409, "El proyecto ya está en la papelera");
    if (esPropietario(login, admin)) return enviarComoPropietario(id, login, ahoraMs);

    const abierta = await filaSolicitudAbierta(id, true);
    if (!abierta) throw new HttpError(409, "No hay una solicitud abierta para este proyecto");
    if (Number(abierta.caduca) <= ahoraMs) throw new HttpError(409, "La solicitud caducó; hay que abrir una nueva");
    const idSolicitud = Number(abierta.id);
    const loginMin = login.toLowerCase();

    const repetida = await d1
      .prepare("SELECT 1 AS ok FROM borrado_aprobaciones WHERE solicitud = ? AND lower(login) = ?")
      .bind(idSolicitud, loginMin)
      .first();
    if (repetida) throw new HttpError(409, "Ya aprobaste esta solicitud");

    // El conteo va en el SQL del propio batch: la papelera solo recibe la fila si, ya con esta aprobación escrita,
    // hay 3 vigentes. Dos aprobaciones simultáneas no pasan con 2 (cada batch es una transacción) ni duplican la fila.
    let res;
    try {
      res = await d1.batch([
        d1
          .prepare(
            "INSERT INTO borrado_aprobaciones (solicitud, login, creado) " +
              "SELECT s.id, ?, ? FROM borrado_solicitudes s WHERE s.id = ? AND s.proyecto = ? AND s.estado = 'abierta' AND s.caduca > ?",
          )
          .bind(login, ahoraMs, idSolicitud, id, ahoraMs),
        d1
          .prepare(
            "INSERT INTO proyectos_papelera (proyecto, estado_previo, enviado_por, enviado, via, solicitud) " +
              "SELECT r.id, r.estado, ?, ?, 'aprobaciones', s.id FROM proyectos_registro r JOIN borrado_solicitudes s ON s.proyecto = r.id " +
              "WHERE s.id = ? AND r.id = ? AND s.estado = 'abierta' AND s.caduca > ? " +
              "AND EXISTS (SELECT 1 FROM borrado_aprobaciones m WHERE m.solicitud = s.id AND lower(m.login) = ? AND m.creado = ?) " +
              "AND NOT EXISTS (SELECT 1 FROM proyectos_papelera pp WHERE pp.proyecto = r.id AND pp.restaurado IS NULL) " +
              "AND (SELECT count(*) FROM borrado_aprobaciones a WHERE a.solicitud = s.id AND " +
              VIGENTE +
              ") >= ?",
          )
          .bind(login, ahoraMs, idSolicitud, id, ahoraMs, loginMin, ahoraMs, JSON.stringify(adminsDeEnv(env)), APROBACIONES_NECESARIAS),
        d1.prepare(SQL_REGISTRO_A_BORRADOR).bind(ahoraMs, id, id, ahoraMs),
        d1.prepare(SQL_EJECUTAR_SOLICITUD).bind(ahoraMs, login, id, id, ahoraMs),
      ]);
    } catch (e) {
      if (esErrorUnico(e)) throw new HttpError(409, "Ya aprobaste esta solicitud");
      throw e;
    }
    if (cambios(res[0]) === 0) throw new HttpError(409, "No hay una solicitud abierta para este proyecto");
    const solicitud = await detalleSolicitud(idSolicitud, login, true);
    if (cambios(res[1]) === 0) return respuesta(200, { papelera: false, solicitud });
    return respuesta(200, await cuerpoPapelera(id, { solicitud }));
  }

  async function cancelar(id, login, admin, ahoraMs) {
    const abierta = await filaSolicitudAbierta(id, true);
    const vigente = abierta && Number(abierta.caduca) > ahoraMs ? abierta : null;
    const laAbrio = Boolean(vigente) && String(vigente.solicitado_por).toLowerCase() === login.toLowerCase();
    if (!admin && !laAbrio) throw new HttpError(403, SIN_PERMISO);
    if (!vigente) throw new HttpError(409, "No hay una solicitud abierta para este proyecto");
    const res = await d1
      .prepare("UPDATE borrado_solicitudes SET estado = 'cancelada', cerrado = ?, cerrado_por = ? WHERE id = ? AND estado = 'abierta'")
      .bind(ahoraMs, login, Number(vigente.id))
      .run();
    if (cambios(res) === 0) throw new HttpError(409, "No hay una solicitud abierta para este proyecto");
    return respuesta(200, { ok: true });
  }

  // Restaurar deja el proyecto como borrador, aunque antes estuviera activo: publicarlo otra vez es una decisión aparte.
  async function restaurar(id, login, ahoraMs) {
    const fila = await filaPapelera(id, true);
    if (!fila) throw new HttpError(409, "El proyecto no está en la papelera");
    const res = await d1.batch([
      // Va antes de marcar la fila y solo si sigue sin restaurar: dentro del batch (una transacción) eso equivale a
      // «este batch es el que la restaura». Otro restaurar en carrera, aunque sea del mismo login y en el mismo
      // milisegundo, ya no la encuentra pendiente y no degrada un proyecto reactivado.
      d1
        .prepare(
          "UPDATE proyectos_registro SET estado = 'borrador', actualizado = ? WHERE id = ? AND estado = 'activo' " +
            "AND EXISTS (SELECT 1 FROM proyectos_papelera pp WHERE pp.proyecto = ? AND pp.restaurado IS NULL)",
        )
        .bind(ahoraMs, id, id),
      d1
        .prepare("UPDATE proyectos_papelera SET restaurado = ?, restaurado_por = ? WHERE proyecto = ? AND restaurado IS NULL")
        .bind(ahoraMs, login, id),
    ]);
    if (cambios(res[1]) === 0) throw new HttpError(409, "El proyecto no está en la papelera");
    return respuesta(200, { ok: true, proyecto: { id, estado: "borrador" } });
  }

  async function escribir(request, login) {
    exigirEscritura(request);
    const body = await leerCuerpo(request, MAX_BODY);
    const { admin, id } = await exigirAcceso(login, body.proyecto);
    const accion = body.accion;
    if (typeof accion !== "string" || !ACCIONES.has(accion)) throw new HttpError(400, "Acción desconocida");
    if ((accion === "solicitar" || accion === "restaurar") && !admin) throw new HttpError(403, SIN_PERMISO);

    await limitar(almacen, "borrado", login);

    // El identificador tecleado lo comprueba el servidor: cadena idéntica al id, sin recortar ni cambiar mayúsculas.
    if ((accion === "solicitar" || accion === "aprobar") && body.confirmacion !== id) {
      throw new HttpError(400, "Escribe el identificador exacto del proyecto para confirmar");
    }

    await proyectoDelRegistro(id, { paraEscribir: true });
    const ahoraMs = Number(ahora());
    if (accion === "solicitar") return solicitar(id, login, admin, ahoraMs);
    if (accion === "aprobar") return aprobar(id, login, admin, ahoraMs);
    if (accion === "cancelar") return cancelar(id, login, admin, ahoraMs);
    return restaurar(id, login, ahoraMs);
  }

  async function atender(request) {
    if (!METODOS.includes(request.method)) throw new HttpError(405, "Método no permitido", { allow: METODOS.join(", ") });

    // Solo la cookie de sesión: cualquier credencial Bearer (también un token de subida) queda fuera, y se
    // rechaza antes de leer el cuerpo.
    if (/^\s*bearer(\s|$)/i.test(request.headers.get("authorization") || "")) throw new HttpError(403, "Esta ruta solo admite la sesión del navegador");
    const login = await exigirSesion(request, env);
    if (validadaConBearer(request)) throw new HttpError(403, "Esta ruta solo admite la sesión del navegador");
    if (!d1 || !almacen) throw new HttpError(503, "Papelera de proyectos no configurada");

    if (request.method === "GET") {
      const proyecto = new URL(request.url).searchParams.get("proyecto");
      return proyecto === null ? leerListado(login) : leerProyecto(login, proyecto);
    }
    return escribir(request, login);
  }

  return async function handler(request) {
    try {
      return await atender(request);
    } catch (e) {
      if (e instanceof HttpError) return respuesta(e.status, { error: e.message, ...e.extra }, e.headers);
      return respuesta(503, { error: "Papelera de proyectos no disponible" });
    }
  };
}
