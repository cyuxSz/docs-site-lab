// Vista de lector de la página de hardware.
import { altoAviso } from "../lib/cabecera";

export function medirAvisoLector() {
  // Alto del aviso de la vista de lector: el comentario enlazado deja ese espacio libre bajo la cabecera.
  const avisoLector = document.querySelector<HTMLElement>("[data-hw-aviso-lector]");
  if (avisoLector) {
    const publicarAviso = () => document.documentElement.style.setProperty("--aviso-lector-alto", altoAviso(avisoLector.offsetHeight));
    publicarAviso();
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(publicarAviso).observe(avisoLector);
  }
}

interface OpcionesVistaLector {
  senal: AbortSignal;
  estaEditando: () => boolean;
  estaOrganizando: () => boolean;
  pintarIndice: () => void;
}

export function conectarVistaLector({ senal, estaEditando, estaOrganizando, pintarIndice }: OpcionesVistaLector) {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const escuchar = (el: EventTarget, tipo: string, fn: (e: any) => unknown, capture = false) => el.addEventListener(tipo, fn, { signal: senal, capture });

  const btnVerLector = $<HTMLButtonElement>("[data-hw-ver-lector]");
  const btnSalirLector = $<HTMLButtonElement>("[data-hw-salir-lector]");

  function entrarVistaLector() {
    if (estaEditando()) return;
    document.documentElement.setAttribute("data-vista-lector", "");
    btnVerLector.setAttribute("aria-pressed", "true");
    btnSalirLector.focus();
  }
  function salirVistaLector() {
    document.documentElement.removeAttribute("data-vista-lector");
    btnVerLector.setAttribute("aria-pressed", "false");
    // El menú que lo contiene se cierra al salir de él.
    (btnVerLector.closest("[hidden]") ? $("[data-pagina-menu-btn]") : btnVerLector).focus();
  }
  escuchar(btnVerLector, "click", entrarVistaLector);
  escuchar(btnVerLector, "click", () => {
    if (estaOrganizando() && document.documentElement.hasAttribute("data-vista-lector")) pintarIndice();
  });
  escuchar(btnSalirLector, "click", salirVistaLector);
  escuchar(document, "keydown", (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey || e.defaultPrevented) return;
    if (!document.documentElement.hasAttribute("data-vista-lector")) return;
    if (document.querySelector("dialog[open]")) return;
    salirVistaLector();
  });
}
