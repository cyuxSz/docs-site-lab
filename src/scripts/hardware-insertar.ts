// Insertar en el editor de hardware: imágenes, PDF, KiCad, modelos 3D, listas de materiales, enlaces y diagramas; también al
// pegar o soltar archivos. Escribe en el editor activo (visual o Markdown).
import { CATALOGO_INSERTAR, selectorInsercion } from "../lib/catalogo-insertar";
import { mdEnlace } from "../lib/enlazar-pagina";
import { fotoEnParrafo, insercionBloqueada, insertarEnTexto, mensajeError, type PaginaIndice } from "../lib/hardware-editor";
import { archivosKicad, bloqueBom, bloqueKicad, bloquePdf, bomDeArchivo, cambiarPieza, insertarBloqueTexto, parsearKicad, parsearModelo, tituloDeArchivo } from "../lib/visores";
import { conectarEnlazar } from "./hardware-enlazar";
import { conectarInsertarModelo } from "./hardware-insertar-modelo";
import { conectarSubidas } from "./hardware-subidas";

interface OpcionesInsertar {
  proyecto: string;
  disciplina: string;
  etiqueta: string;
  senal: AbortSignal;
  // Estado vivo del editor: se consulta en cada acción porque cambia.
  ed: {
    readonly visual: Awaited<ReturnType<(typeof import("./editor-visual"))["montarCrepe"]>> | null;
    readonly modoMarkdown: boolean;
    readonly editando: boolean;
    readonly guardando: boolean;
    readonly cargandoVisual: boolean;
    readonly sesionEdicion: number;
  };
  textarea: HTMLTextAreaElement;
  indice: () => PaginaIndice[];
  corteEdicion: () => AbortSignal;
  contar: (n: number) => void;
  contenidoActivo: () => string;
  previaViva: () => void;
  actualizarSinGuardar: () => void;
  preguntar: (dialogo: HTMLDialogElement) => Promise<boolean>;
  errorEditor: (texto: string) => void;
  mostrarEstado: (texto: string) => void;
  enfocarActivo: () => void;
}

export function conectarInsertar({ proyecto, disciplina, etiqueta, senal, ed, textarea, indice, corteEdicion, contar, contenidoActivo, previaViva, actualizarSinGuardar, preguntar, errorEditor, mostrarEstado, enfocarActivo }: OpcionesInsertar) {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const escuchar = (el: EventTarget, tipo: string, fn: (e: any) => unknown, captura = false) => el.addEventListener(tipo, fn, { signal: senal, capture: captura });
  const btnInsertarPdf = $<HTMLButtonElement>("[data-hw-insertar-pdf]");
  const inputPdf = $<HTMLInputElement>("[data-hw-archivo-pdf]");
  const btnInsertarKicad = $<HTMLButtonElement>("[data-hw-insertar-kicad]");
  const inputKicad = $<HTMLInputElement>("[data-hw-archivo-kicad]");
  const btnInsertarModelo = $<HTMLButtonElement>("[data-hw-insertar-modelo]");
  const inputModelo = $<HTMLInputElement>("[data-hw-archivo-modelo]");
  const btnInsertarBom = $<HTMLButtonElement>("[data-hw-insertar-bom]");
  const inputBom = $<HTMLInputElement>("[data-hw-archivo-bom]");
  const inputArchivo = $<HTMLInputElement>("#hw-archivo");
  const inputImagen = $<HTMLInputElement>("[data-hw-archivo-imagen]");
  const lblSubiendo = $("[data-hw-subiendo]");
  const menuInsertarEl = $("#hw-insertar-menu");
  const contVisual = $("[data-hw-visual]");

  function insertar(texto: string): boolean {
    if (ed.guardando) return false;
    if (!ed.modoMarkdown && ed.visual) {
      const ok = ed.visual.insertarMarkdown(texto, { enLinea: true });
      actualizarSinGuardar();
      return ok;
    }
    const { value, selectionStart: ini, selectionEnd: fin } = textarea;
    const r = ini === fin && fotoEnParrafo(value, ini, texto) ? insertarBloqueTexto(value, ini, texto) : insertarEnTexto(value, ini, fin, texto);
    textarea.value = r.texto;
    textarea.setSelectionRange(r.cursor, r.cursor);
    previaViva();
    actualizarSinGuardar();
    return true;
  }

  const { subir, subirVarios, fila, pintarFallos } = conectarSubidas({
    proyecto,
    disciplina,
    senal,
    corteEdicion,
    mismaEdicion: () => {
      const sesion = ed.sesionEdicion;
      return () => sesion === ed.sesionEdicion && ed.editando;
    },
    bloqueada: () => insercionBloqueada(ed.guardando, ed.cargandoVisual) || ed.guardando,
    contar,
    insertar,
    errorEditor,
    mostrarEstado,
    enfocarActivo,
  });

  // Inserta un bloque (```pdf o ```bom) en el cursor, separado por líneas en blanco, y refresca la vista previa.
  function insertarBloqueEnTexto(bloque: string) {
    if (ed.guardando) return;
    if (!ed.modoMarkdown && ed.visual) {
      ed.visual.insertarMarkdown(bloque);
      actualizarSinGuardar();
      return;
    }
    const r = insertarBloqueTexto(textarea.value, textarea.selectionStart, bloque);
    textarea.value = r.texto;
    textarea.setSelectionRange(r.cursor, r.cursor);
    textarea.dispatchEvent(new Event("input"));
  }
  const elegirPagina = conectarEnlazar({ proyecto, disciplina, etiqueta, senal, indice });
  // Lo seleccionado pasa a ser el texto del enlace. Si abarca varias líneas no se toca: el enlace va detrás.
  function textoElegido(): string {
    if (!ed.modoMarkdown && ed.visual) return ed.visual.textoSeleccionado();
    const { selectionStart: a, selectionEnd: b } = textarea;
    const texto = textarea.value.slice(a, b);
    if (!texto.includes("\n")) {
      // Los espacios de los extremos no entran en el enlace, que reemplaza la selección.
      const desde = a + texto.length - texto.trimStart().length;
      if (texto.trim()) textarea.setSelectionRange(desde, desde + texto.trim().length);
      return texto.trim();
    }
    textarea.setSelectionRange(b, b);
    return "";
  }
  // Acciones del catálogo que meten un texto fijo o abren el diseñador de Mermaid; las demás tienen su propio manejador.
  escuchar(menuInsertarEl, "click", async (e) => {
    const x = CATALOGO_INSERTAR.find(({ id }) => (e.target as Element).closest(selectorInsercion(id)));
    if (!x || insercionBloqueada(ed.guardando, ed.cargandoVisual)) return;
    if (x.id === "texto" && !ed.modoMarkdown && ed.visual) ed.visual.nuevoParrafo();
    else if ("md" in x) {
      insertarBloqueEnTexto(x.md);
      enfocarActivo();
    } else if (x.id === "enlace") {
      const sesion = ed.sesionEdicion;
      const destino = await elegirPagina();
      if (sesion !== ed.sesionEdicion || !ed.editando) return;
      if (destino && !insertar(mdEnlace(destino, textoElegido()))) errorEditor("No se pudo poner el enlace dentro de un bloque de código. Coloca el cursor fuera e inténtalo de nuevo.");
      enfocarActivo();
    } else if (x.id === "mermaid") {
      const sesion = ed.sesionEdicion;
      try {
        const [{ abrirDisenador }, { PLANTILLA_MERMAID }, { dibujarMermaidTexto }] = await Promise.all([import("../lib/mermaid-disenador-ui"), import("../lib/mermaid-disenador"), import("./mermaid")]);
        const texto = await abrirDisenador({ texto: PLANTILLA_MERMAID, dibujar: dibujarMermaidTexto });
        if (!texto?.trim() || sesion !== ed.sesionEdicion || !ed.editando) return;
        insertarBloqueEnTexto(`\`\`\`mermaid\n${texto.trimEnd()}\n\`\`\`\n`);
        enfocarActivo();
      } catch {
        errorEditor(mensajeError("red"));
      }
    }
  });
  const btnInsertarImagen = $<HTMLButtonElement>("[data-hw-insertar-imagen]");
  escuchar(btnInsertarImagen, "click", () => {
    if (!insercionBloqueada(ed.guardando, ed.cargandoVisual)) inputImagen.click();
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
    if (!datos || ed.guardando || dlgPieza.open) return null;
    piezaEstado.value = datos.estado ?? "";
    piezaRevision.value = datos.revision ?? "";
    if (!(await preguntar(dlgPieza))) return null;
    const estado = piezaEstado.value;
    const revision = piezaRevision.value.trim();
    if (estado === (datos.estado ?? "") && revision === (datos.revision ?? "")) return null;
    return cambiarPieza(texto, { revision, estado });
  }

  escuchar(btnInsertarPdf, "click", () => {
    if (!ed.guardando) inputPdf.click();
  });
  escuchar(inputPdf, "change", async () => {
    const archivo = inputPdf.files?.[0];
    inputPdf.value = "";
    if (!archivo || ed.guardando) return;
    contar(1);
    try {
      await subir(archivo, undefined, { tipos: ["pdf"], alSubir: (id) => insertarBloqueEnTexto(bloquePdf({ archivo: id, titulo: tituloDeArchivo(archivo.name) })) });
    } finally {
      contar(-1);
    }
    enfocarActivo();
  });
  escuchar(btnInsertarKicad, "click", () => {
    if (!ed.guardando) inputKicad.click();
  });
  escuchar(inputKicad, "change", async () => {
    const lista = [...(inputKicad.files ?? [])];
    inputKicad.value = "";
    if (!lista.length || ed.guardando) return;
    errorEditor("");
    mostrarEstado("");
    const sel = archivosKicad(lista);
    if (!sel.ok) {
      errorEditor(sel.error);
      return;
    }
    const sesion = ed.sesionEdicion;
    contar(1);
    try {
      let archivo = "";
      let respaldo = "";
      if (!(await subir(sel.kicad as File, undefined, { tipos: ["kicad_sch", "kicad_pcb"], alSubir: (id) => (archivo = id) }))) return;
      if (sesion !== ed.sesionEdicion || !ed.editando) return;
      if (sel.respaldo && !(await subir(sel.respaldo as File, undefined, { tipos: ["pdf", "svg"], alSubir: (id) => (respaldo = id) }))) return;
      if (sesion !== ed.sesionEdicion || !ed.editando) return;
      insertarBloqueEnTexto(bloqueKicad({ archivo, respaldo, titulo: tituloDeArchivo(sel.kicad.name) }));
    } finally {
      contar(-1);
    }
    enfocarActivo();
  });
  // Modelo 3D: la validación y el bloque viven en hardware-insertar-modelo. Como con KiCad, si al terminar la subida el
  // editor se cerró o es otra sesión, el bloque no se inserta.
  conectarInsertarModelo({
    boton: btnInsertarModelo,
    input: inputModelo,
    escuchar,
    guardando: () => ed.guardando,
    subir: (archivo, bloque) => {
      const sesion = ed.sesionEdicion;
      const alSubir = (id: string) => {
        if (sesion === ed.sesionEdicion && ed.editando) bloque.alSubir(id);
      };
      return subir(archivo as File, undefined, { tipos: bloque.tipos, alSubir });
    },
    insertar: insertarBloqueEnTexto,
    error: errorEditor,
    subidas: contar,
    enfocar: enfocarActivo,
  });
  escuchar(btnInsertarBom, "click", () => {
    if (!ed.guardando) inputBom.click();
  });
  escuchar(inputBom, "change", async () => {
    const archivo = inputBom.files?.[0];
    inputBom.value = "";
    if (!archivo || ed.guardando) return;
    errorEditor("");
    mostrarEstado("");
    let texto = "";
    let cabeBom: (typeof import("../lib/hardware-md"))["cabeBom"];
    contar(1); // bloquea Guardar mientras se lee el archivo
    try {
      ({ cabeBom } = await import("../lib/hardware-md"));
      texto = archivo.size <= 64 * 1024 ? await archivo.text() : "";
    } catch {
      errorEditor(`${archivo.name}: no se pudo leer el archivo`);
      return;
    } finally {
      contar(-1);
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

  return { subir, fila, pintarFallos, editarPieza };
}
