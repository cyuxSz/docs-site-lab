// Diálogo del diseñador de Mermaid: texto a la izquierda, vista previa en vivo a la derecha y tres botones que escriben el
// texto. Se construye solo con createElement/textContent; el dibujo llega inyectado (este módulo no importa Mermaid).
import { FORMAS, MAX_ETIQUETA, PLANTILLA_MERMAID, anadirFlecha, anadirNodo, cambiarForma, esFlowchart, listarNodos, mostrarEtiqueta } from "./mermaid-disenador.ts";

export interface OpcionesDisenador {
  doc?: Document;
  texto?: string;
  dibujar: (destino: HTMLElement, texto: string) => Promise<boolean>;
  retardo?: number;
}

// Mermaid (useMaxWidth) deja width 100% y max-width en px: en el diseñador se fija el ancho natural para que el diagrama ancho se desplace
// dentro de la vista en lugar de encogerse. Solo aquí: el editor visual comparte el dibujo pero conserva su max-width.
export function fijarAnchoNatural(destino: HTMLElement): void {
  const svg = destino.querySelector("svg");
  if (!svg) return;
  const natural = parseFloat(svg.style.maxWidth) || parseFloat((svg.getAttribute("viewBox") ?? "").split(/[\s,]+/)[2]);
  if (!(natural > 0)) return;
  svg.style.maxWidth = "none";
  svg.style.width = `${natural}px`;
}

const AVISO_CON_ULTIMO = "No se puede dibujar este texto. Se muestra el último diagrama válido.";
const AVISO_SIN_ULTIMO = "No se puede dibujar este texto.";
const NOTA = "Los botones solo funcionan con un flowchart (flowchart o graph). Puedes seguir editando el texto a mano.";
let contador = 0;

export function abrirDisenador(opciones: OpcionesDisenador): Promise<string | null> {
  const doc = opciones.doc ?? document;
  const retardo = opciones.retardo ?? 250;
  const prefijo = `mdis-${++contador}`;
  const previo = doc.activeElement as HTMLElement | null;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, clase?: string, texto?: string) => {
    const e = doc.createElement(tag);
    if (clase) e.className = clase;
    if (texto !== undefined) e.textContent = texto;
    return e;
  };
  const boton = (texto: string, clase: string) => {
    const b = el("button", clase, texto);
    b.type = "button";
    return b;
  };
  // Campo con su <label for> hermano (no envolvente).
  const campo = <T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(grupo: HTMLElement, rotulo: string, control: T, nombre: string): T => {
    control.name = nombre;
    control.id = `${prefijo}-${nombre}`;
    const l = el("label", undefined, rotulo);
    l.htmlFor = control.id;
    const caja = el("div", "mdis-campo");
    caja.append(l, control);
    grupo.append(caja);
    return control;
  };
  const entrada = () => {
    const i = el("input");
    i.type = "text";
    i.maxLength = MAX_ETIQUETA;
    i.autocomplete = "off";
    return i;
  };

  const dialogo = el("dialog", "mermaid-disenador");
  const titulo = el("h2", "mdis-titulo", "Diagrama Mermaid");
  titulo.id = `${prefijo}-titulo`;
  dialogo.setAttribute("aria-labelledby", titulo.id);

  // Barra de tres acciones.
  const barra = el("div", "mdis-barra");
  const grupoNodo = el("div", "mdis-grupo");
  grupoNodo.setAttribute("data-accion", "nodo");
  const nodoTexto = campo(grupoNodo, "Texto del nodo", entrada(), "nodo-texto");
  const botonNodo = boton("Añadir nodo", "btn");
  botonNodo.setAttribute("data-hacer", "nodo");
  grupoNodo.append(botonNodo);

  const grupoFlecha = el("div", "mdis-grupo");
  grupoFlecha.setAttribute("data-accion", "flecha");
  const flechaDe = campo(grupoFlecha, "De", el("select"), "flecha-de");
  const flechaA = campo(grupoFlecha, "A", el("select"), "flecha-a");
  const flechaTexto = campo(grupoFlecha, "Etiqueta (opcional)", entrada(), "flecha-texto");
  const botonFlecha = boton("Añadir flecha", "btn");
  botonFlecha.setAttribute("data-hacer", "flecha");
  grupoFlecha.append(botonFlecha);

  const grupoForma = el("div", "mdis-grupo");
  grupoForma.setAttribute("data-accion", "forma");
  const formaNodo = campo(grupoForma, "Nodo", el("select"), "forma-nodo");
  const formaTipo = campo(grupoForma, "Forma", el("select"), "forma-tipo");
  for (const f of FORMAS) {
    const o = el("option", undefined, f.nombre);
    o.value = f.id;
    formaTipo.append(o);
  }
  const botonForma = boton("Cambiar forma", "btn");
  botonForma.setAttribute("data-hacer", "forma");
  grupoForma.append(botonForma);
  barra.append(grupoNodo, grupoFlecha, grupoForma);

  // Texto y vista previa.
  const cuerpo = el("div", "mdis-cuerpo");
  const colTexto = el("div", "mdis-col");
  const area = campo(colTexto, "Texto Mermaid", el("textarea"), "mermaid-texto");
  area.setAttribute("spellcheck", "false");
  area.value = opciones.texto ?? PLANTILLA_MERMAID;
  const nota = el("p", "mdis-nota", NOTA);
  nota.hidden = true;
  colTexto.append(nota);
  const colVista = el("div", "mdis-col");
  const rotuloVista = el("p", "mdis-rotulo", "Vista previa");
  rotuloVista.id = `${prefijo}-rotulo`;
  const vista = el("div", "mdis-vista");
  vista.setAttribute("role", "group");
  vista.setAttribute("aria-label", "Vista previa");
  vista.setAttribute("aria-labelledby", rotuloVista.id);
  const aviso = el("p", "mdis-aviso");
  aviso.setAttribute("role", "status");
  aviso.textContent = "Cargando vista previa…";
  colVista.append(rotuloVista, vista, aviso);
  cuerpo.append(colTexto, colVista);

  const pie = el("div", "mdis-pie");
  const cancelar = boton("Cancelar", "btn");
  cancelar.setAttribute("data-cerrar", "cancelar");
  const usar = boton("Usar diagrama", "btn btn-primary");
  usar.setAttribute("data-cerrar", "usar");
  pie.append(cancelar, usar);

  dialogo.append(titulo, barra, cuerpo, pie);

  // Selectores de nodos y estado de la barra: se ponen al día con cada cambio del texto, sin esperar al retardo.
  const selectores = [flechaDe, flechaA, formaNodo];
  const controlesBarra = [nodoTexto, botonNodo, flechaDe, flechaA, flechaTexto, botonFlecha, formaNodo, formaTipo, botonForma];
  let firma = "";
  const sincronizar = () => {
    const texto = area.value;
    const flow = esFlowchart(texto);
    for (const c of controlesBarra) c.disabled = !flow;
    nota.hidden = flow;
    const nodos = listarNodos(texto);
    if (flow && nodos.length === 0) botonFlecha.disabled = botonForma.disabled = true;
    botonNodo.setAttribute("aria-disabled", nodoTexto.value.trim() === "" ? "true" : "false");
    const nueva = JSON.stringify(nodos);
    if (nueva === firma) return;
    firma = nueva;
    selectores.forEach((s, k) => {
      const elegido = s.value;
      s.replaceChildren();
      for (const n of nodos) {
        const o = el("option", undefined, n.etiqueta === n.id ? n.id : `${n.id} — ${mostrarEtiqueta(n.etiqueta)}`);
        o.value = n.id;
        s.append(o);
      }
      if (nodos.some((n) => n.id === elegido)) s.value = elegido;
      else if (k === 1 && nodos.length > 1) s.value = nodos[1].id;
    });
  };

  // Vista previa: cada dibujo va a un elemento nuevo; solo el último válido queda en la vista.
  let hecho = false;
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  let ultimoPedido: string | null = null;
  let numero = 0;
  let valido: HTMLElement | null = null;
  const dibujarAhora = async () => {
    temporizador = undefined;
    const texto = area.value;
    if (hecho || texto === ultimoPedido) return;
    ultimoPedido = texto;
    const mio = ++numero;
    const destino = el("div", "mdis-trabajo");
    vista.append(destino);
    let ok = false;
    try {
      ok = await opciones.dibujar(destino, texto);
    } catch {
      ok = false;
    }
    if (hecho || mio !== numero) {
      destino.remove();
      return;
    }
    if (ok) {
      fijarAnchoNatural(destino);
      valido?.remove();
      valido = destino;
      destino.classList.remove("mdis-trabajo");
      aviso.textContent = "";
    } else {
      destino.remove();
      aviso.textContent = valido ? AVISO_CON_ULTIMO : AVISO_SIN_ULTIMO;
    }
  };
  const programar = () => {
    if (temporizador !== undefined) clearTimeout(temporizador);
    temporizador = setTimeout(() => void dibujarAhora(), retardo);
  };
  const cambio = () => {
    sincronizar();
    programar();
  };

  area.addEventListener("input", cambio);
  nodoTexto.addEventListener("input", sincronizar);
  const aplicar = (nuevo: string, limpiar: HTMLInputElement | null) => {
    if (nuevo === area.value) return;
    area.value = nuevo;
    if (limpiar) limpiar.value = "";
    cambio();
  };
  botonNodo.addEventListener("click", () => {
    if (botonNodo.disabled || nodoTexto.value.trim() === "") return;
    aplicar(anadirNodo(area.value, nodoTexto.value), nodoTexto);
  });
  botonFlecha.addEventListener("click", () => {
    if (botonFlecha.disabled) return;
    aplicar(anadirFlecha(area.value, flechaDe.value, flechaA.value, flechaTexto.value), flechaTexto);
  });
  botonForma.addEventListener("click", () => {
    if (botonForma.disabled) return;
    aplicar(cambiarForma(area.value, formaNodo.value, formaTipo.value), null);
  });
  // Intro en un campo de texto de la barra = pulsar el botón de su grupo.
  for (const [campoTexto, b] of [[nodoTexto, botonNodo], [flechaTexto, botonFlecha]] as const) {
    campoTexto.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      b.click();
    });
  }

  return new Promise<string | null>((resolver) => {
    const terminar = (valor: string | null) => {
      if (hecho) return;
      hecho = true;
      if (temporizador !== undefined) clearTimeout(temporizador);
      try {
        if (dialogo.hasAttribute("open")) dialogo.close();
      } catch {
        /* ya cerrado */
      }
      dialogo.remove();
      if (previo?.isConnected) previo.focus();
      resolver(valor);
    };
    cancelar.addEventListener("click", () => terminar(null));
    usar.addEventListener("click", () => {
      const t = area.value.replace(/\s+$/, "");
      terminar(t.trim() === "" ? null : t);
    });
    dialogo.addEventListener("cancel", () => terminar(null));
    dialogo.addEventListener("close", () => terminar(null));

    doc.body.append(dialogo);
    sincronizar();
    dialogo.showModal();
    area.focus();
    void dibujarAhora();
  });
}
