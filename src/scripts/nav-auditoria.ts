// «Auditoría y publicar» de la SideNav: nace oculto y sale solo si el servidor dice que la sesión puede editar el proyecto.
// Sin sesión, sin red o con cualquier error sigue oculto y sin avisos. El permiso real lo comprueba siempre el servidor.
import { puedeMostrarAuditoria, urlPuedeEditar } from "../lib/publicar";

async function iniciar() {
  const proyecto = document.querySelector<HTMLElement>("nav.sidenav[data-proyecto]")?.dataset.proyecto;
  if (!proyecto) return;
  try {
    const res = await fetch(urlPuedeEditar(proyecto), { cache: "no-store", credentials: "same-origin" });
    if (!puedeMostrarAuditoria(res.status, await res.json())) return;
  } catch {
    return;
  }
  for (const nav of document.querySelectorAll<HTMLElement>("nav.sidenav[data-proyecto]")) {
    const li = nav.querySelector<HTMLElement>("[data-nav-auditoria]");
    if (li && nav.dataset.proyecto === proyecto) li.hidden = false;
  }
}

void iniciar();
