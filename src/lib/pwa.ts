// Parte de la página de la PWA: registro del service worker, borrado de lo guardado al salir y al cambiar de usuario.
// Los prefijos deben coincidir con public/sw.js. Nada aquí lanza: la salida y la navegación no dependen de la caché.
import { renovarMarca } from "./caducidad.ts";
import { BD_BORRADORES, abrirAlmacen } from "./borradores.ts";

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

// Cambios sin enviar: «Salir» avisa antes de borrarlos y, con modificador, los conserva.
export const ESTADOS_A_CONSERVAR = ["pendiente", "conflicto", "no-enviable"];

type IdbOFn = any;

// La IndexedDB puede ser el objeto o una función que la da (leer indexedDB puede lanzar SecurityError). null si no sirve.
function resolverIdb(i: IdbOFn): any {
  try {
    const r = typeof i === "function" ? i() : i;
    if (r && typeof r.open === "function" && typeof r.deleteDatabase === "function") return r;
  } catch {}
  return null;
}

// Espera a `p` como mucho `ms`; si tarda, falla o lanza, devuelve `porDefecto`.
async function antesDe<T>(p: () => Promise<T>, ms: number, porDefecto: T): Promise<T> {
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  const tope = new Promise<T>((resolver) => {
    temporizador = setTimeout(() => resolver(porDefecto), ms);
  });
  try {
    return await Promise.race([Promise.resolve().then(p).catch(() => porDefecto), tope]);
  } catch {
    return porDefecto;
  } finally {
    clearTimeout(temporizador);
  }
}

const seConserva = (b: any): boolean => {
  try {
    return ESTADOS_A_CONSERVAR.includes(b?.estado);
  } catch {
    return false;
  }
};

// Cuántos borradores, de cualquier usuario, se perderían al salir. 0 si no se puede saber. No borra nada. Nunca lanza.
export async function contarBorradoresAConservar(idb: IdbOFn, { maxMs = 1500 }: { maxMs?: number } = {}): Promise<number> {
  const f = resolverIdb(idb);
  if (!f) return 0;
  return antesDe(
    async () => {
      const almacen = await abrirAlmacen(f);
      if (!almacen) return 0;
      const lista = await almacen.listar();
      return lista.filter(seConserva).length;
    },
    maxMs,
    0,
  );
}

// Sin `conservar` borra la base de borradores; con `conservar`, solo los registros que no hay que conservar. Nunca toca
// otra base. true si lo logró dentro del tope. Nunca lanza.
export async function borrarBorradores(idb: IdbOFn, { conservar = false, maxMs = 1500 }: { conservar?: boolean; maxMs?: number } = {}): Promise<boolean> {
  const f = resolverIdb(idb);
  if (!f) return false;
  if (conservar) {
    return antesDe(
      async () => {
        const almacen = await abrirAlmacen(f);
        if (!almacen) return false;
        const lista = await almacen.listar();
        for (const b of lista) {
          if (seConserva(b)) continue;
          try {
            await almacen.borrar(b.id);
          } catch {}
        }
        return true;
      },
      maxMs,
      false,
    );
  }
  return antesDe(
    () =>
      new Promise<boolean>((resolver) => {
        let req: any;
        try {
          req = f.deleteDatabase(BD_BORRADORES);
        } catch {
          return resolver(false);
        }
        if (!req) return resolver(false);
        // «blocked» no es éxito: se sigue esperando a success o error hasta el tope.
        req.onsuccess = () => resolver(true);
        req.onerror = () => resolver(false);
      }),
    maxMs,
    false,
  );
}

export function textoAvisoSalir(n: unknown): string {
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1) return "";
  if (n === 1) return "Hay 1 cambio sin enviar en este dispositivo (en cola, en conflicto o que no se pudo enviar). Si sales, se borra.";
  return `Hay ${n} cambios sin enviar en este dispositivo (en cola, en conflicto o que no se pudieron enviar). Si sales, se borran.`;
}

// Al salir: avisa al service worker (deja de guardar), borra las cachés del portal, el login recordado y los borradores
// de IndexedDB (todos o, con `borradores: "sobrantes"`, solo los que no hay que conservar), y da de baja los registros.
// No toca el resto de localStorage ni otras bases. Todo en paralelo bajo el mismo tope de tiempo. Nunca lanza.
export async function limpiarAlSalir({
  caches,
  almacen: almacenOFn,
  nav,
  idb,
  borradores = "todos",
  maxMs = 1500,
}: {
  caches: CachesLike;
  almacen: AlmacenOFn;
  nav?: any;
  idb?: IdbOFn;
  borradores?: "todos" | "sobrantes";
  maxMs?: number;
}): Promise<void> {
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
  const bd = Promise.resolve().then(() => borrarBorradores(idb, { conservar: borradores === "sobrantes", maxMs }));
  try {
    await Promise.all([conTope(borrarCaches(caches, PREFIJO_CACHE), tope), conTope(bajas, tope), conTope(bd, tope)]);
  } finally {
    clearTimeout(temporizador);
  }
}

// Diálogo #salir-borradores: true solo con «Salir y borrarlos». Cancelar, Escape o un diálogo que no abre: false.
export function preguntarSalir(doc: any, n: number): Promise<boolean> {
  try {
    const dlg = doc?.getElementById?.("salir-borradores");
    const ok = dlg?.querySelector?.("[data-salir-ok]");
    const no = dlg?.querySelector?.("[data-salir-no]");
    if (!dlg || !ok || !no || typeof dlg.showModal !== "function") return Promise.resolve(false);
    const texto = dlg.querySelector("[data-salir-borradores-texto]");
    if (texto) texto.textContent = textoAvisoSalir(n);
    return new Promise((resolver) => {
      // El AbortController de la ventana del documento: la señal tiene que ser de la misma ventana que los oyentes.
      const Ctl = doc.defaultView?.AbortController ?? AbortController;
      const ctl = new Ctl();
      let hecho = false;
      const fin = (valor: boolean) => {
        if (hecho) return;
        hecho = true;
        ctl.abort();
        try {
          if (dlg.open) dlg.close();
        } catch {}
        resolver(valor);
      };
      try {
        ok.addEventListener(
          "click",
          () => {
            dlg.returnValue = "ok";
            fin(true);
          },
          { signal: ctl.signal },
        );
        no.addEventListener("click", () => fin(false), { signal: ctl.signal });
        dlg.addEventListener("cancel", () => fin(false), { signal: ctl.signal });
        dlg.addEventListener("close", () => (dlg.open ? undefined : fin(dlg.returnValue === "ok")), { signal: ctl.signal });
        dlg.returnValue = "no";
        if (!dlg.open) dlg.showModal();
        no.focus();
      } catch {
        fin(false);
      }
    });
  } catch {
    return Promise.resolve(false);
  }
}

type DepsSalir = { caches: CachesLike; almacen: AlmacenOFn; nav?: any; idb?: IdbOFn; navegar: (url: string) => void; maxMs?: number };

// Conecta el enlace «Salir»: si hay cambios sin enviar pregunta antes; luego limpia lo guardado y navega al href. Sin red
// no navega y avisa.
export function conectarSalir(doc: any, { caches, almacen, nav, idb, navegar, maxMs }: DepsSalir): void {
  try {
    const enlace = doc?.querySelector?.("a[data-salir]");
    if (!enlace) return;
    let enCurso = false;
    // Ctrl/Cmd/Shift/Alt o clic medio: el navegador abre otra pestaña o ventana y no se puede preguntar antes. Se limpia
    // igual, sin cancelar ni navegar, y se conservan los cambios sin enviar.
    const limpiarSolo = async () => {
      try {
        await limpiarAlSalir({ caches, almacen, nav, idb, borradores: "sobrantes", maxMs });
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
        const n = idb === undefined ? 0 : await contarBorradoresAConservar(idb, { maxMs });
        if (n > 0) {
          let confirmado = false;
          try {
            confirmado = await preguntarSalir(doc, n);
          } catch {
            confirmado = false;
          }
          if (!confirmado) {
            enlace.removeAttribute("aria-disabled");
            try {
              enlace.focus?.();
            } catch {}
            return;
          }
        }
        await limpiarAlSalir({ caches, almacen, nav, idb, maxMs });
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
