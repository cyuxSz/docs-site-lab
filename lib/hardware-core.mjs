// Lógica de la API de documentación de hardware (Electrónica y Mecánica) sobre D1. Páginas Markdown con
// versiones, revisiones y papelera. El almacén se inyecta: { exec(cmds) → results[] }; sin él, 503.
import { canAccess } from "../access.config.js";
import { HttpError, respuesta, leerCuerpo, exigirSesion, exigirEscritura, limitar, LEASE_S } from "./api-comun.mjs";
import { pasoPuerta } from "./dispositivos-core.mjs";
import { cuerpoPermitidoConSubida, ERROR_ALCANCE, CODIGO_ALCANCE } from "./alcance-subida.mjs";
import { claveArchivos, claveBorrados, idsEnTexto } from "./archivos-nombre.mjs";
import { enlazaA } from "./enlaces-hardware.mjs";
import { consultarIndice, escriturasIndice } from "./indice-hardware.mjs";
import { buscarHardware, MAX_BUSQUEDAS, MAX_PAGINAS, terminosDeConsulta } from "./buscar-hardware.mjs";
import { editoresDeArea, esEditor, resolverProyectos } from "./roles-core.mjs";
import { esPlantillaPagina, mdDePlantilla } from "./plantillas-pagina.mjs";
import { ESTADO_INICIAL, esEstadoAuditoria } from "../tools/auditoria.mjs";
import { insertarBloque } from "../src/lib/diagramas.ts";
import { esSeccion } from "../src/lib/secciones-hardware.ts";
import { localizarBloques, piezasDe, reemplazarDiagrama } from "../src/lib/bloques-md.ts";

const MAX_BODY = 256 * 1024;
const MAX_MD = 200 * 1024;
const MAX_TITULO = 120;
const MAX_REVISIONES = 50;
const TRAMO_REVISIONES = 5;
const TRAMO_PIEZAS = 20;
const MAX_MENCIONADAS = 60; // consultas de «Mencionada en» por minuto y persona: hay una por página abierta
// Tope de bytes de revisiones en la entrada de la papelera (mantiene el EVAL de fencing bajo el límite de tamaño de una sentencia de D1).
export const PRESUPUESTO_PAPELERA_BYTES = 256 * 1024;
const ID_PROYECTO = /^[A-Za-z0-9_-]+$/;
const DISCIPLINA = /^[a-z0-9-]{1,30}$/;
const SLUG = /^[a-z0-9-]{1,60}$/;
const ID_PAPELERA = /^[a-z0-9-]{1,60}:\d{1,16}$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const UUID_MIN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const METODOS = ["GET", "POST", "PUT", "DELETE"];

const plano = (flat) => {
  const o = {};
  if (Array.isArray(flat)) for (let i = 0; i + 1 < flat.length; i += 2) o[flat[i]] = flat[i + 1];
  return o;
};
const parsear = (texto) => {
  try {
    const v = JSON.parse(texto);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
};
const claveIndice = (proyecto, disciplina) => `hw:${proyecto}:${disciplina}:indice`;
const clavePagina = (proyecto, disciplina, slug) => `hw:pag:${proyecto}:${disciplina}:${slug}`;
function paginasDeIndice(crudo) {
  const v = typeof crudo === "string" ? parsear(crudo) : null;
  return Array.isArray(v) ? v.filter((p) => p && typeof p.slug === "string").map((p) => ({ slug: p.slug, titulo: String(p.titulo ?? ""), ...(typeof p.seccion === "string" && { seccion: p.seccion }) })) : [];
}
const entero = (v, min) => Number.isInteger(v) && v >= min;

function validarSlug(v) {
  if (typeof v !== "string" || !SLUG.test(v)) throw new HttpError(400, "Slug inválido");
  return v;
}
function validarTitulo(v) {
  const invalido = (motivo) => new HttpError(400, `Título inválido: ${motivo}`, undefined, { codigo: "titulo" });
  if (typeof v !== "string") throw invalido("tiene que ser un texto");
  const t = v.trim();
  if (t.length < 1) throw invalido("escribe un título");
  if (t.length > MAX_TITULO) throw invalido(`máximo ${MAX_TITULO} caracteres`);
  if (CONTROL.test(t)) throw invalido("no puede llevar saltos de línea ni caracteres de control");
  return t;
}
function validarMd(v) {
  if (typeof v !== "string") throw new HttpError(400, "md inválido");
  if (Buffer.byteLength(v, "utf8") > MAX_MD) throw new HttpError(413, "Contenido demasiado grande");
  return v;
}

export function crearHandler({ env = {}, redis, proyectos = [], plantillas = {}, ahora = Date.now, restringidos } = {}) {
  const almacen = redis ?? null;
  const exec = async (...cmds) => almacen.exec(cmds);

  const publica = (slug, p) => ({
    slug,
    titulo: p.titulo,
    md: p.md,
    autor: p.autor,
    actualizado: p.actualizado,
    version: Number(p.version),
  });

  // Candado SET NX EX LEASE_S con token de dueño; se libera solo si sigue siendo nuestro (compare-and-del), para no
  // borrar el candado de otro si el lease expiró mientras fn corría.
  const LIBERAR = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";
  // Fencing: las escrituras finales van en un único EVAL que comprueba que seguimos siendo dueños de TODOS los
  // candados tomados (slug e índice) y solo entonces ejecuta los comandos (codificados en ARGV sin cjson:
  // n comandos y, por cada uno, su número de argumentos seguido de los argumentos).
  const FENCING =
    "for i=1,#KEYS do if redis.call('get', KEYS[i]) ~= ARGV[i] then return 'FENCED' end end " +
    "local p=#KEYS+1 local n=tonumber(ARGV[p]) p=p+1 " +
    "for c=1,n do local k=tonumber(ARGV[p]) p=p+1 local a={} for j=1,k do a[j]=ARGV[p] p=p+1 end redis.call(unpack(a)) end " +
    "return 'APLICADO'";
  async function atender(request) {
    // Las tenencias son estado de PETICIÓN (el handler se memoiza y atiende peticiones concurrentes): cada una comprueba
    // solo sus candados en el fencing.
    const tenencias = [];
    async function conCandado(clave, fn) {
      const dueno = crypto.randomUUID();
      const [ok] = await exec(["SET", clave, dueno, "NX", "EX", LEASE_S]);
      if (ok !== "OK") throw new HttpError(409, "Hay otro guardado en curso; intenta de nuevo", undefined, { codigo: "candado" });
      const tenencia = { clave, dueno };
      tenencias.push(tenencia);
      try {
        return await fn();
      } finally {
        tenencias.splice(tenencias.indexOf(tenencia), 1);
        await exec(["EVAL", LIBERAR, 1, clave, dueno]).catch(() => {});
      }
    }
    // `adjuntos`: ids que tienen que seguir en el proyecto en el momento de escribir (otra persona puede borrarlos entre medias).
    async function escribir(cmds, { proyecto, adjuntos = [] } = {}) {
      if (!tenencias.length) throw new Error("escribir sin candado");
      const lote = ["EVAL", FENCING, tenencias.length, ...tenencias.map((t) => t.clave), ...tenencias.map((t) => t.dueno), cmds.length, ...cmds.flatMap((c) => [c.length, ...c])];
      const pagina = cmds.find(([op, k]) => op === "HSET" && k.startsWith("hw:pag:"));
      const exigidos = adjuntos.map((id) => [claveArchivos(proyecto), id]);
      let r;
      try {
        [r] = await almacen.exec([lote], pagina && ((db, guardia) => escriturasIndice(db, guardia, cmds)), exigidos);
      } catch (e) {
        if (!pagina || !almacen.db) throw e;
        // D1 deshace el lote si falla el índice. Si solo se perdió la respuesta, no duplicar la revisión. La versión no basta: si el
        // candado caducó, otra persona pudo guardar la misma con otro contenido.
        const campos = Object.entries(plano(pagina.slice(2)));
        const guardados = await exec(...campos.map(([campo]) => ["HGET", pagina[1], campo]));
        if (campos.every(([, valor], i) => guardados[i] === String(valor))) return;
        [r] = await almacen.exec([lote], undefined, exigidos);
      }
      if (r !== "APLICADO" && exigidos.length && (await exec(...exigidos.map((e) => ["HGET", ...e]))).includes(null)) {
        throw new HttpError(400, "Adjuntos inválidos", undefined, { codigo: "adjunto" });
      }
      if (r !== "APLICADO") throw new HttpError(409, "Hay otro guardado en curso; intenta de nuevo", undefined, { codigo: "candado" });
    }

    const metodo = request.method;
    if (!METODOS.includes(metodo)) throw new HttpError(405, "Método no permitido", { allow: METODOS.join(", ") });
    const login = await exigirSesion(request, env);
    if (!almacen) throw new HttpError(503, "Documentación no configurada");

    const url = new URL(request.url);
    if (metodo === "GET" && url.searchParams.has("buscar")) {
      const terminos = terminosDeConsulta(url.searchParams.get("buscar"));
      await limitar(almacen, "hw-buscar", login, { limite: MAX_BUSQUEDAS, aviso: "Demasiadas búsquedas" });
      let incompleta = false;
      const lista = await resolverProyectos(proyectos, env, { alFallar: () => (incompleta = true) });
      return respuesta(200, await buscarHardware({
        terminos,
        consulta: url.searchParams.get("buscar"),
        login,
        proyectos: lista,
        incompleta,
        restringidos,
        consultar: (areas, opciones) => consultarIndice(almacen.db, areas, opciones),
        leerIndices: async (areas) =>
          (await almacen.exec(areas.map((a) => ["GET", claveIndice(a.proyecto, a.disciplina)])))
            .map((crudo) => (typeof crudo === "string" && !Array.isArray(parsear(crudo)) ? null : paginasDeIndice(crudo))),
        // El índice se vuelve a leer en la misma transacción que las páginas: título y cuerpo son de la misma versión.
        leerPaginas: async (paginas) => {
          const indices = [...new Set(paginas.map((p) => claveIndice(p.proyecto, p.disciplina)))];
          const leido = await almacen.exec([
            ...indices.map((k) => ["GET", k]),
            ...paginas.map((p) => ["HGET", clavePagina(p.proyecto, p.disciplina, p.slug), "md"]),
          ]);
          const titulos = new Map(indices.map((k, i) => [k, new Map(paginasDeIndice(leido[i]).map((p) => [p.slug, p.titulo]))]));
          return paginas.map((p, i) => {
            const titulo = titulos.get(claveIndice(p.proyecto, p.disciplina)).get(p.slug);
            const md = leido[indices.length + i];
            return titulo === undefined || typeof md !== "string" ? null : { titulo, md };
          });
        },
      }));
    }

    let body;
    if (metodo === "GET") {
      body = { proyecto: url.searchParams.get("proyecto"), disciplina: url.searchParams.get("disciplina") };
    } else {
      exigirEscritura(request);
      body = await leerCuerpo(request, MAX_BODY);
      // Token de subida: solo la acción `diagrama` con sus claves exactas, antes de tocar el almacén.
      if (pasoPuerta(request)) {
        let ruta = url.pathname;
        while (ruta.length > 1 && ruta.endsWith("/")) ruta = ruta.slice(0, -1);
        if (!cuerpoPermitidoConSubida(metodo, ruta, body)) throw new HttpError(403, ERROR_ALCANCE, undefined, { codigo: CODIGO_ALCANCE });
      }
    }

    const { proyecto, disciplina } = body;
    if (typeof proyecto !== "string" || !ID_PROYECTO.test(proyecto) || typeof disciplina !== "string" || !DISCIPLINA.test(disciplina)) {
      throw new HttpError(400, "Proyecto o disciplina inválidos");
    }
    const listaProyectos = await resolverProyectos(proyectos, env);
    const proy = listaProyectos.find((p) => p && p.id === proyecto);
    if (!proy) throw new HttpError(404, "Proyecto no encontrado");
    // Antes de revelar si la disciplina existe.
    if (!canAccess(login, `/${proyecto}/`, restringidos)) throw new HttpError(403, "Sin acceso a este proyecto");
    const conf = proy.disciplinas && Object.hasOwn(proy.disciplinas, disciplina) ? proy.disciplinas[disciplina] : null;
    if (!conf) throw new HttpError(404, "Disciplina no encontrada");
    const editable = await esEditor(login, proyecto, disciplina, { env, db: env?.DB, proyectos: listaProyectos });
    if (metodo !== "GET" && !editable) throw new HttpError(403, "Solo los editores pueden escribir");

    const kIndice = claveIndice(proyecto, disciplina);
    const kPag = (s) => clavePagina(proyecto, disciplina, s);
    const kRev = (s) => `hw:rev:${proyecto}:${disciplina}:${s}`;
    // Suelo de versión por página: al borrar guarda la última versión, para que una página recreada con el mismo slug
    // nunca reutilice versiones ya vistas (una petición atrasada no puede coincidir con la página nueva).
    const kVersion = (s) => `hw:version:${proyecto}:${disciplina}:${s}`;
    const kPapelera = `hw:papelera:${proyecto}:${disciplina}`;
    const kLock = (s) => `hw:lock:${proyecto}:${disciplina}:${s}`;

    const leerIndice = async () => {
      const [crudo] = await exec(["GET", kIndice]);
      return paginasDeIndice(crudo);
    };
    const leerPag = async (slug) => {
      const [flat] = await exec(["HGETALL", kPag(slug)]);
      const p = plano(flat);
      return p.md === undefined ? null : p;
    };
    const estado = (p) => ({ titulo: p.titulo, md: p.md, autor: p.autor, actualizado: p.actualizado, version: Number(p.version) });
    const iso = () => new Date(ahora()).toISOString();
    // Archivos de la página que ya se borraron con «Archivos sin usar». Se mira después de guardar: desde ese momento no se puede
    // borrar otro. Es solo un aviso: si falla, el guardado vale igual.
    const contarBorrados = async (md) => {
      const ids = idsEnTexto(md);
      if (!ids.size) return 0;
      const [borrados] = await exec(["SMEMBERS", claveBorrados(proyecto)]).catch(() => [[]]);
      return borrados.filter((id) => ids.has(id.toLowerCase())).length;
    };

    // ----- Estado de auditoría (tabla auditoria_paginas de D1; sin fila, la página está sin auditar) -----
    const db = env?.DB && typeof env.DB.prepare === "function" ? env.DB : null;
    const sinAuditar = () => ({ estado: ESTADO_INICIAL, cambiadoPor: null, cambiado: null });
    const auditoriaDe = (fila) => {
      if (!fila || !esEstadoAuditoria(fila.estado)) return sinAuditar();
      const t = Number(fila.cambiado);
      return {
        estado: fila.estado,
        cambiadoPor: typeof fila.cambiado_por === "string" && fila.cambiado_por ? fila.cambiado_por : null,
        cambiado: Number.isFinite(t) && !Number.isNaN(new Date(t).getTime()) ? new Date(t).toISOString() : null,
      };
    };
    // Lecturas tolerantes: sin DB, con la tabla caída o con un valor desconocido, todo se lee como sin auditar.
    const leerAuditoria = async (slug) => {
      if (!db) return sinAuditar();
      try {
        const fila = await db
          .prepare("SELECT estado, cambiado_por, cambiado FROM auditoria_paginas WHERE proyecto = ? AND disciplina = ? AND slug = ?")
          .bind(proyecto, disciplina, slug)
          .first();
        return auditoriaDe(fila);
      } catch {
        return sinAuditar();
      }
    };
    const leerAuditoriaIndice = async (paginas) => {
      const estados = new Map();
      if (db && paginas.length) {
        try {
          const { results } = await db
            .prepare("SELECT slug, estado FROM auditoria_paginas WHERE proyecto = ? AND disciplina = ?")
            .bind(proyecto, disciplina)
            .all();
          for (const f of results ?? []) if (f && typeof f.slug === "string" && esEstadoAuditoria(f.estado)) estados.set(f.slug, f.estado);
        } catch {
          estados.clear();
        }
      }
      return Object.fromEntries(paginas.map((p) => [p.slug, estados.get(p.slug) ?? ESTADO_INICIAL]));
    };
    // Escrituras estrictas: una página nunca nace con un estado heredado. Si la fila vieja no se puede borrar, la
    // operación que iba a crear la página se corta con 503. Sin DB no hay tabla que limpiar. slug null: toda la disciplina.
    const limpiarAuditoria = async (slug) => {
      if (!db) return;
      try {
        if (slug === null) await db.prepare("DELETE FROM auditoria_paginas WHERE proyecto = ? AND disciplina = ?").bind(proyecto, disciplina).run();
        else await db.prepare("DELETE FROM auditoria_paginas WHERE proyecto = ? AND disciplina = ? AND slug = ?").bind(proyecto, disciplina, slug).run();
      } catch {
        throw new HttpError(503, "Documentación no disponible");
      }
    };

    if (metodo === "GET") {
      const q = url.searchParams;
      if (q.get("papelera") === "1") {
        if (!editable) throw new HttpError(403, "Solo los editores pueden ver la papelera");
        const [flat] = await exec(["HGETALL", kPapelera]);
        const marca = (id) => Number(id.slice(id.lastIndexOf(":") + 1));
        const papelera = Object.entries(plano(flat))
          .map(([id, crudo]) => ({ id, e: typeof crudo === "string" ? parsear(crudo) : null }))
          .filter(({ id, e }) => e && typeof e.titulo === "string" && ID_PAPELERA.test(id))
          .map(({ id, e }) => ({
            id,
            slug: id.slice(0, id.lastIndexOf(":")),
            titulo: e.titulo,
            borradoPor: e.borradoPor,
            borrado: e.borrado,
            version: Number(e.version),
            revisiones: Array.isArray(e.revisiones) ? e.revisiones.length : 0,
          }))
          .sort((a, b) => Date.parse(b.borrado) - Date.parse(a.borrado) || marca(b.id) - marca(a.id));
        return respuesta(200, { papelera });
      }
      // Revisión y estado de las placas y piezas del área, para el tablero. Las páginas se leen por tramos.
      if (q.get("piezas") === "1") {
        await limitar(almacen, "hw-piezas", login, { limite: MAX_BUSQUEDAS, aviso: "Demasiadas consultas" });
        const indexada = await consultarIndice(almacen.db, [{ proyecto, disciplina }], { piezas: true });
        if (indexada) return respuesta(200, indexada);
        const todas = await leerIndice();
        const paginas = todas.slice(0, MAX_PAGINAS);
        const piezas = [];
        for (let i = 0; i < paginas.length; i += TRAMO_PIEZAS) {
          const tramo = paginas.slice(i, i + TRAMO_PIEZAS);
          const textos = await almacen.exec(tramo.map((p) => ["HGET", kPag(p.slug), "md"]));
          tramo.forEach(({ slug, titulo }, n) => {
            if (typeof textos[n] === "string") piezas.push(...piezasDe(textos[n]).map((x) => ({ ...x, slug, pagina: titulo })));
          });
        }
        return respuesta(200, { piezas, ...(todas.length > paginas.length && { parcial: true }) });
      }
      // Páginas de electrónica y mecánica de este proyecto que enlazan a una página: «Mencionada en».
      if (q.has("menciona")) {
        const slug = validarSlug(q.get("menciona"));
        await limitar(almacen, "hw-menciona", login, { limite: MAX_MENCIONADAS, aviso: "Demasiadas consultas" });
        const areas = Object.keys(proy.disciplinas);
        const indexada = await consultarIndice(almacen.db, areas.map((disciplina) => ({ proyecto, disciplina })), { menciona: { disciplina, slug, portal: url.origin } });
        if (indexada) return respuesta(200, indexada);
        const indices = await almacen.exec(areas.map((a) => ["GET", claveIndice(proyecto, a)]));
        const paginas = areas
          .flatMap((area, i) => paginasDeIndice(indices[i]).map((p) => ({ disciplina: area, ...p })))
          .filter((p) => p.disciplina !== disciplina || p.slug !== slug);
        const parcial = paginas.length > MAX_PAGINAS;
        if (parcial) paginas.length = MAX_PAGINAS;
        const mencionada = [];
        for (let i = 0; i < paginas.length; i += TRAMO_PIEZAS) {
          const tramo = paginas.slice(i, i + TRAMO_PIEZAS);
          const textos = await almacen.exec(tramo.map((p) => ["HGET", clavePagina(proyecto, p.disciplina, p.slug), "md"]));
          tramo.forEach((p, n) => {
            if (typeof textos[n] === "string" && enlazaA(textos[n], { proyecto, desde: p.disciplina, disciplina, slug, portal: url.origin })) {
              mencionada.push({ disciplina: p.disciplina, slug: p.slug, titulo: p.titulo });
            }
          });
        }
        return respuesta(200, { mencionada, ...(parcial && { parcial }) });
      }
      if (!q.has("pagina")) {
        const paginas = await leerIndice();
        // Última edición de cualquier página del índice (ISO) o null; un solo exec para todas.
        const fechas = paginas.length ? await almacen.exec(paginas.map((p) => ["HGET", kPag(p.slug), "actualizado"])) : [];
        const validas = fechas.map((r) => (Array.isArray(r) ? r[0] : r)).filter((f) => typeof f === "string" && !Number.isNaN(Date.parse(f)));
        const actualizado = validas.length ? validas.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a)) : null;
        // Quien solo lee ve a quién preguntar. El acceso al proyecto ya se comprobó arriba.
        const editores = editable ? undefined : await editoresDeArea(proyecto, disciplina, { env, db: env?.DB, proyectos: listaProyectos });
        return respuesta(200, { yo: login, proyecto, disciplina, editable, paginas, actualizado, auditoria: await leerAuditoriaIndice(paginas), ...(editores && { editores }) });
      }
      const slug = validarSlug(q.get("pagina"));
      const p = await leerPag(slug);
      if (!p) throw new HttpError(404, "Página no encontrada");
      // Una versión anterior completa, para verla y compararla. Solo para editores: puede tener texto que ya se retiró de la
      // página. Quien solo lee ve la lista de versiones (quién y cuándo), no su contenido. `version` identifica la revisión; `revision` es la
      // posición con la que se listó: si alguien guardó mientras tanto, la versión pedida está más atrás.
      if (q.has("revision")) {
        const [n, version] = [q.getAll("revision"), q.getAll("version")].map((v) => (v.length === 1 && /^\d{1,15}$/.test(v[0]) ? Number(v[0]) : -1));
        if (!editable) throw new HttpError(403, "Solo los editores pueden ver versiones anteriores");
        if (!entero(n, 0) || n >= MAX_REVISIONES || !entero(version, 1)) throw new HttpError(400, "Revisión o versión inválidas");
        for (let i = n; i < MAX_REVISIONES; i++) {
          const [crudo] = await exec(["LINDEX", kRev(slug), i]);
          if (typeof crudo !== "string") break;
          const r = parsear(crudo);
          if (!r || Number(r.version) > version) continue;
          if (Number(r.version) !== version || typeof r.md !== "string") break;
          return respuesta(200, { revision: { n: i, titulo: String(r.titulo ?? p.titulo), md: r.md, autor: r.autor, actualizado: r.actualizado, version } });
        }
        throw new HttpError(404, "Esa versión ya no está en el historial");
      }
      if (q.get("revisiones") === "1") {
        const [lista] = await exec(["LRANGE", kRev(slug), 0, MAX_REVISIONES - 1]);
        const revisiones = (Array.isArray(lista) ? lista : [])
          .map((r) => parsear(r))
          .filter(Boolean)
          .map((r, n) => ({ n, ...(editable && { titulo: r.titulo }), autor: r.autor, actualizado: r.actualizado, version: Number(r.version) }));
        return respuesta(200, { revisiones });
      }
      return respuesta(200, { yo: login, editable, pagina: publica(slug, p), auditoria: await leerAuditoria(slug) });
    }

    // ----- escrituras: validar campos -> límite de tasa -> operación -----
    let operacion;
    if (metodo === "POST") {
      const accion = body.accion;
      if (accion === "inicializar") {
        operacion = () =>
          conCandado(kLock("__indice"), async () => {
            const existente = await leerIndice();
            if (existente.length) return respuesta(200, { inicializado: false, paginas: existente });
            const plantilla = plantillas[conf.plantilla];
            if (!Array.isArray(plantilla)) throw new Error("Plantilla no disponible");
            const t = iso();
            // No pisa páginas que ya tengan hash (p. ej. de una inicialización a medias).
            const existen = await almacen.exec(plantilla.map((p) => ["EXISTS", kPag(p.slug)]));
            const nuevas = plantilla.filter((_, i) => !(Number(existen[i]) > 0));
            const suelos = nuevas.length ? await almacen.exec(nuevas.map((p) => ["GET", kVersion(p.slug)])) : [];
            const cmds = nuevas.map((p, i) => ["HSET", kPag(p.slug), "titulo", p.titulo, "md", p.md, "autor", login, "actualizado", t, "version", (Number(suelos[i]) || 0) + 1]);
            // Para slugs con hash existente, el índice usa su título guardado (puede haber sido editado).
            const previos = plantilla.filter((_, i) => Number(existen[i]) > 0);
            const guardados = previos.length ? await almacen.exec(previos.map((p) => ["HGET", kPag(p.slug), "titulo"])) : [];
            const tituloGuardado = new Map(previos.map((p, i) => [p.slug, guardados[i]]));
            const paginas = plantilla.map(({ slug, titulo }) => ({ slug, titulo: typeof tituloGuardado.get(slug) === "string" && tituloGuardado.get(slug) ? tituloGuardado.get(slug) : titulo }));
            // El índice estaba vacío: ninguna fila de auditoría de esta disciplina corresponde a una página visible.
            await limpiarAuditoria(null);
            await escribir([...cmds, ["SET", kIndice, JSON.stringify(paginas)]]);
            return respuesta(201, { inicializado: true, paginas });
          });
      } else if (accion === "crear") {
        const slug = validarSlug(body.pagina);
        const titulo = validarTitulo(body.titulo);
        const plantilla = body.plantilla === undefined ? "blanco" : body.plantilla;
        if (!esPlantillaPagina(plantilla)) throw new HttpError(400, "Plantilla inválida");
        const { seccion } = body;
        if (seccion !== undefined && !esSeccion(disciplina, seccion)) throw new HttpError(400, "Sección inválida");
        operacion = () =>
          conCandado(kLock("__indice"), async () => {
            const indice = await leerIndice();
            const [existe] = await exec(["EXISTS", kPag(slug)]);
            if (Number(existe) > 0 || indice.some((p) => p.slug === slug)) throw new HttpError(409, "La página ya existe");
            // Antes de crearla: si quedó una fila de una página anterior con este nombre, se borra o no se crea.
            await limpiarAuditoria(slug);
            const [suelo] = await exec(["GET", kVersion(slug)]);
            const p = { titulo, md: mdDePlantilla(titulo, plantilla), autor: login, actualizado: iso(), version: (Number(suelo) || 0) + 1 };
            await escribir([
              ["HSET", kPag(slug), "titulo", p.titulo, "md", p.md, "autor", p.autor, "actualizado", p.actualizado, "version", p.version],
              ["SET", kIndice, JSON.stringify([...indice, { slug, titulo, ...(seccion && { seccion }) }])],
            ]);
            return respuesta(201, { pagina: publica(slug, p) });
          });
      } else if (accion === "reordenar") {
        const orden = body.orden;
        if (!Array.isArray(orden) || orden.some((s) => typeof s !== "string")) throw new HttpError(400, "Orden inválido");
        operacion = () =>
          conCandado(kLock("__indice"), async () => {
            const indice = await leerIndice();
            if (orden.length !== indice.length || new Set(orden).size !== orden.length || !orden.every((s) => indice.some((p) => p.slug === s))) {
              throw new HttpError(400, "El orden debe ser una permutación exacta del índice");
            }
            const paginas = orden.map((s) => indice.find((p) => p.slug === s));
            await escribir([["SET", kIndice, JSON.stringify(paginas)]]);
            return respuesta(200, { paginas });
          });
      } else if (accion === "seccion") {
        // Solo cambia el índice: la página conserva su versión y su historial.
        const slug = validarSlug(body.pagina);
        const { seccion } = body;
        if (!esSeccion(disciplina, seccion)) throw new HttpError(400, "Sección inválida");
        operacion = () =>
          conCandado(kLock("__indice"), async () => {
            const indice = await leerIndice();
            if (!indice.some((p) => p.slug === slug)) throw new HttpError(404, "Página no encontrada");
            const paginas = indice.map((p) => (p.slug === slug ? { ...p, seccion } : p));
            await escribir([["SET", kIndice, JSON.stringify(paginas)]]);
            return respuesta(200, { paginas });
          });
      } else if (accion === "restaurar") {
        const slug = validarSlug(body.pagina);
        // `revision` es una posición y se mueve con cada guardado; `versionRevision` dice qué versión se eligió. Es opcional
        // solo por las pestañas abiertas con el cliente anterior.
        const { revision, version, versionRevision } = body;
        if (!entero(revision, 0) || !entero(version, 1) || (versionRevision !== undefined && !entero(versionRevision, 1))) throw new HttpError(400, "Revisión o versión inválidas");
        operacion = () =>
          conCandado(kLock("__indice"), () =>
          conCandado(kLock(slug), async () => {
            const actual = await leerPag(slug);
            if (!actual) throw new HttpError(404, "Página no encontrada");
            if (Number(actual.version) !== version) throw new HttpError(409, "La página cambió", undefined, { codigo: "version", version: Number(actual.version) });
            const [crudo] = await exec(["LINDEX", kRev(slug), revision]);
            const rev = typeof crudo === "string" ? parsear(crudo) : null;
            if (!rev || typeof rev.md !== "string") throw new HttpError(404, "Revisión no encontrada");
            if (versionRevision !== undefined && Number(rev.version) !== versionRevision) throw new HttpError(409, "El historial cambió", undefined, { codigo: "revision" });
            const nueva = { titulo: String(rev.titulo ?? actual.titulo), md: rev.md, autor: login, actualizado: iso(), version: version + 1 };
            const cmds = [
              ["LPUSH", kRev(slug), JSON.stringify(estado(actual))],
              ["LTRIM", kRev(slug), 0, MAX_REVISIONES - 1],
              ["HSET", kPag(slug), "titulo", nueva.titulo, "md", nueva.md, "autor", nueva.autor, "actualizado", nueva.actualizado, "version", nueva.version],
            ];
            if (nueva.titulo !== actual.titulo) {
              const indice = await leerIndice();
              cmds.push(["SET", kIndice, JSON.stringify(indice.map((p) => (p.slug === slug ? { ...p, titulo: nueva.titulo } : p)))]);
            }
            await escribir(cmds);
            return respuesta(200, { pagina: publica(slug, nueva) });
          }));
      } else if (accion === "restaurar-papelera") {
        const id = body.id;
        if (typeof id !== "string" || !ID_PAPELERA.test(id)) throw new HttpError(400, "Id de papelera inválido");
        const slug = id.slice(0, id.lastIndexOf(":"));
        operacion = () =>
          conCandado(kLock("__indice"), () =>
          conCandado(kLock(slug), async () => {
            const [crudo] = await exec(["HGET", kPapelera, id]);
            const e = typeof crudo === "string" ? parsear(crudo) : null;
            if (!e || typeof e.md !== "string") throw new HttpError(404, "Entrada de la papelera no encontrada");
            const indice = await leerIndice();
            if (indice.some((p) => p.slug === slug) || (await leerPag(slug))) throw new HttpError(409, "Ya hay una página con ese nombre", undefined, { codigo: "existe" });
            const [suelo] = await exec(["GET", kVersion(slug)]);
            const titulo = String(e.titulo ?? slug);
            const nueva = { titulo, md: e.md, autor: login, actualizado: iso(), version: Math.max(Number(suelo) || 0, Number(e.version) || 0) + 1 };
            const revisiones = (Array.isArray(e.revisiones) ? e.revisiones : []).slice(0, MAX_REVISIONES);
            // La más reciente primero: un solo LPUSH con todas en orden inverso (D1 no tiene RPUSH).
            const cmds = [["DEL", kRev(slug)]];
            if (revisiones.length) cmds.push(["LPUSH", kRev(slug), ...revisiones.map((r) => JSON.stringify(r)).reverse()]);
            cmds.push(
              ["HSET", kPag(slug), "titulo", nueva.titulo, "md", nueva.md, "autor", nueva.autor, "actualizado", nueva.actualizado, "version", nueva.version],
              ["SET", kIndice, JSON.stringify([...indice, { slug, titulo, ...(esSeccion(disciplina, e.seccion) && { seccion: e.seccion }) }])],
              ["HDEL", kPapelera, id],
            );
            // La página restaurada vuelve sin auditar.
            await limpiarAuditoria(slug);
            await escribir(cmds);
            return respuesta(200, { pagina: publica(slug, nueva) });
          }));
      } else if (accion === "diagrama") {
        const slug = validarSlug(body.pagina);
        if (!entero(body.version, 1)) throw new HttpError(400, "Versión inválida");
        const { version, fuenteAnterior, fuente, svg } = body;
        const uuid = (v) => typeof v === "string" && UUID_MIN.test(v);
        if (!uuid(fuente) || !uuid(svg) || fuente === svg) throw new HttpError(400, "Identificadores de diagrama inválidos");
        if (fuenteAnterior !== null && !uuid(fuenteAnterior)) throw new HttpError(400, "Fuente anterior inválida");
        // Los dos adjuntos tienen que existir en el proyecto, ser de esta disciplina y del tipo esperado.
        const adjuntoOk = (crudo, tipo) => {
          const m = typeof crudo === "string" ? parsear(crudo) : null;
          return !!m && m.disciplina === disciplina && m.tipo === tipo;
        };
        const sinBloque = () => new HttpError(409, "El bloque del diagrama no está o cambió", undefined, { codigo: "bloque" });
        operacion = () =>
          conCandado(kLock("__indice"), () =>
          conCandado(kLock(slug), async () => {
            const actual = await leerPag(slug);
            if (!actual) throw new HttpError(404, "Página no encontrada");
            if (Number(actual.version) !== version) throw new HttpError(409, "La página cambió", undefined, { codigo: "version", version: Number(actual.version) });
            const [rf, rs] = await almacen.exec([["HGET", claveArchivos(proyecto), fuente], ["HGET", claveArchivos(proyecto), svg]]);
            if (!adjuntoOk(rf, "drawio") || !adjuntoOk(rs, "svg")) throw new HttpError(400, "Adjuntos inválidos", undefined, { codigo: "adjunto" });
            let md;
            if (fuenteAnterior === null) {
              md = insertarBloque(actual.md, actual.md.length, { editor: "drawio", fuente, svg }).texto;
            } else {
              const hallados = localizarBloques(actual.md).filter((x) => x.tipo === "diagrama" && x.datos.fuente === fuenteAnterior);
              if (hallados.length !== 1 || hallados[0].datos.editor !== "drawio") throw sinBloque();
              md = reemplazarDiagrama(actual.md, fuenteAnterior, { editor: "drawio", fuente, svg, titulo: hallados[0].datos.titulo });
              if (md === null) throw sinBloque();
            }
            if (Buffer.byteLength(md, "utf8") > MAX_MD) throw new HttpError(413, "Contenido demasiado grande");
            const nueva = { titulo: actual.titulo, md, autor: login, actualizado: iso(), version: version + 1 };
            await escribir([
              ["LPUSH", kRev(slug), JSON.stringify(estado(actual))],
              ["LTRIM", kRev(slug), 0, MAX_REVISIONES - 1],
              ["HSET", kPag(slug), "titulo", nueva.titulo, "md", nueva.md, "autor", nueva.autor, "actualizado", nueva.actualizado, "version", nueva.version],
            ], { proyecto, adjuntos: [fuente, svg] });
            return respuesta(200, { pagina: publica(slug, nueva) });
          }));
      } else if (accion === "auditoria") {
        // Cambio manual del estado de auditoría. El permiso ya se comprobó arriba (editor de esta disciplina).
        const slug = validarSlug(body.pagina);
        const nuevo = body.estado;
        if (!esEstadoAuditoria(nuevo)) throw new HttpError(400, "Estado de auditoría inválido");
        // La versión que la persona leyó: no se marca como auditado un texto que alguien cambió después. Es opcional solo por las
        // pestañas abiertas con el cliente anterior.
        const { version } = body;
        if (version !== undefined && !entero(version, 1)) throw new HttpError(400, "Versión inválida");
        operacion = () =>
          conCandado(kLock("__indice"), () =>
          conCandado(kLock(slug), async () => {
            // Con los candados tomados la página no se puede borrar a media escritura (no queda una fila huérfana).
            const actual = await leerPag(slug);
            if (!actual) throw new HttpError(404, "Página no encontrada");
            if (version !== undefined && Number(actual.version) !== version) throw new HttpError(409, "La página cambió", undefined, { codigo: "version", version: Number(actual.version) });
            if (!db) throw new HttpError(503, "Estado de auditoría no disponible");
            const t = ahora();
            try {
              await db
                .prepare(
                  "INSERT INTO auditoria_paginas (proyecto, disciplina, slug, estado, cambiado_por, cambiado) VALUES (?, ?, ?, ?, ?, ?) " +
                    "ON CONFLICT (proyecto, disciplina, slug) DO UPDATE SET estado = excluded.estado, cambiado_por = excluded.cambiado_por, cambiado = excluded.cambiado",
                )
                .bind(proyecto, disciplina, slug, nuevo, login, t)
                .run();
            } catch {
              throw new HttpError(503, "Estado de auditoría no disponible");
            }
            return respuesta(200, { auditoria: { estado: nuevo, cambiadoPor: login, cambiado: new Date(t).toISOString() } });
          }));
      } else {
        throw new HttpError(400, "Acción inválida");
      }
    } else if (metodo === "PUT") {
      const slug = validarSlug(body.pagina);
      const md = validarMd(body.md);
      if (!entero(body.version, 1)) throw new HttpError(400, "Versión inválida");
      const version = body.version;
      const titulo = body.titulo === undefined ? undefined : validarTitulo(body.titulo);
      // Borradores sin conexión: el login para el que se guardó el borrador. Si no es el de la sesión, no se escribe.
      if (body.usuario !== undefined) {
        if (typeof body.usuario !== "string" || !/^[A-Za-z0-9-]{1,39}$/.test(body.usuario)) throw new HttpError(400, "Usuario inválido");
        if (body.usuario.toLowerCase() !== String(login).toLowerCase()) {
          throw new HttpError(403, "El borrador es de otra cuenta; inicia sesión con ella para enviarlo", undefined, { codigo: "usuario" });
        }
      }
      operacion = () =>
        conCandado(kLock("__indice"), () =>
        conCandado(kLock(slug), async () => {
          const actual = await leerPag(slug);
          if (!actual) throw new HttpError(404, "Página no encontrada");
          if (Number(actual.version) !== version) throw new HttpError(409, "La página cambió", undefined, { codigo: "version", version: Number(actual.version) });
          const nueva = { titulo: titulo ?? actual.titulo, md, autor: login, actualizado: iso(), version: version + 1 };
          const cmds = [
            ["LPUSH", kRev(slug), JSON.stringify(estado(actual))],
            ["LTRIM", kRev(slug), 0, MAX_REVISIONES - 1],
            ["HSET", kPag(slug), "titulo", nueva.titulo, "md", nueva.md, "autor", nueva.autor, "actualizado", nueva.actualizado, "version", nueva.version],
          ];
          if (titulo !== undefined && titulo !== actual.titulo) {
            const indice = await leerIndice();
            cmds.push(["SET", kIndice, JSON.stringify(indice.map((p) => (p.slug === slug ? { ...p, titulo } : p)))]);
          }
          await escribir(cmds);
          const archivosBorrados = await contarBorrados(md);
          return respuesta(200, { pagina: { ...publica(slug, nueva), ...(archivosBorrados && { archivosBorrados }) } });
        }));
    } else {
      const slug = validarSlug(body.pagina);
      if (!entero(body.version, 1)) throw new HttpError(400, "Versión inválida");
      const version = body.version;
      operacion = () =>
        conCandado(kLock("__indice"), () =>
          conCandado(kLock(slug), async () => {
            const actual = await leerPag(slug);
            if (!actual) throw new HttpError(404, "Página no encontrada");
            if (Number(actual.version) !== version) throw new HttpError(409, "La página cambió; recárgala antes de borrar", undefined, { codigo: "version", version: Number(actual.version) });
            const todas = await leerIndice();
            const indice = todas.filter((p) => p.slug !== slug);
            const seccion = todas.find((p) => p.slug === slug)?.seccion;
            // Las revisiones viajan con la entrada de la papelera y se borran: un slug recreado no hereda historial ajeno.
            const [total, suelo] = await Promise.all([exec(["LLEN", kRev(slug)]), exec(["GET", kVersion(slug)])]).then((r) => [Number(r[0][0]) || 0, r[1][0]]);
            // Más recientes primero (LPUSH), leídas por tramos hasta el presupuesto de bytes: nunca se trae la lista entera.
            const revisiones = [];
            let usados = 0;
            let lleno = false;
            for (let i = 0; i < Math.min(total, MAX_REVISIONES) && !lleno; i += TRAMO_REVISIONES) {
              const [lista] = await exec(["LRANGE", kRev(slug), i, i + TRAMO_REVISIONES - 1]);
              if (!Array.isArray(lista) || lista.length === 0) break;
              for (const crudo of lista) {
                const r = parsear(crudo);
                if (!r) continue;
                usados += Buffer.byteLength(JSON.stringify(r));
                if (usados > PRESUPUESTO_PAPELERA_BYTES) { lleno = true; break; }
                revisiones.push(r);
              }
            }
            const borrada = { ...estado(actual), ...(seccion && { seccion }), borradoPor: login, borrado: iso(), revisiones, revisionesOmitidas: Math.max(0, total - revisiones.length) };
            const piso = Math.max(Number(suelo) || 0, Number(actual.version) || 0);
            await escribir([
              ["HSET", kPapelera, `${slug}:${ahora()}`, JSON.stringify(borrada)],
              ["SET", kIndice, JSON.stringify(indice)],
              ["SET", kVersion(slug), piso],
              ["DEL", kPag(slug)],
              ["DEL", kRev(slug)],
            ]);
            // La fila de auditoría se va con la página. Si este borrado falla, la página ya está en la papelera y
            // crear, inicializar o restaurar limpian la fila antes de que el slug vuelva a existir.
            await limpiarAuditoria(slug).catch(() => {});
            return respuesta(200, { ok: true });
          }),
        );
    }

    await limitar(almacen, "hw", login);
    return await operacion();
  }

  return async function handler(request) {
    try {
      return await atender(request);
    } catch (e) {
      if (e instanceof HttpError) return respuesta(e.status, { error: e.message, ...e.extra }, e.headers);
      // Fallo del almacén u otro error interno: sin detalles al cliente.
      return respuesta(503, { error: "Documentación no disponible" });
    }
  };
}
