// Página «Leer sin conexión» (/leer-sin-conexion/). Parte pura: tamaños, fechas y qué se muestra en cada estado
// (vistaPara). Controlador: conectarLeerSinConexion conecta los botones con src/lib/descarga.ts y pinta solo con
// textContent y atributos. Nada aquí lanza.
import { borrarDescarga, consultarVersion, descargar, leerDescarga } from "./descarga.ts";
import { leerMarca, venceDescarga } from "./caducidad.ts";

const UNIDADES = ["B", "KB", "MB", "GB"];
const VERSION_SITIO = /^[0-9a-f]{16}$/;

// Base 1024; por debajo de 10 un decimal (sin «.0»), si no entero. Lo inválido es «0 B». Pura.
export function formatearBytes(n: unknown): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return "0 B";
  let valor = n;
  let i = 0;
  while (valor >= 1024 && i < UNIDADES.length - 1) {
    valor /= 1024;
    i++;
  }
  if (i === 0) return `${Math.round(valor)} B`;
  const texto = valor < 10 ? String(Math.round(valor * 10) / 10) : String(Math.round(valor));
  return `${texto} ${UNIDADES[i]}`;
}

// Fecha larga y hora corta en español de México; acepta ISO o ms. Lo inválido es "". Pura.
export function formatearFecha(valor: unknown, zona?: string): string {
  try {
    if (typeof valor !== "string" && typeof valor !== "number") return "";
    if (typeof valor === "string" && valor.trim() === "") return "";
    const fecha = new Date(valor);
    if (!Number.isFinite(fecha.getTime())) return "";
    return new Intl.DateTimeFormat("es-MX", { dateStyle: "long", timeStyle: "short", timeZone: zona }).format(fecha);
  } catch {
    return "";
  }
}

export type Tono = "neutro" | "ok" | "warn" | "danger";
export type Vista = {
  insignia: { texto: string; tono: Tono };
  mensaje: string;
  detalles: Array<[string, string]>;
  progreso: { hechas: number; total: number; porcentaje: number } | null;
  descargar: string | null;
  borrar: boolean;
  entrar: boolean;
  version: string | null;
  anuncio: string;
};

type Entrada = { estado?: string; meta?: any; marca?: unknown; versionSitio?: unknown; avance?: { hechas?: unknown; total?: unknown } | null; zona?: string };

const ANTERIOR = "Tu descarga anterior sigue en este dispositivo.";

const ESTADOS: Record<string, { texto: string; tono: Tono; mensaje: string; descargar: string | null; conAnterior: boolean }> = {
  "sin-descargar": { texto: "Sin descargar", tono: "neutro", mensaje: "Descarga la documentación para leerla en este dispositivo sin conexión.", descargar: "Descargar", conAnterior: false },
  descargando: { texto: "Descargando", tono: "neutro", mensaje: "Descargando. No cierres esta pestaña.", descargar: null, conAnterior: false },
  lista: { texto: "Lista", tono: "ok", mensaje: "Puedes leer la documentación sin conexión en este dispositivo.", descargar: "Actualizar", conAnterior: false },
  fallo: { texto: "Falló", tono: "danger", mensaje: "No se pudo completar la descarga. Vuelve a intentarlo.", descargar: "Reintentar", conAnterior: true },
  red: { texto: "Sin conexión", tono: "warn", mensaje: "Necesitas conexión para descargar. Vuelve a intentarlo cuando tengas red.", descargar: "Reintentar", conAnterior: true },
  espacio: {
    texto: "Sin espacio",
    tono: "danger",
    mensaje: "No hay espacio suficiente en este dispositivo. Libera espacio o borra la descarga y vuelve a intentarlo.",
    descargar: "Reintentar",
    conAnterior: true,
  },
  sesion: { texto: "Sesión vencida", tono: "warn", mensaje: "Tu sesión venció y se borró lo guardado. Entra de nuevo y vuelve a descargar.", descargar: null, conAnterior: false },
  cancelada: { texto: "Cancelada", tono: "warn", mensaje: "La descarga se detuvo porque la sesión cambió en otra pestaña. Vuelve a descargar.", descargar: "Descargar", conAnterior: true },
};

const numero = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

function detallesDe(meta: any, marca: unknown, zona?: string): Array<[string, string]> {
  const d: Array<[string, string]> = [];
  d.push(["Ocupa", formatearBytes(meta.bytes)]);
  d.push(["Última descarga", formatearFecha(meta.fecha, zona)]);
  if (meta.paginas !== undefined && meta.paginas !== null) d.push(["Páginas", String(meta.paginas)]);
  else d.push(["Archivos", String(meta.guardadas ?? 0)]);
  d.push(["Almacenamiento", meta.persistente === true ? "Persistente" : "Puede borrarse si el dispositivo necesita espacio"]);
  const vence = venceDescarga(marca);
  if (vence !== null) d.push(["Vence", formatearFecha(vence, zona)]);
  return d;
}

// Qué se muestra en cada estado. Pura.
export function vistaPara({ estado, meta, marca, versionSitio, avance, zona }: Entrada = {}): Vista {
  const clave = typeof estado === "string" && Object.hasOwn(ESTADOS, estado) ? estado : "fallo";
  const e = ESTADOS[clave];
  const hayMeta = !!meta && typeof meta === "object";
  let mensaje = e.mensaje;
  let detalles: Array<[string, string]> = [];
  let borrar = false;
  if (clave === "lista" && hayMeta) {
    detalles = detallesDe(meta, marca, zona);
    borrar = true;
  } else if (e.conAnterior && hayMeta) {
    mensaje = `${mensaje} ${ANTERIOR}`;
    detalles = detallesDe(meta, marca, zona);
    borrar = true;
  }
  let progreso: Vista["progreso"] = null;
  if (clave === "descargando") {
    const hechas = numero(avance?.hechas);
    const total = numero(avance?.total);
    const porcentaje = total > 0 ? Math.min(100, Math.max(0, Math.floor((hechas / total) * 100))) : 0;
    progreso = { hechas, total, porcentaje };
  }
  let version: string | null = null;
  if (clave === "lista" && hayMeta && typeof versionSitio === "string" && VERSION_SITIO.test(versionSitio) && versionSitio !== meta.version) {
    version = "Hay una versión nueva de la documentación. Actualiza la descarga para tenerla.";
  }
  const anuncio = clave === "descargando" ? "Descargando la documentación." : clave === "lista" ? "La descarga está lista." : `${e.texto}. ${mensaje}`;
  return { insignia: { texto: e.texto, tono: e.tono }, mensaje, detalles, progreso, descargar: e.descargar, borrar, entrar: clave === "sesion", version, anuncio };
}

// ---------- controlador ----------

type Acciones = {
  descargar: (deps: any) => Promise<any>;
  leerDescarga: (caches: any) => Promise<any>;
  borrarDescarga: (caches: any) => Promise<void>;
  consultarVersion: (deps: any) => Promise<string | null>;
  leerMarca: (caches: any) => Promise<number | null>;
};

type Deps = {
  caches?: any;
  fetch?: any;
  storage?: any;
  origen?: string;
  ahora?: () => number;
  zona?: string;
  confirmar?: (texto: string) => boolean;
  acciones?: Partial<Acciones>;
};

const PREGUNTA_BORRAR = "¿Borrar la descarga de este dispositivo? Para leer sin conexión tendrás que descargarla otra vez.";

export async function conectarLeerSinConexion(doc: any, deps: Deps = {}): Promise<void> {
  try {
    const raiz = doc?.querySelector?.("[data-lsc]");
    if (!raiz) return;
    const $ = (n: string) => raiz.querySelector(`[data-lsc-${n}]`);
    const el = {
      insignia: $("insignia"),
      mensaje: $("mensaje"),
      version: $("version"),
      progreso: $("progreso"),
      avance: $("avance"),
      detalles: $("detalles"),
      descargar: $("descargar"),
      borrar: $("borrar"),
      entrar: $("entrar"),
      estado: $("estado"),
    };
    const a: Acciones = { descargar, leerDescarga, borrarDescarga, consultarVersion, leerMarca, ...(deps.acciones ?? {}) };
    const { caches, fetch, storage, origen, zona } = deps;
    const ahora = deps.ahora ?? Date.now;

    let meta: any = null;
    let marca: number | null = null;
    let versionSitio: string | null = null;
    let enCurso = false;

    const anunciar = (texto: string) => {
      if (el.estado) el.estado.textContent = texto;
    };

    const visible = (x: any) => !!x && !x.hidden && !x.disabled;

    const pintarAvance = (av: { hechas?: unknown; total?: unknown }) => {
      const p = vistaPara({ estado: "descargando", avance: av }).progreso!;
      const texto = `${p.hechas} de ${p.total}`;
      if (el.progreso) {
        el.progreso.setAttribute("aria-valuenow", String(p.porcentaje));
        el.progreso.setAttribute("aria-valuetext", texto);
        el.progreso.querySelector?.(".lsc-barra")?.style?.setProperty?.("--avance", `${p.porcentaje}%`);
      }
      if (el.avance) el.avance.textContent = texto;
    };

    const pintar = (v: Vista) => {
      if (el.insignia) {
        el.insignia.textContent = v.insignia.texto;
        el.insignia.dataset.tono = v.insignia.tono;
      }
      if (el.mensaje) el.mensaje.textContent = v.mensaje;
      if (el.version) {
        el.version.textContent = v.version ?? "";
        el.version.hidden = v.version === null;
      }
      if (el.progreso) el.progreso.hidden = v.progreso === null;
      if (el.avance) el.avance.hidden = v.progreso === null;
      if (v.progreso) pintarAvance(v.progreso);
      if (el.detalles) {
        const filas: any[] = [];
        for (const [etiqueta, valor] of v.detalles) {
          const dt = doc.createElement("dt");
          dt.textContent = etiqueta;
          const dd = doc.createElement("dd");
          dd.textContent = valor;
          filas.push(dt, dd);
        }
        el.detalles.replaceChildren(...filas);
        el.detalles.hidden = v.detalles.length === 0;
      }
      if (el.descargar) {
        if (v.progreso) {
          // Durante la descarga el botón sigue en su sitio pero no se puede pulsar.
          el.descargar.disabled = true;
          el.descargar.hidden = false;
        } else {
          el.descargar.disabled = false;
          el.descargar.hidden = v.descargar === null;
          if (v.descargar !== null) el.descargar.textContent = v.descargar;
        }
      }
      if (el.borrar) {
        el.borrar.hidden = !v.borrar;
        el.borrar.disabled = false;
      }
      if (el.entrar) el.entrar.hidden = !v.entrar;
    };

    // Si el foco estaba en la sección y quedó en algo oculto o bloqueado, pasa al botón principal visible.
    const recolocarFoco = (antes: any) => {
      try {
        if (!antes || !raiz.contains(antes)) return;
        const actual = doc.activeElement;
        if (actual === antes && visible(antes)) return;
        if (actual && actual !== doc.body && raiz.contains(actual) && visible(actual)) return;
        const destino = visible(el.descargar) ? el.descargar : visible(el.entrar) ? el.entrar : null;
        destino?.focus?.();
      } catch {}
    };

    const vistaActual = (estado: string) => vistaPara({ estado, meta, marca, versionSitio, zona });

    // Al abrir.
    try {
      meta = await a.leerDescarga(caches);
    } catch {
      meta = null;
    }
    try {
      marca = await a.leerMarca(caches);
    } catch {
      marca = null;
    }
    pintar(vistaActual(meta ? "lista" : "sin-descargar"));

    el.descargar?.addEventListener?.("click", async () => {
      if (enCurso) return;
      enCurso = true;
      const foco = doc.activeElement;
      let estado = "fallo";
      try {
        pintar(vistaPara({ estado: "descargando", avance: { hechas: 0, total: 0 } }));
        anunciar(vistaPara({ estado: "descargando" }).anuncio);
        let r: any;
        try {
          r = await a.descargar({ caches, fetch, storage, origen, ahora, alAvanzar: (av: any) => pintarAvance(av) });
        } catch {
          r = { estado: "fallo" };
        }
        estado = typeof r?.estado === "string" ? r.estado : "fallo";
        if (estado === "lista") {
          const { estado: _e, ...nueva } = r;
          meta = nueva;
          versionSitio = typeof r.version === "string" ? r.version : null;
        } else {
          try {
            meta = await a.leerDescarga(caches);
          } catch {
            meta = null;
          }
        }
        try {
          marca = await a.leerMarca(caches);
        } catch {
          marca = null;
        }
      } catch {
        estado = "fallo";
      } finally {
        enCurso = false;
      }
      const v = vistaActual(estado);
      pintar(v);
      anunciar(v.anuncio);
      recolocarFoco(foco);
    });

    el.borrar?.addEventListener?.("click", async () => {
      if (enCurso) return;
      let si = false;
      try {
        si = deps.confirmar ? deps.confirmar(PREGUNTA_BORRAR) === true : false;
      } catch {
        si = false;
      }
      if (!si) return;
      enCurso = true;
      try {
        await a.borrarDescarga(caches);
      } catch {}
      try {
        meta = await a.leerDescarga(caches);
      } catch {
        meta = null;
      }
      enCurso = false;
      if (meta) {
        // El borrado no se completó: se sigue mostrando lo que queda.
        const v = vistaActual("lista");
        pintar(v);
        anunciar("No se pudo borrar la descarga. Vuelve a intentarlo.");
        return;
      }
      pintar(vistaActual("sin-descargar"));
      anunciar("Se borró la descarga.");
      try {
        el.descargar?.focus?.();
      } catch {}
    });

    // Versión del sitio para el aviso de versión nueva.
    try {
      versionSitio = await a.consultarVersion({ fetch, origen });
    } catch {
      versionSitio = null;
    }
    if (!enCurso) pintar(vistaActual(meta ? "lista" : "sin-descargar"));
  } catch {}
}
