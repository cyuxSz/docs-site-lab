import { urlPagina, type PaginaIndice } from "../lib/hardware-editor";

// Solo clasifica coincidencias con los slugs de las plantillas de esta área. No crea
// páginas ni supone que existen: los únicos enlaces nacen del índice del Worker.
const electronica = [
  { titulo: "Circuitos y placas", slugs: ["arquitectura", "esquematicos", "pcb"] },
  { titulo: "Potencia y conexiones", slugs: ["potencia", "cableado", "pinout", "sensores-actuadores"] },
  { titulo: "Materiales y pruebas", slugs: ["bom", "pruebas", "problemas"] },
];
const mecanica = [
  { titulo: "Estructura y montaje", slugs: ["ensamble", "subensambles", "montaje"] },
  { titulo: "Piezas y materiales", slugs: ["piezas-planos", "materiales", "bom"] },
  { titulo: "Sellado y mantenimiento", slugs: ["sellado", "hidrodinamica", "mantenimiento"] },
];

export function pintarPanelHardware(panel: HTMLElement, proyecto: string, disciplina: string, indice: PaginaIndice[] | null) {
  const aviso = panel.querySelector<HTMLElement>("[data-hw-panel-aviso]")!;
  const grupos = panel.querySelector<HTMLElement>("[data-hw-panel-grupos]")!;
  const categorias = disciplina === "electronica" ? electronica : mecanica;
  const paginas = indice ?? [];
  const conocidas = new Set(categorias.flatMap(({ slugs }) => slugs));
  const listas = categorias.map(({ titulo, slugs }) => ({ titulo, paginas: paginas.filter(({ slug }) => slugs.includes(slug)) }));
  const otras = paginas.filter(({ slug }) => !conocidas.has(slug));
  if (otras.length) listas.push({ titulo: "Otras páginas", paginas: otras });
  const mensaje = indice === null
    ? "No se pudieron cargar las páginas. Revisa tu conexión o tu sesión y vuelve a cargar. Estas son secciones sugeridas."
    : !paginas.length
      ? "Todavía no hay páginas en esta área. Estas son secciones sugeridas."
      : "";
  aviso.textContent = mensaje;
  aviso.hidden = !mensaje;

  const doc = panel.ownerDocument;
  grupos.replaceChildren(...listas.map(({ titulo, paginas }, i) => {
    const seccion = doc.createElement("section");
    const encabezado = doc.createElement("h2");
    encabezado.id = "hw-panel-grupo-" + i;
    encabezado.textContent = titulo;
    seccion.setAttribute("aria-labelledby", encabezado.id);
    seccion.append(encabezado);
    if (!paginas.length) {
      if (indice !== null) {
        const vacio = doc.createElement("p");
        vacio.textContent = "Sin páginas en esta sección.";
        seccion.append(vacio);
      }
      return seccion;
    }
    const lista = doc.createElement("ul");
    for (const pagina of paginas) {
      const item = doc.createElement("li");
      const enlace = doc.createElement("a");
      enlace.href = urlPagina(proyecto, disciplina, pagina.slug);
      enlace.textContent = pagina.titulo;
      item.append(enlace);
      lista.append(item);
    }
    seccion.append(lista);
    return seccion;
  }));
}
