// Lógica pura de la papelera de proyectos (/admin/proyectos/, /borrado/ y el aviso de /<id>/auditoria/), sin DOM.
// El contrato es el de la ruta /api/borrado: aquí solo se arman cuerpos, se normalizan respuestas y se eligen textos.
import { IDS_RESERVADOS, RE_PROYECTO_ID } from "./admin-proyectos.ts";

export type AccionBorrado = "solicitar" | "aprobar" | "cancelar" | "restaurar";
export type ModoDialogoBorrado = "solicitar" | "aprobar";

export interface AprobacionBorrado {
  login: string;
  creado: number;
  vigente: boolean;
}

export interface SolicitudBorrado {
  id: number;
  proyecto: string;
  solicitadoPor: string;
  creado: number;
  caduca: number;
  necesarias: number;
  validas: number;
  yaAprobe: boolean;
  aprobaciones: AprobacionBorrado[];
}

export interface ProyectoEnPapelera {
  proyecto: string;
  nombre: string;
  estadoPrevio: "activo" | "borrador";
  enviadoPor: string;
  enviado: number;
  via: string;
}

export interface ListadoBorrado {
  yo: string | null;
  esPropietario: boolean;
  necesarias: number;
  papelera: ProyectoEnPapelera[];
  solicitudes: SolicitudBorrado[];
}

export interface EstadoBorrado {
  yo: string | null;
  proyecto: { id: string; nombre: string };
  enPapelera: boolean;
  puedeSolicitar: boolean;
  esPropietario: boolean;
  necesarias: number;
  solicitud: SolicitudBorrado | null;
}

export interface AccionesBorrado {
  mandar: boolean;
  aprobar: boolean;
  cancelar: boolean;
  restaurar: boolean;
}

export interface PasosDialogoBorrado {
  titulo: string;
  aviso: string;
  pideId: string;
  etiquetaId: string;
  ultimo: string;
  botonFinal: string;
}

const NECESARIAS = 3;
const MAX_MENSAJE = 200;

const esObjeto = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const idDeProyecto = (v: unknown): v is string => typeof v === "string" && RE_PROYECTO_ID.test(v) && !IDS_RESERVADOS.has(v);
const texto = (v: unknown): string => (typeof v === "string" ? v : "");
const numero = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};
const enteroNoNegativo = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : 0;
};
const necesariasDe = (v: unknown): number => {
  const n = enteroNoNegativo(v);
  return n > 0 ? n : NECESARIAS;
};
const mensajeCorto = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const limpio = v.trim();
  return limpio.length > 0 && limpio.length <= MAX_MENSAJE ? limpio : null;
};
const conPunto = (frase: string): string => (/[.!?…]$/.test(frase) ? frase : `${frase}.`);

/** Ruta de la API: el listado de administración o el estado de un proyecto. */
export function urlBorrado(proyecto?: string): string {
  return typeof proyecto === "string" && proyecto !== "" ? `/api/borrado?proyecto=${encodeURIComponent(proyecto)}` : "/api/borrado";
}

/** Enlace a la página donde se aprueba la solicitud de un proyecto; null si el id no valida o es reservado. */
export function enlaceBorrado(id: unknown): string | null {
  return idDeProyecto(id) ? `/borrado/?proyecto=${id}` : null;
}

/** Id del proyecto pedido en `?proyecto=`; null si falta, no valida o es reservado. */
export function proyectoDeConsulta(search: unknown): string | null {
  if (typeof search !== "string") return null;
  let valor: string | null = null;
  try {
    valor = new URLSearchParams(search).get("proyecto");
  } catch {
    return null;
  }
  return idDeProyecto(valor) ? valor : null;
}

/** El identificador tecleado vale solo si es la misma cadena que el id: sin recortar y distinguiendo mayúsculas. */
export function confirmacionCoincide(id: unknown, tecleado: unknown): boolean {
  return typeof id === "string" && id !== "" && typeof tecleado === "string" && tecleado === id;
}

/** Cuerpo para abrir la solicitud. La confirmación viaja tal como se tecleó: la compara el servidor. */
export function cuerpoSolicitarBorrado(proyecto: string, confirmacion: string): Record<string, unknown> {
  return { proyecto, accion: "solicitar", confirmacion };
}

/** Cuerpo para aprobar la solicitud abierta, también con la confirmación tal como se tecleó. */
export function cuerpoAprobarBorrado(proyecto: string, confirmacion: string): Record<string, unknown> {
  return { proyecto, accion: "aprobar", confirmacion };
}

/** Cuerpo para cancelar la solicitud abierta de un proyecto. */
export function cuerpoCancelarBorrado(proyecto: string): Record<string, unknown> {
  return { proyecto, accion: "cancelar" };
}

/** Cuerpo para sacar un proyecto de la papelera. */
export function cuerpoRestaurarProyecto(proyecto: string): Record<string, unknown> {
  return { proyecto, accion: "restaurar" };
}

/** Opciones de fetch para escribir en la API: mismo origen, sin caché y JSON. */
export function opcionesEscrituraBorrado(cuerpo: unknown): RequestInit {
  return {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
  };
}

/** Deja una solicitud con la forma del contrato; null si no trae un proyecto válido. */
export function normalizarSolicitud(raw: unknown): SolicitudBorrado | null {
  if (!esObjeto(raw) || !idDeProyecto(raw.proyecto)) return null;
  const aprobaciones: AprobacionBorrado[] = [];
  if (Array.isArray(raw.aprobaciones)) {
    for (const a of raw.aprobaciones) {
      if (!esObjeto(a) || typeof a.login !== "string" || a.login === "") continue;
      aprobaciones.push({ login: a.login, creado: numero(a.creado), vigente: a.vigente === true });
    }
  }
  return {
    id: numero(raw.id),
    proyecto: raw.proyecto,
    solicitadoPor: texto(raw.solicitadoPor),
    creado: numero(raw.creado),
    caduca: numero(raw.caduca),
    necesarias: necesariasDe(raw.necesarias),
    validas: enteroNoNegativo(raw.validas),
    yaAprobe: raw.yaAprobe === true,
    aprobaciones,
  };
}

function normalizarEnPapelera(raw: unknown): ProyectoEnPapelera | null {
  if (!esObjeto(raw) || !idDeProyecto(raw.proyecto)) return null;
  return {
    proyecto: raw.proyecto,
    nombre: texto(raw.nombre) || raw.proyecto,
    estadoPrevio: raw.estadoPrevio === "activo" ? "activo" : "borrador",
    enviadoPor: texto(raw.enviadoPor),
    enviado: numero(raw.enviado),
    via: texto(raw.via),
  };
}

/** Normaliza el listado de administración (papelera y solicitudes abiertas); descarta entradas sin proyecto válido. */
export function normalizarListadoBorrado(raw: unknown): ListadoBorrado | null {
  if (!esObjeto(raw)) return null;
  const papelera = (Array.isArray(raw.papelera) ? raw.papelera : []).map(normalizarEnPapelera).filter((p): p is ProyectoEnPapelera => p !== null);
  const solicitudes = (Array.isArray(raw.solicitudes) ? raw.solicitudes : []).map(normalizarSolicitud).filter((s): s is SolicitudBorrado => s !== null);
  return {
    yo: typeof raw.yo === "string" ? raw.yo : null,
    esPropietario: raw.esPropietario === true,
    necesarias: necesariasDe(raw.necesarias),
    papelera,
    solicitudes,
  };
}

/** Normaliza el estado de un proyecto (lo que ve quien puede aprobar); null si no trae un proyecto válido. */
export function normalizarEstadoBorrado(raw: unknown): EstadoBorrado | null {
  if (!esObjeto(raw) || !esObjeto(raw.proyecto) || !idDeProyecto(raw.proyecto.id)) return null;
  const id = raw.proyecto.id;
  return {
    yo: typeof raw.yo === "string" ? raw.yo : null,
    proyecto: { id, nombre: texto(raw.proyecto.nombre) || id },
    enPapelera: raw.enPapelera === true,
    puedeSolicitar: raw.puedeSolicitar === true,
    esPropietario: raw.esPropietario === true,
    necesarias: necesariasDe(raw.necesarias),
    solicitud: normalizarSolicitud(raw.solicitud),
  };
}

/** Qué se ofrece a quien mira un proyecto. Una solicitud caducada cuenta como si no existiera. */
export function accionesBorrado(ctx: {
  yo?: string | null;
  esAdmin?: boolean;
  esPropietario?: boolean;
  origen?: "registro" | "base" | string;
  estado?: string | null;
  solicitud?: SolicitudBorrado | null;
  ahora?: number;
}): AccionesBorrado {
  const esAdmin = ctx.esAdmin === true;
  const ahora = typeof ctx.ahora === "number" ? ctx.ahora : Date.now();
  if (ctx.estado === "papelera") return { mandar: false, aprobar: false, cancelar: false, restaurar: esAdmin };

  const vigente = ctx.solicitud && ctx.solicitud.caduca > ahora ? ctx.solicitud : null;
  if (!vigente) return { mandar: esAdmin && ctx.origen === "registro", aprobar: false, cancelar: false, restaurar: false };

  const yo = typeof ctx.yo === "string" ? ctx.yo.toLowerCase() : "";
  const laAbrio = yo !== "" && vigente.solicitadoPor.toLowerCase() === yo;
  return {
    mandar: false,
    aprobar: !vigente.yaAprobe || ctx.esPropietario === true,
    cancelar: esAdmin || laAbrio,
    restaurar: false,
  };
}

function cuenta(solicitud: { validas?: unknown; necesarias?: unknown } | null | undefined): string {
  return `${enteroNoNegativo(solicitud?.validas)} de ${necesariasDe(solicitud?.necesarias)}`;
}

/** «Solicitud de borrado: N de 3 aprobaciones», con las aprobaciones que cuentan. */
export function textoAprobaciones(solicitud: { validas?: unknown; necesarias?: unknown } | null | undefined): string {
  return `Solicitud de borrado: ${cuenta(solicitud)} aprobaciones`;
}

/** Textos de los tres pasos del diálogo: aviso, identificador y botón final. */
export function pasosDialogoBorrado(ctx: {
  modo: ModoDialogoBorrado;
  id: string;
  nombre?: string | null;
  estado?: string | null;
  esPropietario?: boolean;
  solicitud?: SolicitudBorrado | null;
}): PasosDialogoBorrado {
  const id = ctx.id;
  const nombre = typeof ctx.nombre === "string" && ctx.nombre !== "" ? ctx.nombre : id;
  const propietario = ctx.esPropietario === true;
  const aprobar = ctx.modo === "aprobar";
  const que = `«${nombre}» (${id})`;
  const publicado = ctx.estado === "activo" ? " El proyecto está publicado: sale de la web en el próximo despliegue después de entrar a la papelera." : "";
  const restaurable = " No se pierde nada: desde la papelera se puede restaurar.";
  const abiertaPor = ctx.solicitud?.solicitadoPor ? ` La solicitud la abrió @${ctx.solicitud.solicitadoPor}.` : "";

  let aviso: string;
  let ultimo: string;
  let botonFinal: string;
  if (propietario) {
    aviso = aprobar
      ? `Vas a aprobar que ${que} se mande a la papelera.${abiertaPor} Eres el propietario del portal: con tu aprobación va a la papelera sin esperar a nadie más.`
      : `Vas a mandar ${que} a la papelera. Eres el propietario del portal: no hace falta la aprobación de nadie más.`;
    ultimo = "Al pulsar «Mandar a la papelera» el proyecto pasa a la papelera en ese momento.";
    botonFinal = "Mandar a la papelera";
  } else if (aprobar) {
    aviso = `Vas a aprobar que ${que} se mande a la papelera.${abiertaPor} Lleva ${cuenta(ctx.solicitud)} aprobaciones; cuando se completen, el proyecto pasa a la papelera.`;
    ultimo = "Al pulsar «Aprobar» se suma tu aprobación. Si con ella se completan, el proyecto pasa a la papelera.";
    botonFinal = "Aprobar";
  } else {
    aviso = `Vas a pedir que ${que} se mande a la papelera. Hacen falta ${NECESARIAS} aprobaciones de personas distintas, entre quienes administran el portal y los editores de todo el proyecto. La tuya cuenta como la primera.`;
    ultimo = "Al pulsar «Abrir solicitud» queda abierta 7 días con tu aprobación. El proyecto no cambia hasta que se completen.";
    botonFinal = "Abrir solicitud";
  }

  return {
    titulo: aprobar ? "Aprobar el envío a la papelera" : "Mandar a la papelera",
    aviso: `${aviso}${publicado}${restaurable}`,
    pideId: `Para confirmar, escribe el identificador del proyecto: ${id}`,
    etiquetaId: "Identificador del proyecto",
    ultimo,
    botonFinal,
  };
}

/** Textos del diálogo de un paso para restaurar un proyecto o cancelar su solicitud. */
export function pasoConfirmarBorrado(accion: "restaurar" | "cancelar", ctx: { id: string; nombre?: string | null }): { titulo: string; texto: string; boton: string } {
  const nombre = typeof ctx.nombre === "string" && ctx.nombre !== "" ? ctx.nombre : ctx.id;
  const que = `«${nombre}» (${ctx.id})`;
  if (accion === "restaurar") {
    return {
      titulo: "Restaurar proyecto",
      texto: `¿Restaurar ${que}? Vuelve a «Proyectos registrados» como borrador, con sus editores y su contenido. Para publicarlo hay que activarlo otra vez.`,
      boton: "Restaurar",
    };
  }
  return {
    titulo: "Cancelar solicitud",
    texto: `¿Cancelar la solicitud de borrado de ${que}? Se pierden las aprobaciones que ya tiene; para mandarlo a la papelera habrá que abrir otra.`,
    boton: "Cancelar solicitud",
  };
}

/** Qué decir tras solicitar o aprobar: la cuenta de la solicitud o el paso a la papelera, con el aviso de despliegue. */
export function mensajeResultadoBorrado(data: unknown, ctx: { nombre?: string | null } = {}): { tipo: "exito" | "aviso"; texto: string } {
  const d = esObjeto(data) ? data : {};
  const nombre = typeof ctx.nombre === "string" && ctx.nombre !== "" ? ctx.nombre : "El proyecto";
  if (d.papelera === true) {
    const base = `«${nombre}» está en la papelera.`;
    if (d.saleEnProximoDespliegue === true) {
      const servidor = mensajeCorto(d.mensaje);
      return { tipo: "aviso", texto: `${base} ${conPunto(servidor ?? "Estaba publicado: sale de la web en el próximo despliegue")}` };
    }
    return { tipo: "exito", texto: base };
  }
  const solicitud = normalizarSolicitud(d.solicitud);
  if (solicitud) return { tipo: "exito", texto: `Solicitud de borrado de «${nombre}»: ${cuenta(solicitud)} aprobaciones.` };
  return { tipo: "exito", texto: `Solicitud de borrado de «${nombre}» actualizada.` };
}

/** Línea de aviso para /<id>/auditoria/: solo con una solicitud abierta y sin caducar; si no, null. */
export function avisoAuditoriaBorrado(estado: unknown, ahora: number = Date.now()): { texto: string; href: string; enlace: string } | null {
  const e = normalizarEstadoBorrado(estado);
  if (!e || e.enPapelera || !e.solicitud || e.solicitud.caduca <= ahora) return null;
  const href = enlaceBorrado(e.proyecto.id);
  if (!href) return null;
  return {
    texto: `Hay una solicitud para mandar este proyecto a la papelera: ${cuenta(e.solicitud)} aprobaciones.`,
    href,
    enlace: "Ver la solicitud",
  };
}

/** Traduce un código HTTP o un fallo de red en un texto para quien usa la papelera. */
export function mensajeErrorBorrado(codigo: number | string, opts: { servidor?: unknown; retryAfter?: string | number | null } = {}): string {
  const srv = mensajeCorto(opts?.servidor);
  switch (codigo) {
    case 401:
      return "Tu sesión no es válida o caducó: inicia sesión de nuevo.";
    case 403:
      return "No tienes permiso para esto: hace falta administrar el portal o ser editor de todo el proyecto.";
    case 404:
      return "Ese proyecto no existe.";
    case 409:
      return srv ?? "No se pudo completar porque el proyecto cambió; recarga la página.";
    case 400:
      return srv ?? "Escribe el identificador exacto del proyecto para confirmar.";
    case 429: {
      const n = Number(opts?.retryAfter);
      const s = opts?.retryAfter != null && opts.retryAfter !== "" && Number.isFinite(n) && n > 0 ? Math.ceil(n) : 60;
      return `Demasiadas peticiones seguidas: espera ${s} s e inténtalo de nuevo.`;
    }
    case 503:
      return "La papelera de proyectos no está disponible ahora; intenta de nuevo en unos minutos.";
    case "red":
      return "No se pudo conectar con el servidor. Comprueba tu conexión.";
    default:
      return "Algo falló en el servidor; intenta de nuevo en unos minutos.";
  }
}
