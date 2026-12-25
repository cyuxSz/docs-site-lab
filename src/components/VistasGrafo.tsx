// Vistas guardadas del grafo: la lista de esta cuenta y su menú "Guardadas" (guardar, aplicar, renombrar y borrar).
import { useEffect, useRef, useState } from "react";
import type { Almacen } from "../lib/rutas";
import { claveSinCuenta } from "../lib/cuenta-lectura";
import { MAX_VISTAS, leerVistasProyecto, guardarVistasProyectoSerializado, esClaveVistasProyecto, agregarVista, renombrarVista, borrarVista, type EstadoVista, type VistaGuardada } from "../lib/vistas";
import MenuGrafo, { type Menus } from "./MenuGrafo";

const nuevoId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Date.now().toString(36));

export type VistasGuardadas = ReturnType<typeof useVistasGuardadas>;

/** `propio` es el almacén de la cuenta: null mientras no se sabe cuál es, y entonces no se escribe. */
export function useVistasGuardadas(propio: Almacen | null, projectId: string, principalId: string | null) {
  const [vistas, setVistas] = useState<VistaGuardada[]>([]);
  const [guardando, setGuardando] = useState<string | null>(null);
  const [renombrando, setRenombrando] = useState<{ id: string; texto: string } | null>(null);
  const [aviso, avisar] = useState("");
  const pendiente = useRef(false);

  // Sincronización en vivo entre pestañas del mismo proyecto cuando cambia localStorage.
  useEffect(() => {
    if (!propio) return;
    setVistas(leerVistasProyecto(propio, projectId, principalId));
    const onStorage = (ev: StorageEvent) => {
      const clave = ev.key === null ? null : claveSinCuenta(document, ev.key) ?? "";
      if (esClaveVistasProyecto(projectId, clave)) setVistas(leerVistasProyecto(propio, projectId, principalId));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [propio, projectId, principalId]);

  // Se guarda en localStorage vía almacenSeguro; lo leído ya viene validado.
  const persistir = async (lista: VistaGuardada[]) => {
    if (pendiente.current) return false;
    if (!propio) {
      avisar("No se pudo guardar el cambio: todavía no se ha comprobado tu sesión. Inténtalo de nuevo en un momento.");
      return false;
    }
    pendiente.current = true;
    let ok = false;
    try {
      ({ ok } = await guardarVistasProyectoSerializado(propio, projectId, principalId ?? null, lista, vistas));
    } catch {
      // Sin candado no se escribe: se avisa igual que con una base obsoleta.
    } finally {
      pendiente.current = false;
    }
    // Se relee: otra pestaña pudo escribir entre la liberación del candado y este punto.
    setVistas(leerVistasProyecto(propio, projectId, principalId));
    if (!ok) {
      avisar("No se pudo guardar el cambio. Revisa si la lista cambió en otra pestaña o si el almacenamiento está lleno e inténtalo de nuevo.");
      return false;
    }
    return true;
  };
  const guardar = async (estado: EstadoVista) => {
    if (guardando === null) return false;
    const r = agregarVista(vistas, guardando, estado, nuevoId(), Date.now(), principalId);
    if (!r.ok) {
      avisar(r.motivo === "otra-rama" ? "Ya existe una vista con ese nombre en otra rama. Elige otro nombre." : r.motivo === "lleno" ? `Máximo ${MAX_VISTAS} vistas: borra una para guardar otra` : "Escribe un nombre para la vista");
      return false;
    }
    if (!(await persistir(r.lista))) return false;
    setGuardando(null);
    avisar("Vista guardada");
    return true;
  };
  /** Olvida el nombre a medias y el aviso (al cerrar el menú). */
  const limpiar = () => {
    setGuardando(null);
    setRenombrando(null);
    avisar("");
  };
  return { vistas, guardando, setGuardando, renombrando, setRenombrando, aviso, avisar, persistir, guardar, limpiar };
}

interface Props {
  guardadas: VistasGuardadas;
  menus: Menus;
  /** Filtros, nodo y cámara en el momento de guardar. */
  estadoActual: () => EstadoVista;
  onAplicar: (vista: VistaGuardada) => void;
}

export default function VistasGrafo({ guardadas, menus, estadoActual, onAplicar }: Props) {
  const { vistas, guardando, setGuardando, renombrando, setRenombrando, aviso, avisar, persistir, guardar } = guardadas;
  const { rv } = menus;
  const alPrimero = () => { menus.items("vistas")[0]?.focus(); };
  const alPrimeroTrasPintar = () => { requestAnimationFrame(alPrimero); };
  return (
    <MenuGrafo id="vistas" menus={menus} etiqueta="Guardadas" clase="rg-vistas">
      <button type="button" role="menuitem" className="rg-menu-item" {...rv("guardar")} onClick={() => { setGuardando(""); avisar(vistas.length >= MAX_VISTAS ? `Máximo ${MAX_VISTAS} vistas: borra una para guardar otra` : ""); }}>Guardar vista…</button>
      {guardando !== null && (
        <form className="rg-vistas-form" onSubmit={async (e) => { e.preventDefault(); if (await guardar(estadoActual())) alPrimeroTrasPintar(); }}>
          <input
            type="text"
            maxLength={60}
            autoFocus
            aria-label="Nombre de la vista"
            placeholder="Nombre de la vista"
            value={guardando}
            onChange={(e) => setGuardando(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.preventDefault();
              e.stopPropagation();
              setGuardando(null);
              avisar("");
              alPrimero();
            }}
          />
          <button type="submit" className="rg-tool">Guardar</button>
        </form>
      )}
      <p className="rg-vistas-aviso" role="status">{aviso}</p>
      {vistas.length === 0 && <p className="rg-vistas-vacio">Aún no hay vistas guardadas.</p>}
      <ul className="rg-vistas-lista" role="none">
        {vistas.map((v) => (
          <li key={v.id} role="none">
            {renombrando?.id === v.id ? (
              <input
                type="text"
                maxLength={60}
                autoFocus
                aria-label={`Nuevo nombre de ${v.nombre}`}
                value={renombrando.texto}
                onChange={(e) => setRenombrando({ id: v.id, texto: e.target.value })}
                onKeyDown={async (e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (!(await persistir(renombrarVista(vistas, v.id, renombrando.texto)))) return;
                    setRenombrando(null);
                    alPrimeroTrasPintar();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setRenombrando(null);
                    alPrimeroTrasPintar();
                  }
                }}
              />
            ) : (
              <>
                <button type="button" role="menuitem" className="rg-menu-item rg-vistas-nombre" {...rv(`aplicar-${v.id}`)} onClick={() => onAplicar(v)}>{v.nombre}</button>
                <button type="button" role="menuitem" className="rg-menu-item rg-vistas-op" aria-label={`Renombrar ${v.nombre}`} {...rv(`ren-${v.id}`)} onClick={() => setRenombrando({ id: v.id, texto: v.nombre })}>Renombrar</button>
                <button type="button" role="menuitem" className="rg-menu-item rg-vistas-op" aria-label={`Borrar ${v.nombre}`} {...rv(`del-${v.id}`)} onClick={async () => { if (!(await persistir(borrarVista(vistas, v.id)))) return; avisar("Vista borrada"); alPrimeroTrasPintar(); }}>Borrar</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </MenuGrafo>
  );
}
