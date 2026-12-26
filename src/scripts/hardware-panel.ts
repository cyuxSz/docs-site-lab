import { urlPagina, type PaginaIndice } from "../lib/hardware-editor";
import { ESTADOS_PIEZA, ETIQUETAS_PIEZA } from "../lib/visores";
import type { PiezaPagina } from "../lib/bloques-md";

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

// Placas y piezas con su estado y su revisión, tal como las da ?piezas=1. Lo roto va primero; sin piezas no hay sección.
const ORDEN_ESTADO = ["rota", "en uso", "repuesto", "obsoleta", ""];
export function pintarPiezas(panel: HTMLElement, proyecto: string, disciplina: string, datos: unknown, parcial = false) {
  const caja = panel.querySelector<HTMLElement>("[data-hw-panel-piezas]");
  if (!caja) return;
  const piezas = (Array.isArray(datos) ? (datos as (PiezaPagina & { slug: string; pagina: string })[]) : [])
    .filter((p) => p && typeof p.slug === "string" && ORDEN_ESTADO.includes(p.estado))
    .sort((a, b) => ORDEN_ESTADO.indexOf(a.estado) - ORDEN_ESTADO.indexOf(b.estado));
  caja.hidden = !piezas.length && !parcial;
  const doc = panel.ownerDocument;
  caja.querySelector("[data-hw-panel-piezas-resumen]")!.textContent = ESTADOS_PIEZA
    .map((e) => ({ e, n: piezas.filter((p) => p.estado === e).length }))
    .filter(({ n }) => n)
    .map(({ e, n }) => `${ETIQUETAS_PIEZA[e]}: ${n}`)
    .concat(parcial ? "El área tiene muchas páginas: no se revisaron todas" : [])
    .join(" · ");
  caja.querySelector("[data-hw-panel-piezas-lista]")!.replaceChildren(...piezas.map((p) => {
    const item = doc.createElement("li");
    const enlace = doc.createElement("a");
    enlace.href = urlPagina(proyecto, disciplina, p.slug);
    enlace.textContent = p.titulo || (p.tipo === "kicad" ? "Archivo de KiCad" : "Modelo 3D");
    const detalle = doc.createElement("span");
    detalle.textContent = [p.estado && ETIQUETAS_PIEZA[p.estado], p.revision && `Revisión ${p.revision}`, `Página «${p.pagina}»`].filter(Boolean).join(" · ");
    if (p.estado === "rota") detalle.className = "hw-pieza-rota";
    item.append(enlace, detalle);
    return item;
  }));
}
