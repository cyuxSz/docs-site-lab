// Códigos de Electrónica y Mecánica sin conexión: se buscan en la descarga del dispositivo. Las lecturas pasan por el service
// worker, que solo entrega copias vigentes; la descarga nunca incluye proyectos restringidos.
import { codigoDeConsulta, hallarCodigo } from "./codigos-hardware.ts";
import { CLAVE_META, esLecturaHardware, PREFIJO_DESCARGA, urlHardware } from "./descarga.ts";

const LOTE = 20;
const MAX_PAGINAS = 200;

interface Deps {
  caches?: Pick<CacheStorage, "keys" | "open">;
  pedir: (url: string, init?: RequestInit) => Promise<Response>;
  origen: string;
  signal?: AbortSignal; // la consulta ya no interesa: se deja de leer
}

/** ¿Se pueden buscar palabras sin red? Solo con el índice de Pagefind en una descarga vigente: lo visitado guarda trozos sueltos. */
export async function hayIndiceDescargado({ caches, pedir, origen }: Deps): Promise<boolean> {
  if (!caches) return false;
  const url = `${origen}/pagefind/pagefind-entry.json`;
  for (const nombre of (await caches.keys()).filter((n) => n.startsWith(PREFIJO_DESCARGA))) {
    const cache = await caches.open(nombre);
    const nota = await (await cache.match(CLAVE_META))?.json().catch(() => null);
    if (!nota || nota.sinBusqueda) continue; // a medias, o le falta algún archivo del índice
    for (const clave of await cache.keys()) {
      if (clave.url === url) return pedir(url, { credentials: "same-origin" }).then((r) => r.ok, () => false);
    }
  }
  return false;
}

/** Misma forma que `codigos` en la respuesta de /api/hardware?buscar=; null si no hay páginas descargadas que leer. */
export async function buscarEnDescarga(texto: string, { caches, pedir, origen, signal }: Deps): Promise<{ paginas: Record<string, unknown>[]; total: number; parcial: boolean } | null> {
  const codigo = codigoDeConsulta(texto);
  if (!codigo || !caches) return null;
  let fallos = false; // algo no se pudo leer; un 403 o un 404 no cuentan: esa página ya no está para esta persona
  const leer = async (url: string) => {
    try {
      const r = await pedir(url, { credentials: "same-origin", signal });
      if (r.ok) return await r.json();
      if (r.status !== 403 && r.status !== 404) fallos = true;
    } catch {
      fallos = true;
    }
    return null;
  };
  const areas = new Map<string, { proyecto: string; disciplina: string }>();
  for (const nombre of (await caches.keys()).filter((n) => n.startsWith(PREFIJO_DESCARGA))) {
    for (const { url } of await (await caches.open(nombre)).keys()) {
      if (!esLecturaHardware(url, origen)) continue;
      const q = new URL(url).searchParams;
      if (!q.has("pagina")) areas.set(url, { proyecto: q.get("proyecto")!, disciplina: q.get("disciplina")! });
    }
  }
  const indices = await Promise.all([...areas.values()].map(async (a) => ({ ...a, indice: await leer(urlHardware(a.proyecto, a.disciplina)) })));
  if (signal?.aborted) return null;
  if (!indices.some((a) => Array.isArray(a.indice?.paginas))) return null;
  const todas = indices
    .flatMap(({ proyecto, disciplina, indice }) => (Array.isArray(indice?.paginas) ? indice.paginas : []).map((p: any) => ({ proyecto, disciplina, slug: String(p?.slug ?? "") })));
  const paginas = todas.slice(0, MAX_PAGINAS);
  const halladas: Record<string, unknown>[] = [];
  for (let i = 0; i < paginas.length; i += LOTE) {
    if (signal?.aborted) return null;
    const lote = paginas.slice(i, i + LOTE);
    const leidas = await Promise.all(lote.map((p) => leer(urlHardware(p.proyecto, p.disciplina, p.slug))));
    if (signal?.aborted) return null;
    lote.forEach((p, n) => {
      const { titulo, md } = leidas[n]?.pagina ?? {};
      const hallado = typeof md === "string" ? hallarCodigo(String(titulo ?? ""), md, codigo) : null;
      if (hallado) halladas.push({ ...p, titulo, ...hallado });
    });
  }
  return { paginas: halladas, total: halladas.length, parcial: fallos || todas.length > MAX_PAGINAS };
}
