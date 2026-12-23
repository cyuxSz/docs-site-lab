// Conecta «Proponer cambio» en las páginas de la wiki. Solo quien puede proponer descarga la lógica, y el editor visual va en
// otro chunk que se pide al abrirlo.
import { puedeProponer } from "../lib/puede-proponer.ts";

const raiz = document.querySelector<HTMLElement>("[data-proponer-raiz]");
const articulo = document.querySelector<HTMLElement>("article.prose");
const boton = document.querySelector<HTMLButtonElement>("[data-proponer-abrir]");
if (raiz && articulo && boton) void conectar(raiz, articulo, boton);

async function conectar(raiz: HTMLElement, articulo: HTMLElement, boton: HTMLButtonElement) {
  if (!(await puedeProponer((url, init) => fetch(url, init), raiz.dataset.proyecto ?? ""))) return;
  const { conectarProponer } = await import("../lib/proponer-wiki.ts");
  conectarProponer({
    raiz,
    articulo,
    boton,
    fetch: (url, init) => fetch(url, init),
    montar: async (caja, md) => {
      const { montarCrepe, vistaBloque } = await import("./editor-visual");
      // Solo se dibujan los bloques que la wiki también dibuja; los demás se ven como código.
      return montarCrepe(caja, md, { renderizarBloque: (lenguaje, contenido) => (lenguaje === "mermaid" ? vistaBloque(() => "", lenguaje, contenido, { editable: true }) : null) });
    },
  });
}
