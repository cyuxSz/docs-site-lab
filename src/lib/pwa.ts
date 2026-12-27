// Parte de la página de la PWA: registro del service worker, borrado de lo guardado al salir y al cambiar de usuario.
// Los prefijos deben coincidir con public/sw.js. Nada aquí lanza: la salida y la navegación no dependen de la caché.
import { renovarMarca } from "./caducidad.ts";
import { BD_BORRADORES, abrirAlmacen } from "./borradores.ts";
import { EVENTO_USUARIO_COMPROBADO, fijarCuenta } from "./cuenta-lectura.ts";
import { almacenSeguro } from "./rutas.ts";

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

export async function registrarServiceWorker(nav: any): Promise<any> {
  try {
    const sw = nav?.serviceWorker;
    if (!sw) return undefined;
    return await sw.register("/sw.js", { scope: "/" });
  } catch {
    // Sin soporte, documento aislado (SecurityError) o registro fallido: el portal sigue funcionando en línea.
    return undefined;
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

// Devuelve true si el login guardado se actualizó (hubo purga o no había Cache API). Con otro usuario o ninguno guardado
// borra también la base de los cambios sin conexión (respaldo si la limpieza al salir no llegó a correr); si eso falla,
// no se guarda el login nuevo y se reintenta en la siguiente página.
export async function comprobarUsuario(
  actual: string | null | undefined,
  { caches, almacen: almacenOFn, idb, maxMs = 1500 }: { caches: CachesLike; almacen: AlmacenOFn; idb?: IdbOFn; maxMs?: number },
): Promise<boolean> {
  try {
    const almacen = resolverAlmacen(almacenOFn);
    let anterior: string | null = null;
    try {
      anterior = almacen.getItem(CLAVE_USUARIO);
    } catch {
      // No se pudo leer el usuario guardado (no es lo mismo que «no hay»): se borran las copias, que se pueden volver a
      // bajar, pero no la base, porque los cambios sin enviar no se recuperan.
      if (actual) await borrarCaches(caches, PREFIJO_PAGINAS, PREFIJO_DESCARGA);
      return false;
    }
    if (!debePurgar(anterior, actual)) return false;
    const [, baseBorrada] = await Promise.all([borrarCaches(caches, PREFIJO_PAGINAS, PREFIJO_DESCARGA), borrarBaseSiExiste(idb, maxMs)]);
    if (!baseBorrada) return false;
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

// Estados de los cambios sin enviar («local» es lo autoguardado sin pulsar Guardar): si hay alguno, «Salir» pregunta antes de borrarlos.
export const ESTADOS_A_CONSERVAR = ["local", "pendiente", "conflicto", "no-enviable"];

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

// Cuántos cambios sin enviar, de cualquier usuario, se perderían al salir. 0 sin IndexedDB; null si existe pero no se
// pudo contar (falla, se bloquea o pasa el tope). No borra nada. Nunca lanza.
export async function contarBorradoresAConservar(idb: IdbOFn, { maxMs = 1500 }: { maxMs?: number } = {}): Promise<number | null> {
  const f = resolverIdb(idb);
  if (!f) return 0;
  return antesDe<number | null>(
    async () => {
      const almacen = await abrirAlmacen(f);
      if (!almacen) return null;
      const lista = await almacen.listar();
      return lista.filter(seConserva).length;
    },
    maxMs,
    null,
  );
}

// Borra la base entera de los cambios sin conexión (nunca otra base). true con success; false si falla, lanza, no hay
// IndexedDB o pasa el tope. Nunca lanza.
export async function borrarBorradores(idb: IdbOFn, { maxMs = 1500 }: { maxMs?: number } = {}): Promise<boolean> {
  const f = resolverIdb(idb);
  if (!f) return false;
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

// Como borrarBorradores, pero sin IndexedDB (ausente, null o que lanza al pedirla) no hay nada que borrar: true.
async function borrarBaseSiExiste(idb: IdbOFn, maxMs: number): Promise<boolean> {
  if (!resolverIdb(idb)) return true;
  return borrarBorradores(idb, { maxMs });
}

export function textoAvisoSalir(n: unknown): string {
  if (n === null) return "No se pudo comprobar si hay cambios sin enviar en este dispositivo. Si sales, se borrará lo que haya.";
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1) return "";
  if (n === 1) return "Hay 1 cambio sin enviar en este dispositivo. Si sales, se borra. Para no perderlo, cancela y envíalo desde el editor con conexión.";
  return `Hay ${n} cambios sin enviar en este dispositivo. Si sales, se borran. Para no perderlos, cancela y envíalos desde el editor con conexión.`;
}

export type InformeSalida = { borradores: boolean };

// Al salir: avisa al service worker (deja de guardar), borra las cachés del portal, el login recordado y la base de
// IndexedDB de los cambios sin conexión, y da de baja los registros. No toca el resto de localStorage ni otras bases.
// Todo en paralelo bajo el mismo tope de tiempo. Nunca lanza. Informa si la base se borró (o no había IndexedDB); si
// no, la borra la próxima carga con sesión (ya no queda usuario guardado) o /auth/signed-out.
export async function limpiarAlSalir({
  caches,
  almacen: almacenOFn,
  nav,
  idb,
  maxMs = 1500,
}: {
  caches: CachesLike;
  almacen: AlmacenOFn;
  nav?: any;
  idb?: IdbOFn;
  maxMs?: number;
}): Promise<InformeSalida> {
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
  let baseBorrada = false;
  const bd = Promise.resolve()
    .then(() => borrarBaseSiExiste(idb, maxMs))
    .then((ok) => {
      baseBorrada = ok === true;
    });
  try {
    await Promise.all([conTope(borrarCaches(caches, PREFIJO_CACHE), tope), conTope(bajas, tope), conTope(bd, tope)]);
  } finally {
    clearTimeout(temporizador);
  }
  return { borradores: baseBorrada };
}

// Diálogo #salir-borradores: true con «Salir y borrarlos»; false con Cancelar o Escape; null si no se pudo abrir.
export function preguntarSalir(doc: any, n: number | null): Promise<boolean | null> {
  try {
    const dlg = doc?.getElementById?.("salir-borradores");
    const ok = dlg?.querySelector?.("[data-salir-ok]");
    const no = dlg?.querySelector?.("[data-salir-no]");
    if (!dlg || !ok || !no || typeof dlg.showModal !== "function") return Promise.resolve(null);
    const texto = dlg.querySelector("[data-salir-borradores-texto]");
    if (texto) texto.textContent = textoAvisoSalir(n);
    return new Promise((resolver) => {
      // El AbortController de la ventana del documento: la señal tiene que ser de la misma ventana que los oyentes.
      const Ctl = doc.defaultView?.AbortController ?? AbortController;
      const ctl = new Ctl();
      let hecho = false;
      const fin = (valor: boolean | null) => {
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
      } catch {
        return fin(null);
      }
      try {
        if (!dlg.open) dlg.showModal();
      } catch {
        return fin(null);
      }
      try {
        no.focus();
      } catch {}
    });
  } catch {
    return Promise.resolve(null);
  }
}

export const AVISO_CERRANDO = "Cerrando sesión…";
export const AVISO_SIN_DIALOGO = "No se pudo abrir la confirmación para salir. Recarga la página e inténtalo de nuevo.";
export const AVISO_SALIR_INCOMPLETO =
  "No se pudo borrar todo lo guardado en este dispositivo. Pulsa Salir otra vez para salir de todos modos; se volverá a intentar al entrar.";
export const AVISO_SIN_RED = "Necesitas conexión para cerrar la sesión. Lo guardado en este dispositivo ya se borró.";
export const AVISO_SIN_RED_INCOMPLETO =
  "Necesitas conexión para cerrar la sesión. No se pudo borrar todo lo guardado en este dispositivo; se volverá a intentar al entrar.";

type DepsSalir = { caches: CachesLike; almacen: AlmacenOFn; nav?: any; idb?: IdbOFn; navegar: (url: string) => void; maxMs?: number };

// Conecta el enlace «Salir». La página toma el clic normal, con modificador (Ctrl/Cmd/Shift/Alt) o con el botón medio:
// si hay cambios sin enviar o no se pueden contar, pregunta; luego limpia lo guardado y navega al href. Sin red no navega
// y avisa (y dice si algo no se pudo borrar). Si no se puede preguntar, no borra nada ni sale. Las vías que no pasan por
// la página (menú contextual, abrir en pestaña nueva, arrastrar el enlace) las limpia /auth/signed-out. Sin red y con todo
// borrado se vuelve a recordar el login: la sesión sigue viva y lo que se guarde después no debe borrarse al recargar.
export function conectarSalir(doc: any, { caches, almacen, nav, idb, navegar, maxMs }: DepsSalir): void {
  try {
    const enlace = doc?.querySelector?.("a[data-salir]");
    if (!enlace) return;
    let enCurso = false;
    let avisado = false;
    let confirmado = 0;
    const avisar = (aviso: any, texto: string) => {
      try {
        if (aviso) aviso.textContent = texto;
      } catch {}
    };
    const soltar = () => {
      try {
        enlace.removeAttribute("aria-disabled");
      } catch {}
      try {
        enlace.focus?.();
      } catch {}
    };
    const salir = async (e: any) => {
      e.preventDefault();
      if (enCurso) return;
      enCurso = true;
      const aviso = doc.querySelector?.("[data-salir-aviso]");
      try {
        enlace.setAttribute("aria-disabled", "true");
        avisar(aviso, AVISO_CERRANDO);
        const n = idb === undefined ? 0 : await contarBorradoresAConservar(idb, { maxMs });
        if (n === null || n > confirmado) {
          avisar(aviso, "");
          let respuesta: boolean | null = null;
          try {
            respuesta = await preguntarSalir(doc, n);
          } catch {
            respuesta = null;
          }
          if (respuesta !== true) {
            avisar(aviso, respuesta === null ? AVISO_SIN_DIALOGO : "");
            soltar();
            return;
          }
          if (typeof n === "number") confirmado = n;
          avisar(aviso, AVISO_CERRANDO);
        }
        let usuarioAntes: string | null = null;
        try {
          usuarioAntes = resolverAlmacen(almacen).getItem(CLAVE_USUARIO);
        } catch {
          usuarioAntes = null;
        }
        const informe = await limpiarAlSalir({ caches, almacen, nav, idb, maxMs });
        let sinRed = false;
        try {
          sinRed = nav?.onLine === false;
        } catch {}
        if (sinRed) {
          const incompleto = informe?.borradores === false;
          if (!incompleto && typeof usuarioAntes === "string") {
            try {
              resolverAlmacen(almacen).setItem(CLAVE_USUARIO, usuarioAntes);
            } catch {}
          }
          avisar(aviso, incompleto ? AVISO_SIN_RED_INCOMPLETO : AVISO_SIN_RED);
          enlace.removeAttribute("aria-disabled");
          return;
        }
        if (informe?.borradores === false && !avisado) {
          avisado = true;
          avisar(aviso, AVISO_SALIR_INCOMPLETO);
          soltar();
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
    };
    enlace.addEventListener("auxclick", async (e: any) => {
      if (e.defaultPrevented || e.button !== 1) return;
      await salir(e);
    });
    enlace.addEventListener("click", async (e: any) => {
      if (e.defaultPrevented || (e.button !== 0 && e.button !== 1)) return;
      await salir(e);
    });
  } catch {}
}

// Evento que alCargarUsuario despacha en `doc` al terminar comprobarUsuario, sea cual sea el resultado.
export { EVENTO_USUARIO_COMPROBADO };

function avisarComprobado(doc: any): void {
  try {
    if (!doc || typeof doc.dispatchEvent !== "function") return;
    const Ev = doc.defaultView?.Event ?? (globalThis as any).Event;
    if (typeof Ev !== "function") return;
    doc.dispatchEvent(new Ev(EVENTO_USUARIO_COMPROBADO));
  } catch {}
}

// ¿El marcador de usuario es `login` (sin distinguir mayúsculas)? undefined si no se puede leer. Nunca lanza.
function marcadorEs(almacen: AlmacenOFn | undefined | null, login: string): boolean | undefined {
  try {
    const v = resolverAlmacen(almacen).getItem(CLAVE_USUARIO);
    return typeof v === "string" && v.toLowerCase() === login.toLowerCase();
  } catch {
    return undefined;
  }
}

// Resultado de esperarUsuarioComprobado: "comprobado" si el marcador es el login de la sesión; "sin-almacen" si
// localStorage no existe o lanza (no hay marcador que comprobar); "no-comprobado" si se lee pero no coincide.
export type EstadoUsuario = "comprobado" | "sin-almacen" | "no-comprobado";

function estadoMarcador(almacen: AlmacenOFn | undefined | null, login: string): EstadoUsuario {
  const v = marcadorEs(almacen, login);
  return v === undefined ? "sin-almacen" : v ? "comprobado" : "no-comprobado";
}

// Para el editor: espera a que comprobarUsuario termine antes de abrir la base de borradores, para que el borrado por
// usuario nuevo no le cierre el almacén recién abierto. "comprobado" si el marcador ya es `login` o lo es al acabar la
// comprobación; "sin-almacen" si localStorage no se puede leer; "no-comprobado" sin login, sin documento, si la
// comprobación no deja el marcador o al cumplirse `maxMs` sin que coincida. Nunca lanza.
export async function esperarUsuarioComprobado(
  login: unknown,
  { almacen, doc, maxMs = 5000 }: { almacen?: AlmacenOFn | null; doc?: any; maxMs?: number } = {},
): Promise<EstadoUsuario> {
  try {
    if (typeof login !== "string" || !login) return "no-comprobado";
    const ya = estadoMarcador(almacen, login);
    if (ya !== "no-comprobado") return ya;
    if (!doc || typeof doc.addEventListener !== "function" || typeof doc.removeEventListener !== "function") return "no-comprobado";
    const tope = typeof maxMs === "number" && Number.isFinite(maxMs) && maxMs >= 0 ? maxMs : 5000;
    return await new Promise<EstadoUsuario>((resolver) => {
      let temporizador: ReturnType<typeof setTimeout> | undefined;
      const terminar = () => {
        try {
          clearTimeout(temporizador);
          doc.removeEventListener(EVENTO_USUARIO_COMPROBADO, terminar);
        } catch {}
        resolver(estadoMarcador(almacen, login));
      };
      try {
        doc.addEventListener(EVENTO_USUARIO_COMPROBADO, terminar);
        temporizador = setTimeout(terminar, tope);
      } catch {
        terminar();
      }
    });
  } catch {
    return "no-comprobado";
  }
}

// Muestra @login en la cabecera, comprueba si cambió el usuario y, si el login guardado es el de la sesión, renueva la
// marca de caducidad de las copias (src/lib/caducidad.ts). Al terminar la comprobación avisa en `doc`
// (EVENTO_USUARIO_COMPROBADO) para esperarUsuarioComprobado. `sesion` da lo último que dijo el servidor (el login, null si no
// hay sesión, undefined si no ha respondido): `me` llega null tanto sin sesión como sin conexión. `alAbrir` es el usuario
// guardado cuando se abrió la página. Nunca lanza.
export async function alCargarUsuario(
  me: any,
  { doc, caches, almacen, idb, ahora = Date.now, sesion, alAbrir }: { doc: any; caches: CachesLike; almacen: AlmacenOFn; idb?: IdbOFn; ahora?: () => number; sesion?: () => string | null | undefined; alAbrir?: string | null },
): Promise<boolean> {
  try {
    const login = typeof me?.login === "string" && me.login ? me.login : null;
    if (login) {
      const el = doc?.getElementById?.("user");
      if (el) el.textContent = `@${login}`;
    }
    const resultado = await comprobarUsuario(login, { caches, almacen, idb });
    // De quién es el historial de esta página. Con respuesta, del login, si no ha cambiado mientras se comprobaba. Sin ella (sin
    // conexión), de la última cuenta comprobada, si es la misma que al abrir la página: si otra pestaña la cambió, no se sabe.
    // En cualquier otro caso no es de nadie: no se muestra ni se guarda.
    const dicho = sesion?.();
    let cuenta: string | null = null;
    if (login) cuenta = dicho === undefined || dicho?.toLowerCase() === login.toLowerCase() ? login : null;
    else if ((me === null || me === undefined) && dicho === undefined) {
      const guardada = almacenSeguro(() => resolverAlmacen(almacen)).get(CLAVE_USUARIO);
      if (guardada && guardada === alAbrir) cuenta = guardada;
    }
    fijarCuenta(doc, cuenta);
    avisarComprobado(doc);
    if (login && cuenta) {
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

export const TEXTO_VERSION_NUEVA = "Hay una versión nueva";
export const MENSAJE_SALTAR_ESPERA = { type: "SKIP_WAITING" } as const;

type DepsVersionNueva = {
  mostrar?: (aceptar: () => void) => void;
  recargar?: () => void;
};

// Vigila el ciclo de actualización del service worker: avisa (mostrar(aceptar)) una sola vez por trabajador en espera
// cuando ya existe controlador (la primera instalación no avisa). Al aceptar manda SKIP_WAITING y recarga una única vez
// en controllerchange (o recarga directamente si ya no queda trabajador al que mandarlo). Nunca lanza.
export function vigilarVersionNueva(reg: any, sw: any, { mostrar, recargar }: DepsVersionNueva = {}): () => void {
  try {
    if (!reg || !sw) return () => {};

    let aceptado = false;
    let recargado = false;
    let limpiado = false;
    let ultimoTrabajador: any = null;
    const avisados = new Set<any>();
    const oyentesEstado: Array<[any, () => void]> = [];

    const hacerRecarga = () => {
      if (limpiado || recargado) return;
      recargado = true;
      try {
        recargar?.();
      } catch {}
    };

    const aceptar = () => {
      if (limpiado) return;
      aceptado = true;
      let destino: any = null;
      try {
        destino = reg.waiting ?? ultimoTrabajador;
        // Otra pestaña ya lo activó: no habrá otro controllerchange, así que se recarga directamente.
        if (!reg.waiting && ultimoTrabajador?.state !== "installed") destino = null;
      } catch {
        destino = ultimoTrabajador;
      }
      let enviado = false;
      if (destino && typeof destino.postMessage === "function") {
        try {
          destino.postMessage(MENSAJE_SALTAR_ESPERA);
          enviado = true;
        } catch {
          enviado = false;
        }
      }
      if (!enviado) hacerRecarga();
    };

    const avisar = (trabajador: any) => {
      if (limpiado || !trabajador) return;
      let tieneControlador = false;
      try {
        tieneControlador = Boolean(sw.controller);
      } catch {
        return;
      }
      if (!tieneControlador || avisados.has(trabajador)) return;
      avisados.add(trabajador);
      ultimoTrabajador = trabajador;
      try {
        mostrar?.(aceptar);
      } catch {}
    };

    const vigilarInstalando = (inst: any) => {
      if (!inst || typeof inst.addEventListener !== "function") return;
      const alCambiarEstado = () => {
        try {
          if (inst.state === "installed") avisar(inst);
        } catch {}
      };
      try {
        inst.addEventListener("statechange", alCambiarEstado);
        oyentesEstado.push([inst, alCambiarEstado]);
        if (inst.state === "installed") avisar(inst);
      } catch {}
    };

    const alEncontrar = () => {
      if (limpiado) return;
      try {
        vigilarInstalando(reg.installing);
      } catch {}
    };

    const alCambiarControlador = () => {
      if (limpiado || !aceptado) return;
      hacerRecarga();
    };

    try {
      if (typeof reg.addEventListener === "function") reg.addEventListener("updatefound", alEncontrar);
    } catch {}
    try {
      if (typeof sw.addEventListener === "function") sw.addEventListener("controllerchange", alCambiarControlador);
    } catch {}

    try {
      if (reg.waiting) avisar(reg.waiting);
    } catch {}
    try {
      if (reg.installing) vigilarInstalando(reg.installing);
    } catch {}

    return () => {
      limpiado = true;
      try {
        reg.removeEventListener?.("updatefound", alEncontrar);
      } catch {}
      try {
        sw.removeEventListener?.("controllerchange", alCambiarControlador);
      } catch {}
      for (const [inst, fn] of oyentesEstado) {
        try {
          inst.removeEventListener?.("statechange", fn);
        } catch {}
      }
      oyentesEstado.length = 0;
      avisados.clear();
    };
  } catch {
    return () => {};
  }
}

// Conecta el chip [data-version-nueva] del layout con vigilarVersionNueva. Nunca lanza.
export function conectarAvisoVersion(doc: any, reg: any, sw: any, recargar?: () => void): () => void {
  try {
    const contenedor = doc?.querySelector?.("[data-version-nueva]");
    if (!contenedor) return () => {};
    const chip = contenedor.querySelector?.(".aviso-version-chip") ?? doc.querySelector?.(".aviso-version-chip");
    const btn = contenedor.querySelector?.("[data-version-recargar]") ?? doc.querySelector?.("[data-version-recargar]");

    let aceptarActual: (() => void) | null = null;
    let pulsado = false;
    const alPulsar = () => {
      if (pulsado || !aceptarActual) return;
      try {
        if (btn?.getAttribute?.("aria-disabled") === "true") return;
        pulsado = true;
        btn?.setAttribute?.("aria-disabled", "true");
      } catch {}
      aceptarActual();
    };

    try {
      btn?.addEventListener?.("click", alPulsar);
    } catch {}

    const limpiarVigilia = vigilarVersionNueva(reg, sw, {
      mostrar: (aceptar) => {
        aceptarActual = aceptar;
        try {
          if (chip) {
            chip.hidden = false;
            chip.removeAttribute?.("hidden");
          }
        } catch {}
      },
      recargar,
    });

    return () => {
      limpiarVigilia();
      try {
        btn?.removeEventListener?.("click", alPulsar);
      } catch {}
    };
  } catch {
    return () => {};
  }
}
