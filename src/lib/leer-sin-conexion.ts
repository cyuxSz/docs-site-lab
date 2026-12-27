// Página «Leer sin conexión» (/leer-sin-conexion/). Parte pura: tamaños, fechas y qué se muestra en cada estado
// (vistaPara). Controlador: conectarLeerSinConexion conecta los botones con src/lib/descarga.ts y pinta solo con
// textContent y atributos. Nada aquí lanza.
import { borrarDescarga, consultarVersion, descargar, leerDescarga, medirFotos, type FotoFallida } from "./descarga.ts";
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

// `fallidas`: archivos que fallaron en una descarga «incompleta» (la de «parcial» va en su meta).
type Entrada = {
  estado?: string;
  meta?: any;
  marca?: unknown;
  versionSitio?: unknown;
  avance?: { hechas?: unknown; total?: unknown } | null;
  zona?: string;
  fallidas?: unknown;
  // Cuántas fotos fallaron en una descarga «incompleta» (las de «parcial» van en su meta).
  fotosFallidas?: unknown;
};

const ANTERIOR = "Tu descarga anterior sigue en este dispositivo.";

const ESTADOS: Record<string, { texto: string; tono: Tono; mensaje: string; descargar: string | null; conAnterior: boolean }> = {
  comprobando: { texto: "Comprobando…", tono: "neutro", mensaje: "Comprobando si hay una descarga en este dispositivo.", descargar: null, conAnterior: false },
  "sin-soporte": {
    texto: "No disponible",
    tono: "neutro",
    mensaje: "Este navegador no permite guardar la documentación para leerla sin conexión.",
    descargar: null,
    conAnterior: false,
  },
  "sin-marca": {
    texto: "Sin confirmar",
    tono: "warn",
    mensaje: "No se pudo confirmar tu sesión en este navegador. Entra de nuevo para descargar la documentación.",
    descargar: null,
    conAnterior: false,
  },
  "sin-descargar": { texto: "Sin descargar", tono: "neutro", mensaje: "Descarga la documentación para leerla en este dispositivo sin conexión.", descargar: "Descargar", conAnterior: false },
  descargando: { texto: "Descargando", tono: "neutro", mensaje: "Descargando. No cierres esta pestaña.", descargar: null, conAnterior: false },
  // El mensaje de «parcial» e «incompleta» lleva el número de archivos que fallaron (ver mensajeFallidas).
  parcial: { texto: "Incompleta", tono: "warn", mensaje: "Puedes leer el resto sin conexión. Vuelve a intentarlo para completarla.", descargar: "Reintentar", conAnterior: false },
  incompleta: { texto: "Incompleta", tono: "warn", mensaje: "No se guardó la descarga nueva. Vuelve a intentarlo.", descargar: "Reintentar", conAnterior: true },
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
  cancelada: { texto: "Cancelada", tono: "warn", mensaje: "La descarga se detuvo porque la sesión o tus permisos cambiaron. Vuelve a descargar.", descargar: "Descargar", conAnterior: true },
};

const numero = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

// «No se pudieron descargar N archivos.» (en singular con 1). Pura.
const mensajeFallidas = (n: number) => (n === 1 ? "No se pudo descargar 1 archivo." : `No se pudieron descargar ${n} archivos.`);

// Fotos que faltan en una meta o en un resultado; lo que no tenga la forma esperada se descarta. Pura.
export function fotosQueFaltan(x: any): FotoFallida[] {
  const lista = x?.fotos?.fallidas;
  return Array.isArray(lista) ? lista.filter((f) => f && typeof f.nombre === "string" && typeof f.pagina === "string") : [];
}

// Lo que falta en una descarga con fallos: archivos, fotos o las dos cosas. Pura.
function mensajeFaltantes(archivos: number, fotos: number): string {
  const partes = [];
  if (archivos > 0 || fotos === 0) partes.push(mensajeFallidas(archivos));
  if (fotos > 0) partes.push(fotos === 1 ? "Falta 1 foto." : `Faltan ${fotos} fotos.`);
  return partes.join(" ");
}

const cuentaFotos = (n: number) => (n === 1 ? "1 foto" : `${n} fotos`);

// Lo que ocupan las fotos según medirFotos. Pura.
export function textoMedida(m: any): string {
  if (m?.estado !== "lista") return "No se pudo calcular cuánto ocupan las fotos. Puedes descargar sin ellas o volver a marcar la casilla.";
  const n = numero(m.cuantas);
  if (n === 0) return m.aproximado === true ? "No se encontraron fotos, pero alguna página no se pudo leer." : "No hay fotos en las páginas que puedes leer.";
  const texto = numero(m.bytes) > 0 ? `${cuentaFotos(n)}, ${formatearBytes(m.bytes)}` : cuentaFotos(n);
  return m.aproximado === true ? `Al menos ${texto}` : texto;
}

// Con fotos ya guardadas: actualizar sin la casilla las quita. Pura.
function avisoFotosGuardadas(meta: any): string {
  const n = numero(meta?.fotos?.guardadas);
  if (n > 0) return `Tu descarga tiene ${cuentaFotos(n)}. Si la actualizas sin marcar la casilla, se quitan.`;
  return fotosQueFaltan(meta).length > 0 ? "Para volver a intentar las fotos, marca la casilla." : "";
}

const MOTIVOS: Record<string, string> = { espacio: "no hay espacio en el dispositivo", falta: "ya no existe", fallo: "no se pudo descargar", acceso: "se quitó porque cambiaron tus permisos" };

function detallesDe(meta: any, marca: unknown, zona?: string): Array<[string, string]> {
  const d: Array<[string, string]> = [];
  d.push(["Ocupa", formatearBytes(meta.bytes)]);
  d.push(["Última descarga", formatearFecha(meta.fecha, zona)]);
  if (meta.paginas !== undefined && meta.paginas !== null) d.push(["Páginas", String(meta.paginas)]);
  else d.push(["Archivos", String(meta.guardadas ?? 0)]);
  if (meta.fotos && typeof meta.fotos === "object") d.push(["Fotos", String(numero(meta.fotos.guardadas))]);
  if (numero(meta.fallidas) > 0) d.push(["Fallaron", String(numero(meta.fallidas))]);
  d.push(["Almacenamiento", meta.persistente === true ? "Persistente" : "Puede borrarse si el dispositivo necesita espacio"]);
  const vence = venceDescarga(marca);
  if (vence !== null) d.push(["Vence", formatearFecha(vence, zona)]);
  return d;
}

// Qué se muestra en cada estado. Pura.
export function vistaPara({ estado, meta, marca, versionSitio, avance, zona, fallidas, fotosFallidas }: Entrada = {}): Vista {
  const clave = typeof estado === "string" && Object.hasOwn(ESTADOS, estado) ? estado : "fallo";
  const e = ESTADOS[clave];
  const hayMeta = !!meta && typeof meta === "object";
  let mensaje = e.mensaje;
  if (clave === "parcial") mensaje = `${mensajeFaltantes(hayMeta ? numero(meta.fallidas) : 0, fotosQueFaltan(meta).length)} ${mensaje}`;
  if (clave === "incompleta") mensaje = `${mensajeFaltantes(numero(fallidas), numero(fotosFallidas))} ${mensaje}`;
  let detalles: Array<[string, string]> = [];
  let borrar = false;
  if ((clave === "lista" || clave === "sin-marca" || clave === "parcial") && hayMeta) {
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
  return { insignia: { texto: e.texto, tono: e.tono }, mensaje, detalles, progreso, descargar: e.descargar, borrar, entrar: clave === "sesion" || clave === "sin-marca", version, anuncio };
}

// ---------- controlador ----------

type Acciones = {
  descargar: (deps: any) => Promise<any>;
  leerDescarga: (caches: any) => Promise<any>;
  borrarDescarga: (caches: any) => Promise<void>;
  consultarVersion: (deps: any) => Promise<string | null>;
  leerMarca: (caches: any) => Promise<number | null>;
  medirFotos: (deps: any) => Promise<any>;
};

type Deps = {
  caches?: any;
  fetch?: any;
  storage?: any;
  origen?: string;
  ahora?: () => number;
  zona?: string;
  confirmar?: (texto: string) => boolean;
  esperaMarcaMs?: number;
  acciones?: Partial<Acciones>;
};

const PREGUNTA_BORRAR = "¿Borrar la descarga de este dispositivo? Para leer sin conexión tendrás que descargarla otra vez.";
const NO_SE_BORRO = "No se pudo borrar la descarga. Vuelve a intentarlo.";
// Base renueva la marca en paralelo tras /auth/me; en la primera visita puede llegar un poco después.
const ESPERA_MARCA_MS = 1500;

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
      fotos: $("fotos"),
      fotosOpcion: $("fotos-opcion"),
      fotosTamano: $("fotos-tamano"),
      fotosFaltan: $("fotos-faltan"),
    };
    const a: Acciones = { descargar, leerDescarga, borrarDescarga, consultarVersion, leerMarca, medirFotos, ...(deps.acciones ?? {}) };
    const { caches, fetch, storage, origen, zona } = deps;
    const ahora = deps.ahora ?? Date.now;

    let meta: any = null;
    let marca: number | null = null;
    let versionSitio: string | null = null;
    let enCurso = false;
    let borradoFallido = false;
    // Archivos fallidos de la última descarga «incompleta» (la anterior completa sigue y es la que se muestra).
    let fallidasIncompleta = 0;
    let fotosIncompleta: FotoFallida[] = [];
    // Medida de las fotos en curso; null si no hay ninguna. La respuesta de otra medida no cuenta.
    let midiendo: AbortController | null = null;
    // La última medida falló: su aviso se queda hasta el siguiente cambio de la casilla o la siguiente descarga.
    let fotosSinMedir = false;
    // Estado con que terminó el último clic en Descargar (null si no hubo o se borró después): la respuesta tardía de
    // la versión lo conserva en lugar de volver al estado base de lo guardado.
    let ultimoEstado: string | null = null;
    let sesionVencida = false; // una medida dijo que la sesión venció mientras se descargaba o se borraba

    const anunciar = (texto: string) => {
      if (el.estado) el.estado.textContent = texto;
    };

    const visible = (x: any) => !!x && !x.hidden && !x.disabled;

    const pintarAvance = (av: { hechas?: unknown; total?: unknown }) => {
      const p = vistaPara({ estado: "descargando", avance: av }).progreso!;
      // Sin total todavía no hay «0 de 0»: el avance se oculta y la barra dice que se está preparando.
      const texto = p.total > 0 ? `${p.hechas} de ${p.total}` : "";
      if (el.progreso) {
        el.progreso.setAttribute("aria-valuenow", String(p.porcentaje));
        el.progreso.setAttribute("aria-valuetext", texto || "Preparando la descarga");
        el.progreso.querySelector?.(".lsc-barra")?.style?.setProperty?.("--avance", `${p.porcentaje}%`);
      }
      if (el.avance) {
        el.avance.textContent = texto;
        el.avance.hidden = p.total === 0;
      }
    };

    const decirFotos = (texto: string) => {
      if (el.fotosTamano && el.fotosTamano.textContent !== texto) el.fotosTamano.textContent = texto;
    };
    const pintarFotos = (v: Vista, faltan: FotoFallida[]) => {
      if (el.fotosOpcion) el.fotosOpcion.hidden = v.descargar === null && v.progreso === null;
      if (el.fotos) el.fotos.disabled = v.progreso !== null;
      if (el.fotos && !el.fotos.checked && !fotosSinMedir) decirFotos(avisoFotosGuardadas(meta));
      if (!el.fotosFaltan) return;
      const filas = faltan.map((f) => {
        const li = doc.createElement("li");
        li.textContent = `${f.nombre} · ${f.pagina}: ${MOTIVOS[f.motivo] ?? MOTIVOS.fallo}`;
        return li;
      });
      el.fotosFaltan.replaceChildren(...filas);
      el.fotosFaltan.hidden = filas.length === 0;
    };

    const pintar = (v: Vista, faltan: FotoFallida[] = []) => {
      pintarFotos(v, faltan);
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
          el.descargar.disabled = midiendo !== null;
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

    const vistaActual = (estado: string) => vistaPara({ estado, meta, marca, versionSitio, zona, fallidas: fallidasIncompleta, fotosFallidas: fotosIncompleta.length });
    // Las fotos que faltan solo se nombran junto al mensaje que dice cuántas son.
    const faltanEn = (estado: string) => (estado === "incompleta" ? fotosIncompleta : estado === "parcial" ? fotosQueFaltan(meta) : []);
    let sinMarca = false;
    // Una descarga guardada a la que le faltan archivos o fotos nunca se muestra como «Lista».
    const estadoBase = () => (sinMarca ? "sin-marca" : !meta ? "sin-descargar" : numero(meta.fallidas) > 0 || fotosQueFaltan(meta).length > 0 ? "parcial" : "lista");

    // Siempre apagada al abrir, aunque el navegador recuerde el formulario.
    if (el.fotos) el.fotos.checked = false;
    // Al abrir: neutro hasta saber qué hay (síncrono, antes del primer await).
    pintar(vistaPara({ estado: "comprobando" }));
    if (caches === undefined || caches === null) {
      // Sin Cache API no hay nada que descargar ni borrar: no se conectan los botones.
      pintar(vistaPara({ estado: "sin-soporte" }));
      return;
    }
    const leerLaMarca = async () => {
      try {
        return await a.leerMarca(caches);
      } catch {
        return null;
      }
    };
    try {
      meta = await a.leerDescarga(caches);
    } catch {
      meta = null;
    }
    marca = await leerLaMarca();
    if (marca === null) {
      const espera = typeof deps.esperaMarcaMs === "number" && Number.isFinite(deps.esperaMarcaMs) && deps.esperaMarcaMs >= 0 ? deps.esperaMarcaMs : ESPERA_MARCA_MS;
      await new Promise((r) => setTimeout(r, espera));
      marca = await leerLaMarca();
      sinMarca = marca === null;
    }
    pintar(vistaActual(estadoBase()), faltanEn(estadoBase()));

    el.fotos?.addEventListener?.("change", async () => {
      if (enCurso) return;
      midiendo?.abort();
      midiendo = null;
      fotosSinMedir = false;
      if (!el.fotos.checked) {
        if (el.descargar) el.descargar.disabled = false;
        decirFotos(avisoFotosGuardadas(meta));
        return;
      }
      const esta = new AbortController();
      midiendo = esta;
      if (el.descargar) el.descargar.disabled = true;
      decirFotos("Calculando…");
      let medida: any = null;
      try {
        medida = await a.medirFotos({ caches, fetch, origen, signal: esta.signal });
      } catch {}
      // Una medida cancelada ya no cuenta, salvo que diga que la sesión venció: entonces lo guardado se borró de verdad.
      if (midiendo !== esta && medida?.estado !== "sesion") return;
      if (medida?.estado === "sesion" && enCurso) {
        sesionVencida = true;
        if (midiendo === esta) {
          midiendo = null;
          el.fotos.checked = false;
        }
        return;
      }
      if (midiendo !== esta) midiendo?.abort();
      midiendo = null;
      if (medida?.estado !== "lista") el.fotos.checked = false;
      if (medida?.estado === "sesion") {
        // medirFotos ya borró lo guardado.
        const foco = doc.activeElement;
        meta = null;
        ultimoEstado = "sesion";
        const v = vistaActual("sesion");
        pintar(v);
        anunciar(v.anuncio);
        recolocarFoco(foco);
        return;
      }
      fotosSinMedir = medida?.estado !== "lista";
      if (el.descargar) el.descargar.disabled = false;
      decirFotos(textoMedida(medida));
    });

    el.descargar?.addEventListener?.("click", async () => {
      if (enCurso || sinMarca || midiendo) return;
      enCurso = true;
      borradoFallido = false;
      const foco = doc.activeElement;
      const conFotos = el.fotos?.checked === true;
      fotosSinMedir = false;
      sesionVencida = false;
      let estado = "fallo";
      try {
        pintar(vistaPara({ estado: "descargando", avance: { hechas: 0, total: 0 } }));
        // El botón queda desactivado: si tenía el foco, pasa a la barra (tabindex="-1") y no cae a body.
        try {
          if (foco === el.descargar) el.progreso?.focus?.();
        } catch {}
        anunciar(vistaPara({ estado: "descargando" }).anuncio);
        let r: any;
        try {
          r = await a.descargar({ caches, fetch, storage, origen, ahora, alAvanzar: (av: any) => pintarAvance(av), ...(conFotos ? { fotos: true } : {}) });
        } catch {
          r = { estado: "fallo" };
        }
        estado = typeof r?.estado === "string" ? r.estado : "fallo";
        fallidasIncompleta = estado === "incompleta" ? numero(r.fallidas) : 0;
        fotosIncompleta = estado === "incompleta" ? fotosQueFaltan(r) : [];
        if (estado === "lista" || estado === "parcial") {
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
      if (sesionVencida && !meta) estado = "sesion";
      ultimoEstado = estado;
      const v = vistaActual(estado);
      pintar(v, faltanEn(estado));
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
      sesionVencida = false;
      try {
        await a.borrarDescarga(caches);
      } catch {}
      try {
        meta = await a.leerDescarga(caches);
      } catch {
        meta = null;
      }
      enCurso = false;
      ultimoEstado = sesionVencida && !meta ? "sesion" : null;
      fallidasIncompleta = 0;
      fotosIncompleta = [];
      borradoFallido = !!meta;
      if (meta) {
        // El borrado no se completó: se sigue mostrando lo que queda, con el error a la vista y el foco en Borrar.
        pintar({ ...vistaActual(estadoBase()), mensaje: NO_SE_BORRO }, faltanEn(estadoBase()));
        anunciar(NO_SE_BORRO);
        try {
          el.borrar?.focus?.();
        } catch {}
        return;
      }
      const v = vistaActual(ultimoEstado ?? estadoBase());
      pintar(v);
      anunciar(ultimoEstado ? v.anuncio : "Se borró la descarga.");
      try {
        (visible(el.descargar) ? el.descargar : el.entrar)?.focus?.();
      } catch {}
    });

    // Versión del sitio para el aviso de versión nueva.
    try {
      versionSitio = await a.consultarVersion({ fetch, origen });
    } catch {
      versionSitio = null;
    }
    if (!enCurso) {
      const estado = ultimoEstado ?? estadoBase();
      const v = vistaActual(estado);
      pintar(borradoFallido ? { ...v, mensaje: NO_SE_BORRO } : v, faltanEn(estado));
    }
  } catch {}
}
