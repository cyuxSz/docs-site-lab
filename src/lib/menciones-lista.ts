// Menciones sin leer: respuesta de /api/comentarios/?menciones=1, su caché y lo ya leído. Lógica pura; el almacén que recibe es
// el de la cuenta (cuenta-lectura.ts). Lo cubre tests/ola6-menciones.test.mjs.
import { enlaceHilo } from "./comentarios.ts";
import type { Almacen } from "./rutas.ts";

export const URL_MENCIONES = "/api/comentarios/?menciones=1";
export interface Mencion {
  id: string;
  href: string;
  origen: string; // «UUV · electronica/placa»
  autor: string;
  creado: string;
  extracto: string;
}
export interface ListaMenciones {
  yo: string;
  hayMas: boolean;
  menciones: Mencion[];
}

const PAGINA = /^(?:\/[A-Za-z0-9_-]+){2,}\/$/;
const ID = /^[0-9a-f-]{36}$/i;
const texto = (v: unknown): string => (typeof v === "string" ? v : "");

// null si la respuesta no sirve; una fila mal formada se descarta.
export function leerRespuesta(json: any): ListaMenciones | null {
  if (typeof json?.yo !== "string" || !Array.isArray(json.menciones)) return null;
  const menciones = json.menciones.flatMap((m: any): Mencion[] => {
    if (typeof m?.pagina !== "string" || !PAGINA.test(m.pagina) || typeof m.id !== "string" || !ID.test(m.id)) return [];
    const [, id, ...resto] = m.pagina.slice(0, -1).split("/");
    return [{
      id: m.id,
      href: enlaceHilo(m.pagina, m.id, m.disciplina === true ? [resto[0]] : []),
      origen: `${(texto(m.proyecto) || id).split(" · ")[0]} · ${resto.join("/")}`,
      autor: texto(m.autor),
      creado: texto(m.creado),
      extracto: texto(m.extracto),
    }];
  });
  return { yo: json.yo, hayMas: json.hayMas === true, menciones };
}

// ---------- caché de la pestaña ----------
export const TTL_MENCIONES = 5 * 60_000;
export const CLAVE_CACHE = "menciones:lista";
export const escribirCache = (lista: ListaMenciones, ahora = Date.now()): string => JSON.stringify({ t: ahora, d: lista });
export function leerCache(crudo: string | null, ahora = Date.now(), ttl = TTL_MENCIONES): ListaMenciones | null {
  try {
    const o = JSON.parse(crudo ?? "");
    const edad = ahora - o.t;
    return edad >= 0 && edad <= ttl && Array.isArray(o.d?.menciones) ? o.d : null;
  } catch {
    return null;
  }
}

// ---------- leídas ----------
const CLAVE_LEIDAS = "menciones:leidas";
const MAX_LEIDAS = 1000;
export function leidas(alm: Almacen): string[] {
  try {
    const v = JSON.parse(alm.get(CLAVE_LEIDAS) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
// Suma a lo guardado (otra pestaña pudo marcar otras).
export function marcarLeidas(alm: Almacen, ids: string[]): void {
  alm.set(CLAVE_LEIDAS, JSON.stringify([...new Set([...leidas(alm), ...ids])].slice(-MAX_LEIDAS)));
}
export function sinLeer(lista: ListaMenciones | null, yaLeidas: Iterable<string>): Mencion[] {
  const set = new Set(yaLeidas);
  return (lista?.menciones ?? []).filter((m) => !set.has(m.id));
}
export const textoContador = (n: number): string => (n > 99 ? "99+" : String(n));
export const etiquetaMenciones = (n: number): string => (n === 0 ? "Menciones" : `Menciones, ${n} sin leer`);
