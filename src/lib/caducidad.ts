// Caducidad de las copias guardadas en el dispositivo. La página guarda en la caché vtdocs-sesion la marca de la última
// comprobación de sesión con éxito ({"ms": …} en /__vtdocs/sesion); el service worker (public/sw.js) la lee y deja de
// servir sin red lo visitado pasados DIAS_PAGINAS días y la descarga pasados DIAS_DESCARGA. Solo la página escribe la
// marca. Constantes y vigencia deben coincidir con public/sw.js; los prefijos, con src/lib/pwa.ts (aquí se repiten para
// no crear un ciclo de importación). Nada aquí lanza.
export const CACHE_SESION = "vtdocs-sesion";
export const CLAVE_SESION = "/__vtdocs/sesion";
// Igual a SESSION_DAYS de lib/login-core.mjs.
export const DIAS_PAGINAS = 7;
export const DIAS_DESCARGA = 30;
const PREFIJO_PAGINAS = "vtdocs-paginas-";
const PREFIJO_DESCARGA = "vtdocs-descarga-";
const DIA_MS = 864e5;

export type Vigencia = { paginas: boolean; descarga: boolean };

// Vigente solo con una marca numérica finita, no futura y dentro del plazo (el plazo exacto ya venció). Pura.
export function vigencia(marca: unknown, ahora: number): Vigencia {
  if (typeof marca !== "number" || !Number.isFinite(marca) || !(marca <= ahora)) return { paginas: false, descarga: false };
  const pasado = ahora - marca;
  return { paginas: pasado < DIAS_PAGINAS * DIA_MS, descarga: pasado < DIAS_DESCARGA * DIA_MS };
}

// Fecha (ms) en que vence la descarga con esta marca, o null sin marca válida. Pura.
export function venceDescarga(marca: unknown): number | null {
  if (typeof marca !== "number" || !Number.isFinite(marca)) return null;
  return marca + DIAS_DESCARGA * DIA_MS;
}

// La marca guardada o null. Nunca crea vtdocs-sesion (has antes de open). Nunca lanza.
export async function leerMarca(caches: any): Promise<number | null> {
  try {
    if (!caches || typeof caches.has !== "function" || typeof caches.open !== "function") return null;
    if (!(await caches.has(CACHE_SESION))) return null;
    const res = await (await caches.open(CACHE_SESION)).match(CLAVE_SESION);
    if (!res) return null;
    const json = await res.json();
    const ms = json && typeof json === "object" ? json.ms : undefined;
    return typeof ms === "number" && Number.isFinite(ms) ? ms : null;
  } catch {
    return null;
  }
}

// Renueva la marca: primero borra lo que ya venció con la marca anterior (renovar no revive copias vencidas) y solo
// después escribe {ms: ahora()}. Devuelve false si algo falla (y entonces no escribe). Nunca lanza.
export async function renovarMarca({
  caches,
  ahora = Date.now,
  mismoUsuario,
}: {
  caches: any;
  ahora?: () => number;
  mismoUsuario?: () => boolean;
}): Promise<boolean> {
  try {
    if (!caches) return false;
    for (const f of ["has", "open", "keys", "delete"]) if (typeof caches[f] !== "function") return false;
    const t = ahora();
    const marca = await leerMarca(caches);
    const vig = vigencia(marca, t);
    const prefijos: string[] = [];
    if (!vig.paginas) prefijos.push(PREFIJO_PAGINAS);
    if (!vig.descarga) prefijos.push(PREFIJO_DESCARGA);
    if (prefijos.length) {
      for (const n of await caches.keys()) {
        if (typeof n === "string" && prefijos.some((p) => n.startsWith(p))) await caches.delete(n);
      }
    }
    // Otra pestaña pudo salir o cambiar de usuario mientras se borraba: se comprueba antes de abrir (abrir recrea la
    // caché) y otra vez justo antes de escribir. Si la segunda falla, abrir ya dejó la caché vacía: se intenta borrarla.
    // Si no es el mismo usuario (o la comprobación lanza), no se escribe.
    const sigue = () => {
      try {
        return mismoUsuario === undefined || mismoUsuario() === true;
      } catch {
        return false;
      }
    };
    const borrarSesion = async () => {
      try {
        await caches.delete(CACHE_SESION);
      } catch {}
    };
    if (!sigue()) {
      // No se abre aquí, pero leerMarca pudo recrear la caché vacía si otra pestaña salió entre has y open: sin marca
      // leída, una vtdocs-sesion que exista no sirve. Con marca anterior no se toca.
      try {
        if (marca === null && (await caches.has(CACHE_SESION))) await borrarSesion();
      } catch {}
      return false;
    }
    const cache = await caches.open(CACHE_SESION);
    if (!sigue()) {
      await borrarSesion();
      return false;
    }
    await cache.put(CLAVE_SESION, new Response(JSON.stringify({ ms: t }), { headers: { "Content-Type": "application/json" } }));
    return true;
  } catch {
    return false;
  }
}
