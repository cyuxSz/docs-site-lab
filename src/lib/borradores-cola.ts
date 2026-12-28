// Cola de envío de los borradores sin conexión (sin DOM). Sube los borradores «pendiente» del usuario de la sesión al
// volver la red, al abrir la página o al volver a la pestaña. Siempre a la misma ruta relativa del propio origen, con
// la cookie de la sesión que pone el navegador y application/json (el mismo mecanismo que el editor); nunca con
// credenciales propias. Con 409 de versión el borrador queda como conflicto; con la sesión vencida espera sin tocar
// nada; con 403, 404 o datos inválidos queda no enviable; lo transitorio se reintenta con espera creciente (15 s a 5 min).
// Sin respuesta (sin red, tiempo agotado) nunca agota los intentos; con respuesta transitoria del servidor sí (MAX_INTENTOS).
// conReintento programa un solo temporizador mientras queden pendientes que fallaron de forma transitoria.
import { borradoresDe, cambiarBorrador, camposValidos, CANDADO_COLA, normalizarUsuario, tituloValido, type Almacen, type Borrador } from "./borradores.ts";

export { CANDADO_COLA };
export const URL_ENVIO = "/api/hardware/";
export const ESPERA_BASE_MS = 15_000;
export const ESPERA_TOPE_MS = 5 * 60 * 1000;
export const MAX_INTENTOS = 8;
export const PLAZO_ENVIO_MS = 20_000;

export function peticionEnvio(b: unknown): { url: string; init: RequestInit & { headers: Record<string, string> } } | null {
  const c = camposValidos(b);
  if (!c) return null;
  const titulo = c.titulo === undefined ? undefined : tituloValido(c.titulo);
  if (titulo === null) return null;
  const cuerpo = { proyecto: c.proyecto, disciplina: c.disciplina, pagina: c.pagina, md: c.md, version: c.versionOrigen, usuario: c.usuario, ...(titulo !== undefined ? { titulo } : {}) };
  return {
    url: URL_ENVIO,
    init: {
      method: "PUT",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "manual",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(cuerpo),
    },
  };
}

export type Clasificacion =
  | { tipo: "enviado"; version: number }
  | { tipo: "conflicto"; versionServidor?: number }
  | { tipo: "sesion" }
  | { tipo: "bloqueado"; motivo: "permiso" | "no-existe" | "invalido" }
  | { tipo: "reintentar"; retryAfterS?: number };

function leerRetryAfter(res: any): number | undefined {
  let v: string | null = null;
  try {
    v = res?.headers?.get?.("retry-after") ?? null;
  } catch {
    v = null;
  }
  if (!v) return undefined;
  const s = v.trim();
  if (/^\d+$/.test(s)) return Number(s);
  const fecha = Date.parse(s);
  if (Number.isFinite(fecha)) return Math.max(0, Math.ceil((fecha - Date.now()) / 1000));
  return undefined;
}

const esEntero = (v: unknown, min: number) => typeof v === "number" && Number.isInteger(v) && v >= min;

// `res` es null sin red o con el tiempo agotado; `json` es el cuerpo ya leído (o null si no era JSON).
export function clasificarRespuesta(res: any, json: any): Clasificacion {
  if (!res) return { tipo: "reintentar" };
  if (res.type === "opaqueredirect" || res.redirected === true) return { tipo: "sesion" };
  const s = Number(res.status);
  if (s === 401) return { tipo: "sesion" };
  if (s >= 300 && s < 400) return { tipo: "sesion" };
  if (s >= 200 && s < 300) {
    const v = json?.pagina?.version;
    // Sin el JSON de la API (p. ej. la página de entrar) no se da por enviado.
    return esEntero(v, 1) ? { tipo: "enviado", version: v } : { tipo: "sesion" };
  }
  if (s === 409) {
    if (json?.codigo === "version") return esEntero(json.version, 1) ? { tipo: "conflicto", versionServidor: json.version } : { tipo: "conflicto" };
    return { tipo: "reintentar" };
  }
  if (s === 403) return json?.codigo === "usuario" ? { tipo: "sesion" } : { tipo: "bloqueado", motivo: "permiso" };
  if (s === 404) return { tipo: "bloqueado", motivo: "no-existe" };
  if (s === 400 || s === 413 || s === 415) return { tipo: "bloqueado", motivo: "invalido" };
  if (s === 429) {
    const r = leerRetryAfter(res);
    return r === undefined ? { tipo: "reintentar" } : { tipo: "reintentar", retryAfterS: r };
  }
  return { tipo: "reintentar" };
}

// Espera antes del siguiente intento: crece al doble y tiene tope; Retry-After la alarga sin pasar del tope.
export function esperaReintento(intentos: number, retryAfterS?: number): number {
  const n = Number.isFinite(intentos) ? Math.max(1, Math.floor(intentos)) : 1;
  let ms = Math.min(ESPERA_TOPE_MS, ESPERA_BASE_MS * 2 ** Math.min(n - 1, 40));
  if (typeof retryAfterS === "number" && Number.isFinite(retryAfterS) && retryAfterS > 0) ms = Math.max(ms, retryAfterS * 1000);
  return Math.min(ESPERA_TOPE_MS, ms);
}

export interface ResultadoCola {
  enviados: number;
  conflictos: number;
  bloqueados: number;
  sesion: boolean;
  pendientes: number;
  // Páginas enviadas que usan un archivo que ya se borró; solo si hay alguna.
  conArchivosBorrados?: number;
  // Ms hasta el siguiente intento automático, o null si no hay que reintentar.
  reintentoMs: number | null;
}

export interface DepsCola {
  almacen: Almacen | null | undefined;
  usuario: unknown;
  fetch: (url: string, init: RequestInit) => Promise<any>;
  ahora?: () => number;
  enLinea?: () => boolean;
  excluir?: () => string | readonly string[] | null | undefined;
  locks?: any;
}

// Candado tomado por otra pestaña: no es cola vacía, hay que volver a mirar.
const ocupado = (deps: DepsCola): ResultadoCola => ({
  ...vacio(),
  reintentoMs: llamar(deps.enLinea, true) !== false ? ESPERA_BASE_MS : null,
});

const vacio = (): ResultadoCola => ({ enviados: 0, conflictos: 0, bloqueados: 0, sesion: false, pendientes: 0, reintentoMs: null });

function llamar<T>(fn: (() => T) | undefined, defecto: T): T {
  try {
    return fn ? fn() : defecto;
  } catch {
    return defecto;
  }
}

async function leerSeguro(almacen: Almacen, id: string): Promise<Borrador | null> {
  try {
    return (await almacen.leer(id)) ?? null;
  } catch {
    return null;
  }
}

// Aplica los cambios sobre lo que haya guardado en ese momento; si ya no está, no lo recrea.
async function actualizar(almacen: Almacen, id: string, cambios: Partial<Borrador>): Promise<void> {
  try {
    await cambiarBorrador(almacen, id, (actual) => (actual ? { ...actual, ...cambios } : undefined));
  } catch {
    // se queda como estaba
  }
}

const mismoTexto = (a: Pick<Borrador, "md" | "titulo">, b: Pick<Borrador, "md" | "titulo">) => a.md === b.md && a.titulo === b.titulo;

// El servidor aceptó `enviado`: se borra solo si sigue siendo lo que se envió. Si otra pestaña escribió en él mientras
// tanto, se conserva sobre la versión nueva, pero fuera de la cola: ese texto o ese título no es el que se confirmó y no
// se envía hasta que la persona lo confirme. Si ya partía de otra versión, no es este envío y no se toca.
async function cerrarEnviado(almacen: Almacen, enviado: Borrador, version: number): Promise<void> {
  try {
    await cambiarBorrador(almacen, enviado.id, (actual) => {
      if (!actual) return undefined;
      if (mismoTexto(actual, enviado)) return null;
      if (actual.versionOrigen !== enviado.versionOrigen) return undefined;
      return { ...actual, versionOrigen: version, estado: actual.estado === "pendiente" ? "local" : actual.estado };
    });
  } catch {
    // el borrador queda; si vuelve a enviarse dará 409 y quedará como conflicto
  }
}

// Plazo de un envío: aborta la señal y resuelve «sin respuesta» a los PLAZO_ENVIO_MS aunque fetch o res.json() no la
// atiendan. Se puede armar antes de usarlo (procesarCola arma el primero al empezar).
interface Plazo {
  ctl: AbortController | null;
  promesa: Promise<{ res: any; json: any }>;
  quitar(): void;
}

function armarPlazo(): Plazo {
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  let reloj: ReturnType<typeof setTimeout> | null = null;
  const plazo = { ctl } as Plazo;
  plazo.promesa = new Promise((resolver) => {
    reloj = setTimeout(() => {
      try {
        ctl?.abort();
      } catch {
        // nada
      }
      resolver({ res: null, json: null });
    }, PLAZO_ENVIO_MS);
  });
  plazo.quitar = () => {
    if (reloj !== null) clearTimeout(reloj);
    reloj = null;
  };
  return plazo;
}

async function enviar(fetchFn: DepsCola["fetch"], url: string, init: RequestInit, previo?: Plazo | null): Promise<{ res: any; json: any }> {
  const sinRespuesta = { res: null, json: null };
  const plazo = previo ?? armarPlazo(); // el primero cuenta desde que empieza la ejecución
  const { ctl } = plazo;
  const trabajo = (async () => {
    let res: any = null;
    try {
      res = await fetchFn(url, ctl ? { ...init, signal: ctl.signal } : init);
    } catch {
      return sinRespuesta; // sin red, tiempo agotado o cualquier fallo de fetch
    }
    if (!res) return sinRespuesta;
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { res, json };
  })();
  try {
    return await Promise.race([trabajo, plazo.promesa]);
  } finally {
    plazo.quitar();
  }
}

export async function procesarCola(deps: DepsCola): Promise<ResultadoCola> {
  const r = vacio();
  let primero: Plazo | null = null;
  try {
    const { almacen, fetch: fetchFn } = deps;
    const login = normalizarUsuario(deps.usuario);
    const ahora = () => llamar(deps.ahora, Date.now());
    const enLinea = () => llamar(deps.enLinea, true) !== false;
    // Ids que no se envían ahora (las sesiones abiertas del editor): una cadena, una lista o nada.
    const excluido = (id: string): boolean => {
      const x: unknown = llamar<unknown>(deps.excluir, null);
      if (typeof x === "string") return x === id;
      if (Array.isArray(x)) return x.some((v) => typeof v === "string" && v === id);
      return false;
    };
    if (!almacen || !login) return r;
    const contarPendientes = async () => (await borradoresDe(almacen, login)).filter((b) => b.estado === "pendiente").length;
    if (!enLinea() || typeof fetchFn !== "function") {
      r.pendientes = await contarPendientes();
      return r;
    }
    primero = armarPlazo();
    const t0 = ahora();
    const lista = (await borradoresDe(almacen, login))
      .filter((b) => b.estado === "pendiente" && (Number(b.proximoIntento) || 0) <= t0 && !excluido(b.id))
      .sort((a, b) => (Number(a.creado) || 0) - (Number(b.creado) || 0));

    for (const item of lista) {
      if (!enLinea()) break;
      // Se vuelve a leer: otra pestaña pudo enviarlo, cambiarlo o borrarlo.
      const b = await leerSeguro(almacen, item.id);
      if (!b || b.estado !== "pendiente" || normalizarUsuario(b.usuario) !== login || excluido(b.id)) continue;
      if ((Number(b.proximoIntento) || 0) > ahora()) continue;
      const p = peticionEnvio(b);
      if (!p) {
        await actualizar(almacen, b.id, { estado: "no-enviable", motivo: "invalido" });
        r.bloqueados++;
        continue;
      }
      const usado = primero;
      primero = null;
      const { res, json } = await enviar(fetchFn, p.url, p.init, usado);
      const c = clasificarRespuesta(res, json);
      if (c.tipo === "enviado") {
        r.enviados++;
        if (json.pagina.archivosBorrados > 0) r.conArchivosBorrados = (r.conArchivosBorrados ?? 0) + 1;
        await cerrarEnviado(almacen, b, c.version);
      } else if (c.tipo === "conflicto") {
        r.conflictos++;
        await actualizar(almacen, b.id, c.versionServidor !== undefined ? { estado: "conflicto", versionServidor: c.versionServidor } : { estado: "conflicto" });
      } else if (c.tipo === "sesion") {
        r.sesion = true;
        break;
      } else if (c.tipo === "bloqueado") {
        r.bloqueados++;
        await actualizar(almacen, b.id, { estado: "no-enviable", motivo: c.motivo });
      } else {
        // `intentos` cuenta todo y marca la espera; el tope solo cuenta lo que contesta el servidor (`intentosServidor`).
        const intentos = (Number.isInteger(b.intentos) && b.intentos > 0 ? b.intentos : 0) + 1;
        const huboRespuesta = res !== null && res !== undefined;
        const previos = typeof b.intentosServidor === "number" && Number.isInteger(b.intentosServidor) && b.intentosServidor > 0 ? b.intentosServidor : 0;
        const intentosServidor = previos + (huboRespuesta ? 1 : 0);
        if (huboRespuesta && intentosServidor >= MAX_INTENTOS) {
          r.bloqueados++;
          await actualizar(almacen, b.id, { estado: "no-enviable", motivo: "reintentos", intentos, intentosServidor });
        } else {
          await actualizar(almacen, b.id, { intentos, intentosServidor, proximoIntento: ahora() + esperaReintento(intentos, c.retryAfterS) });
        }
      }
    }
    const restantes = (await borradoresDe(almacen, login)).filter((b) => b.estado === "pendiente");
    r.pendientes = restantes.length;
    const abiertos = restantes.filter((b) => !excluido(b.id));
    if (!r.sesion && enLinea() && abiertos.length > 0) {
      const t1 = ahora();
      const proximo = Math.min(...abiertos.map((b) => Number(b.proximoIntento) || 0));
      r.reintentoMs = Math.max(0, proximo - t1);
    }
  } catch {
    r.reintentoMs = null;
    // nunca lanza: lo que no se pudo hacer se intenta en la próxima ejecución
  } finally {
    primero?.quitar();
  }
  return r;
}

export type ResultadoConflicto =
  | { tipo: "nada" }
  | { tipo: "descartado" }
  | { tipo: "enviado"; version: number; pagina: unknown }
  | { tipo: "conflicto"; versionServidor?: number }
  | { tipo: "sesion" }
  | { tipo: "cambio" }
  | { tipo: "bloqueado"; motivo: string }
  | { tipo: "en-cola" };

// La persona eligió en un conflicto (o al recuperar un borrador de una versión vieja). «servidor» borra el borrador sin
// red. «mia» lo envía sobre `versionServidor`, la versión actual que acaba de ver (nunca a ciegas): si el servidor
// cambió otra vez, es otro 409 y sigue en conflicto. Mismas reglas de envío que la cola (solo peticionEnvio arma la
// petición). Si el borrador ya no dice lo que la persona vio (`visto`) o cambia en otra pestaña antes de encolarlo o
// borrarlo, no se toca y devuelve «cambio»: hay que volver a comparar. Nunca lanza; con datos inválidos, de otra cuenta, en cola o una elección desconocida no hace nada.
export async function resolverConflicto(deps: {
  almacen: Almacen | null | undefined;
  usuario: unknown;
  id: unknown;
  eleccion: unknown;
  versionServidor?: unknown;
  visto?: Pick<Borrador, "md" | "titulo">;
  fetch?: DepsCola["fetch"];
  enLinea?: () => boolean;
}): Promise<ResultadoConflicto> {
  const nada: ResultadoConflicto = { tipo: "nada" };
  try {
    if (!deps || typeof deps !== "object") return nada;
    const { almacen, id, eleccion, versionServidor } = deps;
    const login = normalizarUsuario(deps.usuario);
    if (!almacen || typeof almacen.leer !== "function" || !login || typeof id !== "string" || !id) return nada;
    if (eleccion !== "mia" && eleccion !== "servidor") return nada;
    if (eleccion === "mia" && !esEntero(versionServidor, 1)) return nada;
    const b = await leerSeguro(almacen, id);
    if (!b || normalizarUsuario(b.usuario) !== login) return nada;
    if (b.estado !== "conflicto" && b.estado !== "local" && b.estado !== "no-enviable") return nada;
    if (deps.visto && !mismoTexto(b, deps.visto)) return { tipo: "cambio" };

    if (eleccion === "servidor") {
      // Si otra pestaña escribió en él entre medias, no se borra.
      const r = await cambiarBorrador(almacen, id, (actual) => (!actual || mismoTexto(actual, b) ? null : undefined));
      return r === null ? { tipo: "descartado" } : { tipo: "cambio" };
    }

    const version = versionServidor as number;
    const aCola = async (): Promise<ResultadoConflicto> => {
      try {
        let cambio = false;
        const r = await cambiarBorrador(almacen, id, (actual) => {
          if (!actual) return undefined;
          cambio = !mismoTexto(actual, b);
          if (cambio) return undefined;
          const nuevo: Borrador = { ...actual, estado: "pendiente", versionOrigen: version, intentos: 0, intentosServidor: 0, proximoIntento: 0 };
          delete nuevo.versionServidor;
          delete nuevo.motivo;
          return nuevo;
        });
        if (cambio) return { tipo: "cambio" };
        return r ? { tipo: "en-cola" } : nada;
      } catch {
        return nada;
      }
    };
    const enLinea = llamar(deps.enLinea, true) !== false;
    const fetchFn = deps.fetch;
    if (!enLinea || typeof fetchFn !== "function") return aCola();
    const p = peticionEnvio({ ...b, versionOrigen: version });
    if (!p) {
      await actualizar(almacen, id, { estado: "no-enviable", motivo: "invalido" });
      return { tipo: "bloqueado", motivo: "invalido" };
    }
    const { res, json } = await enviar(fetchFn, p.url, p.init);
    const c = clasificarRespuesta(res, json);
    if (c.tipo === "enviado") {
      await cerrarEnviado(almacen, b, c.version);
      return { tipo: "enviado", version: c.version, pagina: json?.pagina };
    }
    if (c.tipo === "conflicto") {
      if (c.versionServidor !== undefined) {
        await actualizar(almacen, id, { estado: "conflicto", versionServidor: c.versionServidor });
        return { tipo: "conflicto", versionServidor: c.versionServidor };
      }
      await actualizar(almacen, id, { estado: "conflicto" });
      return { tipo: "conflicto" };
    }
    if (c.tipo === "sesion") return { tipo: "sesion" };
    if (c.tipo === "bloqueado") {
      await actualizar(almacen, id, { estado: "no-enviable", motivo: c.motivo });
      return { tipo: "bloqueado", motivo: c.motivo };
    }
    return aCola();
  } catch {
    return nada;
  }
}

// Una ejecución a la vez en esta pestaña y, con navigator.locks, en todo el navegador.
export function crearCola(deps: DepsCola) {
  let enCurso: Promise<ResultadoCola> | null = null;
  async function correr(): Promise<ResultadoCola> {
    try {
      const locks = deps.locks;
      if (locks && typeof locks.request === "function") {
        const r = await locks.request(CANDADO_COLA, { ifAvailable: true }, async (lock: unknown) => (lock ? procesarCola(deps) : ocupado(deps)));
        return r ?? vacio();
      }
      return await procesarCola(deps);
    } catch {
      return vacio();
    }
  }
  return {
    ejecutar(): Promise<ResultadoCola> {
      if (enCurso) return enCurso;
      enCurso = correr().finally(() => {
        enCurso = null;
      });
      return enCurso;
    },
  };
}

// Ejecuta la cola al volver la red y al volver a la pestaña. Devuelve cómo quitar los oyentes. Nunca lanza.
export function conectarCola(win: any, doc: any, cola: { ejecutar(): Promise<unknown> } | null | undefined): () => void {
  const correr = () => {
    try {
      void Promise.resolve(cola?.ejecutar?.()).catch(() => {});
    } catch {
      // nada
    }
  };
  const alVolver = () => {
    if (doc?.visibilityState === "visible") correr();
  };
  try {
    win?.addEventListener?.("online", correr);
  } catch {
    // nada
  }
  try {
    doc?.addEventListener?.("visibilitychange", alVolver);
  } catch {
    // nada
  }
  return () => {
    try {
      win?.removeEventListener?.("online", correr);
    } catch {
      // nada
    }
    try {
      doc?.removeEventListener?.("visibilitychange", alVolver);
    } catch {
      // nada
    }
  };
}

export interface OpcionesReintento {
  visible?: () => boolean;
  senal?: AbortSignal | null;
}

// Envuelve la cola con un único temporizador de reintento. Nunca lanza.
export function conReintento(
  cola: { ejecutar(): Promise<unknown> } | null | undefined,
  opciones: OpcionesReintento = {},
): { ejecutar(): Promise<ResultadoCola>; cancelar(): void } {
  const { visible, senal } = opciones ?? {};
  let temporizador: ReturnType<typeof setTimeout> | null = null;
  let generacion = 0;
  const quitar = () => {
    if (temporizador !== null) {
      try {
        clearTimeout(temporizador);
      } catch {
        // nada
      }
      temporizador = null;
    }
  };
  const abortada = () => {
    try {
      return senal?.aborted === true;
    } catch {
      return false;
    }
  };
  const esVisible = () => {
    if (!visible) return true;
    try {
      return visible() === true;
    } catch {
      return false;
    }
  };
  async function ejecutar(): Promise<ResultadoCola> {
    const mia = ++generacion;
    let r: ResultadoCola = vacio();
    try {
      const x: any = await cola?.ejecutar?.();
      if (x && typeof x === "object") r = x as ResultadoCola;
    } catch {
      r = vacio();
    }
    if (mia !== generacion) return r; // cancelar() o una ejecución posterior descartan este resultado
    quitar();
    if (abortada()) return r;
    const ms = r.reintentoMs;
    if (typeof ms === "number" && Number.isFinite(ms) && ms >= 0 && r.sesion !== true) {
      const espera = Math.min(ESPERA_TOPE_MS, Math.max(ESPERA_BASE_MS, ms));
      temporizador = setTimeout(() => {
        temporizador = null;
        if (abortada() || !esVisible()) return;
        void ejecutar();
      }, espera);
    }
    return r;
  }
  const cancelar = () => {
    generacion++;
    quitar();
  };
  try {
    senal?.addEventListener?.("abort", cancelar, { once: true });
  } catch {
    // nada
  }
  return { ejecutar, cancelar };
}

export interface OpcionesEsperarSesion {
  // Pide quién es el usuario (la misma petición que trae `yo`). Devuelve { status, json }; status 0 = sin respuesta.
  pedir: () => Promise<{ status: number; json?: any } | null | undefined>;
  // Se llama una sola vez, con el usuario, cuando la sesión es válida.
  alSesion: (usuario: string) => void;
  visible?: () => boolean;
  senal?: AbortSignal | null;
  win?: any;
  doc?: any;
}

// Cuando la petición de sesión falla por red (sin respuesta, tiempo agotado o 5xx) se reintenta con la espera de la
// cola (15 s a 5 min), y también al volver «online» o a la pestaña visible. Con sesión válida llama a alSesion; con
// cualquier otra respuesta (401, redirección, sin usuario) para sin reintentar. Un solo temporizador, sin intentos con
// la pestaña oculta y cancelable. Nunca lanza.
export function esperarSesion(opciones: OpcionesEsperarSesion): { intentar(): Promise<void>; programar(): void; cancelar(): void } {
  const { pedir, alSesion, visible, senal, win, doc } = opciones;
  let temporizador: ReturnType<typeof setTimeout> | null = null;
  let generacion = 0;
  let fallos = 0;
  let enCurso = false;
  let terminado = false;
  const quitar = () => {
    if (temporizador !== null) {
      try {
        clearTimeout(temporizador);
      } catch {
        // nada
      }
      temporizador = null;
    }
  };
  const abortada = () => {
    try {
      return senal?.aborted === true;
    } catch {
      return false;
    }
  };
  const esVisible = () => {
    if (!visible) return true;
    try {
      return visible() === true;
    } catch {
      return false;
    }
  };
  const quitarOyentes: Array<() => void> = [];
  const cancelar = () => {
    terminado = true;
    generacion++;
    quitar();
    for (const q of quitarOyentes.splice(0)) q();
  };
  async function intentar(): Promise<void> {
    if (terminado || enCurso || abortada()) return;
    enCurso = true;
    quitar();
    const mia = ++generacion;
    let r: { status: number; json?: any } | null | undefined = null;
    try {
      r = await pedir();
    } catch {
      r = null;
    }
    enCurso = false;
    if (mia !== generacion || terminado || abortada()) return;
    const status = typeof r?.status === "number" ? r.status : 0;
    const yo = r?.json && typeof r.json.yo === "string" ? r.json.yo : "";
    if (status === 200 && yo) {
      cancelar();
      try {
        alSesion(yo);
      } catch {
        // nada
      }
      return;
    }
    if (status !== 0 && status < 500) {
      cancelar(); // 401, redirección o respuesta sin sesión: nada que reintentar
      return;
    }
    programar();
  }
  // Arma la siguiente espera tras un fallo de red ya ocurrido (el de quien crea la espera), sin repetir la petición ya.
  function programar(): void {
    if (terminado || abortada()) return;
    quitar();
    fallos++;
    temporizador = setTimeout(() => {
      temporizador = null;
      if (abortada() || !esVisible()) return;
      void intentar();
    }, esperaReintento(fallos));
  }
  const alEvento = () => {
    if (esVisible()) void intentar();
  };
  const alVolver = () => {
    if (esVisible() && doc?.visibilityState !== "hidden") void intentar();
  };
  try {
    win?.addEventListener?.("online", alEvento);
    quitarOyentes.push(() => win?.removeEventListener?.("online", alEvento));
  } catch {
    // nada
  }
  try {
    doc?.addEventListener?.("visibilitychange", alVolver);
    quitarOyentes.push(() => doc?.removeEventListener?.("visibilitychange", alVolver));
  } catch {
    // nada
  }
  try {
    senal?.addEventListener?.("abort", cancelar, { once: true });
  } catch {
    // nada
  }
  return { intentar, programar, cancelar };
}
