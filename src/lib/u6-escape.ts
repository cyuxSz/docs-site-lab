interface EventoEscape {
  key: string;
  defaultPrevented: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}
interface ContextoEscape {
  seleccionado: boolean;
  protegido: boolean;
  pantallaCompleta: boolean;
}

export function escapeDeselecciona(e: EventoEscape, ctx: ContextoEscape): boolean {
  return e.key === "Escape" && !e.defaultPrevented && !e.altKey && !e.ctrlKey && !e.metaKey &&
    !e.shiftKey && ctx.seleccionado && !ctx.protegido && !ctx.pantallaCompleta;
}
