import { useEffect, useState } from "react";

export type ComparadorToggleKey =
  | "busquedaExacta"
  | "modoCampo"
  | "saludDocs";

export interface ComparadorToggleState {
  busquedaExacta: boolean;
  modoCampo: boolean;
  saludDocs: boolean;
}

export interface ComparadorTogglesProps {
  initialState?: Partial<ComparadorToggleState>;
  onChange: (estado: ComparadorToggleState) => void;
}

export const COMPARADOR_TOGGLES_STORAGE_KEY =
  "vanttec-docs:comparador-toggles:v01";

const DEFAULT_STATE: ComparadorToggleState = {
  busquedaExacta: false,
  modoCampo: false,
  saludDocs: false,
};

const TOGGLE_LABELS: Record<
  ComparadorToggleKey,
  { label: string; description: string }
> = {
  busquedaExacta: {
    label: "Búsqueda exacta",
    description: "VD-QOL-3 · códigos y tópicos",
  },
  modoCampo: {
    label: "Modo campo",
    description: "VD-UI-1 · Sol Directo de alto contraste",
  },
  saludDocs: {
    label: "Salud de docs",
    description: "VD-INNOV-1 · Radar Doc Drift",
  },
};

function esEstadoValido(value: unknown): value is ComparadorToggleState {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    typeof candidate.busquedaExacta === "boolean" &&
    typeof candidate.modoCampo === "boolean" &&
    typeof candidate.saludDocs === "boolean"
  );
}

function combinarEstado(
  base: ComparadorToggleState,
  parcial?: Partial<ComparadorToggleState>,
): ComparadorToggleState {
  return {
    busquedaExacta:
      parcial?.busquedaExacta ?? base.busquedaExacta,
    modoCampo: parcial?.modoCampo ?? base.modoCampo,
    saludDocs: parcial?.saludDocs ?? base.saludDocs,
  };
}

export function ComparadorToggles({
  initialState,
  onChange,
}: ComparadorTogglesProps) {
  const [estado, setEstado] = useState<ComparadorToggleState>(() =>
    combinarEstado(DEFAULT_STATE, initialState),
  );
  const [abierto, setAbierto] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    let siguiente = combinarEstado(DEFAULT_STATE, initialState);

    try {
      const guardado = window.localStorage.getItem(
        COMPARADOR_TOGGLES_STORAGE_KEY,
      );

      if (guardado) {
        const parseado: unknown = JSON.parse(guardado);

        if (esEstadoValido(parseado)) {
          siguiente = parseado;
        }
      }
    } catch {
      siguiente = combinarEstado(DEFAULT_STATE, initialState);
    }

    setEstado(siguiente);
    onChange(siguiente);
  }, []);

  const cambiarToggle = (clave: ComparadorToggleKey) => {
    const siguiente: ComparadorToggleState = {
      ...estado,
      [clave]: !estado[clave],
    };

    setEstado(siguiente);

    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(
          COMPARADOR_TOGGLES_STORAGE_KEY,
          JSON.stringify(siguiente),
        );
      } catch {
        // La interfaz sigue funcionando aunque localStorage no esté disponible.
      }
    }

    onChange(siguiente);
  };

  return (
    <section
      aria-label="Comparar mejoras CON / SIN"
      style={{
        position: "fixed",
        right: 16,
        bottom: 16,
        zIndex: 1000,
        width: abierto ? 280 : "auto",
        border: "1px solid #cbd5e1",
        borderRadius: 12,
        background: "#ffffff",
        boxShadow: "0 8px 28px rgba(15, 23, 42, 0.18)",
        color: "#0f172a",
        fontFamily: "system-ui, sans-serif",
      }}
    >
      <button
        type="button"
        aria-expanded={abierto}
        onClick={() => setAbierto((valor) => !valor)}
        style={{
          width: "100%",
          border: 0,
          borderRadius: 12,
          background: "transparent",
          color: "inherit",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          padding: "10px 12px",
          fontWeight: 700,
          textAlign: "left",
        }}
      >
        <span>Comparar mejoras (CON / SIN)</span>
        <span aria-hidden="true">{abierto ? "−" : "+"}</span>
      </button>

      {abierto && (
        <div
          style={{
            display: "grid",
            gap: 10,
            borderTop: "1px solid #e2e8f0",
            padding: 12,
          }}
        >
          {(Object.keys(TOGGLE_LABELS) as ComparadorToggleKey[]).map(
            (clave) => {
              const metadatos = TOGGLE_LABELS[clave];

              return (
                <label
                  key={clave}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    cursor: "pointer",
                  }}
                >
                  <span style={{ display: "grid", gap: 2 }}>
                    <strong style={{ fontSize: 13 }}>
                      {metadatos.label}
                    </strong>
                    <small style={{ color: "#64748b", fontSize: 11 }}>
                      {metadatos.description}
                    </small>
                  </span>

                  <input
                    type="checkbox"
                    role="switch"
                    checked={estado[clave]}
                    onChange={() => cambiarToggle(clave)}
                    aria-label={metadatos.label}
                    style={{
                      width: 38,
                      height: 22,
                      accentColor: "#2563eb",
                      cursor: "pointer",
                    }}
                  />
                </label>
              );
            },
          )}
        </div>
      )}
    </section>
  );
}

export default ComparadorToggles;
