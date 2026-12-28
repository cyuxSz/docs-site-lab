// Buscador de la barra del grafo (combobox): nodos visibles y los topics o servicios que los tocan.
import { useMemo, useState } from "react";
import { filtrarBusqueda, type ItemBusqueda } from "../lib/busqueda";
import { navegarLista } from "../lib/menu";

// Vive en el grafo y no en el campo: lo escrito se conserva mientras cargan los datos de otra rama.
// `elegir` devuelve si el resultado se pudo abrir.
export function useBuscador(projectId: string, candidatos: ItemBusqueda[], elegir: (it: ItemBusqueda) => boolean) {
  const [query, setQuery] = useState("");
  const [comboOpen, setComboOpen] = useState(false);
  const [comboIdx, setComboIdx] = useState(0);
  const resultados = useMemo(() => filtrarBusqueda(candidatos, query), [candidatos, query]);
  const listaAbierta = comboOpen && query.trim() !== "";
  const comboListId = `rg-combo-lista-${projectId}`;
  const elegirResultado = (it: ItemBusqueda) => {
    if (!elegir(it)) return;
    setQuery("");
    setComboOpen(false);
    setComboIdx(0);
  };
  const teclaCombo = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      // Con la lista abierta solo la cierra; con texto y lista cerrada lo borra; si no, deja pasar el Esc.
      if (listaAbierta) { e.preventDefault(); e.stopPropagation(); setComboOpen(false); }
      else if (query) { e.preventDefault(); e.stopPropagation(); setQuery(""); }
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!query.trim()) return;
      e.preventDefault();
      if (!listaAbierta) { setComboOpen(true); return; }
      const n = navegarLista(e.key, comboIdx, resultados.length);
      if (n !== null && n >= 0) setComboIdx(n);
      return;
    }
    if (e.key === "Enter" && listaAbierta && resultados[comboIdx]) {
      e.preventDefault();
      elegirResultado(resultados[comboIdx]);
    }
  };
  return { projectId, query, setQuery, comboIdx, setComboIdx, setComboOpen, resultados, listaAbierta, comboListId, elegirResultado, teclaCombo };
}

export default function BuscadorGrafo({ buscador }: { buscador: ReturnType<typeof useBuscador> }) {
  const { projectId, query, setQuery, comboIdx, setComboIdx, setComboOpen, resultados, listaAbierta, comboListId, elegirResultado, teclaCombo } = buscador;
  return (
    <div className="rg-combo rg-search">
      <label className="sr-only" htmlFor={`rg-combo-${projectId}`}>Ir a un nodo o topic</label>
      <input
        id={`rg-combo-${projectId}`}
        type="text"
        role="combobox"
        autoComplete="off"
        placeholder="Ir a nodo o topic…"
        aria-expanded={listaAbierta}
        aria-controls={comboListId}
        aria-autocomplete="list"
        aria-activedescendant={listaAbierta && resultados[comboIdx] ? `${comboListId}-${comboIdx}` : undefined}
        value={query}
        onChange={(e) => { setQuery(e.target.value); setComboOpen(true); setComboIdx(0); }}
        onKeyDown={teclaCombo}
        onBlur={() => setComboOpen(false)}
      />
      <ul className="rg-combo-lista" id={comboListId} role="listbox" aria-label="Resultados" hidden={!listaAbierta || resultados.length === 0}>
        {resultados.map((it, i) => (
          <li
            key={it.id}
            id={`${comboListId}-${i}`}
            role="option"
            aria-selected={i === comboIdx}
            className="rg-combo-op"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => elegirResultado(it)}
          >
            <span className="rg-combo-nombre">{it.label}</span>
            <span className="rg-combo-meta">{it.tipo}{it.paquete ? ` · ${it.paquete}` : ""}</span>
          </li>
        ))}
      </ul>
      {listaAbierta && resultados.length === 0 && <p className="rg-combo-lista rg-combo-vacio">Sin resultados</p>}
    </div>
  );
}
