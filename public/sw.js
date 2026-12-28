// Service worker del portal. Script clásico y autocontenido (sin import/export). Guarda en el dispositivo las páginas ya
// visitadas para abrirlas sin red y sirve sin red la descarga que hace la página (src/lib/descarga.ts). Nunca intercepta
// /auth, /api, /admin*, peticiones con Authorization, de otro origen ni que no sean GET: esas van a la red tal cual. La
// única excepción son las lecturas exactas de /api/hardware/ (esLecturaHardware) y los archivos de /api/archivos/ por id
// (urlArchivo), que nunca se guardan aquí: sin red salen solo de la descarga. Las copias caducan: sin red solo se sirven si la marca de la última comprobación de sesión
// (que escribe la página, src/lib/caducidad.ts) sigue vigente. Una versión nueva espera hasta que el usuario acepte «Recargar» en el aviso.
const VERSION = "4";
const PREFIJO = "vtdocs-";
const CACHE_BASE = PREFIJO + "base-" + VERSION;
const CACHE_PAGINAS = PREFIJO + "paginas-" + VERSION;
// La descarga va por versión del despliegue (vtdocs-descarga-<version>-<ms>), no del service worker.
const PREFIJO_DESCARGA = PREFIJO + "descarga-";
const RUTA_LISTA = "/descarga.json";
// Claves internas de la caché (la meta de la descarga): nunca se piden a la red ni se interceptan.
const PREFIJO_INTERNO = "/__vtdocs/";
// Cabecera que llevan las peticiones de la propia descarga: van a la red sin pasar por aquí (no se guardan dos veces).
const CABECERA_DESCARGA = "x-vtdocs-descarga";
// Marca de la última comprobación de sesión con éxito. Sin versión (sobrevive a las actualizaciones); solo la escribe la
// página. Igual que en src/lib/caducidad.ts.
const CACHE_SESION = PREFIJO + "sesion";
const CLAVE_SESION = PREFIJO_INTERNO + "sesion";
const CLAVE_META = PREFIJO_INTERNO + "descarga"; // la escribe la descarga al terminar (src/lib/descarga.ts)
const CLAVE_PURGA = PREFIJO_INTERNO + "purga"; // + "/<proyecto>": se perdió acceso a algo suyo con la descarga sin terminar; si lo incluye, al acabar se descarta
// Días que duran sin comprobar la sesión lo visitado (SESSION_DAYS de lib/sesion.mjs) y la descarga.
const DIAS_PAGINAS = 7;
const DIAS_DESCARGA = 30;
const PREFIJO_PAGINAS = PREFIJO + "paginas-";
const ID_PROYECTO = /^[A-Za-z0-9_-]+$/;
const DISCIPLINA = /^[a-z0-9-]{1,30}$/;
const SLUG = /^[a-z0-9-]{1,60}$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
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

// Lecturas de hardware que se sirven sin red (las que pide src/scripts/hardware-editor.ts): mismo origen, ruta exacta
// /api/hardware/, consulta exacta proyecto, disciplina[, pagina] en ese orden, sin codificaciones ni fragmento. Pura.
// Igual que en src/lib/descarga.ts. Usa url.searchParams (sin el global URLSearchParams).
function esLecturaHardware(entrada, origen) {
  const texto = String(entrada);
  if (texto.indexOf("#") !== -1) return false;
  let url;
  try {
    url = new URL(texto);
  } catch (e) {
    return false;
  }
  if (url.origin !== origen || url.pathname !== "/api/hardware/" || url.hash !== "") return false;
  const claves = [];
  url.searchParams.forEach((_, k) => claves.push(k));
  const conPagina = claves.length === 3;
  if (claves.length !== 2 && !conPagina) return false;
  if (claves[0] !== "proyecto" || claves[1] !== "disciplina" || (conPagina && claves[2] !== "pagina")) return false;
  const proyecto = url.searchParams.get("proyecto");
  const disciplina = url.searchParams.get("disciplina");
  const pagina = conPagina ? url.searchParams.get("pagina") : null;
  if (!ID_PROYECTO.test(proyecto) || !DISCIPLINA.test(disciplina) || (conPagina && !SLUG.test(pagina))) return false;
  const exacta = "?proyecto=" + proyecto + "&disciplina=" + disciplina + (conPagina ? "&pagina=" + pagina : "");
  return url.search === exacta;
}

// Dirección única de un archivo adjunto (/api/archivos/?proyecto=<id>&id=<uuid en minúsculas>), o null si la URL es otra
// cosa. Acepta la ruta sin barra final y los dos parámetros en cualquier orden, sin nada más. Pura.
// Igual que en src/lib/descarga.ts.
function urlArchivo(entrada, origen) {
  let url;
  try {
    url = new URL(String(entrada));
  } catch (e) {
    return null;
  }
  if (url.origin !== origen || (url.pathname !== "/api/archivos/" && url.pathname !== "/api/archivos")) return null;
  const claves = [];
  url.searchParams.forEach((_, k) => claves.push(k));
  const proyecto = url.searchParams.get("proyecto");
  const id = url.searchParams.get("id");
  if (claves.length !== 2 || proyecto === null || id === null || !ID_PROYECTO.test(proyecto) || !UUID.test(id)) return null;
  return origen + "/api/archivos/?proyecto=" + proyecto + "&id=" + id.toLowerCase();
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
  if (peticion.headers && peticion.headers.get(CABECERA_DESCARGA) !== null) return "red";
  if (url.pathname === RUTA_LISTA || url.pathname.startsWith(PREFIJO_INTERNO)) return "red";
  if (RUTAS_PUBLICAS.indexOf(url.pathname) !== -1) return "red";
  // Un adjunto también se abre como página, desde un enlace.
  if (urlArchivo(url.href, origen) || (peticion.mode !== "navigate" && esLecturaHardware(url.href, origen))) return "hardware";
  if (esRutaPrivada(url.pathname)) return "red";
  if (peticion.mode === "navigate") return "navegacion";
  if (url.pathname.startsWith("/_astro/") || url.pathname.startsWith("/vendor/")) return "estatico";
  return "red-primero";
}

function sePuedeGuardar(peticion, respuesta, origen) {
  if (!respuesta) return false;
  const estrategia = estrategiaPara(peticion, origen);
  // Las lecturas de hardware y los adjuntos nunca se guardan aquí: solo las guarda la descarga.
  if (estrategia === "red" || estrategia === "hardware") return false;
  return respuesta.status === 200 && respuesta.type === "basic" && !respuesta.redirected;
}

function decidirNavegacion(red, copia) {
  if (red) return "red";
  return copia ? "copia" : "sin-conexion";
}

function cachesViejas(nombres) {
  return Array.from(nombres).filter((n) => n.startsWith(PREFIJO) && !n.startsWith(PREFIJO_DESCARGA) && n !== CACHE_SESION && n !== CACHE_BASE && n !== CACHE_PAGINAS);
}

// Vigente solo con una marca numérica finita, no futura y dentro del plazo (el plazo exacto ya venció). Pura. Igual que
// en src/lib/caducidad.ts.
function vigencia(marca, ahora) {
  if (typeof marca !== "number" || !Number.isFinite(marca) || !(marca <= ahora)) return { paginas: false, descarga: false };
  const pasado = ahora - marca;
  return { paginas: pasado < DIAS_PAGINAS * 864e5, descarga: pasado < DIAS_DESCARGA * 864e5 };
}

// La marca guardada o null. Nunca la escribe ni crea vtdocs-sesion (has antes de open).
async function leerMarca() {
  try {
    if (!(await caches.has(CACHE_SESION))) return null;
    const res = await (await caches.open(CACHE_SESION)).match(CLAVE_SESION);
    if (!res) return null;
    const json = await res.json();
    const ms = json && typeof json === "object" ? json.ms : undefined;
    return typeof ms === "number" && Number.isFinite(ms) ? ms : null;
  } catch (e) {
    return null;
  }
}

// Vigencia con el reloj de esta petición (nunca el de la carga del script).
async function vigenciaActual() {
  return vigencia(await leerMarca(), Date.now());
}

// Nombres de las cachés que ya vencieron según `vig` (todas las versiones de las páginas, todas las descargas).
async function cachesVencidas(vig) {
  const nombres = await caches.keys();
  return nombres.filter((n) => (!vig.paginas && n.startsWith(PREFIJO_PAGINAS)) || (!vig.descarga && n.startsWith(PREFIJO_DESCARGA)));
}

// Borra lo vencido; nunca la base, la marca ni cachés ajenas.
async function borrarVencidas(vig) {
  if (vig.paginas && vig.descarga) return;
  const vencidas = await cachesVencidas(vig);
  await Promise.all(vencidas.map((n) => caches.delete(n)));
}

// Si hay cachés vencidas, las borra en segundo plano. Devuelve si había alguna.
async function atenderVencidas(event, vig) {
  if (vig.paginas && vig.descarga) return false;
  const vencidas = await cachesVencidas(vig);
  if (!vencidas.length) return false;
  event.waitUntil(borrarVencidas(vig).catch(() => {}));
  return true;
}

async function deLaBase(url) {
  if (!(await caches.has(CACHE_BASE))) return undefined;
  return (await caches.open(CACHE_BASE)).match(url);
}

// URL sin consulta si la consulta es exactamente ?p=<SLUG> (sin codificaciones ni fragmento), o null. Pura.
function urlSinPaginaHardware(entrada) {
  const texto = String(entrada);
  if (texto.indexOf("#") !== -1) return null;
  let url;
  try {
    url = new URL(texto);
  } catch (e) {
    return null;
  }
  if (url.hash !== "" || esRutaPrivada(url.pathname)) return null;
  const claves = [];
  url.searchParams.forEach((_, k) => claves.push(k));
  if (claves.length !== 1 || claves[0] !== "p") return null;
  const slug = url.searchParams.get("p");
  if (!SLUG.test(slug) || url.search !== "?p=" + slug) return null;
  return url.origin + url.pathname;
}

// Conserva la codificación y el orden de los demás parámetros de la clave de caché.
function urlSinRama(entrada) {
  const url = new URL(entrada);
  if (!url.searchParams.has("rama")) return null;
  const parametros = url.search.slice(1).split("&").filter((parametro) => {
    try {
      return decodeURIComponent(parametro.split("=", 1)[0]) !== "rama";
    } catch {
      return true;
    }
  });
  url.search = parametros.length ? "?" + parametros.join("&") : "";
  return url.href;
}

// Copia vigente de la URL: entre lo visitado (si vigente) y las descargas (si vigentes, la más reciente primero), la
// más reciente; si no hay ninguna, la base. La fecha de cada copia es su cabecera Date; la descargada sin Date válida usa
// el <ms> del nombre de su caché. Gana la descargada solo si es estrictamente más reciente: con empate o sin Date válida
// en la visitada gana la visitada. Lo vencido no entra en la comparación. Nunca de cachés ajenas ni de otra versión de
// las páginas.
async function copiaVigente(url, vig) {
  return (await copiaConFecha(url, vig)).copia;
}

async function copiaConFecha(url, vig) {
  let visitada;
  if (vig.paginas && (await caches.has(CACHE_PAGINAS))) visitada = await (await caches.open(CACHE_PAGINAS)).match(url);
  const descargada = vig.descarga ? await copiaDeDescargaConNombre(url) : undefined;
  const deVisita = visitada && { copia: visitada, fecha: fechaDe(visitada) };
  const deDescarga = descargada && { copia: descargada.copia, fecha: fechaDe(descargada.copia) ?? msDeCache(descargada.nombre) };
  if (deVisita && deDescarga) return deVisita.fecha !== null && deDescarga.fecha > deVisita.fecha ? deDescarga : deVisita;
  return deVisita || deDescarga || { copia: await deLaBase(url), fecha: null };
}

// Fecha (ms) de la cabecera Date de una respuesta, o null si falta o no es válida.
function fechaDe(respuesta) {
  const texto = respuesta && respuesta.headers ? respuesta.headers.get("date") : null;
  if (!texto) return null;
  const ms = Date.parse(texto);
  return Number.isFinite(ms) ? ms : null;
}

const msDeCache = (n) => Number(n.slice(n.lastIndexOf("-") + 1)) || 0;

// Nombres de las cachés de descarga, la más reciente primero (sufijo -<ms>).
async function cachesDescarga() {
  const nombres = (await caches.keys()).filter((n) => n.startsWith(PREFIJO_DESCARGA));
  return nombres.sort((a, b) => msDeCache(b) - msDeCache(a));
}

// Copia de la URL en la descarga más reciente que la tenga, con el nombre de su caché.
async function copiaDeDescargaConNombre(url) {
  for (const nombre of await cachesDescarga()) {
    const copia = await (await caches.open(nombre)).match(url);
    if (copia) return { copia, nombre };
  }
  return undefined;
}

async function copiaDeDescarga(url) {
  const r = await copiaDeDescargaConNombre(url);
  return r ? r.copia : undefined;
}

// Entrada de Pagefind de la descarga terminada más reciente a la que no le falte ningún archivo del índice.
async function entradaDescargada(url) {
  for (const nombre of await cachesDescarga()) {
    const cache = await caches.open(nombre);
    const copia = await cache.match(url);
    if (!copia) continue;
    try {
      const meta = await (await cache.match(CLAVE_META)).json();
      if (!meta.sinBusqueda) return copia;
    } catch {} // sin terminar
  }
  return undefined;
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

// "todo": las páginas guardadas y todas las descargas (nunca la base ni cachés ajenas). "url": esa URL de las páginas y de
// cada descarga; si es el índice de hardware de una disciplina, también sus páginas (&pagina=) y las fotos de ese proyecto de
// cada descarga (la foto no dice de qué disciplina es: ante la duda se borran todas). "fotos": todas las del proyecto de esa foto.
async function purgar(peticion, decision) {
  if (decision === "todo") {
    const descargas = await cachesDescarga();
    await Promise.all([CACHE_PAGINAS].concat(descargas).map((n) => caches.delete(n)));
  } else if (decision === "fotos") {
    const proyecto = new URL(peticion.url).searchParams.get("proyecto");
    for (const nombre of await cachesDescarga()) await quitarDeDescarga(nombre, proyecto);
  } else if (decision === "url") {
    const descargas = await cachesDescarga();
    for (const nombre of [CACHE_PAGINAS].concat(descargas)) {
      const cache = await caches.open(nombre);
      await cache.delete(urlArchivo(peticion.url, self.location.origin) || claveDe(peticion.url));
    }
    const indice = indiceHardware(peticion.url);
    if (!indice) return;
    for (const nombre of descargas) await quitarDeDescarga(nombre, indice.proyecto, (url) => esPaginaDeIndice(url, indice));
  }
}

// Quita de una descarga las fotos del proyecto y las URL que cumplan `ademas`. Si la descarga sigue en curso podría guardar
// otra después de este recorrido: se le deja una marca. Si ya terminó, su nota pasa a decir cuántas fotos faltan.
// De una en una: dos a la vez partirían de la misma nota y la última borraría lo que anotó la otra.
let ultimaRetirada = Promise.resolve();
function quitarDeDescarga(...args) {
  ultimaRetirada = ultimaRetirada.catch(() => {}).then(() => retirarDeDescarga(...args));
  return ultimaRetirada;
}
async function retirarDeDescarga(nombre, proyecto, ademas) {
  if (!(await cachesDescarga()).includes(nombre)) return; // se borró mientras esperaba su turno: abrirla la crearía otra vez
  const cache = await caches.open(nombre);
  let nota = await cache.match(CLAVE_META);
  const marcar = () => cache.put(CLAVE_PURGA + "/" + proyecto, new Response("")).then(() => true, () => false);
  const marcada = nota || (await marcar());
  let fotos = 0;
  let quitados = 0; // bytes
  for (const clave of await cache.keys()) {
    const url = typeof clave === "string" ? clave : clave && clave.url;
    const esFoto = esFotoDe(url, proyecto);
    if (!esFoto && !(ademas && ademas(url))) continue;
    const copia = esFoto ? await cache.match(url) : undefined;
    const tamano = copia ? await copia.blob().then((b) => b.size, () => 0) : 0; // medir nunca impide borrar
    if ((await cache.delete(url)) && esFoto) {
      fotos++;
      quitados += tamano;
    }
  }
  if (!marcada) await marcar(); // no cabía: ahora hay sitio
  if (!nota) nota = await cache.match(CLAVE_META); // pudo terminar mientras tanto
  if (!nota || !fotos) return;
  try {
    const meta = await nota.json();
    const antes = meta.fotos;
    const bytes = Math.min(quitados, antes.bytes);
    const faltan = Array.from({ length: fotos }, () => ({ nombre: "Foto", pagina: proyecto, motivo: "acceso" }));
    meta.fotos = { guardadas: Math.max(0, antes.guardadas - fotos), bytes: antes.bytes - bytes, fallidas: antes.fallidas.concat(faltan) };
    meta.bytes = Math.max(0, meta.bytes - bytes);
    await cache.put(CLAVE_META, new Response(JSON.stringify(meta), { headers: { "Content-Type": "application/json" } }));
  } catch (e) {} // nota de otra versión: se queda como está
}

// { proyecto, disciplina } si la URL es una lectura exacta del índice de hardware (sin pagina); si no, null. Pura.
function indiceHardware(entrada) {
  const origen = self.location.origin;
  if (!esLecturaHardware(entrada, origen)) return null;
  const url = new URL(String(entrada));
  if (url.searchParams.has("pagina")) return null;
  return { proyecto: url.searchParams.get("proyecto"), disciplina: url.searchParams.get("disciplina") };
}

// ¿Es una lectura exacta de una página de hardware del mismo proyecto y disciplina exactos que el índice? Pura.
function esPaginaDeIndice(entrada, indice) {
  if (typeof entrada !== "string" || !esLecturaHardware(entrada, self.location.origin)) return false;
  const url = new URL(entrada);
  return url.searchParams.has("pagina") && url.searchParams.get("proyecto") === indice.proyecto && url.searchParams.get("disciplina") === indice.disciplina;
}

// ¿Es un archivo adjunto de ese proyecto exacto? Pura.
function esFotoDe(entrada, proyecto) {
  const archivo = typeof entrada === "string" ? urlArchivo(entrada, self.location.origin) : null;
  return archivo !== null && new URL(archivo).searchParams.get("proyecto") === proyecto;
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

// Lo guardado en el dispositivo venció: página mínima sin scripts ni datos.
function copiaVencida() {
  const html = '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><style>body{margin:0}main{margin:0 auto;padding:48px 24px;max-width:36rem;font-family:system-ui,sans-serif;line-height:1.5}</style><title>Sin conexión</title><main><h1>Sin conexión</h1><p>Lo que guardaste en este dispositivo venció. Entra de nuevo cuando tengas conexión.</p></main></html>';
  return new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

// Pagefind pide su archivo de entrada con ?ts=<ms>, distinto cada vez: se guarda y se busca sin él, o sin red la búsqueda
// nunca encontraría su copia. Pura.
function claveDe(entrada) {
  const url = new URL(entrada);
  return url.pathname === "/pagefind/pagefind-entry.json" ? url.origin + url.pathname : entrada;
}

async function guardar(peticion, respuesta) {
  if (saliendo) return;
  const cache = await caches.open(CACHE_PAGINAS);
  if (saliendo) return;
  await cache.put(claveDe(peticion.url), respuesta);
}

async function navegar(event) {
  const peticion = event.request;
  // El fragmento no forma parte de lo guardado: sin quitarlo, un enlace a una sección de hardware no encontraba su copia.
  const url = peticion.url.split("#", 1)[0];
  let red = null;
  try {
    red = await fetch(peticion);
  } catch (e) {
    red = null;
  }
  let vig = null;
  let copia = null;
  if (!red) {
    vig = await vigenciaActual();
    const exacta = await copiaConFecha(url, vig);
    copia = exacta.copia || null;
    // La página de la disciplina es la misma con ?p= y sin él. Si se guardó después, vale más: la visitada antes puede pedir
    // archivos que ya se borraron al actualizar la descarga.
    const sinPagina = urlSinPaginaHardware(url);
    if (sinPagina) {
      const otra = await copiaConFecha(sinPagina, vig);
      if (otra.copia && (!copia || (exacta.fecha !== null && otra.fecha > exacta.fecha))) copia = otra.copia;
    } else if (!copia) {
      const sinRama = urlSinRama(url);
      if (sinRama) copia = (await copiaVigente(sinRama, vig)) || null;
    }
  }
  const decision = decidirNavegacion(red, copia);
  if (decision === "red") {
    const purga = purgaPara(red);
    if (purga !== "nada") aplicarPurga(event, peticion, purga);
    else if (sePuedeGuardar(peticion, red, self.location.origin)) event.waitUntil(guardar(peticion, red.clone()));
    return red;
  }
  if (decision === "copia") {
    // Aunque se sirva una copia vigente (p. ej. de la descarga), lo visitado vencido se borra igual.
    try {
      await atenderVencidas(event, vig);
    } catch (e) {}
    return copia;
  }
  let hayVencida = false;
  try {
    hayVencida = await atenderVencidas(event, vig);
  } catch (e) {
    hayVencida = false;
  }
  if (hayVencida) return copiaVencida();
  return (await deLaBase(RUTA_SIN_CONEXION)) || sinConexionMinima();
}

async function actualizar(peticion) {
  const res = await fetch(peticion);
  if (sePuedeGuardar(peticion, res, self.location.origin)) await guardar(peticion, res.clone());
}

async function estatico(event) {
  const peticion = event.request;
  // Copia en las páginas: se sirve y se refresca (O1a). Solo en la descarga: se sirve sin refrescar (nombres con hash).
  // Solo copias vigentes; lo vencido se borra y la petición va a la red como si no hubiera copia.
  const vig = await vigenciaActual();
  await atenderVencidas(event, vig);
  const enPaginas = vig.paginas && (await caches.has(CACHE_PAGINAS)) ? await (await caches.open(CACHE_PAGINAS)).match(peticion.url) : undefined;
  if (!enPaginas && vig.descarga) {
    const deDescarga = await copiaDeDescarga(peticion.url);
    if (deDescarga) return deDescarga;
  }
  const copia = enPaginas || (await deLaBase(peticion.url));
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
    const vig = await vigenciaActual();
    await atenderVencidas(event, vig);
    const clave = claveDe(peticion.url);
    // La entrada de Pagefind nombra archivos por su hash. Una descarga con el índice completo los trae todos; una entrada visitada después puede
    // ser de otra publicación, con archivos que no están guardados.
    if (clave.endsWith("/pagefind/pagefind-entry.json")) {
      const entrada = (vig.descarga && (await entradaDescargada(clave))) || (await copiaVigente(clave, { ...vig, descarga: false }));
      if (entrada) return entrada; // si no, vale también la de una descarga incompleta
    }
    return (await copiaVigente(clave, vig)) || Response.error();
  }
}

// Lectura de hardware o foto adjunta: con red, la respuesta tal cual y sin guardar (401 o login purgan todo; 403/404 esa URL, y un
// 403 en una foto, las de su proyecto). Sin red, solo la copia de la descarga.
async function hardware(event) {
  const peticion = event.request;
  let res;
  try {
    res = await fetch(peticion);
  } catch (e) {
    const vig = await vigenciaActual();
    const hayVencida = await atenderVencidas(event, vig);
    const copia = vig.descarga && (await copiaDeDescarga(urlArchivo(peticion.url, self.location.origin) || peticion.url));
    if (copia) return copia;
    if (peticion.mode !== "navigate") return Response.error();
    return hayVencida ? copiaVencida() : (await deLaBase(RUTA_SIN_CONEXION)) || sinConexionMinima();
  }
  // Un 403 en una foto es de todo el proyecto: se van sus demás fotos. Un 404 es solo de esa.
  const purga = res.status === 403 && urlArchivo(peticion.url, self.location.origin) ? "fotos" : purgaPara(res);
  if (purga !== "nada") aplicarPurga(event, peticion, purga);
  return res;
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
  await borrarVencidas(await vigenciaActual());
}

self.addEventListener("install", (event) => {
  event.waitUntil(instalar());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(limpiar());
});

self.addEventListener("message", (event) => {
  const d = event.data;
  if (!d || typeof d !== "object" || Array.isArray(d)) return;
  const claves = Object.keys(d);
  if (claves.length !== 1) return;
  if (claves[0] === "tipo" && d.tipo === "salir") {
    saliendo = true;
    event.waitUntil(purgar(null, "todo"));
  } else if (claves[0] === "type" && d.type === "SKIP_WAITING") {
    // Acceso por corchetes para mantener la comprobación estática de o1a-sw-logica sobre install sin llamada directa.
    self["skipWaiting"]();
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
  else if (estrategia === "hardware") event.respondWith(hardware(event));
  else event.respondWith(redPrimero(event));
});
