import * as React from "react";

type Nodo = { id: string; label: string; group: string };
type Conexion = { index: number; source: Nodo; target: Nodo; signal?: string };

export default function CircuitoPuntos({ conexiones, onSelect }: {
  conexiones: readonly Conexion[]; onSelect: (id: string) => void;
}) {
  const [hover, setHover] = React.useState<string | null>(null);
  const [foco, setFoco] = React.useState<string | null>(null);
  const flecha = React.useId();
  const activo = hover ?? foco;
  const origenes = new Map(conexiones.map(({ source }) => [source.id, source]));
  const destinos = new Map(conexiones.filter(({ target }) => !origenes.has(target.id)).map(({ target }) => [target.id, target]));
  // Un nodo que emite y recibe aparece una sola vez: las aristas de retorno usan el mismo punto.
  const alto = Math.max(200, (Math.max(origenes.size, destinos.size) + 1) * 54);
  const agrupar = (nodos: Map<string, Nodo>, x: number) =>
    [...nodos.values()].map((n, i) => ({ n, x, y: Math.round((i + 1) * alto / (nodos.size + 1)) }));
  const puestos = [...agrupar(origenes, 16), ...agrupar(destinos, 63)];
  const porId = new Map(puestos.map((p) => [p.n.id, p]));
  function traza(e: Conexion, i: number) {
    const a = porId.get(e.source.id)!; const b = porId.get(e.target.id)!;
    const d = i % 3 * 2;
    const giro = Math.abs(b.x - a.x) < 1 ? 29 + d : (a.x + b.x) / 2 + d;
    if (a.n.id === b.n.id) return "M" + a.x + " " + a.y + " C" + (a.x + 12) + " " + (a.y - 28) + " " + (a.x - 8) + " " + (a.y - 28) + " " + a.x + " " + a.y;
    const ajuste = Math.min(Math.abs(b.y - a.y) / 2, 9);
    const sentido = Math.sign(b.y - a.y);
    const entrada = Math.sign(giro - a.x) * Math.min(2, Math.abs(giro - a.x));
    const salida = Math.sign(b.x - giro) * Math.min(2, Math.abs(b.x - giro));
    return "M" + a.x + " " + a.y + " H" + (giro - entrada) + " L" + giro + " " + (a.y + ajuste * sentido)
      + " V" + (b.y - ajuste * sentido) + " L" + (giro + salida) + " " + b.y + " H" + b.x;
  }
  return (
    <div className="u5-circuit-board" role="group" aria-label="Circuito de puntos interactivo">
      <svg viewBox={"0 0 100 " + alto} preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <defs><marker id={flecha} viewBox="0 0 10 10" refX="12" refY="5" markerWidth="4" markerHeight="4" orient="auto">
          <path className="u5-circuit-arrow" d="M0 0 10 5 0 10Z" />
        </marker></defs>
        {conexiones.map((e, i) => {
          const resalta = activo === e.source.id || activo === e.target.id;
          return <path key={e.index} className="u5-circuit-wire" data-resaltada={resalta ? "true" : undefined}
            d={traza(e, i)} markerEnd={resalta ? "url(#" + flecha + ")" : undefined}><title>{e.signal || e.source.label + " → " + e.target.label}</title></path>;
        })}
      </svg>
      {puestos.map(({ n, x, y }) => (
        <button key={n.id} type="button" className="u5-punto-nodo" aria-label={n.label + ", ver detalles"}
          style={{ left: x + "%", top: (100 * y / alto) + "%" }}
          onPointerEnter={() => setHover(n.id)} onPointerLeave={() => setHover(null)}
          onFocus={() => setFoco(n.id)} onBlur={() => setFoco(null)}
          onClick={() => onSelect(n.id)}>
          <span aria-hidden="true" data-punto></span><span>{n.label}</span>
        </button>
      ))}
      <div className="u5-circuit-margen" style={{ minHeight: alto }} aria-hidden="true"></div>
    </div>
  );
}