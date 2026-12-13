// Controlador del diálogo de tres pasos para mandar un proyecto a la papelera o aprobar su solicitud.
// Lo usan /admin/proyectos/ y /borrado/ sobre el mismo marcado (<dialog id="borrado-dialogo">).
// Paso 1: aviso. Paso 2: escribir el identificador. Paso 3: botón final, el único que envía.
import {
  confirmacionCoincide,
  cuerpoAprobarBorrado,
  cuerpoSolicitarBorrado,
  mensajeErrorBorrado,
  opcionesEscrituraBorrado,
  pasosDialogoBorrado,
  urlBorrado,
  type ModoDialogoBorrado,
  type PasosDialogoBorrado,
  type SolicitudBorrado,
} from "../lib/borrado.ts";

export interface PeticionBorrado {
  modo: ModoDialogoBorrado;
  id: string;
  nombre: string;
  estado?: string | null;
  esPropietario: boolean;
  solicitud: SolicitudBorrado | null;
  /** Botón que abrió el diálogo: recupera el foco si se cancela. */
  disparador: HTMLElement | null;
}

export interface DialogoBorrado {
  abrir(peticion: PeticionBorrado): void;
}

async function leerJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await res.json();
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Conecta el diálogo. `alTerminar` recibe la respuesta del servidor cuando el envío sale bien, ya con el diálogo cerrado. */
export function crearDialogoBorrado(
  dialog: HTMLDialogElement,
  opts: {
    pedir: typeof fetch;
    signal: AbortSignal;
    alTerminar: (data: Record<string, unknown> | null, peticion: PeticionBorrado) => void | Promise<void>;
  },
): DialogoBorrado {
  const { pedir, signal } = opts;
  const pieza = <T extends HTMLElement>(sel: string): T => {
    const el = dialog.querySelector<T>(sel);
    if (!el) throw new Error(`Falta elemento requerido: ${sel}`);
    return el;
  };

  const titulo = pieza("[data-borrado-titulo]");
  const progreso = pieza("[data-borrado-progreso]");
  const texto = pieza("[data-borrado-texto]");
  const campo = pieza("[data-borrado-campo]");
  const etiqueta = pieza("[data-borrado-etiqueta]");
  const input = pieza<HTMLInputElement>("[data-borrado-input]");
  const error = pieza("[data-borrado-error]");
  const btnSeguir = pieza<HTMLButtonElement>("[data-borrado-seguir]");
  const btnFinal = pieza<HTMLButtonElement>("[data-borrado-final]");
  const btnCancelar = pieza<HTMLButtonElement>("[data-borrado-cancelar]");

  let peticion: PeticionBorrado | null = null;
  let textos: PasosDialogoBorrado | null = null;
  let paso = 1;
  let enviando = false;

  const mostrarError = (mensaje: string) => {
    error.textContent = mensaje;
    error.hidden = !mensaje;
  };

  const coincide = () => Boolean(peticion) && confirmacionCoincide(peticion!.id, input.value);

  const pintarPaso = (n: number) => {
    if (!peticion || !textos) return;
    paso = n;
    dialog.dataset.paso = String(n);
    progreso.textContent = `Paso ${n} de 3`;
    titulo.textContent = textos.titulo;
    texto.textContent = n === 1 ? textos.aviso : n === 2 ? textos.pideId : textos.ultimo;
    campo.hidden = n !== 2;
    btnSeguir.hidden = n === 3;
    btnSeguir.disabled = n === 2 && !coincide();
    btnFinal.hidden = n !== 3;
    btnFinal.disabled = false;
    btnFinal.textContent = textos.botonFinal;
    // En el último paso el foco va al título, no al botón final: un Enter de más no envía.
    if (n === 2) input.focus();
    else titulo.focus();
  };

  const cerrar = (devolverFoco: boolean) => {
    const disparador = peticion?.disparador ?? null;
    if (dialog.open) dialog.close();
    peticion = null;
    textos = null;
    input.value = "";
    mostrarError("");
    if (devolverFoco && disparador && disparador.isConnected) disparador.focus();
  };

  const avanzar = () => {
    if (!peticion || enviando) return;
    if (paso === 1) {
      pintarPaso(2);
      return;
    }
    if (paso === 2 && coincide()) {
      mostrarError("");
      pintarPaso(3);
    }
  };

  const enviar = async () => {
    if (!peticion || enviando || paso !== 3) return;
    const actual = peticion;
    // Se vuelve a leer el campo: lo que viaja es lo que hay escrito ahora, nunca el id que la página ya conoce.
    const tecleado = input.value;
    if (!confirmacionCoincide(actual.id, tecleado)) {
      pintarPaso(2);
      mostrarError("El identificador ya no coincide. Escríbelo otra vez.");
      return;
    }

    enviando = true;
    btnFinal.disabled = true;
    btnCancelar.disabled = true;
    mostrarError("");
    try {
      const cuerpo = actual.modo === "aprobar" ? cuerpoAprobarBorrado(actual.id, tecleado) : cuerpoSolicitarBorrado(actual.id, tecleado);
      const res = await pedir(urlBorrado(), { ...opcionesEscrituraBorrado(cuerpo), signal });
      const data = await leerJson(res);
      if (!res.ok) {
        mostrarError(mensajeErrorBorrado(res.status, { servidor: data?.error, retryAfter: res.headers.get("Retry-After") }));
        return;
      }
      cerrar(false);
      await opts.alTerminar(data, actual);
    } catch {
      if (!signal.aborted && peticion === actual) mostrarError(mensajeErrorBorrado("red"));
    } finally {
      enviando = false;
      btnFinal.disabled = false;
      btnCancelar.disabled = false;
    }
  };

  btnSeguir.addEventListener("click", avanzar, { signal });
  btnFinal.addEventListener("click", () => void enviar(), { signal });
  btnCancelar.addEventListener(
    "click",
    () => {
      if (!enviando) cerrar(true);
    },
    { signal },
  );
  input.addEventListener(
    "input",
    () => {
      if (paso === 2) btnSeguir.disabled = !coincide();
    },
    { signal },
  );
  input.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        avanzar();
      }
    },
    { signal },
  );
  // Escape llega como evento «cancel» del <dialog>.
  dialog.addEventListener(
    "cancel",
    (e) => {
      e.preventDefault();
      if (!enviando) cerrar(true);
    },
    { signal },
  );

  return {
    abrir(nueva: PeticionBorrado) {
      if (enviando) return;
      peticion = nueva;
      textos = pasosDialogoBorrado(nueva);
      input.value = "";
      etiqueta.textContent = textos.etiquetaId;
      mostrarError("");
      btnCancelar.disabled = false;
      if (!dialog.open) dialog.showModal();
      pintarPaso(1);
    },
  };
}
