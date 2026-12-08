// Service worker del portal. Script clásico y autocontenido (sin import/export). Guarda en el dispositivo las páginas ya
// visitadas para abrirlas sin red. Nunca intercepta /auth, /api, /admin*, peticiones con Authorization, de otro origen
// ni que no sean GET: esas van a la red tal cual. Una versión nueva toma el control en la siguiente navegación.
const VERSION = "2";
const PREFIJO = "vtdocs-";
const CACHE_BASE = PREFIJO + "base-" + VERSION;
const CACHE_PAGINAS = PREFIJO + "paginas-" + VERSION;
const RUTA_SIN_CONEXION = "/sin-conexion/";
// Rutas públicas de la PWA (comparación exacta): no se interceptan ni se guardan.
const RUTAS_PUBLICAS = ["/sw.js", "/manifest.webmanifest", "/icono-192.png", "/icono-512.png", "/icono-maskable-512.png"];
// Tras «Salir» el service worker deja de guardar hasta que se complete un login (/auth/callback).
let saliendo = false;

// Misma segmentación que lib/login-core.mjs: decodifica, separa por / y \, sin vacíos ni ".". Falla cerrado.
function esRutaPrivada(pathname) {
  let ruta = String(pathname);
  if (/%(?![0-9A-Fa-f]{2})/.test(ruta)) return true;
  try {
    let estable = false;
    for (let i = 0; i < 5; i++) {
      const sig = ruta.replace(/(?:%[0-9A-Fa-f]{2})+/g, (r) => decodeURIComponent(r));
      if (sig === ruta) {
        estable = true;
        break;
      }
      ruta = sig;
    }
    if (!estable && /%[0-9A-Fa-f]{2}/.test(ruta)) return true;
  } catch (e) {
    return true;
  }
  const segs = ruta.split(/[/\\]/).filter((s) => s !== "" && s !== ".");
  if (segs.includes("..")) return true;
  const primero = (segs[0] || "").toLowerCase();
  return primero === "auth" || primero === "api" || primero.startsWith("admin");
}

function estrategiaPara(peticion, origen) {
  if (String(peticion.method).toUpperCase() !== "GET") return "red";
  let url;
  try {
    url = new URL(peticion.url);
  } catch (e) {
    return "red";
  }
  if (url.origin !== origen) return "red";
  if (peticion.headers && peticion.headers.get("authorization") !== null) return "red";
  if (RUTAS_PUBLICAS.indexOf(url.pathname) !== -1) return "red";
  if (esRutaPrivada(url.pathname)) return "red";
  if (peticion.mode === "navigate") return "navegacion";
  if (url.pathname.startsWith("/_astro/") || url.pathname.startsWith("/vendor/")) return "estatico";
  return "red-primero";
}

function sePuedeGuardar(peticion, respuesta, origen) {
  if (!respuesta) return false;
  if (estrategiaPara(peticion, origen) === "red") return false;
  return respuesta.status === 200 && respuesta.type === "basic" && !respuesta.redirected;
}

function decidirNavegacion(red, copia) {
  if (red) return "red";
  return copia ? "copia" : "sin-conexion";
}

function cachesViejas(nombres) {
  return Array.from(nombres).filter((n) => n.startsWith(PREFIJO) && n !== CACHE_BASE && n !== CACHE_PAGINAS);
}

// Qué hacer con la copia según lo que respondió la red: "url" (403/404: esa URL), "todo" (sesión perdida: todas las
// páginas guardadas), "comprobar" (opaqueredirect: cualquier 3xx de una navegación, hay que preguntar a /auth/me) o
// "nada". Pura.
function purgaPara(respuesta) {
  if (!respuesta) return "nada";
  if (respuesta.type === "opaqueredirect") return "comprobar";
  if (respuesta.status === 401) return "todo";
  if (respuesta.redirected) {
    try {
      if (new URL(respuesta.url).pathname === "/auth/login") return "todo";
    } catch (e) {}
    return "nada";
  }
  if (respuesta.status === 403 || respuesta.status === 404) return "url";
  return "nada";
}

// Resultado de la comprobación propia a /auth/me: solo un 401 confirma que no hay sesión. Pura.
function purgaTrasComprobar(res) {
  return res && res.type !== "opaqueredirect" && res.type !== "opaque" && res.status === 401 ? "todo" : "nada";
}

async function comprobarSesion() {
  let res = null;
  try {
    res = await fetch("/auth/me", { credentials: "same-origin", redirect: "manual", cache: "no-store" });
  } catch (e) {
    res = null;
  }
  if (purgaTrasComprobar(res) === "todo") await purgar(null, "todo");
}

function aplicarPurga(event, peticion, purga) {
  event.waitUntil(purga === "comprobar" ? comprobarSesion() : purgar(peticion, purga));
}

async function purgar(peticion, decision) {
  if (decision === "todo") await caches.delete(CACHE_PAGINAS);
  else if (decision === "url") {
    const cache = await caches.open(CACHE_PAGINAS);
    await cache.delete(peticion.url);
  }
}

function atributo(etiqueta, nombre) {
  const m = new RegExp("\\s" + nombre + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i").exec(etiqueta);
  return m ? (m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]) : null;
}

function recursosDePagina(html, origen) {
  const rutas = new Set();
  const agregar = (ref) => {
    if (!ref) return;
    try {
      const u = new URL(ref, origen);
      if (u.origin === origen && u.pathname.startsWith("/_astro/")) rutas.add(u.pathname);
    } catch (e) {}
  };
  for (const l of String(html).match(/<link\b[^>]*>/gi) || []) {
    if (/stylesheet|modulepreload/i.test(atributo(l, "rel") || "")) agregar(atributo(l, "href"));
  }
  for (const s of String(html).match(/<script\b[^>]*>/gi) || []) agregar(atributo(s, "src"));
  return Array.from(rutas);
}

function sinConexionMinima() {
  const html = '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><style>body{margin:0}main{margin:0 auto;padding:48px 24px;max-width:36rem;font-family:system-ui,sans-serif;line-height:1.5}</style><title>Sin conexión</title><main><h1>Sin conexión</h1><p>Esta página no está guardada en este dispositivo. Vuelve a intentarlo cuando tengas red.</p></main></html>';
  return new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

async function guardar(peticion, respuesta) {
  if (saliendo) return;
  const cache = await caches.open(CACHE_PAGINAS);
  if (saliendo) return;
  await cache.put(peticion.url, respuesta);
}

async function navegar(event) {
  const peticion = event.request;
  let red = null;
  try {
    red = await fetch(peticion);
  } catch (e) {
    red = null;
  }
  const copia = red ? null : await caches.match(peticion.url);
  const decision = decidirNavegacion(red, copia);
  if (decision === "red") {
    const purga = purgaPara(red);
    if (purga !== "nada") aplicarPurga(event, peticion, purga);
    else if (sePuedeGuardar(peticion, red, self.location.origin)) event.waitUntil(guardar(peticion, red.clone()));
    return red;
  }
  if (decision === "copia") return copia;
  return (await caches.match(RUTA_SIN_CONEXION)) || sinConexionMinima();
}

async function actualizar(peticion) {
  const res = await fetch(peticion);
  if (sePuedeGuardar(peticion, res, self.location.origin)) await guardar(peticion, res.clone());
}

async function estatico(event) {
  const peticion = event.request;
  const copia = await caches.match(peticion.url);
  if (copia) {
    event.waitUntil(actualizar(peticion).catch(() => {}));
    return copia;
  }
  const res = await fetch(peticion);
  if (sePuedeGuardar(peticion, res, self.location.origin)) event.waitUntil(guardar(peticion, res.clone()));
  return res;
}

async function redPrimero(event) {
  const peticion = event.request;
  try {
    const res = await fetch(peticion);
    const purga = purgaPara(res);
    if (purga !== "nada") aplicarPurga(event, peticion, purga);
    else if (sePuedeGuardar(peticion, res, self.location.origin)) event.waitUntil(guardar(peticion, res.clone()));
    return res;
  } catch (e) {
    return (await caches.match(peticion.url)) || Response.error();
  }
}

async function instalar() {
  const origen = self.location.origin;
  const peticion = { url: origen + RUTA_SIN_CONEXION, method: "GET", mode: "navigate", headers: new Headers() };
  const res = await fetch(RUTA_SIN_CONEXION, { cache: "reload" });
  if (!sePuedeGuardar(peticion, res, origen)) throw new Error("La página «Sin conexión» no está disponible");
  const html = await res.clone().text();
  const base = await caches.open(CACHE_BASE);
  await base.put(RUTA_SIN_CONEXION, res);
  await Promise.all(
    recursosDePagina(html, origen).map(async (ruta) => {
      try {
        const r = await fetch(ruta, { cache: "reload" });
        if (sePuedeGuardar({ url: origen + ruta, method: "GET", mode: "no-cors", headers: new Headers() }, r, origen)) await base.put(ruta, r);
      } catch (e) {}
    }),
  );
}

async function limpiar() {
  const nombres = await caches.keys();
  await Promise.all(cachesViejas(nombres).map((n) => caches.delete(n)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(instalar());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(limpiar());
});

self.addEventListener("message", (event) => {
  const d = event.data;
  if (d && typeof d === "object" && Object.keys(d).length === 1 && d.tipo === "salir") {
    saliendo = true;
    event.waitUntil(caches.delete(CACHE_PAGINAS));
  }
});

// Solo /auth/callback se detecta: reactiva el guardado tras un login completo.
function rutaDeSesion(peticion) {
  if (peticion.mode !== "navigate" || String(peticion.method).toUpperCase() !== "GET") return null;
  try {
    const url = new URL(peticion.url);
    if (url.origin !== self.location.origin) return null;
    const ruta = url.pathname.replace(/\/+$/, "");
    return ruta === "/auth/callback" ? "entrada" : null;
  } catch (e) {
    return null;
  }
}

self.addEventListener("fetch", (event) => {
  const sesion = rutaDeSesion(event.request);
  if (sesion === "entrada") {
    saliendo = false;
    return;
  }
  const estrategia = estrategiaPara(event.request, self.location.origin);
  if (estrategia === "red") return;
  if (estrategia === "navegacion") event.respondWith(navegar(event));
  else if (estrategia === "estatico") event.respondWith(estatico(event));
  else event.respondWith(redPrimero(event));
});
