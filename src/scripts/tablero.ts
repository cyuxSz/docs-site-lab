import { alternarFijada, aplicarGrande, grandeDe, type AlmacenTablero } from "../lib/tablero.ts";

const memoria = new Map<string, string>();

const almacen: AlmacenTablero = {
  getItem(clave: string): string | null {
    try {
      const v = window.localStorage.getItem(clave);
      if (v !== null) return v;
    } catch {}
    return memoria.get(clave) ?? null;
  },
  setItem(clave: string, valor: string): void {
    memoria.set(clave, valor);
    try {
      window.localStorage.setItem(clave, valor);
    } catch {}
  },
  removeItem(clave: string): void {
    memoria.delete(clave);
    try {
      window.localStorage.removeItem(clave);
    } catch {}
  },
};

function conectarTablero(): void {
  const ul = document.querySelector<HTMLElement>(".tb-proy");
  if (!ul) return;

  ul.addEventListener("click", (ev) => {
    const target = ev.target as Element | null;
    const btn = target?.closest<HTMLElement>("[data-fijar-proy]");
    if (!btn || !ul.contains(btn)) return;

    const id = btn.getAttribute("data-fijar-proy");
    if (!id) return;

    const ids = [...ul.querySelectorAll<HTMLElement>("li.tb-pr")]
      .map((li) => li.dataset.proy)
      .filter((x): x is string => Boolean(x));

    const nueva = alternarFijada(almacen, id, ids);
    const grande = grandeDe(nueva, ids);
    const aplicar = () => aplicarGrande(ul, grande, nueva);

    const reducir =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const docVt = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (!reducir && typeof docVt.startViewTransition === "function") {
      docVt.startViewTransition(aplicar);
    } else {
      aplicar();
    }
  });
}

conectarTablero();
