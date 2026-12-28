// Recorrido guiado del grafo: los botones que lo empiezan o retoman y la tarjeta de cada paso.
import { textoRetomar } from "../lib/recorrido";

interface PropsBotones {
  etiqueta: string;
  /** Paso donde se dejó, si se puede retomar. */
  guardado: number | null;
  total: number;
  onEmpezar: (desde: number) => void;
  onDeNuevo: () => void;
}

export function BotonesRecorrido({ etiqueta, guardado, total, onEmpezar, onDeNuevo }: PropsBotones) {
  return (
    <>
      <button className="rg-tour-btn" onClick={() => onEmpezar(0)}>{etiqueta}</button>
      {guardado !== null && (
        <>
          <button className="rg-tour-btn" onClick={() => onEmpezar(guardado)}>{textoRetomar(guardado, total)}</button>
          <button className="rg-tool" type="button" onClick={onDeNuevo}>Empezar de nuevo</button>
        </>
      )}
    </>
  );
}

interface PropsTarjeta {
  nombre: string;
  /** Sección a la que pertenece el recorrido; se antepone al paso. */
  seccion: string | null;
  paso: number;
  total: number;
  texto: string;
  /** Página de discrepancias, en el recorrido del sistema anterior. */
  discrepancias?: string;
  cerrar: string;
  presentando: boolean;
  onPaso: (paso: number) => void;
  onTerminar: () => void;
}

export function TarjetaRecorrido({ nombre, seccion, paso, total, texto, discrepancias, cerrar, presentando, onPaso, onTerminar }: PropsTarjeta) {
  return (
    <div className="rg-tour" role="dialog" aria-label={nombre} aria-live="polite">
      <p className="rg-tour-step">{seccion !== null ? `${seccion} · ` : ""}Paso {paso + 1} de {total}</p>
      <p>{texto}</p>
      {discrepancias && <p><a className="rg-tour-link" href={discrepancias}>Ver discrepancias</a></p>}
      <div className="rg-tour-actions">
        <button onClick={onTerminar}>{cerrar}</button>
        {presentando && paso > 0 && <button onClick={() => onPaso(0)}>Desde el inicio</button>}
        {presentando ? <small className="rg-keys">← → para avanzar</small> : null}
        <span />
        {paso > 0 && <button onClick={() => onPaso(paso - 1)}>Anterior</button>}
        {paso < total - 1
          ? <button className="rg-primary" onClick={() => onPaso(paso + 1)}>Siguiente</button>
          : <button className="rg-primary" onClick={onTerminar}>Terminar</button>}
      </div>
    </div>
  );
}
