// Panel con el detalle del nodo elegido en el grafo: estado, tipos, conexiones y enlaces a código y documentación.
import { useMemo } from "react";
import type { GraphData, GraphNode } from "../lib/graph";
import { insignias } from "../lib/estados";
import { etiquetaPlan, notaPlan } from "../lib/plan";

interface Props {
  node: GraphNode;
  data: GraphData | null;
  nodeById: Map<string, GraphNode>;
  planOn: boolean;
  aviso: string;
  onCerrar: () => void;
  onElegir: (id: string) => void;
  onCopiar: () => void;
}

export default function DetalleNodo({ node, data, nodeById, planOn, aviso, onCerrar, onElegir, onCopiar }: Props) {
  const neighbors = useMemo(() => {
    if (!data) return { out: [], in: [] };
    // Con el plan activo se suman las aristas plan, marcadas como tales.
    const todas = [
      ...data.edges.map((e) => ({ e, plan: false })),
      ...(planOn ? (data.planEdges ?? []).map((e) => ({ e: { ...e, label: etiquetaPlan(e.label) }, plan: true })) : []),
    ];
    const out = todas.filter(({ e }) => e.source === node.id && nodeById.get(e.target)).map(({ e, plan }) => ({ e, plan, n: nodeById.get(e.target)! }));
    const inc = todas.filter(({ e }) => e.target === node.id && nodeById.get(e.source)).map(({ e, plan }) => ({ e, plan, n: nodeById.get(e.source)! }));
    return { out, in: inc };
  }, [node, data, planOn]);
  const codeUrl = (file?: string, line?: number | null) => (file && data ? `${data.repoUrl}/blob/${data.sha}/${file}${line ? `#L${line}` : ""}` : undefined);
  const verbs = node.kind === "node" ? ["Publica / sirve", "Recibe de"] : node.kind === "page" ? ["Enlaza a", "La enlazan"] : ["Lo usan", "Viene de"];

  return (
    <aside className="rg-drawer" aria-label={`Detalle de ${node.label}`}>
      <header>
        <div>
          <strong className="rg-title">{node.label}</strong>
          <span className="rg-sub">
            {data?.groups.find((g) => g.id === node.group)?.label}
            <span className="insignias">{insignias({ status: node.status, plan: node.plan, soloPlan: node.soloPlan }).map((b) => <span key={b.clase} className={`badge ${b.clase}`} title={b.titulo}>{b.texto}</span>)}</span>
          </span>
        </div>
        <button onClick={onCerrar} aria-label="Cerrar">×</button>
      </header>
      {notaPlan(node) && <p className="rg-row rg-plan-nota">{notaPlan(node)}</p>}
      {node.rosName && <p className="rg-row">Nombre en ROS: <code>{node.rosName}</code></p>}
      {node.types && node.types.length > 0 && <p className="rg-row">Tipo: {node.types.map((t) => <code key={t}>{t}</code>)}</p>}
      {node.configs.length > 0 && data && (
        <p className="rg-row">Se usa en: {node.configs.map((c) => data.configs.find((x) => x.id === c)?.label ?? c).join(", ")}</p>
      )}
      {[[verbs[0], neighbors.out] as const, [verbs[1], neighbors.in] as const].map(([title, list]) =>
        list.length ? (
          <div key={title}>
            <h4>{title}</h4>
            <ul>
              {list.map(({ e, n, plan }, i) => (
                <li key={i}>
                  <button className="rg-link" onClick={() => onElegir(n.id)}>{n.label}</button>
                  {e.label && <code className="rg-type">{e.label}</code>}
                  {e.file && <a href={codeUrl(e.file, e.line)} target="_blank" rel="noopener noreferrer" aria-label="Ver la línea en GitHub (se abre en otra pestaña)">↗</a>}
                </li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
      <div className="rg-actions">
        {node.file && node.kind !== "page" && <a className="btn" href={codeUrl(node.file, node.line)} target="_blank" rel="noopener noreferrer">Ver código ↗</a>}
        {node.hwPagina && <a className="btn" href={node.hwPagina.href}>{node.hwPagina.etiqueta}</a>}
        {node.doc && <a className="btn btn-primary" href={node.doc}>Ver documentación completa</a>}
        <button className="btn" type="button" onClick={onCopiar}>Copiar enlace a este nodo</button>
      </div>
      <p className="rg-copied" aria-hidden="true">{aviso}</p>
    </aside>
  );
}
