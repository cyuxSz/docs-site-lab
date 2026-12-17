import { JSDOM } from "jsdom";

/** Separa el H1 y organiza solo los H2 de primer nivel del HTML ya renderizado y saneado. */
export function partirLectura(html, plegarSecciones = true) {
  const fragmento = JSDOM.fragment(html);
  const doc = fragmento.ownerDocument;
  const h1 = Array.from(fragmento.children).find((elemento) => elemento.localName === "h1");
  const cuerpo = doc.createElement("template");
  h1?.remove();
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
      const tieneCuerpo = contenido.some((n) => n.nodeType === 1 || (n.nodeType === 3 && n.textContent.trim()));
      if (!titulo.textContent.trim() || !tieneCuerpo) {
        mapa = null;
        cuerpo.content.append(titulo, ...contenido);
        continue;
      }
      if (!mapa) {
        mapa = doc.createElement("div");
        mapa.className = "wiki-mapa";
        cuerpo.content.append(mapa);
      }
      const estacion = doc.createElement("div");
      estacion.className = "wiki-estacion";
      const panel = doc.createElement("details");
      const resumen = doc.createElement("summary");
      const interior = doc.createElement("div");
      interior.className = "wiki-estacion-contenido";
      resumen.append(titulo);
      interior.append(...contenido);
      panel.append(resumen, interior);
      estacion.append(panel);
      mapa.append(estacion);
    }
  } else cuerpo.content.append(fragmento);
  return { titulo: h1?.outerHTML, cuerpo: cuerpo.innerHTML };
}
