// Rutas por rol en el navegador: página /<id>/rutas/ (checklist) y bloque "Ruta X · paso N de M" al pie de cada paso.
// El texto de la wiki llega por atributos de datos y se pinta con textContent; nunca con HTML.
import { activarRuta, almacenSeguro, claveRol, desactivarRuta, leidos, marcar, pasoActivo, progreso, reiniciar, rolDeHash, rolGuardado, textoContinuar, type Ruta } from "../lib/rutas.ts";
import { almacenPersonal, cuentaComprobada } from "../lib/cuenta-lectura.ts";
import { claveRolOmitidoSoftware } from "../lib/progreso-lectura.ts";

// Lo de cada cuenta. Al saberse cuál es, se vuelve a pintar con su avance.
const repintar: Array<() => void> = [];
const { alm, cambiar } = almacenPersonal(document, almacenSeguro(() => localStorage), () => repintar.forEach((f) => f()));
const comprobada = cuentaComprobada(document);
const parse = (s: string | undefined): Ruta[] => {
  try {
    const v = JSON.parse(s ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

// --- Página de rutas ---
const root = document.querySelector<HTMLElement>(".rutas[data-proyecto]");
if (root) {
  const proyecto = root.dataset.proyecto!;
  const rutas = parse(root.dataset.rutas);
  const radios = [...root.querySelectorAll<HTMLInputElement>("input[name='rol']")];
  const panels = [...root.querySelectorAll<HTMLElement>(".rutas-panel")];

  const pintar = (ruta: Ruta, panel: HTMLElement) => {
    const l = leidos(alm, proyecto, ruta);
    const pr = progreso(l);
    panel.querySelectorAll<HTMLInputElement>("input[type='checkbox']").forEach((c) => (c.checked = l[Number(c.dataset.i)]));
    const bar = panel.querySelector<HTMLProgressElement>("progress");
    if (bar) bar.value = pr.hechos;
    const cont = panel.querySelector<HTMLElement>(".rutas-contador");
    if (cont) cont.textContent = `${pr.texto} pasos leídos`;
    const btn = panel.querySelector<HTMLButtonElement>("[data-continuar]");
    if (btn) {
      const t = textoContinuar(pr);
      btn.disabled = t.deshabilitado;
      btn.textContent = t.texto;
    }
  };

  const mostrar = (id: string) => {
    for (const panel of panels) panel.hidden = panel.dataset.rol !== id;
    for (const r of radios) r.checked = r.value === id;
    const ruta = rutas.find((x) => x.id === id);
    const panel = panels.find((x) => x.dataset.rol === id);
    if (ruta && panel) pintar(ruta, panel);
    // La lista de mini tutoriales (src/scripts/tutoriales.ts) se filtra por este rol.
    document.dispatchEvent(new CustomEvent("rutas:rol", { detail: { rol: id } }));
  };

  const elegirRol = (rol: string) =>
    cambiar(() => {
      alm.remove(claveRolOmitidoSoftware(proyecto));
      if (alm.get(claveRol(proyecto)) !== rol) alm.set(claveRol(proyecto), rol);
    });
  // Ruta elegida en la portada: se guarda como elección y se quita el hash para que no gane a un cambio posterior al recargar.
  const pedido = rolDeHash(location.hash, rutas);
  if (pedido) {
    elegirRol(pedido);
    history.replaceState(history.state, "", location.pathname + location.search);
  }
  const inicial = pedido ?? rolGuardado(alm, proyecto, rutas) ?? rutas[0]?.id;
  if (inicial) mostrar(inicial);
  repintar.push(() => {
    const rol = rolGuardado(alm, proyecto, rutas) ?? inicial;
    if (rol) mostrar(rol);
  });

  for (const r of radios) {
    // Un clic sobre el radio ya marcado es una elección explícita, sin evento change.
    r.addEventListener("click", () => {
      if (r.checked) elegirRol(r.value);
    });
    r.addEventListener("change", () => {
      if (!r.checked) return;
      elegirRol(r.value);
      mostrar(r.value);
    });
  }

  const dlg = root.querySelector<HTMLDialogElement>("dialog#rutas-reiniciar");
  const txt = dlg?.querySelector<HTMLElement>("#rutas-reiniciar-texto");
  let pendiente: (() => void) | null = null;
  let origen: HTMLElement | null = null;
  dlg?.querySelector("[data-reiniciar-ok]")?.addEventListener("click", () => {
    const f = pendiente;
    pendiente = null;
    dlg.close();
    f?.();
  });
  dlg?.querySelector("[data-reiniciar-cancelar]")?.addEventListener("click", () => dlg.close());
  // Esc y cualquier otro cierre devuelven el foco al botón que abrió el diálogo.
  dlg?.addEventListener("close", () => {
    pendiente = null;
    origen?.focus();
  });

  for (const panel of panels) {
    const ruta = rutas.find((x) => x.id === panel.dataset.rol);
    if (!ruta) continue;
    panel.addEventListener("change", (e) => {
      const c = e.target as HTMLInputElement;
      if (c.type !== "checkbox") return;
      cambiar(() => {
        marcar(alm, proyecto, ruta.id, ruta.pasos[Number(c.dataset.i)], c.checked, Number(c.dataset.i));
      });
      pintar(ruta, panel);
    });
    panel.querySelector("[data-continuar]")?.addEventListener("click", async () => {
      await comprobada; // antes no se sabe qué pasos lleva hechos, y al salir de la página se perdería la ruta elegida
      if (panel.hidden) return; // mientras tanto eligió otro rol
      const { siguiente } = progreso(leidos(alm, proyecto, ruta));
      if (siguiente === null) return;
      cambiar(() => {
        alm.remove(claveRolOmitidoSoftware(proyecto));
        activarRuta(alm, proyecto, ruta.id);
      });
      location.href = ruta.pasos[siguiente].route;
    });
    const btnReiniciar = panel.querySelector<HTMLButtonElement>("[data-reiniciar]");
    btnReiniciar?.addEventListener("click", () => {
      if (!dlg) return;
      if (txt) txt.textContent = `¿Reiniciar la ruta ${ruta.nombre}? Se borrará lo que marcaste como leído.`;
      pendiente = () => {
        cambiar(() => reiniciar(alm, proyecto, ruta));
        pintar(ruta, panel);
      };
      origen = btnReiniciar;
      dlg.showModal();
    });
  }
}

// --- Bloque al pie de un paso ---
const pie = document.querySelector<HTMLElement>("aside.ruta-paso[data-proyecto]");
if (pie) {
  const proyecto = pie.dataset.proyecto!;
  const page = pie.dataset.page!;
  const rutas = parse(pie.dataset.rutas);
  const pintarPie = () => {
    const activo = pasoActivo(alm, proyecto, rutas, page, location.hash);
    if (!activo) {
      pie.hidden = true;
      pie.replaceChildren();
      return;
    }
    const { ruta, i } = activo;
    const l = leidos(alm, proyecto, ruta);
    {
      const estado = document.createElement("p");
      estado.className = "ruta-paso-estado";
      estado.textContent = `Ruta ${ruta.nombre} · paso ${i + 1} de ${ruta.pasos.length}`;

      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = l[i];
      box.addEventListener("change", () => {
        cambiar(() => marcar(alm, proyecto, ruta.id, ruta.pasos[i], box.checked, i));
      });
      label.append(box, document.createTextNode(" Marcar como leído"));

      const nav = document.createElement("a");
      const sig = ruta.pasos[i + 1];
      if (sig) {
        nav.href = sig.route;
        nav.textContent = `Siguiente: ${sig.title}`;
      } else {
        nav.href = `/${proyecto}/rutas/`;
        nav.textContent = "Volver a Rutas por rol";
      }

      const salir = document.createElement("button");
      salir.type = "button";
      salir.className = "ruta-salir";
      salir.textContent = "✕";
      salir.setAttribute("aria-label", `Salir de la ruta ${ruta.nombre}`);
      salir.title = `Salir de la ruta ${ruta.nombre}`;
      salir.addEventListener("click", () => {
        // Terminar la ruta deja Software sin filtro, pero conserva el rol de rutas y tutoriales.
        cambiar(() => {
          if (rolGuardado(alm, proyecto, rutas) === ruta.id) alm.set(claveRolOmitidoSoftware(proyecto), ruta.id);
          desactivarRuta(alm, proyecto);
        });
        pie.hidden = true;
        const h1 = document.querySelector<HTMLElement>("h1");
        if (h1) {
          h1.tabIndex = -1;
          h1.focus();
        }
      });

      pie.replaceChildren(estado, label, nav, salir);
      pie.hidden = false;
    }
  };
  pintarPie();
  repintar.push(pintarPie);
  // El script no usa AbortController ni astro:before-swap: se ejecuta una vez por carga de página.
  window.addEventListener("hashchange", pintarPie);
}
