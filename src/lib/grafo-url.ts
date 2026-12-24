// Estado del grafo en la dirección: qué se lee al abrir y qué se escribe al cambiar vista, filtros, nodo o modo.
import { escribirFiltrosUrl, leerFiltrosUrl, type FiltrosEstado } from "./estados.ts";
import { escribirCompararUrl } from "./comparar.ts";
import { escribirCaminoUrl } from "./camino.ts";
import { sinContextoRama } from "./rama-elegida.ts";

export function readParams(search: string, retirada = false) {
  const limpio = retirada ? sinContextoRama(search) : search;
  const q = new URLSearchParams(limpio);
  const ramaRetirada = retirada ? new URLSearchParams(search).get("rama") : null;
  return { view: q.get("vista"), config: retirada ? "all" : q.get("config"), node: q.get("node"), seccion: q.get("seccion"), filtros: leerFiltrosUrl(limpio), search: limpio, retirada, ramaRetirada };
}

export type ParConfigs = [string, string];
export interface CaminoSel { desde: string | null; hasta: string | null }

export function writeParams(view: string, config: string, node: string | null, seccion: string | null, filtros: FiltrosEstado, comparar: ParConfigs | null, camino: CaminoSel | null, ramaEnUrl: string | null) {
  const q = new URLSearchParams(location.search);
  escribirFiltrosUrl(q, filtros);
  escribirCompararUrl(q, comparar && comparar[0] !== comparar[1] ? comparar : null);
  escribirCaminoUrl(q, camino?.desde && camino.hasta ? { desde: camino.desde, hasta: camino.hasta } : null);
  if (view === "ros") {
    q.delete("vista");
    if (ramaEnUrl) q.set("rama", ramaEnUrl);
  } else {
    q.set("vista", view);
    q.delete("rama");
  }
  // Distingue «Todo el repo» elegido de un enlace sin configuración, que abre el recorrido inicial.
  if (config === "all" && view !== "ros") q.delete("config");
  else q.set("config", config);
  node ? q.set("node", node) : q.delete("node");
  seccion ? q.set("seccion", seccion) : q.delete("seccion");
  reemplazarParametros(q);
}

export function reemplazarParametros(q: URLSearchParams) {
  const s = q.toString();
  history.replaceState(history.state, "", `${location.pathname}${s ? `?${s}` : ""}${location.hash}`);
}
