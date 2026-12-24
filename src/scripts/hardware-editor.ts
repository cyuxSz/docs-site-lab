// Documentación de hardware (Electrónica / Mecánica): lectura, editor Markdown, índice, historial y subida de archivos.
// Habla con /api/hardware/ (misma sesión) y sube los archivos directo al Worker (/api/archivos/). La lógica pura
// está en src/lib/hardware-editor.ts. El Markdown se renderiza en el navegador (marked + DOMPurify, carga diferida) y entra al DOM por un único punto.
import { fechaRelativa } from "../lib/comentarios";
import { usoDePagina } from "../lib/hw-enlaces";
import { cambioTrasAuditoria, claseEstado, cuerpoAuditoria, etiquetaEstado } from "../lib/auditoria";
import { conectarMenuInsertar, conectarPlegable, tomarReferenciaVisual } from "../lib/editor-controles";
import { bloqueDiagrama, esSvg, insertarBloque, limpiarTitulo, nombresArchivos, type EditorDiagrama } from "../lib/diagramas";
import {
  alAbortar,
  actualizarTituloIndice,
  clavePagina,
  crearCerrojoGuardado,
  crearDebounce,
  debeAvisarSalida,
  DEBOUNCE_PREVIA_MS,
  cambiarEncabezado,
  reemplazarEncabezado,
  enlaceArchivo,
  esAtajoGuardar,
  esEnlaceDeLaDisciplina,
  insertarEnTexto,
  AVISO_SUBIDAS,
  estadoGuardar,
  insercionBloqueada,
  MENSAJE_CARGANDO_EDITOR,
  MENSAJE_FALLO_VISUAL,
  MENSAJE_TITULO,
  estadoCancelar,
  MEDIA_LADO_A_LADO,
  mensajeError,
  mensajeRespuesta,
  moverEnOrden,
  paginaActual,
  pedirApi,
  porcentaje,
  resultadoBorrado,
  resultadoGuardado,
  resultadoRestaurarPapelera,
  slugDeTitulo,
  slugUnico,
  TEXTO_SIN_GUARDAR,
  textoSinGuardar,
  urlPagina,
  urlSubidaDirecta,
  validarArchivo,
  type PaginaIndice,
} from "../lib/hardware-editor";
import { dibujarMermaidEn } from "./mermaid";
import { CATALOGO_INSERTAR, selectorInsercion } from "../lib/catalogo-insertar";
import { compararVersiones, pintarDiferencias } from "../lib/comparar-versiones";
import { conectarInsertarModelo } from "./hardware-insertar-modelo";
import { altoAviso } from "../lib/cabecera";
import { archivosKicad, bloqueKicad, bloquePdf, bomDeArchivo, bloqueBom, cambiarPieza, insertarBloqueTexto, parsearKicad, parsearModelo, tituloDeArchivo } from "../lib/visores";
import { conectarImportar } from "./hardware-importar";
import { conectarEnlazar } from "./hardware-enlazar";
import { mdEnlace } from "../lib/enlazar-pagina";
import { prepararFoto } from "../lib/foto";
import { crearFila, enviarConEspera, ErrorSubida, esperarSegundos, type Envio, type ResultadoTurno, type Turno } from "../lib/subir-cola";
import { pintarPanelHardware, pintarPiezas } from "./hardware-panel";
import { abrirAlmacen, borradoresDe, crearAutoguardado, descartarBorrador, MENSAJE_EN_COLA, MENSAJE_SESION, pintarTexto, tituloValido, type Almacen, type Borrador } from "../lib/borradores";
import { esperarUsuarioComprobado } from "../lib/pwa";
import { conCuenta } from "../lib/cuenta-lectura";
import { marcarLeida, rutaParaMarcar } from "../lib/progreso-lectura";
import { almacenSeguro } from "../lib/rutas";
import { abrirTrasComprobar, type ResultadoApertura } from "../lib/abrir-borradores";
import { conectarCola, conReintento, crearCola, esperarSesion, resolverConflicto, type ResultadoConflicto } from "../lib/borradores-cola";
import {
  accionRecuperar,
  avisoAlReconectar,
  avisoCola,
  avisoDescartar,
  avisoTrasGuardar,
  borradorParaOfrecer,
  cuerpoGuardar,
  efectoConflicto,
  mensajeCierreAlmacen,
  MENSAJE_BORRADOR_PUBLICADO,
  MENSAJE_BORRADOR_PUBLICADO_EDITOR,
  MENSAJE_BORRADOR_PUBLICADO_LECTURA,
  MENSAJE_CARGANDO_SERVIDOR,
  MENSAJE_BORRADOR_CAMBIO,
  MENSAJE_CONFLICTO,
  MENSAJE_RECONECTADO,
  MENSAJE_SERVIDOR_NO_CARGO,
  pintarComparacion,
  pintarContador,
  puedeOfrecer,
  resumenBorradores,
  textoBotonOferta,
  textoMotivo,
  textoOferta,
  trasUsarMia,
} from "../lib/borradores-ui";

interface PaginaHw {
  slug: string;
  titulo: string;
  md: string;
  autor: string;
  actualizado: string;
  version: number;
}
interface Respuesta {
  status: number;
  json: any;
  fallo?: "red" | "timeout";
}

// Inicialización idempotente: una sola instancia viva por carga de página. Si el script vuelve a ejecutarse (o la
// página se reemplaza), la anterior se limpia por completo (listeners, preguntas pendientes, subidas).
const w = window as unknown as { __hwCtl?: AbortController };
w.__hwCtl?.abort();
const ctlPagina = new AbortController();
w.__hwCtl = ctlPagina;
const senal = ctlPagina.signal;
for (const ev of ["astro:before-swap", "pagehide"]) document.addEventListener(ev, () => ctlPagina.abort(), { once: true });
const escuchar = (el: EventTarget, tipo: string, fn: (e: any) => unknown, capture = false) => el.addEventListener(tipo, fn, { signal: senal, capture });

const raiz = document.querySelector<HTMLElement>("[data-hw-proyecto][data-hw-disciplina]");
if (raiz) void iniciar(raiz);

async function iniciar(root: HTMLElement) {
  const proyecto = root.dataset.hwProyecto ?? "";
  const disciplina = root.dataset.hwDisciplina ?? "";
  const etiqueta = root.dataset.hwEtiqueta ?? disciplina;
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

  const lblEstado = $("[data-hw-estado]");
  const lblError = $("[data-hw-error]");
  const secVacio = $("[data-hw-vacio]");
  const btnInicializar = $<HTMLButtonElement>("[data-hw-inicializar]");
  const panel = $("[data-hw-panel]");
  const volverPanel = $("[data-hw-volver-panel]");
  const btnPanelNueva = $<HTMLButtonElement>("[data-hw-panel-nueva]");
  const btnPanelOrganizar = $<HTMLButtonElement>("[data-hw-panel-organizar]");
  const btnPanelInicializar = $<HTMLButtonElement>("[data-hw-panel-inicializar]");
  const tienePanel = disciplina === "electronica" || disciplina === "mecanica";
  const esTablero = () => tienePanel && !new URLSearchParams(location.search).has("p");
  const secNoEncontrada = $("[data-hw-no-encontrada]");
  const enlacePrimera = $<HTMLAnchorElement>("[data-hw-primera]");
  const secPagina = $("[data-hw-pagina]");
  const secUsado = $("[data-hw-usado-por-seccion]");
  const listaUsado = $("[data-hw-usado-por-lista]");
  const lectura = $("[data-hw-lectura]");
  const listaIndice = $("[data-hw-indice]");
  const btnOrganizar = $<HTMLButtonElement>("[data-hw-organizar]");
  const ayudaOrganizar = $("[data-hw-organizar-ayuda]");
  const estadoOrganizar = $("[data-hw-organizar-estado]");
  const errorOrganizar = $("[data-hw-organizar-error]");
  const soloEditor = [...document.querySelectorAll<HTMLElement>("[data-hw-solo-editor]")];
  const btnEditar = $<HTMLButtonElement>("[data-hw-editar]");
  const btnBorrar = $<HTMLButtonElement>("[data-hw-borrar]");
  const btnVerLector = $<HTMLButtonElement>("[data-hw-ver-lector]");
  const btnSalirLector = $<HTMLButtonElement>("[data-hw-salir-lector]");
  const insigniaAuditoria = $("[data-hw-auditoria-insignia]");
  const cambioAuditoria = $("[data-hw-auditoria-cambio]");
  const selAuditoria = $<HTMLSelectElement>("[data-hw-auditoria]");
  const btnNueva = $<HTMLButtonElement>("[data-hw-nueva]");
  const btnPapelera = $<HTMLButtonElement>("[data-hw-abrir-papelera]");
  const dlgPapelera = $<HTMLDialogElement>("#hw-papelera");
  const listaPapelera = dlgPapelera.querySelector<HTMLElement>("[data-hw-papelera-lista]")!;
  const estadoPapelera = dlgPapelera.querySelector<HTMLElement>("[data-hw-papelera-estado]")!;
  const form = $<HTMLFormElement>("[data-hw-editor]");
  const inputTitulo = $<HTMLInputElement>("#hw-titulo");
  const textarea = $<HTMLTextAreaElement>("#hw-md");
  const previa = $("[data-hw-previa]");
  const panelEscribir = $("#hw-panel-escribir");
  const pestanas = [...document.querySelectorAll<HTMLButtonElement>("[data-hw-tab]")];
  const errEditor = $("[data-hw-editor-error]");
  const btnGuardar = $<HTMLButtonElement>("[data-hw-guardar]");
  const btnCancelar = $<HTMLButtonElement>("[data-hw-cancelar]");
  const inputArchivo = $<HTMLInputElement>("#hw-archivo");
  const progreso = $<HTMLProgressElement>("[data-hw-progreso]");
  const lblSubiendo = $("[data-hw-subiendo]");
  const metaAutor = $("[data-hw-autor]");
  const metaFecha = $<HTMLTimeElement>("[data-hw-actualizado]");
  const metaVersion = $("[data-hw-version]");
  const historial = $<HTMLDetailsElement>("[data-hw-historial]");
  const historialEstado = $("[data-hw-historial-estado]");
  const listaRevisiones = $("[data-hw-revisiones]");
  const dlgNueva = $<HTMLDialogElement>("#hw-nueva");
  const dlgBorrar = $<HTMLDialogElement>("#hw-borrar");
  const dlgDescartar = $<HTMLDialogElement>("#hw-descartar");
  const btnMenuInsertar = $<HTMLButtonElement>("[data-hw-menu-insertar]");
  const menuInsertarEl = $("#hw-insertar-menu");
  const btnAdjuntar = $<HTMLButtonElement>("[data-hw-adjuntar]");
  const btnAtajos = $<HTMLButtonElement>("[data-hw-atajos]");
  const lblSinGuardar = $("[data-hw-sin-guardar]");
  const btnInsertarDiagrama = $<HTMLButtonElement>("[data-hw-insertar-diagrama]");
  const btnInsertarPdf = $<HTMLButtonElement>("[data-hw-insertar-pdf]");
  const btnInsertarBom = $<HTMLButtonElement>("[data-hw-insertar-bom]");
  const btnInsertarKicad = $<HTMLButtonElement>("[data-hw-insertar-kicad]");
  const inputKicad = $<HTMLInputElement>("[data-hw-archivo-kicad]");
  const btnInsertarModelo = $<HTMLButtonElement>("[data-hw-insertar-modelo]");
  const inputModelo = $<HTMLInputElement>("[data-hw-archivo-modelo]");
  const inputImagen = $<HTMLInputElement>("[data-hw-archivo-imagen]");
  const inputPdf = $<HTMLInputElement>("[data-hw-archivo-pdf]");
  const inputBom = $<HTMLInputElement>("[data-hw-archivo-bom]");
  const chkOriginal = $<HTMLInputElement>("[data-hw-original]");
  const cajaFallos = $("[data-hw-subida-fallos]");
  const listaFallos = $("[data-hw-subida-lista]");
  const btnReintentarSubida = $<HTMLButtonElement>("[data-hw-subida-reintentar]");
  const btnOlvidarSubida = $<HTMLButtonElement>("[data-hw-subida-olvidar]");
  const zonaDescargar = $("[data-hw-descargar-zona]");
  const dlgDiagramaNuevo = $<HTMLDialogElement>("#hw-diagrama-nuevo");
  const btnModoMarkdown = $<HTMLButtonElement>("[data-hw-modo-markdown]");
  const contVisual = $("[data-hw-visual]");
  const ayudaVisual = $("[data-hw-ayuda-visual]");
  const indicadorCarga = $("[data-hw-cargando-visual]");
  const anuncioCarga = $("[data-hw-anuncio-carga]"); // región viva fuera del formulario oculto: el lector anuncia la carga
  let corteEdicion = new AbortController(); // al cerrar el editor corta la subida en curso y las que esperan turno
  let sesionEdicion = 0; // sube al abrir y al cerrar el editor: una descarga de otra sesión no aplica su resultado
  let cargandoVisual = false;
  let generacionCarga = -1;
  const pestanasCaja = $(".hw-pestanas");
  const cuerpoEditor = $(".hw-editor-cuerpo");
  // Borradores sin conexión: contador y aviso junto al estado, oferta al reabrir y diálogo de conflicto.
  const contadorBorradores = $("[data-hw-borradores-contador]");
  const avisoBorradores = $("[data-hw-borradores-aviso]");
  const oferta = $("[data-hw-oferta]");
  const ofertaTexto = $("[data-hw-oferta-texto]");
  const btnOfertaRecuperar = $<HTMLButtonElement>("[data-hw-oferta-recuperar]");
  const btnOfertaDescartar = $<HTMLButtonElement>("[data-hw-oferta-descartar]");
  const textoDescartar = $("[data-hw-descartar-texto]");
  const TEXTO_DESCARTAR = textoDescartar.textContent ?? "";
  const dlgConflicto = $<HTMLDialogElement>("#hw-conflicto");
  const conflictoNota = dlgConflicto.querySelector<HTMLElement>("[data-hw-conflicto-nota]")!;
  const conflictoMia = dlgConflicto.querySelector<HTMLElement>("[data-hw-conflicto-mia]")!;
  const conflictoServidor = dlgConflicto.querySelector<HTMLElement>("[data-hw-conflicto-servidor]")!;
  const conflictoDif = dlgConflicto.querySelector<HTMLElement>("[data-hw-conflicto-dif]")!;
  const conflictoError = dlgConflicto.querySelector<HTMLElement>("[data-hw-conflicto-error]")!;
  const btnUsarMia = dlgConflicto.querySelector<HTMLButtonElement>("[data-hw-usar-mia]")!;
  const btnUsarServidor = dlgConflicto.querySelector<HTMLButtonElement>("[data-hw-usar-servidor]")!;
  const btnConflictoNo = dlgConflicto.querySelector<HTMLButtonElement>("[data-hw-no]")!;
  // Avisos en regiones que se anuncian: solo se escriben si el texto cambia (el lector lo dice una vez).
  const avisar = (el: HTMLElement, texto: string) => {
    if ((el.textContent ?? "") === texto && el.hidden === !texto) return;
    pintarTexto(el, texto);
  };
  const limpiarAvisoReconexion = () => {
    if (avisoBorradores.textContent === MENSAJE_RECONECTADO) avisar(avisoBorradores, "");
  };

  // Alto del aviso de la vista de lector: el comentario enlazado deja ese espacio libre bajo la cabecera.
  const avisoLector = document.querySelector<HTMLElement>("[data-hw-aviso-lector]");
  if (avisoLector) {
    const publicarAviso = () => document.documentElement.style.setProperty("--aviso-lector-alto", altoAviso(avisoLector.offsetHeight));
    publicarAviso();
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(publicarAviso).observe(avisoLector);
  }

  let indice: PaginaIndice[] = [];
  let editable = false;
  let pagina: PaginaHw | null = null;
  let estadoAuditoria = "sin-auditar";
  let baseMd = "";
  let baseTitulo = ""; // título guardado de la página que se edita
  let tituloEncabezado = ""; // título que lleva ahora el primer encabezado del texto
  let auditoriaPagina: unknown = null; // { estado, cambiado } de la página abierta
  let editando = false;
  let subidasActivas = 0;
  let guardando = false;
  let salidaConfirmada = false; // el usuario eligió "Descartar": no debe salir además el aviso nativo
  // Editor visual (carga diferida al pulsar «Editar»). Modo por defecto: visual; el conmutador «Markdown» vuelve al textarea.
  type ModuloVisual = typeof import("./editor-visual");
  let modVisual: ModuloVisual | null = null;
  let visual: Awaited<ReturnType<ModuloVisual["montarCrepe"]>> | null = null;
  let modoMarkdown = false;
  let generacionEditor = 0; // invalida un montaje que acaba tras cerrar el editor
  let origen = ""; // Markdown original de la página (o el del textarea al volver a visual)
  let inicialEditor = ""; // lo que devolvió getMarkdown() al cargar: si no cambia, se guarda `origen` tal cual
  // Contenido del modo activo: es lo que se guarda, lo que compara hayCambios y lo que conserva el 409.
  function contenidoActivo(): string {
    if (modoMarkdown) return textarea.value;
    if (!visual || !modVisual) return origen;
    return modVisual.markdownParaGuardar({ actual: visual.getMarkdown(), inicialEditor, origen });
  }
  // Título escrito, tal cual, si no es el guardado; undefined si no hay cambio de nombre pendiente.
  const tituloPendiente = (): string | undefined => (inputTitulo.value.trim() !== baseTitulo ? inputTitulo.value : undefined);
  function ponerTitulo(titulo: string, pendiente?: string) {
    baseTitulo = titulo;
    inputTitulo.value = pendiente ?? titulo;
    tituloEncabezado = tituloValido(inputTitulo.value) ?? titulo;
    inputTitulo.removeAttribute("aria-invalid");
  }
  // Lo que guarda el borrador: el texto con el encabezado ya renombrado, aunque aún no se haya salido del campo de título.
  function contenidoBorrador(): string {
    const nuevo = tituloValido(inputTitulo.value);
    return nuevo && nuevo !== tituloEncabezado ? cambiarEncabezado(contenidoActivo(), tituloEncabezado, nuevo) : contenidoActivo();
  }
  // Lleva el título nuevo al primer encabezado del texto, si ese encabezado era el título. Lo demás no se toca.
  function sincronizarEncabezado() {
    const nuevo = tituloValido(inputTitulo.value);
    if (!nuevo || nuevo === tituloEncabezado) return;
    if (modoMarkdown) textarea.value = cambiarEncabezado(textarea.value, tituloEncabezado, nuevo);
    else if (visual) {
      const intacto = visual.getMarkdown() === inicialEditor;
      if (visual.cambiarEncabezado(tituloEncabezado, nuevo) && intacto) {
        // Solo cambió el encabezado: el resto del original se guarda byte a byte.
        origen = reemplazarEncabezado(origen, nuevo);
        inicialEditor = visual.getMarkdown();
      }
    } else return; // el editor visual aún carga: se hace al salir del campo otra vez o al guardar
    tituloEncabezado = nuevo;
    previaViva();
    actualizarSinGuardar();
  }
  const enfocarActivo = () => (modoMarkdown || !visual ? textarea.focus() : visual.enfocar());
  // Borrador ofrecido al reabrir el editor (se oculta en cuanto hay cambios: ya no se puede recuperar sin pisarlos).
  let ofertaActual: Borrador | null = null;
  // «Cambios sin guardar» en la barra fija: solo se escribe si el texto cambia, para no repetir el anuncio de la región viva.
  function actualizarSinGuardar() {
    const t = textoSinGuardar({ editando, actual: contenidoActivo(), base: baseMd }) || (editando && tituloPendiente() !== undefined ? TEXTO_SIN_GUARDAR : "");
    if (lblSinGuardar.textContent !== t) lblSinGuardar.textContent = t;
    if (t && ofertaActual) ocultarOferta();
  }
  const menuInsertarCtl = conectarMenuInsertar(btnMenuInsertar, menuInsertarEl, senal);
  conectarPlegable(btnAtajos, senal);
  escuchar(btnAdjuntar, "click", () => {
    if (!insercionBloqueada(guardando, cargandoVisual)) inputArchivo.click();
  });
  const cerrojo = crearCerrojoGuardado();
  function actualizarGuardar(avisar = false) {
    const e = estadoGuardar(subidasActivas, guardando, cargandoVisual);
    btnGuardar.disabled = e.deshabilitado;
    textarea.disabled = guardando;
    inputTitulo.readOnly = guardando;
    visual?.setSoloLectura(guardando);
    inputArchivo.disabled = insercionBloqueada(guardando, cargandoVisual);
    inputImagen.disabled = insercionBloqueada(guardando, cargandoVisual);
    btnInsertarDiagrama.disabled = insercionBloqueada(guardando, cargandoVisual);
    btnInsertarPdf.disabled = insercionBloqueada(guardando, cargandoVisual);
    btnInsertarBom.disabled = insercionBloqueada(guardando, cargandoVisual);
    btnInsertarKicad.disabled = insercionBloqueada(guardando, cargandoVisual);
    btnInsertarModelo.disabled = insercionBloqueada(guardando, cargandoVisual);
    btnMenuInsertar.disabled = insercionBloqueada(guardando, cargandoVisual);
    if (btnMenuInsertar.disabled) menuInsertarCtl.cerrar();
    btnGuardar.title = e.aviso;
    const c = estadoCancelar(guardando);
    btnCancelar.disabled = c.deshabilitado;
    btnCancelar.setAttribute("aria-disabled", c.ariaDisabled);
    if (e.aviso && avisar) mostrarEstado(e.aviso);
    else if (!e.aviso && lblEstado.textContent === AVISO_SUBIDAS) mostrarEstado("");
  }
  let comentariosListos = false;

  // ---------- red ----------
  async function api(metodo: string, opciones: { query?: Record<string, string>; cuerpo?: Record<string, unknown> } = {}): Promise<Respuesta> {
    const params = new URLSearchParams(metodo === "GET" ? { proyecto, disciplina, ...opciones.query } : {});
    const init: RequestInit = { method: metodo, credentials: "same-origin", cache: "no-store" };
    if (metodo !== "GET") {
      init.headers = { "content-type": "application/json" };
      init.body = JSON.stringify({ proyecto, disciplina, ...opciones.cuerpo });
    }
    return pedirApi(fetch, `/api/hardware/${metodo === "GET" ? `?${params}` : ""}`, init, { senal });
  }
  const msg = (r: number | { status: number; json?: any; fallo?: string }) => (typeof r === "number" ? mensajeRespuesta(r) : mensajeRespuesta(r.status, r));

  // ---------- DOM ----------
  // Render del Markdown en el navegador (marked + DOMPurify), carga diferida y memoizada. Se dispara al iniciar,
  // en paralelo con el primer fetch del índice.
  let cargaRender: Promise<ReturnType<typeof import("../lib/hardware-md").crearRenderizador> & { montarVisores: typeof import("../lib/hardware-md").montarVisores }> | null = null;
  // Contador de generación por destino: una pintura que esperaba la carga y ya fue superada no publica ni monta nada.
  const generacionPintura = new WeakMap<HTMLElement, number>();
  function cargarRender() {
    // Con { proyecto } los bloques ```diagrama se ven como figuras; crearRenderizador(window) sin opciones sigue valiendo (los muestra como código).
    cargaRender ??= import("../lib/hardware-md").then((m) => ({ ...m.crearRenderizador(window, { proyecto }), montarVisores: m.montarVisores }));
    return cargaRender;
  }
  // Único punto por el que entra HTML al DOM: fragmento ya saneado por DOMPurify (sin reparsear strings).
  async function pintarMd(destino: HTMLElement, md: string, titulo?: string): Promise<boolean> {
    const generacion = (generacionPintura.get(destino) ?? 0) + 1;
    generacionPintura.set(destino, generacion);
    let frag: DocumentFragment;
    let montarVisores: (typeof import("../lib/hardware-md"))["montarVisores"];
    try {
      const r = await cargarRender();
      if (generacionPintura.get(destino) !== generacion) return false; // respuesta obsoleta
      frag = r.fragmento(md);
      montarVisores = r.montarVisores;
    } catch {
      cargaRender = null;
      const texto = mensajeError("red");
      if (destino === previa) errorEditor(texto);
      else mostrarError(texto);
      return false;
    }
    if (titulo && !frag.querySelector("h1")) {
      const h1 = document.createElement("h1");
      h1.textContent = titulo;
      frag.prepend(h1);
    }
    destino.replaceChildren(frag);
    dibujarMermaidEn(destino);
    // Iframe del PDF y botón "Exportar CSV": los crea montarVisores con createElement a partir de los bloques (no vienen del HTML).
    try {
      void montarVisores(destino, md, { proyecto, slug: pagina?.slug ?? "", vistaPrevia: destino === previa, descargar: descargarCsv });
    } catch {
      /* sin visores: quedan el enlace "Abrir PDF" y la tabla */
    }
    return true;
  }
  function descargarCsv(nombre: string, csv: string) {
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = nombre;
    a.hidden = true;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  function mostrarEstado(texto: string) {
    lblEstado.textContent = texto;
    lblEstado.hidden = !texto;
  }
  function mostrarError(texto: string) {
    lblError.textContent = texto;
    lblError.hidden = !texto;
  }
  function errorEditor(texto: string) {
    pintarTexto(errEditor, texto);
  }
  function vista(cual: "ninguna" | "panel" | "vacio" | "no-encontrada" | "pagina") {
    const tablero = cual === "panel";
    if (panel) panel.hidden = !tablero;
    if (volverPanel) volverPanel.hidden = !tienePanel || esTablero();
    root.toggleAttribute("data-hw-panel-vista", tablero);
    secVacio.hidden = cual !== "vacio";
    secNoEncontrada.hidden = cual !== "no-encontrada";
    secPagina.hidden = cual !== "pagina";
    if (cual !== "pagina") secUsado.hidden = true;
  }

  // «Usado por»: nodos ROS que usan las piezas enlazadas a esta página (datos del build, solo createElement/textContent).
  function pintarUsadoPor(slug: string) {
    const usos = usoDePagina(root.dataset.hwUsadoPor, slug);
    listaUsado.replaceChildren(
      ...usos.map((u) => {
        const li = document.createElement("li");
        const nombre = document.createElement("strong");
        nombre.textContent = u.label;
        li.append(nombre);
        if (!u.nodos.length) {
          const p = document.createElement("span");
          p.className = "hw-usado-nodos";
          p.textContent = "Ningún nodo ROS lo usa directamente";
          li.append(p);
          return li;
        }
        const nodos = document.createElement("span");
        nodos.className = "hw-usado-nodos";
        for (const n of u.nodos) {
          const a = document.createElement("a");
          a.href = n.href;
          a.textContent = n.label;
          nodos.append(a);
          if (n.plan) nodos.append(" (planeado)");
        }
        li.append(nodos);
        return li;
      }),
    );
    secUsado.hidden = editando || !usos.length;
  }
  const primera = () => (indice[0] ? urlPagina(proyecto, disciplina, indice[0].slug) : `/${proyecto}/${disciplina}/`);

  // ---------- barra lateral ----------
  let organizando = false;
  let guardandoOrden = false;
  let origenArrastre: HTMLLIElement | null = null;
  let destinoArrastre: HTMLLIElement | null = null;
  const puedeEscribir = () => editable && !document.documentElement.hasAttribute("data-vista-lector");
  const puedeOrganizar = () => puedeEscribir() && indice.length > 1;
  const puedeMover = () => organizando && puedeOrganizar() && !guardandoOrden;

  function limpiarDestino() {
    destinoArrastre?.removeAttribute("data-hw-soltar");
    destinoArrastre = null;
  }
  function limpiarArrastre() {
    limpiarDestino();
    origenArrastre?.removeAttribute("data-hw-arrastrando");
    origenArrastre = null;
  }
  function cerrarOrganizar() {
    organizando = false;
    estadoOrganizar.textContent = "";
    errorOrganizar.textContent = "";
  }

  function pintarIndice(foco?: { slug: string; dir: -1 | 1 }) {
    const activo = document.activeElement;
    const filaActiva = activo?.closest<HTMLLIElement>("[data-hw-indice-slug]");
    // Si se tabuló sin salir de la lista durante la petición, restaura el control actual, no el anterior.
    const focoConservado = filaActiva?.parentElement === listaIndice ? {
      slug: filaActiva.dataset.hwIndiceSlug,
      dir: activo?.classList.contains("hw-mover-btn") ? (activo.getAttribute("data-dir") === "-1" ? -1 as const : 1 as const) : null,
    } : null;
    limpiarArrastre();
    if (!puedeOrganizar()) cerrarOrganizar();
    if (zonaDescargar) zonaDescargar.hidden = !indice.length;
    btnOrganizar.hidden = !editable || indice.length < 2;
    listaIndice.toggleAttribute("data-hw-organizando", organizando);
    btnOrganizar.setAttribute("aria-pressed", String(organizando));
    if (btnPanelOrganizar) {
      btnPanelOrganizar.hidden = btnOrganizar.hidden;
      btnPanelOrganizar.setAttribute("aria-pressed", String(organizando));
    }
    ayudaOrganizar.hidden = !organizando;
    const actual = esTablero() ? null : pagina?.slug ?? paginaActual(location.search, indice);
    const items = indice.map((p, i) => {
      const li = document.createElement("li");
      li.className = "hw-item";
      li.dataset.hwIndiceSlug = p.slug;
      const a = document.createElement("a");
      a.href = urlPagina(proyecto, disciplina, p.slug);
      a.textContent = p.titulo;
      if (p.slug === actual) a.setAttribute("aria-current", "page");
      li.append(a);
      if (organizando) {
        a.draggable = false;
        const asa = document.createElement("span");
        asa.className = "hw-arrastrar";
        asa.draggable = !guardandoOrden;
        asa.setAttribute("aria-hidden", "true");
        asa.title = "Arrastra para mover esta página";
        asa.textContent = "⠿";
        const grupo = document.createElement("span");
        grupo.className = "hw-mover";
        for (const dir of [-1, 1] as const) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "hw-mover-btn";
          b.dataset.slug = p.slug;
          b.dataset.dir = String(dir);
          b.textContent = dir < 0 ? "↑" : "↓";
          b.setAttribute("aria-label", `${dir < 0 ? "Subir" : "Bajar"} ${p.titulo}`);
          b.title = dir < 0 ? "Subir" : "Bajar";
          if (guardandoOrden || i + dir < 0 || i + dir >= indice.length) b.setAttribute("aria-disabled", "true");
          grupo.append(b);
        }
        li.prepend(asa);
        li.append(grupo);
      }
      return li;
    });
    listaIndice.replaceChildren(...items);
    if (foco && organizando) {
      enfocarMovimiento(items[indice.findIndex((p) => p.slug === foco.slug)], foco.dir);
    } else if (focoConservado) {
      const fila = items[indice.findIndex((p) => p.slug === focoConservado.slug)];
      if (organizando && focoConservado.dir !== null) enfocarMovimiento(fila, focoConservado.dir);
      else fila?.querySelector<HTMLAnchorElement>("a")?.focus();
    }
  }

  function enfocarMovimiento(fila: HTMLLIElement | undefined, dir: -1 | 1) {
    const flechas = [...(fila?.querySelectorAll<HTMLButtonElement>(".hw-mover-btn:not([aria-disabled])") ?? [])];
    (flechas.find((b) => b.dataset.dir === String(dir)) ?? flechas[0] ?? btnOrganizar).focus();
  }

  escuchar(btnOrganizar, "click", () => {
    if (!puedeOrganizar() || guardandoOrden) return;
    if (organizando) cerrarOrganizar();
    else organizando = true;
    pintarIndice();
  });

  async function guardarOrden(orden: string[], slug: string, dir: -1 | 1) {
    if (!puedeMover() || orden.every((s, i) => s === indice[i]?.slug)) return;
    const focoInicial = document.activeElement;
    guardandoOrden = true;
    listaIndice.setAttribute("aria-busy", "true");
    btnOrganizar.setAttribute("aria-disabled", "true");
    listaIndice.querySelectorAll(".hw-mover-btn").forEach((b) => b.setAttribute("aria-disabled", "true"));
    estadoOrganizar.textContent = "Guardando el orden…";
    errorOrganizar.textContent = "";
    mostrarEstado("");
    const r = await api("POST", { cuerpo: { accion: "reordenar", orden } });
    if (senal.aborted) return;
    guardandoOrden = false;
    listaIndice.removeAttribute("aria-busy");
    btnOrganizar.removeAttribute("aria-disabled");
    const confirmadas: PaginaIndice[] | undefined = r.json?.paginas;
    const mismoIndice = indice.length === orden.length && indice.every(({ slug }) => orden.includes(slug));
    const confirmacionValida = mismoIndice && Array.isArray(confirmadas) && confirmadas.length === orden.length
      && confirmadas.every((p, i) => p?.slug === orden[i] && typeof p?.titulo === "string");
    if (r.status === 200 && confirmacionValida) {
      indice = confirmadas;
      if (esTablero()) mostrarPanel(indice);
      const posicion = orden.indexOf(slug);
      if (organizando) estadoOrganizar.textContent = `${indice[posicion].titulo}: posición ${posicion + 1} de ${indice.length}. Orden guardado.`;
    } else if (organizando) {
      estadoOrganizar.textContent = "";
      errorOrganizar.textContent = `No se pudo guardar el orden. ${r.status === 200 ? "Recarga para comprobar el orden de las páginas." : msg(r)}`;
    }
    pintarIndice(document.activeElement === focoInicial && listaIndice.contains(focoInicial) ? { slug, dir } : undefined);
  }

  escuchar(listaIndice, "click", (e: MouseEvent) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("button.hw-mover-btn");
    if (!b || !puedeMover() || b.getAttribute("aria-disabled") === "true") return;
    const slug = b.dataset.slug!;
    const dir = b.dataset.dir === "-1" ? -1 : 1;
    b.focus();
    void guardarOrden(moverEnOrden(indice.map((p) => p.slug), slug, dir), slug, dir);
  });

  escuchar(listaIndice, "dragstart", (e: DragEvent) => {
    const asa = (e.target as Element).closest(".hw-arrastrar");
    const fila = asa?.closest<HTMLLIElement>("[data-hw-indice-slug]");
    if (!fila || !e.dataTransfer || !puedeMover()) {
      if (asa) e.preventDefault();
      return;
    }
    origenArrastre = fila;
    fila.setAttribute("data-hw-arrastrando", "");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("application/x-vanttec-pagina", fila.dataset.hwIndiceSlug!);
  });

  function lugarDeArrastre(e: DragEvent) {
    const fila = (e.target as Element).closest<HTMLLIElement>("[data-hw-indice-slug]");
    if (!fila || !listaIndice.contains(fila)) return null;
    const caja = fila.getBoundingClientRect();
    return { fila, despues: e.clientY >= caja.top + caja.height / 2 };
  }

  escuchar(listaIndice, "dragover", (e: DragEvent) => {
    if (!origenArrastre || !puedeMover()) return;
    const destino = lugarDeArrastre(e);
    limpiarDestino();
    if (!destino) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    if (destino.fila === origenArrastre) return;
    destinoArrastre = destino.fila;
    destinoArrastre.setAttribute("data-hw-soltar", destino.despues ? "despues" : "antes");
  });
  escuchar(listaIndice, "dragleave", (e: DragEvent) => {
    if (!(e.relatedTarget instanceof Node) || !listaIndice.contains(e.relatedTarget)) limpiarDestino();
  });
  escuchar(listaIndice, "dragend", limpiarArrastre);
  escuchar(listaIndice, "drop", (e: DragEvent) => {
    if (!origenArrastre || !puedeMover()) return;
    const origen = origenArrastre;
    const destino = lugarDeArrastre(e);
    limpiarArrastre();
    if (!destino) return;
    e.preventDefault();
    if (destino.fila === origen) return;
    const slug = origen.dataset.hwIndiceSlug!;
    const orden = indice.map((p) => p.slug);
    const anterior = orden.indexOf(slug);
    if (anterior < 0) return;
    orden.splice(anterior, 1);
    const relativo = orden.indexOf(destino.fila.dataset.hwIndiceSlug!);
    if (relativo < 0) return;
    const nuevo = relativo + Number(destino.despues);
    if (anterior === nuevo) return;
    orden.splice(nuevo, 0, slug);
    const dir = nuevo > anterior ? 1 : -1;
    enfocarMovimiento(origen, dir);
    void guardarOrden(orden, slug, dir);
  });

  // ---------- metadatos ----------
  function pintarMetadatos(p: PaginaHw | null) {
    metaAutor.textContent = p?.autor || "—";
    metaVersion.textContent = p ? String(p.version) : "—";
    if (p) {
      metaFecha.dateTime = p.actualizado;
      metaFecha.textContent = fechaRelativa(p.actualizado) || p.actualizado;
    } else {
      metaFecha.removeAttribute("datetime");
      metaFecha.textContent = "—";
    }
  }

  // ---------- estado de auditoría ----------
  // Insignia para todos y select para quien puede editar. Un valor que no sea un estado conocido se muestra como sin auditar.
  function pintarAuditoria(estado: unknown) {
    estadoAuditoria = etiquetaEstado(estado) ? (estado as string) : "sin-auditar";
    insigniaAuditoria.className = `${claseEstado(estadoAuditoria)} hw-auditoria-insignia`;
    insigniaAuditoria.textContent = etiquetaEstado(estadoAuditoria);
    insigniaAuditoria.setAttribute("aria-label", `Estado de auditoría: ${etiquetaEstado(estadoAuditoria)}`);
    insigniaAuditoria.hidden = false;
    selAuditoria.value = estadoAuditoria;
    pintarCambioAuditoria();
  }
  // El estado «Auditada» se conserva al editar; aquí se avisa de que el texto ya no es el que se auditó.
  function pintarCambioAuditoria() {
    cambioAuditoria.hidden = !cambioTrasAuditoria(auditoriaPagina, pagina?.actualizado);
  }
  let guardandoAuditoria = false;
  escuchar(selAuditoria, "change", async () => {
    const nuevo = selAuditoria.value;
    const slug = pagina?.slug;
    if (!slug || !editable || guardandoAuditoria || nuevo === estadoAuditoria) {
      selAuditoria.value = estadoAuditoria;
      return;
    }
    guardandoAuditoria = true;
    selAuditoria.setAttribute("aria-busy", "true");
    mostrarError("");
    const r = await api("POST", { cuerpo: cuerpoAuditoria(proyecto, disciplina, slug, nuevo) });
    guardandoAuditoria = false;
    selAuditoria.removeAttribute("aria-busy");
    // Si mientras tanto se abrió otra página, su estado ya está pintado: no se toca.
    if (pagina?.slug !== slug) return;
    if (r.status !== 200) {
      selAuditoria.value = estadoAuditoria;
      mostrarError(msg(r));
      return;
    }
    auditoriaPagina = r.json?.auditoria;
    pintarAuditoria(r.json?.auditoria?.estado ?? nuevo);
    mostrarEstado("Estado guardado");
  });

  // Devuelve si el documento quedó pintado (false si no cargó el renderizador).
  async function pintarPagina(p: PaginaHw): Promise<boolean> {
    pagina = p;
    pintarCambioAuditoria();
    const pintada = await pintarMd(lectura, p.md, p.titulo);
    if (pintada) await anadirBotonesDiagrama(p.md);
    vigilarImagenesDiagrama();
    pintarMetadatos(p);
    document.title = `${p.titulo} · ${etiqueta}`;
    pintarIndice();
    return pintada;
  }

  // ---------- diagramas (C1) ----------
  // Cada figure.hw-diagrama de la lectura lleva debajo "Editar diagrama" (solo quien puede escribir). El orden de los bloques del
  // Markdown es el de las figuras renderizadas.
  async function anadirBotonesDiagrama(md: string) {
    if (!editable) return;
    const { diagramasDe } = await import("../lib/hardware-md");
    const lista = diagramasDe(md);
    const figuras = [...lectura.querySelectorAll<HTMLElement>("figure.hw-diagrama")];
    figuras.forEach((fig, i) => {
      const d = lista[i];
      if (!d) return;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn hw-diagrama-editar";
      b.dataset.fuente = d.fuente;
      b.dataset.editor = d.editor;
      b.textContent = "Editar diagrama";
      b.setAttribute("aria-label", d.titulo ? `Editar diagrama: ${d.titulo}` : "Editar diagrama");
      fig.append(b);
    });
  }

  let fuenteNueva = ""; // id de fuente del último diagrama guardado desde la lectura (para devolverle el foco)
  // Si el SVG de un diagrama no carga, se muestra un texto en su lugar en vez de una tarjeta blanca vacía.
  function vigilarImagenesDiagrama() {
    for (const img of lectura.querySelectorAll<HTMLImageElement>("figure.hw-diagrama img")) {
      const sustituir = () => {
        const p = document.createElement("p");
        p.className = "hw-diagrama-fallo";
        p.textContent = "No se pudo mostrar el diagrama";
        img.replaceWith(p);
      };
      if (img.complete && img.naturalWidth === 0 && img.currentSrc) sustituir();
      else escuchar(img, "error", sustituir);
    }
  }

  const TEXTO_CONFLICTO = resultadoGuardado(409).mensaje;
  const TEXTO_DIAGRAMA_NO_EDITABLE = "Este diagrama no se puede editar desde aquí (está dentro de una cita o una lista). Edítalo en modo Markdown.";

  // Sube la fuente y el SVG como archivos nuevos (UUID nuevos: /api/archivos no sobrescribe) y enlaza el bloque:
  // al crear lo inserta en el cursor del textarea; al editar desde la lectura reemplaza el bloque y hace PUT con la versión vista.
  async function guardarDiagrama(
    ctx: { editor: EditorDiagrama; titulo: string; anterior: string | null; enTexto: boolean; sesion: number },
    r: { fuente: string; svg: string },
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    if (!esSvg(r.svg)) return { ok: false, error: "El SVG exportado no es válido: no se guardó nada." };
    const nombres = nombresArchivos(ctx);
    const fuente = new File([r.fuente], nombres.fuente, { type: "application/octet-stream" });
    const svg = new File([r.svg], nombres.svg, { type: "image/svg+xml" });
    for (const a of [fuente, svg]) {
      const v = validarArchivo(a);
      if (!v.ok) return { ok: false, error: `El diagrama no se puede guardar: ${v.error}` };
    }
    if (ctx.enTexto && ctx.anterior !== null) {
      // Bloque dentro de una cita o lista, o con la fuente repetida: no se puede reemplazar, así que no se sube nada.
      const { diagramaReemplazable } = await import("../lib/hardware-md");
      const actual = !modoMarkdown && visual !== null ? visual.getMarkdown() : textarea.value;
      if (!diagramaReemplazable(actual, ctx.anterior)) return { ok: false, error: TEXTO_DIAGRAMA_NO_EDITABLE };
    }
    const datos = { editor: ctx.editor, fuente: crypto.randomUUID(), svg: crypto.randomUUID(), titulo: limpiarTitulo(ctx.titulo) };
    subidasActivas++;
    actualizarGuardar();
    let error = "";
    const fallo = (texto: string) => (error = texto);
    try {
      if (!(await subir(fuente, { id: datos.fuente, fallo })) || !(await subir(svg, { id: datos.svg, fallo }))) return { ok: false, error };
    } finally {
      subidasActivas--;
      actualizarGuardar();
    }
    if (ctx.enTexto) {
      if (ctx.sesion !== sesionEdicion) return { ok: false, error: "Se cerró o se reabrió el editor mientras se guardaba el diagrama. No se aplicó el cambio." };
      // Editor visual: el bloque nuevo entra en el cursor; si ya existía (segundo guardado o «Editar diagrama» de la tarjeta), se reemplaza.
      const enVisual = !modoMarkdown && visual !== null;
      const contenidoBuffer = () => (enVisual ? visual!.getMarkdown() : textarea.value);
      let res: { texto: string; cursor: number } | null;
      if (ctx.anterior === null) res = enVisual ? { texto: "", cursor: 0 } : insertarBloque(contenidoBuffer(), textarea.selectionStart, datos);
      else {
        // Segundo guardado sin cerrar el editor: reemplaza el bloque que se insertó antes, no lo duplica.
        const { reemplazarDiagrama } = await import("../lib/hardware-md");
        const t = reemplazarDiagrama(contenidoBuffer(), ctx.anterior, datos);
        res = t === null ? null : { texto: t, cursor: textarea.selectionStart };
      }
      if (res === null) return { ok: false, error: "El bloque del diagrama ya no está en la página. Revisa el texto antes de guardar." };
      if (enVisual) {
        if (ctx.anterior === null) visual!.insertarMarkdown(bloqueDiagrama(datos));
        else visual!.reemplazarTodo(res.texto);
      } else {
        textarea.value = res.texto;
        textarea.setSelectionRange(res.cursor, res.cursor);
        previaViva();
        actualizarSinGuardar();
      }
      ctx.anterior = datos.fuente; // referencia vigente para el siguiente guardado
      lblSubiendo.textContent = "Diagrama insertado. Guarda la página para publicarlo.";
      return { ok: true };
    }
    if (ctx.anterior === null) return { ok: false, error: TEXTO_CONFLICTO };
    if (!pagina) return { ok: false, error: TEXTO_CONFLICTO };
    const { reemplazarDiagrama } = await import("../lib/hardware-md");
    const nuevoMd = reemplazarDiagrama(pagina.md, ctx.anterior, datos);
    if (nuevoMd === null) return { ok: false, error: TEXTO_CONFLICTO };
    const res = await api("PUT", { cuerpo: { pagina: pagina.slug, md: nuevoMd, version: pagina.version } });
    if (res.status !== 200 || !res.json?.pagina) return { ok: false, error: resultadoGuardado(res.status, res).mensaje };
    indice = actualizarTituloIndice(indice, res.json.pagina);
    ctx.anterior = datos.fuente; // referencia vigente para el siguiente guardado
    fuenteNueva = datos.fuente;
    await pintarPagina(res.json.pagina);
    mostrarEstado("Diagrama guardado");
    if (historial.open) void cargarHistorial();
    return { ok: true };
  }

  async function abrirDiagrama(editor: EditorDiagrama, fuente: string | null, titulo: string, anterior: string | null, disparador: HTMLElement, enTexto = anterior === null) {
    const ctx = { editor, titulo, anterior, enTexto, sesion: sesionEdicion };
    try {
      const { abrirEditorDiagrama } = await import("./diagramas");
      await abrirEditorDiagrama({
        editor,
        fuente,
        titulo,
        proyecto,
        disciplina,
        disparador,
        alGuardar: (r) => guardarDiagrama(ctx, r),
        confirmarDescartar: () => preguntar(dlgDescartar),
      });
    } catch {
      mostrarError(mensajeError("red"));
    }
  }

  // «Editar diagrama»: desde la lectura reemplaza el bloque con un PUT; desde la tarjeta del editor visual lo reemplaza en el editor.
  async function editarDiagramaDeBoton(b: HTMLButtonElement, enEditor: boolean) {
    const fuenteId = b.dataset.fuente ?? "";
    const editor = b.dataset.editor === "drawio" ? "drawio" : "excalidraw";
    const titulo = b.closest("figure")?.querySelector("figcaption")?.textContent ?? "";
    mostrarError("");
    if (enEditor) {
      const { diagramaReemplazable } = await import("../lib/hardware-md");
      if (!visual || !diagramaReemplazable(visual.getMarkdown(), fuenteId)) {
        errorEditor(TEXTO_DIAGRAMA_NO_EDITABLE);
        return;
      }
    }
    const sesion = sesionEdicion;
    b.disabled = true;
    mostrarEstado("Descargando diagrama…");
    let texto: string | null = null;
    try {
      const r = await fetch(`/api/archivos/?${new URLSearchParams({ proyecto, id: fuenteId })}`, { credentials: "same-origin", cache: "no-store" });
      if (r.ok) texto = await r.text();
      else mostrarError(msg(r));
    } catch {
      mostrarError(msg(0));
    }
    b.disabled = false;
    mostrarEstado("");
    if (texto === null) return;
    if (enEditor && sesion !== sesionEdicion) return;
    fuenteNueva = "";
    await abrirDiagrama(editor, texto, titulo, fuenteId, b, enEditor);
    if (enEditor) {
      if (!document.activeElement || document.activeElement === document.body) enfocarActivo();
      return;
    }
    if (!document.activeElement || document.activeElement === document.body) {
      // Tras guardar, la página se repinta y el botón de origen ya no existe: se enfoca el del mismo diagrama (id de fuente nuevo).
      const botones = [...lectura.querySelectorAll<HTMLButtonElement>("button.hw-diagrama-editar")];
      (botones.find((x) => x.dataset.fuente === fuenteNueva || x.dataset.fuente === fuenteId) ?? botones[0] ?? btnEditar).focus();
    }
  }
  escuchar(lectura, "click", async (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("button.hw-diagrama-editar");
    if (!b || !editable || !pagina) return;
    if (document.documentElement.hasAttribute("data-vista-lector")) return;
    await editarDiagramaDeBoton(b, false);
  });
  // Delegación en la raíz del editor visual: las tarjetas las pinta CodeMirror y se recrean.
  escuchar(contVisual, "click", async (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("button.hw-diagrama-editar");
    if (!b || !editable || !pagina || !visual || guardando) return;
    e.preventDefault();
    await editarDiagramaDeBoton(b, true);
  });

  // Insertar un diagrama nuevo desde el editor de la página: elegir editor y título, dibujar y guardar.
  const formDiagramaNuevo = dlgDiagramaNuevo.querySelector<HTMLFormElement>("[data-hw-diag-form]")!;
  escuchar(btnInsertarDiagrama, "click", () => {
    if (guardando) return;
    formDiagramaNuevo.reset();
    dlgDiagramaNuevo.showModal();
    formDiagramaNuevo.querySelector<HTMLInputElement>("input[name=editor]:checked")?.focus();
  });
  escuchar(dlgDiagramaNuevo.querySelector("[data-hw-no]")!, "click", () => {
    dlgDiagramaNuevo.close();
    btnMenuInsertar.focus();
  });
  escuchar(formDiagramaNuevo, "submit", async (e) => {
    e.preventDefault();
    const editor = new FormData(formDiagramaNuevo).get("editor") === "drawio" ? "drawio" : "excalidraw";
    const titulo = limpiarTitulo(String(new FormData(formDiagramaNuevo).get("titulo") ?? ""));
    dlgDiagramaNuevo.close();
    await abrirDiagrama(editor, null, titulo, null, btnMenuInsertar);
  });

  // ---------- carga ----------
  function mostrarPanel(datos: PaginaIndice[] | null) {
    vista("panel");
    if (!panel) return;
    pintarPanelHardware(panel, proyecto, disciplina, datos);
    btnPanelInicializar.hidden = !editable || datos?.length !== 0;
    // Complemento del tablero: si no llega, el resto sigue igual.
    if (datos?.length) void api("GET", { query: { piezas: "1" } }).then((r) => r.status === 200 && pintarPiezas(panel, proyecto, disciplina, r.json?.piezas));
    else pintarPiezas(panel, proyecto, disciplina, null);
  }

  async function cargarIndice(): Promise<boolean> {
    const r = await api("GET");
    if (r.status !== 200 || !Array.isArray(r.json?.paginas)) {
      mostrarEstado("");
      if (esTablero()) {
        editable = false;
        indice = [];
        for (const el of soloEditor) el.hidden = true;
        pintarIndice();
        mostrarError("");
        mostrarPanel(null);
      } else mostrarError(msg(r));
      // Sin respuesta (página abierta desde la caché con el Worker caído): sin la sesión no hay cola; se reintenta sola.
      if (r.status === 0 || r.status >= 500) esperarSesionBorradores();
      return false;
    }
    indice = r.json.paginas;
    editable = r.json.editable === true;
    if (typeof r.json.yo === "string") usuarioSesion = r.json.yo;
    for (const el of soloEditor) el.hidden = !editable;
    sesionViva?.cancelar();
    sesionViva = null;
    // Límite: si la sesión llega por reintento, la página sigue como la dejó el fallo de carga (hay que recargar para
    // ver el índice); solo se arman los borradores y su cola.
    void prepararBorradores();
    return true;
  }

  // ---------- borradores sin conexión ----------
  // Autoguardado en este dispositivo (IndexedDB) y cola que sube lo guardado sin red. Sin IndexedDB o sin login, el
  // editor funciona como siempre.
  let usuarioSesion = "";
  let borradoresPreparados = false;
  // Mientras se decide si abrir la base (puede quedar esperando el aviso de la comprobación de usuario).
  let preparandoBorradores = false;
  let auto: ReturnType<typeof crearAutoguardado> | null = null;
  let almacenBorradores: Almacen | null = null;
  let colaViva: ReturnType<typeof conReintento> | null = null;
  let sesionViva: ReturnType<typeof esperarSesion> | null = null;
  // Los oyentes pasan por escuchar(): se quitan solos con la señal de la página.
  const conSenal = (el: EventTarget) => ({
    addEventListener: (tipo: string, fn: () => void) => escuchar(el, tipo, fn),
    removeEventListener: (tipo: string, fn: () => void) => el.removeEventListener(tipo, fn),
    get visibilityState() {
      return document.visibilityState;
    },
  });
  // La petición que trae `yo` falló por red: se reintenta con la espera de la cola, al volver la red y al volver la
  // pestaña; con sesión válida se arman la cola y su reintento como si hubiera cargado a la primera.
  function esperarSesionBorradores() {
    if (usuarioSesion || sesionViva || senal.aborted) return;
    sesionViva = esperarSesion({
      pedir: () => api("GET"),
      alSesion: (yo) => {
        usuarioSesion = yo;
        sesionViva = null;
        void prepararBorradores();
      },
      visible: () => document.visibilityState === "visible",
      senal,
      win: conSenal(window),
      doc: conSenal(document),
    });
    // La petición que acaba de fallar es la de cargarIndice: la primera espera (15 s) se arma ya.
    sesionViva.programar();
  }
  // Otra pestaña cerró la base (subió su versión o la borró): se deja de autoguardar y, si no fue un borrado, se pide
  // recargar. No se reabre sola.
  function alCerrarAlmacen({ borrada }: { borrada: boolean }) {
    sesionViva?.cancelar();
    sesionViva = null;
    almacenBorradores = null;
    colaViva?.cancelar();
    void auto?.terminar({ borrar: false });
    auto = null;
    avisar(avisoBorradores, mensajeCierreAlmacen({ borrada }));
  }
  // Cuenta los borradores de esta disciplina y pinta el contador. Nunca lanza.
  async function refrescarBorradores() {
    try {
      const almacen = almacenBorradores;
      if (!almacen) return;
      const lista = await borradoresDe(almacen, usuarioSesion);
      if (almacen !== almacenBorradores) return;
      pintarContador(contadorBorradores, resumenBorradores(lista, { usuario: usuarioSesion, proyecto, disciplina }));
    } catch {
      // el contador se queda como estaba
    }
  }
  async function terminarSesion(borrar: boolean) {
    try {
      await auto?.terminar({ borrar });
      void colaViva?.ejecutar();
    } finally {
      void refrescarBorradores();
    }
  }
  async function prepararBorradores() {
    if (borradoresPreparados || preparandoBorradores || !usuarioSesion || senal.aborted) return;
    preparandoBorradores = true;
    let idb: IDBFactory | undefined;
    try {
      idb = globalThis.indexedDB;
    } catch {
      idb = undefined;
    }
    // En un login nuevo, comprobarUsuario (Base) borra la base del usuario anterior: se espera a que termine para no abrir
    // un almacén que ese borrado cerraría. Solo se abre con el marcador del usuario de la sesión o sin localStorage; con
    // «no-comprobado» se reintenta una vez al acabar la comprobación y, si tampoco, la base queda sin abrir.
    let resultado: ResultadoApertura<Almacen>;
    try {
      resultado = await abrirTrasComprobar({
        esperar: (maxMs) => esperarUsuarioComprobado(usuarioSesion, { almacen: () => localStorage, doc: document, maxMs }),
        abrir: () => abrirAlmacen(idb, { alCerrar: alCerrarAlmacen }),
        senal,
        doc: document,
      });
    } finally {
      preparandoBorradores = false;
    }
    if (!resultado.intentado) return;
    borradoresPreparados = true;
    const almacen = resultado.almacen;
    if (!almacen || senal.aborted) return;
    almacenBorradores = almacen;
    // Si la página se reemplaza (señal abortada), el siguiente tick guarda lo último y cierra la sesión sin borrarla.
    const tick = (fn: () => void) => () => {
      if (!senal.aborted) return fn();
      void auto?.guardarYa();
      void auto?.terminar({ borrar: false });
    };
    auto = crearAutoguardado({
      almacen,
      usuario: usuarioSesion,
      proyecto,
      disciplina,
      locks: navigator.locks,
      intervalo: { iniciar: (fn, ms) => setInterval(tick(fn), ms), parar: (h) => clearInterval(h as ReturnType<typeof setInterval>) },
    });
    const cola = crearCola({
      almacen,
      usuario: usuarioSesion,
      fetch: (url, init) => fetch(url, init),
      enLinea: () => navigator.onLine !== false,
      excluir: () => auto?.ids() ?? [],
      locks: navigator.locks,
    });
    // Tras cada ejecución: su aviso (si tiene algo que decir) y el contador.
    const colaConAviso = {
      async ejecutar() {
        const r = await cola.ejecutar();
        const texto = avisoCola(r);
        if (texto && almacenBorradores) avisar(avisoBorradores, texto);
        void refrescarBorradores();
        return r;
      },
    };
    colaViva = conReintento(colaConAviso, { visible: () => document.visibilityState === "visible", senal });
    void refrescarBorradores();
    void colaViva.ejecutar();
    conectarCola(conSenal(window), conSenal(document), colaViva);
    if (editando) {
      iniciarBorrador();
      void ofrecerBorrador();
    }
  }
  function iniciarBorrador(p: PaginaHw | null = pagina) {
    if (!auto || !p) return;
    auto.iniciar({ pagina: p.slug, version: p.version, base: p.md, leer: contenidoBorrador, leerTitulo: tituloPendiente });
  }
  // Al perder la red o al salir de la página, lo escrito se guarda al momento sin esperar al intervalo.
  escuchar(globalThis, "offline", () => {
    void auto?.guardarYa();
    limpiarAvisoReconexion();
  });
  escuchar(globalThis, "pagehide", () => void auto?.guardarYa());

  // ---------- borradores: oferta al reabrir ----------
  function ocultarOferta() {
    ofertaActual = null;
    oferta.hidden = true;
    pintarTexto(ofertaTexto, "");
  }
  // Al abrir el editor: si hay un borrador de esta página (sin guardar, que no se pudo enviar o en conflicto), se ofrece.
  async function ofrecerBorrador() {
    ocultarOferta();
    const almacen = almacenBorradores;
    if (!auto || !almacen || !pagina || !editando) return;
    const sesion = sesionEdicion;
    const lista = await borradoresDe(almacen, usuarioSesion);
    if (sesion !== sesionEdicion || !editando || !pagina || !auto) return;
    // Con cambios o con algo de la sesión en cola o en conflicto no se ofrece: «Recuperar» los pisaría.
    if (!puedeOfrecer({ hayCambios: hayCambios(), congelados: auto.congelados() })) return;
    const b = borradorParaOfrecer(lista, { usuario: usuarioSesion, proyecto, disciplina, pagina: pagina.slug, excluir: auto.ids(), mdActual: pagina.md, tituloActual: pagina.titulo });
    if (!b) return;
    ofertaActual = b;
    btnOfertaRecuperar.textContent = textoBotonOferta(b);
    pintarTexto(ofertaTexto, textoOferta(b));
    oferta.hidden = false;
  }
  // Pone un Markdown recuperado en el editor activo. La base sigue siendo la página: quedan cambios sin guardar.
  function ponerEnEditor(md: string) {
    if (!modoMarkdown && !visual) {
      // El editor visual aún carga: se cancela y se sigue en Markdown con el texto recuperado.
      generacionEditor++;
      modoMarkdown = true;
      textarea.value = md;
      mostrarModo();
    } else if (modoMarkdown) {
      textarea.value = md;
      previaViva();
    } else visual!.reemplazarTodo(md);
    actualizarSinGuardar();
  }
  escuchar(btnOfertaRecuperar, "click", async () => {
    const b = ofertaActual;
    if (!b || !pagina || !editando || guardando) return;
    ocultarOferta();
    // Con cambios o con algo en cola o en conflicto, recuperar pisaría lo de la sesión: no se hace nada.
    if (!puedeOfrecer({ hayCambios: hayCambios(), congelados: auto ? auto.congelados() : [] })) return;
    if (accionRecuperar(b, pagina.version) === "editar" && auto) {
      const p = pagina;
      const sesion = sesionEdicion;
      // Lo de la sesión actual queda guardado antes de retomar el borrador (y sus congelados se heredan).
      await auto.guardarYa();
      if (!auto || pagina !== p || sesion !== sesionEdicion || !editando || guardando) return;
      auto.iniciar({ pagina: p.slug, version: p.version, base: p.md, leer: contenidoBorrador, leerTitulo: tituloPendiente, desde: b });
      ponerTitulo(p.titulo, b.titulo);
      ponerEnEditor(b.md);
      enfocarActivo();
    } else void abrirConflicto(b);
  });
  escuchar(btnOfertaDescartar, "click", async () => {
    const b = ofertaActual;
    if (!b) return;
    ocultarOferta();
    enfocarActivo();
    await descartarBorrador(almacenBorradores, b.id, usuarioSesion);
    void refrescarBorradores();
  });

  // ---------- borradores: conflicto (comparar y elegir) ----------
  // Nada se publica sin que la persona elija. «Usar la mía» envía su texto sobre la versión del servidor que acaba de
  // ver; «Usar la del servidor» borra el borrador; «Decidir después» o Escape cierran sin cambiar nada.
  let conflicto: { b: Borrador; version: number; servidor: PaginaHw | null } | null = null;
  let conflictoOcupado = false;
  function ocuparConflicto(v: boolean) {
    conflictoOcupado = v;
    // El foco pasa a la nota antes de deshabilitar los botones: el lector de pantalla no lo pierde.
    if (v && dlgConflicto.open) conflictoNota.focus();
    btnUsarMia.disabled = v || !conflicto?.version;
    btnUsarServidor.disabled = v;
    btnConflictoNo.disabled = v;
  }
  function pintarDiferenciasConflicto(b: Borrador, servidor: PaginaHw | null) {
    conflictoDif.hidden = !servidor;
    conflictoDif.replaceChildren();
    if (!servidor) return;
    pintarDiferencias(conflictoDif, compararVersiones(servidor, { titulo: b.titulo?.trim() ?? servidor.titulo, md: b.md }), { antes: "la del servidor", despues: "la tuya" });
  }
  async function cargarServidorConflicto(): Promise<boolean> {
    const c = conflicto;
    if (!c) return false;
    ocuparConflicto(true);
    pintarComparacion({ mia: conflictoMia, servidor: conflictoServidor }, c.b.md, MENSAJE_CARGANDO_SERVIDOR);
    const r = await api("GET", { query: { pagina: c.b.pagina } });
    if (conflicto !== c) return false;
    const p = r.status === 200 ? (r.json?.pagina as PaginaHw | undefined) : undefined;
    if (!p || typeof p.md !== "string" || !Number.isInteger(p.version) || p.version < 1) {
      c.version = 0;
      c.servidor = null;
      pintarDiferenciasConflicto(c.b, null);
      pintarComparacion({ mia: conflictoMia, servidor: conflictoServidor }, c.b.md, MENSAJE_SERVIDOR_NO_CARGO);
      ocuparConflicto(false);
      pintarTexto(conflictoError, msg(r));
      return false;
    }
    c.version = p.version;
    c.servidor = p;
    pintarComparacion({ mia: conflictoMia, servidor: conflictoServidor }, c.b.md, p.md);
    pintarDiferenciasConflicto(c.b, p);
    ocuparConflicto(false);
    return true;
  }
  async function abrirConflicto(b: Borrador) {
    conflicto = { b, version: 0, servidor: null };
    pintarTexto(conflictoError, "");
    pintarTexto(conflictoNota, b.estado === "conflicto" ? MENSAJE_CONFLICTO : "La página cambió desde tu borrador. Compara las dos versiones y elige cuál se queda.");
    pintarDiferenciasConflicto(b, null);
    pintarComparacion({ mia: conflictoMia, servidor: conflictoServidor }, b.md, MENSAJE_CARGANDO_SERVIDOR);
    try {
      if (!dlgConflicto.open) dlgConflicto.showModal();
    } catch {
      conflicto = null;
      return;
    }
    await cargarServidorConflicto();
  }
  // Cierra el diálogo y el editor (si sigue abierto) tras una elección que termina la sesión.
  async function cerrarConflictoYEditor() {
    conflicto = null;
    if (dlgConflicto.open) dlgConflicto.close();
    if (editando) cerrarEditor();
  }
  // Aplica lo que decidió efectoConflicto: solo el conflicto de esta sesión la termina y cierra el editor; el de la
  // oferta al reabrir cierra el diálogo y deja el editor y lo escrito como están.
  async function aplicarEfectoConflicto(ef: ReturnType<typeof efectoConflicto>) {
    if (ef.terminar === "borrar") await terminarSesion(true);
    else if (ef.terminar === "conservar") await terminarSesion(false);
    if (ef.cerrarEditor) await cerrarConflictoYEditor();
    else if (ef.cerrarDialogo) {
      conflicto = null;
      if (dlgConflicto.open) dlgConflicto.close();
    }
  }
  async function aplicarPaginaServidor(p: unknown) {
    const nueva = p as PaginaHw | null;
    if (nueva && typeof nueva.md === "string" && nueva.slug === pagina?.slug) {
      indice = actualizarTituloIndice(indice, nueva);
      await pintarPagina(nueva);
    } else await mostrar();
  }
  // Tras «Usar la mía» desde la oferta sobre la página abierta y sin cambios, lleva el editor a la versión publicada.
  async function rebasarEditor(nueva: PaginaHw) {
    indice = actualizarTituloIndice(indice, nueva);
    baseMd = nueva.md;
    origen = nueva.md;
    inicialEditor = nueva.md;
    textarea.value = nueva.md;
    ponerTitulo(nueva.titulo);
    if (!modoMarkdown && visual) {
      visual.reemplazarTodo(nueva.md);
      tomarReferenciaVisual(visual, nueva.md, fijarReferencia, actualizarSinGuardar);
    } else if (!modoMarkdown) {
      await montarVisual(nueva.md, ++generacionEditor);
    } else {
      previaViva();
      actualizarSinGuardar();
    }
    if (editando) auto?.iniciar({ pagina: nueva.slug, version: nueva.version, base: nueva.md, leer: contenidoBorrador, leerTitulo: tituloPendiente });
    await pintarPagina(nueva);
    if (editando) enfocarActivo();
  }
  // Otra pestaña escribió en el borrador que se está comparando: se muestra lo que dice ahora antes de elegir.
  async function recompararBorrador(c: NonNullable<typeof conflicto>) {
    const b = await almacenBorradores?.leer(c.b.id).catch(() => null);
    if (conflicto !== c) return;
    if (b) {
      c.b = b;
      if (await cargarServidorConflicto()) pintarTexto(conflictoError, MENSAJE_BORRADOR_CAMBIO);
      return;
    }
    ocuparConflicto(false);
    pintarTexto(conflictoError, "Este borrador ya no existe. Cierra para continuar.");
  }
  escuchar(btnUsarMia, "click", async () => {
    const c = conflicto;
    if (!c || conflictoOcupado || !c.version) return;
    pintarTexto(conflictoError, "");
    ocuparConflicto(true);
    const r: ResultadoConflicto = await resolverConflicto({
      almacen: almacenBorradores,
      usuario: usuarioSesion,
      id: c.b.id,
      eleccion: "mia",
      versionServidor: c.version,
      visto: c.b,
      fetch: (url, init) => fetch(url, init),
      enLinea: () => navigator.onLine !== false,
    });
    // El resultado se aplica aunque el diálogo se haya cerrado mientras tanto: un envío nunca se descarta.
    const ef = efectoConflicto({ id: c.b.id, idsSesion: auto?.ids() ?? [], resultado: r });
    void refrescarBorradores();
    if (r.tipo === "enviado") {
      await aplicarEfectoConflicto(ef);
      const accion = trasUsarMia({ efecto: ef, resultado: r, slugActual: pagina?.slug, editando, hayCambios: hayCambios() });
      if (accion === "rebasar") {
        await rebasarEditor(r.pagina as PaginaHw);
        avisar(avisoBorradores, MENSAJE_BORRADOR_PUBLICADO_EDITOR);
      } else if (accion === "repintar") {
        await aplicarPaginaServidor(r.pagina);
        if (ef.cerrarEditor) mostrarEstado("Guardado");
        else avisar(avisoBorradores, MENSAJE_BORRADOR_PUBLICADO_LECTURA);
      } else {
        if (ef.cerrarEditor) {
          await aplicarPaginaServidor(r.pagina);
          mostrarEstado("Guardado");
        } else avisar(avisoBorradores, MENSAJE_BORRADOR_PUBLICADO);
      }
      if (historial.open) void cargarHistorial();
    } else if (r.tipo === "en-cola") {
      await aplicarEfectoConflicto(ef);
      avisar(avisoBorradores, MENSAJE_EN_COLA);
    } else if (conflicto !== c) {
      // El diálogo ya se cerró: no hay dónde pintar el error; el borrador queda como lo dejó resolverConflicto.
    } else if (r.tipo === "cambio") {
      await recompararBorrador(c);
    } else if (r.tipo === "conflicto") {
      c.b = { ...c.b, estado: "conflicto" };
      if (await cargarServidorConflicto()) pintarTexto(conflictoError, MENSAJE_CONFLICTO);
    } else {
      ocuparConflicto(false);
      if (r.tipo === "sesion") pintarTexto(conflictoError, MENSAJE_SESION);
      else if (r.tipo === "bloqueado") pintarTexto(conflictoError, textoMotivo(r.motivo));
      else pintarTexto(conflictoError, "No se pudo usar tu versión. Cierra y vuelve a intentarlo.");
    }
  });
  escuchar(btnUsarServidor, "click", async () => {
    const c = conflicto;
    if (!c || conflictoOcupado) return;
    pintarTexto(conflictoError, "");
    ocuparConflicto(true);
    const r = await resolverConflicto({ almacen: almacenBorradores, usuario: usuarioSesion, id: c.b.id, eleccion: "servidor", visto: c.b });
    // El resultado se aplica aunque el diálogo se haya cerrado mientras tanto.
    const ef = efectoConflicto({ id: c.b.id, idsSesion: auto?.ids() ?? [], resultado: r });
    if (r.tipo !== "descartado") {
      if (r.tipo === "cambio") await recompararBorrador(c);
      else if (conflicto === c) {
        ocuparConflicto(false);
        pintarTexto(conflictoError, "No se pudo borrar tu borrador. Cierra y vuelve a intentarlo.");
      }
      return;
    }
    const servidor = c.servidor;
    await aplicarEfectoConflicto(ef);
    void refrescarBorradores();
    if (ef.cerrarEditor) await aplicarPaginaServidor(servidor);
  });
  escuchar(btnConflictoNo, "click", () => {
    if (!conflictoOcupado) dlgConflicto.close();
  });
  // Escape equivale a «Decidir después», salvo con una petición en curso.
  escuchar(dlgConflicto, "cancel", (e: Event) => {
    if (conflictoOcupado) e.preventDefault();
  });
  escuchar(dlgConflicto, "close", () => {
    conflicto = null;
    ocuparConflicto(false);
    if (editando) enfocarActivo();
  });

  async function mostrar() {
    mostrarError("");
    pagina = null;
    insigniaAuditoria.hidden = true;
    cambioAuditoria.hidden = true;
    historial.open = false;
    historial.hidden = true;
    pintarMetadatos(null);
    if (esTablero()) {
      pintarIndice();
      mostrarEstado("");
      mostrarPanel(indice);
      return;
    }
    if (!indice.length && !tienePanel) {
      pintarIndice();
      mostrarEstado("");
      vista("vacio");
      $("[data-hw-vacio-texto]").textContent = `Todavía no hay páginas en ${etiqueta}`;
      btnInicializar.hidden = !editable;
      return;
    }
    const slug = paginaActual(location.search, indice);
    pintarIndice();
    if (!slug) {
      mostrarEstado("");
      enlacePrimera.href = primera();
      enlacePrimera.hidden = !indice.length;
      vista("no-encontrada");
      return;
    }
    mostrarEstado("Cargando página…");
    const r = await api("GET", { query: { pagina: slug } });
    if (r.status !== 200 || !r.json?.pagina) {
      mostrarEstado("");
      if (r.status === 404) {
        enlacePrimera.href = primera();
        enlacePrimera.hidden = !indice.length;
        vista("no-encontrada");
      } else {
        vista("ninguna");
        mostrarError(msg(r));
      }
      return;
    }
    editable = r.json.editable === true;
    for (const el of soloEditor) el.hidden = !editable;
    pintarIndice();
    vista("pagina");
    mostrarEstado("");
    auditoriaPagina = r.json.auditoria;
    pintarAuditoria(r.json.auditoria?.estado);
    const abierta = rutaParaMarcar(location.pathname, location.search);
    if ((await pintarPagina(r.json.pagina)) && abierta) {
      conCuenta(document, almacenSeguro(() => localStorage), (alm) => marcarLeida(alm, abierta.proyecto, abierta.ruta));
    }
    pintarUsadoPor(r.json.pagina.slug);
    historial.hidden = false;
    const url = new URL(location.href);
    if (tienePanel && url.searchParams.get("editar") === "1") {
      // La URL expresa una preferencia de vista, nunca un permiso de edición.
      url.searchParams.delete("editar");
      history.replaceState(history.state, "", url);
      abrirEditor();
    }
    await activarComentarios(r.json.pagina.slug);
  }

  async function activarComentarios(slug: string) {
    if (comentariosListos) return;
    const seccion = document.querySelector<HTMLElement>("section.comentarios");
    const caja = document.querySelector<HTMLElement>("[data-hw-comentarios]");
    if (!seccion || !caja) return;
    // La clave se fija antes de cargar el script de comentarios: él lee data-pagina al iniciar.
    seccion.dataset.pagina = clavePagina(proyecto, disciplina, slug);
    caja.hidden = false;
    comentariosListos = true;
    try {
      await import("./comentarios");
    } catch {
      caja.hidden = true;
    }
  }

  // ---------- vacío: inicializar ----------
  async function inicializar() {
    if (!puedeEscribir() || btnInicializar.disabled) return;
    btnInicializar.disabled = true;
    if (btnPanelInicializar) btnPanelInicializar.disabled = true;
    mostrarError("");
    mostrarEstado("Creando páginas desde la plantilla…");
    const r = await api("POST", { cuerpo: { accion: "inicializar" } });
    btnInicializar.disabled = false;
    if (btnPanelInicializar) btnPanelInicializar.disabled = false;
    if (r.status !== 200 && r.status !== 201) {
      mostrarEstado("");
      mostrarError(msg(r));
      return;
    }
    if (await cargarIndice()) {
      history.replaceState(null, "", `/${proyecto}/${disciplina}/`);
      await mostrar();
    }
  }
  escuchar(btnInicializar, "click", inicializar);
  if (btnPanelInicializar) escuchar(btnPanelInicializar, "click", inicializar);

  // ---------- diálogos ----------
  // Siempre se resuelve: con clic, con Escape/cierre, si el diálogo no puede abrirse o si la página se limpia.
  function preguntar(dlg: HTMLDialogElement): Promise<boolean> {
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

  // ---------- editor ----------
  const hayCambios = () => debeAvisarSalida({ editando, actual: contenidoActivo(), base: baseMd }) || (editando && tituloPendiente() !== undefined);
  escuchar(inputTitulo, "input", () => {
    inputTitulo.removeAttribute("aria-invalid");
    actualizarSinGuardar();
  });
  escuchar(inputTitulo, "change", sincronizarEncabezado);
  // Intro pasa al texto: no guarda ni cierra el editor sin querer.
  escuchar(inputTitulo, "keydown", (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    sincronizarEncabezado();
    enfocarActivo();
  });
  escuchar(window, "online", () => {
    const mensaje = avisoAlReconectar({ editando, hayCambios: hayCambios(), congelados: auto ? auto.congelados() : [] });
    if (mensaje) avisar(avisoBorradores, mensaje);
  });

  // Escritorio: los dos paneles lado a lado (las pestañas se ocultan por CSS y nada lleva hidden). Móvil: pestañas.
  const mqLado = window.matchMedia(MEDIA_LADO_A_LADO);
  let modoActual: "escribir" | "previa" = "escribir";
  function modoEditor(modo: "escribir" | "previa") {
    modoActual = modo;
    for (const t of pestanas) {
      const activa = t.dataset.hwTab === modo;
      t.setAttribute("aria-selected", String(activa));
      t.tabIndex = activa ? 0 : -1;
    }
    const lado = mqLado.matches;
    panelEscribir.hidden = !lado && modo !== "escribir";
    btnMenuInsertar.hidden = !lado && modo !== "escribir";
    btnInsertarDiagrama.hidden = !lado && modo !== "escribir";
    btnInsertarPdf.hidden = !lado && modo !== "escribir";
    btnInsertarBom.hidden = !lado && modo !== "escribir";
    btnInsertarKicad.hidden = !lado && modo !== "escribir";
    btnInsertarModelo.hidden = !lado && modo !== "escribir";
    previa.hidden = !lado && modo !== "previa";
  }

  const previaVisible = () => editando && modoMarkdown && (mqLado.matches || modoActual === "previa");
  // Vista previa en vivo: se repinta al escribir, con debounce, con el mismo renderizador de la lectura.
  const previaViva = crearDebounce(() => {
    if (previaVisible()) void pintarMd(previa, textarea.value, pagina?.titulo);
  }, DEBOUNCE_PREVIA_MS);
  escuchar(textarea, "input", () => {
    previaViva();
    actualizarSinGuardar();
  });
  // Al cruzar el umbral se pasa de un modo al otro sin tocar el texto; el foco se conserva si su panel sigue visible.
  escuchar(mqLado, "change", () => {
    if (!editando || !modoMarkdown) return;
    const foco = document.activeElement;
    modoEditor(modoActual);
    if (previaVisible()) void pintarMd(previa, textarea.value, pagina?.titulo);
    if (foco === textarea || foco === previa) (previa.hidden && foco === previa ? textarea : (foco as HTMLElement)).focus();
  });

  // La hoja usa el borrador activo y el mismo renderizador sanitizado de la lectura.
  // No cambia el texto, marca una página como leída ni llama a guardar.
  const comprobarHoja = form.querySelector<HTMLButtonElement>("[data-hw-vista-hoja]");
  const hoja = form.querySelector<HTMLDialogElement>("[data-hw-dialogo-hoja]");
  const cerrarHoja = hoja?.querySelector<HTMLButtonElement>("[data-hw-cerrar-hoja]");
  const hojaContenido = hoja?.querySelector<HTMLElement>("[data-hw-hoja-contenido]");
  if (comprobarHoja && hoja && cerrarHoja && hojaContenido) {
    escuchar(comprobarHoja, "click", () => {
      if (!editando || hoja.open) return;
      hojaContenido.textContent = "Cargando vista de lectura…";
      hoja.showModal();
      cerrarHoja.focus();
      void pintarMd(hojaContenido, contenidoBorrador(), tituloValido(inputTitulo.value) ?? pagina?.titulo);
    });
    escuchar(cerrarHoja, "click", () => hoja.close());
    escuchar(hoja, "close", () => { if (editando) comprobarHoja.focus(); });
  }

  async function mostrarPrevia() {
    modoEditor("previa");
    errorEditor("");
    await pintarMd(previa, textarea.value, pagina?.titulo);
  }

  // Muestra el modo activo: el editor visual, o el textarea con sus pestañas y su vista previa (solo en modo Markdown).
  function mostrarModo() {
    contVisual.hidden = modoMarkdown;
    // «Atajos» y su lista solo existen en modo visual; la lista se ve si «Atajos» está expandido.
    btnAtajos.hidden = modoMarkdown;
    if (modoMarkdown) ayudaVisual.hidden = true;
    else ayudaVisual.hidden = btnAtajos.getAttribute("aria-expanded") !== "true";
    pestanasCaja.hidden = !modoMarkdown;
    cuerpoEditor.hidden = !modoMarkdown;
    btnModoMarkdown.setAttribute("aria-pressed", String(modoMarkdown));
    if (modoMarkdown) {
      modoEditor("escribir");
      if (mqLado.matches) void pintarMd(previa, textarea.value, pagina?.titulo);
    } else {
      for (const x of [btnMenuInsertar, btnInsertarDiagrama, btnInsertarPdf, btnInsertarBom, btnInsertarKicad, btnInsertarModelo]) x.hidden = false;
      previaViva.cancelar();
    }
    actualizarSinGuardar();
  }

  function fijarReferencia(ref: { origen: string; inicialEditor: string }) {
    origen = ref.origen;
    inicialEditor = ref.inicialEditor;
  }

  // Monta el editor visual con `md`. Si el chunk no carga, se queda el modo Markdown con un aviso.
  async function montarVisual(md: string, generacion: number) {
    cargandoVisual = true;
    generacionCarga = generacion;
    anuncioCarga.textContent = MENSAJE_CARGANDO_EDITOR;
    indicadorCarga.textContent = MENSAJE_CARGANDO_EDITOR;
    indicadorCarga.hidden = false;
    contVisual.setAttribute("aria-busy", "true");
    actualizarGuardar();
    try {
      const [mod, { html }] = await Promise.all([import("./editor-visual"), cargarRender()]);
      if (generacion !== generacionEditor) return;
      const montado = await mod.montarCrepe(contVisual, md, {
        alCambiar: () => actualizarSinGuardar(),
        renderizarBloque: (lenguaje, contenido) => mod.vistaBloque(html, lenguaje, contenido, { editable }),
        // El menú «/» usa las mismas acciones que el botón «Insertar».
        insertar: (id) => menuInsertarEl.querySelector<HTMLButtonElement>(selectorInsercion(id))?.click(),
        editarPieza,
      });
      if (generacion !== generacionEditor) {
        void montado.destruir();
        return;
      }
      modVisual = mod;
      visual = montado;
    } catch {
      if (generacion !== generacionEditor) return;
      cargaRender = null;
      modoMarkdown = true;
      mostrarModo();
      errorEditor(MENSAJE_FALLO_VISUAL);
      textarea.focus();
      return;
    } finally {
      // Si ya empezó otra generación, ella es la dueña del estado de carga.
      if (generacionCarga === generacion) {
        cargandoVisual = false;
        indicadorCarga.hidden = true;
        anuncioCarga.textContent = "";
        contVisual.removeAttribute("aria-busy");
        actualizarGuardar();
      }
    }
    tomarReferenciaVisual(visual, md, fijarReferencia, actualizarSinGuardar);
    visual.setSoloLectura(guardando);
    visual.enfocar();
  }

  function destruirVisual() {
    generacionEditor++;
    const v = visual;
    visual = null;
    void v?.destruir().catch(() => {});
    contVisual.replaceChildren();
  }

  function entrarVistaLector() {
    if (editando) return;
    document.documentElement.setAttribute("data-vista-lector", "");
    btnVerLector.setAttribute("aria-pressed", "true");
    btnSalirLector.focus();
  }
  function salirVistaLector() {
    document.documentElement.removeAttribute("data-vista-lector");
    btnVerLector.setAttribute("aria-pressed", "false");
    btnVerLector.focus();
  }
  escuchar(btnVerLector, "click", entrarVistaLector);
  escuchar(btnVerLector, "click", () => {
    if (organizando && document.documentElement.hasAttribute("data-vista-lector")) pintarIndice();
  });
  escuchar(btnSalirLector, "click", salirVistaLector);
  escuchar(document, "keydown", (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey || e.defaultPrevented) return;
    if (!document.documentElement.hasAttribute("data-vista-lector")) return;
    if (document.querySelector("dialog[open]")) return;
    salirVistaLector();
  });

  function abrirEditor() {
    if (document.documentElement.hasAttribute("data-vista-lector")) return;
    if (guardando) return;
    if (!pagina || !editable) return;
    editando = true;
    document.documentElement.setAttribute("data-hw-editando", "");
    sesionEdicion++;
    corteEdicion = new AbortController();
    baseMd = pagina.md;
    origen = pagina.md;
    inicialEditor = pagina.md;
    textarea.value = pagina.md;
    ponerTitulo(pagina.titulo);
    modoMarkdown = false;
    errorEditor("");
    lectura.hidden = true;
    secUsado.hidden = true;
    form.hidden = false;
    for (const el of soloEditor) if (el.closest("[data-hw-pagina]")) el.hidden = true;
    mostrarModo();
    void montarVisual(pagina.md, ++generacionEditor);
    iniciarBorrador();
    void ofrecerBorrador();
  }

  async function cambiarModo() {
    if (!editando || guardando) return;
    errorEditor("");
    if (!modoMarkdown) {
      // Visual → Markdown: el textarea recibe lo que se guardaría; sin tocar nada es el original.
      if (!visual) return;
      textarea.value = modVisual!.markdownParaGuardar({ actual: visual.getMarkdown(), inicialEditor, origen });
      modoMarkdown = true;
      mostrarModo();
      textarea.focus();
    } else {
      // Markdown → visual: se carga lo escrito y se toma una referencia nueva.
      if (!visual && subidasActivas > 0) {
        errorEditor(AVISO_SUBIDAS);
        return;
      }
      const md = textarea.value;
      modoMarkdown = false;
      mostrarModo();
      if (visual) {
        visual.reemplazarTodo(md);
        tomarReferenciaVisual(visual, md, fijarReferencia, actualizarSinGuardar);
        visual.enfocar();
      } else void montarVisual(md, ++generacionEditor);
    }
  }
  escuchar(btnModoMarkdown, "click", () => void cambiarModo());

  function cerrarEditor() {
    if (hoja?.open) hoja.close();
    sesionEdicion++;
    corteEdicion.abort();
    fila.olvidar();
    pintarFallos();
    lblSubiendo.textContent = "";
    previaViva.cancelar();
    destruirVisual();
    editando = false;
    document.documentElement.removeAttribute("data-hw-editando");
    actualizarSinGuardar();
    form.hidden = true;
    lectura.hidden = false;
    if (pagina) pintarUsadoPor(pagina.slug);
    previa.textContent = "";
    errorEditor("");
    limpiarAvisoReconexion();
    for (const el of soloEditor) el.hidden = !editable;
    btnEditar.focus();
  }

  // Si la sesión tiene algo en cola o en conflicto, «Descartar» siempre pregunta con ese aviso (aunque no haya cambios).
  const avisoAlDescartar = () => avisoDescartar(auto ? auto.congelados() : []);
  const textoAlDescartar = (aviso: string) => pintarTexto(textoDescartar, aviso || TEXTO_DESCARTAR);

  escuchar(btnEditar, "click", abrirEditor);
  escuchar(btnCancelar, "click", async () => {
    if (guardando) return;
    mostrarEstado("");
    const aviso = avisoAlDescartar();
    textoAlDescartar(aviso);
    if ((aviso || hayCambios()) && !(await preguntar(dlgDescartar))) {
      enfocarActivo();
      return;
    }
    if (guardando) return;
    void terminarSesion(true); // «Descartar» o cancelar sin cambios
    ocultarOferta();
    cerrarEditor();
  });

  for (const t of pestanas) {
    escuchar(t, "click", () => (t.dataset.hwTab === "previa" ? void mostrarPrevia() : (modoEditor("escribir"), textarea.focus())));
    escuchar(t, "keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      const otra = pestanas.find((x) => x !== t)!;
      otra.focus();
      otra.click();
    });
  }

  // salir: true (botón Guardar) cierra el editor; salir: false (Ctrl/Cmd+S) lo deja abierto con texto, cursor y foco.
  async function guardar({ salir }: { salir: boolean }) {
    if (cargandoVisual) return;
    if (!pagina || !editando) return;
    errorEditor("");
    if (subidasActivas > 0) {
      actualizarGuardar(true);
      return;
    }
    const titulo = tituloPendiente();
    if (titulo !== undefined && tituloValido(titulo) === null) {
      errorEditor(MENSAJE_TITULO);
      inputTitulo.setAttribute("aria-invalid", "true");
      inputTitulo.focus();
      return;
    }
    sincronizarEncabezado();
    const enTitulo = document.activeElement === inputTitulo;
    let serializado = ""; // lo que se envía en el PUT, para tomarlo como referencia tras guardar
    const inicio = textarea.selectionStart;
    const fin = textarea.selectionEnd;
    const scroll = textarea.scrollTop;
    const envio = cerrojo.intentar(async () => {
      const actual = pagina!;
      const actualVisual = !modoMarkdown && visual && modVisual ? visual.getMarkdown() : null;
      const md = actualVisual !== null ? modVisual!.markdownParaGuardar({ actual: actualVisual, inicialEditor, origen }) : contenidoActivo();
      serializado = actualVisual ?? "";
      mostrarEstado("Guardando…");
      guardando = true;
      actualizarGuardar();
      // Con el usuario de la sesión (si se conoce): si en otra pestaña se entró con otra cuenta, el servidor no escribe.
      // cuerpoGuardar decide si manda el usuario.
      const r = await api("PUT", { cuerpo: cuerpoGuardar({ pagina: actual.slug, md, version: actual.version, usuario: usuarioSesion, titulo: titulo === undefined ? undefined : tituloValido(titulo) }) });
      guardando = false;
      actualizarGuardar();
      return r;
    });
    if (!envio) return;
    const r = await envio;
    if (r.status !== 200 || !r.json?.pagina) {
      // Con 409 (u otro error) el editor del modo activo conserva lo escrito.
      mostrarEstado("");
      // Sin red o con el tiempo agotado: queda en cola en este dispositivo y se sube solo al volver la red.
      const enCola = r.status === 0 && auto ? await auto.marcarPendiente() : false;
      if (enCola) ocultarOferta();
      const aviso = avisoTrasGuardar({ status: r.status, json: r.json, enCola });
      if (aviso.tipo === "cola") {
        errorEditor(aviso.mensaje);
        void refrescarBorradores();
      } else if (aviso.tipo === "conflicto") {
        // 409 de versión: lo escrito queda en conflicto y se abre al momento la comparación con la página actual.
        const congelado = auto && (await auto.marcarConflicto(r.json?.version)) ? auto.congelados().filter((c) => c.estado === "conflicto").pop() : undefined;
        if (congelado) ocultarOferta();
        void refrescarBorradores();
        let b: Borrador | null = null;
        try {
          b = congelado && almacenBorradores ? await almacenBorradores.leer(congelado.id) : null;
        } catch {
          b = null;
        }
        if (b && editando) {
          errorEditor(aviso.mensaje);
          void abrirConflicto(b);
          return;
        }
        errorEditor(resultadoGuardado(r.status, r).mensaje);
      } else if (aviso.tipo === "sesion" || aviso.tipo === "otra-cuenta") {
        // Lo escrito queda en este dispositivo («local») y se ofrecerá al reabrir el editor.
        void auto?.guardarYa();
        errorEditor(aviso.mensaje);
      } else errorEditor(resultadoGuardado(r.status, r).mensaje);
      enfocarActivo();
      return;
    }
    // Guardado: el borrador de esta sesión ya no hace falta. Con el editor abierto (Ctrl+S) empieza otra sesión
    // sobre la versión recién guardada.
    void auto?.terminar({ borrar: true });
    if (editando) ponerTitulo(r.json.pagina.titulo);
    if (!salir && editando) iniciarBorrador(r.json.pagina);
    indice = actualizarTituloIndice(indice, r.json.pagina);
    if (salir) {
      cerrarEditor();
      await pintarPagina(r.json.pagina);
    } else {
      baseMd = r.json.pagina.md;
      if (!modoMarkdown && visual) {
        origen = r.json.pagina.md;
        inicialEditor = serializado;
      }
      actualizarSinGuardar();
      await pintarPagina(r.json.pagina);
      if (enTitulo) inputTitulo.focus();
      else enfocarActivo();
      if (modoMarkdown && !enTitulo) {
        textarea.setSelectionRange(inicio, fin);
        textarea.scrollTop = scroll;
      }
    }
    mostrarEstado("Guardado");
    limpiarAvisoReconexion();
    if (historial.open) void cargarHistorial();
  }
  escuchar(form, "submit", (e) => {
    e.preventDefault();
    mostrarEstado("");
    void guardar({ salir: true });
  });
  // Ctrl/Cmd+S: nunca se deja pasar al «Guardar como» del navegador, aunque ahora no se pueda guardar.
  escuchar(document, "keydown", (e) => {
    if (!editando || !esAtajoGuardar(e)) return;
    e.preventDefault();
    if (!document.querySelector("dialog[open]")) void guardar({ salir: false });
  });

  // Enlaces de la disciplina con cambios sin guardar: se pregunta antes de salir (los externos los cubre beforeunload).
  escuchar(document, "click", async (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !editando) return;
    const aviso = avisoAlDescartar();
    if (!aviso && !hayCambios()) return;
    const a = (e.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
    if (!esEnlaceDeLaDisciplina(a.href, location.href, proyecto, disciplina)) return;
    e.preventDefault();
    textoAlDescartar(aviso);
    if (!(await preguntar(dlgDescartar))) {
      enfocarActivo();
      return;
    }
    salidaConfirmada = true;
    void auto?.terminar({ borrar: true }); // eligió «Descartar»
    location.assign(a.href);
  });

  // ---------- crear página ----------
  const formNueva = dlgNueva.querySelector<HTMLFormElement>("[data-hw-nueva-form]")!;
  const inputNueva = $<HTMLInputElement>("#hw-nueva-nombre");
  const errNueva = $("[data-hw-nueva-error]");
  let origenNueva: HTMLButtonElement | null = null;
  function abrirNueva(e: Event) {
    if (!puedeEscribir() || dlgNueva.open) return;
    origenNueva = e.currentTarget as HTMLButtonElement;
    mostrarEstado("");
    formNueva.reset();
    errNueva.hidden = true;
    dlgNueva.showModal();
    inputNueva.focus();
  }
  escuchar(btnNueva, "click", abrirNueva);
  if (btnPanelNueva) escuchar(btnPanelNueva, "click", abrirNueva);
  escuchar(dlgNueva, "close", () => origenNueva?.focus());
  if (btnPanelOrganizar) escuchar(btnPanelOrganizar, "click", () => {
    if (!puedeOrganizar() || guardandoOrden) return;
    btnOrganizar.click();
    if (!organizando) return;
    // Abre el índice con el mismo mecanismo de cajón/plegado y lleva el foco al control de orden.
    if (!btnOrganizar.getClientRects().length || getComputedStyle(btnOrganizar).visibility === "hidden") {
      document.dispatchEvent(new CustomEvent("wiki:barras", { detail: "izquierda" }));
    }
    btnOrganizar.focus();
  });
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
    const slug = slugUnico(
      base,
      indice.map((p) => p.slug),
    );
    const plantilla = String(new FormData(formNueva).get("plantilla") ?? "blanco");
    const r = await api("POST", { cuerpo: { accion: "crear", pagina: slug, titulo, ...(plantilla !== "blanco" ? { plantilla } : {}) } });
    if (r.status !== 201) {
      errNueva.textContent = msg(r);
      errNueva.hidden = false;
      return;
    }
    dlgNueva.close();
    const destino = urlPagina(proyecto, disciplina, slug);
    location.assign(tienePanel ? destino + "&editar=1" : destino);
  });

  // ---------- borrar ----------
  escuchar(btnBorrar, "click", async () => {
    if (!pagina) return;
    const { slug, titulo } = pagina;
    $("[data-hw-borrar-texto]").textContent = `«${titulo}» irá a la papelera.`;
    mostrarEstado("");
    mostrarError("");
    if (!(await preguntar(dlgBorrar))) return;
    const r = await api("DELETE", { cuerpo: { pagina: slug, version: pagina.version } });
    const res = r.json?.codigo === "candado" ? { quitarDelIndice: false, mensaje: msg(r) } : resultadoBorrado(r.status);
    if (!res.quitarDelIndice) {
      mostrarError(res.mensaje);
      return;
    }
    indice = indice.filter((p) => p.slug !== slug);
    if (indice.length) location.assign(primera());
    else {
      history.replaceState(null, "", `/${proyecto}/${disciplina}/`);
      await mostrar();
    }
  });

  // ---------- historial ----------
  async function cargarHistorial() {
    if (!pagina) return;
    historialEstado.textContent = "Cargando historial…";
    listaRevisiones.replaceChildren();
    const r = await api("GET", { query: { pagina: pagina.slug, revisiones: "1" } });
    if (r.status !== 200 || !Array.isArray(r.json?.revisiones)) {
      historialEstado.textContent = msg(r);
      return;
    }
    const revs = r.json.revisiones as { n: number; titulo: string; autor: string; actualizado: string; version: number }[];
    historialEstado.textContent = revs.length ? "" : "Todavía no hay versiones anteriores.";
    listaRevisiones.replaceChildren(
      ...revs.map((rev) => {
        const li = document.createElement("li");
        const linea = document.createElement("span");
        linea.textContent = `Versión ${rev.version} · ${rev.autor} · `;
        const t = document.createElement("time");
        t.dateTime = rev.actualizado;
        t.textContent = fechaRelativa(rev.actualizado) || rev.actualizado;
        linea.append(t);
        const acciones = document.createElement("span");
        acciones.className = "hw-version-acciones";
        const boton = (clase: string, texto: string, nombre: string) => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = `btn ${clase}`;
          b.dataset.n = String(rev.n);
          b.dataset.version = String(rev.version);
          b.textContent = texto;
          b.setAttribute("aria-label", nombre);
          acciones.append(b);
        };
        // El servidor solo entrega el contenido de una versión anterior a quien edita.
        if (editable) {
          boton("hw-version-abrir", "Ver", `Ver la versión ${rev.version}`);
          boton("hw-version-dif", "Comparar", `Comparar la versión ${rev.version} con la actual`);
          boton("hw-restaurar", "Restaurar", `Restaurar la versión ${rev.version}`);
        }
        li.append(linea, ...(editable ? [acciones] : []));
        return li;
      }),
    );
  }
  escuchar(historial, "toggle", () => {
    if (historial.open) void cargarHistorial();
  });
  escuchar(listaRevisiones, "click", (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("button[data-n]");
    if (!b || !pagina) return;
    if (b.classList.contains("hw-restaurar")) void restaurarVersion(b);
    else void abrirVersion(b);
  });
  // Restaurar guarda la actual en el historial y crea una versión nueva: no borra nada.
  async function restaurarVersion(b: HTMLButtonElement): Promise<void> {
    if (!pagina) return;
    if (editando) {
      historialEstado.textContent = "Guarda o cancela lo que estás editando antes de restaurar una versión.";
      return;
    }
    b.disabled = true;
    mostrarEstado("");
    mostrarError("");
    historialEstado.textContent = "";
    const r = await api("POST", { cuerpo: { accion: "restaurar", pagina: pagina.slug, revision: Number(b.dataset.n), versionRevision: Number(b.dataset.version), version: pagina.version } });
    b.disabled = false;
    if (r.status !== 200 || !r.json?.pagina) {
      if (r.status === 409 && r.json?.codigo === "revision") await cargarHistorial();
      historialEstado.textContent = msg(r);
      return;
    }
    indice = actualizarTituloIndice(indice, r.json.pagina);
    await pintarPagina(r.json.pagina);
    mostrarEstado("Versión restaurada");
    await cargarHistorial();
  }

  // Ver y comparar una versión anterior, antes de decidir si se restaura.
  const dlgVersion = $<HTMLDialogElement>("#hw-version");
  const versionTitulo = $("#hw-version-titulo");
  const versionNota = $("[data-hw-version-nota]");
  const versionLectura = $("[data-hw-version-lectura]");
  const versionDif = $("[data-hw-version-dif]");
  const versionError = $("[data-hw-version-error]");
  const btnVersionVer = $<HTMLButtonElement>("[data-hw-version-ver]");
  const btnVersionComparar = $<HTMLButtonElement>("[data-hw-version-comparar]");
  const btnVersionRestaurar = $<HTMLButtonElement>("[data-hw-version-restaurar]");
  let origenVersion: HTMLButtonElement | null = null;
  function modoVersion(comparar: boolean) {
    versionLectura.hidden = comparar;
    versionDif.hidden = !comparar;
    btnVersionVer.setAttribute("aria-pressed", String(!comparar));
    btnVersionComparar.setAttribute("aria-pressed", String(comparar));
  }
  async function abrirVersion(b: HTMLButtonElement) {
    const actual = pagina;
    if (!actual || dlgVersion.open) return;
    origenVersion = b;
    const version = Number(b.dataset.version);
    versionTitulo.textContent = `Versión ${version}`;
    versionNota.textContent = "Cargando versión…";
    versionLectura.replaceChildren();
    versionDif.replaceChildren();
    pintarTexto(versionError, "");
    btnVersionRestaurar.hidden = true;
    modoVersion(b.classList.contains("hw-version-dif"));
    dlgVersion.showModal();
    versionTitulo.focus();
    const r = await api("GET", { query: { pagina: actual.slug, revision: b.dataset.n ?? "", version: String(version) } });
    if (!dlgVersion.open || origenVersion !== b) return;
    const rev = r.status === 200 ? r.json?.revision : null;
    if (!rev || typeof rev.md !== "string") {
      versionNota.textContent = "";
      pintarTexto(versionError, r.status === 404 ? "Esa versión ya no está en el historial. Cierra y vuelve a abrirlo." : msg(r));
      return;
    }
    versionNota.textContent = `${rev.titulo} · ${rev.autor} · ${fechaRelativa(rev.actualizado) || rev.actualizado}`;
    pintarDiferencias(versionDif, compararVersiones(rev, actual), { antes: `la versión ${version}`, despues: "la actual" });
    btnVersionRestaurar.hidden = !editable;
    await pintarMd(versionLectura, rev.md, rev.titulo);
  }
  escuchar(btnVersionVer, "click", () => modoVersion(false));
  escuchar(btnVersionComparar, "click", () => modoVersion(true));
  escuchar(dlgVersion.querySelector("[data-hw-no]")!, "click", () => dlgVersion.close());
  escuchar(btnVersionRestaurar, "click", () => {
    const b = listaRevisiones.querySelector<HTMLButtonElement>(`button.hw-restaurar[data-version="${origenVersion?.dataset.version}"]`);
    dlgVersion.close();
    if (b) void restaurarVersion(b);
  });
  escuchar(dlgVersion, "close", () => {
    // Invalida una pintura en curso y suelta los visores de la versión cerrada.
    generacionPintura.set(versionLectura, (generacionPintura.get(versionLectura) ?? 0) + 1);
    versionLectura.replaceChildren();
    (origenVersion?.isConnected ? origenVersion : historial.querySelector<HTMLElement>("summary"))?.focus();
    origenVersion = null;
  });

  // ---------- subida de archivos ----------
  function insertar(texto: string): boolean {
    if (guardando) return false;
    if (!modoMarkdown && visual) {
      const ok = visual.insertarMarkdown(texto, { enLinea: true });
      actualizarSinGuardar();
      return ok;
    }
    const r = insertarEnTexto(textarea.value, textarea.selectionStart, textarea.selectionEnd, texto);
    textarea.value = r.texto;
    textarea.setSelectionRange(r.cursor, r.cursor);
    previaViva();
    actualizarSinGuardar();
    return true;
  }

  // Sin avance durante este tiempo se aborta: si la subida se queda parada, la barra
  // se quedaría en 0 sin decir nada.
  const SIN_AVANCE_MS = 45_000;

  // Subida directa al Worker con XHR (para tener upload.onprogress). Rechaza con TypeError si no hay red.
  function subirDirecto(archivo: File, id: string, corte: AbortSignal, alAvanzar: (cargado: number, total: number) => void): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", urlSubidaDirecta(proyecto, disciplina, id, archivo.name));
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.upload.onprogress = (e) => alAvanzar(e.loaded, e.lengthComputable ? e.total : archivo.size);
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else reject(new ErrorSubida(xhr.status, xhr.getResponseHeader("Retry-After")));
      };
      xhr.onerror = () => reject(new TypeError("red"));
      xhr.onabort = () => reject(new TypeError("abortado"));
      alAbortar(corte, () => xhr.abort());
      if (corte.aborted) return reject(new TypeError("abortado"));
      xhr.send(archivo);
    });
  }
  // `diagrama`: la subida es de un diagrama (C1): usa el id dado, no inserta enlace en el textarea y entrega el error a `fallo`.
  // `bloque` (D1a): la subida es de un PDF para un bloque ```pdf: exige uno de `tipos`, no inserta el enlace normal y entrega el id a `alSubir`.
  // `enFila`: es uno de una tanda (subirVarios): usa el id de su turno y entrega el motivo del fallo para la lista de reintentos.
  type EnFila = { turno: Turno<File>; cuenta: string; corte: AbortSignal; fallo: (motivo: string, reintentable: boolean) => void };
  async function subir(archivo: File, diagrama?: { id: string; fallo: (texto: string) => void }, bloque?: { tipos: string[]; alSubir: (id: string) => void }, enFila?: EnFila): Promise<boolean> {
    errorEditor("");
    mostrarEstado("");
    const nombre = String(archivo?.name ?? "archivo");
    const quien = diagrama ? "El diagrama" : nombre; // en diagramas no se muestran nombres de archivo
    const fallar = (motivo: string, reintentable = false) => {
      if (enFila) enFila.fallo(motivo, reintentable);
      else if (diagrama) diagrama.fallo(`${quien}: ${motivo}`);
      else errorEditor(`${nombre}: ${motivo}`);
      return false;
    };
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    try {
      const v = validarArchivo(archivo);
      if (!v.ok || (bloque && !bloque.tipos.includes(v.tipo))) return fallar(!v.ok ? v.error : "Tipo de archivo no admitido aquí");
      const id = diagrama?.id ?? enFila?.turno.id ?? crypto.randomUUID();
      const rotulo = diagrama ? "Guardando el diagrama…" : `Subiendo ${enFila?.cuenta ?? ""}${nombre}…`;
      lblSubiendo.textContent = rotulo;
      progreso.value = 0;
      progreso.hidden = false;
      const corte = new AbortController();
      const envio: Envio = enFila?.turno ?? { dudosa: false };
      let sinAvance = false;
      const armar = () => {
        clearTimeout(temporizador);
        temporizador = setTimeout(() => {
          sinAvance = true;
          corte.abort();
        }, SIN_AVANCE_MS);
      };
      alAbortar(senal, () => corte.abort());
      if (enFila) alAbortar(enFila.corte, () => corte.abort());
      const enviar = async () => {
        armar();
        await subirDirecto(archivo, id, corte.signal, (cargado, total) => {
          armar();
          progreso.value = porcentaje(cargado, total);
        });
      };
      const esperar = async (segundos: number) => {
        clearTimeout(temporizador);
        progreso.value = 0;
        lblSubiendo.textContent = `Van muchos archivos seguidos: la subida sigue sola en ${segundos} s. No cierres la página.`;
        await esperarSegundos(segundos, corte.signal);
        lblSubiendo.textContent = rotulo;
      };
      try {
        if (!enFila?.turno.subido) await enviarConEspera(envio, enviar, esperar);
      } catch (err) {
        if (sinAvance) throw new TypeError("sin avance");
        throw err;
      }
      if (enFila) {
        enFila.turno.subido = true;
        if (enFila.corte.aborted) return false;
      }
      if (bloque) bloque.alSubir(id);
      else if (!diagrama && !insertar(enlaceArchivo({ proyecto, id, nombre: archivo.name, imagen: v.imagen }))) {
        lblSubiendo.textContent = "";
        return fallar("se subió, pero no se pudo insertar el enlace en el cursor. Colócalo fuera del bloque de código e inténtalo de nuevo.", true);
      }
      lblSubiendo.textContent = diagrama ? "" : `${nombre} subido`;
      return true;
    } catch (err) {
      // Si el error no trae un estado HTTP conocido se da una causa general.
      const red = err instanceof TypeError;
      lblSubiendo.textContent = "";
      const status = err instanceof ErrorSubida ? err.status : 0;
      // El 409 de mensajeError habla de páginas; aquí es un archivo.
      const motivo = status ? mensajeError(status === 409 ? 0 : status) : red ? mensajeError("red") : "No se pudo subir. Revisa el tipo y el tamaño.";
      if (!enFila && !diagrama) errorEditor(`${nombre}: ${motivo}`);
      else fallar(motivo, ![400, 403, 404, 413, 415].includes(status));
      return false;
    } finally {
      clearTimeout(temporizador);
      progreso.value = 0;
      progreso.hidden = true;
    }
  }

  async function subirVarios(archivos: FileList | File[]) {
    if (insercionBloqueada(guardando, cargandoVisual)) return;
    if (guardando) return;
    const lista = [...archivos];
    await pasarTanda(lista.length, (sigue, alTerminar) => fila.agregar(lista, sigue, alTerminar));
  }

  let retocadas = 0; // fotos de la tanda reducidas, convertidas o sin ubicación
  const fila = crearFila<File>({ uuid: () => crypto.randomUUID(), subir: subirTurno });
  async function subirTurno(turno: Turno<File>, n: number, de: number): Promise<ResultadoTurno> {
    const corte = corteEdicion.signal;
    let r: ResultadoTurno = { ok: false, motivo: mensajeError(0), reintentable: true };
    lblSubiendo.textContent = `Preparando ${turno.archivo.name}…`;
    let foto: Awaited<ReturnType<typeof prepararFoto>>;
    try {
      foto = await prepararFoto(turno.archivo, { original: chkOriginal.checked });
    } catch {
      return { ok: false, motivo: "no se pudo leer el archivo. Vuelve a elegirlo.", reintentable: false };
    }
    if (corte.aborted) return r;
    if (!foto.ok) return { ok: false, motivo: foto.error, reintentable: true };
    const fallo = (motivo: string, reintentable: boolean) => (r = { ok: false, motivo, reintentable });
    if (!(await subir(foto.archivo, undefined, undefined, { turno, cuenta: de > 1 ? `${n} de ${de}: ` : "", corte, fallo }))) return r;
    if (foto.cambio) retocadas++;
    return { ok: true };
  }
  // Una tanda nueva o los reintentos: bloquea «Guardar» hasta que termina, dice cómo fue y deja a la vista lo que falló.
  async function pasarTanda(n: number, pasar: (sigue: () => boolean, alTerminar: () => void) => ReturnType<typeof fila.agregar>) {
    if (!n) return;
    const sesion = sesionEdicion;
    subidasActivas += n;
    actualizarGuardar();
    retocadas = 0;
    const r = await pasar(
      () => sesion === sesionEdicion && editando,
      () => {
        subidasActivas--;
        actualizarGuardar();
      },
    );
    if (sesion !== sesionEdicion || !editando) return;
    const foto = !retocadas ? "" : retocadas === 1 ? " (foto ajustada y sin ubicación)" : ` (${retocadas} fotos ajustadas y sin ubicación)`;
    lblSubiendo.textContent = !r.hechos ? "" : `${r.hechos === 1 ? "1 archivo subido" : `${r.hechos} archivos subidos`}${foto}`;
    const [uno] = r.fallidos;
    if (uno) errorEditor(r.fallidos.length === 1 ? `${uno.archivo.name}: ${uno.motivo}` : `No se subieron ${r.fallidos.length} de ${n} archivos.`);
    pintarFallos();
  }
  function pintarFallos() {
    const fallidos = fila.fallidos();
    const n = fallidos.filter((t) => t.reintentable).length;
    cajaFallos.hidden = !fallidos.length;
    btnReintentarSubida.hidden = !n;
    btnReintentarSubida.textContent = n === 1 ? "Reintentar 1 archivo" : `Reintentar ${n} archivos`;
    listaFallos.replaceChildren(
      ...fallidos.map((t) => {
        const li = document.createElement("li");
        li.textContent = `${t.archivo.name}: ${t.motivo}`;
        return li;
      }),
    );
  }
  escuchar(btnReintentarSubida, "click", async () => {
    if (insercionBloqueada(guardando, cargandoVisual)) return;
    const turnos = fila.tomarReintentables();
    errorEditor("");
    pintarFallos();
    enfocarActivo();
    await pasarTanda(turnos.length, (sigue, alTerminar) => fila.repetir(turnos, sigue, alTerminar));
  });
  escuchar(btnOlvidarSubida, "click", () => {
    fila.olvidar();
    errorEditor("");
    pintarFallos();
    enfocarActivo();
  });

  // Inserta un bloque (```pdf o ```bom) en el cursor, separado por líneas en blanco, y refresca la vista previa.
  function insertarBloqueEnTexto(bloque: string) {
    if (guardando) return;
    if (!modoMarkdown && visual) {
      visual.insertarMarkdown(bloque);
      actualizarSinGuardar();
      return;
    }
    const r = insertarBloqueTexto(textarea.value, textarea.selectionStart, bloque);
    textarea.value = r.texto;
    textarea.setSelectionRange(r.cursor, r.cursor);
    textarea.dispatchEvent(new Event("input"));
  }
  const elegirPagina = conectarEnlazar({ proyecto, disciplina, etiqueta, senal, indice: () => indice });
  // Lo seleccionado pasa a ser el texto del enlace. Si abarca varias líneas no se toca: el enlace va detrás.
  function textoElegido(): string {
    if (!modoMarkdown && visual) return visual.textoSeleccionado();
    const { selectionStart: a, selectionEnd: b } = textarea;
    const texto = textarea.value.slice(a, b);
    if (!texto.includes("\n")) return texto;
    textarea.setSelectionRange(b, b);
    return "";
  }
  // Acciones del catálogo que meten un texto fijo o abren el diseñador de Mermaid; las demás tienen su propio manejador.
  escuchar(menuInsertarEl, "click", async (e) => {
    const x = CATALOGO_INSERTAR.find(({ id }) => (e.target as Element).closest(selectorInsercion(id)));
    if (!x || insercionBloqueada(guardando, cargandoVisual)) return;
    if (x.id === "texto" && !modoMarkdown && visual) visual.nuevoParrafo();
    else if ("md" in x) {
      insertarBloqueEnTexto(x.md);
      enfocarActivo();
    } else if (x.id === "enlace") {
      const sesion = sesionEdicion;
      const destino = await elegirPagina();
      if (sesion !== sesionEdicion || !editando) return;
      if (destino && !insertar(mdEnlace(destino, textoElegido()))) errorEditor("No se pudo poner el enlace dentro de un bloque de código. Coloca el cursor fuera e inténtalo de nuevo.");
      enfocarActivo();
    } else if (x.id === "mermaid") {
      const sesion = sesionEdicion;
      try {
        const [{ abrirDisenador }, { PLANTILLA_MERMAID }, { dibujarMermaidTexto }] = await Promise.all([import("../lib/mermaid-disenador-ui"), import("../lib/mermaid-disenador"), import("./mermaid")]);
        const texto = await abrirDisenador({ texto: PLANTILLA_MERMAID, dibujar: dibujarMermaidTexto });
        if (!texto?.trim() || sesion !== sesionEdicion || !editando) return;
        insertarBloqueEnTexto(`\`\`\`mermaid\n${texto.trimEnd()}\n\`\`\`\n`);
        enfocarActivo();
      } catch {
        errorEditor(mensajeError("red"));
      }
    }
  });
  const btnInsertarImagen = $<HTMLButtonElement>("[data-hw-insertar-imagen]");
  escuchar(btnInsertarImagen, "click", () => {
    if (!insercionBloqueada(guardando, cargandoVisual)) inputImagen.click();
  });
  escuchar(inputImagen, "change", async () => {
    const archivos = [...(inputImagen.files ?? [])];
    inputImagen.value = "";
    await subirVarios(archivos);
    enfocarActivo();
  });

  // «Estado y revisión» de una tarjeta de KiCad o modelo 3D: el diálogo cambia esas dos líneas del bloque y nada más.
  const dlgPieza = $<HTMLDialogElement>("#hw-pieza");
  const piezaEstado = $<HTMLSelectElement>("#hw-pieza-estado");
  const piezaRevision = $<HTMLInputElement>("#hw-pieza-revision");
  escuchar(dlgPieza.querySelector("[data-hw-pieza-form]")!, "submit", (e) => e.preventDefault());
  async function editarPieza(texto: string): Promise<string | null> {
    const datos = parsearKicad(texto) ?? parsearModelo(texto);
    if (!datos || guardando || dlgPieza.open) return null;
    piezaEstado.value = datos.estado ?? "";
    piezaRevision.value = datos.revision ?? "";
    if (!(await preguntar(dlgPieza))) return null;
    const estado = piezaEstado.value;
    const revision = piezaRevision.value.trim();
    if (estado === (datos.estado ?? "") && revision === (datos.revision ?? "")) return null;
    return cambiarPieza(texto, { revision, estado });
  }

  escuchar(btnInsertarPdf, "click", () => {
    if (!guardando) inputPdf.click();
  });
  escuchar(inputPdf, "change", async () => {
    const archivo = inputPdf.files?.[0];
    inputPdf.value = "";
    if (!archivo || guardando) return;
    subidasActivas++;
    actualizarGuardar();
    try {
      await subir(archivo, undefined, { tipos: ["pdf"], alSubir: (id) => insertarBloqueEnTexto(bloquePdf({ archivo: id, titulo: tituloDeArchivo(archivo.name) })) });
    } finally {
      subidasActivas--;
      actualizarGuardar();
    }
    enfocarActivo();
  });
  escuchar(btnInsertarKicad, "click", () => {
    if (!guardando) inputKicad.click();
  });
  escuchar(inputKicad, "change", async () => {
    const lista = [...(inputKicad.files ?? [])];
    inputKicad.value = "";
    if (!lista.length || guardando) return;
    errorEditor("");
    mostrarEstado("");
    const sel = archivosKicad(lista);
    if (!sel.ok) {
      errorEditor(sel.error);
      return;
    }
    const sesion = sesionEdicion;
    subidasActivas++;
    actualizarGuardar();
    try {
      let archivo = "";
      let respaldo = "";
      if (!(await subir(sel.kicad as File, undefined, { tipos: ["kicad_sch", "kicad_pcb"], alSubir: (id) => (archivo = id) }))) return;
      if (sesion !== sesionEdicion || !editando) return;
      if (sel.respaldo && !(await subir(sel.respaldo as File, undefined, { tipos: ["pdf", "svg"], alSubir: (id) => (respaldo = id) }))) return;
      if (sesion !== sesionEdicion || !editando) return;
      insertarBloqueEnTexto(bloqueKicad({ archivo, respaldo, titulo: tituloDeArchivo(sel.kicad.name) }));
    } finally {
      subidasActivas--;
      actualizarGuardar();
    }
    enfocarActivo();
  });
  // Modelo 3D: la validación y el bloque viven en hardware-insertar-modelo. Como con KiCad, si al terminar la subida el
  // editor se cerró o es otra sesión, el bloque no se inserta.
  conectarInsertarModelo({
    boton: btnInsertarModelo,
    input: inputModelo,
    escuchar,
    guardando: () => guardando,
    subir: (archivo, bloque) => {
      const sesion = sesionEdicion;
      const alSubir = (id: string) => {
        if (sesion === sesionEdicion && editando) bloque.alSubir(id);
      };
      return subir(archivo as File, undefined, { tipos: bloque.tipos, alSubir });
    },
    insertar: insertarBloqueEnTexto,
    error: errorEditor,
    subidas: (delta) => {
      subidasActivas += delta;
      actualizarGuardar();
    },
    enfocar: enfocarActivo,
  });
  escuchar(btnInsertarBom, "click", () => {
    if (!guardando) inputBom.click();
  });
  escuchar(inputBom, "change", async () => {
    const archivo = inputBom.files?.[0];
    inputBom.value = "";
    if (!archivo || guardando) return;
    errorEditor("");
    mostrarEstado("");
    let texto = "";
    let cabeBom: (typeof import("../lib/hardware-md"))["cabeBom"];
    subidasActivas++; // bloquea Guardar mientras se lee el archivo
    actualizarGuardar();
    try {
      ({ cabeBom } = await import("../lib/hardware-md"));
      texto = archivo.size <= 64 * 1024 ? await archivo.text() : "";
    } catch {
      errorEditor(`${archivo.name}: no se pudo leer el archivo`);
      return;
    } finally {
      subidasActivas--;
      actualizarGuardar();
    }
    const r = bomDeArchivo(archivo, texto);
    if (!r.ok) {
      errorEditor(`${archivo.name}: ${r.error}`);
      return;
    }
    if (!cabeBom(contenidoActivo(), r.bom)) {
      errorEditor(`${archivo.name}: con esta lista la página tendría demasiadas celdas y alguna no se vería como tabla. Ponla en otra página o quítale columnas.`);
      return;
    }
    insertarBloqueEnTexto(bloqueBom(r.bom));
    lblSubiendo.textContent = "BOM insertado. Guarda la página para publicarlo.";
    enfocarActivo();
  });

  escuchar(inputArchivo, "change", async () => {
    const archivos = [...(inputArchivo.files ?? [])];
    inputArchivo.value = "";
    await subirVarios(archivos);
    enfocarActivo();
  });
  escuchar(textarea, "paste", (e) => {
    const archivos = [...(e.clipboardData?.files ?? [])];
    if (!archivos.length) return;
    e.preventDefault();
    void subirVarios(archivos);
  });
  escuchar(textarea, "dragover", (e) => {
    if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
  });
  escuchar(textarea, "drop", (e) => {
    const archivos = [...(e.dataTransfer?.files ?? [])];
    if (!archivos.length) return;
    e.preventDefault();
    void subirVarios(archivos);
  });

  // Editor visual: pegar y soltar archivos se interceptan en captura, antes que ProseMirror, y van por el mismo flujo de subida
  // (barra de progreso, errores y corte por falta de avance). Pegar o soltar texto sigue su camino normal.
  const enCaptura = (tipo: string, fn: (e: any) => void) => escuchar(contVisual, tipo, fn, true /* capture: true */);
  enCaptura("paste", (e) => {
    const archivos = [...(e.clipboardData?.files ?? [])];
    if (!archivos.length) return;
    e.preventDefault();
    e.stopPropagation();
    void subirVarios(archivos);
  });
  enCaptura("dragover", (e) => {
    if (e.dataTransfer?.types.includes("Files")) {
      e.preventDefault();
      e.stopPropagation();
    }
  });
  enCaptura("drop", (e) => {
    const archivos = [...(e.dataTransfer?.files ?? [])];
    if (!archivos.length) return;
    e.preventDefault();
    e.stopPropagation();
    void subirVarios(archivos);
  });

  // Al volver desde la bfcache la página sigue viva: el aviso de salida debe volver a funcionar.
  escuchar(globalThis, "pageshow", () => {
    salidaConfirmada = false;
  });
  escuchar(globalThis, "beforeunload", (e) => {
    if (!salidaConfirmada && hayCambios()) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  // ---------- papelera ----------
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

  // ---------- importar páginas ----------
  conectarImportar({ proyecto, disciplina, senal, slugs: () => indice.map((p) => p.slug), hayCambios, mostrarEstado, mostrarError, recargar: async () => (await cargarIndice()) && mostrar() });

  // ---------- descargar en .zip ----------
  // El módulo se carga al primer clic: casi nadie lo usa en cada visita.
  const btnDescargar = zonaDescargar?.querySelector<HTMLButtonElement>("[data-hw-descargar]");
  let bajarTodo: Promise<() => Promise<void>> | null = null;
  if (btnDescargar) {
    escuchar(btnDescargar, "click", async () => {
      try {
        bajarTodo ??= import("./hardware-descargar").then((m) => m.conectarDescargar({ zona: zonaDescargar, proyecto, disciplina, senal }));
        await (await bajarTodo)();
      } catch {
        bajarTodo = null;
        zonaDescargar.querySelector("[data-hw-descargar-estado]")!.textContent = mensajeError("red");
      }
    });
  }

  // ---------- arranque ----------
  if (esTablero()) vista("panel");
  else {
    vista("ninguna");
    void cargarRender().catch(() => {});
  }
  if (await cargarIndice()) await mostrar();
}
