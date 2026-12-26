// Leyenda del grafo: enciende y apaga capas, y explica los colores de estado, del plan y del contexto de una sección.
import type { GraphData } from "../lib/graph";
import { GRIS_SIN_USO } from "../lib/estados";
import { BROKEN, CONTEXT } from "../lib/grafo-dibujo";
import { isDark } from "../lib/grafo-lienzo";
import { LEYENDA_PLAN } from "../lib/plan";
import type { conteoDeGrafo } from "../lib/rama-elegida";

interface Props {
  id: string;
  oculta: boolean;
  data: GraphData;
  /** Vista por capas: topics y servicios no son nodos y no llevan botón. */
  capas: boolean;
  ocultos: Set<string>;
  color: Map<string, string>;
  /** Cuántos hay de cada estado en la rama elegida; null si no hay ramas. */
  conteo: ReturnType<typeof conteoDeGrafo> | null;
  plan: boolean;
  /** La sección abierta tiene nodos de contexto en gris. */
  contexto: boolean;
  onAlternar: (id: string) => void;
}

export default function LeyendaGrafo({ id, oculta, data, capas, ocultos, color, conteo, plan, contexto, onAlternar }: Props) {
  return (
    <div className="rg-legend" id={id} aria-label="Capas" hidden={oculta}>
      {data.groups.filter((gr) => !capas || !["topic", "service"].includes(gr.id)).map((gr) => (
        <button key={gr.id} className="rg-chip" aria-pressed={!ocultos.has(gr.id)} title={gr.hint} onClick={() => onAlternar(gr.id)}>
          <span className="rg-dot" style={{ background: color.get(gr.id) }} />
          {gr.label}
        </button>
      ))}
      {data.view === "ros" && <span className="rg-chip rg-static"><span className="rg-dot" style={{ background: BROKEN }} aria-hidden="true" />Roto{conteo ? ` · ${conteo.rotos}` : ""}</span>}
      {data.view === "ros" && <span className="rg-chip rg-chip-legado rg-static" title="Solo lo lanza el sistema anterior"><span className="rg-reloj" aria-hidden="true">◷</span>Legado{conteo ? ` · ${conteo.legado}` : ""}</span>}
      {data.view === "ros" && <span className="rg-chip rg-chip-sin_uso rg-static" title="Ningún launch file lo lanza"><span className="rg-dot" style={{ background: GRIS_SIN_USO }} aria-hidden="true" />Sin uso{conteo ? ` · ${conteo.sinUso}` : ""}</span>}
      {plan && <span className="rg-chip rg-static"><span className="rg-dot rg-dot-plan" />{LEYENDA_PLAN}</span>}
      {contexto && <span className="rg-chip rg-static"><span className="rg-dot" style={{ background: isDark() ? CONTEXT.dark : CONTEXT.light }} />En gris: lo que conecta con la sección</span>}
    </div>
  );
}
