// Lógica pura del riel lateral, datos de cuenta en Ajustes y selector de filtro visual.
// Sin enums ni sintaxis no borrable: los tests de Node importan este archivo directamente.

export interface ProyectoRiel {
  id: string;
  name?: string;
  software?: boolean;
  disciplinas?: { id: string; etiqueta: string; href: string }[];
}

export interface ItemRiel {
  id: string;
  etiqueta: string;
  href: string;
  actual: boolean;
}

export function itemsRiel(project: ProyectoRiel | undefined, current: string | undefined, pathname: string): ItemRiel[] {
  if (!project) {
    return [{ id: "inicio", etiqueta: "Inicio", href: "/", actual: pathname === "/" }];
  }
  const panel = project.name?.split(" · ")[0].trim() || project.id.toUpperCase();
  const items: ItemRiel[] = [
    { id: "inicio", etiqueta: "Inicio", href: "/", actual: pathname === "/" },
    { id: "panel", etiqueta: `Panel ${panel}`, href: `/${project.id}/`, actual: current === "caratula" },
  ];
  if (project.software !== false) {
    items.push({
      id: "software",
      etiqueta: "Software",
      href: `/${project.id}/software/`,
      actual: current === "resumen" || current === "wiki" || current === "grafo",
    });
  }
  for (const d of project.disciplinas ?? []) {
    items.push({ id: d.id, etiqueta: d.etiqueta, href: d.href, actual: current === d.id });
  }
  return items;
}

export interface Cuenta {
  nombre: string;
  rol: "Administrador" | "Miembro";
  iniciales: string;
}

export function cuentaDe(me: unknown): Cuenta | null {
  if (!me || typeof me !== "object") return null;
  const { login, admin } = me as { login?: unknown; admin?: unknown };
  if (typeof login !== "string" || login.length === 0) return null;
  return {
    nombre: `@${login}`,
    rol: admin === true ? "Administrador" : "Miembro",
    iniciales: login.slice(0, 2).toUpperCase(),
  };
}

type DocLike = { querySelector(sel: string): Element | null } | null | undefined;

export function pintarCuenta(doc: DocLike, me: unknown): void {
  try {
    if (!doc || typeof doc.querySelector !== "function") return;
    const cuenta = cuentaDe(me);
    const ini = doc.querySelector("[data-cuenta-iniciales]");
    if (ini) ini.textContent = cuenta ? cuenta.iniciales : "";
    const rol = doc.querySelector("[data-cuenta-rol]");
    if (rol) rol.textContent = cuenta ? cuenta.rol : "";
  } catch {}
}

export const CLAVE_FX = "vt:fx";

export const FILTROS = [
  { valor: "", etiqueta: "Ninguno" },
  { valor: "duotono", etiqueta: "Duotono" },
  { valor: "lidar", etiqueta: "Nube LiDAR" },
  { valor: "crt", etiqueta: "CRT" },
  { valor: "trama", etiqueta: "Trama" },
  { valor: "pixel", etiqueta: "Pixel" },
  { valor: "aberracion", etiqueta: "Aberración" },
] as const;

const VALORES_FX = new Set<string>(FILTROS.map((f) => f.valor).filter(Boolean));

export function filtroValido(v: unknown): string {
  return typeof v === "string" && VALORES_FX.has(v) ? v : "";
}

type AlmacenLike = { getItem?(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
type DocFx = {
  documentElement?: { dataset?: Record<string, string | undefined>; removeAttribute?(a: string): void };
  querySelector(sel: string): Element | null;
} | null | undefined;

function conectarSelectDataset(
  doc: DocFx,
  {
    selector,
    datasetKey,
    attrName,
    storageKey,
    validos,
  }: {
    selector: string;
    datasetKey: string;
    attrName: string;
    storageKey: string;
    validos: Set<string>;
  },
  almacenFn?: () => AlmacenLike,
): void {
  try {
    if (!doc || typeof doc.querySelector !== "function") return;
    const select = doc.querySelector(selector) as HTMLSelectElement | null;
    if (!select) return;
    const limpiar = (v: unknown) => (typeof v === "string" && validos.has(v) ? v : "");

    const aplicar = (valor: string) => {
      const limpio = limpiar(valor);
      const root = doc.documentElement;
      if (root) {
        if (limpio) {
          if (root.dataset) root.dataset[datasetKey] = limpio;
        } else {
          if (root.dataset) delete root.dataset[datasetKey];
          root.removeAttribute?.(attrName);
        }
      }
      try {
        const alm = almacenFn?.();
        if (alm) {
          if (limpio) alm.setItem(storageKey, limpio);
          else alm.removeItem(storageKey);
        }
      } catch {}
    };

    select.value = limpiar(doc.documentElement?.dataset?.[datasetKey]);
    select.addEventListener("change", () => aplicar(select.value));
  } catch {}
}

export function conectarFiltro(doc: DocFx, almacenFn?: () => AlmacenLike): void {
  conectarSelectDataset(
    doc,
    { selector: "select[data-fx-select]", datasetKey: "fx", attrName: "data-fx", storageKey: CLAVE_FX, validos: VALORES_FX },
    almacenFn,
  );
}

export const CLAVE_UI_BARRA = "vt:ui-barra";
export const CLAVE_UI_VISTA = "vt:ui-vista";

export const OPCIONES_BARRA: readonly [string, string][] = [
  ["", "Riel"],
  ["isla", "Isla"],
  ["avatar", "Avatar"],
];

export const OPCIONES_VISTA: readonly [string, string][] = [
  ["", "Actual"],
  ["tablero", "Tablero"],
  ["lamina", "Lámina"],
];

const VALORES_UI_BARRA = new Set<string>(OPCIONES_BARRA.map(([v]) => v).filter(Boolean));
const VALORES_UI_VISTA = new Set<string>(OPCIONES_VISTA.map(([v]) => v).filter(Boolean));

// Conecta los selects de «Opciones de prueba» (Barra y Vista) con html[data-ui-barra|vista] y localStorage. Nunca usa data-barra.
export function conectarOpcionesPrueba(doc: DocFx, almacenFn?: () => AlmacenLike): void {
  conectarSelectDataset(
    doc,
    {
      selector: "select[data-ui-barra-select]",
      datasetKey: "uiBarra",
      attrName: "data-ui-barra",
      storageKey: CLAVE_UI_BARRA,
      validos: VALORES_UI_BARRA,
    },
    almacenFn,
  );
  conectarSelectDataset(
    doc,
    {
      selector: "select[data-ui-vista-select]",
      datasetKey: "uiVista",
      attrName: "data-ui-vista",
      storageKey: CLAVE_UI_VISTA,
      validos: VALORES_UI_VISTA,
    },
    almacenFn,
  );
}
