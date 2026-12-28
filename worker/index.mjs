// Worker de Cloudflare: login de GitHub (lib/login-core.mjs) delante de los static assets de dist/.
// Las cabeceras de seguridad se aplican a mano aquí.
import { manejarLogin } from "../lib/login-core.mjs";
import { decodificar } from "../lib/decodificar-ruta.mjs";
import { sinBarraFinal } from "../lib/normalizar-ruta.mjs";
import { crearHandler as crearComentarios } from "../lib/comentarios-core.mjs";
import { crearHandler as crearArchivos } from "../lib/archivos-core.mjs";
import { crearLector } from "../lib/archivos-software.mjs";
import { clienteD1 } from "../lib/almacen-d1.mjs";
import { crearAlmacenR2 } from "../lib/almacen-r2.mjs";
import { crearHandler as crearHardware } from "../lib/hardware-core.mjs";
import { crearHandler as crearRoles } from "../lib/roles-core.mjs";
import { crearHandler as crearProyectos, cargarProyectosRuntime } from "../lib/proyectos-core.mjs";
import { crearHandler as crearBorrado } from "../lib/borrado-core.mjs";
import { crearHandler as crearWiki } from "../lib/wiki-core.mjs";
import PROYECTOS from "../projects.json" with { type: "json" };
import electronica from "../plantillas/electronica.json" with { type: "json" };
import mecanica from "../plantillas/mecanica.json" with { type: "json" };

const GLOBALES = {
  "Content-Security-Policy": "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin",
};
// Rutas públicas de la PWA: conjunto cerrado de rutas exactas (sin prefijos ni comodines). /sw.js ya lo era en O1a.
const PUBLICAS = new Set(["/sw.js", "/manifest.webmanifest", "/icono-192.png", "/icono-512.png", "/icono-maskable-512.png"]);
const SANDBOX = "sandbox allow-scripts allow-downloads allow-popups; frame-ancestors 'none'; object-src 'none'; base-uri 'self'";

// /:project/arch/* y /:project/img/* (sin distinguir mayúsculas, ruta decodificada). Si no se puede decodificar, falla
// cerrado: sandbox.
const CARPETAS_SANDBOX = new Set(["arch", "img"]);
export function esSandbox(pathname) {
  const ruta = decodificar(pathname);
  if (ruta === null) return true;
  // Misma segmentación que canAccess: separa por / y \, descarta vacíos y ".".
  const segs = ruta.split(/[/\\]/).filter((s) => s !== "" && s !== ".");
  return CARPETAS_SANDBOX.has((segs[1] ?? "").toLowerCase());
}

// Las mismas cabeceras para la vista previa de vanttec-wiki (tools/wiki/aislamiento.mjs), que no pasa por este Worker.
export function cabecerasFijas(aislada) {
  return aislada ? { ...GLOBALES, "Content-Security-Policy": SANDBOX } : { ...GLOBALES };
}

// Copia la respuesta (las de ASSETS tienen cabeceras inmutables) y fija las cabeceras. Si falta Date, la pone: el edge
// de Cloudflare ya la añade en producción, pero wrangler dev no, y el service worker (copiaVigente en public/sw.js)
// elige por esa cabecera la copia más reciente para leer sin conexión.
function conCabeceras(res, fijas, soloFaltantes = false) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(fijas)) {
    if (!soloFaltantes || !out.headers.has(k)) out.headers.set(k, v);
  }
  if (!out.headers.has("Date")) out.headers.set("Date", new Date().toUTCString());
  return out;
}

// Handlers memoizados por objeto env (nunca se comparten entre env distintos) y por instancia del Worker.
function crearAtenderApi(restringidos, proyectos) {
  const handlers = new WeakMap();
  function handlerDe(env, nombre) {
    let h = handlers.get(env);
    if (!h) handlers.set(env, (h = {}));
    if (!h[nombre]) {
      // Con binding D1 el almacén es D1; sin él, null y las APIs responden 503.
      const redis = env.DB ? clienteD1(env.DB) : null;
      const proyectosActivos = (_env, opciones) => cargarProyectosRuntime(proyectos, env?.DB, { ...opciones, soloActivos: true });
      const proyectosTodos = () => cargarProyectosRuntime(proyectos, env?.DB, { soloActivos: false });
      h[nombre] =
        nombre === "comentarios"
          ? crearComentarios({ env, proyectos: proyectosActivos, redis, restringidos })
          : nombre === "hardware"
            ? crearHardware({ env, proyectos: proyectosActivos, redis, plantillas: { electronica, mecanica }, restringidos })
            : nombre === "archivos"
              ? crearArchivos({ env, proyectos: proyectosActivos, redis, blob: env.ARCHIVOS ? crearAlmacenR2(env.ARCHIVOS) : null, enlazadosSoftware: crearLector(env.ASSETS), restringidos })
              : nombre === "roles"
                ? crearRoles({ env, proyectos: proyectosTodos, redis })
                : nombre === "borrado"
                  ? crearBorrado({ env, estaticos: proyectos, redis, restringidos })
                  : nombre === "wiki"
                  ? crearWiki({ env, proyectos: proyectosActivos, redis, restringidos })
                  : crearProyectos({ env, estaticos: proyectos, redis, restringidos });
    }
    return h[nombre];
  }
  return async function atenderApi(request, env, path) {
    path = sinBarraFinal(path);
    if (path === "/api/comentarios") return handlerDe(env, "comentarios")(request);
    if (path === "/api/archivos") return handlerDe(env, "archivos")(request);
    if (path === "/api/hardware") return handlerDe(env, "hardware")(request);
    if (path === "/api/admin/roles") return handlerDe(env, "roles")(request);
    if (path === "/api/admin/proyectos" || path === "/api/admin/proyectos/publicar") return handlerDe(env, "proyectos")(request);
    // Fuera de /api/admin/: también la usan los editores del proyecto. Los permisos los comprueba el propio core.
    if (path === "/api/borrado") return handlerDe(env, "borrado")(request);
    if (path === "/api/wiki") return handlerDe(env, "wiki")(request);
    if (path === "/api/proyectos/publicar") return handlerDe(env, "proyectos")(request);
    return Response.json({ error: "No encontrado" }, { status: 404 });
  };
}

function destinoRedireccion(pathname) {
  let m = /^\/([^/]+)\/wiki\/?$/.exec(pathname);
  if (m) return `/${m[1]}/grafo/`;
  m = /^\/([^/]+)\/content(?:\/.*)?$/.exec(pathname);
  if (m) return `/${m[1]}/software/`;
  return null;
}

// `restringidos` y `proyectos` solo los inyectan los tests; en producción se usan access.config.js y projects.json.
export function crearWorker({ restringidos, proyectos = PROYECTOS } = {}) {
  const atenderApi = crearAtenderApi(restringidos, proyectos);
  return {
    async fetch(request, env, ctx) {
      const url = new URL(request.url);
      // Lo único público: GET/HEAD a exactamente una de PUBLICAS y sin Authorization (con Authorization pasa por la puerta del
      // Bearer como cualquier ruta). No contiene rutas ni datos privados. no-cache: el navegador revalida siempre.
      if ((request.method === "GET" || request.method === "HEAD") && PUBLICAS.has(url.pathname) && !request.headers.has("Authorization")) {
        const fijas = { ...GLOBALES, "Cache-Control": "no-cache" };
        if (url.pathname === "/manifest.webmanifest") fijas["Content-Type"] = "application/manifest+json";
        const res = await env.ASSETS.fetch(request);
        if (res.status !== 200 && res.status !== 304) {
          return conCabeceras(new Response(null, { status: 404 }), { ...GLOBALES, "Cache-Control": "no-store" });
        }
        return conCabeceras(res, fijas);
      }
      const propias = new WeakSet();
      const continuar = async (extra) => {
        const extras = extra instanceof Headers ? Object.fromEntries(extra) : { ...extra };
        const path = url.pathname;
        let res;
        if (path === "/api" || path.startsWith("/api/")) {
          // Las cabeceras propias de la API ganan (CSP sandbox del SVG, Content-Disposition, Allow, Retry-After...).
          const api = await atenderApi(request, env, path);
          const out = conCabeceras(api, GLOBALES, true);
          if (!/no-store/i.test(out.headers.get("Cache-Control") ?? "")) out.headers.set("Cache-Control", "no-store");
          for (const [k, v] of Object.entries(extras)) out.headers.set(k, v);
          propias.add(out);
          return out;
        } else {
          const destino = destinoRedireccion(path);
          if (destino && /^\/(?![/\\])/.test(destino)) res = new Response(null, { status: 301, headers: { Location: destino } });
          else res = await env.ASSETS.fetch(request);
        }
        const fijas = { ...GLOBALES, ...extras };
        // El nombre de /_astro/ lleva un hash del contenido: el navegador lo reutiliza sin preguntar. `private`: ninguna caché
        // compartida lo guarda. Al cerrar la sesión, Clear-Site-Data lo borra. Los errores siguen sin guardarse.
        if (path.startsWith("/_astro/") && (res.status === 200 || res.status === 304)) fijas["Cache-Control"] = "private, max-age=31536000, immutable";
        if (esSandbox(path)) fijas["Content-Security-Policy"] = SANDBOX;
        const out = conCabeceras(res, fijas);
        propias.add(out);
        return out;
      };
      const proyectosActivos = () => cargarProyectosRuntime(proyectos, env?.DB, { soloActivos: true });
      const res = await manejarLogin(request, env, { continuar, restringidos, proyectos: proyectosActivos });
      // Las páginas propias del login conservan sus cabeceras; solo se añaden las globales que falten.
      return propias.has(res) ? res : conCabeceras(res, GLOBALES, true);
    },
  };
}

export default crearWorker();
