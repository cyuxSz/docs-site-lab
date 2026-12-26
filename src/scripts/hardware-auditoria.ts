// Estado de auditoría de la página de hardware abierta: insignia, aviso de cambios posteriores y selector para quien edita.
import { cambioTrasAuditoria, claseEstado, cuerpoAuditoria, etiquetaEstado, MENSAJE_AUDITORIA_409 } from "../lib/auditoria";
import type { PaginaHw, Respuesta } from "./hardware-editor";

interface OpcionesAuditoria {
  proyecto: string;
  disciplina: string;
  senal: AbortSignal;
  /** Lo que cambia en el editor; se lee cada vez, no se guarda. */
  ed: { readonly pagina: PaginaHw | null; readonly editable: boolean };
  api: (metodo: string, opciones?: { query?: Record<string, string>; cuerpo?: Record<string, unknown> }) => Promise<Respuesta>;
  msg: (r: Respuesta) => string;
  mostrarEstado: (texto: string) => void;
  mostrarError: (texto: string) => void;
}

export function conectarAuditoria({ proyecto, disciplina, senal, ed, api, msg, mostrarEstado, mostrarError }: OpcionesAuditoria) {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const escuchar = (el: EventTarget, tipo: string, fn: (e: any) => unknown) => el.addEventListener(tipo, fn, { signal: senal });
  const insigniaAuditoria = $("[data-hw-auditoria-insignia]");
  const cambioAuditoria = $("[data-hw-auditoria-cambio]");
  const selAuditoria = $<HTMLSelectElement>("[data-hw-auditoria]");
  let estadoAuditoria = "sin-auditar";
  let auditoriaPagina: unknown = null; // { estado, cambiado } de la página abierta

  // Insignia para todos y select para quien puede editar. Un valor que no sea un estado conocido se muestra como sin auditar.
  function pintarAuditoria(estado: unknown) {
    estadoAuditoria = etiquetaEstado(estado) ? (estado as string) : "sin-auditar";
    insigniaAuditoria.className = `${claseEstado(estadoAuditoria)} hw-auditoria-insignia`;
    insigniaAuditoria.textContent = etiquetaEstado(estadoAuditoria);
    insigniaAuditoria.setAttribute("aria-label", `Estado de auditoría: ${etiquetaEstado(estadoAuditoria)}`);
    insigniaAuditoria.hidden = false;
    selAuditoria.value = estadoAuditoria;
    pintarCambioAuditoria();
  }
  // El estado «Auditada» se conserva al editar; aquí se avisa de que el texto ya no es el que se auditó.
  function pintarCambioAuditoria() {
    cambioAuditoria.hidden = !cambioTrasAuditoria(auditoriaPagina, ed.pagina?.actualizado);
  }
  function fijarAuditoria(auditoria: any, porDefecto?: string) {
    auditoriaPagina = auditoria;
    pintarAuditoria(auditoria?.estado ?? porDefecto);
  }
  function ocultarAuditoria() {
    insigniaAuditoria.hidden = true;
    cambioAuditoria.hidden = true;
  }
  let guardandoAuditoria = false;
  escuchar(selAuditoria, "change", async () => {
    const nuevo = selAuditoria.value;
    const slug = ed.pagina?.slug;
    if (!slug || !ed.editable || guardandoAuditoria || nuevo === estadoAuditoria) {
      selAuditoria.value = estadoAuditoria;
      return;
    }
    guardandoAuditoria = true;
    selAuditoria.setAttribute("aria-busy", "true");
    mostrarError("");
    const r = await api("POST", { cuerpo: cuerpoAuditoria(proyecto, disciplina, slug, nuevo, ed.pagina!.version) });
    guardandoAuditoria = false;
    selAuditoria.removeAttribute("aria-busy");
    // Si mientras tanto se abrió otra página, su estado ya está pintado: no se toca.
    if (ed.pagina?.slug !== slug) return;
    if (r.status !== 200) {
      selAuditoria.value = estadoAuditoria;
      mostrarError(r.json?.codigo === "version" ? MENSAJE_AUDITORIA_409 : msg(r));
      return;
    }
    fijarAuditoria(r.json?.auditoria, nuevo);
    mostrarEstado("Estado guardado");
  });

  return { fijarAuditoria, pintarCambioAuditoria, ocultarAuditoria };
}
