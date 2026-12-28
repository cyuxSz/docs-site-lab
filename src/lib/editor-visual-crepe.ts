// Montaje de Milkdown Crepe para las páginas de hardware (sin CSS: corre también en Node/jsdom). Usa CrepeBuilder y solo las
// subrutas de las funciones activas (nunca la entrada completa de Crepe), para no arrastrar las funciones que no se usan.
import { CrepeBuilder } from "@milkdown/crepe/builder";
import { blockEdit } from "@milkdown/crepe/feature/block-edit";
import { codeMirror } from "@milkdown/crepe/feature/code-mirror";
import { cursor } from "@milkdown/crepe/feature/cursor";
import { linkTooltip } from "@milkdown/crepe/feature/link-tooltip";
import { listItem } from "@milkdown/crepe/feature/list-item";
import { placeholder } from "@milkdown/crepe/feature/placeholder";
import { table } from "@milkdown/crepe/feature/table";
import { toolbar } from "@milkdown/crepe/feature/toolbar";
import { commandsCtx, editorViewCtx, editorViewOptionsCtx, parserCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import { indentPlugin } from "@milkdown/kit/plugin/indent";
import { uploadConfig } from "@milkdown/kit/plugin/upload";
import { addBlockTypeCommand, clearTextInCurrentBlockCommand, codeBlockSchema } from "@milkdown/kit/preset/commonmark";
import { Slice } from "@milkdown/kit/prose/model";
import { TextSelection } from "@milkdown/kit/prose/state";
import { insert, replaceAll } from "@milkdown/kit/utils";
import { languages } from "@codemirror/language-data";
import { defaultHandlers } from "mdast-util-to-markdown";
import { abrirDisenador } from "./mermaid-disenador-ui.ts";
import { PLANTILLA_MERMAID } from "./mermaid-disenador.ts";
import { dibujarMermaidTexto } from "../scripts/mermaid.ts";
import { CATALOGO_INSERTAR } from "./catalogo-insertar.ts";
import { EJEMPLO_FLUJO, ETIQUETA_EDITOR, LENGUAJES_CODEMIRROR, nombrarBotonesTabla, OPCIONES_MARKDOWN, TEXTOS } from "./editor-visual.ts";

type Manejador = (node: any, parent: any, state: any, info: any) => string;

// Milkdown escribe una barra invertida delante de cada & en las URLs de /api/archivos/?proyecto=...&id=..., y eso cambiaría
// el Markdown guardado. Solo para esas URLs (caracteres seguros) se serializa con un marcador y se devuelve la URL tal cual;
// el resto sigue con el manejador por defecto.
const URL_ARCHIVO = /^\/api\/archivos\/\?[\w=&%.~-]*(?:#[\w=&%.,:/?@!$'*+;~-]*)?$/; // mismo #ancla que conserva importar-plan.ts
function manejadorConUrlIntacta(base: Manejador): Manejador {
  return (node, parent, state, info) => {
    const url = String(node?.url ?? "");
    if (!URL_ARCHIVO.test(url)) return base(node, parent, state, info);
    // Marcador aleatorio por llamada (no puede aparecer en el alt ni en la etiqueta); se sustituye solo su última aparición.
    const marca = `zzurl${Math.random().toString(36).slice(2)}${Date.now().toString(36)}zz`;
    const salida = base({ ...node, url: marca }, parent, state, info);
    const i = salida.lastIndexOf(marca);
    return i < 0 ? salida : salida.slice(0, i) + url + salida.slice(i + marca.length);
  };
}

const fotoAparte = (p: any, sel: any): boolean =>
  p.childCount === 1 && p.firstChild.type.name === "image" && sel.empty && sel.$from.depth === 1 && sel.$from.parent.content.size > 0 && sel.$from.parentOffset === sel.$from.parent.content.size;
// Milkdown marca con <br /> los párrafos y celdas vacíos. Al guardar, los párrafos vacíos de la página se omiten y los demás
// (celdas, listas, citas) quedan sin contenido; un <br> que acompaña a otro texto se conserva.
const vacio = (n: any) => n.type === "paragraph" && n.children.length === 1 && n.children[0].type === "html" && /^<br\s*\/?>$/i.test(n.children[0].value);
const sinMarcas = (n: any): any => (n.children ? { ...n, children: vacio(n) ? [] : n.children.map(n.type === "listItem" && typeof n.checked === "boolean" ? textoDeTarea : sinMarcas) } : n);
// «- [ ]» sin nada detrás deja de ser una tarea al volver a leerla: la tarea vacía lleva un espacio codificado.
const textoDeTarea = (n: any, i: number): any => {
  const limpio = sinMarcas(n);
  const sinTexto = i === 0 && n.type === "paragraph" && limpio.children.every((c: any) => c.type === "text" && !c.value.trim());
  return sinTexto ? { ...n, children: [{ type: "html", value: "&#x20;" }] } : limpio;
};
const raizSinVacios: Manejador = (raiz, parent, state, info) => defaultHandlers.root(sinMarcas({ ...raiz, children: raiz.children.filter((n: any) => !vacio(n)) }), parent, state, info);

const ELEMENTOS_TABULABLES = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

// Tab en un párrafo, encabezado o cita saca el foco del editor (siguiente botón de acción; Mayús+Tab, el anterior al editor), en
// vez de caer en los botones internos de los bloques de código. En listas (sangrar), tablas y código no actúa: lo resuelven ellos.
function tabFueraDelEditor(e: KeyboardEvent, vista: any, raiz: HTMLElement) {
  if (e.key !== "Tab" || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.target !== vista.dom) return;
  const { $from } = vista.state.selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return;
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d).type.name;
    if (n === "list_item" || n.startsWith("table")) return;
  }
  if (moverFoco(e, raiz)) e.preventDefault();
}

// Mueve el foco al primer botón de acción tras el editor (Mayús+Tab: al control anterior). Devuelve false si no hay destino.
function moverFoco(e: KeyboardEvent, raiz: HTMLElement): boolean {
  const doc = raiz.ownerDocument;
  const candidatos = Array.from(doc.querySelectorAll<HTMLElement>(ELEMENTOS_TABULABLES)).filter(
    (el) => !raiz.contains(el) && !(el as HTMLButtonElement).disabled && !el.closest("[hidden]") && el.tabIndex >= 0,
  );
  const SIGUIENTE = 4; // Node.DOCUMENT_POSITION_FOLLOWING
  const despues = candidatos.filter((el) => raiz.compareDocumentPosition(el) & SIGUIENTE);
  const destino = e.shiftKey ? candidatos.filter((el) => !despues.includes(el)).pop() : despues[0];
  if (!destino) return false;
  destino.focus();
  return true;
}

// Esc y luego Tab sale del editor desde cualquier sitio. En captura: las teclas de CodeMirror no llegan a `vista.dom`. Esc solo
// vale para la tecla siguiente. No se enfoca el editor desde aquí (en jsdom provoca un bucle de medidas).
function escLuegoTab(raiz: HTMLElement) {
  let armado = false;
  raiz.addEventListener(
    "keydown",
    (e) => {
      const k = e as KeyboardEvent;
      if (["Shift", "Control", "Alt", "Meta"].includes(k.key)) return;
      const salir = armado && k.key === "Tab" && !k.ctrlKey && !k.altKey && !k.metaKey;
      armado = k.key === "Escape";
      if (salir && moverFoco(k, raiz)) {
        k.preventDefault();
        k.stopPropagation();
      }
    },
    true,
  );
  // Si el foco sale del editor (o se pierde), Esc deja de valer; dentro de la raíz (ProseMirror y CodeMirror) sigue armado.
  raiz.addEventListener("focusout", (e) => {
    const destino = (e as FocusEvent).relatedTarget as Node | null;
    if (!destino || !raiz.contains(destino)) armado = false;
  });
}

// Los botones internos de Crepe (p. ej. «Modificar» de las tarjetas) no llevan type: dentro de un <form> enviarían el formulario.
function botonesSinSubmit(raiz: HTMLElement) {
  raiz.addEventListener(
    "click",
    (e) => {
      const b = (e.target as Element | null)?.closest?.("button");
      if (b && raiz.contains(b) && b.type === "submit") b.setAttribute("type", "button");
    },
    true,
  );
}

// Icono del ítem «Diagrama de flujo»: SVG fijo sin xmlns, que hereda el color del menú.
const ICONO_FLUJO = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="6" rx="1" fill="none"/><rect x="14" y="15" width="7" height="6" rx="1" fill="none"/><path d="M10 6h4a3 3 0 0 1 3 3v6" fill="none"/></svg>';

// Icono del ítem «Diagrama Mermaid»: SVG fijo sin xmlns, que hereda el color del menú.
const ICONO_MERMAID = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3" fill="none"/><path d="M12 18l3-6 3 6z" fill="none"/><path d="M8.5 8.5l3 3M15 12V9a3 3 0 0 0-3-3h-3" fill="none"/></svg>';

// Iconos de las acciones del portal en el menú «/»: imagen, archivo y dibujo.
const trazo = (dentro: string) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${dentro}</svg>`;
const ICONO_IMAGEN = trazo('<rect x="3" y="5" width="18" height="14" rx="2" fill="none"/><path d="M4 17l5-5 4 4 3-3 4 4" fill="none"/>');
const ICONO_ARCHIVO = trazo('<path d="M6 3h8l4 4v14H6z" fill="none"/><path d="M14 3v4h4" fill="none"/>');
const ICONO_DIBUJO = trazo('<path d="M4 20l1-4L16 5l3 3L8 19z" fill="none"/>');

type Grupo = { addItem(clave: string, item: any): unknown };
type Constructor = { getGroup(clave: string): Grupo; addGroup?(clave: string, etiqueta: string): Grupo };
export interface OpcionesMenu {
  // Acción del portal elegida en el menú «/» (id del catálogo): la misma que la del botón «Insertar».
  insertar?: (id: string) => void;
  abrirDisenador?: (texto: string) => Promise<string | null>;
}

// Diseñador real: el panel del portal con el dibujo strict de scripts/mermaid.ts.
const disenadorPorDefecto = (texto: string) => abrirDisenador({ texto, dibujar: dibujarMermaidTexto });

// Añade «Diagrama de flujo» y «Diagrama Mermaid» al final del grupo «Avanzado» del menú «/».
// El segundo parámetro es solo para pruebas: Crepe llama a `buildMenu` con un único argumento.
export function ampliarMenu(builder: Constructor, opciones: OpcionesMenu = {}): void {
  const grupo = builder.getGroup("advanced");
  grupo.addItem("flujo", {
    label: TEXTOS.flujo.label,
    icon: ICONO_FLUJO,
    onRun: (ctx: any) => {
      const comandos = ctx.get(commandsCtx);
      const tipo = codeBlockSchema.type(ctx);
      comandos.call(clearTextInCurrentBlockCommand.key);
      comandos.call(addBlockTypeCommand.key, { nodeType: tipo.create({ language: "flujo" }, tipo.schema.text(EJEMPLO_FLUJO)) });
    },
  });
  grupo.addItem("mermaid", {
    label: TEXTOS.mermaid.label,
    icon: ICONO_MERMAID,
    onRun: (ctx: any) => {
      const abrir = opciones.abrirDisenador ?? disenadorPorDefecto;
      const comandos = ctx.get(commandsCtx);
      comandos.call(clearTextInCurrentBlockCommand.key);
      const vista = ctx.get(editorViewCtx);
      // Bloque (ya vacío) donde estaba la «/»: ahí entra el diagrama.
      const { $from } = vista.state.selection;
      const inicio = $from.depth > 0 ? $from.before() : -1;
      void (async () => {
        try {
          const texto = await abrir(PLANTILLA_MERMAID);
          if (typeof texto !== "string" || texto.trim() === "") return;
          if (vista.isDestroyed) return;
          const tipo = codeBlockSchema.type(ctx);
          const nodo = tipo.create({ language: "mermaid" }, tipo.schema.text(texto));
          const actual = inicio >= 0 ? vista.state.doc.nodeAt(inicio) : null;
          const tr = vista.state.tr;
          if (actual?.isTextblock && actual.content.size === 0) tr.replaceWith(inicio, inicio + actual.nodeSize, nodo);
          else tr.insert(Math.min(Math.max(inicio, 0), vista.state.doc.content.size), nodo);
          vista.dispatch(tr);
        } catch {
          /* sin diseñador, editor destruido o posición ya inválida: no se inserta nada */
        }
      })();
    },
  });
  const insertar = opciones.insertar;
  if (!insertar || !builder.addGroup) return;
  const portal = builder.addGroup("portal", TEXTOS.portal.label);
  for (const x of CATALOGO_INSERTAR) {
    if ("deCrepe" in x) continue;
    portal.addItem(x.id, {
      label: x.etiqueta,
      icon: x.id === "imagen" ? ICONO_IMAGEN : x.clase === "archivo" ? ICONO_ARCHIVO : ICONO_DIBUJO,
      onRun: (ctx: any) => {
        ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key);
        insertar(x.id);
      },
    });
  }
}

export interface OpcionesCrepe {
  // Tarjeta HTML de un bloque de código (pdf, bom, diagrama) o null para dejarlo como código.
  renderizarBloque?: (lenguaje: string, contenido: string) => string | HTMLElement | null;
  alCambiar?: (markdown: string) => void;
  // Solo para pruebas: dibujo de las figuras de Mermaid (por defecto el strict del portal) y diseñador que abre «Editar diagrama».
  dibujarMermaid?: (destino: HTMLElement, texto: string) => Promise<boolean>;
  abrirDisenador?: (texto: string) => Promise<string | null>;
  insertar?: (id: string) => void;
  // «Estado y revisión» de una tarjeta de KiCad o modelo 3D: recibe el cuerpo del bloque y devuelve el nuevo (null: sin cambios).
  editarPieza?: (texto: string) => Promise<string | null>;
}

const RETARDO_DIBUJO = 40;
const FIGURA_MERMAID = "figure.hw-mermaid-previa";

// Dibuja las figuras de Mermaid que Crepe inserta (una vez cada una), redibuja las dibujadas al cambiar el tema y atiende el botón
// «Editar diagrama» con un único clic delegado. Devuelve la función que suelta observadores y oyentes.
function vistaMermaid(raiz: HTMLElement, vista: any, opciones: OpcionesCrepe): () => void {
  const doc = raiz.ownerDocument;
  const dibujar = opciones.dibujarMermaid ?? ((destino: HTMLElement, texto: string) => dibujarMermaidTexto(destino, texto));
  const abrir = opciones.abrirDisenador ?? disenadorPorDefecto;
  const vistas = new WeakSet<Element>();
  const dibujadas = new WeakMap<Element, HTMLElement>();
  let destruido = false;
  let temporizador: ReturnType<typeof setTimeout> | undefined;

  const dibujarEn = async (figura: Element, destino: HTMLElement, texto: string): Promise<boolean> => {
    try {
      return (await dibujar(destino, texto)) === true;
    } catch {
      return false;
    }
  };
  const textoDe = (figura: Element) => figura.querySelector("pre > code")?.textContent ?? "";

  const dibujarFigura = async (figura: HTMLElement) => {
    const texto = textoDe(figura);
    if (texto.trim() === "") return;
    const destino = doc.createElement("div");
    destino.className = "hw-mermaid-trabajo";
    figura.append(destino);
    const ok = await dibujarEn(figura, destino, texto);
    if (!ok || destruido || !figura.isConnected) {
      destino.remove();
      return;
    }
    destino.classList.remove("hw-mermaid-trabajo");
    const pre = figura.querySelector("pre");
    if (pre) pre.hidden = true;
    dibujadas.set(figura, destino);
  };
  const buscar = () => {
    temporizador = undefined;
    if (destruido) return;
    for (const figura of Array.from(raiz.querySelectorAll<HTMLElement>(FIGURA_MERMAID))) {
      if (vistas.has(figura)) continue;
      vistas.add(figura);
      void dibujarFigura(figura);
    }
  };
  const programar = () => {
    if (destruido || temporizador !== undefined) return;
    temporizador = setTimeout(buscar, RETARDO_DIBUJO);
  };
  const observador = new MutationObserver(programar);
  observador.observe(raiz, { childList: true, subtree: true });

  // Tema: las figuras ya dibujadas se vuelven a dibujar una vez; si falla, se queda el dibujo anterior.
  const redibujar = async (figura: HTMLElement, anterior: HTMLElement) => {
    const destino = doc.createElement("div");
    destino.className = "hw-mermaid-trabajo";
    figura.append(destino);
    const ok = await dibujarEn(figura, destino, textoDe(figura));
    if (!ok || destruido || !figura.isConnected || dibujadas.get(figura) !== anterior) {
      destino.remove();
      return;
    }
    destino.classList.remove("hw-mermaid-trabajo");
    anterior.remove();
    dibujadas.set(figura, destino);
  };
  const observadorTema = new MutationObserver(() => {
    if (destruido) return;
    for (const figura of Array.from(raiz.querySelectorAll<HTMLElement>(FIGURA_MERMAID))) {
      const anterior = dibujadas.get(figura);
      if (anterior) void redibujar(figura, anterior);
    }
  });
  observadorTema.observe(doc.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  // Bloque de código que contiene al botón (posAtDOM cae dentro del nodo: se sube hasta el code_block).
  const bloqueDe = (boton: Element): { pos: number; nodo: any } | null => {
    try {
      const $pos = vista.state.doc.resolve(vista.posAtDOM(boton, 0));
      for (let d = $pos.depth; d > 0; d--) {
        if ($pos.node(d).type.name === "code_block") return { pos: $pos.before(d), nodo: $pos.node(d) };
      }
      const despues = $pos.nodeAfter;
      if (despues?.type.name === "code_block") return { pos: $pos.pos, nodo: despues };
    } catch {
      /* posición fuera del documento */
    }
    return null;
  };
  // Crepe inserta una figura nueva al cambiar el bloque y el botón enfocado sale del DOM: el foco pasa al botón de la figura nueva
  // de ese bloque o, si no aparece pronto, al editor.
  const devolverFoco = async (hallar: () => HTMLElement | null | undefined) => {
    for (let i = 0; i < 25; i++) {
      await new Promise((r) => setTimeout(r, 40));
      if (destruido || vista.isDestroyed) return;
      if (doc.activeElement && doc.activeElement !== doc.body && raiz.contains(doc.activeElement)) return;
      const b = hallar();
      if (b) {
        b.focus();
        return;
      }
    }
    if (!destruido && !vista.isDestroyed) vista.focus();
  };
  const alClic = (e: Event) => {
    const boton = (e.target as Element | null)?.closest?.("button[data-mermaid-editar], button[data-pieza-editar]");
    if (!boton || !raiz.contains(boton) || destruido || !vista.editable) return;
    const esPieza = boton.hasAttribute("data-pieza-editar");
    const bloque = bloqueDe(boton);
    const lenguaje: string = bloque?.nodo.attrs.language;
    if (!bloque || !(esPieza ? PIEZAS : ["mermaid"]).includes(lenguaje)) return;
    const { pos, nodo } = bloque;
    const texto: string = nodo.textContent;
    void (async () => {
      try {
        const nuevo = await (esPieza ? opciones.editarPieza?.(texto) : abrir(texto));
        if (typeof nuevo !== "string" || nuevo.trim() === "") return;
        if (destruido || vista.isDestroyed || !vista.editable) return;
        const actual = vista.state.doc.nodeAt(pos);
        if (!actual || actual.type.name !== "code_block" || actual.attrs.language !== lenguaje || actual.textContent !== texto) return;
        if (nuevo === texto) return;
        const teniaFoco = boton.isConnected && doc.activeElement === boton;
        vista.dispatch(vista.state.tr.replaceWith(pos + 1, pos + actual.nodeSize - 1, vista.state.schema.text(nuevo)));
        const botones = () => Array.from(raiz.querySelectorAll<HTMLElement>(esPieza ? "button[data-pieza-editar]" : "button[data-mermaid-editar]"));
        const esNuevo = (b: HTMLElement) => (esPieza ? b !== boton : textoDe(b.closest(FIGURA_MERMAID)!) === nuevo);
        if (teniaFoco) void devolverFoco(() => botones().find((b) => esNuevo(b) && bloqueDe(b)?.pos === pos));
      } catch {
        /* sin diseñador, editor destruido o posición ya inválida: no se cambia nada */
      }
    })();
  };
  raiz.addEventListener("click", alClic);

  programar();
  return () => {
    destruido = true;
    if (temporizador !== undefined) clearTimeout(temporizador);
    observador.disconnect();
    observadorTema.disconnect();
    raiz.removeEventListener("click", alClic);
  };
}

// «Estado y revisión» en las tarjetas de KiCad y modelo 3D. El clic lo atiende vistaMermaid, que sabe qué bloque es por su
// posición aunque dos piezas usen el mismo archivo.
const PIEZAS = ["kicad", "modelo"];
function conBotonPieza(opciones: OpcionesCrepe, lenguaje: string, tarjeta: string | HTMLElement | null) {
  if (!opciones.editarPieza || !PIEZAS.includes(lenguaje) || typeof tarjeta !== "string") return tarjeta;
  return tarjeta.replace(/<\/figure>\s*$/, '<button type="button" class="btn hw-pieza-editar" data-pieza-editar>Estado y revisión</button></figure>');
}

// Cerca del final de la página el menú «/» se abre bajo la barra inferior: al mostrarse se desplaza hasta verse entero.
export function menuALaVista(raiz: HTMLElement): () => void {
  const observador = new MutationObserver((cambios) => {
    // Los botones de una tabla se muestran con data-show: es el momento de darles nombre.
    nombrarBotonesTabla(raiz);
    for (const { target } of cambios) {
      const menu = target as HTMLElement;
      if (menu.dataset.show !== "true" || !menu.classList.contains("milkdown-slash-menu")) continue;
      // Crepe lo coloca después de mostrarlo.
      setTimeout(() => {
        if (menu.isConnected && menu.dataset.show === "true") menu.scrollIntoView({ block: "nearest" });
      }, 60);
    }
  });
  observador.observe(raiz, { subtree: true, attributes: true, attributeFilter: ["data-show"] });
  return () => observador.disconnect();
}

export async function montarCrepe(raiz: HTMLElement, md: string, opciones: OpcionesCrepe = {}) {
  const crepe = new CrepeBuilder({ root: raiz, defaultValue: md });
  const menu: { buildMenu: (b: Constructor) => void } = { buildMenu: ampliarMenu };
  if (opciones.insertar) menu.buildMenu = (b) => ampliarMenu(b, { insertar: opciones.insertar });
  const lenguajes = languages.filter((l) => LENGUAJES_CODEMIRROR.includes(l.name));
  crepe
    .addFeature(cursor)
    .addFeature(listItem)
    .addFeature(linkTooltip, TEXTOS.linkTooltip)
    .addFeature(blockEdit, { ...TEXTOS.blockEdit, ...menu } as any)
    .addFeature(placeholder, TEXTOS.placeholder)
    .addFeature(toolbar, TEXTOS.toolbar)
    .addFeature(codeMirror, {
      ...TEXTOS.codeMirror,
      languages: lenguajes,
      renderPreview: (lenguaje: string, contenido: string) => conBotonPieza(opciones, lenguaje, opciones.renderizarBloque?.(lenguaje, contenido) ?? null),
    } as any)
    .addFeature(table, TEXTOS.table);

  crepe.editor.config((ctx) => {
    ctx.update(remarkStringifyOptionsCtx, (prev: any) => ({
      ...prev,
      ...OPCIONES_MARKDOWN,
      handlers: {
        ...prev.handlers,
        link: manejadorConUrlIntacta((prev.handlers?.link ?? defaultHandlers.link) as Manejador),
        image: manejadorConUrlIntacta((prev.handlers?.image ?? defaultHandlers.image) as Manejador),
        root: raizSinVacios,
      },
    }));
    // Las subidas van por el flujo del portal (pegar y soltar se interceptan antes): nunca entra una imagen blob:.
    ctx.update(uploadConfig.key, (prev: any) => ({ ...prev, uploader: async () => [] }));
    ctx.update(editorViewOptionsCtx, (prev: any) => ({
      ...prev,
      attributes: { ...(typeof prev.attributes === "object" ? prev.attributes : {}), "aria-label": ETIQUETA_EDITOR, role: "textbox", "aria-multiline": "true" },
    }));
  });
  // Sin el atajo Tab del plugin indent: en un párrafo Tab sale del editor hacia los botones de acción.
  crepe.editor.remove(indentPlugin);
  if (opciones.alCambiar) {
    const alCambiar = opciones.alCambiar;
    crepe.on((l) => l.markdownUpdated((_ctx: unknown, markdown: string) => alCambiar(markdown)));
  }
  await crepe.create();
  const editor = crepe.editor;
  const vista = editor.action((ctx) => ctx.get(editorViewCtx));
  vista.dom.addEventListener("keydown", (e) => tabFueraDelEditor(e as KeyboardEvent, vista, raiz));
  escLuegoTab(raiz);
  botonesSinSubmit(raiz);
  const soltarMenu = menuALaVista(raiz);
  const soltarMermaid = vistaMermaid(raiz, vista, opciones);
  // Párrafo vacío tras el bloque del cursor (si el cursor ya está en uno vacío, se usa ese).
  const abrirParrafo = () => {
    const { $from } = vista.state.selection;
    if ($from.depth === 1 && $from.parent.type.name === "paragraph" && $from.parent.content.size === 0) return;
    const pos = $from.depth > 0 ? $from.after(1) : vista.state.selection.to;
    const tr = vista.state.tr.insert(pos, vista.state.schema.nodes.paragraph.create());
    vista.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView());
  };
  // PDF, planos, modelos, listas de materiales y diagramas: siempre de primer nivel, porque dentro de una lista o una cita se
  // verían como código. El cursor queda en un párrafo vacío debajo: lo siguiente que se inserte o escriba va detrás, no dentro.
  const insertarBloque = (contenido: any): boolean => {
    const { tr, schema, selection } = vista.state;
    const $p = tr.doc.resolve(selection.to);
    let pos = $p.depth ? $p.after(1) : $p.pos;
    if ($p.depth === 1 && $p.parent.type.name === "paragraph") {
      if (!$p.parent.content.size) tr.delete((pos = $p.before(1)), $p.after(1));
      else if (!$p.parentOffset) pos = $p.before(1);
      else if ($p.parentOffset < $p.parent.content.size) {
        tr.split($p.pos);
        pos = $p.pos + 1;
      }
    }
    tr.insert(pos, contenido);
    const fin = pos + contenido.size;
    const sigue = tr.doc.resolve(fin).nodeAfter;
    if (sigue?.type.name !== "paragraph" || sigue.content.size) tr.insert(fin, schema.nodes.paragraph.create());
    vista.dispatch(tr.setSelection(TextSelection.create(tr.doc, fin + 1)).scrollIntoView());
    return true;
  };
  return {
    editor,
    vista,
    getMarkdown: () => crepe.getMarkdown(),
    insertarMarkdown: (texto: string, { enLinea = false }: { enLinea?: boolean } = {}): boolean =>
      editor.action((ctx) => {
        // Con el cursor en un encabezado (al abrir la página está en el título) lo insertado va debajo: no lo parte ni se mete en él.
        if (vista.state.selection.empty && vista.state.selection.$from.parent.type.name === "heading") abrirParrafo();
        // En línea (enlaces e imágenes de archivo): se inserta el contenido del párrafo ya parseado. `insert(..., true)` pasa por el DOM
        // y Milkdown copiaría el alt de la imagen a su título; así el Markdown sale tal cual.
        const doc = enLinea ? ctx.get(parserCtx)(texto) : null;
        const parrafo = doc && doc.childCount === 1 && doc.firstChild?.type.name === "paragraph" ? doc.firstChild : null;
        if (!parrafo) {
          if (enLinea && vista.state.selection.$from.parent.type.spec.code) return false;
          if (!enLinea && texto.startsWith("```")) return insertarBloque(ctx.get(parserCtx)(texto).content);
          if (!enLinea) {
            // Un bloque no reemplaza la selección: se colapsa a su final antes de insertar.
            const { selection, doc: d } = vista.state;
            vista.dispatch(vista.state.tr.setSelection(TextSelection.near(d.resolve(selection.to), -1)));
          }
          insert(texto, false)(ctx);
          return true;
        }
        const { $from } = vista.state.selection;
        if ($from.parent.type.spec.code) {
          // Cursor en un bloque de código: el enlace entra como párrafo nuevo tras el bloque, sin tocar el código.
          const tr = vista.state.tr.insert($from.after(), vista.state.schema.nodes.paragraph.create(null, parrafo.content));
          vista.dispatch(tr.scrollIntoView());
          return true;
        }
        // Una foto detrás de un texto va en su propio párrafo, no pegada a la última frase. En listas, tablas y citas sigue donde está el cursor.
        if (fotoAparte(parrafo, vista.state.selection)) {
          const nuevo = vista.state.schema.nodes.paragraph.create(null, parrafo.content);
          const tr = vista.state.tr.insert($from.after(), nuevo);
          vista.dispatch(tr.setSelection(TextSelection.create(tr.doc, $from.after() + nuevo.nodeSize - 1)).scrollIntoView());
          return true;
        }
        vista.dispatch(vista.state.tr.replaceSelection(new Slice(parrafo.content, 0, 0)).scrollIntoView());
        return true;
      }),
    // Texto seleccionado dentro de un mismo párrafo. Si abarca varios o lleva algo que no es texto (una imagen), la selección se
    // reduce a su final y no se pierde nada.
    textoSeleccionado: (): string => {
      const { selection, doc } = vista.state;
      if (selection.empty) return "";
      let soloTexto = selection.$from.sameParent(selection.$to) && selection.$from.parent.isTextblock;
      doc.nodesBetween(selection.from, selection.to, (n) => void (n.isInline && !n.isText && (soloTexto = false)));
      if (soloTexto) {
        // Los espacios de los extremos quedan fuera de la selección: el enlace la reemplaza y juntaría dos palabras.
        const texto = doc.textBetween(selection.from, selection.to);
        const limpio = texto.trim();
        const desde = selection.from + texto.length - texto.trimStart().length;
        if (limpio && limpio !== texto) vista.dispatch(vista.state.tr.setSelection(TextSelection.create(doc, desde, desde + limpio.length)));
        return limpio;
      }
      vista.dispatch(vista.state.tr.setSelection(TextSelection.near(doc.resolve(selection.to), -1)));
      return "";
    },
    // Página recién creada: se escribe debajo del título, no en él. El párrafo vacío no se guarda.
    escribirBajoTitulo: () => {
      if (vista.state.doc.firstChild?.type.name !== "heading") return;
      vista.dispatch(vista.state.tr.setSelection(TextSelection.create(vista.state.doc, 1)));
      abrirParrafo();
    },
    nuevoParrafo: () => {
      abrirParrafo();
      vista.focus();
    },
    // Si la página empieza con el encabezado «anterior», lo cambia por «nuevo» sin mover el cursor. Devuelve si lo cambió.
    // Con un enlace o una imagen dentro se queda como está: el texto nuevo los borraría.
    cambiarEncabezado: (anterior: string, nuevo: string): boolean => {
      const h = vista.state.doc.firstChild;
      if (!h || h.type.name !== "heading" || h.attrs.level !== 1 || h.textContent.trim() !== anterior.trim()) return false;
      let soloTexto = true;
      h.forEach((n) => void (soloTexto &&= n.isText && !n.marks.some((m) => m.type.name === "link")));
      if (!soloTexto) return false;
      vista.dispatch(vista.state.tr.replaceWith(1, 1 + h.content.size, vista.state.schema.text(nuevo)));
      return true;
    },
    reemplazarTodo: (texto: string) => void editor.action(replaceAll(texto)),
    enfocar: () => vista.focus(),
    setSoloLectura: (v: boolean) => void crepe.setReadonly(v),
    destruir: async () => {
      soltarMermaid();
      soltarMenu();
      await crepe.destroy();
    },
  };
}
export type EditorVisual = Awaited<ReturnType<typeof montarCrepe>>;
