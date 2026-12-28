// Panel de administración: dice si «Proponer cambio» está activo y, si no, qué falta. Nunca recibe la credencial.
import { textoEstadoWiki } from "../lib/admin-wiki.ts";

const salida = document.querySelector<HTMLElement>("[data-admin-wiki]");
if (salida) {
  fetch("/api/wiki/?estado=1", { credentials: "same-origin", cache: "no-store" })
    .then(async (r) => (r.ok ? textoEstadoWiki(await r.json()) : textoEstadoWiki(null)))
    .catch(() => textoEstadoWiki(null))
    .then((t) => void (salida.textContent = t));
}
