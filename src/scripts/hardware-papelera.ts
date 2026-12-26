// Papelera del editor de hardware: lista las páginas borradas del área y las restaura.
import { fechaRelativa } from "../lib/comentarios";
import { resultadoRestaurarPapelera, urlPagina } from "../lib/hardware-editor";
import type { Respuesta } from "./hardware-editor";

interface OpcionesPapelera {
  proyecto: string;
  disciplina: string;
  senal: AbortSignal;
  api: (metodo: string, opciones?: { query?: Record<string, string>; cuerpo?: Record<string, unknown> }) => Promise<Respuesta>;
  msg: (r: Respuesta) => string;
}

export function conectarPapelera({ proyecto, disciplina, senal, api, msg }: OpcionesPapelera) {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const escuchar = (el: EventTarget, tipo: string, fn: (e: any) => unknown) => el.addEventListener(tipo, fn, { signal: senal });
  const btnPapelera = $<HTMLButtonElement>("[data-hw-abrir-papelera]");
  const dlgPapelera = $<HTMLDialogElement>("#hw-papelera");
  const listaPapelera = dlgPapelera.querySelector<HTMLElement>("[data-hw-papelera-lista]")!;
  const estadoPapelera = dlgPapelera.querySelector<HTMLElement>("[data-hw-papelera-estado]")!;

  function filaPapelera(e: { id: string; titulo: string; borradoPor: string; borrado: string }) {
    const li = document.createElement("li");
    li.className = "hw-papelera-item";
    const info = document.createElement("span");
    info.className = "hw-papelera-info";
    const titulo = document.createElement("strong");
    titulo.textContent = e.titulo;
    const quien = document.createElement("span");
    quien.className = "hw-papelera-meta";
    quien.append(`Borrada por ${e.borradoPor} · `);
    const t = document.createElement("time");
    t.dateTime = e.borrado;
    t.textContent = fechaRelativa(e.borrado) || e.borrado;
    quien.append(t);
    info.append(titulo, quien);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn hw-papelera-restaurar";
    b.dataset.id = e.id;
    b.textContent = "Restaurar";
    b.setAttribute("aria-label", `Restaurar «${e.titulo}»`);
    li.append(info, b);
    return li;
  }
  escuchar(btnPapelera, "click", async () => {
    listaPapelera.replaceChildren();
    estadoPapelera.textContent = "Cargando…";
    if (!dlgPapelera.open) dlgPapelera.showModal();
    const r = await api("GET", { query: { papelera: "1" } });
    if (!dlgPapelera.open) return;
    if (r.status !== 200 || !Array.isArray(r.json?.papelera)) {
      estadoPapelera.textContent = msg(r);
      return;
    }
    const entradas = r.json.papelera as { id: string; slug: string; titulo: string; borradoPor: string; borrado: string }[];
    estadoPapelera.textContent = entradas.length ? "" : "La papelera está vacía";
    listaPapelera.replaceChildren(...entradas.map(filaPapelera));
  });
  escuchar(listaPapelera, "click", async (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("button.hw-papelera-restaurar");
    if (!b || b.disabled) return;
    b.disabled = true;
    estadoPapelera.textContent = "Restaurando…";
    const r = await api("POST", { cuerpo: { accion: "restaurar-papelera", id: b.dataset.id } });
    const res = resultadoRestaurarPapelera(r.status, r);
    if (!res.ok || !r.json?.pagina) {
      b.disabled = false;
      estadoPapelera.textContent = res.mensaje || msg(r);
      return;
    }
    estadoPapelera.textContent = "Página restaurada";
    dlgPapelera.close();
    location.assign(urlPagina(proyecto, disciplina, r.json.pagina.slug));
  });
  escuchar(dlgPapelera.querySelector("[data-hw-no]")!, "click", () => dlgPapelera.close());
  escuchar(dlgPapelera, "close", () => btnPapelera.focus());
}
