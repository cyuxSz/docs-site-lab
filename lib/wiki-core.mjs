// Proponer cambios a la wiki de software desde el portal (GET y POST /api/wiki). El servidor crea una rama propia, un commit
// con UN archivo y un PR; nunca fusiona ni escribe en la rama principal. El repo y la rama base salen del registro de
// proyectos, jamás de la petición. La credencial es una GitHub App (lib/github-app.mjs).
import { canAccess } from "../access.config.js";
import { exigirEscritura, exigirSesion, HttpError, leerCuerpo, limitar, rechazarBearer, respuesta } from "./api-comun.mjs";
import { abrirRepo, ErrorGithub, faltanDeApp, importarClave } from "./github-app.mjs";
import { esAdmin, esEditor, loginValido, resolverProyectos } from "./roles-core.mjs";
import { leerRegistro, lineasDeBytes } from "../tools/revision-citas.mjs";
import { citasWiki, validarWiki } from "../tools/validar-wiki.mjs";

export const MAX_MD = 200 * 1024;
export const MAX_NOTA = 300;
export const MAX_AL_DIA = 20; // propuestas nuevas por persona y día
const MAX_BODY = 1280 * 1024; // en JSON un carácter puede ocupar hasta seis
const MAX_CITADO = 2 * 1024 * 1024;
const DIA_S = 24 * 60 * 60;
const ID_PROYECTO = /^[A-Za-z0-9_-]+$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const PROHIBIDO_EN_RUTA = /[\\%?#*:|"<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const LEER = { contents: "read" };
const PROPONER = { contents: "write", pull_requests: "write" };

// Un proyecto que no existe, uno restringido y uno sin repo responden exactamente lo mismo.
const noEncontrado = () => new HttpError(404, "No se encontró la página");

// Ruta de una página dentro de openwiki/ («packages/control.md»). Solo .md en minúsculas, sin «..», carpetas ocultas,
// rutas codificadas ni caracteres invisibles. Que exista con ese nombre exacto se comprueba en el árbol de git.
export function rutaValida(ruta) {
  if (typeof ruta !== "string" || ruta.length > 300 || !ruta.endsWith(".md") || PROHIBIDO_EN_RUTA.test(ruta)) return false;
  return ruta.split("/").every((s) => s !== "" && !s.startsWith(".") && s.trim() === s);
}

// Texto de una persona para el PR: una sola línea, sin nada que GitHub o un bot tome por mención, referencia, orden o HTML.
export function textoInerte(texto, max = MAX_NOTA) {
  return String(texto ?? "")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ")
    .trim()
    .slice(0, max)
    .replace(/[\ud800-\udbff]$/, "")
    .replace(/@/g, "＠")
    .replace(/#/g, "＃")
    .replace(/\//g, "∕")
    .replace(/`/g, "'")
    .replace(/</g, "‹")
    .replace(/>/g, "›")
    .replace(/\[/g, "(")
    .replace(/\]/g, ")")
    .replace(/\\/g, "∖")
    .replace(/&/g, "＆");
}

const hex = (buffer) => Buffer.from(buffer).toString("hex");
const huella = async (algoritmo, bytes) => hex(await crypto.subtle.digest(algoritmo, bytes));

// El nombre de la rama sale del contenido: el mismo envío repetido (doble clic, reintento) cae siempre en la misma rama.
async function ramaDe({ login, proyecto, repo, base, ruta, sha, md }) {
  const datos = JSON.stringify([login.toLowerCase(), proyecto, repo.toLowerCase(), base, ruta, sha, md]);
  return `portal/wiki-${(await huella("SHA-256", new TextEncoder().encode(datos))).slice(0, 24)}`;
}

const tituloDe = (ruta) => `Wiki: cambio en ${textoInerte(ruta.replace(/\//g, " › "), 150)}`;
const refDe = (rama) => rama.split("/").map(encodeURIComponent).join("/");
const enlaceGithub = (url) => (typeof url === "string" && url.startsWith("https://github.com/") ? url : null);

export function crearHandler({ env = {}, redis = null, proyectos = [], restringidos, fetchFn = (...a) => fetch(...a), ahora = Date.now } = {}) {
  // El proyecto y si la persona puede proponer en él. null si no existe, no tiene wiki o no lo puede ver.
  async function contexto(login, proyecto) {
    if (typeof proyecto !== "string" || !ID_PROYECTO.test(proyecto) || !canAccess(login, `/${proyecto}/`, restringidos)) return null;
    const lista = await resolverProyectos(proyectos, env);
    const p = lista.find((x) => x && x.id === proyecto);
    if (!p || typeof p.repo !== "string" || !REPO.test(p.repo) || p.repo.split("/").some((s) => /^\.+$/.test(s))) return null;
    const puede = loginValido(login) && (await esEditor(login, proyecto, undefined, { env, db: env?.DB, proyectos: lista }));
    return { proyecto, repo: p.repo, base: typeof p.branch === "string" && p.branch ? p.branch : "main", puede };
  }

  async function exigirEditor(login, proyecto) {
    const ctx = await contexto(login, proyecto);
    if (!ctx) throw noEncontrado();
    if (!ctx.puede) throw new HttpError(403, "Solo los editores de la documentación pueden proponer cambios");
    return ctx;
  }

  // Estado de la rama base: commit, árbol y archivos de openwiki/ (ruta → { sha, mode, size }), sin enlaces simbólicos.
  async function leerBase(gh, base) {
    const ref = await gh.pedir("rama", "GET", `/git/ref/heads/${refDe(base)}`);
    const commit = ref?.object?.sha;
    if (!SHA.test(commit ?? "")) throw new ErrorGithub(0, "rama");
    const arbol = (await gh.pedir("commit", "GET", `/git/commits/${commit}`))?.tree?.sha;
    if (!SHA.test(arbol ?? "")) throw new ErrorGithub(0, "commit");
    const raiz = await gh.pedir("arbol", "GET", `/git/trees/${arbol}`);
    const wiki = (raiz?.tree ?? []).find((e) => e.path === "openwiki" && e.type === "tree");
    if (!wiki) throw noEncontrado();
    const { tree, truncated } = (await gh.pedir("arbol", "GET", `/git/trees/${wiki.sha}?recursive=1`)) ?? {};
    const archivos = new Map((tree ?? []).filter((e) => e.type === "blob" && (e.mode === "100644" || e.mode === "100755")).map((e) => [e.path, e]));
    return { commit, arbol, archivos, incompleto: truncated === true };
  }

  // Markdown original de una página, tal como está en GitHub.
  async function leerPagina(gh, estado, ruta) {
    const archivo = estado.archivos.get(ruta);
    if (!archivo) throw noEncontrado();
    const muyGrande = () => new HttpError(413, "La página es demasiado grande para editarla aquí. Edítala en GitHub.", undefined, { codigo: "solo-github" });
    if (archivo.size > MAX_MD) throw muyGrande();
    const blob = await gh.pedir("pagina", "GET", `/git/blobs/${archivo.sha}`);
    const bytes = Buffer.from(String(blob?.content ?? ""), "base64");
    if (blob?.encoding !== "base64") throw new ErrorGithub(0, "pagina");
    if (bytes.length > MAX_MD) throw muyGrande();
    try {
      return { md: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes), sha: archivo.sha, modo: archivo.mode };
    } catch {
      throw new HttpError(422, "La página no está en UTF-8 y aquí se dañaría. Edítala en GitHub.", undefined, { codigo: "solo-github" });
    }
  }

  async function buscarPr(gh, ctx, rama) {
    const lista = await gh.pedir("buscar-pr", "GET", `/pulls?${new URLSearchParams({ state: "all", head: `${ctx.repo.split("/")[0]}:${rama}`, base: ctx.base, per_page: "10" })}`);
    if (!Array.isArray(lista)) throw new ErrorGithub(0, "buscar-pr");
    const pr = lista.find((x) => x?.head?.ref === rama && String(x.head.repo?.full_name ?? "").toLowerCase() === ctx.repo.toLowerCase());
    return pr && enlaceGithub(pr.html_url) ? { url: pr.html_url, numero: Number(pr.number), estado: pr.merged_at ? "fusionada" : pr.state === "closed" ? "cerrada" : "abierta" } : null;
  }

  // null si GitHub dice que no existe; cualquier otro fallo sigue siendo un fallo.
  async function siExiste(promesa) {
    try {
      return await promesa;
    } catch (e) {
      if (e instanceof ErrorGithub && e.estado === 404) return null;
      throw e;
    }
  }

  // Commit al que apunta la rama, o null si no existe.
  async function commitDe(gh, rama) {
    const ref = await siExiste(gh.pedir("ver-rama", "GET", `/git/ref/heads/${refDe(rama)}`));
    if (ref && !SHA.test(ref.object?.sha ?? "")) throw new ErrorGithub(0, "ver-rama");
    return ref && ref.object.sha;
  }

  const crearArbol = (gh, base, { ruta, md, modo }) =>
    gh.pedir("crear-arbol", "POST", "/git/trees", { base_tree: base, tree: [{ path: `openwiki/${ruta}`, mode: modo, type: "blob", content: md }] });
  const mensajeCommit = (ruta, login) => `${tituloDe(ruta)}\n\nPropuesto desde el portal por ${login}`;

  // ¿`commit` es justo el que crearía este envío? Un solo commit, salido de la rama base, con nuestro mensaje y cuyo árbol
  // completo es el de su padre con este único archivo cambiado. El SHA de un árbol sale de su contenido: basta con compararlo.
  async function esPropio(gh, estado, commit, cambio) {
    const c = await siExiste(gh.pedir("ver-commit", "GET", `/git/commits/${commit}`));
    const padre = c?.parents?.length === 1 ? c.parents[0].sha : "";
    if (!SHA.test(padre) || c.message !== mensajeCommit(cambio.ruta, cambio.login)) return false;
    let arbolPadre = estado.arbol;
    if (padre !== estado.commit) {
      // La rama base avanzó: el padre tiene que seguir en su historia, o el PR traería también sus cambios. (Página 2: sin archivos.)
      const comparacion = await siExiste(gh.pedir("comparar", "GET", `/compare/${padre}...${estado.commit}?per_page=1&page=2`));
      if (comparacion?.status !== "ahead") return false;
      arbolPadre = (await siExiste(gh.pedir("ver-commit", "GET", `/git/commits/${padre}`)))?.tree?.sha;
      if (!SHA.test(arbolPadre ?? "")) return false;
    }
    const esperado = (await crearArbol(gh, arbolPadre, cambio))?.sha;
    return SHA.test(esperado ?? "") && c.tree?.sha === esperado;
  }

  // Un envío anterior pudo dejar la rama sin PR. El portal nunca borra ramas: GitHub no permite borrar «solo si sigue igual y
  // ningún PR la usa», y entre mirar y borrar alguien puede subir trabajo o abrir un PR. La rama se queda y se dice.
  async function ramaSuelta(gh, rama) {
    let hay = "quedó";
    try {
      if ((await commitDe(gh, rama)) === null) return {};
    } catch (e) {
      if (!(e instanceof ErrorGithub)) throw e;
      hay = "puede haber quedado";
    }
    return { rama, aviso: `En GitHub ${hay} la rama ${rama} de un envío anterior. Pide a quien administra el repositorio que la revise y la borre si ya no sirve.` };
  }

  function cuerpoPr(ctx, { login, ruta, nota, citas }) {
    const limpia = textoInerte(nota);
    return [
      "Propuesta enviada desde el portal de documentación.",
      "",
      `- Página: \`${`openwiki/${ruta}`.replace(/`/g, "'").replace(/@/g, "＠")}\``,
      `- La propuso: \`${login}\` (usuario de GitHub)`,
      ...(limpia ? ["", "Qué cambia, en palabras de quien la propuso:", "", `> «${limpia}»`] : []),
      ...(citas ? ["", "La propuesta cambia líneas con citas al código. Después de revisarla, corre `python3 tools/wiki_claims.py stamp` para registrarlas."] : []),
      "",
      "Una persona del equipo tiene que revisarla y fusionarla: el portal no fusiona nada.",
    ].join("\n");
  }

  // Cada propuesta gasta una sola plaza del día: volver a enviar la misma para completarla no gasta otra.
  async function limitarDia(login, rama) {
    const k = `wiki:propuestas:${login.toLowerCase()}:${new Date(ahora()).toISOString().slice(0, 10)}`;
    // Apuntarse y leer el orden de llegada van juntos: dos envíos iguales a la vez ven la misma plaza y ninguno se cuela.
    const [, , ramas] = await redis.exec([["SADD", k, rama], ["EXPIRE", k, DIA_S, "NX"], ["SMEMBERS", k]]);
    const plaza = ramas.indexOf(rama);
    if (plaza >= 0 && plaza < MAX_AL_DIA) return;
    await redis.exec([["SREM", k, rama]]);
    throw new HttpError(429, `Ya enviaste ${MAX_AL_DIA} propuestas hoy. Mañana puedes enviar más.`, { "retry-after": "3600" });
  }

  const conflicto = (pagina, extra) =>
    new HttpError(409, "La página cambió en GitHub mientras la editabas. Tu texto no se ha enviado.", undefined, { codigo: "conflicto", actual: pagina && { md: pagina.md, sha: pagina.sha }, ...extra });

  function leerPropuesta(body) {
    const { ruta, md, sha, nota = "", soloValidar = false } = body;
    if (!rutaValida(ruta)) throw noEncontrado();
    if (typeof md !== "string" || !md.isWellFormed() || md.includes("\0")) throw new HttpError(400, "El texto de la página no es válido");
    if (Buffer.byteLength(md, "utf8") > MAX_MD) throw new HttpError(413, "La página es demasiado grande: el máximo son 200 KB");
    if (!md.trim()) throw new HttpError(400, "La página no puede quedar vacía");
    if (typeof sha !== "string" || !SHA.test(sha)) throw new HttpError(400, "Falta la versión de la página que editaste");
    if (typeof nota !== "string" || nota.length > MAX_NOTA) throw new HttpError(400, `La explicación puede tener ${MAX_NOTA} caracteres como máximo`);
    if (typeof soloValidar !== "boolean") throw new HttpError(400, "Petición inválida");
    return { ruta, md, sha, nota, soloValidar };
  }

  // ¿Es un archivo de la wiki que se publica? Lo que empieza por «.», a cualquier nivel, no se publica.
  const publicado = (estado, ruta) =>
    ruta.startsWith("openwiki/") && !ruta.split("/").some((parte) => parte.startsWith(".")) && estado.archivos.has(ruta.slice("openwiki/".length));

  // Archivos que claims.json registra como citados por la wiki publicada: también guarda las citas del README, que el portal
  // no muestra. Si no se puede leer, ninguno.
  async function archivosRegistrados(gh, estado) {
    const claims = estado.archivos.get(".claims/claims.json");
    if (!claims || claims.size > MAX_CITADO) return [];
    try {
      const blob = await gh.pedir("claims", "GET", `/git/blobs/${claims.sha}`);
      return (leerRegistro(Buffer.from(String(blob?.content ?? ""), "base64").toString("utf8")) ?? []).filter((c) => publicado(estado, c.page)).map((c) => c.evidence.path);
    } catch (e) {
      if (e instanceof ErrorGithub) return [];
      throw e;
    }
  }

  async function revisar(gh, estado, pagina, { ruta, md }) {
    // Quien propone puede no tener acceso al código en GitHub. Solo se consultan los archivos que la wiki publicada ya cita;
    // de los demás se responde siempre lo mismo, existan o no, y sin preguntar a GitHub.
    let citados = null;
    const yaCitado = async (archivo) => {
      citados ??= new Set([...citasWiki(pagina.md, `openwiki/${ruta}`).map((c) => c.ruta), ...(await archivosRegistrados(gh, estado))]);
      return citados.has(archivo);
    };
    return validarWiki({
      md,
      original: pagina.md,
      pagina: `openwiki/${ruta}`,
      // Con el árbol incompleto no se puede afirmar que una página falta.
      existe: (p) => estado.incompleto || publicado(estado, p),
      leerLineas: async (archivo) => {
        if (!(await yaCitado(archivo))) return undefined;
        const bytes = await gh.archivo(archivo, estado.commit, MAX_CITADO);
        return bytes ? (lineasDeBytes(bytes) ?? undefined) : bytes;
      },
    });
  }

  async function proponer(ctx, login, propuesta) {
    const { ruta, md, sha, nota } = propuesta;
    const gh = await abrirRepo({ env, repo: ctx.repo, permisos: PROPONER, fetchFn, ahora });
    const rama = await ramaDe({ login, proyecto: ctx.proyecto, repo: ctx.repo, base: ctx.base, ruta, sha, md });
    // Antes que nada: si este mismo envío ya creó su PR (doble clic, respuesta perdida), se devuelve ese.
    const previo = await buscarPr(gh, ctx, rama);
    if (previo) return respuesta(200, { propuesta: previo, repetida: true });

    const estado = await leerBase(gh, ctx.base);
    const cambio = { ruta, md, login, modo: estado.archivos.get(ruta)?.mode ?? "100644" };
    if (!estado.archivos.has(ruta)) {
      const resto = await ramaSuelta(gh, rama);
      throw new HttpError(409, ["La página ya no existe en GitHub. Copia tu texto antes de salir.", resto.aviso].filter(Boolean).join(" "), undefined, { codigo: "borrada", ...resto });
    }
    const pagina = await leerPagina(gh, estado, ruta);
    if (pagina.sha !== sha) throw conflicto(pagina, await ramaSuelta(gh, rama));
    if (pagina.md === md) throw new HttpError(400, "No hay cambios que proponer", undefined, { codigo: "sin-cambios" });
    const revision = await revisar(gh, estado, pagina, propuesta);
    if (revision.errores.length) throw new HttpError(422, "Corrige esto antes de enviar la propuesta", undefined, { codigo: "validacion", ...revision });
    await limitarDia(login, rama);

    // Hasta crear la rama no queda nada visible en el repo: si algo falla aquí, basta con repetir.
    const arbol = await crearArbol(gh, estado.arbol, cambio);
    const commit = await gh.pedir("crear-commit", "POST", "/git/commits", { message: mensajeCommit(ruta, login), tree: arbol?.sha, parents: [estado.commit] });
    try {
      try {
        await gh.pedir("crear-rama", "POST", "/git/refs", { ref: `refs/heads/${rama}`, sha: commit?.sha });
      } catch (e) {
        if (!(e instanceof ErrorGithub) || e.estado !== 422) throw e;
        // La rama ya estaba: es de un envío igual a este. Solo se usa si no lleva nada más que este cambio.
        const actual = await commitDe(gh, rama);
        if (actual === null) throw e; // no era eso: GitHub no dejó crearla
        if (!(await esPropio(gh, estado, actual, cambio))) {
          throw new HttpError(409, `La rama ${rama} ya existe en GitHub con otro contenido. Pide a quien administra el repositorio que la borre y vuelve a enviar.`, undefined, { codigo: "rama", rama });
        }
      }
      let pr;
      try {
        pr = await gh.pedir("crear-pr", "POST", "/pulls", { title: tituloDe(ruta), head: rama, base: ctx.base, body: cuerpoPr(ctx, { login, ruta, nota, citas: revision.avisos.some((a) => /\bcita\b/i.test(a.mensaje)) }) });
      } catch (e) {
        if (!(e instanceof ErrorGithub)) throw e;
        // Otro envío igual pudo ganar la carrera, o la respuesta se perdió con el PR ya creado.
        const hecho = await buscarPr(gh, ctx, rama).catch(() => null);
        if (hecho) return respuesta(200, { propuesta: hecho, repetida: true });
        throw e;
      }
      const url = enlaceGithub(pr?.html_url);
      if (!url) throw new ErrorGithub(0, "crear-pr");
      return respuesta(201, { propuesta: { url, numero: Number(pr.number), estado: "abierta" }, repetida: false });
    } catch (e) {
      const rechazo = e instanceof ErrorGithub && e.estado >= 400 && e.estado < 500;
      if (!(e instanceof ErrorGithub) || (e.paso === "crear-rama" && rechazo)) throw e;
      const mensaje =
        e.paso === "crear-pr" && rechazo
          ? `GitHub no aceptó abrir la propuesta y quedó la rama ${rama}. Avisa a un administrador para que revise los permisos de la GitHub App. Después, vuelve a enviarla sin cambiar el texto y se completará.`
          : `La propuesta quedó a medias: puede existir la rama ${rama} sin su propuesta. Vuelve a enviarla sin cambiar el texto y se completará.`;
      throw new HttpError(502, mensaje, undefined, { codigo: "a-medias", rama });
    }
  }

  // Un fallo de GitHub se cuenta sin su respuesta, que podría traer datos del repo.
  function errorPublico(e) {
    if (e.estado === 404 && e.paso === "instalacion") return new HttpError(503, "La GitHub App del portal no está instalada en el repositorio de este proyecto. Avisa a un administrador.", undefined, { codigo: "sin-instalar" });
    if (e.estado === 401 || e.estado === 403 || e.estado === 422) return new HttpError(502, "GitHub no aceptó la petición: revisa los permisos de la GitHub App.", undefined, { codigo: "permisos" });
    if (e.estado === 404 && e.paso === "rama") return new HttpError(502, "No se encontró en GitHub la rama de este proyecto. Avisa a un administrador.", undefined, { codigo: "rama-base" });
    return new HttpError(502, "No se pudo hablar con GitHub. Inténtalo de nuevo en unos minutos.", undefined, { codigo: "github" });
  }

  async function configuracion() {
    const faltan = faltanDeApp(env);
    if (faltan.length) return { activa: false, faltan, problema: "" };
    try {
      await importarClave(env.GITHUB_APP_PRIVATE_KEY);
      return { activa: Boolean(redis), faltan: redis ? [] : ["DB"], problema: "" };
    } catch (e) {
      return { activa: false, faltan: [], problema: e.message };
    }
  }

  async function atender(request) {
    if (request.method !== "GET" && request.method !== "POST") throw new HttpError(405, "Método no permitido", { allow: "GET, POST" });
    rechazarBearer(request);
    const login = await exigirSesion(request, env);
    const q = new URL(request.url).searchParams;
    const config = await configuracion();

    if (request.method === "GET" && q.has("estado")) {
      if (!(await esAdmin(login, { env, db: env?.DB }))) throw new HttpError(403, "Se requiere permiso de administrador");
      return respuesta(200, config);
    }
    // ¿Se muestra «Proponer cambio»? Un proyecto que no se puede ver responde igual que uno que no existe.
    if (request.method === "GET" && !q.has("ruta")) return respuesta(200, { puede: config.activa && Boolean((await contexto(login, q.get("proyecto")))?.puede) });

    if (request.method === "POST") exigirEscritura(request);
    if (!config.activa) throw new HttpError(503, "Proponer cambios desde el portal no está configurado. Usa «Editar en GitHub».", undefined, { codigo: "apagada" });

    if (request.method === "GET") {
      const ctx = await exigirEditor(login, q.get("proyecto"));
      if (!rutaValida(q.get("ruta"))) throw noEncontrado();
      await limitar(redis, "wiki-leer", login, { limite: 30, aviso: "Demasiadas lecturas" });
      const gh = await abrirRepo({ env, repo: ctx.repo, permisos: LEER, fetchFn, ahora });
      const { md, sha } = await leerPagina(gh, await leerBase(gh, ctx.base), q.get("ruta"));
      return respuesta(200, { md, sha });
    }

    const body = await leerCuerpo(request, MAX_BODY);
    const ctx = await exigirEditor(login, body.proyecto);
    const propuesta = leerPropuesta(body);
    if (!propuesta.soloValidar) {
      await limitar(redis, "wiki-proponer", login, { limite: 5, aviso: "Demasiados envíos" });
      return await proponer(ctx, login, propuesta);
    }
    await limitar(redis, "wiki-validar", login, { limite: 20, aviso: "Demasiadas comprobaciones" });
    const gh = await abrirRepo({ env, repo: ctx.repo, permisos: LEER, fetchFn, ahora });
    const estado = await leerBase(gh, ctx.base);
    const pagina = await leerPagina(gh, estado, propuesta.ruta);
    if (pagina.sha !== propuesta.sha) throw conflicto(pagina);
    return respuesta(200, await revisar(gh, estado, pagina, propuesta));
  }

  return async function handler(request) {
    try {
      return await atender(request);
    } catch (e) {
      const err = e instanceof ErrorGithub ? errorPublico(e) : e;
      if (err instanceof HttpError) return respuesta(err.status, { error: err.message, ...err.extra }, err.headers);
      return respuesta(503, { error: "Proponer cambios no está disponible ahora. Inténtalo más tarde." });
    }
  };
}
