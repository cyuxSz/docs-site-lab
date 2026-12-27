// Diálogo «Nueva página» de Electrónica y Mecánica: título, plantilla y dirección que no choque con otra.
import { slugDeTitulo, slugUnico, urlPagina } from "../lib/hardware-editor";
import { OTRAS, seccionDePagina } from "../lib/secciones-hardware.ts";
import type { Respuesta } from "./hardware-editor";

interface OpcionesNueva {
  proyecto: string;
  disciplina: string;
  senal: AbortSignal;
  /** Direcciones que ya usa la disciplina. */
  slugs: () => string[];
  /** Sección de la página que se está viendo; vacía en el tablero. */
  seccionActual: () => string;
  /** La página recién creada se abre en el editor. */
  editarAlCrear: boolean;
  api: (metodo: string, opciones?: { query?: Record<string, string>; cuerpo?: Record<string, unknown> }) => Promise<Respuesta>;
  msg: (r: Respuesta) => string;
  puedeEscribir: () => boolean;
  mostrarEstado: (texto: string) => void;
}

export function conectarNueva({ proyecto, disciplina, senal, slugs, seccionActual, editarAlCrear, api, msg, puedeEscribir, mostrarEstado }: OpcionesNueva) {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const escuchar = (el: EventTarget, tipo: string, fn: (e: any) => unknown) => el.addEventListener(tipo, fn, { signal: senal });
  const btnNueva = $<HTMLButtonElement>("[data-hw-nueva]");
  const btnPanelNueva = $<HTMLButtonElement>("[data-hw-panel-nueva]");
  const dlgNueva = $<HTMLDialogElement>("#hw-nueva");
  const formNueva = dlgNueva.querySelector<HTMLFormElement>("[data-hw-nueva-form]")!;
  const inputNueva = $<HTMLInputElement>("#hw-nueva-nombre");
  const errNueva = $("[data-hw-nueva-error]");
  const selSeccion = $<HTMLSelectElement>("#hw-nueva-seccion");
  let seccionElegida = false;
  // La plantilla propone la sección donde suele ir (Pinout, en «Potencia y conexiones»), mientras nadie elija otra.
  escuchar(selSeccion, "change", () => (seccionElegida = true));
  for (const opcion of formNueva.querySelectorAll<HTMLInputElement>("[name=plantilla]")) {
    escuchar(opcion, "change", () => {
      if (seccionElegida) return;
      const propuesta = seccionDePagina(disciplina, { slug: opcion.value });
      selSeccion.value = propuesta === OTRAS.id ? "" : propuesta;
    });
  }
  let origenNueva: HTMLButtonElement | null = null;
  function abrirNueva(e: Event) {
    if (!puedeEscribir() || dlgNueva.open) return;
    origenNueva = e.currentTarget as HTMLButtonElement;
    mostrarEstado("");
    formNueva.reset();
    // Creada desde una página, va a la misma sección que ella.
    const actual = seccionActual();
    seccionElegida = actual !== "" && actual !== OTRAS.id;
    if (seccionElegida) selSeccion.value = actual;
    errNueva.hidden = true;
    dlgNueva.showModal();
    inputNueva.focus();
  }
  escuchar(btnNueva, "click", abrirNueva);
  if (btnPanelNueva) escuchar(btnPanelNueva, "click", abrirNueva);
  escuchar(dlgNueva, "close", () => origenNueva?.focus());
  escuchar(dlgNueva.querySelector("[data-hw-no]")!, "click", () => dlgNueva.close());
  escuchar(formNueva, "submit", async (e) => {
    e.preventDefault();
    if (!puedeEscribir() || !dlgNueva.open) return;
    const titulo = inputNueva.value.trim();
    const base = slugDeTitulo(titulo);
    if (!base) {
      errNueva.textContent = "Escribe un título con letras o números.";
      errNueva.hidden = false;
      inputNueva.focus();
      return;
    }
    const slug = slugUnico(base, slugs());
    const plantilla = String(new FormData(formNueva).get("plantilla") ?? "blanco");
    const seccion = new FormData(formNueva).get("seccion");
    const r = await api("POST", { cuerpo: { accion: "crear", pagina: slug, titulo, ...(plantilla !== "blanco" ? { plantilla } : {}), ...(seccion ? { seccion } : {}) } });
    if (r.status !== 201) {
      errNueva.textContent = msg(r);
      errNueva.hidden = false;
      return;
    }
    dlgNueva.close();
    const destino = urlPagina(proyecto, disciplina, slug);
    location.assign(editarAlCrear ? destino + "&editar=1" : destino);
  });
}
