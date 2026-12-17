// Vistas guardadas del grafo (por proyecto, en localStorage). Todo lo leído se valida: lo corrupto se descarta y solo
// se copian campos conocidos. Al aplicar se descarta lo que ya no existe en los datos.
import type { Almacen } from "./rutas.ts";
export const MAX_VISTAS = 20;
const MAX_NOMBRE = 60;

export interface CamaraVista {
  x: number;
  y: number;
  ratio: number;
}

export interface EstadoVista {
  vista: string;
  rama?: string;
  config: string;
  seccion: string | null;
  legado: boolean;
  sinUso: boolean;
  plan: boolean;
  ocultos: string[];
  nodo: string | null;
  camara?: CamaraVista;
}

export interface VistaGuardada {
  id: string;
  nombre: string;
  creada: number;
  estado: EstadoVista;
}

export type ResultadoAgregar = { ok: true; lista: VistaGuardada[] } | { ok: false; motivo: "nombre" | "lleno" | "otra-rama" };

export const claveVistas = (projectId: string) => `grafo-vistas-${projectId}`;
export const claveRamasVistas = (projectId: string) => `grafo-vistas-rama-${projectId}`;
export const claveVistasAlternativas = (projectId: string) => `grafo-ramas-vistas:${projectId}`;

const nombreLimpio = (n: unknown) => (typeof n === "string" ? n.trim().slice(0, MAX_NOMBRE) : "");
const clave = (n: string) => n.toLowerCase();
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const texto = (v: unknown): v is string => typeof v === "string";
const ramaValida = (v: unknown): v is string => texto(v) && /^[a-z][a-z0-9_-]{0,39}$/i.test(v) && !/\s/.test(v);

function estadoValido(raw: unknown): EstadoVista | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  if (!texto(e.vista) || !texto(e.config)) return null;
  if (e.seccion !== null && !texto(e.seccion)) return null;
  if (e.nodo !== null && !texto(e.nodo)) return null;
  if (typeof e.legado !== "boolean" || typeof e.plan !== "boolean") return null;
  if (!Array.isArray(e.ocultos) || !e.ocultos.every(texto)) return null;
  const sinUso = e.sinUso === undefined ? e.legado : e.sinUso;
  if (typeof sinUso !== "boolean") return null;
  const out: EstadoVista = {
    vista: e.vista,
    config: e.config,
    seccion: e.seccion as string | null,
    legado: e.legado,
    sinUso,
    plan: e.plan,
    ocultos: [...(e.ocultos as string[])],
    nodo: e.nodo as string | null,
  };
  if (e.vista === "ros" && ramaValida(e.rama)) out.rama = e.rama;
  if (e.camara !== undefined && e.camara !== null) {
    const c = e.camara as Record<string, unknown>;
    if (typeof c !== "object" || !num(c.x) || !num(c.y) || !num(c.ratio) || c.ratio <= 0) return null;
    out.camara = { x: c.x, y: c.y, ratio: c.ratio };
  }
  return out;
}

export function leerVistas(raw: string | null, ramasRaw: string | null = null): VistaGuardada[] {
  if (!raw) return [];
  let datos: unknown;
  try {
    datos = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(datos)) return [];
  const out: VistaGuardada[] = [];
  const ids = new Set<string>();
  for (const x of datos) {
    if (out.length >= MAX_VISTAS) break;
    if (!x || typeof x !== "object") continue;
    const v = x as Record<string, unknown>;
    const nombre = nombreLimpio(v.nombre);
    const estado = estadoValido(v.estado);
    if (!texto(v.id) || !v.id || ids.has(v.id) || !nombre || !num(v.creada) || !estado) continue;
    ids.add(v.id);
    out.push({ id: v.id, nombre, creada: v.creada, estado });
  }
  // Una versión anterior puede reserializar la lista sin los campos que no conoce.
  // La revisión (id + fecha) distingue un cambio de nombre de una vista reemplazada.
  if (ramasRaw) {
    try {
      const ramas: unknown = JSON.parse(ramasRaw);
      if (Array.isArray(ramas)) {
        for (const meta of ramas.slice(0, MAX_VISTAS)) {
          if (!Array.isArray(meta) || meta.length !== 3 || !ramaValida(meta[2])) continue;
          const vista = out.find((v) => v.id === meta[0] && v.creada === meta[1]);
          if (vista?.estado.vista === "ros" && !vista.estado.rama) vista.estado.rama = meta[2];
        }
      }
    } catch { /* Una copia auxiliar ilegible no invalida las vistas. */ }
  }
  return out;
}

export const serializarVistas = (lista: VistaGuardada[]): string => JSON.stringify(lista);
export const serializarRamasVistas = (lista: VistaGuardada[]): string => JSON.stringify(lista.flatMap(({ id, creada, estado }) =>
  estado.vista === "ros" && ramaValida(estado.rama) ? [[id, creada, estado.rama]] : [],
));

const ramaEfectiva = (estado: EstadoVista, principal: string | null) =>
  estado.vista === "ros" ? estado.rama ?? principal : principal;
const esVistaAlternativa = (v: VistaGuardada, principal: string | null) => ramaEfectiva(v.estado, principal) !== principal;

// A2 no creaba la clave lateral. Si se interrumpió tras copiar una vista, la
// misma revisión en las dos claves identifica una migración ya iniciada.
function migraCanonLegado(v: VistaGuardada, copia: VistaGuardada | undefined, lateralExiste: boolean, principal: string | null) {
  return esVistaAlternativa(v, principal) && (!lateralExiste || (copia?.creada === v.creada && copia?.estado.rama === v.estado.rama));
}

export function guardarVistasProyecto(alm: Almacen, proyecto: string, principal: string | null, lista: VistaGuardada[]): boolean {
  const claveCanon = claveVistas(proyecto), claveAlt = claveVistasAlternativas(proyecto), claveRamas = claveRamasVistas(proyecto);
  const rawAlt = alm.get(claveAlt);
  const canonAnterior = new Map(leerVistas(alm.get(claveCanon), alm.get(claveRamas)).map((v) => [v.id, v]));
  const altAnterior = new Map(leerVistas(rawAlt).map((v) => [v.id, v]));
  const alternativas: VistaGuardada[] = [], compatibles: VistaGuardada[] = [];
  const ids = new Set<string>();
  for (const v of lista) {
    const enCanon = canonAnterior.get(v.id), enAlt = altAnterior.get(v.id);
    const anterior = enCanon ?? enAlt;
    if (ids.has(v.id) || (anterior && ramaEfectiva(anterior.estado, principal) !== ramaEfectiva(v.estado, principal))) return false;
    ids.add(v.id);
    // Cambiar la rama principal publicada no cambia la clave de un ID existente.
    const lateral = enCanon
      ? migraCanonLegado(enCanon, enAlt, rawAlt !== null, principal)
      : enAlt !== undefined || esVistaAlternativa(v, principal);
    (lateral ? alternativas : compatibles).push(v);
  }
  // v1 puede añadir vistas canónicas sin ver las alternativas. Ninguna partición debe truncarse.
  if (compatibles.length > MAX_VISTAS || alternativas.length > MAX_VISTAS) return false;
  const escribir = (k: string, raw: string) => {
    if (alm.get(k) !== raw) alm.set(k, raw);
    return alm.get(k) === raw;
  };
  // La migración del canon legado confirma el destino antes de retirar la fuente.
  const jsonAlt = serializarVistas(alternativas);
  if (alternativas.length && !escribir(claveAlt, jsonAlt)) return false;
  if (!escribir(claveCanon, serializarVistas(compatibles))) return false;
  if (!alternativas.length) {
    // Un borrado canónico permite liberar cuota aun si v1 nunca creó una clave lateral.
    if (rawAlt === null) escribir(claveAlt, jsonAlt);
    else if (!escribir(claveAlt, jsonAlt)) return false;
  }
  const ramas = serializarRamasVistas(compatibles);
  if (alm.get(claveRamas) !== ramas) alm.set(claveRamas, ramas);
  return true;
}

export function leerVistasProyecto(alm: Almacen, proyecto: string, principal: string | null): VistaGuardada[] {
  const canon = leerVistas(alm.get(claveVistas(proyecto)), alm.get(claveRamasVistas(proyecto)));
  const rawAlt = alm.get(claveVistasAlternativas(proyecto));
  const alt = new Map(leerVistas(rawAlt).map((v) => [v.id, v]));
  const idsCanon = new Set(canon.map((v) => v.id));
  const lista = canon.concat([...alt.values()].filter((v) => !idsCanon.has(v.id)));
  if (canon.some((v) => migraCanonLegado(v, alt.get(v.id), rawAlt !== null, principal))) guardarVistasProyecto(alm, proyecto, principal, lista);
  return lista;
}

export function agregarVista(lista: VistaGuardada[], nombre: string, estado: EstadoVista, id: string, ahora: number, principal: string | null = null): ResultadoAgregar {
  const n = nombreLimpio(nombre);
  const limpio = estadoValido(estado);
  if (!n || !limpio) return { ok: false, motivo: "nombre" };
  const homonimas = lista.filter((v) => clave(v.nombre) === clave(n));
  if (homonimas.some((v) => ramaEfectiva(v.estado, principal) !== ramaEfectiva(limpio, principal))) return { ok: false, motivo: "otra-rama" };
  const i = homonimas.length ? lista.indexOf(homonimas[0]) : -1;
  if (i >= 0) {
    const copia = [...lista];
    copia[i] = { ...lista[i], nombre: n, creada: ahora, estado: limpio };
    return { ok: true, lista: copia };
  }
  if (lista.length >= MAX_VISTAS) return { ok: false, motivo: "lleno" };
  return { ok: true, lista: [...lista, { id, nombre: n, creada: ahora, estado: limpio }] };
}

export function renombrarVista(lista: VistaGuardada[], id: string, nombre: string): VistaGuardada[] {
  const n = nombreLimpio(nombre);
  if (!n || lista.some((v) => v.id !== id && clave(v.nombre) === clave(n))) return lista;
  return lista.map((v) => (v.id === id ? { ...v, nombre: n } : v));
}

export const borrarVista = (lista: VistaGuardada[], id: string): VistaGuardada[] => lista.filter((v) => v.id !== id);

type FuenteVista = { id: string; url: string };

export function urlVistaGrafo(vistas: readonly FuenteVista[], ramas: readonly FuenteVista[], vista: string, rama: string | null): string {
  return (vista === "ros" ? ramas.find((r) => r.id === rama)?.url : undefined)
    ?? (vistas.find((v) => v.id === vista) ?? vistas[0]).url;
}

export function destinoVistaGuardada(estado: EstadoVista, actual: { vista: string; rama: string | null }, vistas: readonly FuenteVista[], ramas: readonly (FuenteVista & { principal?: boolean })[], principalId = ramas.find((r) => r.principal)?.id ?? null) {
  const vista = vistas.some((v) => v.id === estado.vista) ? estado.vista : actual.vista;
  if (estado.vista === "ros" && estado.rama && (!vistas.some((v) => v.id === "ros") ||
    (estado.rama !== principalId && !ramas.some((r) => r.id === estado.rama)))) return null;
  const rama = vista === "ros"
    ? estado.rama ?? principalId ?? ramas[0]?.id ?? null
    : actual.rama;
  return { vista, rama, url: urlVistaGrafo(vistas, ramas, vista, rama) };
}

export function vistaAplicable(estado: EstadoVista, ctx: { configs: string[]; secciones: string[]; nodos: Set<string>; grupos: string[] }): EstadoVista {
  return {
    ...estado,
    config: estado.config === "all" || ctx.configs.includes(estado.config) ? estado.config : "all",
    seccion: estado.seccion && ctx.secciones.includes(estado.seccion) ? estado.seccion : null,
    nodo: estado.nodo && ctx.nodos.has(estado.nodo) ? estado.nodo : null,
    ocultos: estado.ocultos.filter((g) => ctx.grupos.includes(g)),
  };
}
