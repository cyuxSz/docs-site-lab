// Tutorial «Crea y edita tu primera página» de Electrónica y Mecánica. Usa el formato y el motor de los mini tutoriales
// (tools/rutas.mjs y TutorialPasos): aquí solo se rellenan el área y la página de cada proyecto. Lo trae el portal, así que
// también lo tienen los proyectos sin repositorio.
import { pageRoute, parseTutorial } from "../../tools/rutas.mjs";
import type { Tutorial } from "./tutoriales.ts";
import type { ProjectData } from "./data.ts";

const ARCHIVO = "rutas/editar-paginas.md";
const PRIMERA: Record<string, string> = { electronica: "arquitectura", mecanica: "ensamble" };

// null si el proyecto no tiene esas áreas o si su wiki ya trae una página en esa misma dirección (gana la de la wiki): vale
// tanto rutas/editar-paginas.md como rutas/editar-paginas/index.md.
export function tutorialEditar(p: Pick<ProjectData, "id" | "disciplinas" | "pageList">, md: string): Tutorial | null {
  const area = Object.keys(PRIMERA).find((d) => p.disciplinas && Object.hasOwn(p.disciplinas, d));
  if (!area || (p.pageList ?? []).some((x) => pageRoute(p.id, x.path) === pageRoute(p.id, ARCHIVO))) return null;
  const texto = md.replace(/\r\n/g, "\n").replaceAll("{area}", area).replaceAll("{pagina}", PRIMERA[area]);
  const m = /^---\n([\s\S]*?)\n---\n/.exec(texto);
  const meta = Object.fromEntries((m?.[1] ?? "").split("\n").map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1).trim()]));
  const cuerpo = texto.slice(m?.[0].length ?? 0);
  return parseTutorial(cuerpo, { project: p.id, pages: [], from: ARCHIVO, meta: { ...meta, disciplina: area }, disciplinas: [area] }).tutorial as Tutorial | null;
}
