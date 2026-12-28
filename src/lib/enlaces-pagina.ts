// Lógica pura para derivar los enlaces entrantes y salientes de una página de la wiki
// a partir del grafo real de enlaces Markdown generado en el build.

export const TEXTO_SIN_ENTRANTES = "Ninguna página enlaza aquí todavía.";

export interface PaginaRef {
  path: string;
  route: string;
  title: string;
  type?: string;
}

export interface EnlacePagina {
  source: string;
  target: string;
}

export interface SeccionPaginas {
  label: string;
  pages: { path: string }[];
}

export interface ElementoEnlace {
  route: string;
  title: string;
  seccion: string;
}

/** Encabezado en oración con conteo para cada bloque de enlaces. */
export function encabezadoEnlaces(tipo: "entrantes" | "salientes", n: number): string {
  return tipo === "entrantes" ? `Enlazan aquí (${n})` : `Esta página enlaza a (${n})`;
}

/** Calcula páginas entrantes y salientes válidas, deduplicadas y ordenadas alfabéticamente en español. */
export function enlacesDePagina(
  links: EnlacePagina[] | undefined,
  pages: PaginaRef[],
  path: string,
  secciones: SeccionPaginas[] = [],
): { entrantes: ElementoEnlace[]; salientes: ElementoEnlace[] } {
  if (!Array.isArray(links) || !links.length) return { entrantes: [], salientes: [] };

  const porPath = new Map<string, PaginaRef>();
  for (const p of pages) {
    if (p.type !== "meta") porPath.set(p.path, p);
  }

  const seccionDe = new Map<string, string>();
  for (const sec of secciones) {
    for (const p of sec.pages) {
      if (!seccionDe.has(p.path)) seccionDe.set(p.path, sec.label);
    }
  }

  const entrantesSet = new Set<string>();
  const salientesSet = new Set<string>();
  for (const enlace of links) {
    if (!enlace) continue;
    if (enlace.target === path && enlace.source !== path && porPath.has(enlace.source)) {
      entrantesSet.add(enlace.source);
    }
    if (enlace.source === path && enlace.target !== path && porPath.has(enlace.target)) {
      salientesSet.add(enlace.target);
    }
  }

  const aElemento = (pPath: string): ElementoEnlace => {
    const pagina = porPath.get(pPath)!;
    const sec = seccionDe.get(pPath) ?? "";
    return {
      route: pagina.route,
      title: pagina.title,
      seccion: sec === pagina.title ? "" : sec,
    };
  };

  const ordenar = (a: ElementoEnlace, b: ElementoEnlace) => a.title.localeCompare(b.title, "es");

  return {
    entrantes: [...entrantesSet].map(aElemento).sort(ordenar),
    salientes: [...salientesSet].map(aElemento).sort(ordenar),
  };
}
