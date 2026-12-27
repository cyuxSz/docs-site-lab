import { alternarFijada, aplicarGrande, grandeDe, type AlmacenTablero } from "../lib/tablero.ts";
import { actualizarAnillo } from "../lib/anillo.ts";
import { conCuenta } from "../lib/cuenta-lectura.ts";
import { contarLeidas, leidas } from "../lib/progreso-lectura.ts";
import { almacenSeguro, type Almacen } from "../lib/rutas.ts";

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

    const docVt = document as Document & { startViewTransition?: (cb: () => void) => { ready?: Promise<unknown> } };
    if (!reducir && typeof docVt.startViewTransition === "function") {
      // El cambio se aplica aunque el navegador se salte la animación (pestaña oculta, otra en curso): no es un error.
      docVt.startViewTransition(aplicar)?.ready?.catch(() => {});
    } else {
      aplicar();
    }
  });
}

conectarTablero();

// Anillo de cada proyecto: páginas leídas por esta cuenta en este dispositivo.
function pintarLectura(alm: Almacen): void {
  for (const pieza of document.querySelectorAll<HTMLElement>("li.tb-pr")) {
    const rutas: string[] = JSON.parse(pieza.querySelector<HTMLElement>("[data-lectura-rutas]")?.dataset.lecturaRutas ?? "[]");
    if (rutas.length) actualizarAnillo(pieza, contarLeidas(leidas(alm, pieza.dataset.proy ?? ""), rutas), rutas.length);
  }
}
conCuenta(document, almacenSeguro(() => window.localStorage), (alm) => {
  pintarLectura(alm);
  window.addEventListener("pageshow", (e) => e.persisted && pintarLectura(alm));
});
