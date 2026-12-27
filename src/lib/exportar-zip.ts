// Descargar una disciplina en .zip: lee sus páginas y adjuntos con las APIs de siempre (los permisos los comprueba el servidor)
// y arma el archivo en el navegador, un adjunto a la vez. Sin DOM: `fetch` va inyectado. Lo cubre tests/ola6-descargar.test.mjs.
//
//   01-placa.md, 02-….md          una página por archivo, en el orden del índice
//   adjuntos/<id>/<nombre>        la carpeta con el identificador deja que «Importar» sepa de qué bloque es cada uno
//   manifiesto.json               datos de cada página y, si algo falló, qué falta
import { sanearNombre } from "../../lib/archivos-nombre.mjs";
import { alAbortar, mensajeError, TIMEOUT_API_MS, urlPagina } from "./hardware-editor.ts";
import { adjuntosDeBloques, LIMITES, MANIFIESTO, recorrer, separarFrontmatter, tamano, tituloDeMd } from "./importar-plan.ts";

// ---------- zip ----------

const TABLA_CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
// CRC-32 por trozos: se empieza con 0 y se pasa el resultado anterior.
export function crc32(bytes: Uint8Array, previo = 0): number {
  let c = ~previo;
  for (let i = 0; i < bytes.length; i++) c = TABLA_CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

export interface EntradaSalida {
  nombre: string;
  datos: Blob;
  crc: number;
}
const MAX_32 = 0xffffffff;

// Zip sin comprimir. Los datos quedan como Blob de principio a fin: el navegador puede tenerlos en disco y no en memoria.
export function crearZip(entradas: EntradaSalida[], fecha: Date): Blob {
  const partes: BlobPart[] = [];
  const central: BlobPart[] = [];
  const hora = (fecha.getHours() << 11) | (fecha.getMinutes() << 5) | (fecha.getSeconds() >> 1);
  const dia = (Math.max(0, fecha.getFullYear() - 1980) << 9) | ((fecha.getMonth() + 1) << 5) | fecha.getDate();
  let pos = 0;
  let tamCentral = 0;
  for (const { nombre, datos, crc } of entradas) {
    const n = new TextEncoder().encode(nombre);
    const comunes = (v: DataView, o: number) => {
      v.setUint16(o, 20, true);
      v.setUint16(o + 2, 0x800, true); // nombres en UTF-8
      v.setUint16(o + 6, hora, true);
      v.setUint16(o + 8, dia, true);
      v.setUint32(o + 10, crc, true);
      v.setUint32(o + 14, datos.size, true);
      v.setUint32(o + 18, datos.size, true);
      v.setUint16(o + 22, n.length, true);
    };
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    comunes(local, 4);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    comunes(cd, 6);
    cd.setUint32(42, pos, true);
    partes.push(local.buffer as ArrayBuffer, n, datos);
    central.push(cd.buffer as ArrayBuffer, n);
    pos += 30 + n.length + datos.size;
    tamCentral += 46 + n.length;
    if (pos + tamCentral > MAX_32) throw new Error("zip demasiado grande");
  }
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true);
  fin.setUint16(8, entradas.length, true);
  fin.setUint16(10, entradas.length, true);
  fin.setUint32(12, tamCentral, true);
  fin.setUint32(16, pos, true);
  return new Blob([...partes, ...central, fin.buffer as ArrayBuffer], { type: "application/zip" });
}

// ---------- texto de cada página ----------

export interface PaginaDescargada {
  slug: string;
  titulo: string;
  md: string;
  autor: string;
  actualizado: string;
  version: number;
  estado: string;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Identificador del adjunto de este proyecto al que apunta un enlace; null si es otra cosa.
export function idDeEnlace(destino: string, proyecto: string): string | null {
  const m = /^\/api\/archivos\/?\?([^#]*)(?:#.*)?$/.exec(destino);
  if (!m) return null;
  const q = new URLSearchParams(m[1].replace(/&amp;/g, "&"));
  const id = q.get("id") ?? "";
  return [...q].length === 2 && q.get("proyecto") === proyecto && UUID.test(id) ? id.toLowerCase() : null;
}

// Adjuntos que usa una página, en enlaces, imágenes y bloques.
export function adjuntosDePagina(md: string, proyecto: string): string[] {
  const ids = new Set(adjuntosDeBloques(md));
  recorrer(md, ({ destino }) => {
    const id = idDeEnlace(destino, proyecto);
    if (id) ids.add(id);
    return null;
  });
  return [...ids];
}

// Nombre del .md. El número conserva el orden del índice al importar; un slug con pinta de identificador de Notion no se usa,
// porque el importador trataría sus primeras líneas como propiedades.
export function nombrePagina(slug: string, i: number, total: number): string {
  const n = String(i + 1).padStart(Math.max(2, String(total).length), "0");
  return `${n}-${/(?:^|-)[0-9a-f]{32}$/.test(slug) ? "pagina" : slug}.md`;
}

// El md con los adjuntos y las demás páginas como rutas relativas. Si el título no se puede deducir del texto (o el texto empieza
// por una cabecera que el importador quitaría), va delante en una cabecera propia, que es lo único que el importador retira.
export function mdParaZip(p: { titulo: string; md: string }, archivo: string, ctx: { proyecto: string; disciplina: string; rutas: Map<string, string>; paginas: Map<string, string> }): string {
  const enlaces = new Map([...ctx.paginas].map(([slug, ruta]) => [urlPagina(ctx.proyecto, ctx.disciplina, slug), ruta]));
  const md = recorrer(p.md, ({ imagen, definicion, destino, crudo }) => {
    const id = idDeEnlace(destino, ctx.proyecto);
    const ruta = id ? ctx.rutas.get(id) : imagen ? undefined : enlaces.get(destino);
    if (!ruta) return null;
    const i = crudo.indexOf(destino, crudo.indexOf(definicion ? "]:" : "](") + 2);
    const ancla = id ? /#.*$/.exec(destino)?.[0] ?? "" : ""; // «#page=2» de un PDF
    return crudo.slice(0, i) + ruta + ancla + crudo.slice(i + destino.length);
  });
  const leido = md.replace(/\r\n/g, "\n"); // así lo lee el importador
  if (separarFrontmatter(leido).md === leido && tituloDeMd(leido, archivo) === p.titulo) return md;
  return `---\ntitle: ${JSON.stringify(p.titulo)}\n---\n\n${md}`;
}

// ---------- descarga ----------

export interface Fallo {
  clave: string;
  nombre: string;
  motivo: string;
}
export interface EstadoDescarga {
  completa: boolean;
  fallos: Fallo[];
  detenida: string; // por qué se paró del todo; vacío si se intentó con todo
  paginas: number;
  adjuntos: number;
}
export type ProgresoDescarga = { tipo: "pagina" | "adjunto"; n: number; de: number; nombre: string };

export interface OpcionesDescarga {
  proyecto: string;
  disciplina: string;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  alProgreso?: (p: ProgresoDescarga) => void;
  ahora?: () => Date;
  plazoMs?: number; // sin recibir nada durante este tiempo, se corta
}

class Detenida extends Error {}
const MOTIVO_FALTA = "ya no está en el portal";
const MOTIVO_CORTADO = "llegó incompleto";
const MENSAJE_CANCELADA = "Descarga cancelada.";
const MENSAJE_CUENTA = "La sesión cambió de cuenta. Recarga la página y vuelve a descargar.";
// Con esta cabecera el service worker no contesta con una copia guardada: la descarga lleva solo lo que hay ahora en el portal.
const CABECERAS = { "x-vtdocs-descarga": "1" };

export function crearDescarga({ proyecto, disciplina, fetch, alProgreso = () => {}, ahora = () => new Date(), plazoMs = TIMEOUT_API_MS }: OpcionesDescarga) {
  let indice: { slug: string; titulo: string }[] = [];
  let cuenta: string | null = null;
  const paginas = new Map<string, PaginaDescargada>();
  const adjuntos = new Map<string, { nombre: string; datos: Blob; crc: number }>();
  let fallos: Fallo[] = [];
  let detenida = "";
  let terminada = false;

  // Una lectura completa, trozo a trozo. El plazo se renueva con cada trozo. Lanza Detenida si no tiene sentido seguir.
  async function leer(url: string, senal: AbortSignal): Promise<{ status: number; datos: Blob; crc: number }> {
    if (senal.aborted) throw new Detenida(MENSAJE_CANCELADA);
    const ctl = new AbortController();
    alAbortar(senal, () => ctl.abort());
    let reloj: ReturnType<typeof setTimeout> | undefined;
    const armar = () => {
      clearTimeout(reloj);
      reloj = setTimeout(() => ctl.abort(), plazoMs);
    };
    armar();
    try {
      const res = await fetch(url, { method: "GET", credentials: "same-origin", cache: "no-store", headers: CABECERAS, signal: ctl.signal });
      if (res.status === 401 || res.status === 403) throw new Detenida(res.status === 401 ? mensajeError(401) : "No tienes acceso a este proyecto.");
      const partes: BlobPart[] = [];
      let crc = 0;
      const lector = res.body?.getReader();
      while (lector) {
        const { done, value } = await lector.read();
        if (done) break;
        armar();
        crc = crc32(value, crc);
        partes.push(value as Uint8Array<ArrayBuffer>);
      }
      return { status: res.status, datos: new Blob(partes), crc };
    } catch (e) {
      if (senal.aborted) throw new Detenida(MENSAJE_CANCELADA);
      throw e;
    } finally {
      clearTimeout(reloj);
    }
  }
  async function leerJson(url: string, senal: AbortSignal): Promise<{ status: number; json: any }> {
    const r = await leer(url, senal);
    const json = r.status === 200 ? JSON.parse(await r.datos.text()) : null;
    // Si alguien entró con otra cuenta en otra pestaña, no se mezclan las lecturas de las dos.
    if (typeof json?.yo === "string") {
      cuenta ??= json.yo.toLowerCase();
      if (json.yo.toLowerCase() !== cuenta) throw new Detenida(MENSAJE_CUENTA);
    }
    return { status: r.status, json };
  }
  const urlHardware = (extra: Record<string, string> = {}) => `/api/hardware/?${new URLSearchParams({ proyecto, disciplina, ...extra })}`;
  const motivoDe = (status: number) => (status === 404 ? MOTIVO_FALTA : mensajeError(status));

  // Hace `fn` y, si falla, lo apunta y sigue con lo demás.
  async function intentar(clave: string, nombre: string, fn: () => Promise<string | void>) {
    let motivo: string | void;
    try {
      motivo = await fn();
    } catch (e) {
      if (e instanceof Detenida) throw e;
      motivo = mensajeError("red");
    }
    if (motivo) fallos.push({ clave, nombre, motivo });
  }

  async function recorrerTodo(senal: AbortSignal) {
    const r = await leerJson(urlHardware(), senal).catch((e) => {
      throw e instanceof Detenida ? e : new Detenida(mensajeError("red"));
    });
    if (!Array.isArray(r.json?.paginas)) throw new Detenida(mensajeError(r.status === 200 ? 0 : r.status));
    indice = r.json.paginas;
    for (const slug of paginas.keys()) if (!indice.some((p) => p.slug === slug)) paginas.delete(slug);
    for (const [i, p] of indice.entries()) {
      if (paginas.has(p.slug)) continue;
      alProgreso({ tipo: "pagina", n: i + 1, de: indice.length, nombre: p.titulo });
      await intentar(`pagina:${p.slug}`, `Página «${p.titulo}»`, async () => {
        const { status, json } = await leerJson(urlHardware({ pagina: p.slug }), senal);
        const x = json?.pagina;
        if (typeof x?.md !== "string") return motivoDe(status === 200 ? 0 : status);
        paginas.set(p.slug, { slug: p.slug, titulo: String(x.titulo ?? p.titulo), md: x.md, autor: x.autor, actualizado: x.actualizado, version: x.version, estado: json.auditoria?.estado ?? "sin-auditar" });
      });
    }

    const pedidos = new Set([...paginas.values()].flatMap((p) => adjuntosDePagina(p.md, proyecto)));
    for (const id of adjuntos.keys()) if (!pedidos.has(id)) adjuntos.delete(id);
    if (!pedidos.size) return;
    // La lista dice el nombre y el tamaño de cada uno. Solo se bajan los que usa alguna página: los de la papelera no van.
    const lista = new Map<string, { nombre: string; tamano: unknown }>();
    await intentar("lista", "Los adjuntos", async () => {
      const { status, json } = await leerJson(`/api/archivos/?${new URLSearchParams({ proyecto, lista: "1" })}`, senal);
      if (!Array.isArray(json?.archivos)) return motivoDe(status === 200 ? 0 : status);
      for (const a of json.archivos) lista.set(String(a.id).toLowerCase(), { nombre: sanearNombre(a.nombre), tamano: a.tamano });
    });
    if (fallos.some((f) => f.clave === "lista")) return;
    let n = 0;
    for (const id of pedidos) {
      n++;
      if (adjuntos.has(id)) continue;
      const a = lista.get(id);
      const enPagina = [...paginas.values()].find((p) => adjuntosDePagina(p.md, proyecto).includes(id))!.titulo;
      const nombre = `${a?.nombre ?? "Un archivo"} (en «${enPagina}»)`;
      alProgreso({ tipo: "adjunto", n, de: pedidos.size, nombre: a?.nombre ?? "" });
      await intentar(`adjunto:${id}`, nombre, async () => {
        if (!a) return MOTIVO_FALTA;
        const { status, datos, crc } = await leer(`/api/archivos/?${new URLSearchParams({ proyecto, id })}`, senal);
        if (status !== 200) return motivoDe(status);
        if (typeof a.tamano === "number" && a.tamano !== datos.size) return MOTIVO_CORTADO;
        adjuntos.set(id, { nombre: a.nombre, datos, crc });
      });
    }
  }

  // Lo que quedó sin intentar porque la descarga se detuvo.
  function pendientes(): Fallo[] {
    if (!detenida) return [];
    const salida: Fallo[] = [];
    const apuntar = (clave: string, nombre: string) => {
      if (![...fallos, ...salida].some((f) => f.clave === clave)) salida.push({ clave, nombre, motivo: detenida });
    };
    for (const p of indice) if (!paginas.has(p.slug)) apuntar(`pagina:${p.slug}`, `Página «${p.titulo}»`);
    for (const p of paginas.values()) for (const id of adjuntosDePagina(p.md, proyecto)) if (!adjuntos.has(id)) apuntar(`adjunto:${id}`, `Un archivo (en «${p.titulo}»)`);
    return salida;
  }

  const estado = (): EstadoDescarga => ({ completa: terminada && !detenida && !fallos.length, fallos: [...fallos], detenida, paginas: paginas.size, adjuntos: adjuntos.size });

  return {
    estado,
    // Baja lo que falte. Llamarla otra vez reintenta solo lo que falló.
    async ejecutar(senal: AbortSignal = new AbortController().signal): Promise<EstadoDescarga> {
      fallos = [];
      detenida = "";
      terminada = false;
      try {
        await recorrerTodo(senal);
      } catch (e) {
        if (!(e instanceof Detenida)) throw e;
        detenida = e.message;
      }
      terminada = true;
      return estado();
    },
    // El .zip con lo que se haya podido bajar. `aviso`: si «Importar» no lo admitiría entero de una vez.
    async zip(): Promise<{ nombre: string; datos: Blob; aviso: string }> {
      const cuando = ahora();
      const { completa } = estado();
      const listas = indice.flatMap((p) => paginas.get(p.slug) ?? []);
      const nombres = new Map(listas.map((p, i) => [p.slug, nombrePagina(p.slug, i, listas.length)]));
      const rutas = new Map([...adjuntos].map(([id, a]) => [id, `adjuntos/${id}/${a.nombre}`]));
      const entradas: EntradaSalida[] = [];
      let grande = false;
      const texto = (nombre: string, t: string) => {
        const bytes = new TextEncoder().encode(t);
        grande ||= nombre.endsWith(".md") && bytes.length > LIMITES.md;
        entradas.push({ nombre, datos: new Blob([bytes]), crc: crc32(bytes) });
      };
      for (const p of listas) texto(nombres.get(p.slug)!, mdParaZip(p, nombres.get(p.slug)!, { proyecto, disciplina, rutas, paginas: nombres }));
      for (const [id, a] of adjuntos) entradas.push({ nombre: rutas.get(id)!, datos: a.datos, crc: a.crc });
      const manifiesto = {
        formato: 1,
        proyecto,
        disciplina,
        fecha: cuando.toISOString(),
        completo: completa,
        ...(detenida ? { detenida } : {}),
        faltan: [...fallos, ...pendientes()].map(({ clave, nombre, motivo }) => ({ nombre, motivo, ...(clave.startsWith("adjunto:") && { id: clave.slice(8) }) })),
        paginas: listas.map((p) => ({ id: p.slug, titulo: p.titulo, estado: p.estado, revision: p.version, autor: p.autor, fecha: p.actualizado, archivo: nombres.get(p.slug) })),
        adjuntos: [...adjuntos].map(([id, a]) => ({ id, nombre: a.nombre, archivo: rutas.get(id) })),
      };
      texto(MANIFIESTO, `${JSON.stringify(manifiesto, null, 2)}\n`);
      const datos = crearZip(entradas, cuando);
      const total = entradas.reduce((s, e) => s + e.datos.size, 0);
      const pasa =
        listas.length > LIMITES.paginas ? `más de ${LIMITES.paginas} páginas`
        : datos.size > LIMITES.zip || total > LIMITES.total ? `más de ${tamano(LIMITES.zip)}`
        : entradas.length > LIMITES.entradas ? `más de ${LIMITES.entradas} archivos`
        : grande ? "una página muy larga"
        : "";
      return {
        nombre: `${proyecto}-${disciplina}-${cuando.toISOString().slice(0, 10)}${completa ? "" : "-incompleto"}.zip`,
        datos,
        aviso: pasa ? `Tiene ${pasa}: «Importar» no lo admite entero de una vez.` : "",
      };
    },
  };
}
