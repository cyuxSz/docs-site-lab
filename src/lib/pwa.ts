// Parte de la página de la PWA: registro del service worker, borrado de lo guardado al salir y al cambiar de usuario.
// Los prefijos deben coincidir con public/sw.js. Nada aquí lanza: la salida y la navegación no dependen de la caché.
import { renovarMarca } from "./caducidad.ts";

export const PREFIJO_CACHE = "vtdocs-";
export const PREFIJO_PAGINAS = "vtdocs-paginas-";
// Descarga para leer sin conexión (src/lib/descarga.ts): mismo prefijo que en descarga.ts y sw.js.
export const PREFIJO_DESCARGA = "vtdocs-descarga-";
export const CLAVE_USUARIO = "vtdocs-usuario";

type CachesLike = { keys(): Promise<string[]>; delete(nombre: string): Promise<boolean> } | undefined | null;
type AlmacenLike = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };

type AlmacenOFn = AlmacenLike | (() => AlmacenLike);

// El almacén puede ser el objeto o una función que lo da (acceso perezoso: leer localStorage puede lanzar SecurityError).
// Si no se puede obtener, se devuelve uno que lanza al usarse y cada llamada ya lo captura.
function resolverAlmacen(a: AlmacenOFn | undefined | null): AlmacenLike {
  try {
    const r = typeof a === "function" ? a() : a;
    if (r) return r;
  } catch {}
  const fallo = () => {
    throw new Error("Almacenamiento no disponible");
  };
  return { getItem: fallo, setItem: fallo, removeItem: fallo };
}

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

async function borrarCaches(caches: CachesLike, ...prefijos: string[]): Promise<void> {
  if (!caches) return;
  const nombres = await caches.keys();
  for (const n of nombres) if (prefijos.some((p) => n.startsWith(p))) await caches.delete(n);
}

// Devuelve true si el login guardado se actualizó (hubo purga o no había Cache API).
export async function comprobarUsuario(actual: string | null | undefined, { caches, almacen: almacenOFn }: { caches: CachesLike; almacen: AlmacenOFn }): Promise<boolean> {
  try {
    const almacen = resolverAlmacen(almacenOFn);
    let anterior: string | null = null;
    try {
      anterior = almacen.getItem(CLAVE_USUARIO);
    } catch {}
    if (!debePurgar(anterior, actual)) return false;
    await borrarCaches(caches, PREFIJO_PAGINAS, PREFIJO_DESCARGA);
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
export async function limpiarAlSalir({ caches, almacen: almacenOFn, nav, maxMs = 1500 }: { caches: CachesLike; almacen: AlmacenOFn; nav?: any; maxMs?: number }): Promise<void> {
  const almacen = resolverAlmacen(almacenOFn);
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

type DepsSalir = { caches: CachesLike; almacen: AlmacenOFn; nav?: any; navegar: (url: string) => void; maxMs?: number };

// Conecta el enlace «Salir»: limpia lo guardado y luego navega al href. Sin red no navega y avisa.
export function conectarSalir(doc: any, { caches, almacen, nav, navegar, maxMs }: DepsSalir): void {
  try {
    const enlace = doc?.querySelector?.("a[data-salir]");
    if (!enlace) return;
    let enCurso = false;
    // Ctrl/Cmd/Shift/Alt o clic medio: el navegador abre otra pestaña o ventana. Se limpia igual, sin cancelar ni navegar.
    const limpiarSolo = async () => {
      try {
        await limpiarAlSalir({ caches, almacen, nav, maxMs });
      } catch {}
    };
    enlace.addEventListener("auxclick", async (e: any) => {
      if (e.defaultPrevented || e.button !== 1) return;
      await limpiarSolo();
    });
    enlace.addEventListener("click", async (e: any) => {
      if (e.defaultPrevented) return;
      if (e.button === 1 || (e.button === 0 && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey))) {
        await limpiarSolo();
        return;
      }
      if (e.button !== 0) return;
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

// Muestra @login en la cabecera, comprueba si cambió el usuario y, si el login guardado es el de la sesión, renueva la
// marca de caducidad de las copias (src/lib/caducidad.ts). Nunca lanza.
export async function alCargarUsuario(
  me: any,
  { doc, caches, almacen, ahora = Date.now }: { doc: any; caches: CachesLike; almacen: AlmacenOFn; ahora?: () => number },
): Promise<boolean> {
  try {
    const login = typeof me?.login === "string" && me.login ? me.login : null;
    if (login) {
      const el = doc?.getElementById?.("user");
      if (el) el.textContent = `@${login}`;
    }
    const resultado = await comprobarUsuario(login, { caches, almacen });
    if (login) {
      let guardado: string | null = null;
      try {
        guardado = resolverAlmacen(almacen).getItem(CLAVE_USUARIO);
      } catch {
        guardado = null;
      }
      // Solo con el mismo usuario guardado: si la purga por cambio de usuario falló, las copias no se renuevan.
      if (typeof guardado === "string" && guardado.toLowerCase() === login.toLowerCase()) {
        const mismoUsuario = () => {
          const actual = resolverAlmacen(almacen).getItem(CLAVE_USUARIO);
          return typeof actual === "string" && actual.toLowerCase() === login.toLowerCase();
        };
        await renovarMarca({ caches, ahora, mismoUsuario });
      }
    }
    return resultado;
  } catch {
    return false;
  }
}

// theme-color del navegador: sigue al tema elegido (data-theme), no a prefers-color-scheme. Iguales al --bg de global.css.
export const COLOR_TEMA = { oscuro: "#020830", claro: "#f6f8fa" };

export function sincronizarThemeColor(doc: any): void {
  try {
    const meta = doc?.querySelector?.('meta[name="theme-color"]');
    if (!meta) return;
    const claro = doc.documentElement?.dataset?.theme === "light";
    meta.setAttribute("content", claro ? COLOR_TEMA.claro : COLOR_TEMA.oscuro);
  } catch {}
}

// Chip «Sin conexión»: región viva siempre presente; su texto sigue a navigator.onLine. Devuelve la función que quita los
// oyentes. Nunca lanza (si no se puede leer navigator se da por en línea). No toca [data-salir-aviso].
export function conectarConexion(doc: any, win: any): () => void {
  try {
    const chip = doc?.querySelector?.("[data-sin-conexion]");
    if (!chip || !win) return () => {};
    const actualizar = () => {
      let sinRed = false;
      try {
        sinRed = win.navigator?.onLine === false;
      } catch {}
      const texto = sinRed ? "Sin conexión" : "";
      try {
        if (chip.textContent !== texto) chip.textContent = texto;
      } catch {}
    };
    actualizar();
    win.addEventListener("online", actualizar);
    win.addEventListener("offline", actualizar);
    return () => {
      try {
        win.removeEventListener("online", actualizar);
        win.removeEventListener("offline", actualizar);
      } catch {}
    };
  } catch {
    return () => {};
  }
}
