// Catálogo único de lo que se puede insertar en una página de hardware. Lo usan el botón «Insertar» y el menú «/» del
// editor visual: mismos nombres y misma acción. Sin DOM.
export type ClaseInsercion =
  | "bloque" // Markdown fijo que entra en el cursor
  | "archivo" // abre el selector de archivos
  | "dialogo"; // abre un diálogo del portal

export interface Insercion {
  id: string;
  etiqueta: string;
  clase: ClaseInsercion;
  md?: string;
  // Ítem propio de Crepe que ya lo hace en el menú «/» (convierte el bloque actual): ahí no se añade otra vez.
  deCrepe?: boolean;
}

export const EJEMPLO_FLUJO = "Sensor -> Jetson: datos\nJetson -> Motores, Luces";

export const CATALOGO_INSERTAR = [
  { id: "texto", etiqueta: "Párrafo", clase: "bloque", md: "Escribe aquí.\n", deCrepe: true },
  { id: "titulo", etiqueta: "Título", clase: "bloque", md: "## Título\n", deCrepe: true },
  { id: "lista", etiqueta: "Lista", clase: "bloque", md: "- Primer punto\n- Segundo punto\n", deCrepe: true },
  { id: "tabla", etiqueta: "Tabla", clase: "bloque", md: "| Columna 1 | Columna 2 | Columna 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n", deCrepe: true },
  { id: "imagen", etiqueta: "Imagen", clase: "archivo" },
  { id: "pdf", etiqueta: "PDF", clase: "archivo" },
  { id: "kicad", etiqueta: "Esquemático o PCB de KiCad", clase: "archivo" },
  { id: "modelo", etiqueta: "Modelo 3D (STL o GLB)", clase: "archivo" },
  { id: "bom", etiqueta: "Lista de materiales (CSV)", clase: "archivo" },
  { id: "adjuntar", etiqueta: "Adjuntar archivos", clase: "archivo" },
  { id: "diagrama", etiqueta: "Diagrama", clase: "dialogo" },
  { id: "flujo", etiqueta: "Diagrama de flujo", clase: "bloque", md: `\`\`\`flujo\n${EJEMPLO_FLUJO}\n\`\`\`\n`, deCrepe: true },
  { id: "mermaid", etiqueta: "Diagrama Mermaid", clase: "dialogo", deCrepe: true },
  { id: "enlace", etiqueta: "Enlace a otra página", clase: "dialogo" },
] as const satisfies readonly Insercion[];

// Botón de cada acción en el menú «Insertar» de la página.
export const selectorInsercion = (id: string): string => (id === "adjuntar" ? "[data-hw-adjuntar]" : `[data-hw-insertar-${id}]`);
export type IdInsercion = (typeof CATALOGO_INSERTAR)[number]["id"];
export const etiquetaInsercion = (id: IdInsercion): string => CATALOGO_INSERTAR.find((x) => x.id === id)!.etiqueta;
