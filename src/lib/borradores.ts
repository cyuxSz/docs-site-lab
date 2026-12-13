// Borradores sin conexión del editor de hardware: almacén en IndexedDB y autoguardado (sin DOM).
// Un borrador por sesión de edición, con la versión de origen de la página y el login en minúsculas. Solo se guarda
// una lista cerrada de campos: nunca credenciales, cabeceras ni direcciones. Nada de aquí lanza: si el dispositivo no
// tiene IndexedDB, está lleno o en modo privado, el editor sigue funcionando como siempre.

export const BD_BORRADORES = "vtdocs-borradores"; // prefijo vtdocs-: la limpieza al salir la alcanza
export const ALMACEN_BORRADORES = "borradores";
export const VERSION_BD = 1;
export const AUTOGUARDADO_MS = 5000;
export const PLAZO_CANDADO_MS = 10_000; // espera máxima del candado de la cola al reemplazar el pendiente

export const MENSAJE_EN_COLA = "Sin conexión: el cambio se guardó en este dispositivo y se enviará solo cuando vuelva la red.";
export const MENSAJE_SESION = "Tu sesión venció. Entra de nuevo; tus borradores siguen guardados en este dispositivo.";
// Candado de navigator.locks de la cola: también lo toma el editor al reemplazar su pendiente.
export const CANDADO_COLA = "vtdocs-borradores-cola";

const MAX_MD_BYTES = 200 * 1024; // el mismo tope que el servidor
const RE_PROYECTO = /^[A-Za-z0-9_-]+$/;
const RE_DISCIPLINA = /^[a-z0-9-]{1,30}$/;
const RE_PAGINA = /^[a-z0-9-]{1,60}$/;

export type EstadoBorrador = "local" | "pendiente" | "conflicto" | "no-enviable";

export interface Borrador {
  id: string;
  usuario: string;
  proyecto: string;
  disciplina: string;
  pagina: string;
  md: string;
  versionOrigen: number;
  creado: number;
  actualizado: number;
  estado: EstadoBorrador;
  intentos: number;
  // Solo las respuestas transitorias del servidor (503/5xx, 429, 409 de candado): es el que se compara con el tope de la
  // cola. Un borrador guardado antes de existir este campo no lo trae y cuenta como 0.
  intentosServidor?: number;
  proximoIntento: number;
  versionServidor?: number;
  motivo?: string;
}

export interface Almacen {
  leer(id: string): Promise<Borrador | null>;
  guardar(b: Borrador): Promise<void>;
  borrar(id: string): Promise<void>;
  listar(): Promise<Borrador[]>;
}

// Pinta un aviso como texto llano: textContent y nada más (nunca HTML ni nodos nuevos). Lo que no es una cadena se
// pinta vacío y oculta el aviso. Nunca lanza.
export function pintarTexto(el: { textContent: string | null; hidden: boolean } | null | undefined, texto: unknown): void {
  if (!el) return;
  const t = typeof texto === "string" ? texto : "";
  try {
    el.textContent = t;
    el.hidden = !t;
  } catch {
    try {
      el.hidden = true;
    } catch {
      // nada
    }
  }
}

// Login normalizado (trim y minúsculas) o "" si no es una cadena con contenido.
export function normalizarUsuario(u: unknown): string {
  return typeof u === "string" ? u.trim().toLowerCase() : "";
}

const esEntero = (v: unknown, min: number) => typeof v === "number" && Number.isInteger(v) && v >= min;

function mdValido(md: unknown): md is string {
  if (typeof md !== "string") return false;
  if (md.length * 3 <= MAX_MD_BYTES) return true; // cota segura sin codificar
  return new TextEncoder().encode(md).length <= MAX_MD_BYTES;
}

// Campos de la página con las mismas reglas que lib/hardware-core.mjs, o null si alguno no vale.
export function camposValidos(d: any): { usuario: string; proyecto: string; disciplina: string; pagina: string; md: string; versionOrigen: number } | null {
  if (!d || typeof d !== "object") return null;
  const usuario = normalizarUsuario(d.usuario);
  if (!usuario) return null;
  if (typeof d.proyecto !== "string" || !RE_PROYECTO.test(d.proyecto)) return null;
  if (typeof d.disciplina !== "string" || !RE_DISCIPLINA.test(d.disciplina)) return null;
  if (typeof d.pagina !== "string" || !RE_PAGINA.test(d.pagina)) return null;
  if (!esEntero(d.versionOrigen, 1)) return null;
  if (!mdValido(d.md)) return null;
  return { usuario, proyecto: d.proyecto, disciplina: d.disciplina, pagina: d.pagina, md: d.md, versionOrigen: d.versionOrigen };
}

export function nuevoBorrador(datos: any, ahora: number): Borrador | null {
  if (!datos || typeof datos.id !== "string" || !datos.id || datos.id.length > 100) return null;
  const c = camposValidos(datos);
  if (!c) return null;
  const t = Number.isFinite(ahora) ? ahora : Date.now();
  return {
    id: datos.id,
    usuario: c.usuario,
    proyecto: c.proyecto,
    disciplina: c.disciplina,
    pagina: c.pagina,
    md: c.md,
    versionOrigen: c.versionOrigen,
    creado: t,
    actualizado: t,
    estado: "local",
    intentos: 0,
    proximoIntento: 0,
  };
}

// ---------- IndexedDB ----------

// Una transacción por operación: resuelve al completarse con el resultado del request; rechaza con error o abort.
function operacion<T>(db: any, modo: "readonly" | "readwrite", fn: (st: any) => any): Promise<T> {
  return new Promise((resolver, rechazar) => {
    try {
      const tx = db.transaction(ALMACEN_BORRADORES, modo);
      const req = fn(tx.objectStore(ALMACEN_BORRADORES));
      let resultado: any;
      let hecho = false;
      const fallo = () => {
        if (hecho) return;
        hecho = true;
        rechazar(tx.error ?? req?.error ?? new Error("IndexedDB"));
      };
      req.onsuccess = () => {
        resultado = req.result;
      };
      tx.oncomplete = () => {
        if (hecho) return;
        hecho = true;
        resolver(resultado as T);
      };
      tx.onerror = fallo;
      tx.onabort = fallo;
    } catch (e) {
      rechazar(e);
    }
  });
}

// `alCerrar` se llama cuando otra pestaña sube la versión de la base (borrada: false) o la borra (borrada: true).
export function abrirAlmacen(idb: any, opciones?: { alCerrar?: (info: { borrada: boolean }) => void } | null): Promise<Almacen | null> {
  let alCerrar: unknown;
  try {
    alCerrar = opciones && typeof opciones === "object" ? opciones.alCerrar : undefined;
  } catch {
    alCerrar = undefined;
  }
  return new Promise((resolver) => {
    let req: any;
    try {
      if (!idb || typeof idb.open !== "function") return resolver(null);
      req = idb.open(BD_BORRADORES, VERSION_BD);
      if (!req) return resolver(null);
    } catch {
      return resolver(null);
    }
    req.onupgradeneeded = () => {
      try {
        const db = req.result;
        if (!db.objectStoreNames.contains(ALMACEN_BORRADORES)) db.createObjectStore(ALMACEN_BORRADORES, { keyPath: "id" });
      } catch {
        // si no se puede crear, las operaciones fallarán y se tratan como almacén roto
      }
    };
    req.onerror = () => resolver(null);
    req.onblocked = () => resolver(null);
    req.onsuccess = () => {
      const db = req.result;
      if (!db) return resolver(null);
      // Otra pestaña borra o sube de versión la base (p. ej. la limpieza al salir): se cierra la conexión para no
      // bloquearla. Después, las operaciones rechazan y quien las usa lo trata como almacén roto.
      try {
        db.onversionchange = (e: any) => {
          try {
            db.close();
          } catch {
            // nada
          }
          if (typeof alCerrar !== "function") return;
          let borrada = false;
          try {
            borrada = e?.newVersion === null;
          } catch {
            borrada = false;
          }
          try {
            (alCerrar as (info: { borrada: boolean }) => void)({ borrada });
          } catch {
            // nada
          }
        };
      } catch {
        // nada
      }
      resolver({
        leer: async (id) => (await operacion<Borrador | undefined>(db, "readonly", (st) => st.get(id))) ?? null,
        guardar: async (b) => {
          await operacion(db, "readwrite", (st) => st.put(b));
        },
        borrar: async (id) => {
          await operacion(db, "readwrite", (st) => st.delete(id));
        },
        listar: async () => {
          const r = await operacion<Borrador[]>(db, "readonly", (st) => st.getAll());
          return Array.isArray(r) ? r : [];
        },
      });
    };
  });
}

// Borradores del usuario (sin distinguir mayúsculas). Sin usuario o sin almacén, ninguno. Nunca lanza.
export async function borradoresDe(almacen: Almacen | null | undefined, usuario: unknown): Promise<Borrador[]> {
  const login = normalizarUsuario(usuario);
  if (!almacen || !login) return [];
  try {
    const todos = await almacen.listar();
    return Array.isArray(todos) ? todos.filter((b) => b && normalizarUsuario(b.usuario) === login) : [];
  } catch {
    return [];
  }
}

// Borra un borrador guardado («Descartar» de la oferta al reabrir): lo vuelve a leer y solo lo borra si es del
// usuario. Devuelve true si lo borró. Nunca lanza.
export async function descartarBorrador(almacen: Almacen | null | undefined, id: unknown, usuario: unknown): Promise<boolean> {
  const login = normalizarUsuario(usuario);
  if (!almacen || !login || typeof id !== "string" || !id) return false;
  try {
    const b = await almacen.leer(id);
    if (!b || normalizarUsuario(b.usuario) !== login) return false;
    await almacen.borrar(id);
    return true;
  } catch {
    return false;
  }
}

// ---------- autoguardado ----------

export interface Intervalo {
  iniciar(fn: () => void, ms: number): unknown;
  parar(h: unknown): void;
}

interface Sesion {
  id: string; // id actual, donde escribe el autoguardado
  congelados: { id: string; estado: EstadoBorrador }[]; // pendientes o en conflicto de esta sesión: nunca se reescriben
  rota: boolean; // no hubo id nuevo al congelar: el autoguardado deja de escribir
  pagina: string;
  version: number;
  base: string;
  leer: () => string;
  h: unknown;
  ultimo: string | null; // último md escrito en el almacén
  retomado: boolean; // retoma un borrador guardado: la primera escritura lo vuelve «local» y limpia su estado
}

export function crearAutoguardado({
  almacen,
  usuario,
  proyecto,
  disciplina,
  ahora = Date.now,
  nuevoId = () => globalThis.crypto.randomUUID(),
  intervalo,
  locks,
  plazoCandado: plazoOpcion,
}: {
  almacen: Almacen | null | undefined;
  usuario: unknown;
  proyecto: string;
  disciplina: string;
  ahora?: () => number;
  nuevoId?: () => string;
  intervalo: Intervalo;
  locks?: any;
  plazoCandado?: number;
}) {
  const plazoCandado = typeof plazoOpcion === "number" && Number.isFinite(plazoOpcion) && plazoOpcion >= 0 ? plazoOpcion : PLAZO_CANDADO_MS;
  const login = normalizarUsuario(usuario);
  const usable = !!almacen && !!login;
  let ses: Sesion | null = null;
  // Las escrituras van en serie: un tick del intervalo no se cruza con Guardar ni con terminar.
  let cadena: Promise<unknown> = Promise.resolve();
  function enSerie<T>(fn: () => Promise<T>): Promise<T> {
    const p = cadena.then(fn, fn);
    cadena = p.catch(() => {});
    return p;
  }

  function idsDe(s: Sesion): string[] {
    const r = [s.id];
    for (const c of s.congelados) if (!r.includes(c.id)) r.push(c.id);
    return r;
  }

  function leerTexto(s: Sesion): string | null {
    try {
      const t = s.leer();
      return typeof t === "string" ? t : null;
    } catch {
      return null;
    }
  }

  // Escribe el md de la sesión (conservando creado, versionOrigen y estado si ya existía) y aplica `cambios`.
  async function escribir(s: Sesion, md: string, cambios: Partial<Borrador> = {}): Promise<boolean> {
    if (!usable || !almacen) return false;
    try {
      const t = ahora();
      const previo = await almacen.leer(s.id);
      let b: Borrador | null;
      if (previo && normalizarUsuario(previo.usuario) === login) {
        b = { ...previo, md, actualizado: t };
        if (!mdValido(md)) return false;
      } else {
        b = nuevoBorrador({ id: s.id, usuario: login, proyecto, disciplina, pagina: s.pagina, md, versionOrigen: s.version }, t);
      }
      if (!b) return false;
      const base: Borrador = s.retomado ? { ...b, estado: "local", intentos: 0, intentosServidor: 0, proximoIntento: 0 } : b;
      if (s.retomado) {
        delete base.motivo;
        delete base.versionServidor;
      }
      await almacen.guardar({ ...base, ...cambios });
      s.ultimo = md;
      s.retomado = false;
      return true;
    } catch {
      return false;
    }
  }

  function guardarYa(): Promise<boolean> {
    const s = ses;
    if (!s || !usable || s.rota) return Promise.resolve(false);
    return enSerie(async () => {
      if (s.rota) return false;
      const md = leerTexto(s);
      if (md === null) return false;
      if (md === s.base) {
        if (s.ultimo !== null) {
          try {
            await almacen!.borrar(s.id);
            s.ultimo = null;
          } catch {
            // se reintenta en el siguiente tick
          }
        }
        return false;
      }
      if (md === s.ultimo) return false;
      return escribir(s, md);
    });
  }

  // Escribe lo último en el id actual con su estado y lo congela: la sesión sigue en un id nuevo (estado «local»), así
  // la cola publica solo lo confirmado con Guardar. Un pendiente nuevo sustituye a los pendientes anteriores de la sesión.
  function marcar(cambios: Partial<Borrador> & { estado: "pendiente" | "conflicto" }): Promise<boolean> {
    const s = ses;
    if (!s || !usable || s.rota) return Promise.resolve(false);
    return enSerie(async () => {
      if (s.rota) return false;
      const md = leerTexto(s);
      if (md === null) return false;
      if (cambios.estado === "pendiente") {
        if (!(await conCandado(() => escribirPendiente(s, md, cambios)))) return false;
      } else if (!(await escribir(s, md, cambios))) return false;
      s.congelados.push({ id: s.id, estado: cambios.estado });
      let nuevo: unknown = null;
      try {
        nuevo = nuevoId();
      } catch {
        nuevo = null;
      }
      // Un id que la sesión ya usa (actual o congelado) pisaría un congelado: la sesión deja de escribir.
      if (typeof nuevo !== "string" || !nuevo || idsDe(s).includes(nuevo)) {
        s.rota = true;
        return true;
      }
      s.id = nuevo;
      s.ultimo = md; // lo último ya está escrito (en el congelado): sin cambios no se crea una copia
      return true;
    });
  }

  // Escribe el pendiente nuevo y borra los pendientes anteriores de la sesión (se llama dentro del candado de la cola).
  async function escribirPendiente(s: Sesion, md: string, cambios: Partial<Borrador>): Promise<boolean> {
    if (!(await escribir(s, md, cambios))) return false;
    const quedan: Sesion["congelados"] = [];
    for (const c of s.congelados) {
      if (c.estado !== "pendiente") {
        quedan.push(c);
        continue;
      }
      try {
        const b = await almacen!.leer(c.id);
        if (b && b.estado === "pendiente") await almacen!.borrar(c.id);
        else if (b) quedan.push(c); // la cola ya lo pasó a otro estado: se conserva
      } catch {
        quedan.push(c);
      }
    }
    s.congelados = quedan;
    return true;
  }

  // Con navigator.locks espera al candado de la cola (sin ifAvailable): la cola de otra pestaña nunca ve el reemplazo a
  // medias. Si locks falta o falla antes de empezar, se hace sin candado.
  // La espera tiene plazo (`plazoCandado`): si vence antes de entrar, no se escribe nada y devuelve false. Si `fn` ya
  // corrió y el candado rechaza después, vale el resultado de `fn` (lo escrito existe).
  async function conCandado(fn: () => Promise<boolean>): Promise<boolean> {
    let empezo = false;
    let resultado = false;
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    const quitarPlazo = () => {
      if (temporizador !== undefined) clearTimeout(temporizador);
      temporizador = undefined;
    };
    const correr = async () => {
      quitarPlazo();
      empezo = true;
      resultado = (await fn()) === true;
      return resultado;
    };
    if (!locks || typeof locks.request !== "function") return correr();
    let ctrl: AbortController | null = null;
    try {
      ctrl = new AbortController();
      const c = ctrl;
      temporizador = setTimeout(() => c.abort(), plazoCandado);
    } catch {
      ctrl = null;
    }
    try {
      const r = await locks.request(CANDADO_COLA, ctrl ? { signal: ctrl.signal } : {}, correr);
      return r === true;
    } catch {
      if (empezo) return resultado;
      if (ctrl?.signal.aborted) return false; // venció el plazo: otra pestaña tiene la cola
    } finally {
      quitarPlazo();
    }
    return correr();
  }

  return {
    // `desde`: un borrador guardado que se retoma («Recuperar») en su mismo id. Solo si es de este usuario, proyecto,
    // disciplina y página, de esta misma versión y está «local» o «no-enviable»; si no, se ignora.
    iniciar({ pagina, version, base, leer, desde }: { pagina: string; version: number; base: string; leer: () => string; desde?: unknown }) {
      if (ses) {
        try {
          intervalo.parar(ses.h);
        } catch {
          // nada
        }
      }
      let id: string | null = null;
      try {
        id = nuevoId();
      } catch {
        id = null;
      }
      // Con una sesión abierta (p. ej. «Recuperar»), sus congelados se heredan: siguen fuera de la cola y «Descartar»
      // sigue avisando de ellos hasta terminar.
      const heredados = ses ? ses.congelados.map((c) => ({ id: c.id, estado: c.estado })) : [];
      if (!id || heredados.some((c) => c.id === id)) {
        if (!heredados.length) {
          ses = null;
          return;
        }
        // Sin un id libre la sesión no escribe, pero conserva los congelados heredados (fuera de la cola).
        ses = { id: heredados[0].id, congelados: heredados, rota: true, pagina, version, base, leer, h: undefined, ultimo: null, retomado: false };
        return;
      }
      const s: Sesion = { id, congelados: heredados, rota: false, pagina, version, base, leer, h: undefined, ultimo: null, retomado: false };
      try {
        const d = desde as Borrador | null | undefined;
        if (
          usable &&
          d &&
          typeof d === "object" &&
          typeof d.id === "string" &&
          d.id &&
          !heredados.some((c) => c.id === d.id) &&
          normalizarUsuario(d.usuario) === login &&
          d.proyecto === proyecto &&
          d.disciplina === disciplina &&
          d.pagina === pagina &&
          d.versionOrigen === version &&
          (d.estado === "local" || d.estado === "no-enviable") &&
          typeof d.md === "string"
        ) {
          s.id = d.id;
          s.ultimo = d.md;
          s.retomado = true;
        }
      } catch {
        // se ignora: sesión nueva
      }
      ses = s;
      if (usable) {
        try {
          s.h = intervalo.iniciar(() => void guardarYa(), AUTOGUARDADO_MS);
        } catch {
          s.h = undefined;
        }
      }
    },
    guardarYa,
    // Guardar sin red: queda en cola para la subida automática.
    marcarPendiente: () => marcar({ estado: "pendiente", intentos: 0, intentosServidor: 0, proximoIntento: 0 }),
    // 409 al guardar desde el editor: se conserva lo escrito como conflicto.
    marcarConflicto: (versionServidor: unknown) =>
      marcar(esEntero(versionServidor, 1) ? { estado: "conflicto", versionServidor: versionServidor as number } : { estado: "conflicto" }),
    terminar({ borrar }: { borrar: boolean }): Promise<void> {
      const s = ses;
      ses = null;
      if (!s) return Promise.resolve();
      try {
        if (s.h !== undefined) intervalo.parar(s.h);
      } catch {
        // nada
      }
      if (!borrar || !usable) return Promise.resolve();
      return enSerie(async () => {
        for (const id of idsDe(s)) {
          try {
            await almacen!.borrar(id);
          } catch {
            // el borrador queda; los locales no se envían solos
          }
        }
      });
    },
    id: () => ses?.id ?? null,
    // El id actual y los congelados de la sesión (la cola no los envía mientras el editor está abierto).
    ids: (): string[] => (ses ? idsDe(ses) : []),
    // Lo que la sesión tiene en cola o en conflicto (copia): «Descartar» avisa si hay algo.
    congelados: (): { id: string; estado: EstadoBorrador }[] => (ses ? ses.congelados.map((c) => ({ id: c.id, estado: c.estado })) : []),
  };
}
