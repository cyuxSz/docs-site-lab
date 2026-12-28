// Bloques revisados de una página de la wiki, guardados en el dispositivo. Puro: almacén inyectado, nunca lanza.
import type { Almacen } from "./rutas.ts";

export const claveRevisados = (ruta: string): string => `lectura:bloques:${ruta}`;

export function revisados(alm: Almacen, ruta: string): string[] {
  try {
    const lista = JSON.parse(alm.get(claveRevisados(ruta)) ?? "[]");
    return Array.isArray(lista) ? [...new Set(lista.filter((id) => typeof id === "string" && id))] : [];
  } catch {
    return [];
  }
}

export function marcarRevisado(alm: Almacen, ruta: string, id: string): void {
  const lista = revisados(alm, ruta);
  if (!id || lista.includes(id)) return;
  try {
    alm.set(claveRevisados(ruta), JSON.stringify([...lista, id]));
  } catch {
    /* almacén no disponible */
  }
}

export const textoPaso = (indice: number, total: number): string => `Bloque ${indice + 1} de ${total}`;

/** Por dónde empezar: el primer bloque sin revisar, o el primero si ya están todos. */
export const primerPendiente = (ids: string[], hechos: string[]): number => Math.max(0, ids.findIndex((id) => !hechos.includes(id)));
