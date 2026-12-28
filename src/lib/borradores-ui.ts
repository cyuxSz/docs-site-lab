// Interfaz de los borradores sin conexión del editor de hardware (sin DOM propio): contador de cambios en cola y en
// conflicto, avisos en texto llano, qué borrador se ofrece al reabrir el editor, el aviso antes de «Descartar» y el
// pintado de las dos versiones de un conflicto. Todo se pinta con textContent (pintarTexto); nada de aquí lanza.
import { MENSAJE_EN_COLA, MENSAJE_SESION, normalizarUsuario, pintarTexto, type Borrador } from "./borradores.ts";
import { cerrarFrase } from "./frases.ts";

export const MENSAJE_OTRA_CUENTA = "Hay otra cuenta abierta en este navegador. No se guardó; tu texto sigue en este dispositivo.";
export const MENSAJE_BORRADOR_CAMBIO = "Tu borrador cambió en otra pestaña. Compara de nuevo y elige cuál se queda.";
export const MENSAJE_CONFLICTO = "La página cambió en el servidor. Compara las dos versiones y elige cuál se queda.";
export const MENSAJE_NO_ENVIABLE = "Un cambio no se pudo enviar y sigue en este dispositivo. Ábrelo en el editor para revisarlo.";
export const MENSAJE_ENVIADOS = "Se enviaron los cambios que estaban en cola.";
export const MENSAJE_ENVIADOS_SIN_ARCHIVO = "Se enviaron los cambios que estaban en cola, pero alguna página usa un archivo que ya se borró. Ábrela y vuelve a subirlo.";
export const MENSAJE_ALMACEN_CERRADO = "Los borradores se cerraron en otra pestaña. Recarga la página para seguir guardándolos.";
export const MENSAJE_ALMACEN_BORRADO =
  "Los borradores de este dispositivo se borraron desde otra pestaña o al cambiar de usuario. Recarga la página para seguir guardándolos.";

// Aviso del editor cuando se cierra el almacén: si la base se borró lo dice; en cualquier otro caso, que se cerró.
export function mensajeCierreAlmacen(info: unknown): string {
  try {
    return (info as { borrada?: unknown } | null)?.borrada === true ? MENSAJE_ALMACEN_BORRADO : MENSAJE_ALMACEN_CERRADO;
  } catch {
    return MENSAJE_ALMACEN_CERRADO;
  }
}

export interface ResumenBorradores {
  pendientes: number;
  conflictos: number;
  noEnviables: number;
}

type Elemento = { textContent: string | null; hidden: boolean } | null | undefined;

const entero = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0);
const esObjeto = (v: unknown): v is Record<string, any> => !!v && typeof v === "object";

// ---------- contador ----------

// Cuántos borradores del usuario (sin distinguir mayúsculas) de este proyecto y disciplina hay por estado.
export function resumenBorradores(lista: unknown, filtro: { usuario?: unknown; proyecto?: unknown; disciplina?: unknown } | null | undefined): ResumenBorradores {
  const r: ResumenBorradores = { pendientes: 0, conflictos: 0, noEnviables: 0 };
  try {
    if (!Array.isArray(lista) || !esObjeto(filtro)) return r;
    const login = normalizarUsuario(filtro.usuario);
    if (!login) return r;
    for (const b of lista) {
      if (!esObjeto(b) || normalizarUsuario(b.usuario) !== login) continue;
      if (b.proyecto !== filtro.proyecto || b.disciplina !== filtro.disciplina) continue;
      if (b.estado === "pendiente") r.pendientes++;
      else if (b.estado === "conflicto") r.conflictos++;
      else if (b.estado === "no-enviable") r.noEnviables++;
    }
  } catch {
    return { pendientes: 0, conflictos: 0, noEnviables: 0 };
  }
  return r;
}

export function textoContador(r: unknown): string {
  if (!esObjeto(r)) return "";
  const p = entero(r.pendientes);
  const c = entero(r.conflictos);
  if (p > 0 && c > 0) return `${p} en cola · ${c} en conflicto`;
  if (p > 0) return p === 1 ? "1 cambio en cola" : `${p} cambios en cola`;
  if (c > 0) return `${c} en conflicto`;
  return "";
}

// Solo se ve si hay algo en cola o en conflicto.
export function pintarContador(el: Elemento, r: unknown): void {
  pintarTexto(el, textoContador(r));
}

// ---------- avisos ----------

export function textoMotivo(m: unknown): string {
  switch (m) {
    case "permiso":
      return "No tienes permiso para editar esta página.";
    case "no-existe":
      return "La página ya no existe.";
    case "invalido":
      return "El contenido no es válido para guardarse.";
    case "reintentos":
      return "Se intentó enviar varias veces sin lograrlo.";
    default:
      return "No se pudo enviar al servidor.";
  }
}

// Aviso tras una ejecución de la cola. Lo que sigue en cola lo dice el contador.
export function avisoCola(r: unknown): string {
  if (!esObjeto(r)) return "";
  if (r.sesion === true) return MENSAJE_SESION;
  if (entero(r.conflictos) > 0) return MENSAJE_CONFLICTO;
  if (entero(r.bloqueados) > 0) return MENSAJE_NO_ENVIABLE;
  if (entero(r.conArchivosBorrados) > 0) return MENSAJE_ENVIADOS_SIN_ARCHIVO;
  if (entero(r.enviados) > 0) return MENSAJE_ENVIADOS;
  return "";
}

export type AvisoGuardar = { tipo: "cola" | "conflicto" | "sesion" | "otra-cuenta" | "otro"; mensaje: string };

// Aviso del editor cuando Guardar no publicó. «otro»: el editor sigue con su mensaje de siempre.
export function avisoTrasGuardar(r: unknown): AvisoGuardar {
  if (!esObjeto(r)) return { tipo: "otro", mensaje: "" };
  if (r.enCola === true) return { tipo: "cola", mensaje: MENSAJE_EN_COLA };
  const codigo = esObjeto(r.json) ? r.json.codigo : undefined;
  if (r.status === 409 && codigo === "version") return { tipo: "conflicto", mensaje: MENSAJE_CONFLICTO };
  if (r.status === 401) return { tipo: "sesion", mensaje: MENSAJE_SESION };
  if (r.status === 403 && codigo === "usuario") return { tipo: "otra-cuenta", mensaje: MENSAJE_OTRA_CUENTA };
  return { tipo: "otro", mensaje: "" };
}

// ---------- ofrecer al reabrir ----------

const PRIORIDAD: Record<string, number> = { conflicto: 0, "no-enviable": 1, local: 2 };

// El borrador de esta página que se ofrece al abrir el editor, o null. Nunca uno en cola (lo sube la cola).
export function borradorParaOfrecer(
  lista: unknown,
  filtro: { usuario?: unknown; proyecto?: unknown; disciplina?: unknown; pagina?: unknown; excluir?: unknown; mdActual?: unknown; tituloActual?: unknown } | null | undefined,
): Borrador | null {
  try {
    if (!Array.isArray(lista) || !esObjeto(filtro)) return null;
    const login = normalizarUsuario(filtro.usuario);
    if (!login) return null;
    const excluir = Array.isArray(filtro.excluir) ? filtro.excluir.filter((x) => typeof x === "string") : [];
    let mejor: Borrador | null = null;
    let mejorP = Infinity;
    let mejorT = -Infinity;
    for (const b of lista) {
      if (!esObjeto(b) || typeof b.id !== "string" || excluir.includes(b.id)) continue;
      if (normalizarUsuario(b.usuario) !== login) continue;
      if (b.proyecto !== filtro.proyecto || b.disciplina !== filtro.disciplina || b.pagina !== filtro.pagina) continue;
      if (b.estado !== "conflicto" && b.estado !== "no-enviable" && b.estado !== "local") continue;
      if (b.estado === "local" && b.md === filtro.mdActual && (typeof b.titulo !== "string" || b.titulo === filtro.tituloActual)) continue;
      const p = PRIORIDAD[b.estado];
      const t = typeof b.actualizado === "number" && Number.isFinite(b.actualizado) ? b.actualizado : -Infinity;
      if (p < mejorP || (p === mejorP && t > mejorT)) {
        mejor = b as Borrador;
        mejorP = p;
        mejorT = t;
      }
    }
    return mejor;
  } catch {
    return null;
  }
}

function formatoPorDefecto(ms: number): string {
  return new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms));
}

function fechaDe(b: Record<string, any>, formato: (ms: number) => string): string {
  const t = b.actualizado;
  if (typeof t !== "number" || !Number.isFinite(t)) return "";
  try {
    const f = formato(t);
    return typeof f === "string" ? f.replace(/[<>]/g, "").trim() : "";
  } catch {
    return "";
  }
}

export function textoOferta(b: unknown, formato: (ms: number) => string = formatoPorDefecto): string {
  if (!esObjeto(b)) return "Tienes un borrador sin guardar.";
  const f = fechaDe(b, typeof formato === "function" ? formato : formatoPorDefecto);
  const de = f ? ` de ${f}` : "";
  if (b.estado === "conflicto") return `Tienes un borrador${de} en conflicto: la página cambió en el servidor. Compara las dos versiones.`;
  if (b.estado === "no-enviable") return `Tienes un borrador${de} que no se pudo enviar. ${textoMotivo(b.motivo)}`;
  return cerrarFrase(`Tienes un borrador sin guardar${de}`);
}

export function textoBotonOferta(b: unknown): string {
  return esObjeto(b) && b.estado === "conflicto" ? "Comparar versiones" : "Recuperar";
}

// «editar» solo si el borrador sale de la versión que hay ahora; si no, se comparan las dos (nunca se pisa a ciegas).
export function accionRecuperar(b: unknown, versionActual: unknown): "editar" | "comparar" {
  if (!esObjeto(b)) return "comparar";
  if (b.estado !== "local" && b.estado !== "no-enviable") return "comparar";
  if (typeof versionActual !== "number" || !Number.isInteger(versionActual)) return "comparar";
  return b.versionOrigen === versionActual ? "editar" : "comparar";
}

// ---------- aviso antes de «Descartar» ----------

export function avisoDescartar(congelados: unknown): string {
  if (!Array.isArray(congelados)) return "";
  const estados = congelados.filter(esObjeto).map((c) => c.estado);
  if (estados.includes("pendiente")) return "Tienes un cambio en cola en este dispositivo. Si descartas, no se enviará y se borrará.";
  if (estados.includes("conflicto")) return "Tienes un cambio en conflicto guardado en este dispositivo. Si descartas, se borrará.";
  return "";
}

// ---------- conflicto: las dos versiones ----------

function ponerTexto(el: unknown, texto: unknown): void {
  if (!esObjeto(el)) return;
  try {
    (el as { textContent: string }).textContent = typeof texto === "string" ? texto : "";
  } catch {
    // nada
  }
}

export function pintarComparacion(els: { mia?: unknown; servidor?: unknown } | null | undefined, textoMia: unknown, textoServidor: unknown): void {
  if (!esObjeto(els)) return;
  ponerTexto(els.mia, textoMia);
  ponerTexto(els.servidor, textoServidor);
}

export const MENSAJE_CARGANDO_SERVIDOR = "Cargando la versión del servidor…";
export const MENSAJE_BORRADOR_PUBLICADO = "Se publicó tu borrador. Lo que tienes en el editor no cambió; si guardas, se comparará con la versión nueva.";
export const MENSAJE_BORRADOR_PUBLICADO_EDITOR = "Se publicó tu borrador y el editor ya tiene esa versión.";
export const MENSAJE_BORRADOR_PUBLICADO_LECTURA = "Se publicó tu versión.";
export const MENSAJE_SERVIDOR_NO_CARGO = "No se pudo cargar la versión del servidor. Cierra con «Decidir después» y vuelve a abrir la comparación.";
export const MENSAJE_RECONECTADO = "Ya hay conexión: guarda para subir tus cambios.";

// ---------- qué hace el editor tras resolver un conflicto ----------

export type EfectoConflicto = { terminar: "borrar" | "conservar" | "nada"; cerrarDialogo: boolean; cerrarEditor: boolean };

// Solo el conflicto de esta sesión (409 al guardar) termina la sesión y cierra el editor. El que viene de la oferta al
// reabrir actúa solo sobre ese borrador: cierra el diálogo y deja el editor (y lo escrito) como está. Nunca lanza.
export function efectoConflicto(args: unknown): EfectoConflicto {
  const quieto: EfectoConflicto = { terminar: "nada", cerrarDialogo: false, cerrarEditor: false };
  try {
    if (!esObjeto(args)) return quieto;
    const { id, idsSesion, resultado } = args;
    if (typeof id !== "string" || !id || !esObjeto(resultado)) return quieto;
    const tipo = resultado.tipo;
    if (tipo !== "enviado" && tipo !== "descartado" && tipo !== "en-cola") return quieto;
    const deSesion = Array.isArray(idsSesion) && idsSesion.some((x) => typeof x === "string" && x === id);
    if (!deSesion) return { terminar: "nada", cerrarDialogo: true, cerrarEditor: false };
    return { terminar: tipo === "en-cola" ? "conservar" : "borrar", cerrarDialogo: true, cerrarEditor: true };
  } catch {
    return quieto;
  }
}

// La oferta al reabrir solo tiene sentido con el editor sin cambios y sin nada de la sesión en cola o en conflicto.
export function puedeOfrecer(args: unknown): boolean {
  try {
    if (!esObjeto(args)) return false;
    return args.hayCambios === false && Array.isArray(args.congelados) && args.congelados.length === 0;
  } catch {
    return false;
  }
}

export type AccionTrasUsarMia = "rebasar" | "repintar" | "nada";

// Qué hace el editor tras publicar con «Usar la mía»: si viene de la oferta sobre la página abierta y sin cambios,
// pasa el editor a la versión recién publicada; si no está abierto o cierra el editor, repinta; en otro caso, nada.
export function trasUsarMia(args: unknown): AccionTrasUsarMia {
  try {
    if (!esObjeto(args)) return "nada";
    const { efecto, resultado, slugActual, editando, hayCambios } = args;
    if (!esObjeto(efecto) || !esObjeto(resultado) || resultado.tipo !== "enviado") return "nada";
    const pag = resultado.pagina;
    if (!esObjeto(pag) || typeof pag.slug !== "string" || !pag.slug || typeof pag.md !== "string") return "nada";
    if (typeof pag.version !== "number" || !Number.isInteger(pag.version) || pag.version < 1) return "nada";
    if (typeof slugActual !== "string" || !slugActual || pag.slug !== slugActual) return "nada";
    if (typeof editando !== "boolean") return "nada";
    if (efecto.cerrarEditor === true || !editando) return "repintar";
    if (hayCambios === false) return "rebasar";
    return "nada";
  } catch {
    return "nada";
  }
}

// Avisa al volver la red si el editor sigue abierto con cambios sin guardar o pendientes de esta sesión. Nunca lanza.
export function avisoAlReconectar(args: unknown): string {
  try {
    if (!esObjeto(args) || args.editando !== true) return "";
    if (args.hayCambios === true) return MENSAJE_RECONECTADO;
    if (Array.isArray(args.congelados) && args.congelados.some((c) => esObjeto(c) && c.estado === "pendiente")) return MENSAJE_RECONECTADO;
    return "";
  } catch {
    return "";
  }
}

// ---------- cuerpo del PUT manual de guardar ----------

// `titulo` solo va si se cambió: así guardar el texto no deshace un cambio de nombre hecho por otra persona.
export function cuerpoGuardar({ pagina, md, version, usuario, titulo }: { pagina: unknown; md: unknown; version: unknown; usuario?: unknown; titulo?: unknown }): {
  pagina: unknown;
  md: unknown;
  version: unknown;
  usuario?: string;
  titulo?: string;
} {
  return { pagina, md, version, ...(typeof usuario === "string" && usuario ? { usuario } : {}), ...(typeof titulo === "string" && titulo ? { titulo } : {}) };
}
