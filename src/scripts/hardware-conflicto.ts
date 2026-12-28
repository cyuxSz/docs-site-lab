// Conflicto entre un borrador y la página publicada: compara las dos versiones y aplica la que elija la persona.
import { conEnlaceSesion } from "./enlace-sesion";
import { MENSAJE_EN_COLA, MENSAJE_SESION, pintarTexto, type Almacen, type Borrador } from "../lib/borradores";
import { resolverConflicto, type ResultadoConflicto } from "../lib/borradores-cola";
import { efectoConflicto, MENSAJE_BORRADOR_CAMBIO, MENSAJE_BORRADOR_PUBLICADO, MENSAJE_BORRADOR_PUBLICADO_EDITOR, MENSAJE_BORRADOR_PUBLICADO_LECTURA, MENSAJE_CARGANDO_SERVIDOR, MENSAJE_CONFLICTO, MENSAJE_SERVIDOR_NO_CARGO, pintarComparacion, textoMotivo, trasUsarMia } from "../lib/borradores-ui";
import { compararVersiones, pintarDiferencias } from "../lib/comparar-versiones";
import { avisoGuardado } from "../lib/hardware-editor";
import type { PaginaHw, Respuesta } from "./hardware-editor";

interface OpcionesConflicto {
  senal: AbortSignal;
  /** Lo que cambia en el editor; se lee cada vez, no se guarda. */
  ed: {
    readonly almacenBorradores: Almacen | null;
    readonly usuarioSesion: string;
    readonly editando: boolean;
    readonly pagina: PaginaHw | null;
  };
  api: (metodo: string, opciones?: { query?: Record<string, string>; cuerpo?: Record<string, unknown> }) => Promise<Respuesta>;
  msg: (r: Respuesta) => string;
  /** Borradores que pertenecen a la edición abierta. */
  idsSesion: () => string[];
  hayCambios: () => boolean;
  terminarSesion: (borrar: boolean) => Promise<unknown>;
  cerrarEditor: () => void;
  rebasarEditor: (nueva: PaginaHw) => Promise<void>;
  aplicarPaginaServidor: (p: unknown) => Promise<void>;
  refrescarBorradores: () => Promise<unknown>;
  refrescarHistorial: () => void;
  avisar: (texto: string) => void;
  mostrarEstado: (texto: string) => void;
  enfocarActivo: () => void;
}

export function conectarConflicto({ senal, ed, api, msg, idsSesion, hayCambios, terminarSesion, cerrarEditor, rebasarEditor, aplicarPaginaServidor, refrescarBorradores, refrescarHistorial, avisar, mostrarEstado, enfocarActivo }: OpcionesConflicto) {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const escuchar = (el: EventTarget, tipo: string, fn: (e: any) => unknown) => el.addEventListener(tipo, fn, { signal: senal });
  const dlgConflicto = $<HTMLDialogElement>("#hw-conflicto");
  const conflictoNota = dlgConflicto.querySelector<HTMLElement>("[data-hw-conflicto-nota]")!;
  const conflictoMia = dlgConflicto.querySelector<HTMLElement>("[data-hw-conflicto-mia]")!;
  const conflictoServidor = dlgConflicto.querySelector<HTMLElement>("[data-hw-conflicto-servidor]")!;
  const conflictoDif = dlgConflicto.querySelector<HTMLElement>("[data-hw-conflicto-dif]")!;
  const conflictoError = dlgConflicto.querySelector<HTMLElement>("[data-hw-conflicto-error]")!;
  const btnUsarMia = dlgConflicto.querySelector<HTMLButtonElement>("[data-hw-usar-mia]")!;
  const btnUsarServidor = dlgConflicto.querySelector<HTMLButtonElement>("[data-hw-usar-servidor]")!;
  const btnConflictoNo = dlgConflicto.querySelector<HTMLButtonElement>("[data-hw-no]")!;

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
    if (ed.editando) cerrarEditor();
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
  // Otra pestaña escribió en el borrador que se está comparando: se muestra lo que dice ahora antes de elegir.
  async function recompararBorrador(c: NonNullable<typeof conflicto>) {
    const b = await ed.almacenBorradores?.leer(c.b.id).catch(() => null);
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
      almacen: ed.almacenBorradores,
      usuario: ed.usuarioSesion,
      id: c.b.id,
      eleccion: "mia",
      versionServidor: c.version,
      visto: c.b,
      fetch: (url, init) => fetch(url, init),
      enLinea: () => navigator.onLine !== false,
    });
    // El resultado se aplica aunque el diálogo se haya cerrado mientras tanto: un envío nunca se descarta.
    const ef = efectoConflicto({ id: c.b.id, idsSesion: idsSesion(), resultado: r });
    void refrescarBorradores();
    if (r.tipo === "enviado") {
      await aplicarEfectoConflicto(ef);
      const accion = trasUsarMia({ efecto: ef, resultado: r, slugActual: ed.pagina?.slug, editando: ed.editando, hayCambios: hayCambios() });
      if (accion === "rebasar") {
        await rebasarEditor(r.pagina as PaginaHw);
        avisar(MENSAJE_BORRADOR_PUBLICADO_EDITOR);
      } else if (accion === "repintar") {
        await aplicarPaginaServidor(r.pagina);
        if (ef.cerrarEditor) mostrarEstado(avisoGuardado("Guardado", r.pagina));
        else avisar(MENSAJE_BORRADOR_PUBLICADO_LECTURA);
      } else {
        if (ef.cerrarEditor) {
          await aplicarPaginaServidor(r.pagina);
          mostrarEstado(avisoGuardado("Guardado", r.pagina));
        } else avisar(MENSAJE_BORRADOR_PUBLICADO);
      }
      refrescarHistorial();
    } else if (r.tipo === "en-cola") {
      await aplicarEfectoConflicto(ef);
      avisar(MENSAJE_EN_COLA);
    } else if (conflicto !== c) {
      // El diálogo ya se cerró: no hay dónde pintar el error; el borrador queda como lo dejó resolverConflicto.
    } else if (r.tipo === "cambio") {
      await recompararBorrador(c);
    } else if (r.tipo === "conflicto") {
      c.b = { ...c.b, estado: "conflicto" };
      if (await cargarServidorConflicto()) pintarTexto(conflictoError, MENSAJE_CONFLICTO);
    } else {
      ocuparConflicto(false);
      if (r.tipo === "sesion") {
        pintarTexto(conflictoError, MENSAJE_SESION);
        conEnlaceSesion(conflictoError);
      }
      else if (r.tipo === "bloqueado") pintarTexto(conflictoError, textoMotivo(r.motivo));
      else pintarTexto(conflictoError, "No se pudo usar tu versión. Cierra y vuelve a intentarlo.");
    }
  });
  escuchar(btnUsarServidor, "click", async () => {
    const c = conflicto;
    if (!c || conflictoOcupado) return;
    pintarTexto(conflictoError, "");
    ocuparConflicto(true);
    const r = await resolverConflicto({ almacen: ed.almacenBorradores, usuario: ed.usuarioSesion, id: c.b.id, eleccion: "servidor", visto: c.b });
    // El resultado se aplica aunque el diálogo se haya cerrado mientras tanto.
    const ef = efectoConflicto({ id: c.b.id, idsSesion: idsSesion(), resultado: r });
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
    if (ed.editando) enfocarActivo();
  });

  return { abrirConflicto };
}
