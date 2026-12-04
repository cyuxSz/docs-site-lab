// Controlador DOM del panel /admin/proyectos/: alta de proyectos, checklist, publicación y gestión de borradores.
import {
  THEME_POR_DEFECTO,
  borrarAvance,
  checklistProyecto,
  cuerpoEliminarProyecto,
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
  type ProyectoBaseItem,
  type ProyectoRegistro,
  type ThemeProyecto,
} from "../lib/admin-proyectos.ts";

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

  const dlgBorrar = $<HTMLDialogElement>("#admin-confirmar-borrar");
  const txtBorrar = $("[data-admin-borrar-texto]");
  const errBorrar = $("[data-admin-borrar-error]");
  const btnBorrarOk = $<HTMLButtonElement>("[data-admin-borrar-ok]");
  const btnBorrarCancelar = $<HTMLButtonElement>("[data-admin-borrar-cancelar]");

  const proyectosBaseCrudos = leerProyectosBase(root);
  let registro: ProyectoRegistro[] = [];
  let base: ProyectoBaseItem[] = [];
  let checklistActualId: string | null = null;
  let proyectoPendienteBorrar: ProyectoRegistro | null = null;
  let ultimoFoco: HTMLElement | null = null;
  let guardando = false;
  let borrando = false;
  let ocupados = new Set<string>();

  // El acceso mismo a localStorage puede lanzar (modo privado, permisos): sin él, el avance vive solo en memoria.
  let almacen: Storage | null = null;
  try {
    almacen = doc.defaultView?.localStorage ?? null;
  } catch {
    almacen = null;
  }
  // Avance tocado en esta sesión, por proyecto: manda sobre lo guardado y sirve cuando no se puede guardar.
  const avanceEnMemoria = new Map<string, string[]>();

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
    }
    reiniciarSugerencias();
    sincronizarRepoRama();
    mostrarAlerta(errForm, "");
  };

  const ocultarChecklist = () => {
    checklistActualId = null;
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
          guardarAvance(almacen, chk.id, hechas, claves);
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
    checklistZona.hidden = false;
    checklistZona.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  };

  const abrirConfirmacionBorrar = (item: ProyectoRegistro, disparador: HTMLElement) => {
    proyectoPendienteBorrar = item;
    ultimoFoco = disparador;
    txtBorrar.textContent = `¿Borrar el borrador «${item.nombre}» (${item.id})? Esta acción eliminará su registro de la base de datos.`;
    mostrarAlerta(errBorrar, "");
    btnBorrarOk.disabled = false;
    btnBorrarOk.textContent = "Borrar";
    btnBorrarCancelar.disabled = false;
    if (!dlgBorrar.open) dlgBorrar.showModal();
    btnBorrarCancelar.focus();
  };

  const cerrarDialogo = () => {
    if (dlgBorrar.open) dlgBorrar.close();
    proyectoPendienteBorrar = null;
    mostrarAlerta(errBorrar, "");
    if (ultimoFoco && ultimoFoco.isConnected) ultimoFoco.focus();
    ultimoFoco = null;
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
    if (item.tagline) detalles.push(`Tagline: ${item.tagline}`);
    if (item.editores.length > 0) detalles.push(`Editores: ${item.editores.map((e) => `@${e}`).join(", ")}`);
    detalles.push(`Tema: ${item.theme.accent} · ${item.theme.deep} · ${item.theme.warm}`);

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
    } else {
      const btnBorrar = doc.createElement("button");
      btnBorrar.type = "button";
      btnBorrar.className = "btn admin-btn-peligro";
      btnBorrar.dataset.adminBorrarBtn = "";
      btnBorrar.textContent = "Borrar";
      btnBorrar.setAttribute("aria-label", `Borrar borrador ${item.nombre}`);
      btnBorrar.addEventListener("click", () => abrirConfirmacionBorrar(item, btnBorrar), { signal });
      acciones.append(btnBorrar);
    }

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

    registro = norm.registro;
    base = norm.base;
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

  for (const c of colorCampos) {
    const syncDesdeColor = () => {
      c.hex.value = c.color.value.toUpperCase();
      mostrarAlerta(errForm, "");
    };
    const syncDesdeHex = () => {
      const norm = normalizarHex(c.hex.value);
      if (norm) c.color.value = hexParaColorInput(norm, c.defecto);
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

  // Diálogo de borrado de borradores
  btnBorrarCancelar.addEventListener("click", cerrarDialogo, { signal });
  dlgBorrar.addEventListener(
    "cancel",
    (e) => {
      e.preventDefault();
      if (!borrando) cerrarDialogo();
    },
    { signal },
  );

  btnBorrarOk.addEventListener(
    "click",
    async () => {
      if (borrando || !proyectoPendienteBorrar) return;
      const objetivo = proyectoPendienteBorrar;
      borrando = true;
      btnBorrarOk.disabled = true;
      btnBorrarCancelar.disabled = true;
      btnBorrarOk.textContent = "Borrando…";
      mostrarAlerta(errBorrar, "");
      limpiarBanners();

      try {
        const res = await pedir(urlProyectos(), {
          ...opcionesEscrituraProyecto("DELETE", cuerpoEliminarProyecto(objetivo.id)),
          signal,
        });
        const data = await leerJsonSeguro(res);
        if (!res.ok) {
          mostrarAlerta(
            errBorrar,
            mensajeErrorProyectos(res.status, {
              retryAfter: res.headers.get("Retry-After"),
              servidor: data?.error,
              contexto: "borrar",
            }),
          );
          return;
        }
        if (dlgBorrar.open) dlgBorrar.close();
        proyectoPendienteBorrar = null;
        ultimoFoco = null;
        avanceEnMemoria.delete(objetivo.id);
        borrarAvance(almacen, objetivo.id);
        if (checklistActualId === objetivo.id) ocultarChecklist();
        await cargarProyectos(true);
        mostrarAlerta(lblExito, `Borrador «${objetivo.nombre}» eliminado.`);
      } catch {
        if (!signal.aborted) {
          mostrarAlerta(errBorrar, mensajeErrorProyectos("red", { contexto: "borrar" }));
        }
      } finally {
        borrando = false;
        btnBorrarOk.disabled = false;
        btnBorrarCancelar.disabled = false;
        btnBorrarOk.textContent = "Borrar";
      }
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
