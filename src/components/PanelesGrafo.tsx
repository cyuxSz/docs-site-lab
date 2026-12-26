// Paneles que se abren sobre el grafo: Panorama, Comparar configuraciones y Camino entre nodos.
import type { RefObject } from "react";
import type { GraphData, GraphNode } from "../lib/graph";
import type { ItemBusqueda } from "../lib/busqueda";
import { textoCamino, type caminoMasCorto } from "../lib/camino";
import { estiloComparar, textoResumen, type compararConfigs } from "../lib/comparar";
import type { CaminoSel, ParConfigs } from "../lib/grafo-url";
import ComboNodo from "./ComboNodo";

const TIPO_PASO: Record<string, string> = { node: "nodo", topic: "topic", service: "servicio", action: "acción", hardware: "hardware", page: "página" };

interface PropsPanorama {
  cajas: NonNullable<GraphData["panorama"]>;
  boton: RefObject<HTMLButtonElement | null>;
  onCerrar: () => void;
  onSeccion: (id: string) => void;
}

export function PanelPanorama({ cajas, boton, onCerrar, onSeccion }: PropsPanorama) {
  return (
    <nav className="rg-panorama" aria-label="Panorama del sistema" onKeyDown={(e) => {
      // Esc cierra solo el Panorama (no la presentación) y devuelve el foco a su botón.
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onCerrar();
      boton.current?.focus();
    }}>
      <ol>
        {cajas.map((c, i) => (
          <li key={c.seccion}>
            {i > 0 && <span className="rg-panorama-flecha" aria-hidden="true">→</span>}
            <button type="button" className="rg-panorama-caja" aria-label={`${c.titulo}: ${c.texto}`} onClick={() => { onSeccion(c.seccion); onCerrar(); }}>
              <strong>{c.titulo}</strong>
              <span>{c.texto}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

interface PropsComparar {
  par: ParConfigs;
  comparacion: ReturnType<typeof compararConfigs>;
  data: GraphData;
  nombreConfig: (id: string) => string;
  onCambiar: (par: ParConfigs) => void;
  onSalir: () => void;
  onIr: (id: string) => void;
}

export function PanelComparar({ par, comparacion, data, nombreConfig, onCambiar, onSalir, onIr }: PropsComparar) {
  return (
    <section className="rg-comparar" aria-label="Comparar configuraciones" onKeyDown={(e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onSalir();
    }}>
      <div className="rg-comparar-campos">
        {([["Configuración A", 0], ["Configuración B", 1]] as const).map(([titulo, i]) => (
          <label key={titulo} className="rg-comparar-campo">
            <span>{titulo}</span>
            <select value={par[i]} onChange={(e) => onCambiar(i === 0 ? [e.target.value, par[1]] : [par[0], e.target.value])}>
              {data.configs.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
        ))}
        <button type="button" className="rg-tool" onClick={onSalir}>Salir de comparar</button>
      </div>
      <p className="rg-comparar-resumen" role="status" aria-live="polite">{textoResumen(comparacion.resumen, nombreConfig(par[0]), nombreConfig(par[1]))} (nodos y topics)</p>
      <ul className="rg-comparar-leyenda" aria-label="Leyenda de la comparación">
        {(["a", "b", "ambas"] as const).map((l) => {
          const est = estiloComparar(l);
          return (
            <li key={l}>
              <svg className="rg-comparar-punto" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="5" fill={est.color} /></svg>
              <span className="rg-comparar-icono" aria-hidden="true">{est.icono}</span>
              <span>{est.texto}{l === "a" ? `: ${nombreConfig(par[0])}` : l === "b" ? `: ${nombreConfig(par[1])}` : ""}</span>
            </li>
          );
        })}
      </ul>
      <details className="rg-comparar-dif">
        <summary>Diferencias ({comparacion.resumen.soloA + comparacion.resumen.soloB})</summary>
        {([["soloA", par[0]], ["soloB", par[1]]] as const).map(([clave, cfg]) => (
          <div key={clave}>
            <h4>Solo en {nombreConfig(cfg)}</h4>
            {comparacion.diferencias[clave].length === 0 ? <p className="rg-comparar-vacio">Nada</p> : (
              <ul>
                {comparacion.diferencias[clave].map((it) => (
                  <li key={it.id}>
                    <button type="button" className="rg-link" onClick={() => onIr(it.id)}>{it.label}</button>
                    <span className="rg-comparar-tipo">{it.kind === "topic" ? "topic" : "nodo"}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </details>
    </section>
  );
}

interface PropsCamino {
  projectId: string;
  camino: CaminoSel;
  ruta: ReturnType<typeof caminoMasCorto>;
  data: GraphData;
  nodeById: Map<string, GraphNode>;
  candidatos: ItemBusqueda[];
  onCambiar: (camino: CaminoSel) => void;
  onSalir: () => void;
  onIr: (id: string) => void;
}

export function PanelCamino({ projectId, camino, ruta, data, nodeById, candidatos, onCambiar, onSalir, onIr }: PropsCamino) {
  return (
    <section className="rg-camino" aria-label="Camino entre nodos" onKeyDown={(e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onSalir();
    }}>
      <div className="rg-camino-campos">
        <ComboNodo id={`rg-camino-desde-${projectId}`} etiqueta="Origen" items={candidatos} etiquetaValor={camino.desde ? nodeById.get(camino.desde)?.label ?? "" : ""} onElegir={(id) => onCambiar({ ...camino, desde: id })} />
        <button type="button" className="rg-tool rg-camino-swap" aria-label="Intercambiar origen y destino" title="Intercambiar origen y destino" onClick={() => onCambiar({ desde: camino.hasta, hasta: camino.desde })}>⇄</button>
        <ComboNodo id={`rg-camino-hasta-${projectId}`} etiqueta="Destino" items={candidatos} etiquetaValor={camino.hasta ? nodeById.get(camino.hasta)?.label ?? "" : ""} onElegir={(id) => onCambiar({ ...camino, hasta: id })} />
        <button type="button" className="rg-tool" onClick={onSalir}>Salir del camino</button>
      </div>
      {ruta ? (
        <>
          <p className="rg-camino-texto">{textoCamino(ruta.pasos, data.nodes, data.edges)}</p>
          {!ruta.dirigido && <p className="rg-camino-aviso" role="status">⚠ La ruta no respeta el sentido de los mensajes</p>}
          <ol className="rg-camino-pasos">
            {ruta.pasos.map((id) => (
              <li key={id}>
                <button type="button" className="rg-link" onClick={() => onIr(id)}>{nodeById.get(id)?.label ?? id}</button>
                <span className="rg-comparar-tipo">{TIPO_PASO[nodeById.get(id)?.kind ?? "node"] ?? nodeById.get(id)?.kind}</span>
              </li>
            ))}
          </ol>
        </>
      ) : camino.desde && camino.hasta ? (
        <p className="rg-camino-aviso" role="status">No hay camino entre {nodeById.get(camino.desde)?.label} y {nodeById.get(camino.hasta)?.label} en esta configuración</p>
      ) : (
        <p className="rg-camino-ayuda" role="status">Elige un origen y un destino.</p>
      )}
    </section>
  );
}
