// «Archivos sin usar» del editor de hardware: adjuntos del área que ninguna página menciona, con su borrado.
// El borrado no tiene vuelta atrás, así que pide un segundo clic; el servidor vuelve a comprobar que nadie use el archivo.
import { fechaRelativa } from "../lib/comentarios";
import { mensajeRespuesta, pedirApi } from "../lib/hardware-editor";
import { avisoSinUsar, notaSinUsar, SIN_COMPROBAR, tamanoLegible, type ArchivoSinUsar } from "../lib/sin-usar";

export function conectarSinUsar({ proyecto, disciplina, senal }: { proyecto: string; disciplina: string; senal: AbortSignal }) {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const escuchar = (el: EventTarget, tipo: string, fn: (e: any) => unknown) => el.addEventListener(tipo, fn, { signal: senal });
  const abrir = $<HTMLButtonElement>("[data-hw-abrir-sin-usar]");
  const dlg = $<HTMLDialogElement>("#hw-sin-usar");
  const lista = dlg.querySelector<HTMLElement>("[data-hw-sin-usar-lista]")!;
  const nota = dlg.querySelector<HTMLElement>("[data-hw-sin-usar-nota]")!;
  const estado = dlg.querySelector<HTMLElement>("[data-hw-sin-usar-estado]")!;
  let vez = 0; // cada apertura: una respuesta de la anterior ya no pinta nada

  let consulta = 0;
  const query = new URLSearchParams({ proyecto, disciplina, lista: "1", sinusar: "1" });
  const consultar = () => pedirApi((u, i) => fetch(u, i), `/api/archivos/?${query}`, { credentials: "same-origin", cache: "no-store" }, { senal });

  function fila(a: ArchivoSinUsar) {
    const li = document.createElement("li");
    li.className = "hw-papelera-item";
    const info = document.createElement("span");
    info.className = "hw-papelera-info";
    const enlace = document.createElement("a");
    enlace.href = `/api/archivos/?${new URLSearchParams({ proyecto, id: a.id })}`;
    enlace.target = "_blank";
    enlace.rel = "noopener";
    enlace.textContent = a.nombre;
    const meta = document.createElement("span");
    meta.className = "hw-papelera-meta";
    meta.textContent = `${tamanoLegible(a.tamano)} · ${a.subidoPor} · ${fechaRelativa(a.fecha) || a.fecha}`;
    info.append(enlace, meta);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn hw-papelera-restaurar";
    b.dataset.id = a.id;
    b.dataset.nombre = a.nombre;
    b.textContent = "Borrar";
    b.setAttribute("aria-label", `Borrar «${a.nombre}»`);
    li.append(info, b);
    return li;
  }

  escuchar(abrir, "click", async () => {
    const mia = ++vez;
    lista.replaceChildren();
    nota.textContent = "";
    estado.textContent = "Cargando…";
    if (!dlg.open) dlg.showModal();
    const r = await consultar();
    if (mia !== vez || !dlg.open) return;
    if (r.status !== 200 || !Array.isArray(r.json?.archivos)) {
      estado.textContent = mensajeRespuesta(r.status, r);
      return;
    }
    nota.textContent = notaSinUsar(r.json);
    estado.textContent = r.json.sinComprobar ? SIN_COMPROBAR : r.json.archivos.length ? "" : "No hay archivos sin usar.";
    lista.replaceChildren(...(r.json.archivos as ArchivoSinUsar[]).map(fila));
  });

  escuchar(lista, "click", async (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("button[data-id]");
    if (!b || b.disabled) return;
    const nombre = b.dataset.nombre!;
    if (!b.dataset.paso) {
      b.dataset.paso = "confirmar";
      b.textContent = "Borrar para siempre";
      b.setAttribute("aria-label", `Borrar «${nombre}» para siempre`);
      estado.textContent = `«${nombre}» no se podrá recuperar. Pulsa otra vez para borrarlo.`;
      return;
    }
    const mia = vez;
    b.disabled = true;
    estado.textContent = "Borrando…";
    const cuerpo = { proyecto, id: b.dataset.id, sinUsar: true, ...(b.dataset.paso === "historial" && { historial: true }) };
    const r = await pedirApi(
      (u, i) => fetch(u, i),
      "/api/archivos/",
      { method: "DELETE", credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) },
      { senal },
    );
    if (mia !== vez) return;
    const aviso = avisoSinUsar(nombre, r.status, r.json?.codigo);
    estado.textContent = aviso.texto ?? mensajeRespuesta(r.status, r);
    if (aviso.quitar) {
      const li = b.closest("li")!;
      const vecino = (li.nextElementSibling ?? li.previousElementSibling)?.querySelector<HTMLElement>("button");
      li.remove();
      (vecino ?? dlg.querySelector<HTMLElement>("#hw-sin-usar-titulo")!).focus();
      if (r.status === 200 || r.status === 404) {
        const turno = ++consulta;
        nota.textContent = "";
        const actual = await consultar();
        if (mia !== vez || !dlg.open || turno !== consulta) return;
        if (actual.status === 200 && Array.isArray(actual.json?.archivos)) nota.textContent = notaSinUsar(actual.json);
      }
      return;
    }
    b.disabled = false;
    if (aviso.confirmarHistorial) b.dataset.paso = "historial";
    b.focus();
  });
  escuchar(dlg.querySelector("[data-hw-no]")!, "click", () => dlg.close());
  escuchar(dlg, "close", () => {
    vez++;
    abrir.focus();
  });
}
