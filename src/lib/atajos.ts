// Atajos globales de teclado. Puro: el script del navegador traduce el evento y navega.
export const VENTANA_ATAJO = 1500;
export type Accion = "wiki" | "grafo" | "novedades" | "ayuda" | "izquierda" | "derecha" | "enfoque";
export interface Tecla {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey?: boolean;
  // AltGr (en Windows con teclado español llega como Ctrl+Alt): vale para [ y ].
  altGraph?: boolean;
  escribiendo: boolean;
  dialogoAbierto: boolean;
  // La ayuda (dialog#atajos) es el diálogo abierto: «?» la cierra.
  ayudaAbierta?: boolean;
  t: number;
  repetida?: boolean;
}

const SEGUNDA: Record<string, Accion> = { w: "wiki", g: "grafo", n: "novedades" };

// `pendiente` es el instante en que se pulsó "g" (o null).
export function atajo(pendiente: number | null, k: Tecla): { accion: Accion | null; pendiente: number | null } {
  const nada = { accion: null, pendiente: null };
  if (k.escribiendo) return nada;
  if (k.dialogoAbierto) {
    if (k.ayudaAbierta && !k.repetida && !k.altGraph && !k.ctrlKey && !k.metaKey && !k.altKey && k.key === "?") return { accion: "ayuda", pendiente: null };
    return nada;
  }
  if (k.repetida) return { accion: null, pendiente };
  const key = (k.key ?? "").toLowerCase();
  if (k.altGraph) {
    if (k.metaKey) return nada;
    if (k.key === "[") return { accion: "izquierda", pendiente: null };
    if (k.key === "]") return { accion: "derecha", pendiente: null };
    return nada;
  }
  if (k.ctrlKey || k.metaKey || k.altKey) return nada;
  if (k.key === "[") return { accion: "izquierda", pendiente: null };
  if (k.key === "]") return { accion: "derecha", pendiente: null };
  if (key === "f") return { accion: "enfoque", pendiente: null };
  if (pendiente !== null && k.t - pendiente < VENTANA_ATAJO && SEGUNDA[key]) return { accion: SEGUNDA[key], pendiente: null };
  if (key === "g") return { accion: null, pendiente: k.t };
  if (k.key === "?") return { accion: "ayuda", pendiente: null };
  return nada;
}

// Origen real del evento (atraviesa shadow DOM): true si es un campo donde se escribe.
export function escribiendoEn(e: { target?: unknown; composedPath?: () => unknown[] }): boolean {
  const origen = (typeof e.composedPath === "function" ? e.composedPath()[0] : undefined) ?? e.target;
  const el = origen as { closest?: (s: string) => unknown } | null | undefined;
  return typeof el?.closest === "function" && Boolean(el.closest('input, textarea, select, [contenteditable]:not([contenteditable="false" i]), [role="textbox"], [role="searchbox"], [role="combobox"]'));
}

// true si el foco está dentro de un componente con shadow DOM (visores como KiCad): ahí «?» no debe abrir la ayuda.
// Con shadow root cerrado composedPath no llega dentro: se usa el anfitrión (custom element o con shadowRoot) como elemento activo del documento.
export function enComponente(e: { target?: unknown; composedPath?: () => unknown[] }): boolean {
  type Nodo = { getRootNode?: () => unknown; shadowRoot?: unknown; localName?: string; ownerDocument?: { activeElement?: unknown } | null; activeElement?: unknown };
  const origen = ((typeof e.composedPath === "function" ? e.composedPath()[0] : undefined) ?? e.target) as Nodo | null | undefined;
  if (!origen || typeof origen !== "object") return false;
  const esAnfitrion = (n: unknown) => {
    const el = n as Nodo | null | undefined;
    return Boolean(el && typeof el === "object" && (el.shadowRoot || (typeof el.localName === "string" && el.localName.includes("-"))));
  };
  const raiz = typeof origen.getRootNode === "function" ? (origen.getRootNode() as { host?: unknown } | null) : null;
  if (raiz && raiz.host) return true;
  if (esAnfitrion(origen)) return true;
  const activo = (origen.ownerDocument ?? origen)?.activeElement;
  return esAnfitrion(activo);
}

export interface RutasAtajos {
  wiki?: string;
  grafo?: string;
  novedades?: string;
}

export function destino(accion: Accion | null, rutas: RutasAtajos): string | null {
  if (accion === "wiki" || accion === "grafo" || accion === "novedades") return rutas[accion] || null;
  return null;
}

/**
 * Rutas de navegación rápida disponibles para un proyecto.
 * Sin software no incluye grafo ni novedades, y sin proyecto no devuelve rutas.
 */
export function rutasAtajos(project?: { id: string; wiki?: string; software?: boolean }): RutasAtajos {
  if (!project) return {};
  if (project.software === false) return project.wiki ? { wiki: project.wiki } : {};
  return {
    wiki: project.wiki,
    grafo: `/${project.id}/grafo/`,
    novedades: `/${project.id}/novedades/`,
  };
}

export interface AtajoInfo {
  teclas: string[];
  descripcion: string;
  accion?: Accion;
}

export const ATAJOS: AtajoInfo[] = [
  { teclas: ["g", "w"], descripcion: "Ir a la wiki", accion: "wiki" },
  { teclas: ["g", "g"], descripcion: "Ir al grafo", accion: "grafo" },
  { teclas: ["g", "n"], descripcion: "Ir a novedades", accion: "novedades" },
  { teclas: ["?"], descripcion: "Mostrar u ocultar esta ayuda" },
  { teclas: ["["], descripcion: "Mostrar u ocultar la navegación" },
  { teclas: ["]"], descripcion: "Mostrar u ocultar el índice o los datos de la página" },
  { teclas: ["f"], descripcion: "Modo lectura (enfoque: oculta las barras laterales). En la wiki también oculta el riel y se recuerda al recargar." },
  { teclas: ["Ctrl", "K"], descripcion: "Buscar en la documentación" },
  { teclas: ["/"], descripcion: "Buscar en la documentación" },
];

/**
 * Filtra `ATAJOS` para mostrar solo los atajos globales y los de navegación cuya ruta existe.
 */
export function atajosVisibles(rutas: RutasAtajos = {}): AtajoInfo[] {
  return ATAJOS.filter((a) => !a.accion || Boolean(destino(a.accion, rutas)));
}
