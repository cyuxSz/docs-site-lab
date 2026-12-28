// Lógica de la API de comentarios por página (sin dependencias). El almacén se inyecta: { exec(cmds) → results[] }; sin él, 503.
import { canAccess } from "../access.config.js";
import { HttpError, respuesta, leerCuerpo, exigirSesion, exigirEscritura, limitar } from "./api-comun.mjs";
import { extraerMenciones, mencionaA } from "./menciones.mjs";
import { esEditor } from "./roles-core.mjs";

export const TIPOS = ["duda", "aclaracion", "sugerencia", "bug"];
// Tipos que solo abren, resuelven o reabren los editores del proyecto. Van aparte: TIPOS sigue abierto a cualquiera con acceso.
export const TIPOS_EDITOR = ["revision"];
const esTipoEditor = (t) => typeof t === "string" && TIPOS_EDITOR.includes(t);
const esTipoConocido = (t) => typeof t === "string" && (TIPOS.includes(t) || TIPOS_EDITOR.includes(t));
const MAX_BODY = 16 * 1024;
const MAX_TEXTO = 2000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PAGINAS = 100;
const MAX_HILOS = 200;
const MAX_EXTRACTO = 140;
const MAX_MENCIONES = 10;
const MAX_LISTA_MENCIONES = 100;
const MAX_CANDIDATOS = 500; // el almacén busca «@ana» como texto y también trae «@anabel»: se afina aquí
const MAX_TANDAS = 11; // tandas de candidatos que se miran como mucho
const SOLAPE_TANDAS = 50; // cada tanda repite el final de la anterior: si entretanto se edita un comentario, no se salta ninguno
const MAX_INTENTOS = 5; // veces que se repite una escritura si otra persona cambió el mismo comentario entretanto
const ID_PROYECTO = /^[A-Za-z0-9_-]+$/;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

function validarPagina(pagina, proyectos) {
  if (typeof pagina !== "string" || pagina.length > 200) return false;
  return proyectos.some((p) => typeof p.id === "string" && /^[A-Za-z0-9_-]+$/.test(p.id) && new RegExp(`^/${p.id}(/[A-Za-z0-9_-]+)+/$`).test(pagina));
}

function validarTexto(t) {
  if (typeof t !== "string") return null;
  const s = t.replace(/\r\n/g, "\n").trim();
  if (s.length < 1 || s.length > MAX_TEXTO || CONTROL.test(s)) return null;
  return s;
}

const esUuid = (v) => typeof v === "string" && UUID.test(v);

function parsearHash(flat) {
  const out = [];
  if (!Array.isArray(flat)) return out;
  for (let i = 0; i + 1 < flat.length; i += 2) {
    try {
      const c = JSON.parse(flat[i + 1]);
      if (c && typeof c === "object") out.push(c);
    } catch {}
  }
  return out;
}

const publico = (c) => ({
  id: c.id,
  padre: c.padre ?? null,
  autor: c.autor ?? null,
  tipo: c.tipo,
  texto: c.texto ?? "",
  creado: c.creado,
  editado: c.editado ?? null,
  resuelto: !!c.resuelto,
  resueltoPor: c.resueltoPor ?? null,
  borrado: !!c.borrado,
});

const porFecha = (a, b) => {
  const x = String(a[0].creado ?? "");
  const y = String(b[0].creado ?? "");
  return x < y ? -1 : x > y ? 1 : a[1] - b[1];
};

function extracto(texto) {
  const cps = [...texto];
  return cps.length > MAX_EXTRACTO ? cps.slice(0, MAX_EXTRACTO - 1).join("") + "…" : texto;
}

// Hilos raíz abiertos de una página (ya parseada) con campos mínimos; abiertos cuenta todos.
function hilosAbiertos(comentarios) {
  const validos = comentarios.filter((c) => typeof c.id === "string" && typeof c.texto === "string");
  const raices = validos.map((c, i) => [c, i]).filter(([c]) => !c.padre && !c.resuelto && !c.borrado).sort(porFecha);
  return raices.map(([c]) => {
    const resp = validos.map((r, i) => [r, i]).filter(([r]) => r.padre === c.id && !r.borrado).sort(porFecha);
    const menciones = extraerMenciones([c.texto, ...resp.map(([r]) => r.texto)].join(" ")).slice(0, MAX_MENCIONES);
    return { id: c.id, tipo: c.tipo, autor: typeof c.autor === "string" ? c.autor : null, creado: c.creado, extracto: extracto(c.texto), menciones };
  });
}

export function crearHandler({ env = {}, redis, proyectos = [], ahora = Date.now, uuid = () => crypto.randomUUID(), restringidos } = {}) {
  const almacen = redis ?? null;
  const clave = (pagina) => `com:${pagina}`;

  async function leerPagina(pagina) {
    const [flat] = await almacen.exec([["HGETALL", clave(pagina)]]);
    return parsearHash(flat);
  }

  // Un comentario tal como está guardado, para escribir solo si nadie lo cambió después de leerlo.
  async function leerComentario(pagina, id) {
    const [crudo] = await almacen.exec([["HGET", clave(pagina), id]]);
    return { crudo, c: parsearHash([null, crudo])[0] ?? null };
  }

  // Lee, comprueba y escribe; si el comentario cambió en medio, empieza de nuevo con lo que hay ahora. Así dos personas a la vez no
  // se pisan, y un comentario borrado no vuelve. `intento` devuelve la respuesta, o null si no pudo guardar.
  async function sinPisar(intento) {
    for (let i = 0; i < MAX_INTENTOS; i++) {
      const r = await intento();
      if (r) return r;
    }
    throw new HttpError(409, "El comentario cambió mientras lo guardabas; inténtalo de nuevo");
  }

  async function resolverProyectos() {
    const lista = typeof proyectos === "function" ? await proyectos(env) : proyectos;
    return Array.isArray(lista) ? lista : [];
  }

  // Editor del proyecto: admin, editor de la wiki o editor de alguna de sus disciplinas (projects.json o roles de D1).
  // Es la misma respuesta para todas las páginas del proyecto. Si D1 falla, esEditor devuelve false (cerrado).
  async function esEditorProyecto(login, id, listaProyectos) {
    const opciones = { env, db: env?.DB, proyectos: listaProyectos };
    if (await esEditor(login, id, "", opciones)) return true;
    const proy = listaProyectos.find((p) => p && p.id === id);
    const disciplinas = proy?.disciplinas && typeof proy.disciplinas === "object" && !Array.isArray(proy.disciplinas) ? Object.keys(proy.disciplinas) : [];
    for (const d of disciplinas) if (await esEditor(login, id, d, opciones)) return true;
    return false;
  }

  // Una lectura: SMEMBERS del índice + un pipeline de HGETALL. No escribe ni gasta el límite de escrituras.
  async function listarProyecto(id, login, listaProyectos) {
    const prefijo = `/${id}/`;
    const [miembros] = await almacen.exec([["SMEMBERS", `com:idx:${id}`]]);
    const todas = [...new Set(Array.isArray(miembros) ? miembros : [])].filter((p) => validarPagina(p, listaProyectos) && p.startsWith(prefijo)).sort();
    const paginas = todas.slice(0, MAX_PAGINAS);
    let truncado = todas.length > MAX_PAGINAS;
    const salida = [];
    if (paginas.length) {
      const hashes = await almacen.exec(paginas.map((p) => ["HGETALL", clave(p)]));
      let restantes = MAX_HILOS;
      paginas.forEach((pagina, i) => {
        const hilos = hilosAbiertos(parsearHash(hashes[i]));
        if (!hilos.length) return;
        const incluidos = hilos.slice(0, restantes);
        if (incluidos.length < hilos.length) truncado = true;
        restantes -= incluidos.length;
        if (incluidos.length) salida.push({ pagina, abiertos: hilos.length, hilos: incluidos });
      });
    }
    return respuesta(200, { yo: login, proyecto: id, truncado, paginas: salida });
  }

  // Comentarios que mencionan a `login` en todos los proyectos que puede ver. Casi siempre una consulta: el proyecto se filtra antes de
  // buscar, así que ni la lista ni «hay más» dicen nada de uno restringido. No usa com:idx: los comentarios anteriores al índice cuentan.
  async function listarMenciones(login, listaProyectos) {
    const visibles = listaProyectos.filter((p) => p && typeof p.id === "string" && ID_PROYECTO.test(p.id) && canAccess(login, `/${p.id}/`, restringidos));
    if (!visibles.length) return respuesta(200, { yo: login, hayMas: false, menciones: [] });
    const menciones = [];
    const vistas = new Set(); // las tandas se solapan y puede entrar un comentario entre dos: una fila puede repetirse
    let quedan = true;
    for (let tanda = 0; quedan && tanda < MAX_TANDAS && menciones.length <= MAX_LISTA_MENCIONES; tanda++) {
      const [filas] = await almacen.exec([["HBUSCAR", `@${login.toLowerCase()}`, MAX_CANDIDATOS, tanda * (MAX_CANDIDATOS - SOLAPE_TANDAS), ...visibles.map((p) => clave(`/${p.id}/`))]]);
      quedan = filas.length >= MAX_CANDIDATOS;
      for (const [k, v] of filas) {
        const pagina = k.slice(clave("").length);
        const [c] = parsearHash([null, v]);
        if (!c || !esUuid(c.id) || vistas.has(c.id) || c.borrado || !mencionaA(c.texto, login) || !validarPagina(pagina, visibles)) continue;
        if (typeof c.autor === "string" && c.autor.toLowerCase() === login.toLowerCase()) continue;
        const [, id, area] = pagina.split("/");
        const proy = visibles.find((p) => p.id === id);
        vistas.add(c.id);
        menciones.push({
          id: c.id,
          pagina,
          proyecto: String(proy.name ?? id),
          // Las páginas de Electrónica y Mecánica se abren con ?p=.
          disciplina: Boolean(proy.disciplinas && Object.hasOwn(proy.disciplinas, area)),
          autor: typeof c.autor === "string" ? c.autor : null,
          creado: c.creado,
          extracto: extracto(c.texto),
        });
      }
    }
    // Una que apareció entre dos tandas entró detrás de otras más antiguas.
    const fecha = (m) => m.creado ?? "";
    menciones.sort((a, b) => (fecha(a) < fecha(b) ? 1 : fecha(a) > fecha(b) ? -1 : 0));
    const hayMas = menciones.length > MAX_LISTA_MENCIONES || quedan;
    return respuesta(200, { yo: login, hayMas, menciones: menciones.slice(0, MAX_LISTA_MENCIONES) });
  }

  async function atender(request) {
    const metodo = request.method;
    if (!["GET", "POST", "PATCH", "DELETE"].includes(metodo)) {
      throw new HttpError(405, "Método no permitido", { allow: "GET, POST, PATCH, DELETE" });
    }
    const login = await exigirSesion(request, env);
    if (!almacen) throw new HttpError(503, "Comentarios no configurados");

    const url = new URL(request.url);
    let body = {};
    if (metodo === "GET") {
      // ¿Puede este usuario abrir y resolver revisiones en el proyecto? Solo lectura: no escribe ni gasta el límite.
      if (url.searchParams.has("permisos")) {
        const id = url.searchParams.get("permisos");
        const listaProyectos = await resolverProyectos();
        if (url.searchParams.has("pagina") || url.searchParams.has("proyecto") || !ID_PROYECTO.test(id) || !listaProyectos.some((p) => p && p.id === id)) throw new HttpError(400, "Proyecto inválido");
        if (!canAccess(login, `/${id}/`, restringidos)) throw new HttpError(403, "Sin acceso a este proyecto");
        return respuesta(200, { yo: login, proyecto: id, editor: await esEditorProyecto(login, id, listaProyectos) });
      }
      if (url.searchParams.has("menciones")) {
        if ([...url.searchParams].length !== 1) throw new HttpError(400, "Consulta inválida");
        return await listarMenciones(login, await resolverProyectos());
      }
      if (url.searchParams.has("proyecto")) {
        const id = url.searchParams.get("proyecto");
        const listaProyectos = await resolverProyectos();
        if (url.searchParams.has("pagina") || !ID_PROYECTO.test(id) || !listaProyectos.some((p) => p && p.id === id)) throw new HttpError(400, "Proyecto inválido");
        if (!canAccess(login, `/${id}/`, restringidos)) throw new HttpError(403, "Sin acceso a este proyecto");
        return await listarProyecto(id, login, listaProyectos);
      }
      body = { pagina: url.searchParams.get("pagina") };
    } else {
      exigirEscritura(request);
      body = await leerCuerpo(request, MAX_BODY);
    }

    const pagina = body.pagina;
    const listaProyectos = await resolverProyectos();
    if (!validarPagina(pagina, listaProyectos)) throw new HttpError(400, "Página inválida");

    let texto, tipo, padre, id, resuelto;
    if (metodo === "POST") {
      tipo = body.tipo;
      if (!esTipoConocido(tipo)) throw new HttpError(400, "Tipo inválido");
      texto = validarTexto(body.texto);
      if (texto === null) throw new HttpError(400, "Texto inválido");
      padre = body.padre ?? null;
      if (padre !== null && !esUuid(padre)) throw new HttpError(400, "Comentario padre inválido");
    } else if (metodo !== "GET") {
      id = body.id;
      if (!esUuid(id)) throw new HttpError(400, "Id inválido");
      if (metodo === "PATCH") {
        const tieneTexto = "texto" in body;
        const tieneResuelto = "resuelto" in body;
        if (tieneTexto === tieneResuelto) throw new HttpError(400, "Envía texto o resuelto");
        if (tieneTexto) {
          texto = validarTexto(body.texto);
          if (texto === null) throw new HttpError(400, "Texto inválido");
        } else {
          if (typeof body.resuelto !== "boolean") throw new HttpError(400, "Valor de resuelto inválido");
          resuelto = body.resuelto;
        }
      }
    }

    if (!canAccess(login, pagina, restringidos)) throw new HttpError(403, "Sin acceso a este proyecto");

    if (metodo === "GET") {
      const existentes = await leerPagina(pagina);
      // Autocuración del índice (comentarios previos a com:idx): barato y sin rate limit; un fallo no afecta a la lectura.
      if (existentes.some((c) => c && !c.borrado)) {
        try {
          await almacen.exec([["SADD", `com:idx:${pagina.split("/")[1]}`, pagina]]);
        } catch {}
      }
      const lista = existentes.map((c, i) => [c, i]);
      lista.sort((a, b) => (a[0].creado < b[0].creado ? -1 : a[0].creado > b[0].creado ? 1 : a[1] - b[1]));
      return respuesta(200, { yo: login, comentarios: lista.map(([c]) => publico(c)) });
    }

    const proyectoPagina = pagina.split("/")[1];
    const leerPadre = async () => {
      const p = await leerComentario(pagina, padre);
      if (!p.c || p.c.padre || p.c.borrado) throw new HttpError(400, "Comentario padre inválido");
      return p;
    };
    if (metodo === "POST" && padre !== null) {
      const { c: p } = await leerPadre();
      // La respuesta toma siempre el tipo de su hilo, sea cual sea el enviado: responder no abre ni disfraza una revisión.
      tipo = esTipoConocido(p.tipo) ? p.tipo : TIPOS.includes(tipo) ? tipo : TIPOS[0];
    } else if (metodo === "POST" && esTipoEditor(tipo)) {
      // Abrir un hilo de revisión es solo de editores del proyecto; se comprueba aquí, en el servidor.
      if (!(await esEditorProyecto(login, proyectoPagina, listaProyectos))) throw new HttpError(403, "Solo los editores pueden abrir una revisión");
    }

    await limitar(almacen, "com", login);

    if (metodo === "POST") {
      const comentario = { id: uuid(), padre, autor: login, tipo, texto, creado: new Date(ahora()).toISOString(), editado: null, resuelto: false, resueltoPor: null, borrado: false };
      const indexar = ["SADD", `com:idx:${proyectoPagina}`, pagina];
      const hecho = () => respuesta(201, { comentario: publico(comentario) });
      if (padre === null) {
        await almacen.exec([["HSET", clave(pagina), comentario.id, JSON.stringify(comentario)], indexar]);
        return hecho();
      }
      // Una respuesta solo entra si su hilo sigue ahí: si lo borran a la vez, se dice en vez de perderla.
      return await sinPisar(async () => {
        const { crudo } = await leerPadre();
        const [guardada] = await almacen.exec([["HSETSI", clave(pagina), comentario.id, JSON.stringify(comentario), padre, crudo], indexar]);
        return guardada === 1 && hecho();
      });
    }

    return await sinPisar(async () => {
      const { crudo, c: actual } = await leerComentario(pagina, id);
      if (!actual) throw new HttpError(404, "Comentario no encontrado");
      const esAutor = typeof actual.autor === "string" && actual.autor.toLowerCase() === login.toLowerCase();
      const guardar = async () => (await almacen.exec([["HSETSI", clave(pagina), id, JSON.stringify(actual), id, crudo]]))[0] === 1;

      if (metodo === "PATCH") {
        if (texto !== undefined) {
          if (actual.borrado || !esAutor) throw new HttpError(403, "Solo el autor puede editar");
          actual.texto = texto;
          actual.editado = new Date(ahora()).toISOString();
        } else {
          if (actual.padre) throw new HttpError(400, "Solo se resuelven comentarios raíz");
          if (actual.borrado) throw new HttpError(403, "Comentario borrado");
          // Un hilo de revisión solo lo resuelve o reabre un editor del proyecto. Decide el tipo guardado del hilo
          // (nunca uno enviado en la petición) y el permiso de hoy, no quién lo abrió.
          if (esTipoEditor(actual.tipo) && !(await esEditorProyecto(login, proyectoPagina, listaProyectos))) {
            throw new HttpError(403, "Solo los editores pueden resolver o reabrir una revisión");
          }
          // Intencional: en los demás tipos, cualquier usuario autenticado con acceso al proyecto puede resolver o reabrir hilos
          // (decisión del equipo); por eso aquí no se comprueba al autor.
          actual.resuelto = resuelto;
          actual.resueltoPor = resuelto ? login : null;
        }
        return (await guardar()) && respuesta(200, { comentario: publico(actual) });
      }

      // DELETE. Con respuestas queda el hueco del hilo; sin ellas se quita entero, y si entra una a la vez se vuelve a mirar.
      if (!esAutor) throw new HttpError(403, "Solo el autor puede borrar");
      const tieneRespuestas = !actual.padre && (await leerPagina(pagina)).some((c) => c.padre === id);
      if (tieneRespuestas) {
        actual.borrado = true;
        actual.texto = "";
        actual.autor = null;
        if (!(await guardar())) return null;
      } else {
        // Dentro de un texto las comillas van escapadas: esto solo coincide con el campo `padre` de una respuesta.
        // La página sale del índice en la misma transacción: un comentario que entre después la vuelve a poner.
        const [quitado] = await almacen.exec([["HDELSI", clave(pagina), id, crudo, `"padre":${JSON.stringify(id)}`], ["SREMSI", `com:idx:${proyectoPagina}`, pagina, clave(pagina)]]);
        if (quitado !== 1) return null;
      }
      return respuesta(200, { ok: true });
    });
  }

  return async function handler(request) {
    try {
      return await atender(request);
    } catch (e) {
      if (e instanceof HttpError) return respuesta(e.status, { error: e.message }, e.headers);
      // Fallo del almacén u otro error interno: sin detalles al cliente.
      return respuesta(503, { error: "Comentarios no disponibles" });
    }
  };
}
