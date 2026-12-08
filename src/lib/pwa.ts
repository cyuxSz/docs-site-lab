// Parte de la página de la PWA: registro del service worker, borrado de lo guardado al salir y al cambiar de usuario.
// Los prefijos deben coincidir con public/sw.js. Nada aquí lanza: la salida y la navegación no dependen de la caché.
export const PREFIJO_CACHE = "vtdocs-";
export const PREFIJO_PAGINAS = "vtdocs-paginas-";
export const CLAVE_USUARIO = "vtdocs-usuario";

type CachesLike = { keys(): Promise<string[]>; delete(nombre: string): Promise<boolean> } | undefined | null;
type AlmacenLike = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };

export async function registrarServiceWorker(nav: any): Promise<void> {
  try {
    const sw = nav?.serviceWorker;
    if (!sw) return;
    await sw.register("/sw.js", { scope: "/" });
  } catch {
    // Sin soporte, documento aislado (SecurityError) o registro fallido: el portal sigue funcionando en línea.
  }
}

export function debePurgar(anterior: string | null | undefined, actual: string | null | undefined): boolean {
  if (!actual) return false;
  if (!anterior) return true;
  return anterior.toLowerCase() !== actual.toLowerCase();
}

async function borrarCaches(caches: CachesLike, prefijo: string): Promise<void> {
  if (!caches) return;
  const nombres = await caches.keys();
  for (const n of nombres) if (n.startsWith(prefijo)) await caches.delete(n);
}

// Devuelve true si el login guardado se actualizó (hubo purga o no había Cache API).
export async function comprobarUsuario(actual: string | null | undefined, { caches, almacen }: { caches: CachesLike; almacen: AlmacenLike }): Promise<boolean> {
  try {
    let anterior: string | null = null;
    try {
      anterior = almacen.getItem(CLAVE_USUARIO);
    } catch {}
    if (!debePurgar(anterior, actual)) return false;
    await borrarCaches(caches, PREFIJO_PAGINAS);
    almacen.setItem(CLAVE_USUARIO, String(actual));
    return true;
  } catch {
    // Si el borrado falla no se guarda el login nuevo: se reintenta en la siguiente página.
    return false;
  }
}

export async function limpiarAlSalir({ caches, almacen, maxMs = 1500 }: { caches: CachesLike; almacen: AlmacenLike; maxMs?: number }): Promise<void> {
  try {
    almacen.removeItem(CLAVE_USUARIO);
  } catch {}
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  const tope = new Promise<void>((resolver) => {
    temporizador = setTimeout(resolver, maxMs);
  });
  try {
    await Promise.race([borrarCaches(caches, PREFIJO_CACHE).catch(() => {}), tope]);
  } catch {
  } finally {
    clearTimeout(temporizador);
  }
}
