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
export const claveRamasVistas = (projectId: string) => `grafo-ramas-meta:${projectId}`;
// Clave anterior de los metadatos: es también la canónica del proyecto «rama-<id>». Solo se lee.
const claveRamasAnterior = (projectId: string) => claveVistas(`rama-${projectId}`);
export const claveVistasAlternativas = (projectId: string) => `grafo-ramas-vistas:${projectId}`;

export function esClaveVistasProyecto(projectId: string, key: string | null): boolean {
  return key === null
    || key === claveVistas(projectId)
    || key === claveRamasVistas(projectId)
    || key === claveVistasAlternativas(projectId);
}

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

type MetaRama = [id: string, creada: number, rama: string];

function leerRamas(raw: string | null): MetaRama[] {
  if (!raw) return [];
  try {
    const datos: unknown = JSON.parse(raw);
    return Array.isArray(datos) ? datos.filter((m): m is MetaRama =>
      Array.isArray(m) && m.length === 3 && texto(m[0]) && num(m[1]) && ramaValida(m[2])) : []; // Sin tope: las que sobran no corresponden a ninguna revisión.
  } catch { return []; } // Una copia auxiliar ilegible no invalida las vistas.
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
  for (const [id, creada, rama] of leerRamas(ramasRaw)) {
    const vista = out.find(v => v.id === id && v.creada === creada);
    if (vista?.estado.vista === "ros" && !vista.estado.rama) vista.estado.rama = rama;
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

const porId = (lista: readonly VistaGuardada[]) => new Map(lista.map(v => [v.id, v]));
const misma = (a: VistaGuardada | undefined, b: VistaGuardada) =>
  a?.id === b.id && a.nombre === b.nombre && a.creada === b.creada &&
  JSON.stringify(estadoValido(a.estado)) === JSON.stringify(estadoValido(b.estado));
const mismaLista = (porID: Map<string, VistaGuardada>, lista: readonly VistaGuardada[]) =>
  porID.size === lista.length && lista.every(v => misma(porID.get(v.id), v));

function almacenamiento(alm: Almacen, proyecto: string) {
  const copia = (clave: string) => ({ clave, raw: alm.get(clave) });
  const canon = copia(claveVistas(proyecto)), alt = copia(claveVistasAlternativas(proyecto)), meta = copia(claveRamasVistas(proyecto));
  const ramas = JSON.stringify([...leerRamas(meta.raw), ...leerRamas(alm.get(claveRamasAnterior(proyecto)))]);
  const enCanon = porId(leerVistas(canon.raw, ramas)), enAlt = porId(leerVistas(alt.raw));
  const vistas = [...enCanon.values(), ...[...enAlt.values()].filter(v => !enCanon.has(v.id))];
  return { canon, alt, meta, enCanon, enAlt, vistas };
}

export function leerVistasProyecto(alm: Almacen, proyecto: string, _principal?: string | null): VistaGuardada[] {
  // Incluso para la preview A2, leer nunca duplica ni mueve una vista entre claves.
  return almacenamiento(alm, proyecto).vistas;
}

type Escritura = { clave: string; raw: string | null; nuevo: string };

// localStorage no ofrece transacciones entre pestañas. Contrastamos la base y
// deshacemos solo nuestras escrituras aún intactas si falla una clave posterior.
function escribirCambios(alm: Almacen, cambios: Escritura[]): boolean {
  const hechos: Escritura[] = [];
  for (const c of cambios) {
    if (alm.get(c.clave) === c.raw) {
      if (c.nuevo === c.raw) continue;
      alm.set(c.clave, c.nuevo);
      if (alm.get(c.clave) === c.nuevo) { hechos.push(c); continue; }
    }
    for (const h of hechos.reverse()) {
      if (alm.get(h.clave) !== h.nuevo) continue;
      if (h.raw === null) alm.remove(h.clave);
      else alm.set(h.clave, h.raw);
    }
    return false;
  }
  return true;
}

export function guardarVistasProyecto(alm: Almacen, proyecto: string, principal: string | null, lista: VistaGuardada[], base: readonly VistaGuardada[]): boolean {
  const { canon, alt, meta, enCanon, enAlt, vistas } = almacenamiento(alm, proyecto);
  if (!mismaLista(porId(base), vistas)) return false;
  const alternativas: VistaGuardada[] = [], compatibles: VistaGuardada[] = [];
  const ids = new Set<string>();
  for (const v of lista) {
    const anterior = enCanon.get(v.id) ?? enAlt.get(v.id);
    if (ids.has(v.id) || (anterior && ramaEfectiva(anterior.estado, principal) !== ramaEfectiva(v.estado, principal))) return false;
    ids.add(v.id);
    // Vistas nuevas de otra rama se aíslan de v1. Un ID existente conserva su clave,
    // incluso al cambiar la rama principal o al editar una vista del formato A2.
    const lateral = !enCanon.has(v.id) && (enAlt.has(v.id) || esVistaAlternativa(v, principal));
    (lateral ? alternativas : compatibles).push(v);
  }
  if (compatibles.length > MAX_VISTAS || alternativas.length > MAX_VISTAS) return false;
  const cambios: Escritura[] = [];
  const cambioCanon = !mismaLista(enCanon, compatibles);
  // La lista de «rama-x» puede contener los metadatos antiguos de «x»: pásalos a su clave antes de escribir encima.
  const ajenas = cambioCanon && proyecto.startsWith("rama-") ? leerRamas(canon.raw) : [];
  if (ajenas.length) {
    const clave = claveRamasVistas(proyecto.slice("rama-".length)), raw = alm.get(clave);
    const propias = leerRamas(raw);
    const faltan = ajenas.filter(([id, creada]) => !propias.some(m => m[0] === id && m[1] === creada));
    if (faltan.length) cambios.push({ clave, raw, nuevo: JSON.stringify([...propias, ...faltan]) });
  }
  if (!mismaLista(enAlt, alternativas)) cambios.push({ ...alt, nuevo: serializarVistas(alternativas) });
  const editadasConRama = compatibles.filter(v => v.estado.rama && !misma(enCanon.get(v.id), v));
  const previa = leerRamas(meta.raw);
  const requiereMeta = editadasConRama.some(v => previa.find(([id, creada]) => id === v.id && creada === v.creada)?.[2] !== v.estado.rama);
  const ramas = serializarRamasVistas(compatibles);
  // v1 elimina la rama al reserializar: confirma la metadata antes de reemplazar la revisión. Hasta que la lista nueva
  // esté escrita se conserva también la rama de la anterior, por si el navegador se corta entre ambas escrituras.
  const transitoria = serializarRamasVistas([...compatibles, ...[...enCanon.values()].filter(a => !compatibles.some(v => v.id === a.id && v.creada === a.creada))]);
  const metaEscrita = requiereMeta ? transitoria : meta.raw ?? ramas;
  if (editadasConRama.length) cambios.push({ ...meta, nuevo: metaEscrita });
  if (cambioCanon) cambios.push({ ...canon, nuevo: serializarVistas(compatibles) });
  if (!escribirCambios(alm, cambios)) return false;
  // Los metadatos sobrantes no restauran una vista borrada (requieren id + fecha).
  // Su limpieza es opcional: eliminar debe liberar cuota sin crear nuevas claves.
  if (cambioCanon && metaEscrita !== ramas &&
      alm.get(meta.clave) === metaEscrita && alm.get(canon.clave) === serializarVistas(compatibles)) {
    alm.set(meta.clave, ramas);
  }
  return true;
}

export interface LockManagerLike {
  request<T>(name: string, callback: () => Promise<T> | T): Promise<T>;
}

export interface ResultadoGuardarSerializado {
  ok: boolean;
  actuales: VistaGuardada[];
}

export async function guardarVistasProyectoSerializado(
  alm: Almacen,
  proyecto: string,
  principal: string | null,
  lista: VistaGuardada[],
  base: readonly VistaGuardada[],
  locks: LockManagerLike | undefined = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks,
): Promise<ResultadoGuardarSerializado> {
  const ejecutar = (): ResultadoGuardarSerializado => {
    const ok = guardarVistasProyecto(alm, proyecto, principal, lista, base);
    const actuales = ok ? lista : leerVistasProyecto(alm, proyecto, principal);
    return { ok, actuales };
  };
  if (locks && typeof locks.request === "function") {
    return locks.request(`vanttec-vistas:${proyecto}`, ejecutar);
  }
  return ejecutar();
}

export function agregarVista(lista: VistaGuardada[], nombre: string, estado: EstadoVista, id: string, ahora: number, principal: string | null = null): ResultadoAgregar {
  const n = nombreLimpio(nombre);
  const limpio = estadoValido(estado);
  if (!n || !limpio) return { ok: false, motivo: "nombre" };
  const homonimas = lista.filter((v) => clave(v.nombre) === clave(n));
  const propia = homonimas.find(v => ramaEfectiva(v.estado, principal) === ramaEfectiva(limpio, principal));
  if (!propia && homonimas.length) return { ok: false, motivo: "otra-rama" };
  const i = propia ? lista.indexOf(propia) : -1;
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
