// Datos que deja tools/fetch.mjs en .content/ (solo en build).
import { readFileSync } from "node:fs";
import type { PanoramaCaja } from "./panorama";
import type { RamaCodigo } from "./ramas.ts";
import type { Ruta } from "./rutas";
import type { Tutorial } from "./tutoriales.ts";
import { sugerenciasBusqueda } from "./lectura.ts";
import { join } from "node:path";

const CONTENT = join(process.cwd(), ".content");

export interface Commit {
  sha: string;
  corto: string;
  fecha: string;
  autor: string;
  mensaje: string;
  url: string;
  diff: string;
}

export interface CitaCambiada {
  archivo: string;
  inicio: number;
  fin: number;
  texto: string;
  motivo: string;
}
export interface RevisionPagina {
  cambiadas: CitaCambiada[];
  sinComprobar: number;
}

export interface PageInfo {
  path: string;
  route: string;
  title: string;
  description: string;
  type: string;
  owner: string;
  claims: number;
  updated: string | null;
  author: string | null;
  commit?: string | null;
  historial?: Commit[];
  // Estado de auditoría (tools/auditoria.mjs); ausente si la página no lo declara.
  estado?: string;
  // Citas cuyo código cambió y citas que no se pudieron comprobar (tools/revision-citas.mjs).
  revision?: RevisionPagina;
}

export interface RosNode {
  id: string;
  label: string;
  category: "ros2_node" | "ros2_topic" | "ros2_service" | "ros2_action" | "hardware";
  package?: string;
  layer?: string;
  status?: "en_uso" | "legado" | "sin_uso" | "roto" | "externo";
  file?: string;
  line?: number | null;
  ros_name?: string;
  types?: string[];
  configs: string[];
  launches?: string[];
  plan?: boolean;
}

export interface RosEdge {
  source: string;
  target: string;
  label: string | null;
  kind: string;
  file: string;
  line: number | null;
}

export interface RosGraph {
  configs: { id: string; label: string; launch: string; legado?: boolean }[];
  launches: { path: string; config: string | null; nodes: string[]; broken: { node: string; line: number }[] }[];
  nodes: RosNode[];
  edges: RosEdge[];
}

export interface ProjectSummary {
  id: string;
  name: string;
  summary: string;
  repo?: string;
  branch?: string;
  soloHardware?: boolean;
  note?: string;
  // Carátula: descripción propia (si falta, se usa summary).
  descripcionCaratula?: string;
  resumenInicio?: string;
  // Documentación de hardware por disciplina (API /api/hardware): plantilla inicial y logins que pueden editar.
  disciplinas?: Record<string, { plantilla: string; editores: string[] }>;
  // Página de hardware de cada nodo hw:* del grafo ("hw:zed": "electronica/sensores-actuadores"); el build la valida.
  hwPaginas?: Record<string, string>;
  // Aviso opcional arriba de /<id>/novedades/.
  novedadesNota?: string;
  // Portada y colores del proyecto (como cada vehículo en vanttec.com). image: ruta en public/; sin ella se dibuja
  // una ilustración según kind.
  tagline?: string;
  kind?: "submarino" | string;
  image?: string;
  theme?: ProjectTheme;
  // Recorrido guiado del grafo (diseño A): ids de ros.json en orden, con una frase cada uno.
  tour?: { node: string; text: string }[];
  // Recorrido propio por sección (id de capa): opcional, si falta se genera solo.
  panorama?: PanoramaCaja[];
  secciones?: Record<string, { tour?: { node: string; text: string }[] }>;
  // Por configuración (id): recorrido propio y enlace interno (p. ej. a las discrepancias del sistema anterior).
  configs?: Record<string, { tour?: { node: string; text: string }[]; enlace?: string }>;
  repoUrl?: string;
  sha?: string;
  pages?: number;
  claims?: number;
  // false: el repo no trae un claims.json válido y no se puede comprobar si cambió el código citado.
  citasRegistradas?: boolean;
  diagrams?: number;
  rosNodes?: number;
  updated?: string | null;
  error?: boolean;
  empty?: boolean;
  causa?: string;
  ramas?: string[];
  ramasCodigo?: RamaCodigo[];
}

export interface ProjectData extends ProjectSummary {
  lastUpdate: { date?: string; commit?: string } | null;
  // Vista previa de las citas al código: líneas ya extraídas en el build (tools/citas.mjs), por clave "archivo#La-Lb".
  citas?: Record<string, { start: number; end: number; lines: string[]; truncated: boolean }>;
  pageList: PageInfo[];
  diagramList: { file: string; title: string; kb: number }[];
  links: { source: string; target: string }[];
  ros: RosGraph | null;
  rosPorRama?: Record<string, RosGraph>;
  // Rutas de lectura por rol (tools/rutas.mjs); solo está si openwiki/rutas.md trae pasos válidos.
  rutas?: Ruta[];
  tutoriales?: Tutorial[];
}

export interface ProjectTheme {
  accent: string;
  deep: string;
  warm: string;
}

const read = (p: string) => JSON.parse(readFileSync(join(CONTENT, p), "utf8"));

export function portal(): { builtAt: string; alerts: { level: string; text: string }[]; projects: ProjectSummary[] } {
  return read("projects.json");
}

export const builtProjects = () => portal().projects.filter((p) => !p.error && !p.empty);

export function project(id: string): ProjectData {
  return read(join("data", `${id}.json`));
}

export const fmtDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString("es-MX", { dateStyle: "medium", timeZone: "America/Monterrey" }) : "—";

// Secciones de la wiki por carpeta, en el orden en que conviene leerlas.
const SECTIONS: [string, string][] = [
  ["", "Empezar"],
  ["architecture", "Arquitectura"],
  ["packages", "Paquetes"],
  ["operations", "Operación"],
  ["discrepancias", "Discrepancias (a revisar)"],
];

export function sections(pages: PageInfo[]) {
  const visible = pages.filter((p) => p.type !== "meta");
  const groups = new Map<string, { id: string; label: string; pages: PageInfo[] }>();
  for (const [dir, label] of SECTIONS) groups.set(dir, { id: dir || "raiz", label, pages: [] });
  for (const p of visible) {
    const dir = p.path.includes("/") ? p.path.split("/")[0] : "";
    if (!groups.has(dir)) groups.set(dir, { id: dir || "raiz", label: visible.find((x) => x.type === "index" && x.path === `${dir}/index.md`)?.title ?? dir, pages: [] });
    groups.get(dir)!.pages.push(p);
  }
  for (const g of groups.values()) g.pages.sort((a, b) => Number(b.type === "index") - Number(a.type === "index") || a.title.localeCompare(b.title, "es"));
  return [...groups.values()].filter((g) => g.pages.length);
}

export const STATUS_LABEL: Record<string, string> = {
  en_uso: "En uso",
  legado: "Legado",
  sin_uso: "Sin uso",
  roto: "Roto",
  externo: "Externo",
};

// Variables CSS con los colores de un proyecto (las usan Base.astro, las tarjetas de la portada y el grafo).
export const themeStyle = (t?: ProjectTheme) => (t ? `--p-accent:${t.accent};--p-deep:${t.deep};--p-warm:${t.warm}` : undefined);

// Lo que necesitan la barra de pestañas y los colores del proyecto en Base.astro.
const ETIQUETA_DISCIPLINA: Record<string, string> = { electronica: "Electrónica", mecanica: "Mecánica" };
const ORDEN_DISCIPLINAS = ["electronica", "mecanica"];

// Pestañas de hardware de un proyecto: solo las disciplinas configuradas, en orden fijo; nunca editores ni plantilla.
function disciplinasNav(p: ProjectData): { id: string; etiqueta: string; href: string }[] {
  const ids = Object.keys(p.disciplinas ?? {});
  const orden = [...ORDEN_DISCIPLINAS.filter((d) => ids.includes(d)), ...ids.filter((d) => !ORDEN_DISCIPLINAS.includes(d))];
  return orden.map((id) => ({ id, etiqueta: ETIQUETA_DISCIPLINA[id] ?? id.charAt(0).toUpperCase() + id.slice(1), href: `/${p.id}/${id}/` }));
}

export function projectNav(p: ProjectData) {
  const pageList = p.pageList ?? [];
  const diagramList = p.diagramList ?? [];
  const first = pageList.find((x) => x.path === "quickstart.md") ?? pageList.find((x) => x.type !== "index" && x.type !== "meta");
  return { id: p.id, name: p.name, theme: p.theme, wiki: first?.route, diagrams: diagramList.length > 0, software: Boolean(p.repo), repoUrl: p.repoUrl, sugerencias: sugerenciasBusqueda(p.pageList), disciplinas: disciplinasNav(p) };
}

// Descripción corta de cada tarjeta de la carátula.
const DESCRIPCION_CARATULA: Record<string, string> = {
  software: "Wiki, grafo ROS, paquetes y diagramas del código.",
  electronica: "Arquitectura eléctrica, PCB y conexiones.",
  mecanica: "Ensamble, piezas y planos del vehículo.",
};

// Tarjetas de /<id>/: Software (si tiene repositorio) y las disciplinas declaradas, en orden fijo. Nunca editores ni plantilla.
export function tarjetasCaratula(
  p: Pick<ProjectSummary, "id" | "disciplinas" | "repo" | "soloHardware">,
): { id: string; titulo: string; href: string; descripcion: string }[] {
  const ids = Object.keys(p.disciplinas ?? {});
  const orden = [...ORDEN_DISCIPLINAS.filter((d) => ids.includes(d)), ...ids.filter((d) => !ORDEN_DISCIPLINAS.includes(d))];
  const tarjetas = orden.map((id) => {
    const titulo = ETIQUETA_DISCIPLINA[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
    return { id, titulo, href: `/${p.id}/${id}/`, descripcion: DESCRIPCION_CARATULA[id] ?? `Documentación de ${titulo.toLowerCase()}.` };
  });
  if (p.soloHardware || p.repo === "") return tarjetas;
  return [{ id: "software", titulo: "Software", href: `/${p.id}/software/`, descripcion: DESCRIPCION_CARATULA.software }, ...tarjetas];
}

// Todos los proyectos abren la carátula común; dentro, cada área tiene su destino.
export const entradaProyecto = (p: Pick<ProjectSummary, "id">) => `/${p.id}/`;

export type RecursoSoftware = "acerca" | "diagramas" | "paquetes" | "discrepancias";

// Una sola decisión para generar los recursos y resolver sus posibles colisiones con la wiki.
export function recursosSoftware(p: Pick<ProjectData, "id" | "repo" | "pageList" | "diagramList">): RecursoSoftware[] {
  if (p.id !== "uuv" || !p.repo) return [];
  const grupos = sections(p.pageList);
  const recursos: RecursoSoftware[] = ["acerca"];
  if (p.diagramList.length) recursos.push("diagramas");
  if (grupos.some((g) => g.id === "packages")) recursos.push("paquetes");
  if (grupos.some((g) => g.id === "discrepancias" && g.pages.length > 1)) recursos.push("discrepancias");
  return recursos;
}

// Una ruta de la wiki solo cede a una página fija, un recurso que se genera o una disciplina.
const SLUGS_FIJOS = ["software", "editor-bloques", "grafo", "limpieza", "novedades", "comentarios", "auditoria", "img"];
// img/ entero: /<id>/img/... es la carpeta de imágenes y el Worker le aplica la CSP sandbox sin distinguir mayúsculas.
export const slugReservado = (slug: string, disciplinas: string[] = [], recursos: RecursoSoftware[] = []) =>
  SLUGS_FIJOS.includes(slug) || disciplinas.includes(slug) || /^img(\/|$)/i.test(slug) ||
  recursos.some((recurso) => slug === `software/${recurso}`);

// Nombre corto para el título de la carátula: «UUV · uuv_software» -> «UUV»; sin « · », el nombre entero.
export const nombreCorto = (name: string) => name.split(" · ")[0];

// Repositorio al que pertenece el proyecto: la parte tras « · » del nombre, o null si no la hay.
export const nombreRepo = (name: string) => (name.includes(" · ") ? name.split(" · ").slice(1).join(" · ").trim() || null : null);

