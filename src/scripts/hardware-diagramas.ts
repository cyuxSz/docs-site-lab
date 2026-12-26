// Diagramas del editor de hardware: crearlos, editarlos desde la lectura o desde el editor visual, y guardarlos con sus dos archivos.
import { bloqueDiagrama, esSvg, insertarBloque, limpiarTitulo, nombresArchivos, type EditorDiagrama } from "../lib/diagramas";
import { mensajeError, resultadoGuardado, validarArchivo } from "../lib/hardware-editor";
import type { PaginaHw, Respuesta } from "./hardware-editor";

interface OpcionesDiagramas {
  proyecto: string;
  disciplina: string;
  senal: AbortSignal;
  /** Lo que cambia en el editor; se lee cada vez, no se guarda. */
  ed: {
    readonly visual: { getMarkdown(): string; insertarMarkdown(md: string): boolean; reemplazarTodo(md: string): void } | null;
    readonly modoMarkdown: boolean;
    readonly pagina: PaginaHw | null;
    readonly editable: boolean;
    readonly sesionEdicion: number;
    readonly guardando: boolean;
  };
  api: (metodo: string, opciones?: { query?: Record<string, string>; cuerpo?: Record<string, unknown> }) => Promise<Respuesta>;
  msg: (r: number | Respuesta | Response) => string;
  subir: (archivo: File, diagrama: { id: string; fallo: (texto: string) => void }) => Promise<boolean>;
  /** Suma a las subidas en curso, que bloquean «Guardar». */
  contar: (n: number) => void;
  previaViva: () => void;
  actualizarSinGuardar: () => void;
  actualizarIndice: (p: PaginaHw) => void;
  pintarPagina: (p: PaginaHw) => Promise<boolean>;
  refrescarHistorial: () => void;
  confirmarDescartar: () => Promise<boolean>;
  mostrarEstado: (texto: string) => void;
  mostrarError: (texto: string) => void;
  errorEditor: (texto: string) => void;
  enfocarActivo: () => void;
}

export function conectarDiagramas({ proyecto, disciplina, senal, ed, api, msg, subir, contar, previaViva, actualizarSinGuardar, actualizarIndice, pintarPagina, refrescarHistorial, confirmarDescartar, mostrarEstado, mostrarError, errorEditor, enfocarActivo }: OpcionesDiagramas) {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const escuchar = (el: EventTarget, tipo: string, fn: (e: any) => unknown) => el.addEventListener(tipo, fn, { signal: senal });
  const lectura = $("[data-hw-lectura]");
  const btnEditar = $<HTMLButtonElement>("[data-hw-editar]");
  const textarea = $<HTMLTextAreaElement>("#hw-md");
  const lblSubiendo = $("[data-hw-subiendo]");
  const contVisual = $("[data-hw-visual]");
  const dlgDiagramaNuevo = $<HTMLDialogElement>("#hw-diagrama-nuevo");
  const btnInsertarDiagrama = $<HTMLButtonElement>("[data-hw-insertar-diagrama]");
  const btnMenuInsertar = $<HTMLButtonElement>("[data-hw-menu-insertar]");

  // Cada figure.hw-diagrama de la lectura lleva debajo "Editar diagrama" (solo quien puede escribir). El orden de los bloques del
  // Markdown es el de las figuras renderizadas.
  async function anadirBotonesDiagrama(md: string) {
    if (!ed.editable) return;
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
      const actual = !ed.modoMarkdown && ed.visual !== null ? ed.visual.getMarkdown() : textarea.value;
      if (!diagramaReemplazable(actual, ctx.anterior)) return { ok: false, error: TEXTO_DIAGRAMA_NO_EDITABLE };
    }
    const datos = { editor: ctx.editor, fuente: crypto.randomUUID(), svg: crypto.randomUUID(), titulo: limpiarTitulo(ctx.titulo) };
    contar(1);
    let error = "";
    const fallo = (texto: string) => (error = texto);
    try {
      if (!(await subir(fuente, { id: datos.fuente, fallo })) || !(await subir(svg, { id: datos.svg, fallo }))) return { ok: false, error };
    } finally {
      contar(-1);
    }
    if (ctx.enTexto) {
      if (ctx.sesion !== ed.sesionEdicion) return { ok: false, error: "Se cerró o se reabrió el editor mientras se guardaba el diagrama. No se aplicó el cambio." };
      // Editor visual: el bloque nuevo entra en el cursor; si ya existía (segundo guardado o «Editar diagrama» de la tarjeta), se reemplaza.
      const enVisual = !ed.modoMarkdown && ed.visual !== null;
      const contenidoBuffer = () => (enVisual ? ed.visual!.getMarkdown() : textarea.value);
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
        if (ctx.anterior === null) ed.visual!.insertarMarkdown(bloqueDiagrama(datos));
        else ed.visual!.reemplazarTodo(res.texto);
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
    if (!ed.pagina) return { ok: false, error: TEXTO_CONFLICTO };
    const { reemplazarDiagrama } = await import("../lib/hardware-md");
    const nuevoMd = reemplazarDiagrama(ed.pagina.md, ctx.anterior, datos);
    if (nuevoMd === null) return { ok: false, error: TEXTO_CONFLICTO };
    const res = await api("PUT", { cuerpo: { pagina: ed.pagina.slug, md: nuevoMd, version: ed.pagina.version } });
    if (res.status !== 200 || !res.json?.pagina) return { ok: false, error: resultadoGuardado(res.status, res).mensaje };
    actualizarIndice(res.json.pagina);
    ctx.anterior = datos.fuente; // referencia vigente para el siguiente guardado
    fuenteNueva = datos.fuente;
    await pintarPagina(res.json.pagina);
    mostrarEstado("Diagrama guardado");
    refrescarHistorial();
    return { ok: true };
  }

  async function abrirDiagrama(editor: EditorDiagrama, fuente: string | null, titulo: string, anterior: string | null, disparador: HTMLElement, enTexto = anterior === null) {
    const ctx = { editor, titulo, anterior, enTexto, sesion: ed.sesionEdicion };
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
        confirmarDescartar: () => confirmarDescartar(),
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
      if (!ed.visual || !diagramaReemplazable(ed.visual.getMarkdown(), fuenteId)) {
        errorEditor(TEXTO_DIAGRAMA_NO_EDITABLE);
        return;
      }
    }
    const sesion = ed.sesionEdicion;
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
    if (enEditor && sesion !== ed.sesionEdicion) return;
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
    if (!b || !ed.editable || !ed.pagina) return;
    if (document.documentElement.hasAttribute("data-vista-lector")) return;
    await editarDiagramaDeBoton(b, false);
  });
  // Delegación en la raíz del editor visual: las tarjetas las pinta CodeMirror y se recrean.
  escuchar(contVisual, "click", async (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("button.hw-diagrama-editar");
    if (!b || !ed.editable || !ed.pagina || !ed.visual || ed.guardando) return;
    e.preventDefault();
    await editarDiagramaDeBoton(b, true);
  });

  // Insertar un diagrama nuevo desde el editor de la página: elegir editor y título, dibujar y guardar.
  const formDiagramaNuevo = dlgDiagramaNuevo.querySelector<HTMLFormElement>("[data-hw-diag-form]")!;
  escuchar(btnInsertarDiagrama, "click", () => {
    if (ed.guardando) return;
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

  return { anadirBotonesDiagrama, vigilarImagenesDiagrama };
}
