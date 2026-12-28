// Marca la página abierta de la wiki como leída en localStorage. Las de hardware (?p=) las marca hardware-editor.ts
// cuando el documento ya está pintado: abrir la URL no garantiza que cargue.
import { conCuenta } from "../lib/cuenta-lectura.ts";
import { almacenSeguro } from "../lib/rutas.ts";
import { marcarLeida, rutaParaMarcar } from "../lib/progreso-lectura.ts";

const objetivo = rutaParaMarcar(location.pathname, location.search, document.querySelector("[data-pagina][data-route]") !== null);
if (objetivo && !objetivo.ruta.includes("?p=")) {
  conCuenta(document, almacenSeguro(() => localStorage), (alm) => marcarLeida(alm, objetivo.proyecto, objetivo.ruta));
}
