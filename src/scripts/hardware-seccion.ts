// Selector «Sección» de la página de hardware abierta: en qué parte del tablero sale.
import { seccionDePagina } from "../lib/secciones-hardware";
import type { PaginaIndice } from "../lib/hardware-editor";
import type { PaginaHw, Respuesta } from "./hardware-editor";

interface OpcionesSeccion {
  disciplina: string;
  senal: AbortSignal;
  ed: { readonly pagina: PaginaHw | null; readonly editable: boolean; readonly indice: PaginaIndice[] };
  api: (metodo: string, opciones?: { query?: Record<string, string>; cuerpo?: Record<string, unknown> }) => Promise<Respuesta>;
  msg: (r: Respuesta) => string;
  alCambiar: (paginas: PaginaIndice[]) => void;
  mostrarEstado: (texto: string) => void;
  mostrarError: (texto: string) => void;
}

export function conectarSeccion({ disciplina, senal, ed, api, msg, alCambiar, mostrarEstado, mostrarError }: OpcionesSeccion) {
  const selector = document.querySelector<HTMLSelectElement>("[data-hw-seccion]");
  function pintarSeccion() {
    const pagina = ed.indice.find((p) => p.slug === ed.pagina?.slug);
    if (selector && pagina) selector.value = seccionDePagina(disciplina, pagina);
  }
  selector?.addEventListener("change", async () => {
    const slug = ed.pagina?.slug;
    if (!slug || !ed.editable) return pintarSeccion();
    mostrarError("");
    mostrarEstado("");
    selector.setAttribute("aria-busy", "true");
    // Un cambio cada vez: la respuesta de uno anterior no puede llegar después y pisar el nuevo. Desactivarlo le quita el foco.
    const conFoco = document.activeElement === selector;
    selector.disabled = true;
    const r = await api("POST", { cuerpo: { accion: "seccion", pagina: slug, seccion: selector.value } });
    selector.disabled = false;
    selector.removeAttribute("aria-busy");
    if (conFoco && (!document.activeElement || document.activeElement === document.body)) selector.focus();
    if (r.status === 200 && Array.isArray(r.json?.paginas)) {
      alCambiar(r.json.paginas);
      mostrarEstado("Sección guardada");
    } else mostrarError(msg(r));
    pintarSeccion(); // lo que quedó guardado de la página abierta, haya fallado o no
  }, { signal: senal });
  return { pintarSeccion };
}
