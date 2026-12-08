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

// Espera a `p` sin pasar de lo que quede del tope; nunca lanza.
async function conTope(p: Promise<unknown>, tope: Promise<void>): Promise<void> {
  try {
    await Promise.race([p.catch(() => {}), tope]);
  } catch {}
}

// Al salir: avisa al service worker (deja de guardar), borra las cachés del portal y el login recordado, y da de baja los
// registros. No toca el resto de localStorage ni IndexedDB. Todo bajo el mismo tope de tiempo. Nunca lanza.
export async function limpiarAlSalir({ caches, almacen, nav, maxMs = 1500 }: { caches: CachesLike; almacen: AlmacenLike; nav?: any; maxMs?: number }): Promise<void> {
  let sw: any;
  try {
    sw = nav?.serviceWorker;
  } catch {
    sw = undefined;
  }
  try {
    sw?.controller?.postMessage({ tipo: "salir" });
  } catch {}
  try {
    almacen.removeItem(CLAVE_USUARIO);
  } catch {}
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  const tope = new Promise<void>((resolver) => {
    temporizador = setTimeout(resolver, maxMs);
  });
  const bajas = (async () => {
    const regs = await sw?.getRegistrations?.();
    if (regs) await Promise.all(Array.from(regs as any[]).map((r: any) => Promise.resolve().then(() => r.unregister()).catch(() => {})));
  })();
  try {
    await Promise.all([conTope(borrarCaches(caches, PREFIJO_CACHE), tope), conTope(bajas, tope)]);
  } finally {
    clearTimeout(temporizador);
  }
}

type DepsSalir = { caches: CachesLike; almacen: AlmacenLike; nav?: any; navegar: (url: string) => void; maxMs?: number };

// Conecta el enlace «Salir»: limpia lo guardado y luego navega al href. Sin red no navega y avisa.
export function conectarSalir(doc: any, { caches, almacen, nav, navegar, maxMs }: DepsSalir): void {
  try {
    const enlace = doc?.querySelector?.("a[data-salir]");
    if (!enlace) return;
    let enCurso = false;
    enlace.addEventListener("click", async (e: any) => {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (enCurso) return;
      enCurso = true;
      try {
        enlace.setAttribute("aria-disabled", "true");
        const aviso = doc.querySelector?.("[data-salir-aviso]");
        if (aviso) aviso.textContent = "";
        await limpiarAlSalir({ caches, almacen, nav, maxMs });
        let sinRed = false;
        try {
          sinRed = nav?.onLine === false;
        } catch {}
        if (sinRed) {
          if (aviso) aviso.textContent = "Necesitas conexión para cerrar la sesión. Lo guardado en este dispositivo ya se borró.";
          enlace.removeAttribute("aria-disabled");
          return;
        }
        navegar(enlace.href);
      } catch {
        try {
          navegar(enlace.href);
        } catch {}
      } finally {
        enCurso = false;
      }
    });
  } catch {}
}

// Muestra @login en la cabecera y comprueba si cambió el usuario. Nunca lanza.
export async function alCargarUsuario(me: any, { doc, caches, almacen }: { doc: any; caches: CachesLike; almacen: AlmacenLike }): Promise<boolean> {
  try {
    const login = typeof me?.login === "string" && me.login ? me.login : null;
    if (login) {
      const el = doc?.getElementById?.("user");
      if (el) el.textContent = `@${login}`;
    }
    return await comprobarUsuario(login, { caches, almacen });
  } catch {
    return false;
  }
}
