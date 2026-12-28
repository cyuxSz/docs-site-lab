interface Resultado {
  url: string;
  meta: Record<string, string>;
  sub_results?: { url: string }[];
}

/** Fija la rama indexada, no la preferencia de quien busca. Pagefind calcula las
 * URL de subsección antes de processResult; meta.url por sí sola no las cambia. */
export function fijarRamaResultado(r: Resultado, origen: string): Resultado {
  const { rama_grafo: rama, ...meta } = r.meta;
  if (!rama) return r;
  const pagina = leerURL(r.url, origen);
  if (!pagina || pagina.origin !== origen || !/^\/[^/]+\/grafo\/$/.test(pagina.pathname)) return r;
  const fijar = (href: string) => {
    const u = leerURL(href, pagina);
    if (!u || u.origin !== origen || u.pathname !== pagina.pathname) return href;
    u.searchParams.set("rama", rama);
    return u.pathname + u.search + u.hash;
  };
  if (meta.url) meta.url = fijar(meta.url);
  return {
    ...r, meta, url: fijar(r.url),
    sub_results: r.sub_results?.map((s) => ({ ...s, url: fijar(s.url) })),
  };
}

function leerURL(href: string, base: string | URL): URL | null {
  try { return new URL(href, base); } catch { return null; }
}
