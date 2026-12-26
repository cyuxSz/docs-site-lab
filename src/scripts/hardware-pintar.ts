// Pinta el Markdown de una página de hardware en la lectura, la vista previa o un diálogo, con sus diagramas y visores.
import { mensajeError } from "../lib/hardware-editor";
import type { PaginaHw } from "./hardware-editor";
import { dibujarMermaidEn } from "./mermaid";

interface OpcionesPintar {
  proyecto: string;
  /** Donde se lee la página: es la única que lleva anclas en los encabezados. */
  lectura: HTMLElement;
  /** Vista previa del editor: sus fallos se avisan en el propio editor. */
  previa: HTMLElement;
  paginaActual: () => PaginaHw | null;
  mostrarError: (texto: string) => void;
  errorEditor: (texto: string) => void;
}

export function conectarPintar({ proyecto, lectura, previa, paginaActual, mostrarError, errorEditor }: OpcionesPintar) {
  // Render del Markdown en el navegador (marked + DOMPurify), carga diferida y memoizada. Se dispara al iniciar,
  // en paralelo con el primer fetch del índice.
  let cargaRender: Promise<ReturnType<typeof import("../lib/hardware-md").crearRenderizador> & { montarVisores: typeof import("../lib/hardware-md").montarVisores; anclar: typeof import("../lib/hardware-md").anclarEncabezados }> | null = null;
  // Contador de generación por destino: una pintura que esperaba la carga y ya fue superada no publica ni monta nada.
  const generacionPintura = new WeakMap<HTMLElement, number>();
  function cargarRender() {
    // Con { proyecto } los bloques ```diagrama se ven como figuras; crearRenderizador(window) sin opciones sigue valiendo (los muestra como código).
    cargaRender ??= import("../lib/hardware-md").then((m) => ({ ...m.crearRenderizador(window, { proyecto }), montarVisores: m.montarVisores, anclar: m.anclarEncabezados }));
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
      if (destino === lectura) r.anclar(frag, md); // los enlaces del buscador llevan a la sección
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
      void montarVisores(destino, md, { proyecto, slug: paginaActual()?.slug ?? "", vistaPrevia: destino === previa, descargar: descargarCsv });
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
  // Tras un fallo de carga: la próxima pintura vuelve a pedir el módulo.
  const olvidarRender = () => {
    cargaRender = null;
  };
  // Una pintura en curso sobre este destino ya no debe publicarse.
  const anularPintura = (destino: HTMLElement) => void generacionPintura.set(destino, (generacionPintura.get(destino) ?? 0) + 1);

  return { pintarMd, cargarRender, olvidarRender, anularPintura };
}
