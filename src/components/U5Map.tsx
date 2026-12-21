import { useMemo } from "react";
import type { GraphCategory, GraphEdge, GraphNode } from "../lib/graph";
import { modeloDot } from "../lib/u5-dot";
import "./U5Map.css";

interface Props {
  nodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
  groups: readonly GraphCategory[];
  onSelect: (id: string) => void;
}

export default function U5Map({ nodes, edges, groups, onSelect }: Props) {
  const modelo = useMemo(() => modeloDot(nodes, edges), [nodes, edges]);
  const porId = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  const etiqueta = (id: string) => porId.get(id)?.label ?? id;
  const destinos = (e: (typeof modelo.enlaces)[number]) => (
    <li key={e.target}>
      <span aria-hidden="true">→</span>
      <span><span className="sr-only">Hacia </span>{etiqueta(e.target)}</span>
      <span className="u5-map-link-count">
        {e.cantidad > 0 && <small aria-label={`${e.cantidad} conexiones registradas`}>{e.cantidad}</small>}
        {e.previstas && <small className="u5-map-plan">{e.previstas} {e.previstas === 1 ? "prevista" : "previstas"}</small>}
      </span>
    </li>
  );
  const guardar = () => {
    const url = URL.createObjectURL(new Blob([modelo.dot], { type: "text/vnd.graphviz;charset=utf-8" }));
    const enlace = document.createElement("a");
    enlace.href = url;
    enlace.download = "vanttec-mapa.dot";
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (modelo.bloques.length === 0) {
    return <p className="u5-map-empty" role="status">No hay elementos visibles con estos filtros.</p>;
  }
  return (
    <div className="u5-map" aria-label="Dependencias por bloque">
      <p className="u5-map-note">Las flechas muestran conexiones entre bloques. Si activas el plan, las conexiones previstas se indican por separado.</p>
      <ul className="u5-map-grid" aria-label="Bloques del mapa">
        {modelo.bloques.map((bloque) => {
          const salidas = modelo.enlaces.filter((e) => e.source === bloque.id);
          const meta = porId.get(bloque.id);
          return (
            <li key={bloque.id} className="u5-map-card">
              <details>
                <summary><span><strong>{etiqueta(bloque.id)}</strong><small>{bloque.nodos.length} {bloque.nodos.length === 1 ? "elemento" : "elementos"}</small></span></summary>
                <ul className="u5-map-nodes" aria-label={`Elementos de ${etiqueta(bloque.id)}`}>
                  {bloque.nodos.map((n) => <li key={n.id}><button type="button" onClick={() => onSelect(n.id)}>{n.label}{n.soloPlan ? " (previsto)" : ""}</button></li>)}
                </ul>
              </details>
              {meta?.hint && <p className="u5-map-hint">{meta.hint}</p>}
              {salidas.length > 0 && <ul className="u5-map-links" aria-label={`Conexiones salientes de ${etiqueta(bloque.id)}`}>
                {salidas.slice(0, 2).map(destinos)}
              </ul>}
              {salidas.length > 2 && <details className="u5-map-more"><summary>+{salidas.length - 2} {salidas.length === 3 ? "destino" : "destinos"}</summary>
                <ul className="u5-map-links" aria-label="Más conexiones salientes">
                  {salidas.slice(2).map(destinos)}
                </ul>
              </details>}
            </li>
          );
        })}
      </ul>
      <button type="button" className="rg-tool" onClick={guardar}>Descargar DOT</button>
    </div>
  );
}
