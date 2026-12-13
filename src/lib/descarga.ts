// Descarga del sitio para leer sin conexión. La página pide /descarga.json (lista con versión que genera el build en
// tools/lista-descarga.mjs), guarda cada URL en una caché nueva vtdocs-descarga-<version>-<ms> (más las lecturas de
// hardware de /api/hardware/) y la cierra dentro del candado "vtdocs-descarga-commit" (navigator.locks; sin él, igual):
// - sin archivos fallidos (5xx): escribe la meta en la propia caché, borra las descargas más antiguas y queda «lista»;
// - con fallidos y ninguna página guardada: «fallo», se descarta la nueva y las anteriores no se tocan;
// - con fallidos y otra descarga completa: «incompleta», se descarta la nueva y la anterior sigue;
// - con fallidos y sin otra completa: «parcial», la nueva se queda con su meta (fallidas > 0) y se borran las más antiguas.
// Solo se borran copias más antiguas que la propia (por el <ms> del nombre): la de otra pestaña que empezó después se
// queda. El service worker (public/sw.js) la sirve sin red y la borra con la purga, al salir y con un 401.
// Las constantes y esLecturaHardware deben coincidir con public/sw.js. Nada aquí lanza.
import { CLAVE_USUARIO, PREFIJO_PAGINAS } from "./pwa.ts";

export const PREFIJO_DESCARGA = "vtdocs-descarga-";
export const RUTA_LISTA = "/descarga.json";
export const CABECERA_DESCARGA = "x-vtdocs-descarga";
export const CLAVE_META = "/__vtdocs/descarga";
const PREFIJO_INTERNO = "/__vtdocs/";
const RUTAS_PUBLICAS = ["/sw.js", "/manifest.webmanifest", "/icono-192.png", "/icono-512.png", "/icono-maskable-512.png"];

// Mismas expresiones que lib/hardware-core.mjs.
const ID_PROYECTO = /^[A-Za-z0-9_-]+$/;
const DISCIPLINA = /^[a-z0-9-]{1,30}$/;
const SLUG = /^[a-z0-9-]{1,60}$/;
const VERSION_LISTA = /^[0-9a-f]{16}$/;

export type Hardware = { proyecto: string; disciplina: string };
export type Lista = { version: string; urls: string[]; hardware: Hardware[] };
// `paginas`: cuántas de las guardadas son páginas (rutas con barra final y páginas de hardware). Una meta de O2a no lo trae.
export type MetaDescarga = { version: string; fecha: string; bytes: number; guardadas: number; paginas?: number; omitidas: number; fallidas: number; persistente: boolean };
export type EstadoFallo = "fallo" | "sesion" | "red" | "espacio" | "cancelada";
export type ResultadoDescarga =
  | ({ estado: "lista" } & MetaDescarga)
  | ({ estado: "parcial" } & MetaDescarga)
  | { estado: "incompleta"; fallidas: number }
  | { estado: EstadoFallo };
export const CANDADO_CIERRE = "vtdocs-descarga-commit";

type CacheLike = { put(req: string, res: Response): Promise<void>; match(req: string): Promise<Response | undefined> };
type CachesLike = { open(n: string): Promise<CacheLike>; keys(): Promise<string[]>; delete(n: string): Promise<boolean> };

// Misma segmentación que public/sw.js (y lib/login-core.mjs): decodifica, separa por / y \, sin vacíos ni ".". Falla
// cerrado.
function esRutaPrivada(pathname: string): boolean {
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
  } catch {
    return true;
  }
  const segs = ruta.split(/[/\\]/).filter((s) => s !== "" && s !== ".");
  if (segs.includes("..")) return true;
  const primero = (segs[0] || "").toLowerCase();
  return primero === "auth" || primero === "api" || primero.startsWith("admin");
}

// Lecturas de hardware que se guardan y se sirven sin red: mismo origen, ruta exacta /api/hardware/, consulta exacta
// proyecto, disciplina[, pagina] en ese orden, sin codificaciones ni fragmento. Pura. Igual que en public/sw.js.
export function esLecturaHardware(entrada: string, origen: string): boolean {
  const texto = String(entrada);
  if (texto.indexOf("#") !== -1) return false;
  let url: URL;
  try {
    url = new URL(texto);
  } catch {
    return false;
  }
  if (url.origin !== origen || url.pathname !== "/api/hardware/" || url.hash !== "") return false;
  const claves: string[] = [];
  url.searchParams.forEach((_, k) => claves.push(k));
  const conPagina = claves.length === 3;
  if (claves.length !== 2 && !conPagina) return false;
  if (claves[0] !== "proyecto" || claves[1] !== "disciplina" || (conPagina && claves[2] !== "pagina")) return false;
  const proyecto = url.searchParams.get("proyecto") ?? "";
  const disciplina = url.searchParams.get("disciplina") ?? "";
  const pagina = conPagina ? (url.searchParams.get("pagina") ?? "") : "";
  if (!ID_PROYECTO.test(proyecto) || !DISCIPLINA.test(disciplina) || (conPagina && !SLUG.test(pagina))) return false;
  const exacta = `?proyecto=${proyecto}&disciplina=${disciplina}${conPagina ? `&pagina=${pagina}` : ""}`;
  return url.search === exacta;
}

export function urlHardware(proyecto: string, disciplina: string, pagina?: string): string {
  const q = new URLSearchParams();
  q.set("proyecto", proyecto);
  q.set("disciplina", disciplina);
  if (pagina !== undefined) q.set("pagina", pagina);
  return `/api/hardware/?${q.toString()}`;
}

// ¿Se puede guardar esta URL en la descarga? Mismo origen y nada privado ni interno; de /api solo las lecturas exactas
// de hardware. Pura.
export function urlDescargable(entrada: string, origen: string): boolean {
  let url: URL;
  try {
    url = new URL(String(entrada), origen);
  } catch {
    return false;
  }
  if (url.origin !== origen) return false;
  if (esLecturaHardware(url.href, origen)) return true;
  if (url.hash !== "") return false;
  if (esRutaPrivada(url.pathname)) return false;
  if (url.pathname === RUTA_LISTA || url.pathname.startsWith(PREFIJO_INTERNO)) return false;
  if (RUTAS_PUBLICAS.includes(url.pathname)) return false;
  return true;
}

const esHardware = (h: any): h is Hardware =>
  !!h && typeof h === "object" && typeof h.proyecto === "string" && typeof h.disciplina === "string" && ID_PROYECTO.test(h.proyecto) && DISCIPLINA.test(h.disciplina);

// Forma exacta de /descarga.json. Descarta en silencio las URLs no descargables y el hardware inválido. Pura.
export function validarLista(json: any, origen: string): Lista | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  if (typeof json.version !== "string" || !VERSION_LISTA.test(json.version)) return null;
  if (!Array.isArray(json.urls) || !Array.isArray(json.hardware)) return null;
  const urls = [...new Set<string>(json.urls.filter((u: unknown): u is string => typeof u === "string" && urlDescargable(u, origen)))];
  const vistos = new Set<string>();
  const hardware: Hardware[] = [];
  for (const h of json.hardware) {
    if (!esHardware(h)) continue;
    const clave = `${h.proyecto}\0${h.disciplina}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    hardware.push({ proyecto: h.proyecto, disciplina: h.disciplina });
  }
  return { version: json.version, urls, hardware };
}

// ¿La URL guardada es una página? Ruta con barra final fuera de /api, o lectura de hardware de una página (con pagina).
// Pura.
function esPagina(entrada: string, origen: string): boolean {
  try {
    const url = new URL(String(entrada), origen);
    if (esLecturaHardware(url.href, origen)) return url.searchParams.has("pagina");
    return url.pathname.endsWith("/") && !esRutaPrivada(url.pathname);
  } catch {
    return false;
  }
}

// Versión de /descarga.json (para avisar de una versión nueva), o null. Mismas opciones que la descarga; una sola
// petición. Nunca lanza.
export async function consultarVersion({ fetch: pedir, origen }: { fetch?: (entrada: string, init?: RequestInit) => Promise<Response>; origen?: string } = {}): Promise<string | null> {
  try {
    if (typeof pedir !== "function" || typeof origen !== "string") return null;
    const res = await pedir(RUTA_LISTA, { credentials: "same-origin", redirect: "manual", cache: "no-store", headers: { [CABECERA_DESCARGA]: "1" } });
    if (!res || res.status !== 200 || res.type !== "basic" || res.redirected) return null;
    const json: any = await res.json();
    return json && typeof json === "object" && typeof json.version === "string" && VERSION_LISTA.test(json.version) ? json.version : null;
  } catch {
    return null;
  }
}

class Fatal extends Error {
  estado: EstadoFallo;
  constructor(estado: EstadoFallo) {
    super(estado);
    this.estado = estado;
  }
}

const msDe = (nombre: string) => Number(nombre.slice(nombre.lastIndexOf("-") + 1)) || 0;

async function nombresDescarga(caches: CachesLike): Promise<string[]> {
  const nombres = (await caches.keys()).filter((n) => typeof n === "string" && n.startsWith(PREFIJO_DESCARGA));
  return nombres.sort((a, b) => msDe(b) - msDe(a));
}

type AlmacenLike = { getItem(k: string): string | null };

type DepsDescarga = {
  caches?: any;
  // Marcador de sesión de src/lib/pwa.ts: el objeto o una función que lo da (por defecto localStorage, leído al usarse).
  almacen?: AlmacenLike | (() => AlmacenLike) | null;
  fetch?: (entrada: string, init?: RequestInit) => Promise<Response>;
  storage?: any;
  origen?: string;
  ahora?: () => number;
  alAvanzar?: (avance: { hechas: number; total: number }) => void;
  concurrencia?: number;
  // Web Locks (por defecto navigator.locks) para cerrar la descarga sin pisarse con otra pestaña.
  locks?: any;
};

// Corre `fn` dentro del candado de cierre. Sin candado utilizable, o si pedirlo falla antes de entrar, la corre sin él.
// Si `fn` llegó a empezar, su resultado o su error son los que valen (no se repite).
async function conCandado<T>(locks: any, fn: () => Promise<T>): Promise<T> {
  if (!locks || typeof locks.request !== "function") return fn();
  let empezada = false;
  let resultado: T | undefined;
  try {
    resultado = await locks.request(CANDADO_CIERRE, () => {
      empezada = true;
      return fn();
    });
  } catch (e) {
    if (empezada) throw e;
    return fn();
  }
  return empezada ? (resultado as T) : fn();
}

// Meta guardada en la caché `nombre`, o null. Nunca lanza.
async function metaDe(caches: CachesLike, nombre: string): Promise<MetaDescarga | null> {
  try {
    const res = await (await caches.open(nombre)).match(CLAVE_META);
    if (!res) return null;
    const meta = await res.json();
    return meta && typeof meta === "object" && typeof meta.version === "string" ? (meta as MetaDescarga) : null;
  } catch {
    return null;
  }
}

const esCompleta = (meta: MetaDescarga | null) => !!meta && !(typeof meta.fallidas === "number" && meta.fallidas > 0);

export async function descargar(deps: DepsDescarga = {}): Promise<ResultadoDescarga> {
  let resultado: ResultadoDescarga;
  try {
    resultado = await descargarSinCapturar(deps);
  } catch (e) {
    resultado = { estado: e instanceof Fatal ? e.estado : "fallo" };
  }
  // El service worker no ve el 401 de la descarga (lleva x-vtdocs-descarga): se purga aquí lo mismo que su purga "todo".
  if (resultado.estado === "sesion") await purgarSesion("caches" in deps ? deps.caches : (globalThis as any).caches);
  return resultado;
}

// Todas las descargas y todas las páginas guardadas (de cualquier versión); nunca la base ni cachés ajenas. Nunca lanza.
async function purgarSesion(caches: any): Promise<void> {
  try {
    if (!caches || typeof caches.keys !== "function" || typeof caches.delete !== "function") return;
    for (const n of await caches.keys()) {
      if (typeof n !== "string" || !(n.startsWith(PREFIJO_DESCARGA) || n.startsWith(PREFIJO_PAGINAS))) continue;
      try {
        await caches.delete(n);
      } catch {}
    }
  } catch {}
}

// Lee el marcador de sesión. Distingue «no se pudo leer» (undefined: el almacén o la función lanza, o no hay getItem) de
// «leído» (cadena o null). Nunca lanza.
function leerMarcador(almacen: DepsDescarga["almacen"] | undefined, porDefecto: boolean): string | null | undefined {
  try {
    const a = porDefecto ? (globalThis as any).localStorage : typeof almacen === "function" ? almacen() : almacen;
    if (!a || typeof a.getItem !== "function") return undefined;
    const v = a.getItem(CLAVE_USUARIO);
    return typeof v === "string" ? v : null;
  } catch {
    return undefined;
  }
}

async function descargarSinCapturar(deps: DepsDescarga): Promise<ResultadoDescarga> {
  const g: any = globalThis;
  const caches: CachesLike | undefined = "caches" in deps ? deps.caches : g.caches;
  const pedir = "fetch" in deps ? deps.fetch : typeof g.fetch === "function" ? g.fetch.bind(g) : undefined;
  const storage = "storage" in deps ? deps.storage : g.navigator?.storage;
  const origen = deps.origen ?? g.location?.origin;
  const ahora = deps.ahora ?? Date.now;
  const locks = "locks" in deps ? deps.locks : g.navigator?.locks;
  const marcadorPorDefecto = !("almacen" in deps);
  const marcador = () => leerMarcador(deps.almacen, marcadorPorDefecto);
  const usuarioInicial = marcador();
  const concurrencia = Math.max(1, Math.floor(Number(deps.concurrencia ?? 4)) || 1);
  if (!caches || typeof caches.open !== "function" || typeof caches.keys !== "function" || typeof caches.delete !== "function") return { estado: "fallo" };
  if (typeof pedir !== "function" || typeof origen !== "string") return { estado: "fallo" };

  const init: RequestInit = { credentials: "same-origin", redirect: "manual", cache: "no-store", headers: { [CABECERA_DESCARGA]: "1" } };

  // opaqueredirect no dice adónde lleva: /auth/me se pregunta una sola vez por descarga; solo un 401 es sesión vencida.
  let comprobacion: Promise<boolean> | null = null;
  const sesionVencida = () => {
    comprobacion ??= (async () => {
      let res: Response;
      try {
        res = await pedir("/auth/me", { credentials: "same-origin", redirect: "manual", cache: "no-store" });
      } catch {
        throw new Fatal("red");
      }
      return res.type !== "opaqueredirect" && res.type !== "opaque" && res.status === 401;
    })();
    return comprobacion;
  };

  let guardadas = 0;
  let omitidas = 0;
  let fallidas = 0;
  let bytes = 0;
  let paginas = 0;

  // null: se salta (omitida o fallida, ya contada). Lanza Fatal en sesión vencida o sin red.
  const obtener = async (url: string): Promise<Response | null> => {
    let res: Response;
    try {
      res = await pedir(url, init);
    } catch {
      throw new Fatal("red");
    }
    if (res.status === 401) throw new Fatal("sesion");
    if (res.type === "opaqueredirect") {
      if (await sesionVencida()) throw new Fatal("sesion");
      omitidas++;
      return null;
    }
    if (res.status >= 500) {
      fallidas++;
      return null;
    }
    if (res.status !== 200 || res.type !== "basic" || res.redirected) {
      omitidas++;
      return null;
    }
    return res;
  };

  // Lista.
  let resLista: Response;
  try {
    resLista = await pedir(RUTA_LISTA, init);
  } catch {
    return { estado: "red" };
  }
  if (resLista.status === 401) return { estado: "sesion" };
  if (resLista.type === "opaqueredirect") return { estado: (await sesionVencida()) ? "sesion" : "fallo" };
  if (resLista.status !== 200 || resLista.type !== "basic" || resLista.redirected) return { estado: "fallo" };
  let json: unknown;
  try {
    json = await resLista.json();
  } catch {
    return { estado: "fallo" };
  }
  const lista = validarLista(json, origen);
  if (!lista) return { estado: "fallo" };

  let persistente = false;
  try {
    if (storage && typeof storage.persist === "function") persistente = (await storage.persist()) === true;
  } catch {}

  const t = ahora();
  const nombre = `${PREFIJO_DESCARGA}${lista.version}-${t}`;
  let exito = false;
  try {
    const cache = await caches.open(nombre);

    const guardar = async (url: string, res: Response) => {
      const cuerpo = await res.clone().arrayBuffer();
      try {
        await cache.put(new URL(url, origen).href, res);
      } catch (e: any) {
        throw new Fatal(e?.name === "QuotaExceededError" ? "espacio" : "fallo");
      }
      bytes += cuerpo.byteLength;
      guardadas++;
      if (esPagina(url, origen)) paginas++;
    };

    let hechas = 0;
    let total = lista.urls.length + lista.hardware.length;
    const avanzar = () => {
      hechas++;
      try {
        deps.alAvanzar?.({ hechas, total });
      } catch {}
    };

    const cola: Array<() => Promise<void>> = [];
    for (const u of lista.urls) {
      cola.push(async () => {
        const res = await obtener(u);
        if (res) await guardar(u, res);
        avanzar();
      });
    }
    for (const { proyecto, disciplina } of lista.hardware) {
      cola.push(async () => {
        const u = urlHardware(proyecto, disciplina);
        const res = await obtener(u);
        if (res) {
          let indice: any;
          try {
            indice = await res.clone().json();
          } catch {
            indice = null;
          }
          if (indice && typeof indice === "object") {
            await guardar(u, res);
            const slugs = new Set<string>();
            for (const p of Array.isArray(indice.paginas) ? indice.paginas : []) {
              if (p && typeof p.slug === "string" && SLUG.test(p.slug)) slugs.add(p.slug);
            }
            total += slugs.size;
            for (const slug of slugs) {
              cola.push(async () => {
                const up = urlHardware(proyecto, disciplina, slug);
                const rp = await obtener(up);
                if (rp) await guardar(up, rp);
                avanzar();
              });
            }
          } else {
            omitidas++;
          }
        }
        avanzar();
      });
    }

    // Cola con `concurrencia` trabajadores; el primer fatal detiene a los demás y se espera a que paren.
    let fatal: unknown = null;
    const trabajador = async () => {
      while (cola.length && fatal === null) {
        const tarea = cola.shift()!;
        try {
          await tarea();
        } catch (e) {
          fatal ??= e;
        }
      }
    };
    while (cola.length && fatal === null) await Promise.all(Array.from({ length: concurrencia }, trabajador));
    if (fatal !== null) throw fatal;

    const cerrar = async (): Promise<ResultadoDescarga> => {
      // Si se salió durante la descarga, u otra pestaña más reciente la borró (la caché ya no está), no se vuelve a crear.
      if (!(await caches.keys()).includes(nombre)) return { estado: "cancelada" };
      // «Salir» (u otra persona) en otra pestaña durante la descarga: la caché nueva no se queda.
      // Si la lectura inicial falló, se omite la comparación; si la inicial fue una cadena y la final falla, falla cerrado.
      const usuarioFinal = marcador();
      if (typeof usuarioInicial === "string" && usuarioFinal === undefined) return { estado: "cancelada" };
      if (usuarioInicial !== undefined && usuarioFinal !== undefined && usuarioFinal !== usuarioInicial) return { estado: "cancelada" };
      const otras = (await nombresDescarga(caches)).filter((n) => n !== nombre);
      if (fallidas > 0) {
        if (paginas === 0) return { estado: "fallo" };
        for (const n of otras) {
          if (esCompleta(await metaDe(caches, n))) return { estado: "incompleta", fallidas };
        }
      }
      const meta: MetaDescarga = { version: lista.version, fecha: new Date(t).toISOString(), bytes, guardadas, paginas, omitidas, fallidas, persistente };
      try {
        await cache.put(CLAVE_META, new Response(JSON.stringify(meta), { headers: { "Content-Type": "application/json" } }));
      } catch (e: any) {
        throw new Fatal(e?.name === "QuotaExceededError" ? "espacio" : "fallo");
      }
      if (!(await caches.keys()).includes(nombre)) return { estado: "cancelada" };
      exito = true;
      const propio = msDe(nombre);
      for (const n of otras) {
        if (msDe(n) >= propio) continue;
        try {
          await caches.delete(n);
        } catch {}
      }
      return fallidas > 0 ? { estado: "parcial", ...meta } : { estado: "lista", ...meta };
    };
    return await conCandado(locks, cerrar);
  } finally {
    if (!exito) {
      try {
        await caches.delete(nombre);
      } catch {}
    }
  }
}

// Meta de la descarga completa (con meta) más reciente, o null. Nunca lanza.
export async function leerDescarga(caches: any): Promise<MetaDescarga | null> {
  try {
    if (!caches) return null;
    for (const nombre of await nombresDescarga(caches)) {
      const res = await (await caches.open(nombre)).match(CLAVE_META);
      if (!res) continue;
      const meta = await res.json();
      if (meta && typeof meta === "object" && typeof meta.version === "string") return meta as MetaDescarga;
    }
    return null;
  } catch {
    return null;
  }
}

// Borra todas las descargas y nada más. Nunca lanza.
export async function borrarDescarga(caches: any): Promise<void> {
  try {
    if (!caches) return;
    for (const nombre of await nombresDescarga(caches)) {
      try {
        await caches.delete(nombre);
      } catch {}
    }
  } catch {}
}
