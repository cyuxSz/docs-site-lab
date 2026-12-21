// Cabeceras de seguridad de la vista previa: en el sitio publicado las pone el Worker, que aquí no corre.
// Sin ellas, un diagrama HTML o un SVG del repositorio podría leer con JavaScript las demás páginas y enviarlas fuera.
import { decodificar } from "../../lib/decodificar-ruta.mjs";
import { cabecerasFijas, esSandbox } from "../../worker/index.mjs";

// Las páginas del portal terminan en «/». Lo demás son archivos sueltos, que Astro y Vite sirven además por rutas
// internas (/_image/, /@fs/) que no existen en el sitio publicado. Ante la duda, se aísla. La excepción es el service
// worker del portal: aislado no podría pedir las páginas.
function esDelPortal(pathname) {
  if (pathname === "/sw.js") return true;
  const ruta = decodificar(pathname);
  return ruta !== null && /^\/([^_@./\\][^\\]*\/)?$/.test(ruta) && !esSandbox(pathname);
}

export const cabecerasDeVistaPrevia = (pathname) => cabecerasFijas(!esDelPortal(pathname));

// Complemento de Vite. En los scripts, estilos e imágenes que carga una página, el aislamiento no cambia nada.
export const aislarArchivos = () => ({
  name: "vanttec-wiki-aislar-archivos",
  configureServer(servidor) {
    servidor.middlewares.use((peticion, respuesta, seguir) => {
      // Sin new URL(): leería «//_image/» como el nombre de otro servidor.
      const pathname = peticion.url.split(/[?#]/)[0];
      for (const [nombre, valor] of Object.entries(cabecerasDeVistaPrevia(pathname))) respuesta.setHeader(nombre, valor);
      seguir();
    });
  },
});
