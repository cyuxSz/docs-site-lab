// Pregunta de sí o no con un diálogo de la página (borrar, descartar): resuelve true solo si la persona acepta.

// Siempre se resuelve: con clic, con Escape/cierre, si el diálogo no puede abrirse o si la página se limpia.
export function preguntarEn(dlg: HTMLDialogElement, senal: AbortSignal): Promise<boolean> {
  return new Promise((resolver) => {
    const ctl = new AbortController();
    let hecho = false;
    const fin = (valor: boolean) => {
      if (hecho) return;
      hecho = true;
      ctl.abort();
      if (dlg.open) dlg.close();
      resolver(valor);
    };
    dlg.querySelector("[data-hw-ok]")!.addEventListener(
      "click",
      () => {
        dlg.returnValue = "ok";
        fin(true);
      },
      { signal: ctl.signal },
    );
    dlg.querySelector("[data-hw-no]")!.addEventListener("click", () => fin(false), { signal: ctl.signal });
    dlg.addEventListener("close", () => (dlg.open ? undefined : fin(dlg.returnValue === "ok")), { signal: ctl.signal });
    if (senal.aborted) return fin(false);
    senal.addEventListener("abort", () => fin(false), { signal: ctl.signal });
    dlg.returnValue = "no";
    try {
      if (!dlg.open) dlg.showModal();
    } catch {
      fin(false);
    }
  });
}
