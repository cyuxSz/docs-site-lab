// Borradores sin conexión del editor de hardware: autoguardado en este dispositivo, cola que sube lo guardado sin red, contador,
// aviso y la oferta de recuperar uno al reabrir la página. Comparar y elegir en un conflicto está en hardware-conflicto.ts.
import { conEnlaceSesion } from "./enlace-sesion";
import { abrirTrasComprobar, type ResultadoApertura } from "../lib/abrir-borradores";
import { abrirAlmacen, borradoresDe, crearAutoguardado, descartarBorrador, pintarTexto, type Almacen, type Borrador } from "../lib/borradores";
import { conectarCola, conReintento, crearCola, esperarSesion } from "../lib/borradores-cola";
import {
  accionRecuperar,
  avisoCola,
  borradorParaOfrecer,
  mensajeCierreAlmacen,
  MENSAJE_RECONECTADO,
  pintarContador,
  puedeOfrecer,
  resumenBorradores,
  textoBotonOferta,
  textoOferta,
} from "../lib/borradores-ui";
import { esperarUsuarioComprobado } from "../lib/pwa";
import type { PaginaHw, Respuesta } from "./hardware-editor";

interface OpcionesBorradores {
  proyecto: string;
  disciplina: string;
  senal: AbortSignal;
  /** Lo que cambia en el editor; se lee cada vez, no se guarda. */
  ed: { readonly pagina: PaginaHw | null; readonly editando: boolean; readonly guardando: boolean; readonly sesionEdicion: number };
  api: (metodo: string, opciones?: { query?: Record<string, string>; cuerpo?: Record<string, unknown> }) => Promise<Respuesta>;
  contenidoBorrador: () => string;
  tituloPendiente: () => string | undefined;
  hayCambios: () => boolean;
  ponerTitulo: (titulo: string, pendiente?: string) => void;
  ponerEnEditor: (md: string) => void;
  enfocarActivo: () => void;
  abrirConflicto: (b: Borrador) => unknown;
}

export function conectarBorradores({ proyecto, disciplina, senal, ed, api, contenidoBorrador, tituloPendiente, hayCambios, ponerTitulo, ponerEnEditor, enfocarActivo, abrirConflicto }: OpcionesBorradores) {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const escuchar = (el: EventTarget, tipo: string, fn: (e: any) => unknown) => el.addEventListener(tipo, fn, { signal: senal });
  const contadorBorradores = $("[data-hw-borradores-contador]");
  const avisoBorradores = $("[data-hw-borradores-aviso]");
  const oferta = $("[data-hw-oferta]");
  const ofertaTexto = $("[data-hw-oferta-texto]");
  const btnOfertaRecuperar = $<HTMLButtonElement>("[data-hw-oferta-recuperar]");
  const btnOfertaDescartar = $<HTMLButtonElement>("[data-hw-oferta-descartar]");
  // Es una región que se anuncia: solo se escribe si el aviso cambia (el lector lo dice una vez). Se compara el aviso y no lo que
  // se ve, que puede llevar además el enlace para entrar.
  let ultimoAviso = "";
  const avisar = (texto: string) => {
    if (ultimoAviso === texto && avisoBorradores.hidden === !texto) return;
    ultimoAviso = texto;
    pintarTexto(avisoBorradores, texto);
    if (avisoBorradores) conEnlaceSesion(avisoBorradores);
  };
  const limpiarAvisoReconexion = () => {
    if (avisoBorradores.textContent === MENSAJE_RECONECTADO) avisar("");
  };
  // Borrador ofrecido al reabrir el editor (se oculta en cuanto hay cambios: ya no se puede recuperar sin pisarlos).
  let ofertaActual: Borrador | null = null;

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
    avisar(mensajeCierreAlmacen({ borrada }));
  }
  // El índice respondió: ya se sabe de quién es la sesión y se arman los borradores.
  function alCargarSesion(yo: unknown) {
    if (typeof yo === "string") usuarioSesion = yo;
    sesionViva?.cancelar();
    sesionViva = null;
    void prepararBorradores();
  }
  const congelados = () => (auto ? auto.congelados() : []);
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
        if (texto && almacenBorradores) avisar(texto);
        void refrescarBorradores();
        return r;
      },
    };
    colaViva = conReintento(colaConAviso, { visible: () => document.visibilityState === "visible", senal });
    void refrescarBorradores();
    void colaViva.ejecutar();
    conectarCola(conSenal(window), conSenal(document), colaViva);
    if (ed.editando) {
      iniciarBorrador();
      void ofrecerBorrador();
    }
  }
  function iniciarBorrador(p: PaginaHw | null = ed.pagina) {
    if (!auto || !p) return;
    auto.iniciar({ pagina: p.slug, version: p.version, base: p.md, leer: contenidoBorrador, leerTitulo: tituloPendiente });
  }
  // Al perder la red o al salir de la página, lo escrito se guarda al momento sin esperar al intervalo.
  escuchar(globalThis, "offline", () => {
    void auto?.guardarYa();
    limpiarAvisoReconexion();
  });
  // En pagehide el navegador puede irse sin acabar de escribir: con cambios, el aviso de beforeunload da tiempo.
  for (const ev of ["beforeunload", "pagehide"]) escuchar(globalThis, ev, () => void auto?.guardarYa());

  // ---------- borradores: oferta al reabrir ----------
  function ocultarOferta() {
    ofertaActual = null;
    oferta.hidden = true;
    pintarTexto(ofertaTexto, "");
  }
  // Con cambios escritos ya no se puede recuperar sin pisarlos: la oferta se retira.
  function retirarOferta() {
    if (ofertaActual) ocultarOferta();
  }
  // Al abrir el editor: si hay un borrador de esta página (sin guardar, que no se pudo enviar o en conflicto), se ofrece.
  async function ofrecerBorrador() {
    ocultarOferta();
    const almacen = almacenBorradores;
    if (!auto || !almacen || !ed.pagina || !ed.editando) return;
    const sesion = ed.sesionEdicion;
    const lista = await borradoresDe(almacen, usuarioSesion);
    if (sesion !== ed.sesionEdicion || !ed.editando || !ed.pagina || !auto) return;
    // Con cambios o con algo de la sesión en cola o en conflicto no se ofrece: «Recuperar» los pisaría.
    if (!puedeOfrecer({ hayCambios: hayCambios(), congelados: auto.congelados() })) return;
    const b = borradorParaOfrecer(lista, { usuario: usuarioSesion, proyecto, disciplina, pagina: ed.pagina.slug, excluir: auto.ids(), mdActual: ed.pagina.md, tituloActual: ed.pagina.titulo });
    if (!b) return;
    ofertaActual = b;
    btnOfertaRecuperar.textContent = textoBotonOferta(b);
    pintarTexto(ofertaTexto, textoOferta(b));
    oferta.hidden = false;
  }
  escuchar(btnOfertaRecuperar, "click", async () => {
    const b = ofertaActual;
    if (!b || !ed.pagina || !ed.editando || ed.guardando) return;
    ocultarOferta();
    // Con cambios o con algo en cola o en conflicto, recuperar pisaría lo de la sesión: no se hace nada.
    if (!puedeOfrecer({ hayCambios: hayCambios(), congelados: congelados() })) return;
    if (accionRecuperar(b, ed.pagina.version) === "editar" && auto) {
      const p = ed.pagina;
      const sesion = ed.sesionEdicion;
      // Lo de la sesión actual queda guardado antes de retomar el borrador (y sus congelados se heredan).
      await auto.guardarYa();
      if (!auto || ed.pagina !== p || sesion !== ed.sesionEdicion || !ed.editando || ed.guardando) return;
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
    const descartado = await descartarBorrador(almacenBorradores, b.id, usuarioSesion, b);
    void refrescarBorradores();
    if (!descartado) void ofrecerBorrador(); // cambió en otra pestaña: se ofrece como está ahora
  });

  return {
    get auto() {
      return auto;
    },
    get almacen() {
      return almacenBorradores;
    },
    get usuario() {
      return usuarioSesion;
    },
    congelados,
    alCargarSesion,
    esperarSesion: esperarSesionBorradores,
    iniciar: iniciarBorrador,
    ofrecer: ofrecerBorrador,
    retirarOferta,
    ocultarOferta,
    terminarSesion,
    refrescar: refrescarBorradores,
    avisar,
    limpiarAvisoReconexion,
  };
}
