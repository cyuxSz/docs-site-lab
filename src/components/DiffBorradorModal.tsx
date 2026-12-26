import { useLayoutEffect, useRef } from "react";

export type DiffLineaTipo = "igual" | "alta" | "baja";

export interface DiffLinea {
  tipo: DiffLineaTipo;
  texto: string;
  numero?: number;
}

export interface DiffBorradorResumen {
  altas: number;
  bajas: number;
}

export interface DiffBorradorModalProps {
  abierto: boolean;
  resumen: DiffBorradorResumen;
  lineas: readonly DiffLinea[];
  conflictoSha: boolean;
  onEnviar: () => void;
  onConservarBorrador: () => void;
  onCerrar: () => void;
}

const LINEA_ESTILOS: Record<
  DiffLineaTipo,
  { prefijo: string; etiqueta?: string; color: string; fondo: string }
> = {
  igual: {
    prefijo: " ",
    color: "#334155",
    fondo: "#ffffff",
  },
  alta: {
    prefijo: "+",
    etiqueta: "Añadida",
    color: "#166534",
    fondo: "#dcfce7",
  },
  baja: {
    prefijo: "-",
    etiqueta: "Eliminada",
    color: "#991b1b",
    fondo: "#fee2e2",
  },
};

export function DiffBorradorModal({
  abierto,
  resumen,
  lineas,
  conflictoSha,
  onEnviar,
  onConservarBorrador,
  onCerrar,
}: DiffBorradorModalProps) {
  const dialogo = useRef<HTMLDialogElement>(null);

  // showModal() lleva el foco dentro y deja inerte el resto de la página.
  useLayoutEffect(() => {
    const dlg = dialogo.current;
    if (!abierto || !dlg) return;
    const previo = document.activeElement as HTMLElement | null;
    dlg.showModal();
    return () => {
      dlg.close();
      // React ya pudo retirar el diálogo: el foco se devuelve de forma explícita.
      if (previo?.isConnected) previo.focus();
    };
  }, [abierto]);

  if (!abierto) {
    return null;
  }

  return (
    <dialog
      ref={dialogo}
      aria-labelledby="diff-borrador-titulo"
      onCancel={(e) => {
        e.preventDefault(); // Escape: quien abre decide cuándo cerrar
        onCerrar();
      }}
      onClose={() => {
        // El navegador puede cerrar sin «cancel» tras varios Escape seguidos.
        if (dialogo.current && !dialogo.current.open) onCerrar();
      }}
      style={{
        position: "fixed",
        inset: 0,
        boxSizing: "border-box",
        width: "100%",
        height: "100%",
        maxWidth: "none",
        maxHeight: "none",
        margin: 0,
        border: 0,
        display: "grid",
        placeItems: "center",
        padding: 20,
        background: "rgba(15, 23, 42, 0.52)",
      }}
    >
      <section
        style={{
          width: "min(760px, 100%)",
          maxHeight: "min(760px, 90vh)",
          overflow: "auto",
          borderRadius: 14,
          background: "#ffffff",
          boxShadow: "0 18px 60px rgba(15, 23, 42, 0.3)",
          color: "#0f172a",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <header
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
            borderBottom: "1px solid #e2e8f0",
            padding: "16px 20px",
          }}
        >
          <div>
            <h2
              id="diff-borrador-titulo"
              style={{ margin: 0, fontSize: 20 }}
            >
              Revisar borrador antes de enviar
            </h2>
            <p style={{ margin: "6px 0 0", color: "#64748b" }}>
              Editor visual VD-UI-3
            </p>
          </div>

          <button
            type="button"
            onClick={onCerrar}
            aria-label="Cerrar revisión del borrador"
            style={{
              border: 0,
              background: "transparent",
              color: "#475569",
              cursor: "pointer",
              fontSize: 22,
              lineHeight: 1,
            }}
          >
            ×
          </button>
        </header>

        <div style={{ display: "grid", gap: 16, padding: 20 }}>
          <div
            aria-label="Resumen del diff"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 10,
              fontSize: 14,
              fontWeight: 700,
            }}
          >
            <span
              style={{
                borderRadius: 999,
                background: "#dcfce7",
                color: "#166534",
                padding: "6px 10px",
              }}
            >
              +{resumen.altas} altas
            </span>
            <span
              style={{
                borderRadius: 999,
                background: "#fee2e2",
                color: "#991b1b",
                padding: "6px 10px",
              }}
            >
              -{resumen.bajas} bajas
            </span>
          </div>

          {conflictoSha && (
            <div
              role="alert"
              style={{
                border: "1px solid #f59e0b",
                borderRadius: 10,
                background: "#fffbeb",
                color: "#92400e",
                padding: 12,
              }}
            >
              El SHA base cambió. El envío directo está deshabilitado hasta
              resolver el conflicto. Puedes conservar el borrador local.
            </div>
          )}

          <div
            aria-label="Diff línea a línea"
            style={{
              overflow: "auto",
              border: "1px solid #cbd5e1",
              borderRadius: 10,
              background: "#f8fafc",
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              fontSize: 13,
            }}
          >
            {lineas.length === 0 ? (
              <p style={{ margin: 0, padding: 16, color: "#64748b" }}>
                No hay cambios para mostrar.
              </p>
            ) : (
              lineas.map((linea, indice) => {
                const estilo = LINEA_ESTILOS[linea.tipo];

                return (
                  <div
                    key={`${linea.tipo}-${linea.numero ?? indice}-${indice}`}
                    style={{
                      position: "relative",
                      display: "grid",
                      gridTemplateColumns: "42px 20px 1fr",
                      gap: 8,
                      minHeight: 28,
                      alignItems: "center",
                      background: estilo.fondo,
                      color: estilo.color,
                      padding: "4px 10px",
                      whiteSpace: "pre-wrap",
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{ color: "#94a3b8", textAlign: "right" }}
                    >
                      {linea.numero ?? indice + 1}
                    </span>
                    <span aria-hidden="true" style={{ fontWeight: 700 }}>
                      {estilo.prefijo}
                    </span>
                    <span>
                      {estilo.etiqueta && (
                        <span className="sr-only">{estilo.etiqueta}: </span>
                      )}
                      {linea.texto}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          <footer
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "flex-end",
              gap: 10,
            }}
          >
            <button
              type="button"
              onClick={onConservarBorrador}
              style={{
                border: "1px solid #64748b",
                borderRadius: 8,
                background: "#ffffff",
                color: "#334155",
                cursor: "pointer",
                padding: "9px 14px",
                fontWeight: 700,
              }}
            >
              Conservar borrador local
            </button>

            <button
              type="button"
              onClick={onEnviar}
              disabled={conflictoSha}
              style={{
                border: 0,
                borderRadius: 8,
                background: conflictoSha ? "#cbd5e1" : "#2563eb",
                color: conflictoSha ? "#64748b" : "#ffffff",
                cursor: conflictoSha ? "not-allowed" : "pointer",
                padding: "9px 14px",
                fontWeight: 700,
              }}
            >
              Enviar PR wiki
            </button>
          </footer>
        </div>
      </section>
    </dialog>
  );
}

export default DiffBorradorModal;
