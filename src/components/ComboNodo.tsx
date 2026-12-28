import { useEffect, useMemo, useRef, useState } from "react";
import { filtrarBusqueda, type ItemBusqueda } from "../lib/busqueda";
import { navegarLista } from "../lib/menu";

// Combobox de nodo para el camino (origen y destino): mismos candidatos y filtro que el buscador de la barra.
export default function ComboNodo({ id, etiqueta, items, etiquetaValor, onElegir }: { id: string; etiqueta: string; items: ItemBusqueda[]; etiquetaValor: string; onElegir: (id: string) => void }) {
  const [texto, setTexto] = useState(etiquetaValor);
  const [abierto, setAbierto] = useState(false);
  const [idx, setIdx] = useState(0);
  const valorRef = useRef(etiquetaValor);
  valorRef.current = etiquetaValor;
  useEffect(() => setTexto(etiquetaValor), [etiquetaValor]);
  const res = useMemo(() => filtrarBusqueda(items, texto), [items, texto]);
  const lista = abierto && texto.trim() !== "" && texto !== etiquetaValor;
  const listaId = `${id}-lista`;
  const elegir = (it: ItemBusqueda) => {
    setAbierto(false);
    setIdx(0);
    setTexto(it.label);
    onElegir(it.id);
  };
  // Al salir del campo vale el nombre completo de un solo nodo o topic; lo demás vuelve a lo ya elegido.
  const salir = () => {
    setAbierto(false);
    const nombre = texto.trim().toLowerCase();
    const iguales = texto === etiquetaValor ? [] : items.filter((it) => it.label.toLowerCase() === nombre);
    if (iguales.length === 1) elegir(iguales[0]);
    else requestAnimationFrame(() => setTexto(valorRef.current));
  };
  const tecla = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Con la lista abierta, Esc solo la cierra; si no, sube y sale del modo.
    if (e.key === "Escape" && lista) { e.preventDefault(); e.stopPropagation(); setAbierto(false); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!texto.trim()) return;
      e.preventDefault();
      if (!lista) { setAbierto(true); return; }
      const n = navegarLista(e.key, idx, res.length);
      if (n !== null && n >= 0) setIdx(n);
      return;
    }
    if (e.key === "Enter" && lista && res[idx]) { e.preventDefault(); elegir(res[idx]); }
  };
  return (
    <div className="rg-combo rg-camino-campo">
      <label htmlFor={id}>{etiqueta}</label>
      <input
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        placeholder="Nodo o topic…"
        aria-expanded={lista}
        aria-controls={listaId}
        aria-autocomplete="list"
        aria-activedescendant={lista && res[idx] ? `${listaId}-${idx}` : undefined}
        value={texto}
        onChange={(e) => { setTexto(e.target.value); setAbierto(true); setIdx(0); }}
        onKeyDown={tecla}
        onBlur={salir}
      />
      <ul className="rg-combo-lista" id={listaId} role="listbox" aria-label={`Resultados de ${etiqueta.toLowerCase()}`} hidden={!lista || res.length === 0}>
        {res.map((it, i) => (
          <li key={it.id} id={`${listaId}-${i}`} role="option" aria-selected={i === idx} className="rg-combo-op" onMouseDown={(e) => e.preventDefault()} onClick={() => elegir(it)}>
            <span className="rg-combo-nombre">{it.label}</span>
            <span className="rg-combo-meta">{it.tipo}{it.paquete ? ` · ${it.paquete}` : ""}</span>
          </li>
        ))}
      </ul>
      {lista && res.length === 0 && <p className="rg-combo-lista rg-combo-vacio">Sin resultados</p>}
    </div>
  );
}
