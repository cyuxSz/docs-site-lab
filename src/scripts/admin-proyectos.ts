// Controlador DOM del panel /admin/proyectos/: alta de proyectos, checklist, publicación y papelera.
import {
  THEME_POR_DEFECTO,
  checklistProyecto,
  cuerpoEstadoProyecto,
  cuerpoPublicarProyecto,
  esRutaInternaSegura,
  etiquetaDisciplinaProyecto,
  etiquetaEstadoProyecto,
  etiquetaTipoProyecto,
  fechaIsoRol,
  formatearFechaRol,
  guardarAvance,
  hexParaColorInput,
  idProyectoValido,
  leerAvance,
  limpiarLogin,
  mensajeErrorProyectos,
  normalizarHex,
  normalizarProyectoRegistro,
  normalizarRespuestaProyectos,
  opcionesEscrituraProyecto,
  resumenAvance,
  sugerirDesdeRepo,
  urlProyectos,
  urlPublicarProyecto,
  validarFormularioProyecto,
  type AlmacenAvance,
  type ProyectoBaseItem,
  type ProyectoRegistro,
  type ThemeProyecto,
} from "../lib/admin-proyectos.ts";
import {
  accionesBorrado,
  cuerpoCancelarBorrado,
  cuerpoRestaurarProyecto,
  enlaceBorrado,
  mensajeErrorBorrado,
  mensajeResultadoBorrado,
  normalizarListadoBorrado,
  opcionesEscrituraBorrado,
  pasoConfirmarBorrado,
  textoAprobaciones,
  urlBorrado,
  type ListadoBorrado,
  type ProyectoEnPapelera,
  type SolicitudBorrado,
} from "../lib/borrado.ts";
import { conCuenta } from "../lib/cuenta-lectura.ts";
import {
  pintarPublicacion,
  publicacionDe,
  publicacionRecordada,
  recordarPublicacion,
  seguirPublicacion,
  type Publicacion,
} from "../lib/publicar.ts";
import { almacenSeguro } from "../lib/rutas.ts";
import { crearDialogoBorrado } from "./borrado-dialogo.ts";

const controladores = new WeakMap<HTMLElement, AbortController>();

function leerProyectosBase(root: HTMLElement): unknown[] {
  const crudo = root.dataset.proyectosBase;
  if (!crudo) return [];
  try {
    const parsed = JSON.parse(crudo);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function leerJsonSeguro(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await res.json();
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// Fecha corta y legible para la caducidad de una solicitud.
function fechaCorta(ms: number): string {
  const d = new Date(ms);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" }) : "";
}

async function copiarAlPortapapeles(doc: Document, texto: string): Promise<"clipboard" | "execCommand" | "ninguno"> {
  const clip = doc.defaultView?.navigator?.clipboard;
  if (clip && typeof clip.writeText === "function") {
    try {
      await clip.writeText(texto);
      return "clipboard";
    } catch {
      // Sigue al respaldo si el navegador deniega el portapapeles asíncrono.
    }
  }

  const activo = doc.activeElement as HTMLElement | null;
  const ta = doc.createElement("textarea");
  ta.className = "sr-only";
  ta.setAttribute("aria-hidden", "true");
  ta.readOnly = true;
  ta.value = texto;
  doc.body.append(ta);
  try {
    ta.select();
    ta.setSelectionRange?.(0, texto.length);
    const ok = typeof doc.execCommand === "function" && doc.execCommand("copy");
    return ok ? "execCommand" : "ninguno";
  } catch {
    return "ninguno";
  } finally {
    ta.remove();
    activo?.focus?.();
  }
}

/** Inicializa el panel de administración de proyectos sobre el contenedor raíz dado. */
export async function iniciarAdminProyectos(root: HTMLElement, deps: { fetchFn?: typeof fetch } = {}): Promise<void> {
  const doc = root.ownerDocument;
  const AC = doc.defaultView?.AbortController ?? AbortController;
  controladores.get(root)?.abort();
  const ctl = new AC();
  controladores.set(root, ctl);
  const { signal } = ctl;

  const pedir = deps.fetchFn ?? fetch;

  const $ = <T extends HTMLElement>(sel: string): T => {
    const el = root.querySelector<T>(sel) ?? doc.querySelector<T>(sel);
    if (!el) throw new Error(`Falta elemento requerido: ${sel}`);
    return el;
  };

  const lblEstado = $("[data-admin-estado]");
  const lblError = $("[data-admin-error]");
  const lblAviso = $("[data-admin-aviso]");
  const lblExito = $("[data-admin-exito]");
  const contenido = $("[data-admin-contenido]");

  const form = $<HTMLFormElement>("[data-admin-proy-form]");
  const chkSoloHw = $<HTMLInputElement>("#proy-solo-hardware");
  const inputRepo = $<HTMLInputElement>("#proy-repo");
  const inputRama = $<HTMLInputElement>("#proy-rama");
  const inputId = $<HTMLInputElement>("#proy-id");
  const inputNombre = $<HTMLInputElement>("#proy-nombre");
  const inputResumen = $<HTMLTextAreaElement>("#proy-resumen");
  const selectTipo = $<HTMLSelectElement>("#proy-tipo");
  const inputTagline = $<HTMLInputElement>("#proy-tagline");
  const chkElectronica = $<HTMLInputElement>("#proy-disc-electronica");
  const chkMecanica = $<HTMLInputElement>("#proy-disc-mecanica");
  const inputEditores = $<HTMLInputElement>("#proy-editores");
  const selectEstado = $<HTMLSelectElement>("#proy-estado");
  const errForm = $("[data-admin-proy-error]");
  const btnGuardar = $<HTMLButtonElement>("[data-admin-proy-guardar]");
  const btnLimpiar = $<HTMLButtonElement>("[data-admin-proy-limpiar]");

  const colorCampos: Array<{
    clave: keyof ThemeProyecto;
    defecto: string;
    color: HTMLInputElement;
    hex: HTMLInputElement;
  }> = [
    {
      clave: "accent",
      defecto: THEME_POR_DEFECTO.accent,
      color: $<HTMLInputElement>("#proy-color-accent"),
      hex: $<HTMLInputElement>("#proy-hex-accent"),
    },
    {
      clave: "deep",
      defecto: THEME_POR_DEFECTO.deep,
      color: $<HTMLInputElement>("#proy-color-deep"),
      hex: $<HTMLInputElement>("#proy-hex-deep"),
    },
    {
      clave: "warm",
      defecto: THEME_POR_DEFECTO.warm,
      color: $<HTMLInputElement>("#proy-color-warm"),
      hex: $<HTMLInputElement>("#proy-hex-warm"),
    },
  ];

  // Paletas listas: el valor de cada opción son los tres colores, en el orden de colorCampos. Vacío: personalizada.
  const selectPaleta = $<HTMLSelectElement>("#proy-paleta");
  const marcarPaleta = () => {
    const actual = colorCampos.map((c) => normalizarHex(c.hex.value) ?? "").join(" ");
    selectPaleta.value = [...selectPaleta.options].some((o) => o.value === actual) ? actual : "";
  };

  // Muestra de cada color: decorativa, con el último valor válido. Solo fija la propiedad CSS --muestra:
  // la CSP no admite style="" en el HTML.
  const pintarMuestra = (c: (typeof colorCampos)[number], hex: string) => {
    const { style } = $(`[data-muestra-color="${c.clave}"]`);
    style.setProperty("--muestra", hex);
  };

  const checklistZona = $("[data-admin-checklist-zona]");
  const checklistTitulo = $("[data-admin-checklist-titulo]");
  const checklistResumen = $("[data-admin-checklist-resumen]");
  const checklistPasos = $("[data-admin-checklist-pasos]");
  const lblCopiarEstado = $("[data-admin-copiar-estado]");
  const btnChecklistCerrar = $<HTMLButtonElement>("[data-admin-checklist-cerrar]");

  const listaRegistro = $("[data-admin-lista-registro]");
  const vacioRegistro = $("[data-admin-registro-vacio]");
  const listaBase = $("[data-admin-lista-base]");
  const vacioBase = $("[data-admin-base-vacio]");

  const listaPapelera = $("[data-admin-lista-papelera]");
  const vacioPapelera = $("[data-admin-papelera-vacio]");
  const errorPapelera = $("[data-admin-papelera-error]");
  const tituloPapelera = $("#admin-papelera-titulo");

  const dlgConfirmar = $<HTMLDialogElement>("#borrado-confirmar");
  const tituloConfirmar = $("[data-confirmar-titulo]");
  const txtConfirmar = $("[data-confirmar-texto]");
  const errConfirmar = $("[data-confirmar-error]");
  const btnConfirmarOk = $<HTMLButtonElement>("[data-confirmar-ok]");
  const btnConfirmarCancelar = $<HTMLButtonElement>("[data-confirmar-cancelar]");

  const proyectosBaseCrudos = leerProyectosBase(root);
  let registro: ProyectoRegistro[] = [];
  let enPapelera: ProyectoRegistro[] = [];
  let base: ProyectoBaseItem[] = [];
  let yo: string | null = null;
  // Respuesta de la segunda lectura (papelera y solicitudes); null si no cargó: el panel sigue sin esos datos.
  let listado: ListadoBorrado | null = null;
  let checklistActualId: string | null = null;
  let confirmacionPendiente: { accion: "restaurar" | "cancelar"; id: string; nombre: string; disparador: HTMLElement } | null = null;
  let guardando = false;
  let confirmando = false;
  let ocupados = new Set<string>();

  // Avance de esta cuenta; null hasta saber cuál es. Sin cuenta o sin almacenamiento, el avance vive solo en memoria.
  let almacen: AlmacenAvance = null;
  // Avance tocado en esta sesión, por proyecto: manda sobre lo guardado y sirve cuando no se puede guardar.
  const avanceEnMemoria = new Map<string, string[]>();
  // Lo último que se hizo con cada paso antes de saber la cuenta (true: hecho): al saberla se aplica sobre lo guardado.
  const sinGuardar = new Map<string, { claves: string[]; cambios: Map<string, boolean> }>();
  let refrescarChecklist = () => {};

  // Campos que el formulario propone a partir del repositorio, con su seguimiento.
  const camposSugeridos: Array<{ input: HTMLInputElement; clave: "id" | "nombre"; tocado: boolean; ultima: string }> = [
    { input: inputId, clave: "id", tocado: false, ultima: "" },
    { input: inputNombre, clave: "nombre", tocado: false, ultima: "" },
  ];

  const reiniciarSugerencias = () => {
    for (const c of camposSugeridos) {
      c.tocado = false;
      c.ultima = "";
    }
  };

  const proponerDesdeRepo = () => {
    const sugerencia = sugerirDesdeRepo(inputRepo.value);
    for (const c of camposSugeridos) {
      const actual = c.input.value;
      const rellenable = !c.tocado && (actual === "" || actual === c.ultima);
      if (!rellenable) continue;
      const valor = sugerencia?.[c.clave] ?? "";
      c.input.value = valor;
      c.ultima = valor;
    }
  };

  const mostrarAlerta = (el: HTMLElement, texto: string) => {
    el.textContent = texto;
    el.hidden = !texto;
  };

  const limpiarBanners = () => {
    mostrarAlerta(lblError, "");
    mostrarAlerta(lblAviso, "");
    mostrarAlerta(lblExito, "");
  };

  const sincronizarRepoRama = () => {
    const soloHw = chkSoloHw.checked;
    inputRepo.disabled = soloHw;
    inputRama.disabled = soloHw || inputRepo.value.trim() === "";
  };

  const resetearFormulario = () => {
    form.reset();
    chkSoloHw.checked = false;
    inputRepo.value = "";
    inputRama.value = "main";
    selectTipo.value = "submarino";
    selectEstado.value = "borrador";
    for (const c of colorCampos) {
      c.hex.value = c.defecto;
      c.color.value = hexParaColorInput(c.defecto);
      pintarMuestra(c, c.defecto);
    }
    marcarPaleta();
    reiniciarSugerencias();
    sincronizarRepoRama();
    mostrarAlerta(errForm, "");
  };

  const ocultarChecklist = () => {
    checklistActualId = null;
    refrescarChecklist = () => {};
    checklistZona.hidden = true;
    checklistPasos.replaceChildren();
    checklistResumen.textContent = "";
    lblCopiarEstado.textContent = "";
  };

  const mostrarChecklist = (proyecto: ProyectoRegistro) => {
    const chk = checklistProyecto(proyecto);
    checklistActualId = chk.id;
    checklistTitulo.textContent = `Siguientes pasos · ${chk.nombre}`;
    const fraseResumen = chk.soloHardware
      ? `Proyecto solo de hardware (${chk.id}). Completa los permisos, documenta las disciplinas y publica.`
      : `Proyecto con repositorio ${chk.repo} (${chk.id}). Ejecuta los comandos en tu clon local antes de publicar.`;

    const claves = chk.pasos.map((paso) => paso.clave);
    // Lo marcado en esta sesión manda; si no hay, se lee lo guardado. Ver la checklist no escribe nada.
    const previas = avanceEnMemoria.get(chk.id) ?? leerAvance(almacen, chk.id, claves);
    let hechas = claves.filter((c) => previas.includes(c));
    const pintarResumen = (): string => {
      const r = resumenAvance(claves, hechas);
      checklistResumen.textContent = `${fraseResumen} ${r.texto}.`;
      return r.texto;
    };
    pintarResumen();

    const nodos = chk.pasos.map((paso) => {
      const li = doc.createElement("li");
      li.className = "admin-checklist-paso";

      const h4 = doc.createElement("h4");
      h4.textContent = paso.titulo;
      li.append(h4);

      const etiqueta = doc.createElement("label");
      etiqueta.className = "admin-check";
      const casilla = doc.createElement("input");
      casilla.type = "checkbox";
      casilla.dataset.adminPaso = paso.clave;
      casilla.checked = hechas.includes(paso.clave);
      casilla.setAttribute("aria-label", `Hecho: ${paso.titulo}`);
      const textoCasilla = doc.createElement("span");
      textoCasilla.textContent = "Hecho";
      etiqueta.append(casilla, textoCasilla);
      casilla.addEventListener(
        "change",
        () => {
          hechas = claves.filter((c) => (c === paso.clave ? casilla.checked : hechas.includes(c)));
          avanceEnMemoria.set(chk.id, hechas);
          if (almacen) guardarAvance(almacen, chk.id, hechas, claves);
          else sinGuardar.set(chk.id, { claves, cambios: new Map(sinGuardar.get(chk.id)?.cambios).set(paso.clave, casilla.checked) });
          lblCopiarEstado.textContent = pintarResumen();
        },
        { signal },
      );
      li.append(etiqueta);

      const desc = doc.createElement("p");
      desc.textContent = paso.descripcion;
      li.append(desc);

      if (paso.comando) {
        const cmdWrap = doc.createElement("div");
        cmdWrap.className = "admin-checklist-cmd";

        const code = doc.createElement("code");
        code.textContent = paso.comando;

        const btnCopiar = doc.createElement("button");
        btnCopiar.type = "button";
        btnCopiar.className = "btn admin-copiar-btn";
        btnCopiar.dataset.adminCopiar = "";
        btnCopiar.textContent = "Copiar";
        btnCopiar.setAttribute("aria-label", `Copiar comando: ${paso.comando}`);

        let temporizador: ReturnType<typeof setTimeout> | undefined;
        signal.addEventListener(
          "abort",
          () => {
            if (temporizador) clearTimeout(temporizador);
          },
          { once: true },
        );

        btnCopiar.addEventListener(
          "click",
          async () => {
            const modo = await copiarAlPortapapeles(doc, paso.comando!);
            if (signal.aborted) return;
            if (modo === "ninguno") {
              doc.getSelection?.()?.selectAllChildren?.(code);
              lblCopiarEstado.textContent = "Copia manual: selecciona el comando y pulsa Ctrl+C.";
              return;
            }
            btnCopiar.textContent = "Copiado";
            lblCopiarEstado.textContent = `Comando copiado: ${paso.comando}`;
            if (temporizador) clearTimeout(temporizador);
            temporizador = setTimeout(() => {
              if (!signal.aborted) btnCopiar.textContent = "Copiar";
            }, 2000);
          },
          { signal },
        );

        cmdWrap.append(code, btnCopiar);
        li.append(cmdWrap);
      }

      const enlacesWrap = doc.createElement("div");
      enlacesWrap.className = "admin-checklist-enlaces";
      for (const en of paso.enlaces ?? []) {
        if (!esRutaInternaSegura(en.href)) continue;
        const a = doc.createElement("a");
        a.className = "btn";
        a.href = en.href;
        a.textContent = en.texto;
        enlacesWrap.append(a);
      }
      if (esRutaInternaSegura(paso.guia)) {
        const aGuia = doc.createElement("a");
        aGuia.className = "btn";
        aGuia.href = paso.guia;
        aGuia.textContent = "Ver en la guía";
        aGuia.setAttribute("aria-label", `Ver en la guía: ${paso.titulo}`);
        enlacesWrap.append(aGuia);
      }
      if (enlacesWrap.childNodes.length > 0) li.append(enlacesWrap);

      return li;
    });

    checklistPasos.replaceChildren(...nodos);
    refrescarChecklist = () => {
      const guardadas = avanceEnMemoria.get(chk.id) ?? leerAvance(almacen, chk.id, claves);
      hechas = claves.filter((c) => guardadas.includes(c));
      for (const casilla of checklistPasos.querySelectorAll<HTMLInputElement>("[data-admin-paso]")) casilla.checked = hechas.includes(casilla.dataset.adminPaso ?? "");
      pintarResumen();
    };
    checklistZona.hidden = false;
    checklistZona.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  };

  conCuenta(doc, almacenSeguro(() => doc.defaultView?.localStorage), (propio) => {
    almacen = { getItem: propio.get, setItem: propio.set, removeItem: propio.remove };
    for (const [id, { claves, cambios }] of sinGuardar) {
      const guardadas = leerAvance(almacen, id, claves);
      const hechas = claves.filter((c) => cambios.get(c) ?? guardadas.includes(c));
      avanceEnMemoria.set(id, hechas);
      guardarAvance(almacen, id, hechas, claves);
    }
    sinGuardar.clear();
    refrescarChecklist();
  });

  // Tras una acción de papelera el foco va a la tarjeta del proyecto si sigue en la lista, o al título «Papelera».
  const enfocarProyecto = (id: string) => {
    const tarjeta = [...listaRegistro.querySelectorAll<HTMLElement>("[data-admin-proy-id]")].find((li) => li.dataset.adminProyId === id);
    const destino = tarjeta?.querySelector<HTMLElement>("button") ?? tituloPapelera;
    destino.focus();
  };

  const dialogoBorrado = crearDialogoBorrado($<HTMLDialogElement>("#borrado-dialogo"), {
    pedir,
    signal,
    alTerminar: async (data, peticion) => {
      limpiarBanners();
      // El avance de la checklist se conserva: el proyecto se puede restaurar.
      if (data?.papelera === true && checklistActualId === peticion.id) ocultarChecklist();
      await cargarProyectos(true);
      const resultado = mensajeResultadoBorrado(data, { nombre: peticion.nombre });
      mostrarAlerta(resultado.tipo === "aviso" ? lblAviso : lblExito, resultado.texto);
      enfocarProyecto(peticion.id);
    },
  });

  const solicitudDe = (id: string): SolicitudBorrado | null => listado?.solicitudes.find((s) => s.proyecto === id) ?? null;

  const abrirDialogoBorrado = (modo: "solicitar" | "aprobar", item: ProyectoRegistro, disparador: HTMLElement) => {
    dialogoBorrado.abrir({
      modo,
      id: item.id,
      nombre: item.nombre,
      estado: item.estado,
      esPropietario: listado?.esPropietario === true,
      solicitud: solicitudDe(item.id),
      disparador,
    });
  };

  // Diálogo de un paso: restaurar un proyecto de la papelera o cancelar una solicitud abierta.
  const abrirConfirmacion = (accion: "restaurar" | "cancelar", id: string, nombre: string, disparador: HTMLElement) => {
    const textos = pasoConfirmarBorrado(accion, { id, nombre });
    confirmacionPendiente = { accion, id, nombre, disparador };
    tituloConfirmar.textContent = textos.titulo;
    txtConfirmar.textContent = textos.texto;
    mostrarAlerta(errConfirmar, "");
    btnConfirmarOk.disabled = false;
    btnConfirmarOk.textContent = textos.boton;
    btnConfirmarCancelar.disabled = false;
    if (!dlgConfirmar.open) dlgConfirmar.showModal();
    tituloConfirmar.focus();
  };

  const cerrarConfirmacion = (devolverFoco: boolean) => {
    const disparador = confirmacionPendiente?.disparador ?? null;
    if (dlgConfirmar.open) dlgConfirmar.close();
    confirmacionPendiente = null;
    mostrarAlerta(errConfirmar, "");
    if (devolverFoco && disparador && disparador.isConnected) disparador.focus();
  };

  const confirmar = async () => {
    if (confirmando || !confirmacionPendiente) return;
    const objetivo = confirmacionPendiente;
    confirmando = true;
    btnConfirmarOk.disabled = true;
    btnConfirmarCancelar.disabled = true;
    mostrarAlerta(errConfirmar, "");

    try {
      const cuerpo = objetivo.accion === "restaurar" ? cuerpoRestaurarProyecto(objetivo.id) : cuerpoCancelarBorrado(objetivo.id);
      const res = await pedir(urlBorrado(), { ...opcionesEscrituraBorrado(cuerpo), signal });
      const data = await leerJsonSeguro(res);
      if (!res.ok) {
        mostrarAlerta(errConfirmar, mensajeErrorBorrado(res.status, { servidor: data?.error, retryAfter: res.headers.get("Retry-After") }));
        return;
      }
      cerrarConfirmacion(false);
      limpiarBanners();
      await cargarProyectos(true);
      mostrarAlerta(
        lblExito,
        objetivo.accion === "restaurar"
          ? `Proyecto «${objetivo.nombre}» restaurado como borrador.`
          : `Solicitud de borrado de «${objetivo.nombre}» cancelada.`,
      );
      enfocarProyecto(objetivo.id);
    } catch {
      if (!signal.aborted) mostrarAlerta(errConfirmar, mensajeErrorBorrado("red"));
    } finally {
      confirmando = false;
      btnConfirmarOk.disabled = false;
      btnConfirmarCancelar.disabled = false;
    }
  };

  const alternarEstado = async (item: ProyectoRegistro) => {
    if (ocupados.has(item.id)) return;
    ocupados.add(item.id);
    limpiarBanners();
    const nuevoEstado = item.estado === "activo" ? "borrador" : "activo";

    try {
      const res = await pedir(urlProyectos(), {
        ...opcionesEscrituraProyecto("PATCH", cuerpoEstadoProyecto(item.id, nuevoEstado)),
        signal,
      });
      const data = await leerJsonSeguro(res);
      if (!res.ok) {
        mostrarAlerta(
          lblError,
          mensajeErrorProyectos(res.status, {
            retryAfter: res.headers.get("Retry-After"),
            servidor: data?.error,
            contexto: "estado",
          }),
        );
        return;
      }
      await cargarProyectos(true);
      const actualizado = registro.find((p) => p.id === item.id) ?? { ...item, estado: nuevoEstado };
      if (checklistActualId === item.id) mostrarChecklist(actualizado);
      mostrarAlerta(
        lblExito,
        nuevoEstado === "activo" ? `Proyecto «${item.nombre}» activado.` : `Proyecto «${item.nombre}» pasado a borrador.`,
      );
    } catch {
      if (!signal.aborted) {
        mostrarAlerta(lblError, mensajeErrorProyectos("red", { contexto: "estado" }));
      }
    } finally {
      ocupados.delete(item.id);
    }
  };

  // Estado de la última publicación de cada proyecto. La caja vive fuera de las tarjetas, que se rehacen al recargar la lista.
  const almacenPestana = () => doc.defaultView!.sessionStorage;
  const publicaciones = new Map<string, { caja: HTMLElement; detener: () => void }>();
  signal.addEventListener("abort", () => publicaciones.forEach((p) => p.detener()));

  // De qué publicación es el aviso general: varias seguidas dicen lo mismo y solo la suya lo quita.
  let avisoDe: Publicacion | null = null;
  const seguir = (id: string, publicacion: Publicacion, mensaje = "") => {
    const p = publicaciones.get(id);
    if (!p) return;
    p.detener();
    p.detener = seguirPublicacion({
      proyecto: id,
      publicacion,
      nueva: mensaje !== "",
      pedir, // al salir de la página se detiene, y eso corta la consulta
      pintar: (vista) => pintarPublicacion(p.caja, vista),
      olvidar: () => recordarPublicacion(almacenPestana, id, null),
      alTerminar: () => {
        if (avisoDe === publicacion && lblAviso.textContent === mensaje) mostrarAlerta(lblAviso, "");
      },
    });
  };

  // La primera vez que se pinta la tarjeta se retoma lo que esta pestaña recordaba.
  const cajaPublicacion = (id: string): HTMLElement => {
    const previa = publicaciones.get(id);
    if (previa) return previa.caja;
    const caja = doc.createElement("p");
    caja.className = "admin-aviso";
    caja.dataset.adminPublicarEstado = "";
    caja.setAttribute("role", "status");
    caja.setAttribute("aria-atomic", "true");
    caja.hidden = true;
    publicaciones.set(id, { caja, detener: () => {} });
    const recordada = publicacionRecordada(almacenPestana, id);
    if (recordada) seguir(id, recordada);
    return caja;
  };

  const publicarProyecto = async (item: ProyectoRegistro, btn: HTMLButtonElement) => {
    if (ocupados.has(item.id)) return;
    ocupados.add(item.id);
    limpiarBanners();
    const textoPrevio = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Publicando…";

    try {
      const res = await pedir(urlPublicarProyecto(), {
        ...opcionesEscrituraProyecto("POST", cuerpoPublicarProyecto(item.id)),
        signal,
      });
      const data = await leerJsonSeguro(res);
      if (!res.ok) {
        mostrarAlerta(
          lblError,
          mensajeErrorProyectos(res.status, {
            retryAfter: res.headers.get("Retry-After"),
            servidor: data?.error,
            contexto: "publicar",
          }),
        );
        return;
      }
      if (data?.publicado === false) {
        const msg =
          typeof data.mensaje === "string" && data.mensaje.trim()
            ? data.mensaje.trim()
            : "Se publicará en el próximo despliegue.";
        mostrarAlerta(lblAviso, msg);
        const publicacion = publicacionDe(data);
        avisoDe = publicacion;
        if (publicacion) {
          recordarPublicacion(almacenPestana, item.id, publicacion);
          seguir(item.id, publicacion, msg);
        }
      } else {
        const msg =
          typeof data?.mensaje === "string" && data.mensaje.trim()
            ? data.mensaje.trim()
            : `Proyecto «${item.nombre}» publicado; el despliegue ha comenzado.`;
        mostrarAlerta(lblExito, msg);
      }
    } catch {
      if (!signal.aborted) {
        mostrarAlerta(lblError, mensajeErrorProyectos("red", { contexto: "publicar" }));
      }
    } finally {
      ocupados.delete(item.id);
      if (btn.isConnected) {
        btn.disabled = false;
        btn.textContent = textoPrevio || "Publicar";
      }
    }
  };

  const crearBadgesDisciplinas = (disciplinas: string[], soloHardware: boolean): HTMLElement[] => {
    if (disciplinas.length === 0) {
      const b = doc.createElement("span");
      b.className = "badge";
      b.textContent = soloHardware ? "Sin disciplinas" : "Solo software";
      return [b];
    }
    return disciplinas.map((d) => {
      const b = doc.createElement("span");
      b.className = "badge";
      b.textContent = etiquetaDisciplinaProyecto(d);
      return b;
    });
  };

  const crearTarjetaRegistro = (item: ProyectoRegistro): HTMLLIElement => {
    const li = doc.createElement("li");
    li.className = "admin-proy-tarjeta";
    li.dataset.adminProyId = item.id;

    const cuerpo = doc.createElement("div");
    cuerpo.className = "admin-proy-cuerpo";

    const cab = doc.createElement("div");
    cab.className = "admin-proy-cab";
    const strong = doc.createElement("strong");
    strong.className = "admin-nombre";
    strong.textContent = item.nombre;
    const codeId = doc.createElement("code");
    codeId.className = "admin-proy-id";
    codeId.textContent = item.id;
    cab.append(strong, codeId);

    const badges = doc.createElement("div");
    badges.className = "admin-badges";

    const bEstado = doc.createElement("span");
    bEstado.className = `badge ${item.estado === "activo" ? "admin-badge-activo" : "admin-badge-borrador"}`;
    bEstado.textContent = etiquetaEstadoProyecto(item.estado);
    badges.append(bEstado);

    const bTipo = doc.createElement("span");
    bTipo.className = "badge";
    bTipo.textContent = etiquetaTipoProyecto(item.kind);
    badges.append(bTipo);

    if (item.soloHardware) {
      const bHw = doc.createElement("span");
      bHw.className = "badge admin-badge-hw";
      bHw.textContent = "Solo hardware";
      badges.append(bHw);
    } else {
      const bRepo = doc.createElement("span");
      bRepo.className = "badge";
      bRepo.textContent = `${item.repo}@${item.rama || "main"}`;
      badges.append(bRepo);
    }

    badges.append(...crearBadgesDisciplinas(item.disciplinas, item.soloHardware));

    cuerpo.append(cab, badges);

    if (item.resumen) {
      const pRes = doc.createElement("p");
      pRes.className = "admin-proy-resumen";
      pRes.textContent = item.resumen;
      cuerpo.append(pRes);
    }

    const detalles: string[] = [];
    if (item.tagline) detalles.push(`Frase corta: ${item.tagline}`);
    if (item.editores.length > 0) detalles.push(`Editores: ${item.editores.map((e) => `@${e}`).join(", ")}`);
    detalles.push(`Colores: ${item.theme.accent} · ${item.theme.deep} · ${item.theme.warm}`);

    const pMeta = doc.createElement("p");
    pMeta.className = "admin-meta";
    const autor = item.creadoPor ? limpiarLogin(item.creadoPor) : "";
    const fechaTxt = formatearFechaRol(item.creado);
    const fechaIso = fechaIsoRol(item.creado);
    pMeta.append(doc.createTextNode(detalles.join(" · ")));
    if (autor || fechaTxt) {
      pMeta.append(doc.createTextNode(" · "));
      if (autor) pMeta.append(doc.createTextNode(`Creado por @${autor}${fechaTxt ? " " : ""}`));
      if (fechaTxt) {
        const time = doc.createElement("time");
        if (fechaIso) time.dateTime = fechaIso;
        time.textContent = fechaTxt;
        pMeta.append(time);
      }
    }
    cuerpo.append(pMeta);

    const solicitud = solicitudDe(item.id);
    const ofrece = accionesBorrado({
      yo,
      esAdmin: true,
      esPropietario: listado?.esPropietario === true,
      origen: "registro",
      estado: item.estado,
      solicitud,
      ahora: Date.now(),
    });
    // Una solicitud que ya caducó cuenta como si no existiera: tampoco se pinta.
    if (solicitud && !ofrece.mandar) {
      const pSol = doc.createElement("p");
      pSol.className = "admin-meta";
      pSol.dataset.borradoSolicitud = "";
      const abiertaPor = solicitud.solicitadoPor ? ` · Abierta por @${solicitud.solicitadoPor}` : "";
      pSol.append(doc.createTextNode(`${textoAprobaciones(solicitud)}${abiertaPor} · caduca `));
      const caduca = doc.createElement("time");
      const caducaIso = fechaIsoRol(solicitud.caduca);
      if (caducaIso) caduca.dateTime = caducaIso;
      caduca.textContent = fechaCorta(solicitud.caduca);
      pSol.append(caduca);
      const hrefAprobar = enlaceBorrado(item.id);
      if (hrefAprobar && esRutaInternaSegura(hrefAprobar)) {
        const aAprobar = doc.createElement("a");
        aAprobar.href = hrefAprobar;
        aAprobar.textContent = "Enlace para aprobar";
        pSol.append(doc.createTextNode(" · "), aAprobar);
      }
      cuerpo.append(pSol);
    }

    const acciones = doc.createElement("div");
    acciones.className = "admin-proy-acciones";

    const btnEstado = doc.createElement("button");
    btnEstado.type = "button";
    btnEstado.className = "btn";
    btnEstado.dataset.adminEstadoBtn = "";
    btnEstado.textContent = item.estado === "activo" ? "Pasar a borrador" : "Activar";
    btnEstado.setAttribute(
      "aria-label",
      item.estado === "activo" ? `Pasar a borrador ${item.nombre}` : `Activar ${item.nombre}`,
    );
    btnEstado.addEventListener("click", () => void alternarEstado(item), { signal });
    acciones.append(btnEstado);

    const btnChecklist = doc.createElement("button");
    btnChecklist.type = "button";
    btnChecklist.className = "btn";
    btnChecklist.dataset.adminChecklistBtn = "";
    btnChecklist.textContent = "Ver checklist";
    btnChecklist.addEventListener("click", () => mostrarChecklist(item), { signal });
    acciones.append(btnChecklist);

    if (item.estado === "activo") {
      const btnPublicar = doc.createElement("button");
      btnPublicar.type = "button";
      btnPublicar.className = "btn btn-primary";
      btnPublicar.dataset.adminPublicarBtn = "";
      btnPublicar.textContent = "Publicar";
      btnPublicar.addEventListener("click", () => void publicarProyecto(item, btnPublicar), { signal });
      acciones.append(btnPublicar);
      cuerpo.append(cajaPublicacion(item.id));
    }

    if (ofrece.mandar) {
      const btnPapelera = doc.createElement("button");
      btnPapelera.type = "button";
      btnPapelera.className = "btn admin-btn-peligro";
      btnPapelera.dataset.adminPapeleraBtn = "";
      btnPapelera.textContent = "Mandar a la papelera";
      btnPapelera.setAttribute("aria-label", `Mandar a la papelera ${item.nombre}`);
      btnPapelera.addEventListener("click", () => abrirDialogoBorrado("solicitar", item, btnPapelera), { signal });
      acciones.append(btnPapelera);
    }
    if (ofrece.aprobar) {
      const btnAprobar = doc.createElement("button");
      btnAprobar.type = "button";
      btnAprobar.className = "btn admin-btn-peligro";
      btnAprobar.dataset.borradoAprobarBtn = "";
      btnAprobar.textContent = "Aprobar";
      btnAprobar.setAttribute("aria-label", `Aprobar el envío a la papelera de ${item.nombre}`);
      btnAprobar.addEventListener("click", () => abrirDialogoBorrado("aprobar", item, btnAprobar), { signal });
      acciones.append(btnAprobar);
    }
    if (ofrece.cancelar) {
      const btnCancelarSol = doc.createElement("button");
      btnCancelarSol.type = "button";
      btnCancelarSol.className = "btn";
      btnCancelarSol.dataset.borradoCancelarBtn = "";
      btnCancelarSol.textContent = "Cancelar solicitud";
      btnCancelarSol.setAttribute("aria-label", `Cancelar solicitud de borrado de ${item.nombre}`);
      btnCancelarSol.addEventListener("click", () => abrirConfirmacion("cancelar", item.id, item.nombre, btnCancelarSol), { signal });
      acciones.append(btnCancelarSol);
    }

    li.append(cuerpo, acciones);
    return li;
  };

  // Tarjeta de un proyecto en la papelera: quién lo mandó, cuándo, y un único botón para restaurarlo.
  const crearTarjetaPapelera = (item: ProyectoRegistro, dato: ProyectoEnPapelera | null): HTMLLIElement => {
    const li = doc.createElement("li");
    li.className = "admin-proy-tarjeta";
    li.dataset.adminPapeleraId = item.id;

    const cuerpo = doc.createElement("div");
    cuerpo.className = "admin-proy-cuerpo";

    const cab = doc.createElement("div");
    cab.className = "admin-proy-cab";
    const strong = doc.createElement("strong");
    strong.className = "admin-nombre";
    strong.textContent = item.nombre;
    const codeId = doc.createElement("code");
    codeId.className = "admin-proy-id";
    codeId.textContent = item.id;
    cab.append(strong, codeId);
    cuerpo.append(cab);

    if (dato && (dato.enviadoPor || dato.enviado > 0)) {
      const pMeta = doc.createElement("p");
      pMeta.className = "admin-meta";
      pMeta.append(doc.createTextNode(dato.enviadoPor ? `Enviado por @${dato.enviadoPor}` : "Enviado"));
      const fechaTxt = dato.enviado > 0 ? formatearFechaRol(dato.enviado) : "";
      if (fechaTxt) {
        const time = doc.createElement("time");
        const iso = fechaIsoRol(dato.enviado);
        if (iso) time.dateTime = iso;
        time.textContent = fechaTxt;
        pMeta.append(doc.createTextNode(" "), time);
      }
      cuerpo.append(pMeta);
    }

    const acciones = doc.createElement("div");
    acciones.className = "admin-proy-acciones";
    const btnRestaurar = doc.createElement("button");
    btnRestaurar.type = "button";
    btnRestaurar.className = "btn";
    btnRestaurar.dataset.papeleraRestaurarBtn = "";
    btnRestaurar.textContent = "Restaurar";
    btnRestaurar.setAttribute("aria-label", `Restaurar ${item.nombre}`);
    btnRestaurar.addEventListener("click", () => abrirConfirmacion("restaurar", item.id, item.nombre, btnRestaurar), { signal });
    acciones.append(btnRestaurar);

    li.append(cuerpo, acciones);
    return li;
  };

  const crearTarjetaBase = (item: ProyectoBaseItem): HTMLLIElement => {
    const li = doc.createElement("li");
    li.className = "admin-proy-tarjeta";

    const cuerpo = doc.createElement("div");
    cuerpo.className = "admin-proy-cuerpo";

    const cab = doc.createElement("div");
    cab.className = "admin-proy-cab";
    const strong = doc.createElement("strong");
    strong.className = "admin-nombre";
    strong.textContent = item.nombre;
    const codeId = doc.createElement("code");
    codeId.className = "admin-proy-id";
    codeId.textContent = item.id;
    cab.append(strong, codeId);

    const badges = doc.createElement("div");
    badges.className = "admin-badges";

    const bSoloLectura = doc.createElement("span");
    bSoloLectura.className = "badge admin-badge-respaldo";
    bSoloLectura.textContent = "Solo lectura · projects.json";
    badges.append(bSoloLectura);

    if (item.soloHardware) {
      const bHw = doc.createElement("span");
      bHw.className = "badge admin-badge-hw";
      bHw.textContent = "Solo hardware";
      badges.append(bHw);
    } else if (item.repo) {
      const bRepo = doc.createElement("span");
      bRepo.className = "badge";
      bRepo.textContent = `${item.repo}@${item.rama || "main"}`;
      badges.append(bRepo);
    }

    badges.append(...crearBadgesDisciplinas(item.disciplinas, item.soloHardware));
    cuerpo.append(cab, badges);

    if (item.resumen) {
      const pRes = doc.createElement("p");
      pRes.className = "admin-proy-resumen";
      pRes.textContent = item.resumen;
      cuerpo.append(pRes);
    }

    const acciones = doc.createElement("div");
    acciones.className = "admin-proy-acciones";
    const hrefProyecto = `/${item.id}/`;
    if (idProyectoValido(item.id) && esRutaInternaSegura(hrefProyecto)) {
      const link = doc.createElement("a");
      link.className = "btn";
      link.href = hrefProyecto;
      link.textContent = "Abrir";
      acciones.append(link);
    } else {
      const nota = doc.createElement("span");
      nota.className = "admin-solo-lectura";
      nota.textContent = "Solo lectura";
      acciones.append(nota);
    }

    li.append(cuerpo, acciones);
    return li;
  };

  const pintarListas = () => {
    const nodosReg = registro.map((item) => crearTarjetaRegistro(item));
    listaRegistro.replaceChildren(...nodosReg);
    vacioRegistro.hidden = nodosReg.length > 0;

    const nodosBase = base.map((item) => crearTarjetaBase(item));
    listaBase.replaceChildren(...nodosBase);
    vacioBase.hidden = nodosBase.length > 0;

    const nodosPapelera = enPapelera.map((item) => crearTarjetaPapelera(item, listado?.papelera.find((p) => p.proyecto === item.id) ?? null));
    listaPapelera.replaceChildren(...nodosPapelera);
    // Sin la segunda lectura no se sabe quién mandó cada proyecto ni qué solicitudes hay: se dice, y no se afirma que está vacía.
    vacioPapelera.hidden = nodosPapelera.length > 0 || listado === null;
    mostrarAlerta(errorPapelera, listado === null ? "No se pudieron cargar la papelera ni las solicitudes de borrado. Recarga la página para intentarlo de nuevo." : "");
  };

  // Segunda lectura: papelera, solicitudes abiertas y si quien mira es el propietario. Si falla, devuelve null.
  const cargarListadoBorrado = async (): Promise<ListadoBorrado | null> => {
    try {
      const res = await pedir(urlBorrado(), { method: "GET", credentials: "same-origin", cache: "no-store", signal });
      const data = await leerJsonSeguro(res);
      return res.ok ? normalizarListadoBorrado(data) : null;
    } catch {
      return null;
    }
  };

  const cargarProyectos = async (silencioso = false): Promise<boolean> => {
    if (!silencioso) {
      lblEstado.textContent = "Cargando proyectos…";
      lblEstado.hidden = false;
      mostrarAlerta(lblError, "");
    }

    let res: Response;
    try {
      res = await pedir(urlProyectos(), { method: "GET", credentials: "same-origin", cache: "no-store", signal });
    } catch {
      if (signal.aborted) return false;
      lblEstado.hidden = true;
      mostrarAlerta(lblError, mensajeErrorProyectos("red", { contexto: "cargar" }));
      return false;
    }

    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      lblEstado.hidden = true;
      mostrarAlerta(
        lblError,
        mensajeErrorProyectos(res.status, {
          retryAfter: res.headers.get("Retry-After"),
          servidor: data?.error,
          contexto: "cargar",
        }),
      );
      return false;
    }

    const norm = normalizarRespuestaProyectos(data, proyectosBaseCrudos);
    if (!norm) {
      lblEstado.hidden = true;
      mostrarAlerta(lblError, mensajeErrorProyectos("red", { contexto: "cargar" }));
      return false;
    }

    const nuevoListado = await cargarListadoBorrado();
    if (signal.aborted) return false;

    registro = norm.registro;
    enPapelera = norm.papelera;
    base = norm.base;
    listado = nuevoListado;
    yo = norm.yo ?? nuevoListado?.yo ?? null;
    lblEstado.textContent = "";
    lblEstado.hidden = true;
    mostrarAlerta(lblError, "");
    contenido.hidden = false;
    pintarListas();
    return true;
  };

  // Eventos del formulario de alta
  chkSoloHw.addEventListener(
    "change",
    () => {
      mostrarAlerta(errForm, "");
      sincronizarRepoRama();
    },
    { signal },
  );

  inputRepo.addEventListener(
    "input",
    () => {
      mostrarAlerta(errForm, "");
      sincronizarRepoRama();
      proponerDesdeRepo();
    },
    { signal },
  );

  // Lo que la persona escribe en un campo propuesto ya es suyo; si lo vacía, vuelve a proponerse.
  for (const c of camposSugeridos) {
    c.input.addEventListener(
      "input",
      () => {
        c.tocado = c.input.value !== "";
        if (!c.tocado) c.ultima = "";
      },
      { signal },
    );
  }

  selectPaleta.addEventListener("change", () => {
    if (!selectPaleta.value) return colorCampos[0].hex.focus();
    selectPaleta.value.split(" ").forEach((hex, i) => {
      colorCampos[i].hex.value = hex;
      colorCampos[i].color.value = hexParaColorInput(hex);
      pintarMuestra(colorCampos[i], hex);
    });
    mostrarAlerta(errForm, "");
  }, { signal });
  for (const c of colorCampos) {
    pintarMuestra(c, normalizarHex(c.hex.value) ?? c.defecto);
    const syncDesdeColor = () => {
      c.hex.value = c.color.value.toUpperCase();
      pintarMuestra(c, c.hex.value);
      marcarPaleta();
      mostrarAlerta(errForm, "");
    };
    const syncDesdeHex = () => {
      const norm = normalizarHex(c.hex.value);
      if (norm) {
        c.color.value = hexParaColorInput(norm, c.defecto);
        pintarMuestra(c, norm);
      }
      marcarPaleta();
      mostrarAlerta(errForm, "");
    };
    c.color.addEventListener("input", syncDesdeColor, { signal });
    c.color.addEventListener("change", syncDesdeColor, { signal });
    c.hex.addEventListener("input", syncDesdeHex, { signal });
    c.hex.addEventListener("change", syncDesdeHex, { signal });
  }

  btnLimpiar.addEventListener(
    "click",
    () => {
      resetearFormulario();
      inputId.focus();
    },
    { signal },
  );

  btnChecklistCerrar.addEventListener("click", ocultarChecklist, { signal });

  const mapaFocoCampo: Record<string, HTMLElement> = {
    id: inputId,
    nombre: inputNombre,
    resumen: inputResumen,
    repo: inputRepo,
    rama: inputRama,
    kind: selectTipo,
    tagline: inputTagline,
    accent: colorCampos[0].hex,
    deep: colorCampos[1].hex,
    warm: colorCampos[2].hex,
    disciplinas: chkElectronica,
    editores: inputEditores,
  };

  form.addEventListener(
    "submit",
    async (e) => {
      e.preventDefault();
      if (guardando) return;
      mostrarAlerta(errForm, "");
      limpiarBanners();

      const disciplinas = [
        ...(chkElectronica.checked ? ["electronica"] : []),
        ...(chkMecanica.checked ? ["mecanica"] : []),
      ];

      const valid = validarFormularioProyecto({
        id: inputId.value,
        nombre: inputNombre.value,
        resumen: inputResumen.value,
        repo: inputRepo.value,
        rama: inputRama.value,
        soloHardware: chkSoloHw.checked,
        kind: selectTipo.value,
        tagline: inputTagline.value,
        theme: {
          accent: colorCampos[0].hex.value,
          deep: colorCampos[1].hex.value,
          warm: colorCampos[2].hex.value,
        },
        disciplinas,
        editores: inputEditores.value,
        estado: selectEstado.value,
      });

      if (!valid.ok) {
        mostrarAlerta(errForm, valid.error);
        mapaFocoCampo[valid.campo]?.focus();
        return;
      }

      guardando = true;
      btnGuardar.disabled = true;
      btnLimpiar.disabled = true;
      const textoPrevio = btnGuardar.textContent;
      btnGuardar.textContent = "Guardando…";

      try {
        const res = await pedir(urlProyectos(), {
          ...opcionesEscrituraProyecto("POST", valid.cuerpo),
          signal,
        });
        const data = await leerJsonSeguro(res);
        if (!res.ok) {
          mostrarAlerta(
            errForm,
            mensajeErrorProyectos(res.status, {
              retryAfter: res.headers.get("Retry-After"),
              servidor: data?.error,
              contexto: "guardar",
            }),
          );
          return;
        }

        const guardado = normalizarProyectoRegistro(data?.proyecto ?? data) ?? normalizarProyectoRegistro(valid.cuerpo)!;
        resetearFormulario();
        await cargarProyectos(true);
        mostrarChecklist(guardado);
        mostrarAlerta(lblExito, `Proyecto «${guardado.nombre}» guardado.`);
      } catch {
        if (!signal.aborted) {
          mostrarAlerta(errForm, mensajeErrorProyectos("red", { contexto: "guardar" }));
        }
      } finally {
        guardando = false;
        btnGuardar.disabled = false;
        btnLimpiar.disabled = false;
        btnGuardar.textContent = textoPrevio || "Guardar proyecto";
      }
    },
    { signal },
  );

  // Diálogo de un paso (restaurar y cancelar solicitud)
  btnConfirmarOk.addEventListener("click", () => void confirmar(), { signal });
  btnConfirmarCancelar.addEventListener(
    "click",
    () => {
      if (!confirmando) cerrarConfirmacion(true);
    },
    { signal },
  );
  dlgConfirmar.addEventListener(
    "cancel",
    (e) => {
      e.preventDefault();
      if (!confirmando) cerrarConfirmacion(true);
    },
    { signal },
  );

  sincronizarRepoRama();
  await cargarProyectos(false);
}

if (typeof document !== "undefined") {
  const raiz = document.querySelector<HTMLElement>("[data-admin-proyectos]");
  if (raiz) void iniciarAdminProyectos(raiz);
}
