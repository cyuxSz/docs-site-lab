// Controlador de /borrado/?proyecto=<id>: enseña la solicitud de borrado abierta de un proyecto y deja aprobarla
// con el diálogo de tres pasos. Aquí solo se aprueba; abrir, anular y restaurar se hacen en el panel de administración.
// Todo dato se pinta con textContent.
import {
  accionesBorrado,
  mensajeErrorBorrado,
  mensajeResultadoBorrado,
  normalizarEstadoBorrado,
  normalizarSolicitud,
  proyectoDeConsulta,
  textoAprobaciones,
  urlBorrado,
  type EstadoBorrado,
} from "../lib/borrado.ts";
import { crearDialogoBorrado } from "./borrado-dialogo.ts";

const controladores = new WeakMap<HTMLElement, AbortController>();

async function leerJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await res.json();
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function fechaCorta(ms: number): string {
  const d = new Date(ms);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" }) : "";
}

/** Inicializa la página de aprobación sobre el contenedor raíz dado. */
export async function iniciarBorrado(root: HTMLElement, deps: { fetchFn?: typeof fetch } = {}): Promise<void> {
  const doc = root.ownerDocument;
  const AC = doc.defaultView?.AbortController ?? AbortController;
  controladores.get(root)?.abort();
  const ctl = new AC();
  controladores.set(root, ctl);
  const { signal } = ctl;
  const pedir = deps.fetchFn ?? fetch;

  const $ = <T extends HTMLElement>(sel: string): T => {
    const el = root.querySelector<T>(sel);
    if (!el) throw new Error(`Falta elemento requerido: ${sel}`);
    return el;
  };

  const lblEstado = $("[data-borrado-estado]");
  const detalle = $("[data-borrado-detalle]");
  const lblProyecto = $("[data-borrado-proyecto]");
  const lblConteo = $("[data-borrado-conteo]");
  const lblQuien = $("[data-borrado-quien]");
  const lblAprobaron = $("[data-borrado-aprobaron]");
  const btnAprobar = $<HTMLButtonElement>("[data-borrado-aprobar-btn]");

  let estado: EstadoBorrado | null = null;

  const decir = (texto: string) => {
    lblEstado.textContent = texto;
    lblEstado.hidden = !texto;
  };

  const soloLinea = (texto: string) => {
    detalle.hidden = true;
    btnAprobar.hidden = true;
    decir(texto);
  };

  // Pinta la solicitud abierta. Devuelve si quien mira puede aprobarla.
  const pintarDetalle = (e: EstadoBorrado): boolean => {
    const s = e.solicitud!;
    lblProyecto.textContent = `${e.proyecto.nombre} (${e.proyecto.id})`;
    lblConteo.textContent = textoAprobaciones(s);

    const caduca = doc.createElement("time");
    const d = new Date(s.caduca);
    if (Number.isFinite(d.getTime())) caduca.dateTime = d.toISOString();
    caduca.textContent = fechaCorta(s.caduca);
    lblQuien.replaceChildren(doc.createTextNode(`${s.solicitadoPor ? `Abierta por @${s.solicitadoPor} · ` : ""}caduca `), caduca);

    const lista = s.aprobaciones.map((a) => `@${a.login}${a.vigente ? "" : " (ya no cuenta)"}`).join(", ");
    lblAprobaron.textContent = lista ? `Aprobaron: ${lista}` : "Todavía no la aprueba nadie.";

    const puede = accionesBorrado({
      yo: e.yo,
      esAdmin: e.puedeSolicitar,
      esPropietario: e.esPropietario,
      origen: "registro",
      estado: "borrador",
      solicitud: s,
      ahora: Date.now(),
    }).aprobar;
    btnAprobar.hidden = !puede;
    detalle.hidden = false;
    return puede;
  };

  const pintar = (e: EstadoBorrado) => {
    estado = e;
    if (e.enPapelera) return soloLinea(`«${e.proyecto.nombre}» ya está en la papelera.`);
    if (!e.solicitud || e.solicitud.caduca <= Date.now()) return soloLinea(`No hay ninguna solicitud de borrado abierta para «${e.proyecto.nombre}».`);
    const puede = pintarDetalle(e);
    decir(puede ? "" : e.solicitud.yaAprobe ? "Ya aprobaste esta solicitud." : "");
  };

  const dialogo = crearDialogoBorrado($<HTMLDialogElement>("#borrado-dialogo"), {
    pedir,
    signal,
    alTerminar: (data, peticion) => {
      const resultado = mensajeResultadoBorrado(data, { nombre: peticion.nombre });
      const solicitud = normalizarSolicitud(data?.solicitud);
      if (data?.papelera === true || !estado) {
        if (estado) estado = { ...estado, enPapelera: data?.papelera === true, solicitud: null };
        soloLinea(resultado.texto);
      } else {
        if (solicitud) pintarDetalle({ ...estado, solicitud });
        else btnAprobar.hidden = true;
        if (solicitud) estado = { ...estado, solicitud };
        decir(resultado.texto);
      }
      lblEstado.focus();
    },
  });

  btnAprobar.addEventListener(
    "click",
    () => {
      if (!estado?.solicitud) return;
      dialogo.abrir({
        modo: "aprobar",
        id: estado.proyecto.id,
        nombre: estado.proyecto.nombre,
        estado: null,
        esPropietario: estado.esPropietario,
        solicitud: estado.solicitud,
        disparador: btnAprobar,
      });
    },
    { signal },
  );

  const proyecto = proyectoDeConsulta(doc.defaultView?.location.search ?? "");
  if (!proyecto) {
    soloLinea("Falta el proyecto en la dirección o no es un identificador válido. Abre el enlace completo de la solicitud.");
    return;
  }

  let res: Response;
  try {
    res = await pedir(urlBorrado(proyecto), { method: "GET", credentials: "same-origin", cache: "no-store", signal });
  } catch {
    if (!signal.aborted) soloLinea(mensajeErrorBorrado("red"));
    return;
  }
  const data = await leerJson(res);
  if (!res.ok) {
    soloLinea(mensajeErrorBorrado(res.status, { retryAfter: res.headers.get("Retry-After") }));
    return;
  }
  const normal = normalizarEstadoBorrado(data);
  if (!normal) {
    soloLinea(mensajeErrorBorrado("red"));
    return;
  }
  pintar(normal);
}

if (typeof document !== "undefined") {
  const raiz = document.querySelector<HTMLElement>("[data-borrado-pagina]");
  if (raiz) void iniciarBorrado(raiz);
}
