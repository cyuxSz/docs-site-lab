// Mapa de dependencias sobre el grafo: los mismos nodos visibles, por secciones o como circuito de puntos.
import { useMemo } from "react";
import type { GraphData } from "../lib/graph";
import type { compararConfigs } from "../lib/comparar";
import { compartenConfiguracion } from "../lib/u5-dot";
import U5Map from "./U5Map";
import U5CircuitPreview from "./U5CircuitPreview";

interface Props {
  data: GraphData;
  capas: boolean;
  /** Nodos que se ven, con los del plan si está activo. */
  visibles: Set<string>;
  /** Los que se ven sin contar el plan. */
  reales: Set<string>;
  plan: boolean;
  comparacion: ReturnType<typeof compararConfigs> | null;
  circuito: boolean;
  onCircuito: (circuito: boolean) => void;
  onElegir: (id: string) => void;
}

export default function MapaDependencias({ data, capas, visibles, reales, plan, comparacion, circuito, onCircuito, onElegir }: Props) {
  const resumen = useMemo(() => {
    const aLaVista = (e: { source: string; target: string }) => visibles.has(e.source) && visibles.has(e.target);
    const comparten = (e: { source: string; target: string }) =>
      !comparacion || compartenConfiguracion(comparacion.lado.get(e.source), comparacion.lado.get(e.target));
    const deReales = (e: { source: string; target: string }) =>
      reales.has(e.source) && reales.has(e.target) && comparten(e);
    const flujo = data.flowEdges ?? data.edges;
    const principales = capas ? flujo : data.edges;
    const previstos = plan ? (capas ? data.planFlowEdges : data.planEdges) ?? [] : [];
    return {
      nodes: data.nodes.filter((n) => visibles.has(n.id)),
      edgeDot: [...principales.filter(deReales), ...previstos.filter((e) => aLaVista(e) && comparten(e))],
      edgeCircuito: flujo.filter(deReales),
    };
  }, [data, visibles, reales, capas, plan, comparacion]);
  return (
    <section className="u5-overview" aria-labelledby="formato-mapa-titulo">
      <header className="u5-overview-head">
        <h2 id="formato-mapa-titulo">Mapa de dependencias</h2>
        <a href="#grafo-interactivo">Ir al grafo interactivo ↓</a>
      </header>
      {data.view === "ros" && (
        <div className="u5-map-switch" role="group" aria-label="Formato del mapa">
          <button type="button" aria-pressed={!circuito} onClick={() => onCircuito(false)}>Por secciones</button>
          <button type="button" aria-pressed={circuito} onClick={() => onCircuito(true)}>Circuito de puntos</button>
        </div>
      )}
      {comparacion && <p className="u5-map-note">En comparación, solo se muestran conexiones cuyos dos extremos comparten al menos una configuración.</p>}
      {circuito && data.view === "ros" ? (
        <U5CircuitPreview nodes={resumen.nodes} edges={resumen.edgeCircuito} onSelect={onElegir} />
      ) : (
        <U5Map nodes={resumen.nodes} edges={resumen.edgeDot} groups={data.groups} onSelect={onElegir} />
      )}
    </section>
  );
}
