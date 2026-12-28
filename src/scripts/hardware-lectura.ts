// Metadatos, enlace a una sección y comentarios de la página de hardware.
import { fechaRelativa } from "../lib/comentarios";
import { clavePagina } from "../lib/hardware-editor";
import { decodificarAncla } from "../lib/lectura";
import type { PaginaHw } from "./hardware-editor";

interface OpcionesLectura {
  proyecto: string;
  disciplina: string;
  lectura: HTMLElement;
}

export function conectarLectura({ proyecto, disciplina, lectura }: OpcionesLectura) {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const metaAutor = $("[data-hw-autor]");
  const metaFecha = $<HTMLTimeElement>("[data-hw-actualizado]");
  const metaVersion = $("[data-hw-version]");
  let comentariosListos = false;

  function pintarMetadatos(p: PaginaHw | null) {
    metaAutor.textContent = p?.autor || "—";
    metaVersion.textContent = p ? String(p.version) : "—";
    if (p) {
      metaFecha.dateTime = p.actualizado;
      metaFecha.textContent = fechaRelativa(p.actualizado) || p.actualizado;
    } else {
      metaFecha.removeAttribute("datetime");
      metaFecha.textContent = "—";
    }
  }

  function irAlAncla() {
    // La página se pinta después de cargar: el navegador ya no salta solo a la sección del enlace.
    const ancla = decodificarAncla(location.hash);
    const seccion = ancla.startsWith("s-") ? lectura.querySelector<HTMLElement>(`#${CSS.escape(ancla)}`) : null;
    if (seccion) {
      // Tampoco lleva allí el teclado: sin foco, el siguiente Tab empezaría por arriba. Si la persona ya está en otra cosa, no se toca.
      if (document.activeElement === document.body) {
        seccion.tabIndex = -1;
        seccion.focus({ preventScroll: true });
      }
      seccion.scrollIntoView({ block: "start" });
    }
  }

  async function activarComentarios(slug: string) {
    if (comentariosListos) return;
    const seccion = document.querySelector<HTMLElement>("section.comentarios");
    const caja = document.querySelector<HTMLElement>("[data-hw-comentarios]");
    if (!seccion || !caja) return;
    // La clave se fija antes de cargar el script de comentarios: él lee data-pagina al iniciar.
    seccion.dataset.pagina = clavePagina(proyecto, disciplina, slug);
    caja.hidden = false;
    comentariosListos = true;
    try {
      await import("./comentarios");
    } catch {
      caja.hidden = true;
    }
  }

  return { pintarMetadatos, irAlAncla, activarComentarios };
}
