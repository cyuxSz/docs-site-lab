// Secciones del tablero de Electrónica y Mecánica. Las usan el Worker (qué se puede guardar) y la página (cómo se agrupa).
// `slugs`: las páginas de las plantillas, que caen en su sección mientras nadie elija otra.
export type SeccionHw = { id: string; titulo: string; slugs: string[] };
type Pagina = { slug: string; seccion?: string };

export const OTRAS: SeccionHw = { id: "otras", titulo: "Otras páginas", slugs: [] };

const electronica: SeccionHw[] = [
  { id: "circuitos", titulo: "Circuitos y placas", slugs: ["arquitectura", "esquematicos", "pcb"] },
  { id: "potencia", titulo: "Potencia y conexiones", slugs: ["potencia", "cableado", "pinout", "sensores-actuadores"] },
  { id: "pruebas", titulo: "Materiales y pruebas", slugs: ["bom", "pruebas", "problemas"] },
];
const mecanica: SeccionHw[] = [
  { id: "estructura", titulo: "Estructura y montaje", slugs: ["ensamble", "subensambles", "montaje"] },
  { id: "piezas", titulo: "Piezas y materiales", slugs: ["piezas-planos", "materiales", "bom"] },
  { id: "sellado", titulo: "Sellado y mantenimiento", slugs: ["sellado", "hidrodinamica", "mantenimiento"] },
];

export function seccionesDe(disciplina: string): SeccionHw[] {
  return [...(disciplina === "electronica" ? electronica : mecanica), OTRAS];
}

export function esSeccion(disciplina: string, id: unknown): id is string {
  return typeof id === "string" && seccionesDe(disciplina).some((s) => s.id === id);
}

/** Sección en la que sale una página: la elegida, la de su plantilla o «Otras páginas». */
export function seccionDePagina(disciplina: string, { slug, seccion }: Pagina): string {
  if (esSeccion(disciplina, seccion)) return seccion;
  return seccionesDe(disciplina).find((s) => s.slugs.includes(slug))?.id ?? OTRAS.id;
}
