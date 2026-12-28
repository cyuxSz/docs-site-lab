// Rama del código en el grafo: el selector de la barra y los avisos de que no es la principal o ya no existe.
import { AVISO_RAMA_NO_DISPONIBLE, buscarConRamaExplicita, sinContextoRama, type avisoRama } from "../lib/rama-elegida";

export interface RamaGrafo { id: string; etiqueta: string; principal: boolean; url: string }

interface PropsSelector {
  projectId: string;
  ramas: RamaGrafo[];
  rama: string | null;
  /** El enlace abierto pedía una rama que ya no está: pulsar la marcada también la confirma. */
  retirada: boolean;
  onElegir: (id: string) => void;
}

export function SelectorRamaGrafo({ projectId, ramas, rama, retirada, onElegir }: PropsSelector) {
  return (
    <fieldset className="rama-selector" style={{ "--rama-n": ramas.length } as React.CSSProperties}>
      <legend>Rama del código</legend>
      {ramas.map((r) => (
        <label key={r.id}>
          <input
            type="radio"
            name={`rg-rama-${projectId}`}
            value={r.id}
            checked={rama === r.id}
            onChange={() => onElegir(r.id)}
            onClick={() => { if (retirada && r.id === rama) onElegir(r.id); }}
          />
          <span className="rama-etiqueta">
            <span>{r.etiqueta}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function AvisoRamaRetirada({ principalId }: { principalId: string | null }) {
  return (
    <p className="rama-aviso" role="status">
      {AVISO_RAMA_NO_DISPONIBLE}{" "}
      <a href={location.pathname + (principalId
        ? buscarConRamaExplicita(sinContextoRama(location.search), [{ id: principalId }], principalId)
        : sinContextoRama(location.search)) + location.hash}>Abrir el grafo disponible</a>
    </p>
  );
}

// La región queda aunque no haya aviso: así el lector de pantalla lo anuncia cuando aparece.
export function AvisoRamaGrafo({ ramas, aviso, onVolver }: { ramas: RamaGrafo[]; aviso: ReturnType<typeof avisoRama>; onVolver: (id: string) => void }) {
  return (
    <p className="rama-aviso" role="status">
      {aviso && (
        <>
          {aviso.texto}{" "}
          <a
            href={`${location.pathname}${buscarConRamaExplicita(location.search, ramas, aviso.principal)}`}
            onClick={(e) => {
              e.preventDefault();
              onVolver(aviso.principal);
            }}
          >
            {aviso.enlace}
          </a>
        </>
      )}
    </p>
  );
}
