// Marca la página abierta como leída en localStorage (wiki y hardware ?p=).
import { almacenSeguro } from "../lib/rutas.ts";
import { marcarLeida, rutaParaMarcar } from "../lib/progreso-lectura.ts";

const objetivo = rutaParaMarcar(location.pathname, location.search);
if (objetivo) {
  marcarLeida(almacenSeguro(() => localStorage), objetivo.proyecto, objetivo.ruta);
}
