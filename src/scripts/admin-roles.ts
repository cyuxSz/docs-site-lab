// Controlador DOM del panel /admin/: gestiona la búsqueda previa de usuarios, asignación y revocación de roles.
import {
  agruparRolesPorProyecto,
  cuerpoCrearRol,
  cuerpoEliminarRol,
  esRolRespaldo,
  etiquetaAlcance,
  etiquetaOrigenRol,
  extraerUsuarioPreview,
  fechaIsoRol,
  formatearFechaRol,
  inicialesUsuario,
  limpiarLogin,
  loginValido,
  mensajeErrorAdmin,
  nombreProyecto,
  normalizarRespuestaRoles,
  opcionesDisciplina,
  opcionesEscrituraAdmin,
  opcionesProyecto,
  resolverAvatarUrl,
  urlBuscarUsuario,
  urlRoles,
  type OpcionSelect,
  type ProyectoInfo,
  type RolItem,
  type TipoRol,
  type UsuarioPreview,
} from "../lib/admin-roles.ts";

const controladores = new WeakMap<HTMLElement, AbortController>();

function leerProyectosBase(root: HTMLElement): ProyectoInfo[] {
  const crudo = root.dataset.proyectos;
  if (!crudo) return [];
  try {
    const parsed = JSON.parse(crudo);
    return Array.isArray(parsed) ? (parsed as ProyectoInfo[]) : [];
  } catch {
    return [];
  }
}

async function leerJsonSeguro(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function rellenarSelect(doc: Document, select: HTMLSelectElement, opciones: OpcionSelect[], valorPreferido?: string): void {
  const nodes = opciones.map((op) => {
    const opt = doc.createElement("option");
    opt.value = op.value;
    opt.textContent = op.label;
    return opt;
  });
  select.replaceChildren(...nodes);
  if (valorPreferido !== undefined && opciones.some((o) => o.value === valorPreferido)) {
    select.value = valorPreferido;
  } else if (opciones.length > 0) {
    select.value = opciones[0].value;
  }
}

function crearAvatar(doc: Document, nombre: string | null | undefined, login: string, avatarLocal: unknown): HTMLElement {
  const wrap = doc.createElement("span");
  wrap.className = "admin-avatar";

  const fallback = doc.createElement("span");
  fallback.className = "admin-avatar-iniciales";
  fallback.setAttribute("aria-hidden", "true");
  fallback.textContent = inicialesUsuario(nombre, login);

  const src = resolverAvatarUrl(avatarLocal, login);
  if (src) {
    const img = doc.createElement("img");
    img.className = "admin-avatar-img";
    img.src = src;
    img.alt = "";
    img.width = 44;
    img.height = 44;
    img.loading = "lazy";
    img.decoding = "async";
    fallback.hidden = true;
    img.addEventListener("error", () => {
      img.hidden = true;
      fallback.hidden = false;
    });
    wrap.append(img, fallback);
  } else {
    wrap.append(fallback);
  }
  return wrap;
}

/** Inicializa el panel de administración sobre el contenedor raíz dado. */
export async function iniciarAdminRoles(root: HTMLElement, deps: { fetchFn?: typeof fetch } = {}): Promise<void> {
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
  const lblExito = $("[data-admin-exito]");
  const contenido = $("[data-admin-contenido]");

  const formBuscar = $<HTMLFormElement>("[data-admin-buscar-form]");
  const inputLogin = $<HTMLInputElement>("#admin-login");
  const btnBuscar = $<HTMLButtonElement>("[data-admin-buscar-btn]");
  const errBuscar = $("[data-admin-buscar-error]");

  const previewZona = $("[data-admin-preview-zona]");
  const previewAvatar = $("[data-admin-preview-avatar]");
  const previewNombre = $("[data-admin-preview-nombre]");
  const previewLogin = $("[data-admin-preview-login]");

  const formAsignar = $<HTMLFormElement>("[data-admin-asignar-form]");
  const selectRol = $<HTMLSelectElement>("#admin-rol");
  const grupoAlcance = $("[data-admin-alcance-grupo]");
  const selectProyecto = $<HTMLSelectElement>("#admin-proyecto");
  const selectDisciplina = $<HTMLSelectElement>("#admin-disciplina");
  const errAsignar = $("[data-admin-asignar-error]");
  const btnConfirmar = $<HTMLButtonElement>("[data-admin-confirmar]");
  const btnLimpiar = $<HTMLButtonElement>("[data-admin-limpiar]");

  const listaAdmins = $("[data-admin-lista-admins]");
  const vacioAdmins = $("[data-admin-admins-vacio]");
  const listaGlobales = $("[data-admin-lista-globales]");
  const vacioGlobales = $("[data-admin-globales-vacio]");
  const listaProyectos = $("[data-admin-lista-proyectos]");

  const dlgQuitar = $<HTMLDialogElement>("#admin-confirmar-quitar");
  const txtQuitar = $("[data-admin-quitar-texto]");
  const errQuitar = $("[data-admin-quitar-error]");
  const btnQuitarOk = $<HTMLButtonElement>("[data-admin-quitar-ok]");
  const btnQuitarCancelar = $<HTMLButtonElement>("[data-admin-quitar-cancelar]");

  const proyectosBase = leerProyectosBase(root);
  let proyectos: ProyectoInfo[] = [...proyectosBase];
  let roles: RolItem[] = [];
  let usuarioPreview: UsuarioPreview | null = null;
  let rolPendiente: RolItem | null = null;
  let ultimoFoco: HTMLElement | null = null;
  let buscando = false;
  let guardando = false;
  let quitando = false;

  const mostrarAlerta = (el: HTMLElement, texto: string) => {
    el.textContent = texto;
    el.hidden = !texto;
  };

  const limpiarMensajesFormulario = () => {
    mostrarAlerta(errBuscar, "");
    mostrarAlerta(errAsignar, "");
  };

  const actualizarSelectDisciplinas = (valorPreferido?: string) => {
    const ops = opcionesDisciplina(selectProyecto.value, proyectos);
    rellenarSelect(doc, selectDisciplina, ops, valorPreferido);
  };

  const sincronizarVisibilidadAlcance = () => {
    const esEditor = selectRol.value === "editor";
    grupoAlcance.hidden = !esEditor;
    selectProyecto.disabled = !esEditor || proyectos.length === 0;
    selectDisciplina.disabled = !esEditor || proyectos.length === 0;
  };

  const actualizarSelectProyectos = () => {
    const prevProyecto = selectProyecto.value;
    const prevDisciplina = selectDisciplina.value;
    const ops = opcionesProyecto(proyectos);
    rellenarSelect(doc, selectProyecto, ops, prevProyecto);
    actualizarSelectDisciplinas(prevDisciplina);
    sincronizarVisibilidadAlcance();
  };

  const resetearPreview = () => {
    usuarioPreview = null;
    previewZona.hidden = true;
    previewAvatar.replaceChildren();
    previewNombre.textContent = "";
    previewLogin.textContent = "";
    mostrarAlerta(errAsignar, "");
  };

  const mostrarPreview = (usuario: UsuarioPreview) => {
    usuarioPreview = usuario;
    previewAvatar.replaceChildren(crearAvatar(doc, usuario.nombre, usuario.login, usuario.avatarLocal));
    previewNombre.textContent = usuario.nombre?.trim() || usuario.login;
    previewLogin.textContent = `@${usuario.login}`;
    mostrarAlerta(errAsignar, "");
    actualizarSelectProyectos();
    previewZona.hidden = false;
  };

  const crearMetaRol = (item: RolItem, respaldo: boolean): HTMLElement => {
    const p = doc.createElement("p");
    p.className = "admin-meta";

    if (respaldo) {
      p.textContent = "Fijado en la configuración del portal: no se quita desde aquí";
      return p;
    }

    const otorgado = typeof item.otorgadoPor === "string" ? limpiarLogin(item.otorgadoPor) : "";
    const fechaTxt = formatearFechaRol(item.creado);
    const fechaIso = fechaIsoRol(item.creado);

    if (otorgado && fechaTxt) {
      p.append(documentText(doc, `Otorgado por @${otorgado} · `));
      const time = doc.createElement("time");
      if (fechaIso) time.dateTime = fechaIso;
      time.textContent = fechaTxt;
      p.append(time);
    } else if (otorgado) {
      p.textContent = `Otorgado por @${otorgado}`;
    } else if (fechaTxt) {
      p.append(documentText(doc, "Otorgado "));
      const time = doc.createElement("time");
      if (fechaIso) time.dateTime = fechaIso;
      time.textContent = fechaTxt;
      p.append(time);
    } else {
      p.textContent = "Asignado en el panel";
    }
    return p;
  };

  const abrirConfirmacionQuitar = (item: RolItem, disparador: HTMLElement) => {
    rolPendiente = item;
    ultimoFoco = disparador;
    const alcance = etiquetaAlcance(item, proyectos);
    const proy = item.proyecto ? proyectos.find((p) => p.id === item.proyecto) ?? null : null;
    const sufijoProy = item.rol === "editor" && item.proyecto ? ` en ${nombreProyecto(proy, item.proyecto)}` : "";
    txtQuitar.textContent = `¿Quitar a @${item.login} el permiso de ${alcance}${sufijoProy}?`;
    mostrarAlerta(errQuitar, "");
    btnQuitarOk.disabled = false;
    btnQuitarOk.textContent = "Quitar";
    btnQuitarCancelar.disabled = false;
    if (!dlgQuitar.open) dlgQuitar.showModal();
    btnQuitarCancelar.focus();
  };

  const crearTarjetaRol = (item: RolItem): HTMLLIElement => {
    const li = doc.createElement("li");
    li.className = "admin-tarjeta";

    const avatar = crearAvatar(doc, item.nombre, item.login, item.avatarLocal);

    const cuerpo = doc.createElement("div");
    cuerpo.className = "admin-tarjeta-cuerpo";

    const cab = doc.createElement("div");
    cab.className = "admin-tarjeta-cab";
    const nombre = item.nombre?.trim();
    if (nombre && nombre.toLowerCase() !== item.login.toLowerCase()) {
      const strong = doc.createElement("strong");
      strong.className = "admin-nombre";
      strong.textContent = nombre;
      const loginEl = doc.createElement("span");
      loginEl.className = "admin-login";
      loginEl.textContent = `@${item.login}`;
      cab.append(strong, loginEl);
    } else {
      const loginEl = doc.createElement("strong");
      loginEl.className = "admin-login";
      loginEl.textContent = `@${item.login}`;
      cab.append(loginEl);
    }

    const badges = doc.createElement("div");
    badges.className = "admin-badges";

    const badgeAlcance = doc.createElement("span");
    badgeAlcance.className = "badge admin-badge-alcance";
    badgeAlcance.textContent = etiquetaAlcance(item, proyectos);
    badges.append(badgeAlcance);

    const respaldo = esRolRespaldo(item);
    if (respaldo) {
      const badgeOrigen = doc.createElement("span");
      badgeOrigen.className = "badge admin-badge-respaldo";
      badgeOrigen.textContent = etiquetaOrigenRol(item);
      badges.append(badgeOrigen);
    }

    const meta = crearMetaRol(item, respaldo);
    cuerpo.append(cab, badges, meta);

    const acciones = doc.createElement("div");
    acciones.className = "admin-tarjeta-acciones";
    if (respaldo) {
      const notaFija = doc.createElement("span");
      notaFija.className = "admin-solo-lectura";
      notaFija.textContent = "Respaldo fijo";
      acciones.append(notaFija);
    } else {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "btn admin-btn-peligro admin-quitar-btn";
      btn.dataset.adminQuitarBtn = "";
      btn.textContent = "Quitar";
      btn.setAttribute("aria-label", `Quitar permiso de ${etiquetaAlcance(item, proyectos)} a @${item.login}`);
      btn.addEventListener("click", () => abrirConfirmacionQuitar(item, btn), { signal });
      acciones.append(btn);
    }

    li.append(avatar, cuerpo, acciones);
    return li;
  };

  const pintarListas = () => {
    const agrupados = agruparRolesPorProyecto(roles, proyectos);

    const nodosAdmins = agrupados.admins.map((item) => crearTarjetaRol(item));
    listaAdmins.replaceChildren(...nodosAdmins);
    vacioAdmins.hidden = nodosAdmins.length > 0;

    const nodosGlobales = agrupados.editoresGlobales.map((item) => crearTarjetaRol(item));
    listaGlobales.replaceChildren(...nodosGlobales);
    vacioGlobales.hidden = nodosGlobales.length > 0;

    if (agrupados.proyectos.length === 0) {
      const vacio = doc.createElement("p");
      vacio.className = "hint admin-vacio";
      vacio.textContent = "Todavía no hay proyectos configurados en el portal.";
      listaProyectos.replaceChildren(vacio);
      return;
    }

    const secciones = agrupados.proyectos.map((grupo) => {
      const sec = doc.createElement("section");
      sec.className = "admin-proyecto";

      const h3 = doc.createElement("h3");
      h3.textContent = grupo.nombre;
      sec.append(h3);

      if (grupo.editores.length === 0) {
        const p = doc.createElement("p");
        p.className = "hint admin-vacio";
        p.textContent = "Sin editores asignados en este proyecto.";
        sec.append(p);
      } else {
        const ul = doc.createElement("ul");
        ul.className = "admin-lista";
        for (const ed of grupo.editores) ul.append(crearTarjetaRol(ed));
        sec.append(ul);
      }
      return sec;
    });

    listaProyectos.replaceChildren(...secciones);
  };

  const cargarRoles = async (silencioso = false): Promise<boolean> => {
    if (!silencioso) {
      lblEstado.textContent = "Cargando permisos…";
      lblEstado.hidden = false;
      mostrarAlerta(lblError, "");
    }
    let res: Response;
    try {
      res = await pedir(urlRoles(), { method: "GET", credentials: "same-origin", cache: "no-store", signal });
    } catch {
      if (signal.aborted) return false;
      lblEstado.hidden = true;
      mostrarAlerta(lblError, mensajeErrorAdmin("red", { contexto: "cargar" }));
      return false;
    }

    const data = await leerJsonSeguro(res);
    if (!res.ok) {
      lblEstado.hidden = true;
      mostrarAlerta(
        lblError,
        mensajeErrorAdmin(res.status, {
          retryAfter: res.headers.get("Retry-After"),
          servidor: data?.error,
          contexto: "cargar",
        }),
      );
      return false;
    }

    const norm = normalizarRespuestaRoles(data, proyectosBase);
    if (!norm) {
      lblEstado.hidden = true;
      mostrarAlerta(lblError, mensajeErrorAdmin("red", { contexto: "cargar" }));
      return false;
    }

    roles = norm.roles;
    proyectos = norm.proyectos;
    lblEstado.textContent = "";
    lblEstado.hidden = true;
    mostrarAlerta(lblError, "");
    contenido.hidden = false;
    actualizarSelectProyectos();
    pintarListas();
    return true;
  };

  const cerrarDialogo = () => {
    if (dlgQuitar.open) dlgQuitar.close();
    rolPendiente = null;
    mostrarAlerta(errQuitar, "");
    if (ultimoFoco && ultimoFoco.isConnected) {
      ultimoFoco.focus();
    }
    ultimoFoco = null;
  };

  inputLogin.addEventListener(
    "input",
    () => {
      mostrarAlerta(errBuscar, "");
      if (usuarioPreview && limpiarLogin(inputLogin.value).toLowerCase() !== usuarioPreview.login.toLowerCase()) {
        resetearPreview();
      }
    },
    { signal },
  );

  selectRol.addEventListener(
    "change",
    () => {
      mostrarAlerta(errAsignar, "");
      sincronizarVisibilidadAlcance();
    },
    { signal },
  );

  selectProyecto.addEventListener(
    "change",
    () => {
      mostrarAlerta(errAsignar, "");
      actualizarSelectDisciplinas();
    },
    { signal },
  );

  btnLimpiar.addEventListener(
    "click",
    () => {
      resetearPreview();
      inputLogin.focus();
    },
    { signal },
  );

  formBuscar.addEventListener(
    "submit",
    async (e) => {
      e.preventDefault();
      if (buscando || guardando) return;
      limpiarMensajesFormulario();
      mostrarAlerta(lblExito, "");

      const login = limpiarLogin(inputLogin.value);
      if (!loginValido(login)) {
        resetearPreview();
        mostrarAlerta(errBuscar, "Escribe un usuario de GitHub válido (letras, números o guiones, máx. 39 caracteres).");
        inputLogin.focus();
        return;
      }

      buscando = true;
      btnBuscar.disabled = true;
      const textoPrevio = btnBuscar.textContent;
      btnBuscar.textContent = "Buscando…";

      try {
        const res = await pedir(urlBuscarUsuario(login), { method: "GET", credentials: "same-origin", cache: "no-store", signal });
        const data = await leerJsonSeguro(res);
        if (!res.ok) {
          resetearPreview();
          mostrarAlerta(
            errBuscar,
            mensajeErrorAdmin(res.status, {
              retryAfter: res.headers.get("Retry-After"),
              servidor: data?.error,
              contexto: "buscar",
            }),
          );
          return;
        }
        const usuario = extraerUsuarioPreview(data);
        if (!usuario) {
          resetearPreview();
          mostrarAlerta(errBuscar, mensajeErrorAdmin(404, { contexto: "buscar" }));
          return;
        }
        inputLogin.value = usuario.login;
        mostrarPreview(usuario);
        selectRol.focus();
      } catch {
        if (!signal.aborted) {
          resetearPreview();
          mostrarAlerta(errBuscar, mensajeErrorAdmin("red", { contexto: "buscar" }));
        }
      } finally {
        buscando = false;
        btnBuscar.disabled = false;
        btnBuscar.textContent = textoPrevio || "Buscar usuario";
      }
    },
    { signal },
  );

  formAsignar.addEventListener(
    "submit",
    async (e) => {
      e.preventDefault();
      if (guardando || !usuarioPreview) {
        if (!usuarioPreview) {
          mostrarAlerta(errBuscar, "Primero busca y verifica al usuario de GitHub.");
          inputLogin.focus();
        }
        return;
      }

      mostrarAlerta(errAsignar, "");
      mostrarAlerta(lblExito, "");

      const rol: TipoRol = selectRol.value === "admin" ? "admin" : selectRol.value === "editor-global" ? "editor-global" : "editor";
      if (rol === "editor" && !selectProyecto.value) {
        mostrarAlerta(errAsignar, "Selecciona un proyecto para asignar el permiso de editor.");
        selectProyecto.focus();
        return;
      }

      const cuerpo = cuerpoCrearRol({
        login: usuarioPreview.login,
        rol,
        proyecto: selectProyecto.value,
        disciplina: selectDisciplina.value,
      });

      const loginAgregado = usuarioPreview.login;
      guardando = true;
      btnConfirmar.disabled = true;
      btnLimpiar.disabled = true;
      const textoPrevio = btnConfirmar.textContent;
      btnConfirmar.textContent = "Guardando…";

      try {
        const res = await pedir(urlRoles(), { ...opcionesEscrituraAdmin("POST", cuerpo), signal });
        const data = await leerJsonSeguro(res);
        if (!res.ok) {
          mostrarAlerta(
            errAsignar,
            mensajeErrorAdmin(res.status, {
              retryAfter: res.headers.get("Retry-After"),
              servidor: data?.error,
              contexto: "guardar",
            }),
          );
          return;
        }
        inputLogin.value = "";
        resetearPreview();
        await cargarRoles(true);
        mostrarAlerta(lblExito, `Permiso asignado a @${loginAgregado}.`);
        inputLogin.focus();
      } catch {
        if (!signal.aborted) {
          mostrarAlerta(errAsignar, mensajeErrorAdmin("red", { contexto: "guardar" }));
        }
      } finally {
        guardando = false;
        btnConfirmar.disabled = false;
        btnLimpiar.disabled = false;
        btnConfirmar.textContent = textoPrevio || "Confirmar permiso";
      }
    },
    { signal },
  );

  btnQuitarCancelar.addEventListener("click", cerrarDialogo, { signal });
  dlgQuitar.addEventListener(
    "cancel",
    (e) => {
      e.preventDefault();
      if (!quitando) cerrarDialogo();
    },
    { signal },
  );

  btnQuitarOk.addEventListener(
    "click",
    async () => {
      if (quitando || !rolPendiente) return;
      const objetivo = rolPendiente;
      quitando = true;
      btnQuitarOk.disabled = true;
      btnQuitarCancelar.disabled = true;
      btnQuitarOk.textContent = "Quitando…";
      mostrarAlerta(errQuitar, "");
      mostrarAlerta(lblExito, "");

      try {
        const res = await pedir(urlRoles(), { ...opcionesEscrituraAdmin("DELETE", cuerpoEliminarRol(objetivo)), signal });
        const data = await leerJsonSeguro(res);
        if (!res.ok) {
          mostrarAlerta(
            errQuitar,
            mensajeErrorAdmin(res.status, {
              retryAfter: res.headers.get("Retry-After"),
              servidor: data?.error,
              contexto: "quitar",
            }),
          );
          return;
        }
        if (dlgQuitar.open) dlgQuitar.close();
        rolPendiente = null;
        ultimoFoco = null;
        await cargarRoles(true);
        mostrarAlerta(lblExito, `Se quitó el permiso de @${objetivo.login}.`);
      } catch {
        if (!signal.aborted) {
          mostrarAlerta(errQuitar, mensajeErrorAdmin("red", { contexto: "quitar" }));
        }
      } finally {
        quitando = false;
        btnQuitarOk.disabled = false;
        btnQuitarCancelar.disabled = false;
        btnQuitarOk.textContent = "Quitar";
      }
    },
    { signal },
  );

  await cargarRoles(false);
}

function documentText(doc: Document, texto: string): Text {
  return doc.createTextNode(texto);
}

if (typeof document !== "undefined") {
  const raiz = document.querySelector<HTMLElement>("[data-admin-roles]");
  if (raiz) void iniciarAdminRoles(raiz);
}
