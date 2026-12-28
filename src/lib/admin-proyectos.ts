// Lógica pura del panel de administración de proyectos (/admin/proyectos/), sin dependencias de DOM.
import {
  RE_LOGIN,
  fechaIsoRol,
  formatearFechaRol,
  limpiarLogin,
  loginValido,
} from "./admin-roles.ts";
import { RE_RAMA, ramaGitValida } from "../../tools/rama-git.mjs";

export { RE_LOGIN, fechaIsoRol, formatearFechaRol, limpiarLogin, loginValido };

export type TipoProyecto = "submarino" | "superficie" | "aereo" | "rover" | "generico";
export type EstadoProyecto = "borrador" | "activo";
/** Estado con el que llega un proyecto del registro: los de la papelera se listan aparte. */
export type EstadoRegistro = EstadoProyecto | "papelera";

export interface ThemeProyecto {
  accent: string;
  deep: string;
  warm: string;
}

export interface FormularioProyectoInput {
  id?: string | null;
  nombre?: string | null;
  resumen?: string | null;
  repo?: string | null;
  rama?: string | null;
  soloHardware?: boolean;
  kind?: string | null;
  tipo?: string | null;
  tagline?: string | null;
  theme?: Partial<ThemeProyecto> | null;
  disciplinas?: string[] | null;
  editores?: string | string[] | null;
  estado?: string | null;
}

export interface ProyectoRegistro {
  id: string;
  nombre: string;
  resumen: string;
  repo: string;
  rama: string;
  soloHardware: boolean;
  kind: TipoProyecto | string;
  tagline: string;
  theme: ThemeProyecto;
  disciplinas: string[];
  editores: string[];
  estado: EstadoRegistro;
  creadoPor?: string | null;
  creado?: string | number | null;
  actualizado?: string | number | null;
}

export interface ProyectoBaseItem {
  id: string;
  nombre: string;
  resumen: string;
  repo: string;
  rama: string;
  soloHardware: boolean;
  kind: string;
  disciplinas: string[];
}

export interface RespuestaProyectos {
  yo: string | null;
  registro: ProyectoRegistro[];
  papelera: ProyectoRegistro[];
  base: ProyectoBaseItem[];
}

export interface PasoChecklist {
  clave: string;
  titulo: string;
  descripcion: string;
  comando?: string;
  enlaces?: { texto: string; href: string }[];
  guia?: string;
}

/** Almacén con la forma de localStorage; siempre llega por parámetro. */
export type AlmacenAvance = Pick<Storage, "getItem" | "setItem" | "removeItem"> | null | undefined;

export interface ChecklistProyecto {
  id: string;
  nombre: string;
  soloHardware: boolean;
  repo: string;
  pasos: PasoChecklist[];
}

export const RE_PROYECTO_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const RE_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
export { RE_RAMA };
export const RE_HEX = /^#[0-9a-fA-F]{6}$/;
export const IDS_RESERVADOS = new Set(["admin", "acerca", "guia", "borrado", "auth", "api", "pagefind", "_astro", "vendor", "excalidraw", "404", "sin-conexion", "leer-sin-conexion", "cdn-cgi"]);

export const PREFIJO_AVANCE = "admin-proyectos:pasos:";
const RUTA_GUIA = "/guia/agregar-proyecto/";

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const MAX_EDITORES = 50;
const ORDEN_DISCIPLINAS = ["electronica", "mecanica"];
const ETIQUETA_DISCIPLINA: Record<string, string> = {
  electronica: "Electrónica",
  mecanica: "Mecánica",
};

export const TIPOS_PROYECTO: ReadonlyArray<{ value: TipoProyecto; label: string }> = [
  { value: "submarino", label: "Submarino" },
  { value: "superficie", label: "Superficie" },
  { value: "aereo", label: "Aéreo" },
  { value: "rover", label: "Rover" },
  { value: "generico", label: "Genérico" },
];

export const ESTADOS_PROYECTO: ReadonlyArray<{ value: EstadoProyecto; label: string }> = [
  { value: "borrador", label: "Borrador" },
  { value: "activo", label: "Activo" },
];

export const DISCIPLINAS_PROYECTO: ReadonlyArray<{ id: string; etiqueta: string }> = [
  { id: "electronica", etiqueta: "Electrónica" },
  { id: "mecanica", etiqueta: "Mecánica" },
];

export const THEME_POR_DEFECTO: ThemeProyecto = {
  accent: "#49C1D2",
  deep: "#0491AD",
  warm: "#F0900D",
};

const ETIQUETA_TIPO = new Map<string, string>(TIPOS_PROYECTO.map((t) => [t.value, t.label]));

/** Ruta base del endpoint de administración de proyectos. */
export function urlProyectos(): string {
  return "/api/admin/proyectos";
}

/** Ruta del endpoint para disparar la publicación de un proyecto activo. */
export function urlPublicarProyecto(): string {
  return "/api/admin/proyectos/publicar";
}

/** Valida que una ruta interna sea relativa al mismo origen (sin protocolo ni barras dobles). */
export function esRutaInternaSegura(href: unknown): href is string {
  return typeof href === "string" && href.startsWith("/") && !href.startsWith("//") && !/[\\\u0000-\u001f]/u.test(href);
}

/** Valida que el identificador de proyecto cumpla ^[a-z0-9][a-z0-9-]{0,63}$. */
export function idProyectoValido(id: unknown): boolean {
  return typeof id === "string" && RE_PROYECTO_ID.test(id);
}

/** Valida que el repositorio tenga formato owner/nombre sin saltos de ruta. */
export function repoValido(repo: unknown): boolean {
  if (typeof repo !== "string" || !RE_REPO.test(repo)) return false;
  const [propietario, nombre] = repo.split("/");
  return nombre !== "." && nombre !== ".." && !repo.includes("..") && !propietario.startsWith("-") && !nombre.startsWith("-");
}

/** Valida que el nombre de rama sea seguro para git. */
export function ramaValida(rama: unknown): boolean {
  return ramaGitValida(rama);
}

/** Comprueba que la cadena tenga formato hexadecimal exacto #RRGGBB. */
export function hexValido(hex: unknown): boolean {
  return typeof hex === "string" && RE_HEX.test(hex.trim());
}

/** Normaliza un color hexadecimal (#RRGGBB o RRGGBB) a #RRGGBB en mayúsculas; devuelve null si es inválido. */
export function normalizarHex(hex: unknown): string | null {
  if (typeof hex !== "string") return null;
  let limpio = hex.trim();
  if (/^[0-9a-fA-F]{6}$/.test(limpio)) limpio = `#${limpio}`;
  if (!RE_HEX.test(limpio)) return null;
  return limpio.toUpperCase();
}

/** Nombre en pantalla de cada color; las claves son las de los datos guardados. */
const ETIQUETA_COLOR: Record<keyof ThemeProyecto, string> = {
  accent: "color principal",
  deep: "color de fondo de pestañas",
  warm: "color de detalles",
};

/** Devuelve el color en minúsculas #rrggbb exigido por los inputs nativos de tipo color. */
export function hexParaColorInput(hex: unknown, fallback = THEME_POR_DEFECTO.accent): string {
  const norm = normalizarHex(hex) ?? normalizarHex(fallback) ?? THEME_POR_DEFECTO.accent;
  return norm.toLowerCase();
}

/** Parsea una lista de logins de GitHub separados por coma, deduplicando sin distinguir mayúsculas. */
export function parsearEditores(
  entrada: unknown,
): { ok: true; editores: string[] } | { ok: false; invalidos: string[]; error: string } {
  const partes = Array.isArray(entrada)
    ? entrada.map((x) => (typeof x === "string" ? x : String(x ?? "")))
    : typeof entrada === "string"
      ? entrada.split(",")
      : [];

  const editores: string[] = [];
  const vistos = new Set<string>();
  const invalidos: string[] = [];

  for (const crudo of partes) {
    const limpio = limpiarLogin(crudo);
    if (!limpio) continue;
    if (!loginValido(limpio)) {
      invalidos.push(limpio);
      continue;
    }
    const clave = limpio.toLowerCase();
    if (!vistos.has(clave)) {
      vistos.add(clave);
      editores.push(limpio);
    }
  }

  if (invalidos.length > 0) {
    return {
      ok: false,
      invalidos,
      error: `Usuario(s) de GitHub inválido(s): ${invalidos.join(", ")}.`,
    };
  }
  return { ok: true, editores };
}

function normalizarDisciplinasLista(raw: unknown): string[] {
  const set = new Set<string>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const id = typeof item === "string" ? item.trim().toLowerCase() : "";
      if (id && /^[a-z0-9-]{1,30}$/.test(id)) set.add(id);
    }
  } else if (raw && typeof raw === "object") {
    for (const k of Object.keys(raw)) {
      const id = k.trim().toLowerCase();
      if (id && /^[a-z0-9-]{1,30}$/.test(id)) set.add(id);
    }
  }
  const lista = [...set];
  return [...ORDEN_DISCIPLINAS.filter((d) => set.has(d)), ...lista.filter((d) => !ORDEN_DISCIPLINAS.includes(d))];
}

function normalizarTipo(raw: unknown): TipoProyecto {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return ETIQUETA_TIPO.has(v) ? (v as TipoProyecto) : "generico";
}

function normalizarTheme(raw: unknown): ThemeProyecto {
  let obj: Record<string, unknown> = {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) obj = parsed as Record<string, unknown>;
    } catch {
      obj = {};
    }
  } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }
  return {
    accent: normalizarHex(obj.accent) ?? THEME_POR_DEFECTO.accent,
    deep: normalizarHex(obj.deep) ?? THEME_POR_DEFECTO.deep,
    warm: normalizarHex(obj.warm) ?? THEME_POR_DEFECTO.warm,
  };
}

/** Valida todos los campos del formulario de alta y genera el cuerpo listo para POST /api/admin/proyectos. */
export function validarFormularioProyecto(
  datos: FormularioProyectoInput,
): { ok: true; cuerpo: Record<string, unknown> } | { ok: false; campo: string; error: string } {
  const id = typeof datos.id === "string" ? datos.id.trim() : "";
  if (!idProyectoValido(id)) {
    return {
      ok: false,
      campo: "id",
      error: "El identificador debe usar solo minúsculas, números y guiones (1 a 64 caracteres, sin guion inicial).",
    };
  }
  if (IDS_RESERVADOS.has(id)) {
    return {
      ok: false,
      campo: "id",
      error: "Ese identificador está reservado por el portal; elige otro.",
    };
  }

  const nombre = typeof datos.nombre === "string" ? datos.nombre.trim() : "";
  if (!nombre || nombre.length > 100 || CONTROL.test(nombre)) {
    return { ok: false, campo: "nombre", error: "Escribe un nombre válido para el proyecto (máx. 100 caracteres)." };
  }

  const resumen = typeof datos.resumen === "string" ? datos.resumen.trim() : "";
  if (!resumen || resumen.length > 300 || CONTROL.test(resumen)) {
    return { ok: false, campo: "resumen", error: "Escribe una descripción corta válida (máx. 300 caracteres)." };
  }

  const repoCrudo = datos.soloHardware ? "" : typeof datos.repo === "string" ? datos.repo.trim() : "";
  const esSoloHw = Boolean(datos.soloHardware) || repoCrudo === "";
  let repo = "";
  let rama = "";

  if (!esSoloHw) {
    if (!repoValido(repoCrudo)) {
      return { ok: false, campo: "repo", error: "El repositorio debe tener formato owner/nombre (por ejemplo vanttec/usv_software)." };
    }
    repo = repoCrudo;
    const ramaCruda = typeof datos.rama === "string" ? datos.rama.trim() : "";
    rama = ramaCruda || "main";
    if (!ramaValida(rama)) {
      return { ok: false, campo: "rama", error: "La rama contiene caracteres no permitidos o está mal formada." };
    }
  }

  const kindCrudo = (datos.kind ?? datos.tipo ?? "generico")?.toString().trim().toLowerCase() ?? "generico";
  if (!ETIQUETA_TIPO.has(kindCrudo)) {
    return { ok: false, campo: "kind", error: "Selecciona un tipo de proyecto válido." };
  }

  const tagline = typeof datos.tagline === "string" ? datos.tagline.trim() : "";
  if (tagline.length > 100 || CONTROL.test(tagline)) {
    return { ok: false, campo: "tagline", error: "La frase corta no puede superar 100 caracteres ni incluir saltos de línea." };
  }

  const themeIn = datos.theme ?? {};
  const colores: Array<[keyof ThemeProyecto, string]> = [
    ["accent", THEME_POR_DEFECTO.accent],
    ["deep", THEME_POR_DEFECTO.deep],
    ["warm", THEME_POR_DEFECTO.warm],
  ];
  const theme: ThemeProyecto = { ...THEME_POR_DEFECTO };
  for (const [clave, defecto] of colores) {
    const valor = themeIn[clave] ?? defecto;
    const norm = normalizarHex(valor);
    if (!norm) {
      return { ok: false, campo: clave, error: `El ${ETIQUETA_COLOR[clave]} debe tener formato hexadecimal #RRGGBB.` };
    }
    theme[clave] = norm;
  }

  const disciplinas = normalizarDisciplinasLista(datos.disciplinas ?? []);
  if (esSoloHw && disciplinas.length === 0) {
    return {
      ok: false,
      campo: "disciplinas",
      error: "Un proyecto solo de hardware requiere marcar al menos una disciplina (Electrónica o Mecánica).",
    };
  }

  const editoresRes = parsearEditores(datos.editores ?? "");
  if (!editoresRes.ok) {
    return { ok: false, campo: "editores", error: editoresRes.error };
  }
  if (editoresRes.editores.length > MAX_EDITORES) {
    return { ok: false, campo: "editores", error: `No puedes añadir más de ${MAX_EDITORES} editores iniciales.` };
  }

  const estado: EstadoProyecto = datos.estado === "activo" ? "activo" : "borrador";

  return {
    ok: true,
    cuerpo: {
      id,
      nombre,
      resumen,
      repo,
      rama,
      soloHardware: esSoloHw,
      kind: kindCrudo,
      tagline,
      theme,
      disciplinas,
      editores: editoresRes.editores,
      estado,
    },
  };
}

/** Construye el cuerpo JSON para crear un proyecto mediante POST /api/admin/proyectos. */
export function cuerpoCrearProyecto(params: FormularioProyectoInput): Record<string, unknown> {
  const res = validarFormularioProyecto(params);
  if (!res.ok) throw new Error(res.error);
  return res.cuerpo;
}

/** Construye el cuerpo JSON para alternar el estado mediante PATCH /api/admin/proyectos. */
export function cuerpoEstadoProyecto(id: string, estado: EstadoProyecto): Record<string, unknown> {
  return { id: id.trim(), estado };
}

/** Construye el cuerpo JSON para publicar un proyecto mediante POST /api/admin/proyectos/publicar. */
export function cuerpoPublicarProyecto(id: string): Record<string, unknown> {
  return { proyecto: id.trim() };
}

/** Opciones estándar de fetch para escrituras same-origin sin caché. */
export function opcionesEscrituraProyecto(metodo: "POST" | "PATCH", cuerpo: unknown): RequestInit {
  return {
    method: metodo,
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
  };
}

/** Etiqueta legible del tipo (kind) de proyecto. */
export function etiquetaTipoProyecto(kind: unknown): string {
  const k = typeof kind === "string" ? kind.trim().toLowerCase() : "";
  return ETIQUETA_TIPO.get(k) ?? "Genérico";
}

/** Etiqueta legible del estado en registro. */
export function etiquetaEstadoProyecto(estado: unknown): string {
  if (estado === "papelera") return "En la papelera";
  return estado === "activo" ? "Activo" : "Borrador";
}

/** Etiqueta legible de una disciplina. */
export function etiquetaDisciplinaProyecto(disciplina: string): string {
  const d = disciplina.trim().toLowerCase();
  return ETIQUETA_DISCIPLINA[d] ?? (d ? d.charAt(0).toUpperCase() + d.slice(1) : "");
}

/** Propone identificador y nombre a partir del nombre del repositorio (owner/nombre); null si el repositorio no valida. */
export function sugerirDesdeRepo(repo: unknown): { id: string; nombre: string } | null {
  if (typeof repo !== "string") return null;
  const limpio = repo.trim();
  if (!repoValido(limpio)) return null;
  const base = limpio.slice(limpio.indexOf("/") + 1);

  let id = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/, "");
  if (!RE_PROYECTO_ID.test(id) || IDS_RESERVADOS.has(id)) id = "";

  const nombre = base
    .split(/[_.-]+/)
    .filter(Boolean)
    .map((palabra) => palabra.charAt(0).toUpperCase() + palabra.slice(1))
    .join(" ");

  return { id, nombre };
}

/** Clave del almacén donde se guarda el avance de un proyecto; null si el id no valida. */
export function claveAvance(id: unknown): string | null {
  return idProyectoValido(id) ? `${PREFIJO_AVANCE}${id as string}` : null;
}

function filtrarHechas(claves: readonly string[], hechas: readonly unknown[]): string[] {
  const vistas = new Set<string>();
  const salida: string[] = [];
  for (const c of claves) {
    if (!vistas.has(c) && hechas.includes(c)) {
      vistas.add(c);
      salida.push(c);
    }
  }
  return salida;
}

/** Lee los pasos hechos de un proyecto, en el orden de la checklist; ante cualquier fallo devuelve []. */
export function leerAvance(almacen: AlmacenAvance, id: unknown, claves: readonly string[]): string[] {
  const clave = claveAvance(id);
  if (!clave || !almacen) return [];
  try {
    const crudo = almacen.getItem(clave);
    if (typeof crudo !== "string" || crudo === "") return [];
    const parsed: unknown = JSON.parse(crudo);
    return Array.isArray(parsed) ? filtrarHechas(claves, parsed) : [];
  } catch {
    return [];
  }
}

/** Guarda los pasos hechos de un proyecto; sin pasos hechos quita la clave. Devuelve false si no se pudo guardar. */
export function guardarAvance(almacen: AlmacenAvance, id: unknown, hechas: readonly unknown[], claves: readonly string[]): boolean {
  const clave = claveAvance(id);
  if (!clave || !almacen) return false;
  try {
    const lista = filtrarHechas(claves, Array.isArray(hechas) ? hechas : []);
    if (lista.length === 0) almacen.removeItem(clave);
    else almacen.setItem(clave, JSON.stringify(lista));
    return true;
  } catch {
    return false;
  }
}

/** Quita el avance guardado de un proyecto y solo el suyo. */
export function borrarAvance(almacen: AlmacenAvance, id: unknown): boolean {
  const clave = claveAvance(id);
  if (!clave || !almacen) return false;
  try {
    almacen.removeItem(clave);
    return true;
  } catch {
    return false;
  }
}

/** Cuenta los pasos hechos que existen en la checklist y da el texto para el resumen. */
export function resumenAvance(claves: readonly string[], hechas: readonly unknown[]): { hechos: number; total: number; texto: string } {
  const total = new Set(claves).size;
  const hechos = filtrarHechas(claves, Array.isArray(hechas) ? hechas : []).length;
  return { hechos, total, texto: `${hechos} de ${total} pasos hechos` };
}

/** Genera la checklist de siguientes pasos y comandos exactos según si el proyecto tiene repositorio o es solo-hardware. */
export function checklistProyecto(proyecto: {
  id: string;
  nombre?: string | null;
  name?: string | null;
  repo?: string | null;
  rama?: string | null;
  branch?: string | null;
  soloHardware?: boolean;
  disciplinas?: string[] | Record<string, unknown>;
  estado?: string | null;
}): ChecklistProyecto {
  const id = typeof proyecto.id === "string" ? proyecto.id.trim() : "";
  const nombre = (proyecto.nombre ?? proyecto.name ?? id).toString().trim() || id;
  const repo = typeof proyecto.repo === "string" ? proyecto.repo.trim() : "";
  const rama = ((proyecto.rama ?? proyecto.branch ?? "main") || "main").toString().trim() || "main";
  const soloHardware = Boolean(proyecto.soloHardware) || !repo;
  const disciplinas = normalizarDisciplinasLista(proyecto.disciplinas);
  const activo = proyecto.estado === "activo";
  const enlaceAuditoria = id && idProyectoValido(id) ? { texto: `/${id}/auditoria/`, href: `/${id}/auditoria/` } : null;
  const enlaceAdmin = { texto: "/admin/", href: "/admin/" };
  // En un comando copiable solo entran datos validados; lo demás va como marcador.
  const idCmd = idProyectoValido(id) ? id : "<id>";
  const repoCmd = repoValido(repo) ? repo : "<owner/repo>";
  const ramaCmd = ramaValida(rama) ? rama : "<rama>";
  const guia = (ancla: string) => `${RUTA_GUIA}#${ancla}`;

  if (soloHardware) {
    const enlacesDisc =
      id && idProyectoValido(id)
        ? disciplinas.map((d) => ({ texto: `/${id}/${d}/`, href: `/${id}/${d}/` }))
        : [];
    const pasos: PasoChecklist[] = [
      {
        clave: "editores",
        guia: guia("editores"),
        titulo: "1. Confirmar editores de hardware",
        descripcion: "Verifica o asigna editores por disciplina en el panel de editores.",
        enlaces: [enlaceAdmin],
      },
      {
        clave: "paginas",
        guia: guia("notion"),
        titulo: "2. Redactar o importar páginas de hardware",
        descripcion:
          "Una vez publicado el proyecto, abre cada pestaña de disciplina para editar o importar páginas (o importa desde Notion con tools/importar-notion.mjs).",
        comando: `node tools/importar-notion.mjs --db <url> --zip ${idCmd}.zip`,
        ...(enlacesDisc.length > 0 ? { enlaces: enlacesDisc } : {}),
      },
      {
        clave: "publicar",
        guia: guia("publicar"),
        titulo: "3. Activar y pulsar Publicar",
        descripcion: activo
          ? "El proyecto está activo: pulsa «Publicar» en su tarjeta para generar la carátula y sus pestañas."
          : "Cambia el estado de Borrador a Activo en la lista de abajo y pulsa «Publicar».",
      },
      {
        clave: "auditoria",
        guia: guia("auditar"),
        titulo: "4. Revisar auditoría del proyecto",
        descripcion: "Tras el despliegue, comprueba el estado y cobertura del proyecto.",
        ...(enlaceAuditoria ? { enlaces: [enlaceAuditoria] } : {}),
      },
    ];
    return { id, nombre, soloHardware: true, repo: "", pasos };
  }

  const pasos: PasoChecklist[] = [
    {
      clave: "kit",
      guia: guia("kit"),
      titulo: "1. Instalar el kit de documentación en el repositorio",
      descripcion: `Clona el repositorio (${rama}) y ejecuta este comando para crear openwiki/, PROMPT-WIKI.md y el workflow de notificación.`,
      comando: `node tools/kit-proyecto.mjs ${repoCmd} --id ${idCmd}${ramaCmd === "main" ? "" : ` --rama ${ramaCmd}`}`,
    },
    {
      clave: "wiki",
      guia: guia("wiki"),
      titulo: "2. Generar la wiki local",
      descripcion: `En el clon local del repositorio, ejecuta /generar-wiki o sigue PROMPT-WIKI.md para generar openwiki/ y haz push a ${rama}.`,
      comando: "/generar-wiki",
    },
    {
      clave: "notion",
      guia: guia("notion"),
      titulo: "3. Importar páginas desde Notion (opcional)",
      descripcion: "Si el equipo tiene notas previas en Notion, impórtalas con tools/importar-notion.mjs.",
      comando: "node tools/importar-notion.mjs --pagina <url> --salida openwiki/importado",
    },
    {
      clave: "publicar",
      guia: guia("publicar"),
      titulo: "4. Activar y pulsar Publicar",
      descripcion: activo
        ? "El proyecto ya está activo: pulsa «Publicar» en su tarjeta para iniciar el despliegue."
        : "Cambia el estado del proyecto a Activo en la lista de abajo y pulsa «Publicar».",
    },
    {
      clave: "auditoria",
      guia: guia("auditar"),
      titulo: "5. Revisar auditoría y permisos",
      descripcion: "Al terminar el despliegue, comprueba la cobertura y afina los permisos por disciplina.",
      enlaces: [...(enlaceAuditoria ? [enlaceAuditoria] : []), enlaceAdmin],
    },
  ];
  return { id, nombre, soloHardware: false, repo, pasos };
}

/** Normaliza un proyecto guardado en D1 (proyectosRegistro) tolerando variantes de nombres de campo. */
export function normalizarProyectoRegistro(raw: unknown): ProyectoRegistro | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id.trim() : "";
  if (!id) return null;
  const repo = typeof r.repo === "string" ? r.repo.trim() : "";
  const ramaCruda = typeof r.rama === "string" ? r.rama.trim() : typeof r.branch === "string" ? r.branch.trim() : "";
  const soloHardware = Boolean(r.soloHardware ?? r.solo_hardware) || !repo;
  const nombre = (typeof r.nombre === "string" && r.nombre.trim()) || (typeof r.name === "string" && r.name.trim()) || id;
  const resumen = (typeof r.resumen === "string" && r.resumen.trim()) || (typeof r.summary === "string" && r.summary.trim()) || "";
  const editoresRaw = r.editores ?? r.editoresIniciales ?? r.editoresDocs ?? [];
  const editoresParsed = parsearEditores(Array.isArray(editoresRaw) || typeof editoresRaw === "string" ? editoresRaw : []);

  return {
    id,
    nombre,
    resumen,
    repo,
    rama: soloHardware ? "" : ramaCruda || "main",
    soloHardware,
    kind: normalizarTipo(r.kind ?? r.tipo),
    tagline: typeof r.tagline === "string" ? r.tagline.trim() : "",
    theme: normalizarTheme(r.theme),
    disciplinas: normalizarDisciplinasLista(r.disciplinas),
    editores: editoresParsed.ok ? editoresParsed.editores : [],
    estado: r.estado === "activo" ? "activo" : r.estado === "papelera" ? "papelera" : "borrador",
    creadoPor: typeof r.creadoPor === "string" ? r.creadoPor : typeof r.creado_por === "string" ? r.creado_por : null,
    creado: typeof r.creado === "string" || typeof r.creado === "number" ? r.creado : null,
    actualizado: typeof r.actualizado === "string" || typeof r.actualizado === "number" ? r.actualizado : null,
  };
}

/** Normaliza un proyecto estático de projects.json para mostrarlo como solo lectura. */
export function normalizarProyectoBase(raw: unknown): ProyectoBaseItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id.trim() : "";
  if (!id) return null;
  const repo = typeof r.repo === "string" ? r.repo.trim() : "";
  const rama = typeof r.branch === "string" ? r.branch.trim() : typeof r.rama === "string" ? r.rama.trim() : "";
  const soloHardware = Boolean(r.soloHardware) || !repo;
  return {
    id,
    nombre: (typeof r.name === "string" && r.name.trim()) || (typeof r.nombre === "string" && r.nombre.trim()) || id,
    resumen: (typeof r.summary === "string" && r.summary.trim()) || (typeof r.resumen === "string" && r.resumen.trim()) || "",
    repo,
    rama: soloHardware ? "" : rama || "main",
    soloHardware,
    kind: normalizarTipo(r.kind ?? r.tipo),
    disciplinas: normalizarDisciplinasLista(r.disciplinas),
  };
}

/** Normaliza la respuesta de GET /api/admin/proyectos separando registro D1 y projects.json solo lectura. */
export function normalizarRespuestaProyectos(data: unknown, proyectosBase: unknown[] = []): RespuestaProyectos | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;

  const crudoRegistro = Array.isArray(d.proyectosRegistro)
    ? d.proyectosRegistro
    : Array.isArray(d.registro)
      ? d.registro
      : [];
  const registro: ProyectoRegistro[] = [];
  const papelera: ProyectoRegistro[] = [];
  const idsRegistro = new Set<string>();
  for (const x of crudoRegistro) {
    const item = normalizarProyectoRegistro(x);
    if (item && !idsRegistro.has(item.id)) {
      idsRegistro.add(item.id);
      (item.estado === "papelera" ? papelera : registro).push(item);
    }
  }

  let fuenteBase: unknown[];
  if (Array.isArray(d.proyectosEstaticos)) {
    fuenteBase = d.proyectosEstaticos;
  } else if (Array.isArray(d.proyectosJson)) {
    fuenteBase = d.proyectosJson;
  } else if (Array.isArray(d.proyectosBase)) {
    fuenteBase = d.proyectosBase;
  } else if (Array.isArray(d.respaldo)) {
    fuenteBase = d.respaldo;
  } else if (Array.isArray(d.proyectos)) {
    fuenteBase = d.proyectos.filter((x) => {
      if (!x || typeof x !== "object" || Array.isArray(x)) return false;
      const item = x as Record<string, unknown>;
      if (item.origen === "d1") return false;
      if (item.estado === "borrador" || item.estado === "activo" || item.estado === "papelera") return false;
      return true;
    });
  } else {
    fuenteBase = proyectosBase;
  }

  const base: ProyectoBaseItem[] = [];
  const idsBase = new Set<string>();
  for (const x of fuenteBase) {
    const item = normalizarProyectoBase(x);
    if (item && !idsBase.has(item.id)) {
      idsBase.add(item.id);
      base.push(item);
    }
  }

  return {
    yo: typeof d.yo === "string" ? d.yo : null,
    registro,
    papelera,
    base,
  };
}

/** Traduce errores HTTP o de red en mensajes claros para la interfaz de proyectos. */
export function mensajeErrorProyectos(
  codigo: number | string,
  opts: { retryAfter?: string | number | null; servidor?: unknown; contexto?: "cargar" | "guardar" | "estado" | "borrar" | "publicar" } = {},
): string {
  const srv =
    typeof opts.servidor === "string" && opts.servidor.trim().length > 0 && opts.servidor.trim().length <= 200
      ? opts.servidor.trim()
      : null;

  switch (codigo) {
    case 502:
      return srv ?? "No se pudo comunicar con GitHub; intenta de nuevo en unos minutos.";
    case 503:
      return srv ?? "La gestión de proyectos no está configurada en este entorno.";
    case "red":
      return "No se pudo conectar con el servidor. Comprueba tu conexión o si estás en local.";
    case "timeout":
      return "La petición tardó demasiado; intenta de nuevo.";
    case 401:
      return "Tu sesión no es válida o caducó: inicia sesión de nuevo para continuar.";
    case 403:
      if (opts.contexto === "publicar") return srv ?? "Solo los editores del proyecto pueden publicarlo.";
      return "Solo quienes administran el portal pueden gestionar proyectos.";
    case 404:
      return "El proyecto no existe o fue eliminado.";
    case 409:
      return srv ?? "Ya existe un proyecto con ese identificador.";
    case 415:
      return "No se pudo enviar la solicitud en el formato esperado.";
    case 422:
    case 400:
      return srv ?? "Revisa los datos del proyecto e intenta de nuevo.";
    case 429: {
      const n = Number(opts.retryAfter);
      const s = opts.retryAfter != null && opts.retryAfter !== "" && Number.isFinite(n) && n > 0 ? Math.ceil(n) : 60;
      return `Demasiadas peticiones seguidas: espera ${s} s e inténtalo de nuevo.`;
    }
    default:
      return "Algo falló en el servidor; intenta de nuevo en unos minutos.";
  }
}
