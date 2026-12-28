import { JSDOM } from "jsdom";

const CITA = /^https:\/\/github\.com\/[^/]+\/[^/]+\/blob\/[^#]+#L\d+/;
// Lo único que puede acompañar a las citas de un grupo: un rótulo corto y separadores.
const ROTULO = /^(evidencias?|citas?|fuentes?|referencias?)?(\s+(en el|al|del)\s+código)?(?:[\s:·,;.|()–—-]|\by\b)*$/i;

const conTexto = (n) => n.nodeType === 1 || (n.nodeType === 3 && n.textContent.trim() !== "");
const esRotulo = (n) => ROTULO.test(n.textContent.trim());

/** La idea va justo bajo el H2, en una cita de un solo párrafo: `> **Idea:** una frase.` */
function idea(contenido) {
  const cita = contenido.find(conTexto);
  if (cita?.localName !== "blockquote" || cita.children.length !== 1) return null;
  const parrafo = cita.firstElementChild;
  const marca = [...parrafo.childNodes].find(conTexto);
  if (parrafo.localName !== "p" || marca?.localName !== "strong" || !/^idea:?$/i.test(marca.textContent.trim())) return null;
  return { cita, parrafo, marca };
}

/** Párrafo o lista donde solo hay citas al código: nunca una frase con una cita dentro. */
function soloCitas(nodo) {
  if (!["p", "ul", "ol"].includes(nodo.localName)) return false;
  const partes = nodo.localName === "p" ? [nodo] : [...nodo.children];
  return partes.length > 0 && partes.every((parte) => {
    const copia = parte.cloneNode(true);
    const citas = [...copia.querySelectorAll("a[href]")].filter((a) => CITA.test(a.getAttribute("href")));
    citas.forEach((a) => a.remove());
    return citas.length > 0 && !copia.querySelector("a, img, input") && esRotulo(copia);
  });
}

/** Grupo de citas que cierra el bloque, con su rótulo si lo tiene. Vacío si no hay o si el bloque es solo eso. */
function evidenciaFinal(contenido) {
  let inicio = contenido.length;
  while (inicio > 0 && (!conTexto(contenido[inicio - 1]) || soloCitas(contenido[inicio - 1]))) inicio--;
  if (!contenido.slice(inicio).some(conTexto)) return [];
  const previo = contenido[inicio - 1];
  if (previo && /^(p|h[3-6])$/.test(previo.localName) && previo.textContent.trim() && esRotulo(previo)) inicio--;
  // «Se configura en:» necesita sus citas al lado.
  else if (previo?.textContent.trim().endsWith(":")) return [];
  return contenido.slice(0, inicio).some(conTexto) ? contenido.slice(inicio) : [];
}

/** Los nombres largos (`uuv_vision/launch`) cambian de renglón tras «_» o «/», no a media palabra. */
function permitirCortes(titulo) {
  const doc = titulo.ownerDocument;
  const textos = doc.createTreeWalker(titulo, 4);
  const largos = [];
  while (textos.nextNode()) if (/\S{16}/.test(textos.currentNode.data)) largos.push(textos.currentNode);
  for (const texto of largos) {
    texto.replaceWith(...texto.data.split(/(?<=[_/])(?=.)/).flatMap((parte, i) => (i ? [doc.createElement("wbr"), parte] : [parte])));
  }
}

function crearBloque(doc, titulo, contenido) {
  const estacion = doc.createElement("div");
  estacion.className = "wiki-estacion";
  const panel = doc.createElement("details");
  // Mismo nombre en todos: el navegador cierra los demás al abrir uno, también sin JavaScript.
  panel.setAttribute("name", "wiki-bloque");
  const resumen = doc.createElement("summary");
  resumen.append(titulo);
  const interior = doc.createElement("div");
  interior.className = "wiki-estacion-contenido";

  const hallada = idea(contenido);
  if (hallada) {
    const frase = doc.createElement("span");
    frase.className = "wiki-idea";
    hallada.marca.className = "sr-only";
    frase.append(...hallada.parrafo.childNodes);
    resumen.append(frase);
    contenido = contenido.filter((n) => n !== hallada.cita);
  }

  const evidencia = evidenciaFinal(contenido);
  interior.append(...contenido);
  if (evidencia.length) {
    const desplegable = doc.createElement("details");
    desplegable.className = "wiki-evidencia";
    const rotulo = doc.createElement("summary");
    rotulo.textContent = "Ver evidencia";
    rotulo.setAttribute("data-pagefind-ignore", "");
    desplegable.append(rotulo, ...evidencia);
    interior.append(desplegable);
  }
  panel.append(resumen, interior);
  estacion.append(panel);
  return estacion;
}

/** Separa el H1 y organiza solo los H2 de primer nivel del HTML ya renderizado y saneado. */
export function partirLectura(html, plegarSecciones = true) {
  const fragmento = JSDOM.fragment(html);
  const doc = fragmento.ownerDocument;
  const h1 = Array.from(fragmento.children).find((elemento) => elemento.localName === "h1");
  const cuerpo = doc.createElement("template");
  h1?.remove();
  if (h1) permitirCortes(h1);
  if (plegarSecciones) {
    const nodos = [...fragmento.childNodes];
    const secciones = [];
    let grupo = null;
    for (const nodo of nodos) {
      if (nodo.localName === "h2") {
        grupo = { titulo: nodo, contenido: [] };
        secciones.push(grupo);
      } else if (grupo) grupo.contenido.push(nodo);
      else cuerpo.content.append(nodo);
    }
    let mapa = null;
    for (const { titulo, contenido } of secciones) {
      permitirCortes(titulo);
      if (!titulo.textContent.trim() || !contenido.some(conTexto)) {
        mapa = null;
        cuerpo.content.append(titulo, ...contenido);
        continue;
      }
      if (!mapa) {
        mapa = doc.createElement("div");
        mapa.className = "wiki-mapa";
        cuerpo.content.append(mapa);
      }
      mapa.append(crearBloque(doc, titulo, contenido));
    }
  } else cuerpo.content.append(fragmento);
  return { titulo: h1?.outerHTML, cuerpo: cuerpo.innerHTML, bloques: cuerpo.content.querySelectorAll(".wiki-estacion").length };
}
