export type ValorAriaCurrent = "page" | "true" | undefined;

const normalizarRuta = (ruta: string) => (ruta.length > 1 ? ruta.replace(/\/+$/, "") : ruta);

/**
 * Calcula `aria-current` para una pestaña de sección en Base.astro:
 * `"page"` si corresponde a `current` y su `href` coincide con `rutaActual`,
 * `"true"` si corresponde a `current` en otra página de la sección,
 * o `undefined` en el resto de casos.
 */
export function ariaPestana(
  pestana: string,
  current: string | undefined,
  rutaActual: string | undefined,
  href: string | undefined,
): ValorAriaCurrent {
  if (!current || !href || pestana !== current) return undefined;
  if (!rutaActual) return "true";
  return normalizarRuta(rutaActual) === normalizarRuta(href) ? "page" : "true";
}
