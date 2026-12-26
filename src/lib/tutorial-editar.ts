// Tutorial «Crea y edita tu primera página» de Electrónica y Mecánica. Usa el formato y el motor de los mini tutoriales
// (tools/rutas.mjs y TutorialPasos): aquí solo se rellenan el área y la página de cada proyecto. Lo trae el portal, así que
// también lo tienen los proyectos sin repositorio.
import { pageRoute, parseTutorial } from "../../tools/rutas.mjs";
import type { Tutorial } from "./tutoriales.ts";
import type { ProjectData } from "./data.ts";

const ID = "editar-paginas";
const PRIMERA: Record<string, string> = { electronica: "arquitectura", mecanica: "ensamble" };

type Proyecto = Pick<ProjectData, "id" | "disciplinas" | "pageList">;
const areasDe = (p: Proyecto) => Object.keys(PRIMERA).filter((d) => p.disciplinas && Object.hasOwn(p.disciplinas, d));

// Uno por área: los permisos de Electrónica y Mecánica son independientes, así que cada tutorial se queda en la suya.
export function tutorialesEditar(p: Proyecto, md: string): Tutorial[] {
  return areasDe(p).flatMap((area) => tutorialEditar(p, md, area) ?? []);
}

// La primera área del proyecto conserva la ruta corta; la otra lleva su nombre al final.
// null si el proyecto no tiene esa área o si su wiki ya trae una página en esa misma dirección (gana la de la wiki): vale tanto
// rutas/editar-paginas.md como rutas/editar-paginas/index.md.
export function tutorialEditar(p: Proyecto, md: string, area: string = areasDe(p)[0]): Tutorial | null {
  const areas = areasDe(p);
  if (!areas.includes(area)) return null;
  const archivo = `rutas/${ID}${area === areas[0] ? "" : `-${area}`}.md`;
  const ocupadas = [`rutas/${ID}.md`, archivo].map((r) => pageRoute(p.id, r));
  if ((p.pageList ?? []).some((x) => ocupadas.includes(pageRoute(p.id, x.path)))) return null;
  const texto = md.replace(/\r\n/g, "\n").replaceAll("{area}", area).replaceAll("{pagina}", PRIMERA[area]);
  const m = /^---\n([\s\S]*?)\n---\n/.exec(texto);
  const meta = Object.fromEntries((m?.[1] ?? "").split("\n").map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1).trim()]));
  const cuerpo = texto.slice(m?.[0].length ?? 0);
  return parseTutorial(cuerpo, { project: p.id, pages: [], from: archivo, meta: { ...meta, disciplina: area }, disciplinas: [area] }).tutorial as Tutorial | null;
}
