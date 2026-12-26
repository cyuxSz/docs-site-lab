import * as React from "react";
import "./U5CircuitPreview.css";
import CircuitoPuntos from "./CircuitoPuntos";

type CircuitNode = { id: string; label: string; group: string };
type CircuitEdge = { source: string; target: string; label?: string | null; kind: string };

interface Props {
  nodes: readonly CircuitNode[];
  edges: readonly CircuitEdge[];
  onSelect: (id: string) => void;
}

const PAGE_SIZE = 6;
const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function Endpoint({ node, role, onSelect }: { node: CircuitNode; role: "Origen" | "Destino"; onSelect: Props["onSelect"] }) {
  return (
    <button className="u5-circuit-node" type="button" aria-label={role + ": " + node.label + ", ver detalles"} onClick={() => onSelect(node.id)}>
      <span className="u5-circuit-role">{role}</span>
      <span>{node.label}</span>
    </button>
  );
}

function Trace({ signal }: { signal?: string }) {
  return (
    <div className="u5-circuit-connection">
      {signal && <code className="u5-circuit-signal">{signal}</code>}
      <svg className="u5-circuit-trace u5-circuit-trace-wide" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <path d="M4 7H32L46 21H65L79 7H93M88 2L93 7L88 12" />
        <circle cx="4" cy="7" r="2.5" />
      </svg>
      <svg className="u5-circuit-trace u5-circuit-trace-narrow" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
        <path d="M8 4V10L18 20V28M13 23L18 28L23 23" />
        <circle cx="8" cy="4" r="2.5" />
      </svg>
    </div>
  );
}

export default function U5CircuitPreview({ nodes, edges, onSelect }: Props) {
  const titleId = React.useId();
  const listId = React.useId();
  const [query, setQuery] = React.useState("");
  const [page, setPage] = React.useState(0);
  const connections = React.useMemo(() => {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    return edges.flatMap((edge, index) => {
      const source = byId.get(edge.source);
      const target = byId.get(edge.target);
      if (!source || !target) return [];
      const signal = edge.label?.trim();
      const searchText = normalize([source.label, source.id, target.label, target.id, signal].join(" "));
      return [{ index, source, target, signal, searchText }];
    });
  }, [nodes, edges]);
  const filter = normalize(query.trim());
  const matching = filter ? connections.filter(({ searchText }) => searchText.includes(filter)) : connections;
  const lastPage = Math.max(0, Math.ceil(matching.length / PAGE_SIZE) - 1);
  const currentPage = Math.min(page, lastPage);
  const first = currentPage * PAGE_SIZE;
  const last = Math.min(first + PAGE_SIZE, matching.length);

  return (
    <section className="u5-circuit" aria-labelledby={titleId}>
      <div className="u5-circuit-head">
        <h3 id={titleId}>Circuito ROS <span>Vista experimental</span></h3>
        <p>Muestra el flujo ROS registrado; las conexiones previstas del plan quedan fuera. Una flecha puede agrupar varias señales. No es un esquema eléctrico.</p>
      </div>
      {!connections.length ? (
        <p className="u5-circuit-empty" role="status">No hay conexiones ROS para mostrar con los filtros actuales.</p>
      ) : (
        <>
          <div className="u5-circuit-toolbar">
            <label className="u5-circuit-search">
              Buscar conexiones por nodo o señal
              <input type="search" value={query} onChange={(event) => {
                setQuery(event.currentTarget.value);
                setPage(0);
              }} />
            </label>
            {matching.length > PAGE_SIZE && (
              <div className="u5-circuit-pager" role="group" aria-label="Páginas de conexiones">
                <button type="button" aria-controls={listId} aria-disabled={currentPage === 0} onClick={() => setPage(Math.max(0, currentPage - 1))}>Anterior</button>
                <button type="button" aria-controls={listId} aria-disabled={currentPage === lastPage} onClick={() => setPage(Math.min(lastPage, currentPage + 1))}>Siguiente</button>
              </div>
            )}
          </div>
          <p className="u5-circuit-count" role="status">
            {matching.length ? "Conexiones " + (first + 1) + "–" + last + " de " + matching.length : "No hay coincidencias. Prueba otro nodo o señal."}
          </p>
          {matching.length > 0 && (
            <>
              <CircuitoPuntos conexiones={matching.slice(first, last)} onSelect={onSelect} />
              <details className="u5-circuit-direcciones" id={listId}>
                <summary>Ver conexiones y señales como lista</summary>
              <ol className="u5-circuit-lanes" aria-label="Conexiones dirigidas" role="list" start={first + 1}>
              {matching.slice(first, last).map(({ index, source, target, signal }) => (
                <li className="u5-circuit-lane" key={index}>
                  <Endpoint node={source} role="Origen" onSelect={onSelect} />
                  <Trace signal={signal} />
                  <Endpoint node={target} role="Destino" onSelect={onSelect} />
                </li>
              ))}
              </ol>
              </details>
            </>
          )}
        </>
      )}
    </section>
  );
}