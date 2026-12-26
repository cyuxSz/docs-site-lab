// Login con GitHub para todo el portal (núcleo que usa worker/index.mjs).
// Solo entra quien pertenece a ALLOWED_ORG o está en ALLOWED_USERS.
//
// Variables de entorno (secrets de Wrangler: wrangler secret put <NOMBRE>, o .dev.vars en local):
//   GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET  OAuth App de GitHub (callback: https://<dominio>/auth/callback)
//   SESSION_SECRET                          32+ caracteres aleatorios para firmar la cookie
//   ALLOWED_ORG                             p. ej. vanttec (requiere que la org permita la OAuth App)
//   ALLOWED_USERS                           opcional, logins separados por coma (respaldo si la org restringe apps)
import { canAccess } from "../access.config.js";
import { COOKIE, SESSION_DAYS, sign, verify, cookies, sesionCerrada } from "./sesion.mjs";
import { HttpError, respuesta, exigirMismoOrigen, ERROR_TOKEN, ERROR_AMBOS, ERROR_TOKENS_NO_DISPONIBLES, CABECERAS_401_BEARER } from "./api-comun.mjs";
import { sinBarraFinal } from "./normalizar-ruta.mjs";
import { decodificar } from "./decodificar-ruta.mjs";
import { esAdmin, esEditorDeAlgunHardware } from "./roles-core.mjs";
import {
  resolverBearer,
  marcarPuerta,
  revocarDispositivo,
  revocarTodos,
  revocarPropio,
  listarTokensSubida,
  crearTokenSubida,
  MAX_TOKENS_SUBIDA,
  nombreValido,
} from "./dispositivos-core.mjs";
import {
  esc,
  RUTA_PAGINA,
  RUTA_REVOCAR,
  RUTA_TOKEN,
  RE_ID,
  ESTILOS,
  TEXTO_TOPE,
  HTML_LOGIN_DE_NUEVO,
  tokenCsrf,
  csrfValido,
  csrfToken,
  csrfTokenValido,
  leerFormulario,
  htmlDispositivos,
  htmlTokenCreado,
} from "./dispositivos-paginas.mjs";
import { permitidaConSubida, ERROR_ALCANCE, CODIGO_ALCANCE } from "./alcance-subida.mjs";
import { SCRIPT_LIMPIEZA, HASH_LIMPIEZA } from "./salida-limpieza.mjs";

// Archivos de la interfaz, sin contenido de los proyectos: no gastan una consulta de sesión cerrada cada uno.
const RE_INTERFAZ = /^\/(?:_astro|vendor)\//;
const NO_STORE = { "Cache-Control": "private, no-store" };
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");

const setCookie = (name, value, maxAge) =>
  `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

// Las respuestas del login llevan sus propias cabeceras de seguridad.
const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

function redirect(location, extraCookies = [], extraHeaders = {}) {
  const headers = new Headers({ ...SECURITY_HEADERS, ...extraHeaders, Location: location });
  for (const c of extraCookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

// title y message son HTML fijo del login; todo dato externo (login, org, nombres de token) pasa antes por esc().
// Opciones: `formularios` añade form-action 'self' a la CSP (no hereda de default-src), `estilos` es CSS fijo que se
// suma al de base, `headers` son cabeceras extra (p. ej. Allow en un 405) y `referrerPolicy` sustituye a no-referrer
// (un solo valor): solo para una página con formulario, porque con no-referrer el navegador envía `Origin: null`.
// `script` es un script en línea fijo (nunca datos de la petición) que la CSP autoriza solo por su hash `scriptHash`.
const ESTILOS_SIGNED_OUT =
  ":root{color-scheme:light dark}p[data-limpieza]:empty{margin:0}@media (prefers-color-scheme: light) {body{background:#f6f8fa;color:#0f1b2a}a{color:#0b7a8a}}";

function page(status, title, message, { formularios = false, estilos = "", headers = {}, referrerPolicy = SECURITY_HEADERS["Referrer-Policy"], script = "", scriptHash = "" } = {}) {
  const conScript = Boolean(script && scriptHash);
  const html = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>body{font:16px/1.6 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:radial-gradient(120% 80% at 50% -10%,#01165c,#010c3d 45%,#01052a);color:#eef3fb}main{max-width:420px;padding:24px;text-align:center}a{color:#49c1d2}ol{text-align:left}${estilos}</style>
<main><h1>${title}</h1><div>${message}</div></main>${conScript ? `<script>${script}</script>` : ""}</html>`;
  return new Response(html, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "Referrer-Policy": referrerPolicy,
      "content-type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; ${conScript ? `script-src 'sha256-${scriptHash}'; ` : ""}style-src 'unsafe-inline'; frame-ancestors 'none'${formularios ? "; form-action 'self'" : ""}`,
      ...headers,
    },
  });
}

// Solo rutas del mismo sitio. Los navegadores tratan "\" como "/", así que "/\evil.com" sería "//evil.com".
const safeTarget = (back) => (typeof back === "string" && /^\/(?![/\\])[^\s\\]*$/.test(back) ? back : "/");

async function gh(path, token) {
  return fetch(`https://api.github.com${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "docs-site-lab" },
  });
}

// Devuelve "si", "no" o "incierto". Solo "si" deja entrar. "no" es una negativa concluyente (y revoca los tokens
// del login): GitHub contestó que no es miembro. "incierto" es todo lo demás (5xx, límite de tasa, un 403
// de la membresía, o que falte ALLOWED_ORG): no se entra, pero tampoco se revoca nada.
async function comprobarAcceso(login, token, env) {
  const users = (env.ALLOWED_USERS || "").split(",").map((u) => u.trim().toLowerCase()).filter(Boolean);
  if (users.includes(login.toLowerCase())) return "si";
  const org = env.ALLOWED_ORG;
  // Sin organización configurada (puede ser un error del operador) nadie pierde sus tokens por no estar en la lista.
  if (!org) return "incierto";
  // Si la org aprobó la OAuth App, esto ve también a los miembros con membresía privada.
  const res = await gh(`/user/memberships/orgs/${encodeURIComponent(org)}`, token);
  if (res.ok && (await res.json()).state === "active") return "si";
  // Si la org restringe apps de terceros, solo se pueden ver los miembros con membresía pública.
  const pub = await fetch(`https://api.github.com/orgs/${encodeURIComponent(org)}/public_members/${encodeURIComponent(login)}`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "docs-site-lab" },
  });
  if (pub.status === 204) return "si";
  // Concluyente solo si la membresía responde 200 (no activa) o 404, y además el miembro público responde exactamente
  // 404. Un 403 de la membresía nunca lo es: GitHub lo usa también para el límite de tasa y para la organización que
  // restringe la OAuth App, y no se intenta distinguirlos. Tampoco lo es un 5xx, 429 o 401.
  return (res.status === 200 || res.status === 404) && pub.status === 404 ? "no" : "incierto";
}

// ---------- Revocación del token propio ----------

// POST /auth/app/revocar: solo con Bearer y siempre JSON. Un token de subida solo llega aquí porque la lista blanca de
// la puerta de manejarLogin lo admite. Credencial primero, método después. La revocación no lee el cuerpo ni la query:
// un token solo se revoca a sí mismo.
async function manejarRevocarPropio(request, env, bearer) {
  if (bearer.estado !== "ok") return respuesta(401, { error: "Token requerido" }, CABECERAS_401_BEARER);
  if (request.method !== "POST") return respuesta(405, { error: "Método no permitido" }, { allow: "POST" });
  try {
    // Con Bearer, Origin puede faltar, pero si viene tiene que ser el propio.
    exigirMismoOrigen(request);
    // "revocado" y "ya-revocado" dejan el token fuera (idempotente). Si no se pudo identificar el token de la petición
    // no se borró nada: el token sigue vivo y el cliente no puede creer que cerró sesión.
    if ((await revocarPropio(request, env)) === "no-identificado") return respuesta(503, { error: ERROR_TOKENS_NO_DISPONIBLES });
    return respuesta(200, { ok: true });
  } catch (e) {
    if (e instanceof HttpError) return respuesta(e.status, { error: e.message }, e.headers);
    // Fallo de D1: sin detalles al cliente y sin registrar nada de la petición. Si era el borrado, el token sigue vivo.
    return respuesta(503, { error: ERROR_TOKENS_NO_DISPONIBLES });
  }
}

// ---------- Dispositivos: página del navegador ----------

const RUTA_REVOCAR_PROPIO = "/auth/app/revocar";
const MAX_FORMULARIO = 1024;
const VOLVER_DISPOSITIVOS = `<p><a href="${RUTA_PAGINA}">Volver a Dispositivos</a></p>`;
const paginaDisp = (status, title, message, headers) => page(status, title, message, { formularios: true, estilos: ESTILOS, headers });
const errorDisp = (status, title, texto, headers) => paginaDisp(status, title, `<p>${texto}</p>${VOLVER_DISPOSITIVOS}`, headers);
const noDisponible = () => errorDisp(503, "Dispositivos no disponibles", "Inténtalo de nuevo en un momento.");

const TEXTO_CREAR = "El token se crea desde la página de dispositivos.";

// POST /auth/dispositivos/token: el formulario «Crear token» de la sección «Tokens de subida». Solo con la cookie de
// sesión (ya comprobada por quien llama). Es la única ruta que emite tokens de subida. El login sale de la sesión y
// el id de la fila, del formulario que pintó el servidor (ligado a la sesión por el anti-CSRF). El token solo aparece
// en el HTML de la respuesta 200: ni en una cabecera, ni en una redirección, ni en un log, ni en una variable que
// sobreviva a la petición. Ninguna página de error lleva formulario.
async function manejarCrearToken(request, env, sesion, valorCookie, { proyectos, restringidos }) {
  if (request.method !== "POST") return errorDisp(405, "Método no permitido", TEXTO_CREAR, { Allow: "POST" });
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) return errorDisp(403, "Solicitud no permitida", TEXTO_CREAR);
  if (!/^application\/x-www-form-urlencoded\s*(;|$)/i.test(request.headers.get("content-type") || "")) {
    return errorDisp(415, "Formato no admitido", TEXTO_CREAR);
  }
  let campos;
  try {
    campos = await leerFormulario(request, MAX_FORMULARIO);
  } catch {
    return errorDisp(400, "Solicitud inválida", "No se pudo leer el formulario.");
  }
  if (!campos) return errorDisp(413, "Solicitud demasiado grande", TEXTO_CREAR);
  // Anti-CSRF propio, sobre el id recibido tal cual: un id que falte, se repita, esté mal formado o no sea el que se
  // pintó para esta sesión da el mismo 403 que un csrf que no casa.
  const id = campos.get("id");
  const unaVez = campos.getAll("id").length === 1 && campos.getAll("csrf").length === 1;
  if (!unaVez || !(await csrfTokenValido(env.SESSION_SECRET, valorCookie, id, campos.get("csrf")))) {
    return errorDisp(403, "El formulario caducó", "Vuelve a la página de dispositivos e inténtalo de nuevo.");
  }
  // Login reciente, medido también al enviar. Sin 302: es la respuesta a un POST y la cookie no se toca.
  if (!sesionReciente(sesion)) return paginaDisp(401, "Vuelve a iniciar sesión", `<p>${HTML_LOGIN_DE_NUEVO}</p>`);
  const login = sesion.login;
  if (!(await esEditorDeAlgunHardware(login, { env, db: env?.DB, proyectos, restringidos }))) {
    return errorDisp(403, "Sin permiso", "Solo los editores de hardware pueden crear tokens de subida.");
  }
  const nombre = campos.getAll("nombre").length === 1 ? nombreValido(campos.get("nombre")) : null;
  if (nombre === null) return errorDisp(400, "Nombre no válido", "Escribe un nombre de 1 a 60 caracteres.");
  if (!env.DB) return noDisponible();
  let creado;
  try {
    creado = await crearTokenSubida(env.DB, { login, nombre, id });
    // Un administrador pudo cerrar las sesiones mientras se creaba: ese token no debe sobrevivir.
    if (creado.estado === "creado" && (await sesionCerrada(env.DB, sesion))) {
      await revocarDispositivo(env.DB, login, id);
      return paginaDisp(401, "Vuelve a iniciar sesión", `<p>${HTML_LOGIN_DE_NUEVO}</p>`);
    }
  } catch {
    // Fallo de D1: sin detalles al cliente y sin registrar nada de la petición.
    return noDisponible();
  }
  if (creado.estado === "repetido") return errorDisp(409, "Este token ya se creó", "El token solo se muestra una vez. Si no lo copiaste, revócalo y crea otro.");
  if (creado.estado !== "creado") return errorDisp(409, "Límite de tokens", TEXTO_TOPE);
  // 200 directo, no una redirección: el token no va en Location ni en ninguna otra cabecera. Sin formulario: no-referrer.
  return page(200, "Token creado", htmlTokenCreado({ nombre, token: creado.token, expira: creado.expira }), { estilos: ESTILOS });
}

// GET /auth/dispositivos (página), POST /auth/dispositivos/revocar y POST /auth/dispositivos/token (formularios): solo
// con la cookie de sesión. El login sale de la sesión, nunca del formulario.
async function manejarPaginaDispositivos(request, env, path, valorCookie, { proyectos, restringidos } = {}) {
  const sesion = await verify(valorCookie, env.SESSION_SECRET).catch(() => null);
  const login = sesion && typeof sesion.login === "string" && sesion.login ? sesion.login : null;
  if (!login) return redirect(`/auth/login?next=${encodeURIComponent(RUTA_PAGINA)}`);

  if (path === RUTA_TOKEN) return manejarCrearToken(request, env, sesion, valorCookie, { proyectos, restringidos });

  if (path === RUTA_PAGINA) {
    if (request.method !== "GET") return errorDisp(405, "Método no permitido", "Esta página solo se puede abrir.", { Allow: "GET" });
    if (!env.DB) return noDisponible();
    try {
      const tokens = await listarTokensSubida(env.DB, login);
      const editor = await esEditorDeAlgunHardware(login, { env, db: env?.DB, proyectos, restringidos });
      // La sección solo aparece a quien es editor o conserva tokens (tiene que poder revocarlos). El formulario solo
      // se ofrece a un editor con login reciente y por debajo del tope; en el tope manda su aviso.
      let subida = null;
      if (editor || tokens.length) {
        let crear = null;
        if (editor && tokens.length >= MAX_TOKENS_SUBIDA) crear = "tope";
        else if (editor && !sesionReciente(sesion)) crear = "login";
        else if (editor) {
          // Id público de la fila que crearía este formulario: nuevo cada vez que se pinta la página.
          const id = b64url(crypto.getRandomValues(new Uint8Array(16)));
          crear = { id, csrf: await csrfToken(env.SESSION_SECRET, valorCookie, id) };
        }
        subida = { tokens, crear };
      }
      // Página con formularios: same-origin para que sus POST lleven el Origin real (decisión 9 del 1B-1).
      const html = htmlDispositivos(await tokenCsrf(env.SESSION_SECRET, valorCookie), subida);
      return page(200, "Dispositivos", html, { formularios: true, estilos: ESTILOS, referrerPolicy: "same-origin" });
    } catch {
      return noDisponible();
    }
  }

  if (request.method !== "POST") return errorDisp(405, "Método no permitido", "La revocación se envía desde la página de dispositivos.", { Allow: "POST" });
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) return errorDisp(403, "Solicitud no permitida", "La revocación se envía desde la página de dispositivos.");
  if (!/^application\/x-www-form-urlencoded\s*(;|$)/i.test(request.headers.get("content-type") || "")) {
    return errorDisp(415, "Formato no admitido", "La revocación se envía desde la página de dispositivos.");
  }
  let campos;
  try {
    campos = await leerFormulario(request, MAX_FORMULARIO);
  } catch {
    return errorDisp(400, "Solicitud inválida", "No se pudo leer el formulario.");
  }
  if (!campos) return errorDisp(413, "Solicitud demasiado grande", "La revocación se envía desde la página de dispositivos.");
  if (!(await csrfValido(env.SESSION_SECRET, valorCookie, campos.get("csrf")))) {
    return errorDisp(403, "El formulario caducó", "Vuelve a la página de dispositivos e inténtalo de nuevo.");
  }
  const id = campos.get("id");
  if (typeof id !== "string" || !RE_ID.test(id)) return errorDisp(400, "Dispositivo inválido", "Vuelve a la página de dispositivos e inténtalo de nuevo.");
  if (!env.DB) return noDisponible();
  try {
    // El resultado no se mira: un id de otro login y uno inexistente reciben la misma respuesta que un borrado.
    await revocarDispositivo(env.DB, login, id);
  } catch {
    return noDisponible();
  }
  return new Response(null, { status: 303, headers: { ...SECURITY_HEADERS, Location: RUTA_PAGINA } });
}

// ---------- Login reciente ----------

// `iat` (ms) lo pone el callback al confirmar el acceso. Emitir un token de subida exige haber pasado por
// /auth/callback (comprobarAcceso) hace 10 minutos como mucho. Se toleran 60 s de `iat` en el futuro por desfase de
// reloj entre máquinas. El resto del portal no mira `iat`. El reloj se lee en cada petición.
const VENTANA_LOGIN_MS = 10 * 60_000;
const DESFASE_LOGIN_MS = 60_000;

// true si la sesión ya verificada es válida y reciente. Una cookie sin `iat`, con uno que no sea un número finito,
// antiguo o demasiado adelantado no es reciente.
function sesionReciente(sesion) {
  if (!sesion || typeof sesion.login !== "string" || !sesion.login) return false;
  if (typeof sesion.iat !== "number" || !Number.isFinite(sesion.iat)) return false;
  const edad = Date.now() - sesion.iat;
  return edad >= -DESFASE_LOGIN_MS && edad <= VENTANA_LOGIN_MS;
}

// Rutas pensadas para un navegador: con un token válido responden 400 JSON (ni OAuth, ni cookies, ni HTML). La puerta de
// alcance ya las cierra antes; esto es defensa en profundidad.
const RUTAS_NAVEGADOR = new Set(["/auth/login", "/auth/callback", "/auth/logout", "/auth/signed-out", RUTA_PAGINA, RUTA_REVOCAR, RUTA_TOKEN]);

// continuar(extraHeaders) sirve el contenido ya autenticado (env.ASSETS.fetch en el Worker).
// `proyectos` es la lista de projects.json: solo decide quién es editor para los tokens de subida. Sin ella nadie lo es.
export async function manejarLogin(request, env, { continuar, restringidos, proyectos } = {}) {
  const url = new URL(request.url);
  // Se ignora la barra final: /auth/login/ es /auth/login.
  const path = sinBarraFinal(url.pathname);
  const { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, SESSION_SECRET } = env;
  if (!GITHUB_CLIENT_ID || !GITHUB_CLIENT_SECRET || !SESSION_SECRET || SESSION_SECRET.length < 32) {
    return page(503, "Login sin configurar", `Faltan GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET o SESSION_SECRET (32+ caracteres) en la configuración.`);
  }
  // Token de subida: con `Authorization: Bearer` la petición se autentica solo con el token y las respuestas de
  // error son JSON en cualquier ruta (nunca una redirección ni un asset). Otros esquemas siguen el flujo de cookie.
  const bearer = await resolverBearer(request, env);
  if (bearer.estado === "ambos") return respuesta(400, { error: ERROR_AMBOS });
  if (bearer.estado === "no-disponible") return respuesta(503, { error: ERROR_TOKENS_NO_DISPONIBLES });
  if (bearer.estado === "invalido") return respuesta(401, { error: ERROR_TOKEN }, CABECERAS_401_BEARER);
  const conBearer = bearer.estado === "ok";
  // Puerta de alcance: todo Bearer válido es un token de subida y solo pasa por la lista blanca de
  // lib/alcance-subida.mjs. Va antes de cualquier despacho: lo que no está en la lista (también una ruta nueva) responde
  // 403 sin leer el cuerpo ni tocar D1. Un tipo que no sea `subida` con alcance `subida` no tiene lista: todo le responde 403.
  if (conBearer) {
    const permitida = bearer.tipo === "subida" && bearer.alcance === "subida" && permitidaConSubida(request.method, path, url.searchParams);
    if (!permitida) return respuesta(403, { error: ERROR_ALCANCE, codigo: CODIGO_ALCANCE });
    marcarPuerta(request);
  }
  if (path === RUTA_REVOCAR_PROPIO) return manejarRevocarPropio(request, env, bearer);
  // /auth/logout con Bearer no revoca el token ni finge cerrar sesión: para eso está POST /auth/app/revocar.
  if (conBearer && RUTAS_NAVEGADOR.has(path)) return respuesta(400, { error: "Ruta solo para navegador" });
  const jar = cookies(request);

  if (path === "/auth/login") {
    const back = safeTarget(url.searchParams.get("next"));
    const state = b64url(crypto.getRandomValues(new Uint8Array(24)));
    const auth = new URL("https://github.com/login/oauth/authorize");
    auth.searchParams.set("client_id", GITHUB_CLIENT_ID);
    auth.searchParams.set("redirect_uri", `${url.origin}/auth/callback`);
    auth.searchParams.set("scope", "read:org");
    auth.searchParams.set("state", state);
    const pending = JSON.stringify({ state, back });
    return redirect(auth.toString(), [setCookie("oauth_state", pending, 600)]);
  }

  if (path === "/auth/callback") {
    let pending = {};
    try {
      pending = JSON.parse(jar.oauth_state || "{}");
    } catch {}
    const { state, back } = pending;
    if (!state || url.searchParams.get("state") !== state) return page(400, "Sesión expirada", 'Vuelve a <a href="/auth/login">iniciar sesión</a>.');
    // Con GitHub caído o una respuesta que no es JSON se dice, en vez de acabar en el error genérico de Cloudflare.
    let token;
    let user;
    let acceso;
    try {
      const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: GITHUB_CLIENT_ID, client_secret: GITHUB_CLIENT_SECRET, code: url.searchParams.get("code"), redirect_uri: `${url.origin}/auth/callback` }),
      });
      token = (await tokenRes.json()).access_token;
      if (!token) return page(401, "No se pudo iniciar sesión", 'GitHub no devolvió un token. <a href="/auth/login">Reintentar</a>.');
      user = await (await gh("/user", token)).json();
      acceso = user.login ? await comprobarAcceso(user.login, token, env) : "incierto";
    } catch {
      return page(502, "GitHub no responde", '<p>No se pudo comprobar tu cuenta. Suele ser algo pasajero.</p><p><a href="/auth/login">Reintentar</a></p>');
    }
    if (acceso !== "si") {
      // Quien pierde el acceso pierde también sus tokens. Solo con una negativa concluyente, y si el
      // borrado falla (sin binding o D1 caído) la respuesta es el mismo 403, sin detalles.
      if (acceso === "no" && env.DB) {
        try {
          await revocarTodos(env.DB, user.login);
        } catch {}
      }
      const org = env.ALLOWED_ORG || "";
      const who = esc(user.login || "?");
      if (!org) return page(403, "Sin acceso", `<p>@${who} no está en la lista de acceso.</p><p><a href="/auth/login">Reintentar</a></p>`);
      return page(
        403,
        "Sin acceso",
        `<p>No se pudo confirmar que @${who} pertenece a ${esc(org)}. Probablemente tu membresía es privada:</p><ol><li>Abre <a href="https://github.com/orgs/${encodeURIComponent(org)}/people">la página de miembros de la org</a>.</li><li>Búscate con tu usuario.</li><li>En tu fila, cambia la visibilidad de "Private" a "Public".</li><li>Vuelve a intentarlo: <a href="/auth/login">iniciar sesión</a>.</li></ol><p>O pide a un admin que apruebe la app.</p>`,
      );
    }
    // `iat`: el instante en que se confirmó el acceso (ms, como `exp`). La emisión de tokens de subida lo exige reciente.
    const ahora = Date.now();
    const session = await sign({ login: user.login, exp: ahora + SESSION_DAYS * 864e5, iat: ahora }, SESSION_SECRET);
    return redirect(safeTarget(back), [setCookie(COOKIE, session, SESSION_DAYS * 86400), setCookie("oauth_state", "", 0)]);
  }

  if (path === "/auth/logout") {
    // Un enlace de otro sitio no debe poder cerrar la sesión: con Sec-Fetch-Site distinto de same-origin/none se pide
    // confirmación. Sin la cabecera se conserva el comportamiento de siempre.
    const cabeceraSfs = request.headers.get("sec-fetch-site");
    const sfs = cabeceraSfs === null ? null : cabeceraSfs.trim().toLowerCase();
    if (sfs !== null && sfs !== "same-origin" && sfs !== "none") {
      return page(200, "¿Cerrar la sesión?", '<p>Llegaste aquí desde otro sitio. Si quieres cerrar la sesión, confírmalo.</p><p><a href="/auth/logout">Cerrar sesión</a></p><p><a href="/">Volver al portal</a></p>');
    }
    // Solo "cache": borra la caché HTTP. La cookie se borra con Set-Cookie y lo demás lo limpia el cliente al salir.
    return redirect("/auth/signed-out", [setCookie(COOKIE, "", 0)], { "Clear-Site-Data": '"cache"' });
  }
  if (path === "/auth/signed-out") {
    // Limpia lo guardado en el dispositivo solo si no hay sesión válida y Sec-Fetch-Site está presente y vale
    // same-origin o none (misma normalización que /auth/logout). Sin la cabecera no se distingue un clic propio de un
    // sitio externo que encadena /auth/logout → /auth/signed-out: se ofrece un enlace a esta misma ruta, que el
    // navegador que sí manda la cabecera pide como same-origin.
    const estilos = ESTILOS_SIGNED_OUT;
    const cabecera = request.headers.get("sec-fetch-site");
    const origenPropio = cabecera !== null && ["same-origin", "none"].includes(cabecera.trim().toLowerCase());
    const conSesion = Boolean(await verify(jar[COOKIE], SESSION_SECRET).catch(() => null));
    if (cabecera === null && !conSesion) {
      return page(200, "Sesión cerrada", '<p><a href="/auth/login">Entrar de nuevo</a></p><p><a href="/auth/signed-out">Borrar lo guardado en este dispositivo</a></p>', { estilos });
    }
    if (!origenPropio || conSesion) return page(200, "Sesión cerrada", '<a href="/auth/login">Entrar de nuevo</a>', { estilos });
    return page(200, "Sesión cerrada", '<p><a href="/auth/login">Entrar de nuevo</a></p><p role="status" data-limpieza></p>', {
      estilos,
      script: SCRIPT_LIMPIEZA,
      scriptHash: HASH_LIMPIEZA,
    });
  }
  // Sesiones cerradas por un administrador: la cookie sigue bien firmada, pero ya no vale. Se trata como «sin sesión».
  if (!conBearer && jar[COOKIE] && env.DB && !RE_INTERFAZ.test(url.pathname)) {
    const actual = await verify(jar[COOKIE], SESSION_SECRET).catch(() => null);
    let cerrada = false;
    try {
      cerrada = Boolean(actual) && (await sesionCerrada(env.DB, actual));
    } catch {
      // Sin D1 no se sabe. Las APIs y los tokens se cortan; las páginas ya publicadas siguen como hasta ahora.
      if (path === RUTA_PAGINA || path === RUTA_REVOCAR || path === RUTA_TOKEN) return noDisponible();
      if (/^\/+api(?:\/|$)/i.test(decodificar(url.pathname) ?? "/api")) return respuesta(503, { error: "No se pudo comprobar la sesión" });
      // Tampoco se confirma de quién es: la app renovaría lo guardado en el dispositivo. Un 503 no echa a nadie.
      if (path === "/auth/me") return respuesta(503, { error: "No se pudo comprobar la sesión" });
    }
    if (cerrada) delete jar[COOKIE];
  }
  if (path === RUTA_PAGINA || path === RUTA_REVOCAR || path === RUTA_TOKEN) return manejarPaginaDispositivos(request, env, path, jar[COOKIE], { proyectos, restringidos });

  const session = conBearer ? { login: bearer.login } : await verify(jar[COOKIE], SESSION_SECRET).catch(() => null);
  const noStore = { headers: { "Cache-Control": "private, no-store" } };
  if (!session) {
    if (path === "/auth/me") return Response.json({ login: null }, { status: 401, ...noStore });
    // Un fetch no puede seguir el OAuth de GitHub: la API responde 401 JSON en vez de redirigir.
    if (path === "/api" || path.startsWith("/api/")) return Response.json({ error: "Sesión requerida" }, { status: 401, ...noStore });
    return redirect(`/auth/login?next=${encodeURIComponent(url.pathname + url.search)}`);
  }
  if (path === "/auth/me") {
    // Con Bearer (vts_) la respuesta no cambia; con la cookie, `admin` solo decide si se ve el enlace del panel.
    if (conBearer) return Response.json({ login: session.login }, noStore);
    const admin = await esAdmin(session.login, { env, db: env?.DB });
    return Response.json({ login: session.login, admin: admin === true }, noStore);
  }
  if (!canAccess(session.login, url.pathname, restringidos)) {
    if (conBearer) return respuesta(403, { error: "Sin acceso a este proyecto" });
    return page(403, "Este proyecto es privado", `<p>@${esc(session.login)} no tiene acceso a este proyecto.</p><p>Pide acceso a quien administra el portal.</p><p><a href="/">Volver al portal</a></p>`);
  }
  const decoded = decodificar(url.pathname);
  const segs = decoded === null ? null : decoded.split(/[/\\]/).filter((s) => s && s !== ".");
  if (segs === null || segs.includes("..")) {
    if (conBearer) return respuesta(403, { error: "Ruta no permitida" });
    return page(403, "Acceso denegado", `<p>Ruta no válida.</p><p><a href="/">Volver al portal</a></p>`);
  }
  const seg0 = segs[0]?.toLowerCase();
  const seg1 = segs[1]?.toLowerCase();
  if (seg0 === "admin" || (seg0 === "api" && seg1 === "admin")) {
    // Ningún Bearer entra en la administración: solo la cookie de un admin.
    if (conBearer) return respuesta(403, { error: "Se requiere permiso de administrador" });
    if (!(await esAdmin(session.login, { env, db: env?.DB }))) {
      if (seg0 === "api") return respuesta(403, { error: "Se requiere permiso de administrador" });
      return page(403, "Acceso denegado", `<p>@${esc(session.login)} no tiene permisos de administración.</p><p><a href="/">Volver al portal</a></p>`);
    }
  }
  return continuar(NO_STORE);
}
