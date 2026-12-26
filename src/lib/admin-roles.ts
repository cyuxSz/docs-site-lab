// Lógica pura del panel de administración de roles (/admin/), sin dependencias de DOM.

export type TipoRol = "admin" | "editor" | "editor-global";

export interface RolItem {
  id?: number | string | null;
  login: string;
  nombre?: string | null;
  avatar?: string | null;
  avatarLocal?: string | null;
  rol: TipoRol;
  proyecto?: string | null;
  disciplina?: string | null;
  otorgadoPor?: string | null;
  creado?: string | number | null;
  origen?: string | null;
  fijo?: boolean;
  borrable?: boolean;
}

export interface DisciplinaInfo {
  id: string;
  etiqueta?: string;
  nombre?: string;
}

export interface ProyectoInfo {
  id: string;
  name?: string;
  nombre?: string;
  disciplinas?: Array<string | DisciplinaInfo> | Record<string, unknown>;
}

export interface RespuestaRoles {
  yo?: string | null;
  roles: RolItem[];
  respaldo?: RolItem[];
  proyectos: ProyectoInfo[];
}

export interface UsuarioPreview {
  login: string;
  nombre?: string | null;
  avatar?: string | null;
  avatarLocal?: string | null;
  url?: string | null;
}

export interface OpcionSelect {
  value: string;
  label: string;
}

export interface GrupoProyectoRoles {
  id: string;
  nombre: string;
  proyecto: ProyectoInfo | null;
  editores: RolItem[];
}

export interface RolesAgrupados {
  admins: RolItem[];
  editoresGlobales: RolItem[];
  proyectos: GrupoProyectoRoles[];
}

export const RE_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
export const ALCANCE_PROYECTO_COMPLETO = "Todo el proyecto (software y hardware)";
export const ALCANCE_EDITOR_GLOBAL = "Editor global (todo el portal)";

const ETIQUETA_DISCIPLINA: Record<string, string> = {
  electronica: "Electrónica",
  mecanica: "Mecánica",
  software: "Software",
};
const ORDEN_DISCIPLINAS = ["electronica", "mecanica"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Recorta espacios y quita un '@' inicial opcional para normalizar la entrada del usuario. */
export function limpiarLogin(valor: unknown): string {
  if (typeof valor !== "string") return "";
  return valor.trim().replace(/^@/, "");
}

/** Comprueba que el login cumpla el formato permitido por GitHub (1-39 caracteres alfanuméricos o guion). */
export function loginValido(login: unknown): boolean {
  return typeof login === "string" && RE_LOGIN.test(login);
}

/** Ruta base del endpoint de administración de roles. */
export function urlRoles(): string {
  return "/api/admin/roles";
}

/** Construye la URL same-origin para consultar el perfil de GitHub en vista previa. */
export function urlBuscarUsuario(login: string): string {
  return `/api/admin/roles?buscar=${encodeURIComponent(limpiarLogin(login))}`;
}

/** Construye la URL proxy same-origin para cargar el avatar cumpliendo CSP (img-src 'self'). */
export function urlAvatarUsuario(login: string): string {
  return `/api/admin/roles?avatar=${encodeURIComponent(limpiarLogin(login))}`;
}

/** Valida que una URL de avatar sea una ruta relativa segura del mismo origen. */
export function esAvatarLocalSeguro(url: unknown): url is string {
  return typeof url === "string" && url.startsWith("/") && !url.startsWith("//") && !/[\\\u0000-\u001f]/u.test(url);
}

/** Devuelve la URL proxy local del avatar; nunca devuelve URLs externas que violen CSP. */
export function resolverAvatarUrl(avatarLocal: unknown, login: string): string | null {
  if (esAvatarLocalSeguro(avatarLocal)) return avatarLocal;
  const limpio = limpiarLogin(login);
  return loginValido(limpio) ? urlAvatarUsuario(limpio) : null;
}

/** Genera 1 o 2 iniciales en mayúsculas como respaldo visual si el avatar no carga. */
export function inicialesUsuario(nombre: unknown, login: unknown): string {
  const n = typeof nombre === "string" ? nombre.trim() : "";
  if (n) {
    const partes = n.split(/\s+/).filter(Boolean);
    if (partes.length >= 2) {
      const a = [...partes[0]][0] ?? "";
      const b = [...partes[partes.length - 1]][0] ?? "";
      return (a + b).toUpperCase();
    }
    return ([...partes[0]][0] ?? "?").toUpperCase();
  }
  const l = limpiarLogin(login);
  if (!l) return "?";
  const chars = [...l];
  return chars.slice(0, Math.min(2, chars.length)).join("").toUpperCase();
}

/** Nombre visible de un proyecto con respaldo al identificador. */
export function nombreProyecto(proyecto: ProyectoInfo | null | undefined, fallbackId?: string): string {
  const n = proyecto?.nombre?.trim() || proyecto?.name?.trim();
  return n || fallbackId || proyecto?.id || "Proyecto";
}

function extraerDisciplinasProyecto(proyecto: ProyectoInfo | null | undefined): DisciplinaInfo[] {
  const raw = proyecto?.disciplinas;
  const mapa = new Map<string, DisciplinaInfo>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" && item.trim()) {
        const id = item.trim();
        if (!mapa.has(id)) mapa.set(id, { id });
      } else if (item && typeof item === "object" && typeof item.id === "string" && item.id.trim()) {
        const id = item.id.trim();
        mapa.set(id, { id, etiqueta: item.etiqueta, nombre: item.nombre });
      }
    }
  } else if (raw && typeof raw === "object") {
    for (const id of Object.keys(raw)) {
      if (id.trim()) mapa.set(id.trim(), { id: id.trim() });
    }
  }
  const ids = [...mapa.keys()];
  const ordenados = [...ORDEN_DISCIPLINAS.filter((d) => mapa.has(d)), ...ids.filter((d) => !ORDEN_DISCIPLINAS.includes(d))];
  return ordenados.map((id) => mapa.get(id)!);
}

/** Etiqueta legible de una disciplina usando la metadata del proyecto o un mapa estándar. */
export function etiquetaDisciplina(disciplina: string, proyecto?: ProyectoInfo | null): string {
  const id = disciplina.trim();
  if (!id) return ALCANCE_PROYECTO_COMPLETO;
  const encontrada = extraerDisciplinasProyecto(proyecto).find((d) => d.id === id);
  const custom = encontrada?.etiqueta?.trim() || encontrada?.nombre?.trim();
  if (custom) return custom;
  return ETIQUETA_DISCIPLINA[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
}

/** Opciones de proyecto para el selector del formulario. */
export function opcionesProyecto(proyectos: ProyectoInfo[]): OpcionSelect[] {
  const out: OpcionSelect[] = [];
  const vistos = new Set<string>();
  for (const p of proyectos) {
    if (!p || typeof p.id !== "string" || !p.id.trim() || vistos.has(p.id)) continue;
    vistos.add(p.id);
    out.push({ value: p.id, label: nombreProyecto(p) });
  }
  return out;
}

/** Opciones de alcance/disciplina para un proyecto cuando el rol seleccionado es editor. */
export function opcionesDisciplina(proyectoId: string, proyectos: ProyectoInfo[]): OpcionSelect[] {
  const out: OpcionSelect[] = [{ value: "", label: ALCANCE_PROYECTO_COMPLETO }];
  const proyecto = proyectos.find((p) => p.id === proyectoId) ?? null;
  for (const d of extraerDisciplinasProyecto(proyecto)) {
    out.push({ value: d.id, label: etiquetaDisciplina(d.id, proyecto) });
  }
  return out;
}

/** Etiqueta de alcance mostrada en las tarjetas de rol. */
export function etiquetaAlcance(rol: Pick<RolItem, "rol" | "proyecto" | "disciplina">, proyectos: ProyectoInfo[] = []): string {
  if (rol.rol === "admin") return "Administrador general";
  if (rol.rol === "editor-global") return ALCANCE_EDITOR_GLOBAL;
  const disc = typeof rol.disciplina === "string" ? rol.disciplina.trim() : "";
  if (!disc) return ALCANCE_PROYECTO_COMPLETO;
  const proyecto = typeof rol.proyecto === "string" ? proyectos.find((p) => p.id === rol.proyecto) ?? null : null;
  return etiquetaDisciplina(disc, proyecto);
}

/** Indica si el permiso proviene de entorno/respaldo (ADMIN_USERS o projects.json) y no se borra en D1. */
export function esRolRespaldo(item: Pick<RolItem, "origen" | "fijo" | "borrable">): boolean {
  if (item.borrable === false || item.fijo === true) return true;
  if (typeof item.origen === "string") {
    const o = item.origen.trim().toLowerCase();
    if (o && o !== "d1") return true;
  }
  return false;
}

/** Etiqueta corta que distingue el origen del permiso (este panel o la configuración). */
export function etiquetaOrigenRol(item: Pick<RolItem, "origen" | "fijo" | "borrable" | "rol">): string {
  if (!esRolRespaldo(item)) return "Este panel";
  const o = typeof item.origen === "string" ? item.origen.trim().toLowerCase() : "";
  if (o.includes("admin_users") || o === "env" || o === "entorno") return "Configuración (ADMIN_USERS)";
  if (o.includes("projects.json") || o === "config") return "Configuración (projects.json)";
  return item.rol === "admin" ? "Configuración (ADMIN_USERS)" : "Configuración (projects.json)";
}

function parsearTiempo(valor: string | number | null | undefined): number {
  if (typeof valor === "number" && Number.isFinite(valor) && valor > 0) {
    return valor < 1e11 ? valor * 1000 : valor;
  }
  if (typeof valor !== "string") return NaN;
  const s = valor.trim();
  if (!s) return NaN;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n > 0 && n < 1e11 ? n * 1000 : n;
  }
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s)) {
    return Date.parse(s.replace(" ", "T") + "Z");
  }
  return Date.parse(s);
}

/** Devuelve fecha ISO para el atributo datetime de <time>, o cadena vacía si no es válida. */
export function fechaIsoRol(valor: string | number | null | undefined): string {
  const t = parsearTiempo(valor);
  return Number.isFinite(t) ? new Date(t).toISOString() : "";
}

/** Formatea una fecha de asignación en texto relativo o fecha legible en español. */
export function formatearFechaRol(valor: string | number | null | undefined, ahora: Date | number = Date.now()): string {
  const t = parsearTiempo(valor);
  if (!Number.isFinite(t)) return "";
  const ms = +ahora - t;
  if (ms >= -60_000 && ms < 60_000) return "hace un momento";
  if (ms >= 60_000) {
    const min = Math.floor(ms / 60_000);
    if (min < 60) return min === 1 ? "hace 1 minuto" : `hace ${min} minutos`;
    const horas = Math.floor(min / 60);
    if (horas < 24) return horas === 1 ? "hace 1 hora" : `hace ${horas} horas`;
    const dias = Math.floor(ms / 864e5);
    if (dias < 2) return "ayer";
    if (dias < 30) return `hace ${dias} días`;
  }
  const d = new Date(t);
  return `${d.getUTCDate()} de ${MESES[d.getUTCMonth()]} de ${d.getUTCFullYear()}`;
}

/** Separa administradores generales y editores globales, y agrupa editores por proyecto (incluyendo huérfanos). */
export function agruparRolesPorProyecto(roles: RolItem[] | null | undefined, proyectos: ProyectoInfo[] = []): RolesAgrupados {
  const lista = Array.isArray(roles) ? roles : [];
  const admins: RolItem[] = [];
  const editoresGlobales: RolItem[] = [];
  const gruposMap = new Map<string, GrupoProyectoRoles>();

  for (const p of proyectos) {
    if (!p || typeof p.id !== "string" || !p.id.trim() || gruposMap.has(p.id)) continue;
    gruposMap.set(p.id, { id: p.id, nombre: nombreProyecto(p), proyecto: p, editores: [] });
  }

  for (const r of lista) {
    if (!r || typeof r.login !== "string") continue;
    if (r.rol === "admin") {
      admins.push(r);
      continue;
    }
    if (r.rol === "editor-global") {
      editoresGlobales.push(r);
      continue;
    }
    if (r.rol === "editor") {
      const pid = typeof r.proyecto === "string" && r.proyecto.trim() ? r.proyecto.trim() : "sin-proyecto";
      let g = gruposMap.get(pid);
      if (!g) {
        g = { id: pid, nombre: pid === "sin-proyecto" ? "Sin proyecto" : pid, proyecto: null, editores: [] };
        gruposMap.set(pid, g);
      }
      g.editores.push(r);
    }
  }

  return { admins, editoresGlobales, proyectos: [...gruposMap.values()] };
}

function normalizarItem(raw: unknown, respaldoPorDefecto = false): RolItem | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const login = limpiarLogin(r.login);
  if (!login) return null;
  const rol: TipoRol = r.rol === "admin" ? "admin" : r.rol === "editor-global" ? "editor-global" : "editor";
  const origen = typeof r.origen === "string" ? r.origen : respaldoPorDefecto ? (rol === "admin" ? "env" : "projects.json") : undefined;
  return {
    id: (r.id as number | string | null | undefined) ?? null,
    login,
    nombre: typeof r.nombre === "string" ? r.nombre : null,
    avatar: typeof r.avatar === "string" ? r.avatar : null,
    avatarLocal: typeof r.avatarLocal === "string" ? r.avatarLocal : urlAvatarUsuario(login),
    rol,
    proyecto: typeof r.proyecto === "string" ? r.proyecto : null,
    disciplina: typeof r.disciplina === "string" ? r.disciplina : null,
    otorgadoPor: typeof r.otorgadoPor === "string" ? r.otorgadoPor : null,
    creado: typeof r.creado === "string" || typeof r.creado === "number" ? r.creado : null,
    origen: origen ?? null,
    fijo: r.fijo === true || respaldoPorDefecto,
    borrable: respaldoPorDefecto ? false : typeof r.borrable === "boolean" ? r.borrable : undefined,
  };
}

/** Normaliza la respuesta de GET /api/admin/roles tolerando variantes de estructura y proyectos base. */
export function normalizarRespuestaRoles(data: unknown, proyectosBase: ProyectoInfo[] = []): RespuestaRoles | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  const roles: RolItem[] = [];

  if (Array.isArray(d.roles)) {
    for (const x of d.roles) {
      const item = normalizarItem(x, false);
      if (item) roles.push(item);
    }
  }
  if (Array.isArray(d.admins)) {
    for (const x of d.admins) {
      const item = normalizarItem({ ...(typeof x === "object" && x ? x : {}), rol: "admin" }, false);
      if (item) roles.push(item);
    }
  }
  if (Array.isArray(d.editores)) {
    for (const x of d.editores) {
      const item = normalizarItem({ ...(typeof x === "object" && x ? x : {}), rol: "editor" }, false);
      if (item) roles.push(item);
    }
  }
  if (Array.isArray(d.adminsEnv)) {
    for (const loginEnv of d.adminsEnv) {
      const login = limpiarLogin(loginEnv);
      if (!loginValido(login)) continue;
      roles.push({
        id: null,
        login,
        rol: "admin",
        origen: "env",
        fijo: true,
        borrable: false,
        avatarLocal: urlAvatarUsuario(login),
      });
    }
  }
  if (Array.isArray(d.respaldo)) {
    for (const x of d.respaldo) {
      const item = normalizarItem(x, true);
      if (item) roles.push(item);
    }
  }

  const proyectosMap = new Map<string, ProyectoInfo>();
  if (Array.isArray(d.proyectos)) {
    for (const p of d.proyectos) {
      if (p && typeof p === "object" && typeof (p as ProyectoInfo).id === "string") {
        const pi = p as ProyectoInfo;
        proyectosMap.set(pi.id, pi);
      }
    }
  }
  for (const pb of proyectosBase) {
    if (pb && typeof pb.id === "string" && !proyectosMap.has(pb.id)) {
      proyectosMap.set(pb.id, pb);
    }
  }

  return {
    yo: typeof d.yo === "string" ? d.yo : null,
    roles,
    proyectos: [...proyectosMap.values()],
  };
}

/** Extrae el perfil de vista previa devuelto por GET /api/admin/roles?buscar=<login>. */
export function extraerUsuarioPreview(data: unknown): UsuarioPreview | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  const cand = d.usuario && typeof d.usuario === "object" && !Array.isArray(d.usuario) ? (d.usuario as Record<string, unknown>) : d;
  const login = limpiarLogin(cand.login);
  if (!loginValido(login)) return null;
  const avatarLocal = typeof cand.avatarLocal === "string" ? cand.avatarLocal : typeof d.avatarLocal === "string" ? d.avatarLocal : null;
  return {
    login,
    nombre: typeof cand.nombre === "string" ? cand.nombre : null,
    avatar: typeof cand.avatar === "string" ? cand.avatar : null,
    avatarLocal,
    url: typeof cand.url === "string" ? cand.url : null,
  };
}

/** Traduce errores HTTP o de red en mensajes claros para la interfaz de administración. */
export function mensajeErrorAdmin(
  codigo: number | string,
  opts: { retryAfter?: string | number | null; servidor?: unknown; contexto?: "cargar" | "buscar" | "guardar" | "quitar" } = {},
): string {
  const srv = typeof opts.servidor === "string" && opts.servidor.trim().length > 0 && opts.servidor.trim().length <= 200 ? opts.servidor.trim() : null;
  switch (codigo) {
    case 502:
      return srv ?? "No se pudo consultar GitHub; intenta de nuevo en unos minutos.";
    case 503:
      return "El panel de administración no está configurado en este entorno.";
    case "red":
      return "No se pudo conectar con el servidor. Comprueba tu conexión o si estás en local.";
    case "timeout":
      return "La petición tardó demasiado; intenta de nuevo.";
    case 401:
      return "Tu sesión no es válida o caducó: inicia sesión de nuevo para continuar.";
    case 403:
      return "Solo quienes administran el portal pueden gestionar estos permisos.";
    case 404:
      return opts.contexto === "buscar" ? "No se encontró ese usuario en GitHub." : "El permiso ya no existe o fue eliminado.";
    case 409:
      return srv ?? "Ese usuario ya tiene asignado ese permiso.";
    case 415:
      return "No se pudo enviar la solicitud en el formato esperado.";
    case 422:
    case 400:
      return srv ?? "Revisa los datos enviados e intenta de nuevo.";
    case 429: {
      const n = Number(opts.retryAfter);
      const s = opts.retryAfter != null && opts.retryAfter !== "" && Number.isFinite(n) && n > 0 ? Math.ceil(n) : 60;
      return `Demasiadas peticiones seguidas: espera ${s} s e inténtalo de nuevo.`;
    }
    default:
      return "Algo falló en el servidor; intenta de nuevo en unos minutos.";
  }
}

/** Opciones estándar de fetch para escrituras same-origin sin caché. */
export function opcionesEscrituraAdmin(metodo: "POST" | "DELETE", cuerpo: unknown): RequestInit {
  return {
    method: metodo,
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
  };
}

/** Construye el cuerpo JSON para asignar un rol mediante POST /api/admin/roles. */
export function cuerpoCrearRol(params: { login: string; rol: TipoRol; proyecto?: string; disciplina?: string | null }): Record<string, unknown> {
  const login = limpiarLogin(params.login);
  if (params.rol === "admin") {
    return { login, rol: "admin" };
  }
  if (params.rol === "editor-global") {
    return { login, rol: "editor-global" };
  }
  return {
    login,
    rol: "editor",
    proyecto: (params.proyecto ?? "").trim(),
    disciplina: params.disciplina && params.disciplina.trim() ? params.disciplina.trim() : null,
  };
}

/** Construye el cuerpo JSON para revocar un rol mediante DELETE /api/admin/roles. */
export function cuerpoEliminarRol(item: RolItem): Record<string, unknown> {
  const out: Record<string, unknown> = {
    login: item.login,
    rol: item.rol,
    proyecto: item.proyecto ?? null,
    disciplina: item.disciplina ?? null,
  };
  if (item.id !== undefined && item.id !== null && item.id !== "") {
    out.id = item.id;
  }
  return out;
}
