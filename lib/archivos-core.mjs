// Lógica de la API de archivos de hardware sobre R2 (subida directa al Worker) y D1.
// Los metadatos viven en hw:arch:<proyecto> (id → JSON); la clave del objeto (campo blobUrl, por compatibilidad con los datos
// ya guardados) nunca sale al cliente: los archivos se sirven por un proxy autenticado. El almacén y el almacén de objetos se
// inyectan: blob = { subir(clave, cuerpo, opts), leer(clave), borrar(clave) }. Sin ellos la API responde 503.
import { extension, sanearNombre, TIPOS, claveArchivos, claveBorrados } from "./archivos-nombre.mjs";
import { canAccess } from "../access.config.js";
import { TIPOS_SUBIDA, VENTANA_CONTENIDO, tipoPorContenido } from "./contenido-subida.mjs";
import { pasoPuerta } from "./dispositivos-core.mjs";
import { HttpError, respuesta, leerCuerpo, exigirSesion, exigirEscritura, exigirMismoOrigen, limitar } from "./api-comun.mjs";
import { esEditor } from "./roles-core.mjs";
import { CLAVE_PUBLICACION, consultaSoftware } from "./archivos-software.mjs";

export { sanearNombre, TIPOS };

const MAX_BODY = 64 * 1024;
// Archivos por minuto y persona, aparte de las 10 escrituras de páginas: una tanda de fotos no se corta a la mitad.
export const MAX_SUBIDAS = 60;
// Espacio que puede ocupar un proyecto entero. R2 no pone freno por sí solo.
export const MAX_PROYECTO_BYTES = 2 * 1024 ** 3;
// Un archivo recién subido puede estar en un borrador que aún no llega al servidor: no se ofrece como «sin usar».
export const DIAS_RECIENTE = 7;
const ID_PROYECTO = /^[A-Za-z0-9_-]+$/;
const DISCIPLINA = /^[a-z0-9-]{1,30}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PREFIJO_UUID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-(.*)$/is;

const esUuid = (v) => typeof v === "string" && UUID.test(v);
const parsear = (texto) => {
  try {
    const v = JSON.parse(texto);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
};

const octetStream = (request) => /^application\/octet-stream\s*(;|$)/i.test(request.headers.get("content-type") || "");

// KEYS: hash de archivos, set de borrados. ARGV: id, meta, tamaño, tope del proyecto. Devuelve 1 si lo guardó, 0 si el id ya se
// usó y -1 si no cabe: el espacio se cuenta al guardar, así que dos subidas a la vez no pueden pasar del tope.
export const INSERTAR_SI_CABE =
  "if redis.call('sismember', KEYS[2], ARGV[1]) == 1 or redis.call('hexists', KEYS[1], ARGV[1]) == 1 then return 0 end " +
  "local t = tonumber(ARGV[3]) for _, v in ipairs(redis.call('hvals', KEYS[1])) do t = t + (tonumber(cjson.decode(v).tamano) or 0) end " +
  "if t > tonumber(ARGV[4]) then return -1 end return redis.call('hset', KEYS[1], ARGV[1], ARGV[2])";

// ¿El texto de la columna trae el id? También en mayúsculas (los bloques ```pdf, ```kicad… lo aceptan así) y escrito de las otras
// formas que abren el mismo archivo: %33, &#51;, &#x33; y «\-». Solo se decodifican los textos que traen alguna. Quitar de más
// (los «;» y las barras) no importa: ante la duda, el archivo cuenta como usado.
const conCodigos = (col) => `(${col} GLOB '*%[2346][0-9a-fA-F]*' OR ${col} GLOB '*&#*' OR ${col} GLOB '*&percnt*' OR ${col} GLOB '*&Tab;*' OR ${col} GLOB '*&NewLine;*' OR ${col} GLOB '*\\-*')`;
const CAMBIOS_ID = [
  ["\\", ""],
  // Markdown admite hasta 7 cifras (&#0000051;): 4 + 2 + 1 quita todos los ceros que caben.
  ["&#x0000", "&#x"], ["&#x00", "&#x"], ["&#x0", "&#x"], ["&#0000", "&#"], ["&#00", "&#"], ["&#0", "&#"],
  // El navegador quita de una dirección los tabuladores y los saltos de línea. Antes que los «;»: «&#9;3» no es «&#93».
  ...["&tab;", "&newline;", "&#9;", "&#10;", "&#13;", "&#x9;", "&#xa;", "&#xd;"].map((c) => [c, ""]),
  [";", ""],
  ["&percnt", "%"], ["&#37", "%"], ["&#x25", "%"], ["&#x", "%"],
  ...[..."0123456789abcdefABCDEF-"].flatMap((c) => [[`&#${c.charCodeAt(0)}`, c.toLowerCase()], [`%${c.charCodeAt(0).toString(16)}`, c.toLowerCase()]]),
];
const sinCodigos = (col) => CAMBIOS_ID.reduce((sql, [escrito, c]) => `replace(${sql}, '${escrito}', '${c}')`, `lower(${col})`);
const trae = (col, id) => `(instr(lower(${col}), lower(${id})) > 0 OR (${conCodigos(col)} AND instr(${sinCodigos(col)}, lower(${id})) > 0))`;

export function crearHandler({ env = {}, redis, blob, proyectos = [], ahora = Date.now, enlazadosSoftware = async () => null, restringidos } = {}) {
  const almacen = redis ?? null;
  const nube = blob ?? null;
  const iso = () => new Date(ahora()).toISOString();
  const kArch = claveArchivos;
  const kBorrados = claveBorrados;

  async function resolverProyectos() {
    const lista = typeof proyectos === "function" ? await proyectos(env) : proyectos;
    return Array.isArray(lista) ? lista : [];
  }

  function disciplinaDe(proyecto, disciplina, listaProyectos) {
    const p = listaProyectos.find((x) => x && x.id === proyecto);
    const d = p?.disciplinas && typeof disciplina === "string" && Object.hasOwn(p.disciplinas, disciplina) ? p.disciplinas[disciplina] : null;
    return d;
  }

  // Proyecto con formato válido, existente y accesible para el login (el 403 va antes de revelar si existe).
  async function proyectoAccesible(proyecto, login) {
    if (typeof proyecto !== "string" || !ID_PROYECTO.test(proyecto)) throw new HttpError(400, "Proyecto inválido");
    if (!canAccess(login, `/${proyecto}/`, restringidos)) throw new HttpError(403, "Sin acceso a este proyecto");
    const listaProyectos = await resolverProyectos();
    if (!listaProyectos.some((p) => p && p.id === proyecto)) throw new HttpError(404, "Proyecto no encontrado");
    return listaProyectos;
  }

  // Archivos del proyecto: [id, meta][].
  async function leerMetas(proyecto) {
    const [flat] = await almacen.exec([["HGETALL", kArch(proyecto)]]);
    const metas = [];
    for (let i = 0; Array.isArray(flat) && i + 1 < flat.length; i += 2) {
      const m = parsear(flat[i + 1]);
      if (m) metas.push([flat[i], m]);
    }
    return metas;
  }
  const ocupado = (metas) => metas.reduce((t, [, m]) => t + (Number(m.tamano) > 0 ? Number(m.tamano) : 0), 0);
  const esReciente = (m) => !(Date.parse(m.fecha) <= ahora() - DIAS_RECIENTE * 864e5);

  function exigirD1() {
    if (!env?.DB || typeof env.DB.prepare !== "function") throw new HttpError(503, "Archivos no disponibles");
    return env.DB;
  }

  // Ids del proyecto que ninguna página publicada menciona, sea del proyecto que sea.
  async function idsSinPagina(proyecto) {
    const { results } = await exigirD1()
      .prepare(
        // Los textos se preparan una vez, no una por archivo.
        "WITH pag AS MATERIALIZED (SELECT v FROM hash WHERE k >= 'hw:pag:' AND k < 'hw:pag;' AND campo = 'md'), " +
          `txt AS MATERIALIZED (SELECT lower(v) AS v FROM pag UNION ALL SELECT ${sinCodigos("v")} FROM pag WHERE ${conCodigos("v")}) ` +
          "SELECT a.campo AS id FROM hash a WHERE a.k = ? AND NOT EXISTS (SELECT 1 FROM txt WHERE instr(txt.v, lower(a.campo)) > 0)",
      )
      .bind(kArch(proyecto))
      .all();
    return new Set(results.map((f) => f.id));
  }

  // Claves donde aparece un id (?2), sin contar su propio registro (?1). Mira todo el almacén: ante un sitio que este código no
  // conozca, el archivo cuenta como usado.
  const USOS =
    `SELECT k FROM hash WHERE NOT (k = ?1 AND campo = ?2) AND ${trae("v", "?2")} UNION SELECT k FROM lista WHERE ${trae("v", "?2")} ` +
    `UNION SELECT k FROM claves WHERE v IS NOT NULL AND ${trae("v", "?2")}`;

  // «pagina», «historial» (versiones anteriores, papelera o cualquier otro dato guardado) o null.
  async function usoDe(proyecto, id) {
    const { results } = await exigirD1().prepare(USOS).bind(kArch(proyecto), id).all();
    if (results.some((f) => f.k.startsWith("hw:pag:"))) return "pagina";
    return results.length ? "historial" : null;
  }

  // Quita el registro solo si sigue sin uso, en la misma sentencia: una página publicada entre la consulta y el borrado lo
  // conserva. Con `historial`, solo cuentan las páginas. false si no lo quitó. La wiki de Software no está en D1: se mira aquí otra
  // vez y, si alguien pide publicarla antes de borrar, tampoco se quita.
  async function quitarSiLibre(proyecto, id, historial) {
    // La consulta va en el FROM: repetirla en el WHERE pasa del límite de D1 (expresiones de 100 niveles).
    const db = exigirD1();
    const archivos = kArch(proyecto), borrados = kBorrados(proyecto);
    const leerPedida = async () => (await almacen.exec([["GET", CLAVE_PUBLICACION]]))[0];
    const sinComprobar = () => new HttpError(409, "No se puede comprobar la wiki de Software", undefined, { codigo: "sin-comprobar" });
    const pedida = await leerPedida();
    const enSoftware = consultaSoftware(await enlazadosSoftware(), pedida);
    if (!enSoftware) throw sinComprobar();
    if (enSoftware(id)) throw new HttpError(409, "El archivo está en uso", undefined, { codigo: "software" });
    const [, retirada] = await db.batch([
      db.prepare("INSERT INTO claves(k,tipo) VALUES (?,'set') ON CONFLICT(k) DO NOTHING").bind(borrados),
      db.prepare(`DELETE FROM hash WHERE k = ?1 AND campo = ?2 AND NOT EXISTS (SELECT 1 FROM (${USOS}) u${historial ? " WHERE u.k >= 'hw:pag:' AND u.k < 'hw:pag;'" : ""}) AND (SELECT v FROM claves WHERE k = ?3) IS ?4 RETURNING campo`).bind(archivos, id, CLAVE_PUBLICACION, pedida),
      // Solo si el registro ya no está: si una página lo usa, sigue ahí y el id no se retira.
      db.prepare("INSERT OR IGNORE INTO conjunto(k,m) SELECT ?1,?2 WHERE NOT EXISTS (SELECT 1 FROM hash WHERE k = ?3 AND campo = ?2)").bind(borrados, id, archivos),
      db.prepare("DELETE FROM claves WHERE k=? AND tipo='hash' AND NOT EXISTS (SELECT 1 FROM hash WHERE k=?)").bind(archivos, archivos),
      db.prepare("DELETE FROM claves WHERE k=? AND tipo='set' AND NOT EXISTS (SELECT 1 FROM conjunto WHERE k=?)").bind(borrados, borrados),
    ]);
    if (retirada.results.length === 1) return true;
    if ((await leerPedida()) !== pedida) throw sinComprobar();
    return false;
  }

  // Función que dice si la wiki de Software usa un id, o null si ahora no se puede saber (lib/archivos-software.mjs).
  async function usoEnSoftware() {
    const [pedida] = await almacen.exec([["GET", CLAVE_PUBLICACION]]);
    return consultaSoftware(await enlazadosSoftware(), pedida);
  }

  async function leerMeta(proyecto, id) {
    const [crudo] = await almacen.exec([["HGET", kArch(proyecto), id]]);
    return typeof crudo === "string" ? parsear(crudo) : null;
  }

  // ----- Subida directa: cuerpo binario. Nada llega al almacén hasta pasar todas las validaciones. -----
  async function subirDirecta(request, login) {
    if (!octetStream(request)) throw new HttpError(415, "Se requiere application/octet-stream");
    exigirMismoOrigen(request);
    const q = new URL(request.url).searchParams;
    const proyecto = q.get("proyecto");
    const listaProyectos = await proyectoAccesible(proyecto, login);
    const disciplina = q.get("disciplina");
    const conf = disciplinaDe(proyecto, disciplina, listaProyectos);
    if (!conf) throw new HttpError(404, "Proyecto o disciplina no encontrados");
    const exigirEditor = async (lista) => {
      if (!(await esEditor(login, proyecto, disciplina, { env, db: env?.DB, proyectos: lista }))) throw new HttpError(403, "Solo los editores pueden subir archivos");
    };
    await exigirEditor(listaProyectos);
    const id = q.get("id");
    if (!esUuid(id)) throw new HttpError(400, "Id inválido");
    const crudoNombre = q.get("nombre");
    if (typeof crudoNombre !== "string") throw new HttpError(400, "Nombre inválido");
    const nombre = sanearNombre(crudoNombre);
    const ext = extension(nombre);
    // Token de subida (alcance limitado): solo cuatro tipos y el contenido tiene que cuadrar. Va antes de tocar R2 y de limitar.
    const conToken = pasoPuerta(request);
    if (conToken && !TIPOS_SUBIDA.includes(ext)) {
      throw new HttpError(400, "Tipo de archivo no permitido con este token", undefined, { codigo: "tipo" });
    }
    if (!ext || !Object.hasOwn(TIPOS, ext)) throw new HttpError(400, "Tipo de archivo no permitido");
    const t = TIPOS[ext];
    const declarado = request.headers.get("content-length");
    if (declarado === null || declarado === "") throw new HttpError(411, "Se requiere Content-Length");
    if (!/^\d+$/.test(declarado)) throw new HttpError(400, "Tamaño inválido");
    const longitud = Number(declarado);
    if (!Number.isSafeInteger(longitud) || longitud < 1) throw new HttpError(400, "Tamaño inválido");
    if (longitud > t.max) throw new HttpError(413, "Archivo demasiado grande");
    if (!request.body) throw new HttpError(400, "Cuerpo vacío");

    const [existe, borrado] = await almacen.exec([["HEXISTS", kArch(proyecto), id], ["SISMEMBER", kBorrados(proyecto), id]]);
    if (Number(existe) === 1 || Number(borrado) === 1) throw new HttpError(409, "Ese id de archivo ya existe");
    await limitar(almacen, "hw-archivos", login, { limite: MAX_SUBIDAS, aviso: "Demasiados archivos seguidos" });
    const sinEspacio = () => new HttpError(507, "El proyecto llegó a su tope de archivos", undefined, { codigo: "espacio" });
    if (ocupado(await leerMetas(proyecto)) + longitud > MAX_PROYECTO_BYTES) throw sinEspacio(); // antes de subir nada; se repite al guardar

    // Clave única por intento: dos subidas concurrentes del mismo id nunca comparten objeto, y el perdedor solo borra el suyo.
    const clave = `hw/${proyecto}/${disciplina}/${id}-${crypto.randomUUID()}-${nombre}`;
    let total = 0;
    // Con token de subida: junta la cabeza (hasta VENTANA_CONTENIDO bytes, aunque llegue en trozos) y comprueba el tipo
    // antes de que termine la subida; si no cuadra, el error hace que el catch borre el objeto.
    const cabeza = [];
    let enCabeza = 0;
    let revisado = !conToken;
    // Anotación del rechazo por contenido: en workerd el error lanzado dentro del stream no llega con su identidad al catch.
    let rechazoContenido = false;
    const errorContenido = () => new HttpError(400, "El contenido no corresponde al tipo de archivo", undefined, { codigo: "contenido" });
    const revisar = () => {
      revisado = true;
      const bytes = new Uint8Array(enCabeza);
      let p = 0;
      for (const c of cabeza) {
        bytes.set(c, p);
        p += c.byteLength;
      }
      cabeza.length = 0;
      if (tipoPorContenido(bytes) !== ext) {
        rechazoContenido = true;
        throw errorContenido();
      }
    };
    const contador = new TransformStream({
      transform(trozo, ctl) {
        total += trozo.byteLength;
        if (total > longitud) {
          ctl.error(new HttpError(400, "El cuerpo supera el Content-Length declarado"));
          return;
        }
        if (!revisado) {
          const toma = trozo.subarray(0, VENTANA_CONTENIDO - enCabeza);
          cabeza.push(toma);
          enCabeza += toma.byteLength;
          if (enCabeza >= VENTANA_CONTENIDO) revisar();
        }
        ctl.enqueue(trozo);
      },
      flush() {
        if (!revisado) revisar();
      },
    });
    try {
      await nube.subir(clave, request.body.pipeThrough(contador), { longitud, contentType: t.mime });
      if (rechazoContenido) throw errorContenido();
      if (total !== longitud) throw new HttpError(400, "El cuerpo no coincide con el Content-Length declarado");
    } catch (e) {
      await nube.borrar(clave).catch(() => {});
      if (rechazoContenido) throw errorContenido();
      if (e instanceof HttpError) throw e;
      throw new HttpError(400, "Cuerpo inválido");
    }
    // Una subida puede durar minutos: si entretanto la persona dejó de ser editora o el proyecto se retiró, no se guarda.
    try {
      const ahoraProyectos = await proyectoAccesible(proyecto, login);
      if (!disciplinaDe(proyecto, disciplina, ahoraProyectos)) throw new HttpError(404, "Proyecto o disciplina no encontrados");
      await exigirEditor(ahoraProyectos);
    } catch (e) {
      await nube.borrar(clave).catch(() => {});
      throw e;
    }
    const meta = { nombre, tipo: ext, tamano: longitud, blobUrl: clave, subidoPor: login, fecha: iso(), disciplina };
    let insertado;
    try {
      [insertado] = await almacen.exec([["EVAL", INSERTAR_SI_CABE, 2, kArch(proyecto), kBorrados(proyecto), id, JSON.stringify(meta), longitud, MAX_PROYECTO_BYTES]]);
    } catch (e) {
      // El EVAL pudo aplicarse aunque la respuesta se perdiera: solo se borra el objeto si se sabe que el meta no lo referencia.
      // Trade-off: si el EVAL se aplica después de este HGET, el meta puede acabar apuntando a un objeto ya borrado;
      // se autorrepara al hacer DELETE del archivo.
      let actual;
      try {
        [actual] = await almacen.exec([["HGET", kArch(proyecto), id]]);
      } catch {
        // No se puede comprobar: se conserva el objeto (un huérfano es preferible a perder datos).
        throw new HttpError(503, "No se pudo confirmar la subida; inténtalo de nuevo");
      }
      if (parsear(actual)?.blobUrl === clave) return respuesta(201, { id, nombre, tipo: ext });
      await nube.borrar(clave).catch(() => {});
      throw e;
    }
    if (Number(insertado) !== 1) {
      await nube.borrar(clave).catch(() => {});
      if (Number(insertado) === -1) throw sinEspacio();
      throw new HttpError(409, "Ese id de archivo ya existe");
    }
    return respuesta(201, { id, nombre, tipo: ext });
  }

  async function atender(request) {
    const metodo = request.method;
    if (!["GET", "POST", "DELETE"].includes(metodo)) throw new HttpError(405, "Método no permitido", { allow: "GET, POST, DELETE" });
    if (!almacen || !nube) {
      // Sin configuración no hay nada que servir; igualmente se exige sesión válida.
      await exigirSesion(request, env);
      throw new HttpError(503, "Archivos no configurados");
    }

    if (metodo === "POST") {
      const login = await exigirSesion(request, env);
      return await subirDirecta(request, login);
    }

    const login = await exigirSesion(request, env);
    const url = new URL(request.url);

    if (metodo === "GET") {
      const q = url.searchParams;
      if (q.get("capacidades") === "1") return respuesta(200, { subida: "directa" });
      const proyecto = q.get("proyecto");
      const listaProyectos = await proyectoAccesible(proyecto, login);
      if (q.get("lista") === "1") {
        const disciplina = q.get("disciplina");
        if (disciplina !== null && !DISCIPLINA.test(disciplina)) throw new HttpError(400, "Disciplina inválida");
        // `sinusar=1`: solo los que ninguna página menciona, sin los recién subidos. Para editores de esa disciplina.
        const sinUsar = q.get("sinusar") === "1";
        if (sinUsar && (disciplina === null || !(await esEditor(login, proyecto, disciplina, { env, db: env?.DB, proyectos: listaProyectos })))) {
          throw new HttpError(403, "Solo los editores pueden ver los archivos sin usar");
        }
        const metas = await leerMetas(proyecto);
        const libres = sinUsar ? await idsSinPagina(proyecto) : null;
        const enSoftware = sinUsar ? await usoEnSoftware() : null;
        const archivos = [];
        for (const [id, m] of metas) {
          if (disciplina !== null && m.disciplina !== disciplina) continue;
          if (libres && (!libres.has(id) || esReciente(m) || !enSoftware || enSoftware(id))) continue;
          archivos.push({ id, nombre: m.nombre, tipo: m.tipo, tamano: m.tamano, subidoPor: m.subidoPor, fecha: m.fecha, disciplina: m.disciplina });
        }
        archivos.sort((a, b) => (String(a.fecha) < String(b.fecha) ? 1 : String(a.fecha) > String(b.fecha) ? -1 : 0));
        return respuesta(200, { archivos, ...(sinUsar && { ocupado: ocupado(metas), tope: MAX_PROYECTO_BYTES, dias: DIAS_RECIENTE, sinComprobar: !enSoftware }) });
      }
      const id = q.get("id");
      if (!esUuid(id)) throw new HttpError(400, "Id inválido");
      const meta = await leerMeta(proyecto, id);
      const t = meta && Object.hasOwn(TIPOS, meta.tipo) ? TIPOS[meta.tipo] : null;
      if (!meta || !t || typeof meta.blobUrl !== "string") throw new HttpError(404, "Archivo no encontrado");
      const obj = await nube.leer(meta.blobUrl);
      if (!obj || !obj.stream) throw new HttpError(404, "Archivo no encontrado");
      const nombre = sanearNombre(meta.nombre);
      const headers = {
        "content-type": t.mime,
        "x-content-type-options": "nosniff",
        "content-disposition": `${t.inline ? "inline" : "attachment"}; filename="${nombre}"; filename*=UTF-8''${encodeURIComponent(nombre)}`,
        "cache-control": "no-store",
      };
      if (meta.tipo === "svg") headers["content-security-policy"] = "sandbox; default-src 'none'; style-src 'unsafe-inline'";
      // Solo el PDF se puede enmarcar, y solo desde el mismo origen (visor <iframe> de D1a). Sin sandbox: el visor de Chrome no funciona con él.
      if (meta.tipo === "pdf") {
        headers["content-security-policy"] = "frame-ancestors 'self'";
        headers["x-frame-options"] = "SAMEORIGIN";
      }
      if (Number.isInteger(obj.size) && obj.size >= 0) headers["content-length"] = String(obj.size);
      return new Response(obj.stream, { status: 200, headers });
    }

    // DELETE
    exigirEscritura(request);
    const body = await leerCuerpo(request, MAX_BODY);
    const listaProyectos = await proyectoAccesible(body.proyecto, login);
    if (!esUuid(body.id)) throw new HttpError(400, "Id inválido");
    const meta = await leerMeta(body.proyecto, body.id);
    if (!meta || typeof meta.blobUrl !== "string") throw new HttpError(404, "Archivo no encontrado");
    if (!disciplinaDe(body.proyecto, meta.disciplina, listaProyectos) || !(await esEditor(login, body.proyecto, meta.disciplina, { env, db: env?.DB, proyectos: listaProyectos }))) {
      throw new HttpError(403, "Solo los editores pueden borrar archivos");
    }
    await limitar(almacen, "hw", login);
    // `sinUsar`: borrar solo si nadie lo usa. En una página publicada, también de Software, nunca; en versiones anteriores o en
    // la papelera, solo si la persona ya lo vio y lo confirma con `historial`.
    if (body.sinUsar === true) {
      if (esReciente(meta)) throw new HttpError(409, "El archivo es reciente", undefined, { codigo: "reciente" });
      const uso = await usoDe(body.proyecto, body.id);
      if (uso !== "pagina") {
        const enSoftware = await usoEnSoftware();
        if (!enSoftware) throw new HttpError(409, "No se puede comprobar la wiki de Software", undefined, { codigo: "sin-comprobar" });
        if (enSoftware(body.id)) throw new HttpError(409, "El archivo está en uso", undefined, { codigo: "software" });
      }
      if (uso === "pagina" || (uso === "historial" && body.historial !== true)) throw new HttpError(409, "El archivo está en uso", undefined, { codigo: uso });
      if (!(await quitarSiLibre(body.proyecto, body.id, body.historial === true))) throw new HttpError(409, "El archivo está en uso", undefined, { codigo: "pagina" });
    } else {
      await almacen.exec([["SADD", kBorrados(body.proyecto), body.id], ["HDEL", kArch(body.proyecto), body.id]]);
    }
    // Si falla R2, el objeto queda privado y la marca impide reutilizar el id.
    await nube.borrar(meta.blobUrl);
    return respuesta(200, { ok: true });
  }

  return async function handler(request) {
    try {
      return await atender(request);
    } catch (e) {
      if (e instanceof HttpError) return respuesta(e.status, { error: e.message, ...e.extra }, e.headers);
      return respuesta(503, { error: "Archivos no disponibles" });
    }
  };
}
