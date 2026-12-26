// Catálogo de vehículos y lógica pura del tablero de portada.
// Sin fs, Astro ni sintaxis no borrable: lo usan el build y el navegador.

export interface VehiculoCatalogo {
  readonly id: string;
  readonly nombre: string;
  readonly lema: string;
  readonly foto: string | null;
  readonly alt: string;
  readonly ancho?: number;
  readonly alto?: number;
}

export interface ProyectoTablero {
  id: string;
  name: string;
  summary: string;
  tagline?: string;
  resumenInicio?: string;
  note?: string;
  kind?: string;
  image?: string;
  theme?: { accent: string; deep: string; warm: string };
  disciplinas?: Record<string, unknown>;
  pages?: number;
  soloHardware?: boolean;
  claims?: number;
  error?: boolean;
  empty?: boolean;
  causa?: string;
  updated?: string | null;
}

export type EstadoPieza = "ok" | "restringido" | "error" | "vacio" | "sin-docs";

export interface PiezaTablero {
  id: string;
  nombre: string;
  lema: string;
  pie: string;
  foto: string | null;
  alt: string;
  sinFoto: boolean;
  conDocs: boolean;
  estado: EstadoPieza;
  href: string | null;
  proyecto: ProyectoTablero | null;
  ancho: number;
  alto: number;
}

export interface PaginaTablero {
  type?: string;
  estado?: string;
}

export interface AlmacenTablero {
  getItem(clave: string): string | null;
  setItem?(clave: string, valor: string): void;
  removeItem?(clave: string): void;
}

const CATALOGO_BASE: readonly VehiculoCatalogo[] = [
  {
    id: "uuv",
    nombre: "UUV",
    lema: "Vehículo submarino autónomo",
    foto: null,
    alt: "",
  },
  {
    id: "usv",
    nombre: "USV",
    lema: "Vehículo de superficie autónomo",
    foto: null,
    alt: "",
  },
  {
    id: "sdv",
    nombre: "SDV",
    lema: "Vehículo terrestre autónomo",
    foto: null,
    alt: "",
  },
  {
    id: "uav",
    nombre: "UAV",
    lema: "Vehículo aéreo autónomo",
    foto: null,
    alt: "",
  },
  {
    id: "swarm",
    nombre: "SWARM",
    lema: "Enjambre autónomo de drones",
    foto: null,
    alt: "",
  },
  {
    id: "humanoide",
    nombre: "Humanoide",
    lema: "Robot humanoide bípedo",
    foto: null,
    alt: "",
  },
];

export const VEHICULOS: readonly VehiculoCatalogo[] = Object.freeze(
  CATALOGO_BASE.map((v) => Object.freeze(v)),
);

const IDS: readonly string[] = Object.freeze(VEHICULOS.map((v) => v.id));

export const CLAVE_GRANDE = "vt:tablero-grande";

function estadoDe(p: ProyectoTablero | null, restringido: (id: string) => boolean): EstadoPieza {
  if (!p) return "sin-docs";
  // Antes que nada: el motivo de un fallo nombra el repositorio y sus ramas, y la portada la ve todo el mundo. Quien tiene
  // acceso lo lee en la página del proyecto.
  if (restringido(p.id)) return "restringido";
  if (p.error) return "error";
  // Solo hardware: el build siempre deja pages a 0 porque sus documentos viven en la base de datos.
  if (p.empty || (!p.soloHardware && (p.pages ?? 0) <= 0)) return "vacio";
  return "ok";
}

export function piezasTablero(
  projects: readonly ProyectoTablero[],
  opciones: { entrada: (p: ProyectoTablero) => string; restringido: (id: string) => boolean },
  catalogo: readonly VehiculoCatalogo[] = VEHICULOS,
): PiezaTablero[] {
  const porId = new Map<string, ProyectoTablero>();
  for (const p of projects) porId.set(p.id, p);

  const idsCatalogo = new Set(catalogo.map((v) => v.id));
  const piezas: PiezaTablero[] = [];

  for (const v of catalogo) {
    const p = porId.get(v.id) ?? null;
    const estado = estadoDe(p, opciones.restringido);
    const conDocs = estado === "ok";
    const href = p && (estado === "ok" || estado === "restringido") ? opciones.entrada(p) : null;
    const foto = v.foto ?? null;
    piezas.push({
      id: v.id,
      nombre: v.nombre,
      lema: v.lema,
      pie: conDocs ? (p?.tagline || v.lema) : "Por documentar",
      foto,
      alt: v.alt,
      sinFoto: !foto,
      conDocs,
      estado,
      href,
      proyecto: p,
      ancho: v.ancho ?? 1200,
      alto: v.alto ?? 900,
    });
  }

  for (const p of projects) {
    if (idsCatalogo.has(p.id)) continue;
    const estado = estadoDe(p, opciones.restringido);
    const conDocs = estado === "ok";
    const href = estado === "ok" || estado === "restringido" ? opciones.entrada(p) : null;
    const nombre = p.name.split(" · ")[0];
    const lema = p.tagline ?? "";
    piezas.push({
      id: p.id,
      nombre,
      lema,
      pie: conDocs ? (p.tagline || "Proyecto") : "Por documentar",
      foto: null,
      alt: `Ilustración de ${p.name}`,
      sinFoto: true,
      conDocs,
      estado,
      href,
      proyecto: p,
      ancho: 1200,
      alto: 900,
    });
  }

  return piezas;
}

export function grandeDe(fijada: string | null | undefined, ids: readonly string[] = IDS): string {
  if (typeof fijada === "string" && ids.includes(fijada)) return fijada;
  if (ids.includes("uuv")) return "uuv";
  return ids[0] ?? "uuv";
}

export function ordenPiezas(ids: readonly string[], grande: string): string[] {
  if (typeof grande !== "string" || !ids.includes(grande)) return [...ids];
  return [grande, ...ids.filter((id) => id !== grande)];
}

export function leerFijada(storage: AlmacenTablero | null | undefined, ids: readonly string[] = IDS): string | null {
  try {
    if (!storage || typeof storage.getItem !== "function") return null;
    const valor = storage.getItem(CLAVE_GRANDE);
    if (typeof valor === "string" && ids.includes(valor)) return valor;
    return null;
  } catch {
    return null;
  }
}

export function alternarFijada(
  storage: AlmacenTablero | null | undefined,
  id: string,
  ids: readonly string[] = IDS,
): string | null {
  if (typeof id !== "string" || !ids.includes(id)) return null;
  const actual = leerFijada(storage, ids);
  if (actual === id) {
    try {
      storage?.removeItem?.(CLAVE_GRANDE);
    } catch {}
    return null;
  }
  try {
    storage?.setItem?.(CLAVE_GRANDE, id);
  } catch {}
  return id;
}

export function aplicarGrande(
  ul: HTMLElement | null | undefined,
  grande: string,
  fijada: string | null | undefined,
): void {
  if (!ul) return;
  const items = [...ul.querySelectorAll<HTMLElement>("li.tb-pr")];
  if (!items.some((li) => li.dataset.proy === grande)) return;

  const doc = ul.ownerDocument;
  const activo = doc?.activeElement as HTMLElement | null;

  ul.dataset.grande = grande;

  const ordenados = [
    ...items.filter((li) => li.dataset.proy === grande),
    ...items
      .filter((li) => li.dataset.proy !== grande)
      .sort((a, b) => Number(a.dataset.orden ?? 0) - Number(b.dataset.orden ?? 0)),
  ];

  for (const li of ordenados) {
    const esGrande = li.dataset.proy === grande;
    li.classList.toggle("tb-grande", esGrande);
    li.classList.toggle("tb-chica", !esGrande);
    ul.appendChild(li);
  }

  const busca = ul.querySelector<HTMLElement>("li.tb-busca");
  if (busca) ul.appendChild(busca);

  for (const btn of ul.querySelectorAll<HTMLElement>("[data-fijar-proy]")) {
    const idBtn = btn.getAttribute("data-fijar-proy");
    const li = btn.closest<HTMLElement>("li.tb-pr");
    const nombre = li?.querySelector(".tb-nombre")?.textContent?.trim() || idBtn || "";
    const esFijada = Boolean(fijada && idBtn === fijada);
    btn.setAttribute("aria-pressed", esFijada ? "true" : "false");
    btn.setAttribute("aria-label", esFijada ? `Desfijar ${nombre}` : `Fijar ${nombre} como grande`);
  }

  if (activo && typeof activo.focus === "function" && ul.contains(activo)) {
    activo.focus({ preventScroll: true });
  }
}

export function avance(pageList: readonly PaginaTablero[] | null | undefined): { hechas: number; total: number } {
  if (!Array.isArray(pageList)) return { hechas: 0, total: 0 };
  const visibles = pageList.filter((p) => p && p.type !== "meta");
  const hechas = visibles.filter((p) => p.estado === "auditada").length;
  return { hechas, total: visibles.length };
}

/** La auditoría va como texto; el anillo es solo de lectura (etiquetaLectura en progreso-lectura.ts). */
export function textoAuditoria(n: number, t: number): string {
  return `${n} de ${t} ${t === 1 ? "página auditada" : "páginas auditadas"}`;
}

export function llevaAnillo(pieza: Pick<PiezaTablero, "id" | "conDocs"> | null | undefined, grande: string): boolean {
  return Boolean(pieza && pieza.id === grande && pieza.conDocs);
}
