// Menús desplegables de la barra del grafo ("Mostrar", "Guardadas", "Más"): uno abierto a la vez, foco en los ítems.
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { accionMenu, navegarLista } from "../lib/menu";

export type MenuId = "vista" | "mas" | "vistas";

export interface Menus {
  /** Menú abierto, o null. */
  menu: MenuId | null;
  botones: RefObject<Record<MenuId, HTMLButtonElement | null>>;
  botonId: (id: MenuId) => string;
  panelId: (id: MenuId) => string;
  items: (id: MenuId) => HTMLElement[];
  /** Props de foco itinerante de un ítem. */
  rv: (clave: string) => { tabIndex: number; onFocus: (e: FocusEvent) => void };
  cerrar: (devolverFoco: boolean) => void;
  alternar: (id: MenuId) => void;
  /** Ítem de acción: ejecuta y cierra el menú devolviendo el foco a su botón. */
  accion: (fn: () => void) => () => void;
  tecla: (id: MenuId) => (e: KeyboardEvent<HTMLDivElement>) => void;
}

/** `alCerrar` limpia lo que estuviera a medias dentro del menú (nombre de una vista, avisos). */
export function useMenus(root: RefObject<HTMLElement | null>, projectId: string, alCerrar: () => void): Menus {
  const [menu, setMenu] = useState<MenuId | null>(null);
  const [item, setItem] = useState("");
  const botones = useRef<Record<MenuId, HTMLButtonElement | null>>({ vista: null, mas: null, vistas: null });
  const foco = useRef<"primero" | "ultimo" | null>(null);

  const panelId = (id: MenuId) => `rg-menu-${id}-${projectId}`;
  const botonId = (id: MenuId) => `rg-menubtn-${id}-${projectId}`;
  const items = (id: MenuId) => Array.from(root.current?.querySelectorAll<HTMLElement>(`[data-menu="${id}"] [role^="menuitem"]`) ?? []);
  const rv = (k: string) => ({ tabIndex: item === k ? 0 : -1, onFocus: () => setItem(k) });
  const abrir = (id: MenuId, donde: "primero" | "ultimo") => {
    foco.current = donde;
    setItem("");
    setMenu(id);
  };
  const cerrar = (devolverFoco: boolean) => {
    const m = menu;
    setMenu(null);
    alCerrar();
    if (devolverFoco && m) botones.current[m]?.focus();
  };
  const alternar = (id: MenuId) => (menu === id ? cerrar(false) : abrir(id, "primero"));
  const accion = (fn: () => void) => () => { cerrar(true); fn(); };
  const tecla = (id: MenuId) => (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (menu !== id) {
      if (t === botones.current[id] && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        abrir(id, e.key === "ArrowUp" ? "ultimo" : "primero");
      }
      return;
    }
    const a = accionMenu(e.key);
    if (a === "cerrar") {
      // Esc cierra solo el menú: no sale de la presentación ni cierra el Panorama ni el panel.
      e.preventDefault();
      e.stopPropagation();
      cerrar(true);
      return;
    }
    // Tab cierra sin quitar el foco al siguiente control (el cambio de foco ocurre antes de ocultar el menú).
    // Si el foco sigue dentro (del nombre de una vista a «Guardar»), el menú se queda abierto.
    if (a === "salir") {
      setTimeout(() => {
        const panel = document.getElementById(panelId(id));
        if (!panel?.contains(document.activeElement)) cerrar(false);
      }, 0);
      return;
    }
    if (t.tagName === "INPUT") return;
    // Enter y espacio activan el botón enfocado de forma nativa.
    const lista = items(id);
    const n = navegarLista(e.key, lista.indexOf(t), lista.length);
    if (n !== null) { e.preventDefault(); lista[n]?.focus(); }
  };
  useEffect(() => {
    if (!menu || !foco.current) return;
    const lista = items(menu);
    (foco.current === "ultimo" ? lista[lista.length - 1] : lista[0])?.focus();
    foco.current = null;
  }, [menu]);
  // Clic o toque fuera del menú lo cierra; el listener solo existe mientras hay un menú abierto.
  useEffect(() => {
    if (!menu) return;
    const fuera = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest?.(".rg-menu")) return;
      setMenu(null);
      alCerrar();
    };
    document.addEventListener("pointerdown", fuera);
    return () => document.removeEventListener("pointerdown", fuera);
  }, [menu]);

  return { menu, botones, botonId, panelId, items, rv, cerrar, alternar, accion, tecla };
}

/** Botón con su panel. Los ítems llevan role="menuitem…" y `menus.rv(clave)`. */
export default function MenuGrafo({ id, menus, etiqueta, clase, children }: { id: MenuId; menus: Menus; etiqueta: string; clase?: string; children: ReactNode }) {
  const abierto = menus.menu === id;
  return (
    <div className={clase ? `rg-menu ${clase}` : "rg-menu"} onKeyDown={menus.tecla(id)}>
      <button
        ref={(el) => { menus.botones.current[id] = el; }}
        id={menus.botonId(id)}
        type="button"
        className="rg-tool"
        aria-haspopup="menu"
        aria-expanded={abierto}
        aria-controls={menus.panelId(id)}
        onClick={() => menus.alternar(id)}
      >
        {etiqueta} ▾
      </button>
      <div className="rg-menu-panel" role="menu" id={menus.panelId(id)} aria-labelledby={menus.botonId(id)} data-menu={id} hidden={!abierto}>
        {children}
      </div>
    </div>
  );
}
