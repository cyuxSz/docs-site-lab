// Aviso para administradores: en la portada solo si algo dejó de correr; en /admin/, siempre.
import { revisarTareas, type Tarea } from "../lib/estado-portal.ts";

// Sin respuesta no se sabe nada de las copias: en la portada no se alarma a nadie.
export function estadoSinComprobar(doc: Document): void {
  const zona = doc.querySelector<HTMLElement>("[data-estado-portal]");
  if (zona?.dataset.estadoPortal === "todo") zona.textContent = "No se pudo comprobar. Vuelve a cargar la página.";
}

export async function avisarEstadoPortal(doc: Document, pedir: typeof fetch = fetch): Promise<void> {
  const zona = doc.querySelector<HTMLElement>("[data-estado-portal]");
  if (!zona) return;
  let tareas: Tarea[];
  try {
    const r = await pedir("/api/admin/roles?estado=1", { credentials: "same-origin", cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    tareas = revisarTareas({ ...(await r.json()), construido: zona.dataset.construido });
  } catch {
    return estadoSinComprobar(doc);
  }
  const visibles = zona.dataset.estadoPortal === "todo" ? tareas : tareas.filter((t) => t.atrasada);
  if (!visibles.length) return;
  const lista = doc.createElement("ul");
  lista.append(
    ...visibles.map(({ nombre, texto, atrasada }) => {
      const li = doc.createElement("li");
      const fuerte = doc.createElement("strong");
      fuerte.textContent = `${nombre}: `;
      li.append(fuerte, texto);
      if (atrasada) li.className = "estado-atrasada";
      return li;
    }),
  );
  zona.querySelector("ul")?.remove();
  if (zona.dataset.estadoPortal === "todo") zona.replaceChildren(lista);
  else zona.prepend(lista);
  zona.hidden = false;
}
